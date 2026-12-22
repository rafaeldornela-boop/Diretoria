import {
  ActivePersonalLeave,
  ActivePersonalLifeEffect,
  AgentOutreachItem,
  AgentOutreachKind,
  BehavioralPromiseKind,
  ChainedDialogueSession,
  Club,
  ClubBehavioralSystemState,
  CoachRelationshipState,
  CoachRelationshipStatus,
  DialogueChoiceIntent,
  DialogueChoiceOption,
  DialogueSituationKind,
  DialogueTurnMessage,
  DressingRoomAffinityGroup,
  DressingRoomState,
  GameState,
  LegalStatus,
  MaritalStatus,
  NewsArticle,
  PeerRelationType,
  PendingBehavioralSituation,
  PersonalEventCategory,
  PersonalEventPrivacyLevel,
  PersonalLeaveReason,
  PersonalLeaveRecipient,
  PersonalLeaveRequest,
  PersonalLeaveUrgency,
  PersonalLifeEventKind,
  PersonalLifeEventRecord,
  Player,
  PlayerAgent,
  PlayerBehavioralProfile,
  PlayerBehavioralPromise,
  PlayerMemoryEntry,
  PlayerMemoryKind,
  PlayerPeerRelation,
  PlayerPersonalLife,
} from '../types/game';
import { isPlayerUnavailableDueToInjury, resolveClubMedicalSupport } from './injuryEngine';
import { createBehavioralNewsArticle, prependNewsArticles } from './newsEngine';
import { createSeededRng, ensurePlayerIdentity } from './playerIdentityEngine';
import {
  applyMedicalDialogueIntentAdjustment,
  describePlayerMedicalBehaviorQualitative,
  evaluatePlayerMedicalBehaviorRound,
  hasActiveMedicalPsychologyConcern,
} from './playerMedicalBehaviorEngine';
import { isPlayerActive, isSeniorSquadPlayer, isYouthAcademyPlayer } from './worldPopulationEngine';

export const BEHAVIOR_SYSTEM_VERSION = 1;
const MAX_MEMORIES_PER_PLAYER = 12;
const MAX_PENDING_SITUATIONS = 4;
const MAX_AGENT_OUTREACHES = 3;
const MAX_PERSONAL_EVENT_HISTORY = 16;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function getPersonalityTraits(player: Player) {
  const p = player.personality;
  return {
    professionalism: p?.professionalism ?? 65,
    ambition: p?.ambition ?? 62,
    temperament: p?.temperament ?? 62,
    composure: p?.composure ?? 62,
    loyalty: p?.loyalty ?? 62,
    consistency: p?.consistency ?? 62,
    leadership: p?.leadership ?? 52,
    vanity: p?.vanity ?? 46,
    resilience: p?.resilience ?? 60,
    sociability: p?.sociability ?? 60,
    discipline: p?.discipline ?? p?.professionalism ?? 64,
    competitiveness: p?.competitiveness ?? p?.ambition ?? 64,
  };
}

export function deriveCoachRelationStatus(rel: Omit<CoachRelationshipState, 'status' | 'statusLabel'>): {
  status: CoachRelationshipStatus;
  statusLabel: string;
} {
  const composite =
    rel.trust * 0.28 +
    rel.respect * 0.22 +
    rel.projectIdentification * 0.16 +
    rel.opportunitySatisfaction * 0.18 +
    rel.fairnessPerception * 0.16;

  if (composite >= 82 && rel.trust >= 76) {
    return { status: 'aliado', statusLabel: 'Totalmente alinhado ao projeto' };
  }
  if (composite >= 68) {
    return { status: 'confiante', statusLabel: 'Boa sintonia com a comissão' };
  }
  if (composite >= 52) {
    return { status: 'profissional', statusLabel: 'Relação estritamente profissional' };
  }
  if (composite >= 38) {
    return { status: 'inquieto', statusLabel: 'Inquieto com as decisões recentes' };
  }
  if (composite >= 25) {
    return { status: 'frustrado', statusLabel: 'Desgaste evidente com o comando' };
  }
  return { status: 'rompido', statusLabel: 'Confiança seriamente abalada' };
}

export function derivePlayerSituationTag(
  player: Player,
  coachRel: CoachRelationshipState,
  personalLife: PlayerPersonalLife,
  isStarter: boolean,
  relations: PlayerPeerRelation[],
): string {
  if (personalLife.activeEffect && personalLife.activeEffect.roundsRemaining > 0) {
    return personalLife.activeEffect.label;
  }
  const brokenPromise = (player.behavior?.activePromises || []).some((pr) => pr.status === 'quebrada');
  if (brokenPromise || player.contract?.promiseTracker?.status === 'descumprida') {
    return 'Cobra promessa pendente';
  }
  const hasConflict = relations.some(
    (r) =>
      r.type === 'conflito' && (r.playerAId === player.id || r.playerBId === player.id),
  );
  if (hasConflict) {
    return 'Atrito no vestiário';
  }
  if (coachRel.subbedEarlyFriction >= 1) {
    return 'Incomodado após substituição';
  }
  const medTag = player.behavior?.medicalPsychology?.statusTag;
  if (medTag && (hasActiveMedicalPsychologyConcern(player) || (player.behavior?.medicalPsychology?.reliefRoundsRemaining ?? 0) > 0)) {
    return medTag;
  }
  if (coachRel.status === 'rompido' || coachRel.status === 'frustrado') {
    return 'Insatisfeito com o momento';
  }
  if (coachRel.consecutiveBenchRounds >= 3 && !isStarter && getPersonalityTraits(player).ambition >= 64) {
    return 'Deseja mais minutos';
  }
  if (personalLife.cityAdaptation < 55) {
    return 'Em adaptação à cidade';
  }
  if (player.squadLevel === 'youth') {
    return coachRel.opportunitySatisfaction >= 68 ? 'Evoluindo bem na base' : 'Sonha com espaço no profissional';
  }
  if (coachRel.status === 'aliado' && player.morale >= 76) {
    return 'Muito motivado no clube';
  }
  return isStarter ? 'Focado na sequência titular' : 'Integrado ao grupo';
}

export function deriveSquadStandingLabel(
  player: Player,
  isStarter: boolean,
  dressingRoom?: DressingRoomState,
): string {
  if (player.squadLevel === 'youth') {
    return player.youthCategory ? `Base · ${player.youthCategory.toUpperCase()}` : 'Categorias de Base';
  }
  if (dressingRoom?.captainId === player.id) return 'Capitão e referência do grupo';
  if (dressingRoom?.leaderIds.includes(player.id)) return 'Liderança do vestiário';
  if (player.behavior?.personalLife && player.behavior.personalLife.cityAdaptation < 58) {
    return 'Recém-chegado em adaptação';
  }
  if (isStarter && player.age <= 21) return 'Jovem firmado entre os titulares';
  if (isStarter) return 'Titular consolidado';
  if (player.age <= 20) return 'Promessa buscando espaço';
  return 'Opção de rotação do elenco';
}

function buildInitialPersonalLife(player: Player, club: Club | undefined, rng: () => number): PlayerPersonalLife {
  const age = player.age;
  let maritalStatus: MaritalStatus = 'solteiro';
  if (age >= 29) {
    const r = rng();
    maritalStatus = r < 0.6 ? 'casado' : r < 0.78 ? 'relacionamento' : r < 0.87 ? 'separado' : r < 0.93 ? 'divorciado' : 'solteiro';
  } else if (age >= 24) {
    const r = rng();
    maritalStatus = r < 0.34 ? 'casado' : r < 0.72 ? 'relacionamento' : 'solteiro';
  } else if (age >= 19) {
    maritalStatus = rng() < 0.42 ? 'relacionamento' : 'solteiro';
  } else {
    maritalStatus = rng() < 0.18 ? 'relacionamento' : 'solteiro';
  }

  const hasChildren =
    age >= 26
      ? maritalStatus === 'casado'
        ? rng() < 0.65
        : rng() < 0.25
      : age >= 22
        ? rng() < 0.14
        : false;
  const childrenCount = hasChildren ? (age >= 29 && rng() < 0.45 ? 2 : 1) : 0;

  const sameCountry = !club || player.nationality === club.country;
  const sociability = getPersonalityTraits(player).sociability;
  const baseAdaptation = player.isHomegrown
    ? 92
    : sameCountry
      ? 72 + Math.round(rng() * 20)
      : 52 + Math.round(rng() * 24 + (sociability - 55) * 0.2);

  const ownsProperty =
    age >= 28 ? rng() < 0.58 : age >= 23 && player.wage >= 120_000 ? rng() < 0.32 : false;
  const marriageCount = maritalStatus === 'casado' || maritalStatus === 'divorciado' ? 1 : 0;

  return {
    maritalStatus,
    hasChildren,
    childrenCount,
    cityAdaptation: clamp(baseAdaptation, 38, 98),
    familyStability: clamp(66 + Math.round(rng() * 26), 45, 96),
    activeEffect: null,
    ownsProperty,
    propertyCount: ownsProperty ? 1 : 0,
    marriageCount,
    publicImage: 75,
    eventHistory: [],
    disciplinaryIncidentsCount: 0,
    activeLegalStatus: 'nenhum',
  };
}

function hydratePersonalLifeDefaults(life: PlayerPersonalLife): PlayerPersonalLife {
  const needsHydration =
    life.ownsProperty === undefined ||
    life.propertyCount === undefined ||
    life.marriageCount === undefined ||
    life.publicImage === undefined ||
    life.eventHistory === undefined ||
    life.disciplinaryIncidentsCount === undefined ||
    life.activeLegalStatus === undefined ||
    life.activeLeave === undefined;

  if (!needsHydration) return life;
  const ownsProperty = life.ownsProperty ?? (life.propertyCount ?? 0) > 0;
  return {
    ...life,
    ownsProperty,
    propertyCount: life.propertyCount ?? (ownsProperty ? 1 : 0),
    marriageCount:
      life.marriageCount ??
      (life.maritalStatus === 'casado' || life.maritalStatus === 'divorciado' ? 1 : 0),
    publicImage: life.publicImage ?? 75,
    eventHistory: Array.isArray(life.eventHistory) ? life.eventHistory : [],
    disciplinaryIncidentsCount: life.disciplinaryIncidentsCount ?? 0,
    activeLegalStatus: life.activeLegalStatus ?? 'nenhum',
    activeLeave: life.activeLeave ?? null,
  };
}

export function ensurePlayerBehaviorProfile(
  player: Player,
  club: Club | undefined,
  season: number,
  round: number,
  existingTrust: number | undefined,
  isStarter: boolean,
  dressingRoom?: DressingRoomState,
): Player {
  const hydrated = ensurePlayerIdentity(player);
  if (hydrated.behavior) {
    const safePersonalLife = hydratePersonalLifeDefaults(hydrated.behavior.personalLife);
    const updatedSituation = derivePlayerSituationTag(
      hydrated,
      hydrated.behavior.coachRelation,
      safePersonalLife,
      isStarter,
      dressingRoom?.relations || [],
    );
    const standing = deriveSquadStandingLabel(hydrated, isStarter, dressingRoom);
    if (
      safePersonalLife === hydrated.behavior.personalLife &&
      hydrated.behavior.currentSituationTag === updatedSituation &&
      hydrated.behavior.squadStandingLabel === standing
    ) {
      return hydrated;
    }
    return {
      ...hydrated,
      behavior: {
        ...hydrated.behavior,
        personalLife: safePersonalLife,
        currentSituationTag: updatedSituation,
        squadStandingLabel: standing,
      },
    };
  }

  const rng = createSeededRng(`beh_init_${hydrated.id}_${season}`);
  const traits = getPersonalityTraits(hydrated);
  const trustBase = clamp(
    existingTrust ?? Math.round(62 + (traits.loyalty - 55) * 0.22 + (rng() - 0.5) * 14),
    35,
    90,
  );
  const respectBase = clamp(Math.round(64 + (traits.professionalism - 55) * 0.24 + (rng() - 0.5) * 12), 40, 92);
  const projectBase = clamp(
    Math.round(60 + (traits.loyalty - 55) * 0.25 + (hydrated.isHomegrown ? 10 : 0) + (rng() - 0.5) * 14),
    35,
    92,
  );
  const oppBase = clamp(
    Math.round((isStarter ? 76 : hydrated.squadLevel === 'youth' ? 66 : 56) - (isStarter ? 0 : (traits.ambition - 60) * 0.25)),
    32,
    92,
  );
  const fairnessBase = clamp(Math.round(66 + (rng() - 0.5) * 14), 42, 88);

  const partialRel = {
    trust: trustBase,
    respect: respectBase,
    projectIdentification: projectBase,
    opportunitySatisfaction: oppBase,
    fairnessPerception: fairnessBase,
    consecutiveBenchRounds: 0,
    subbedEarlyFriction: 0,
    lastUpdatedSeason: season,
    lastUpdatedRound: round,
  };
  const { status, statusLabel } = deriveCoachRelationStatus(partialRel);
  const coachRelation: CoachRelationshipState = {
    ...partialRel,
    status,
    statusLabel,
  };
  const personalLife = buildInitialPersonalLife(hydrated, club, rng);

  const initialMemories: PlayerMemoryEntry[] = [];
  if (hydrated.isHomegrown) {
    initialMemories.push({
      id: `mem_homegrown_${hydrated.id}`,
      season,
      round,
      kind: 'relacao',
      summary: `Formado nas categorias de base do ${club?.shortName || 'clube'}, mantém vínculo afetivo forte com o ambiente.`,
      sentiment: 'positivo',
      impactWeight: 6,
    });
  }

  const behavior: PlayerBehavioralProfile = {
    coachRelation,
    personalLife,
    memories: initialMemories,
    activePromises: [],
    currentSituationTag: derivePlayerSituationTag(
      hydrated,
      coachRelation,
      personalLife,
      isStarter,
      dressingRoom?.relations || [],
    ),
    squadStandingLabel: deriveSquadStandingLabel(hydrated, isStarter, dressingRoom),
  };

  return {
    ...hydrated,
    behavior,
  };
}

export function recordPlayerMemory(
  player: Player,
  entry: Omit<PlayerMemoryEntry, 'id'> & { id?: string },
): Player {
  if (!player.behavior) return player;
  const id =
    entry.id ||
    `mem_${player.id}_${entry.season}_${entry.round}_${entry.kind}_${player.behavior.memories.length}`;
  if (player.behavior.memories.some((m) => m.id === id)) return player;

  const nextMemories = [{ ...entry, id }, ...player.behavior.memories];
  // Keep compact bounded memory: prioritize recent + highest impact memories
  if (nextMemories.length > MAX_MEMORIES_PER_PLAYER) {
    nextMemories.sort((a, b) => {
      const scoreA = a.season * 40 + a.round + a.impactWeight * 3;
      const scoreB = b.season * 40 + b.round + b.impactWeight * 3;
      return scoreB - scoreA;
    });
  }

  return {
    ...player,
    behavior: {
      ...player.behavior,
      memories: nextMemories.slice(0, MAX_MEMORIES_PER_PLAYER),
    },
  };
}

export function computeDressingRoomAtmosphere(
  clubPlayers: Player[],
  relations: PlayerPeerRelation[],
  leaderIds: string[],
): { atmosphere: number; cohesionLabel: string; recentSummary: string } {
  if (clubPlayers.length === 0) {
    return {
      atmosphere: 68,
      cohesionLabel: 'Ambiente em formação',
      recentSummary: 'Grupo em estruturação para a temporada.',
    };
  }

  const avgMorale = clubPlayers.reduce((sum, p) => sum + p.morale, 0) / clubPlayers.length;
  const avgCoachTrust =
    clubPlayers.reduce((sum, p) => sum + (p.behavior?.coachRelation.trust ?? 65), 0) /
    clubPlayers.length;

  let relationBalance = 0;
  let positiveCount = 0;
  let conflictCount = 0;
  let rivalryCount = 0;
  for (const r of relations) {
    if (r.type === 'amizade' || r.type === 'mentoria' || r.type === 'respeito') {
      relationBalance += 2.2;
      positiveCount++;
    } else if (r.type === 'conflito') {
      relationBalance -= 6.5;
      conflictCount++;
    } else if (r.type === 'rivalidade') {
      relationBalance -= 2.4;
      rivalryCount++;
    } else if (r.type === 'disputa_posicao') {
      relationBalance -= 0.4;
    }
  }

  const leaders = clubPlayers.filter((p) => leaderIds.includes(p.id));
  const leaderBonus =
    leaders.length > 0
      ? leaders.reduce((sum, l) => sum + ((l.behavior?.coachRelation.trust ?? 65) - 55) * 0.12, 0)
      : 0;

  const atmosphere = Math.round(
    clamp(avgMorale * 0.52 + avgCoachTrust * 0.38 + 8 + clamp(relationBalance, -16, 12) + clamp(leaderBonus, -6, 6), 18, 96),
  );

  let cohesionLabel = 'Ambiente equilibrado';
  let recentSummary = 'Convivência profissional no CT, com disputas naturais por espaço.';

  if (conflictCount >= 2 || atmosphere < 45) {
    cohesionLabel = 'Vestiário tenso';
    recentSummary = 'Atritos internos e descontentamento exigem mediação próxima do comando.';
  } else if (conflictCount === 1 && atmosphere < 62) {
    cohesionLabel = 'Clima alerta';
    recentSummary = 'Um foco de atrito pede atenção para não contaminar o restante do elenco.';
  } else if (atmosphere >= 80 && positiveCount >= 3) {
    cohesionLabel = 'Grupo fechado e unido';
    recentSummary = 'Lideranças positivas e boa integração fortalecem a confiança coletiva.';
  } else if (atmosphere >= 68) {
    cohesionLabel = 'Bom ambiente interno';
    recentSummary =
      rivalryCount > 0
        ? 'Clima saudável no CT, com competitividade acirrada em alguns setores.'
        : 'Elenco unido e receptivo ao trabalho semanal no CT.';
  }

  return { atmosphere, cohesionLabel, recentSummary };
}

function buildInitialDressingRoom(
  club: Club,
  seniorPlayers: Player[],
  youthPlayers: Player[],
  season: number,
  round: number,
): DressingRoomState {
  const rng = createSeededRng(`dr_init_${club.id}_${season}`);
  const sortedByLeadership = [...seniorPlayers].sort((a, b) => {
    const scoreA =
      getPersonalityTraits(a).leadership * 0.55 +
      getPersonalityTraits(a).professionalism * 0.2 +
      (a.age >= 26 ? 12 : 0) +
      (a.isHomegrown ? 6 : 0);
    const scoreB =
      getPersonalityTraits(b).leadership * 0.55 +
      getPersonalityTraits(b).professionalism * 0.2 +
      (b.age >= 26 ? 12 : 0) +
      (b.isHomegrown ? 6 : 0);
    return scoreB - scoreA;
  });

  const captainId = sortedByLeadership[0]?.id;
  const leaderIds = sortedByLeadership.slice(0, Math.min(3, sortedByLeadership.length)).map((p) => p.id);

  const relations: PlayerPeerRelation[] = [];
  const usedPairs = new Set<string>();
  const addRelation = (
    pA: Player,
    pB: Player,
    type: PeerRelationType,
    strength: number,
    note: string,
  ) => {
    if (pA.id === pB.id) return;
    const key = [pA.id, pB.id].sort().join('__');
    if (usedPairs.has(key)) return;
    usedPairs.add(key);
    relations.push({
      id: `rel_${club.id}_${key}`,
      clubId: club.id,
      playerAId: pA.id,
      playerBId: pB.id,
      type,
      strength: clamp(Math.round(strength), -100, 100),
      startedSeason: season,
      startedRound: round,
      lastUpdatedRound: round,
      note,
    });
  };

  // 1. Mentorship: Captain/leader mentoring a young senior or top youth academy prospect
  const mentor = sortedByLeadership[0];
  const youngTargets = [
    ...seniorPlayers.filter((p) => p.id !== mentor?.id && p.age <= 21),
    ...youthPlayers.filter((p) => p.age >= 16).sort((a, b) => b.potential - a.potential),
  ];
  if (mentor && youngTargets.length > 0) {
    const mentee = youngTargets[0];
    addRelation(
      mentor,
      mentee,
      'mentoria',
      68 + rng() * 14,
      `${mentor.name} apadrinha a evolução e adaptação de ${mentee.name} no clube.`,
    );
  }

  // 2. Friendships (sociable / same-region / similar-age pairs)
  const sociablePool = [...seniorPlayers].sort(
    (a, b) => getPersonalityTraits(b).sociability - getPersonalityTraits(a).sociability,
  );
  let friendshipsAdded = 0;
  for (let i = 0; i < sociablePool.length && friendshipsAdded < 3; i++) {
    const a = sociablePool[i];
    const partner = sociablePool.find(
      (b) =>
        b.id !== a.id &&
        Math.abs(a.age - b.age) <= 5 &&
        !usedPairs.has([a.id, b.id].sort().join('__')) &&
        (a.nationality === b.nationality || getPersonalityTraits(b).sociability >= 58),
    );
    if (partner) {
      addRelation(
        a,
        partner,
        'amizade',
        62 + rng() * 20,
        'Boa sintonia dentro e fora do CT; costumam trabalhar juntos nos treinos.',
      );
      friendshipsAdded++;
    }
  }

  // 3. Professional respect between senior leaders/key starters
  if (sortedByLeadership.length >= 2) {
    addRelation(
      sortedByLeadership[0],
      sortedByLeadership[1],
      'respeito',
      58 + rng() * 18,
      'Respeito mútuo na condução do vestiário e na cobrança diária.',
    );
  }

  // 4. Healthy positional competition (same position, competitive players)
  const byPos = new Map<string, Player[]>();
  for (const p of seniorPlayers) {
    const arr = byPos.get(p.position) || [];
    arr.push(p);
    byPos.set(p.position, arr);
  }
  let posDisputes = 0;
  for (const [, list] of byPos.entries()) {
    if (list.length >= 2 && posDisputes < 2) {
      const sorted = [...list].sort((a, b) => b.overall - a.overall);
      const a = sorted[0];
      const b = sorted[1];
      if (Math.abs(a.overall - b.overall) <= 8) {
        const compSum = getPersonalityTraits(a).competitiveness + getPersonalityTraits(b).competitiveness;
        const type: PeerRelationType = compSum >= 152 && rng() < 0.45 ? 'rivalidade' : 'disputa_posicao';
        addRelation(
          a,
          b,
          type,
          type === 'rivalidade' ? -24 - rng() * 16 : -6 - rng() * 10,
          type === 'rivalidade'
            ? `Disputa intensa pela vaga de ${a.position} gerou clima competitivo entre os dois.`
            : `Briga direta e profissional pela titularidade na posição de ${a.position}.`,
        );
        posDisputes++;
      }
    }
  }

  // Build affinity groups (2–3 natural groups)
  const affinityGroups: DressingRoomAffinityGroup[] = [];
  const veteranLeaders = seniorPlayers.filter((p) => p.age >= 27).slice(0, 5);
  if (veteranLeaders.length >= 3) {
    affinityGroups.push({
      id: `grp_vet_${club.id}`,
      name: 'Núcleo Experiente',
      description: 'Jogadores mais rodados que ajudam a ditar o ritmo dos treinos.',
      memberIds: veteranLeaders.map((p) => p.id),
    });
  }
  const homegrownAndYouth = seniorPlayers.filter((p) => p.isHomegrown || p.age <= 22).slice(0, 5);
  if (homegrownAndYouth.length >= 2) {
    affinityGroups.push({
      id: `grp_base_${club.id}`,
      name: 'Crias & Jovens',
      description: 'Atletas jovens e formados no clube que compartilham a rotina de adaptação.',
      memberIds: homegrownAndYouth.map((p) => p.id),
    });
  }
  const foreignPlayers = seniorPlayers.filter((p) => p.nationality !== club.country);
  if (foreignPlayers.length >= 2) {
    affinityGroups.push({
      id: `grp_intl_${club.id}`,
      name: 'Grupo Internacional',
      description: 'Estrangeiros do elenco que se apoiam na adaptação ao país e ao idioma.',
      memberIds: foreignPlayers.slice(0, 5).map((p) => p.id),
    });
  }

  const { atmosphere, cohesionLabel, recentSummary } = computeDressingRoomAtmosphere(
    seniorPlayers,
    relations,
    leaderIds,
  );

  return {
    clubId: club.id,
    atmosphere,
    cohesionLabel,
    captainId,
    leaderIds,
    affinityGroups,
    relations,
    recentSummary,
  };
}

/**
 * Idempotent initializer & legacy-save migration for the behavioral system.
 */
export function migrateBehavioralSystemState(state: GameState): GameState {
  const userClub = state.clubs[state.userClubId];
  if (!userClub) return state;

  const starterSet = new Set(userClub.tactics?.starterIds || []);
  const existingSystem = state.behaviorSystem;
  const nextPlayers: Record<string, Player> = { ...state.players };

  // Hydrate user club senior + youth players first (and any player lacking extended axes)
  const userSeniorPlayers: Player[] = [];
  const userYouthPlayers: Player[] = [];

  for (const [id, p] of Object.entries(nextPlayers)) {
    if (p.clubId === state.userClubId && isPlayerActive(p)) {
      const hydrated = ensurePlayerBehaviorProfile(
        p,
        userClub,
        state.season,
        state.currentRound,
        state.playerTrust?.[id],
        starterSet.has(id),
        existingSystem?.dressingRooms?.[state.userClubId],
      );
      nextPlayers[id] = hydrated;
      if (isYouthAcademyPlayer(hydrated)) {
        userYouthPlayers.push(hydrated);
      } else if (isSeniorSquadPlayer(hydrated)) {
        userSeniorPlayers.push(hydrated);
      }
    } else if (
      p.personality &&
      (p.personality.leadership == null ||
        p.personality.vanity == null ||
        p.personality.resilience == null ||
        p.personality.sociability == null ||
        p.personality.discipline == null ||
        p.personality.competitiveness == null)
    ) {
      nextPlayers[id] = ensurePlayerIdentity(p);
    }
  }

  let userDressingRoom = existingSystem?.dressingRooms?.[state.userClubId];
  if (!userDressingRoom) {
    userDressingRoom = buildInitialDressingRoom(
      userClub,
      userSeniorPlayers,
      userYouthPlayers,
      state.season,
      state.currentRound,
    );
  } else {
    // Clean any relations pointing to departed/retired players
    const validIds = new Set([
      ...userSeniorPlayers.map((p) => p.id),
      ...userYouthPlayers.map((p) => p.id),
    ]);
    const cleanedRelations = userDressingRoom.relations.filter(
      (r) => validIds.has(r.playerAId) && validIds.has(r.playerBId),
    );
    const validLeaders = userDressingRoom.leaderIds.filter((id) => validIds.has(id));
    const captainId =
      userDressingRoom.captainId && validIds.has(userDressingRoom.captainId)
        ? userDressingRoom.captainId
        : validLeaders[0] || userSeniorPlayers[0]?.id;
    const { atmosphere, cohesionLabel, recentSummary } = computeDressingRoomAtmosphere(
      userSeniorPlayers,
      cleanedRelations,
      validLeaders,
    );
    userDressingRoom = {
      ...userDressingRoom,
      captainId,
      leaderIds: validLeaders.length > 0 ? validLeaders : captainId ? [captainId] : [],
      relations: cleanedRelations,
      atmosphere,
      cohesionLabel,
      recentSummary,
    };
  }

  // Re-sync standing & situation tags with finalized dressing room
  for (const p of [...userSeniorPlayers, ...userYouthPlayers]) {
    const cur = nextPlayers[p.id];
    if (cur?.behavior) {
      nextPlayers[p.id] = {
        ...cur,
        behavior: {
          ...cur.behavior,
          currentSituationTag: derivePlayerSituationTag(
            cur,
            cur.behavior.coachRelation,
            cur.behavior.personalLife,
            starterSet.has(cur.id),
            userDressingRoom.relations,
          ),
          squadStandingLabel: deriveSquadStandingLabel(cur, starterSet.has(cur.id), userDressingRoom),
        },
      };
    }
  }

  const nextBehaviorSystem: ClubBehavioralSystemState = {
    version: BEHAVIOR_SYSTEM_VERSION,
    dressingRooms: {
      ...(existingSystem?.dressingRooms || {}),
      [state.userClubId]: userDressingRoom,
    },
    pendingSituations: Array.isArray(existingSystem?.pendingSituations)
      ? existingSystem!.pendingSituations
      : [],
    agentOutreaches: Array.isArray(existingSystem?.agentOutreaches)
      ? existingSystem!.agentOutreaches
      : [],
    activeDialogues: existingSystem?.activeDialogues || {},
    recentDialogueSummaries: Array.isArray(existingSystem?.recentDialogueSummaries)
      ? existingSystem!.recentDialogueSummaries
      : [],
    lastPersonalEventRound: existingSystem?.lastPersonalEventRound ?? 0,
    lastAgentOutreachRound: existingSystem?.lastAgentOutreachRound ?? 0,
    processedEventIds: Array.isArray(existingSystem?.processedEventIds)
      ? existingSystem!.processedEventIds.slice(-80)
      : [],
    leaveRequests: Array.isArray(existingSystem?.leaveRequests)
      ? existingSystem!.leaveRequests
      : [],
    leaveHistory: Array.isArray(existingSystem?.leaveHistory)
      ? existingSystem!.leaveHistory.slice(-40)
      : [],
  };

  return {
    ...state,
    players: nextPlayers,
    behaviorSystem: nextBehaviorSystem,
  };
}

export function initializeBehavioralSystem(state: GameState): GameState {
  return migrateBehavioralSystemState(state);
}

/**
 * Integrates a newly signed, loaned-in, or promoted player cleanly into the behavioral layer.
 */
export function onPlayerJoinedUserClub(
  state: GameState,
  playerId: string,
  origin: 'transfer' | 'loan' | 'youth_promotion',
): GameState {
  const migrated = migrateBehavioralSystemState(state);
  const player = migrated.players[playerId];
  const userClub = migrated.clubs[migrated.userClubId];
  if (!player || !userClub) return migrated;

  const dr = migrated.behaviorSystem!.dressingRooms[userClub.id];
  const isStarter = userClub.tactics.starterIds.includes(playerId);
  let updated = ensurePlayerBehaviorProfile(
    player,
    userClub,
    migrated.season,
    migrated.currentRound,
    migrated.playerTrust?.[playerId],
    isStarter,
    dr,
  );

  if (updated.behavior) {
    const isForeign = updated.nationality !== userClub.country;
    const adaptation =
      origin === 'youth_promotion'
        ? Math.max(85, updated.behavior.personalLife.cityAdaptation)
        : isForeign
          ? 48
          : 66;
    updated = {
      ...updated,
      behavior: {
        ...updated.behavior,
        personalLife: {
          ...updated.behavior.personalLife,
          cityAdaptation: adaptation,
        },
      },
    };
    updated = recordPlayerMemory(updated, {
      id: `mem_join_${origin}_${migrated.season}_${migrated.currentRound}_${playerId}`,
      season: migrated.season,
      round: migrated.currentRound,
      kind: 'decisao',
      summary:
        origin === 'youth_promotion'
          ? `Promovido ao elenco profissional do ${userClub.shortName} com apoio da comissão.`
          : origin === 'loan'
            ? `Chegou por empréstimo ao ${userClub.shortName} buscando minutos e sequência.`
            : `Contratado pelo ${userClub.shortName} e iniciou processo de adaptação ao elenco.`,
      sentiment: 'positivo',
      impactWeight: 7,
    });
  }

  // Pair with captain/leader for mentorship if young or foreign newcomer
  const nextRelations = [...(dr?.relations || [])];
  if (
    dr?.captainId &&
    dr.captainId !== playerId &&
    (origin === 'youth_promotion' || updated.age <= 21 || updated.nationality !== userClub.country)
  ) {
    const key = [dr.captainId, playerId].sort().join('__');
    if (!nextRelations.some((r) => [r.playerAId, r.playerBId].sort().join('__') === key)) {
      const cap = migrated.players[dr.captainId];
      if (cap) {
        nextRelations.push({
          id: `rel_${userClub.id}_${key}`,
          clubId: userClub.id,
          playerAId: dr.captainId,
          playerBId: playerId,
          type: origin === 'youth_promotion' ? 'mentoria' : 'respeito',
          strength: 56,
          startedSeason: migrated.season,
          startedRound: migrated.currentRound,
          lastUpdatedRound: migrated.currentRound,
          note:
            origin === 'youth_promotion'
              ? `${cap.name} assumiu papel de referência na transição de ${updated.name} ao profissional.`
              : `${cap.name} ajudou ${updated.name} nos primeiros passos dentro do vestiário.`,
        });
      }
    }
  }

  const nextPlayers = { ...migrated.players, [playerId]: updated };
  const seniorSquad = Object.values(nextPlayers).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
  );
  const { atmosphere, cohesionLabel, recentSummary } = computeDressingRoomAtmosphere(
    seniorSquad,
    nextRelations,
    dr?.leaderIds || [],
  );

  return {
    ...migrated,
    players: nextPlayers,
    behaviorSystem: {
      ...migrated.behaviorSystem!,
      dressingRooms: {
        ...migrated.behaviorSystem!.dressingRooms,
        [userClub.id]: {
          ...dr,
          relations: nextRelations,
          atmosphere,
          cohesionLabel,
          recentSummary,
        },
      },
    },
  };
}

export interface MatchBehavioralModifiers {
  teamCohesionMod: number; // -0.03 to +0.03
  leadershipAuraMod: number; // 0 to +0.025
  playerModifiers: Record<
    string,
    {
      focusMod: number; // -0.045 to +0.03
      resilienceMod: number; // -0.02 to +0.03
      disciplineCardFactor: number; // 0.78 to 1.28
      tacticalAdaptMod: number; // -0.02 to +0.02
      subFrictionSensitive: boolean;
    }
  >;
}

/**
 * Computes gradual, coherent behavioral modifiers for match simulation.
 * Strictly bounded so technical and physical attributes always remain primary.
 */
export function computeMatchBehavioralModifiers(
  state: GameState,
  clubId: string,
): MatchBehavioralModifiers {
  const club = state.clubs[clubId];
  const dr = state.behaviorSystem?.dressingRooms?.[clubId];
  const atmosphere = dr?.atmosphere ?? 68;
  const teamCohesionMod = clamp(((atmosphere - 65) / 35) * 0.028, -0.028, 0.028);

  const starters = (club?.tactics.starterIds || [])
    .map((id) => state.players[id])
    .filter((p): p is Player => Boolean(p));

  const hasCaptainOnPitch = Boolean(dr?.captainId && starters.some((p) => p.id === dr.captainId));
  const highLeadersCount = starters.filter((p) => getPersonalityTraits(p).leadership >= 76).length;
  const leadershipAuraMod = clamp(
    (hasCaptainOnPitch ? 0.012 : 0) + Math.min(2, highLeadersCount) * 0.006,
    0,
    0.024,
  );

  const playerModifiers: MatchBehavioralModifiers['playerModifiers'] = {};
  const clubPlayers = Object.values(state.players).filter(
    (p) => p.clubId === clubId && isSeniorSquadPlayer(p),
  );

  for (const p of clubPlayers) {
    const traits = getPersonalityTraits(p);
    const beh = p.behavior;
    const lifeFocus = beh?.personalLife.activeEffect?.focusModifier ?? 0;
    const adaptPenalty =
      beh && beh.personalLife.cityAdaptation < 55
        ? -((55 - beh.personalLife.cityAdaptation) / 55) * 0.018
        : 0;
    const coachFactor = beh ? ((beh.coachRelation.trust - 60) / 40) * 0.016 : 0;
    const profStability = ((traits.professionalism - 60) / 40) * 0.012;

    const focusMod = clamp(lifeFocus + adaptPenalty + coachFactor + profStability, -0.045, 0.03);
    const resilienceMod = clamp(((traits.resilience - 58) / 42) * 0.024, -0.02, 0.025);
    const disciplineCardFactor = clamp(
      1 + ((60 - traits.discipline) * 0.0045 + (55 - traits.temperament) * 0.0035),
      0.78,
      1.28,
    );
    const tacticalAdaptMod = clamp(
      ((traits.discipline - 60) / 40) * 0.015 +
        (beh ? ((beh.coachRelation.projectIdentification - 60) / 40) * 0.01 : 0),
      -0.02,
      0.02,
    );
    const subFrictionSensitive =
      (traits.temperament <= 46 || traits.vanity >= 72) && traits.professionalism < 78;

    playerModifiers[p.id] = {
      focusMod,
      resilienceMod,
      disciplineCardFactor,
      tacticalAdaptMod,
      subFrictionSensitive,
    };
  }

  return {
    teamCohesionMod,
    leadershipAuraMod,
    playerModifiers,
  };
}

/**
 * Behavioral modifiers for contract renewals & negotiation engine (loyalty, trust, broken promises).
 */
export function getBehavioralRenewalModifiers(
  state: GameState,
  playerId: string,
): {
  wageToleranceMultiplier: number; // < 1.0 means willing to accept lower raise/wage (loyal)
  refusingRenewal: boolean;
  refusalReason?: string;
} {
  const player = state.players[playerId];
  if (!player) return { wageToleranceMultiplier: 1.0, refusingRenewal: false };

  const traits = getPersonalityTraits(player);
  const beh = player.behavior;
  let mult = 1.0;

  if (traits.loyalty >= 76 && (beh?.coachRelation.trust ?? 65) >= 65) {
    mult -= 0.09; // Loyal player accepts a more modest wage to stay
  } else if (traits.loyalty >= 68 && player.isHomegrown) {
    mult -= 0.05;
  }
  if (traits.ambition >= 80 || traits.vanity >= 78) {
    mult += 0.07;
  }
  if (beh?.coachRelation.status === 'aliado') {
    mult -= 0.04;
  } else if (beh?.coachRelation.status === 'frustrado' || beh?.coachRelation.status === 'rompido') {
    mult += 0.12;
  }

  const brokenMemories = (beh?.memories || []).filter((m) => m.kind === 'promessa_quebrada').length;
  const brokenPromises = (beh?.activePromises || []).filter((pr) => pr.status === 'quebrada').length;

  if (
    beh &&
    (beh.coachRelation.status === 'rompido' || (brokenPromises > 0 && beh.coachRelation.trust < 40))
  ) {
    return {
      wageToleranceMultiplier: clamp(mult, 0.85, 1.25),
      refusingRenewal: true,
      refusalReason: `${player.name} não confia no projeto atual após promessas descumpridas e pediu para reavaliar sua permanência antes de discutir renovação.`,
    };
  }
  if (brokenMemories > 0) {
    mult += 0.05 * Math.min(2, brokenMemories);
  }

  return {
    wageToleranceMultiplier: clamp(mult, 0.84, 1.25),
    refusingRenewal: false,
  };
}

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

const LEGAL_STATUS_LABELS: Record<LegalStatus, string> = {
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
  let preferredConfidant: PersonalDisclosureReadiness['preferredConfidant'] = 'familia';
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

function pickEligiblePersonalEvent(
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
 * Pure read-only check for temporary behavioral/disciplinary/legal unavailability.
 * Kept strictly separate from medical injury checks (isPlayerUnavailableDueToInjury).
 */
const MAX_LEAVE_HISTORY = 40;

export const PERSONAL_LEAVE_LABELS: Record<PersonalLeaveReason, string> = {
  casamento: 'Licença para casamento',
  nascimento_adocao: 'Licença-paternidade (nascimento/adoção)',
  saude_familiar: 'Acompanhamento de saúde familiar',
  falecimento_familiar: 'Licença por luto familiar',
  mudanca_emergencia: 'Mudança ou emergência familiar',
  motivo_pessoal_sigiloso: 'Licença por motivo pessoal',
};

/**
 * Pure read-only check for an active approved personal leave.
 * Strictly distinct from medical injury, suspension, or disciplinary action.
 */
function hasLeaveStarted(
  leave: ActivePersonalLeave,
  currentRound?: number,
  currentSeason?: number,
): boolean {
  if (currentRound === undefined) return true;
  if (currentSeason !== undefined) {
    if (currentSeason > leave.startedSeason) return true;
    if (currentSeason < leave.startedSeason) return false;
  }
  return currentRound >= leave.startedRound;
}

export function isPlayerOnApprovedLeave(
  player: Player,
  currentRound?: number,
  currentSeason?: number,
): boolean {
  const leave = player.behavior?.personalLife.activeLeave;
  if (!leave) return false;
  if (!hasLeaveStarted(leave, currentRound, currentSeason)) return false;
  return leave.matchesRemaining > 0 || leave.trainingDaysRemaining > 0;
}

/**
 * Pure read-only check: player is currently absent from training due to approved personal leave.
 * Strictly keyed on `trainingDaysRemaining` (never conflated with `matchesRemaining`).
 */
export function isPlayerAbsentFromTrainingByLeave(
  player: Player,
  currentRound?: number,
  currentSeason?: number,
): boolean {
  const leave = player.behavior?.personalLife.activeLeave;
  if (!leave) return false;
  if (!hasLeaveStarted(leave, currentRound, currentSeason)) return false;
  return leave.trainingDaysRemaining > 0;
}

/**
 * Pure read-only check: player is currently unavailable for matches due to approved personal leave.
 * Strictly keyed on `matchesRemaining` (never conflated with `trainingDaysRemaining`).
 */
export function isPlayerUnavailableForMatchByLeave(
  player: Player,
  currentRound?: number,
  currentSeason?: number,
): boolean {
  const leave = player.behavior?.personalLife.activeLeave;
  if (!leave) return false;
  if (!hasLeaveStarted(leave, currentRound, currentSeason)) return false;
  return leave.matchesRemaining > 0;
}

/**
 * Returns the canonical non-overlapping unavailability reason for a player,
 * never conflating personal leave with medical injury or disciplinary action.
 */
export function getPlayerUnavailabilityReason(
  player: Player,
  currentRound?: number,
  currentSeason?: number,
): 'lesao' | 'licenca_pessoal' | 'afastamento_disciplinar' | null {
  if (isPlayerUnavailableDueToInjury(player)) return 'lesao';
  const leave = player.behavior?.personalLife.activeLeave;
  if (leave && leave.matchesRemaining > 0 && hasLeaveStarted(leave, currentRound, currentSeason)) {
    return 'licenca_pessoal';
  }
  if ((player.behavior?.personalLife.activeEffect?.unavailableRoundsRemaining ?? 0) > 0) {
    return 'afastamento_disciplinar';
  }
  return null;
}

/**
 * Pure read-only check for temporary non-medical unavailability (approved leave OR disciplinary/legal).
 * Kept strictly separate from medical injury checks (isPlayerUnavailableDueToInjury).
 */
export function isPlayerUnavailableBehaviorally(
  player: Player,
  currentRound?: number,
  currentSeason?: number,
): boolean {
  const leave = player.behavior?.personalLife.activeLeave;
  const leaveActive = Boolean(
    leave && leave.matchesRemaining > 0 && hasLeaveStarted(leave, currentRound, currentSeason),
  );
  return (
    (player.behavior?.personalLife.activeEffect?.unavailableRoundsRemaining ?? 0) > 0 ||
    leaveActive
  );
}

/**
 * Determines who the player approaches, whether personal details are disclosed,
 * and whether the request requires direct CEO approval (respecting department autonomy).
 */
export function resolvePersonalLeaveRouting(
  player: Player,
  reason: PersonalLeaveReason,
  urgency: PersonalLeaveUrgency,
  requestedMatches: number,
): {
  recipient: PersonalLeaveRecipient;
  disclosedReason: boolean;
  requiresCEODecision: boolean;
  privacy: PersonalEventPrivacyLevel;
  playerMessage: string;
} {
  const traits = getPersonalityTraits(player);
  const trust = player.behavior?.coachRelation.trust ?? 62;
  const isYouth = player.squadLevel === 'youth';

  // Reserved or low-trust players may withhold personal details
  const disclosedReason =
    reason === 'motivo_pessoal_sigiloso'
      ? false
      : traits.sociability >= 40 || trust >= 52 || urgency === 'critica';

  const requiresCEODecision =
    requestedMatches >= 3 || urgency === 'critica' || reason === 'falecimento_familiar';

  let recipient: PersonalLeaveRecipient;
  if (isYouth && !requiresCEODecision) {
    recipient = 'diretor_base';
  } else if (requiresCEODecision || (trust >= 74 && traits.sociability >= 60)) {
    recipient = 'ceo';
  } else if (requestedMatches <= 1 && urgency !== 'alta') {
    recipient = 'treinador';
  } else {
    recipient = 'diretor_futebol';
  }

  const privacy: PersonalEventPrivacyLevel =
    !disclosedReason || reason === 'saude_familiar' || reason === 'motivo_pessoal_sigiloso'
      ? 'privado'
      : reason === 'mudanca_emergencia'
        ? 'clube'
        : 'clube';

  const reasonText = disclosedReason
    ? PERSONAL_LEAVE_LABELS[reason].toLowerCase()
    : 'um assunto pessoal que prefiro manter em reserva';
  const tonePrefix =
    trust >= 70
      ? 'Tenho total confiança no clube, por isso estou sendo transparente:'
      : traits.sociability < 44
        ? 'Com todo respeito e discrição,'
        : 'Gostaria de alinhar um pedido com o clube:';

  const playerMessage = `${tonePrefix} solicito ${requestedMatches} partida(s) de ${reasonText}.`;

  return {
    recipient,
    disclosedReason,
    requiresCEODecision,
    privacy,
    playerMessage,
  };
}

/**
 * Creates a personal leave request without applying any punishment, morale loss,
 * or contractual penalty. Prevents duplicate pending requests and overlapping leaves.
 */
export function createPersonalLeaveRequest(
  state: GameState,
  playerId: string,
  params: {
    reason: PersonalLeaveReason;
    urgency: PersonalLeaveUrgency;
    requestedMatches: number;
    requestedTrainingDays?: number;
    startRound?: number;
    recipientOverride?: PersonalLeaveRecipient;
    discloseReasonOverride?: boolean;
    privacyOverride?: PersonalEventPrivacyLevel;
  },
): {
  state: GameState;
  created: boolean;
  request?: PersonalLeaveRequest;
  error?: string;
} {
  const migrated = migrateBehavioralSystemState(state);
  const system = migrated.behaviorSystem;
  const player = migrated.players[playerId];
  const userClub = migrated.clubs[migrated.userClubId];
  if (!system || !player || !player.behavior || !userClub) {
    return { state: migrated, created: false, error: 'Atleta indisponível.' };
  }
  if (player.clubId !== userClub.id) {
    return {
      state: migrated,
      created: false,
      error: 'Apenas atletas pertencentes ao clube podem solicitar licença aqui.',
    };
  }

  if (isPlayerOnApprovedLeave(player)) {
    return { state: migrated, created: false, error: 'Atleta já possui uma licença pessoal ativa.' };
  }

  const existingPending = (system.leaveRequests || []).find(
    (r) => r.playerId === playerId && r.status === 'pendente',
  );
  if (existingPending) {
    return { state: migrated, created: false, error: 'Já existe uma solicitação de licença pendente para este atleta.' };
  }

  const requestedMatches = Math.max(1, Math.min(8, Math.round(params.requestedMatches)));
  const requestedTrainingDays = Math.max(
    1,
    Math.min(24, Math.round(params.requestedTrainingDays ?? requestedMatches * 3)),
  );
  const startRound = Math.max(
    migrated.currentRound,
    params.startRound ?? migrated.currentRound,
  );
  const routing = resolvePersonalLeaveRouting(player, params.reason, params.urgency, requestedMatches);
  const disclosedReason =
    params.discloseReasonOverride !== undefined
      ? params.discloseReasonOverride && params.reason !== 'motivo_pessoal_sigiloso'
      : routing.disclosedReason;
  const privacy: PersonalEventPrivacyLevel =
    params.privacyOverride ?? (disclosedReason ? routing.privacy : 'privado');

  const request: PersonalLeaveRequest = {
    id: `leave_${migrated.season}_${migrated.currentRound}_${playerId}_${params.reason}`,
    playerId,
    playerName: player.name,
    clubId: userClub.id,
    reason: disclosedReason ? params.reason : 'motivo_pessoal_sigiloso',
    disclosedReason,
    urgency: params.urgency,
    requestedMatches,
    requestedTrainingDays,
    requestedSeason: migrated.season,
    requestedRound: migrated.currentRound,
    startRound,
    recipient: params.recipientOverride ?? routing.recipient,
    requiresCEODecision: routing.requiresCEODecision,
    privacy,
    status: 'pendente',
    playerMessage: routing.playerMessage,
  };

  // No morale loss, trust loss, or contractual penalty for requesting leave
  const nextBehaviorSystem: ClubBehavioralSystemState = {
    ...system,
    leaveRequests: [request, ...(system.leaveRequests || [])],
  };

  return {
    state: {
      ...migrated,
      behaviorSystem: nextBehaviorSystem,
    },
    created: true,
    request,
  };
}

/**
 * Resolves a pending personal leave request: approve, negotiate duration, or refuse with justification.
 * Respects club hierarchy (requiresCEODecision requests require 'ceo'), avoids double-counting
 * overlapping absences, and publishes news strictly when justified and privacy permits.
 */
export function resolvePersonalLeaveRequest(
  state: GameState,
  requestId: string,
  decision: {
    action: 'aprovar' | 'negociar' | 'recusar';
    decidedBy: PersonalLeaveRecipient;
    approvedMatches?: number;
    approvedTrainingDays?: number;
    decisionNote?: string;
    publishNews?: boolean;
  },
): {
  state: GameState;
  resolved: boolean;
  request?: PersonalLeaveRequest;
  newsArticle?: NewsArticle;
  error?: string;
} {
  const migrated = migrateBehavioralSystemState(state);
  const system = migrated.behaviorSystem;
  const userClub = migrated.clubs[migrated.userClubId];
  if (!system || !userClub) {
    return { state: migrated, resolved: false, error: 'Sistema indisponível.' };
  }

  const req = (system.leaveRequests || []).find((r) => r.id === requestId && r.status === 'pendente');
  if (!req) {
    return { state: migrated, resolved: false, error: 'Solicitação de licença não encontrada ou já resolvida.' };
  }

  // Strict hierarchy enforcement: do not allow any role (including CEO) to decide on behalf of another department
  if (req.requiresCEODecision && decision.decidedBy !== 'ceo') {
    return {
      state: migrated,
      resolved: false,
      error: 'Esta licença exige decisão direta do CEO.',
    };
  }
  if (!req.requiresCEODecision && decision.decidedBy !== req.recipient) {
    return {
      state: migrated,
      resolved: false,
      error: `Esta solicitação rotineira compete exclusivamente ao responsável designado (${req.recipient}).`,
    };
  }

  // Refusals must be grounded/justified
  if (decision.action === 'recusar' && (!decision.decisionNote || decision.decisionNote.trim().length < 5)) {
    return {
      state: migrated,
      resolved: false,
      error: 'A recusa de licença pessoal precisa de justificativa fundamentada.',
    };
  }

  const player = migrated.players[req.playerId];
  if (!player || !player.behavior) {
    return { state: migrated, resolved: false, error: 'Atleta indisponível.' };
  }

  const remainingRequests = (system.leaveRequests || []).filter((r) => r.id !== requestId);
  const nextPlayers = { ...migrated.players };
  let newsArticle: NewsArticle | undefined;
  let updatedReq: PersonalLeaveRequest;

  if (decision.action === 'recusar') {
    const traits = getPersonalityTraits(player);
    updatedReq = {
      ...req,
      status: 'recusada',
      resolvedBy: decision.decidedBy,
      decisionNote: decision.decisionNote!.trim(),
      resolvedSeason: migrated.season,
      resolvedRound: migrated.currentRound,
    };
    const trustDelta = req.urgency === 'critica' ? -8 : traits.professionalism >= 72 ? -2 : -4;
    const nextRel = { ...player.behavior.coachRelation };
    nextRel.trust = clamp(nextRel.trust + trustDelta, 5, 100);
    const derived = deriveCoachRelationStatus(nextRel);
    nextRel.status = derived.status;
    nextRel.statusLabel = derived.statusLabel;

    let updatedPlayer: Player = {
      ...player,
      behavior: {
        ...player.behavior,
        coachRelation: nextRel,
      },
    };
    updatedPlayer = recordPlayerMemory(updatedPlayer, {
      id: `mem_leave_ref_${req.id}`,
      season: migrated.season,
      round: migrated.currentRound,
      kind: 'vida_pessoal',
      summary: `Pedido de licença pessoal recusado com justificativa (${updatedReq.decisionNote}).`,
      sentiment: req.urgency === 'critica' ? 'negativo' : 'neutro',
      impactWeight: req.urgency === 'critica' ? 7 : 4,
    });
    nextPlayers[player.id] = updatedPlayer;
  } else {
    const approvedMatches = Math.max(
      1,
      Math.min(
        8,
        Math.round(
          decision.action === 'negociar'
            ? decision.approvedMatches ?? req.requestedMatches
            : req.requestedMatches,
        ),
      ),
    );
    const approvedTrainingDays = Math.max(
      1,
      Math.min(
        24,
        Math.round(
          decision.approvedTrainingDays ?? approvedMatches * 3,
        ),
      ),
    );

    // If approved on/after the originally planned start date (including cross-season late
    // approval of a pending S1 R38 request approved in S2 R1), start immediately so the
    // leave never gets stuck waiting for an unreachable round (e.g., S2 R39).
    // Legacy saves missing requestedSeason with startRound past totalRounds also start now.
    const reqSeason = req.requestedSeason ?? migrated.season;
    const seasonLen = Math.max(1, migrated.totalRounds || 32);
    const approvedAfterPlannedStart =
      migrated.season > reqSeason ||
      (migrated.season === reqSeason && migrated.currentRound >= req.startRound) ||
      (req.requestedSeason === undefined && req.startRound > seasonLen);
    const startedSeason = approvedAfterPlannedStart ? migrated.season : reqSeason;
    const startedRound = approvedAfterPlannedStart ? migrated.currentRound : req.startRound;

    // Do NOT subtract activeInjury.roundsRemaining upfront.
    // advanceBehavioralRound applies a single unified rule: leave is paused while medically injured
    // (whether the injury started before or after approval) and resumes once cleared.
    const activeLeave: ActivePersonalLeave = {
      requestId: req.id,
      reason: req.reason,
      label: PERSONAL_LEAVE_LABELS[req.reason],
      privacy: req.privacy,
      startedSeason,
      startedRound,
      matchesRemaining: approvedMatches,
      trainingDaysRemaining: approvedTrainingDays,
      totalMatchesApproved: approvedMatches,
    };

    updatedReq = {
      ...req,
      status: decision.action === 'negociar' ? 'negociada' : 'aprovada',
      approvedMatches,
      approvedTrainingDays,
      endRound: req.startRound + approvedMatches - 1,
      resolvedBy: decision.decidedBy,
      decisionNote: decision.decisionNote?.trim(),
      resolvedSeason: migrated.season,
      resolvedRound: migrated.currentRound,
    };

    const nextRel = { ...player.behavior.coachRelation };
    nextRel.trust = clamp(nextRel.trust + (decision.action === 'aprovar' ? 3 : 1), 5, 100);
    const derived = deriveCoachRelationStatus(nextRel);
    nextRel.status = derived.status;
    nextRel.statusLabel = derived.statusLabel;

    let updatedPlayer: Player = {
      ...player,
      morale: clamp(player.morale + 2, 18, 99),
      behavior: {
        ...player.behavior,
        coachRelation: nextRel,
        personalLife: {
          ...player.behavior.personalLife,
          activeLeave,
        },
        currentSituationTag: activeLeave.label,
      },
    };
    updatedPlayer = recordPlayerMemory(updatedPlayer, {
      id: `mem_leave_app_${req.id}`,
      season: migrated.season,
      round: migrated.currentRound,
      kind: 'vida_pessoal',
      summary:
        decision.action === 'negociar'
          ? `Clube negociou licença pessoal (${approvedMatches} partida(s)).`
          : `Clube aprovou licença pessoal (${approvedMatches} partida(s)).`,
      sentiment: 'positivo',
      impactWeight: 6,
    });
    nextPlayers[player.id] = updatedPlayer;

    // Publish news ONLY when justified, disclosed, and privacy permits (never for private/undisclosed reasons)
    const canPublish =
      Boolean(decision.publishNews || req.privacy === 'publico') &&
      req.disclosedReason &&
      req.privacy !== 'privado' &&
      req.reason !== 'motivo_pessoal_sigiloso' &&
      req.reason !== 'saude_familiar';

    if (canPublish) {
      newsArticle = createBehavioralNewsArticle({
        id: `news_leave_${req.id}`,
        season: migrated.season,
        round: migrated.currentRound,
        category: 'diretoria',
        headline: `${userClub.shortName} libera ${player.name} em licença pessoal (${approvedMatches} ${approvedMatches === 1 ? 'partida' : 'partidas'})`,
        summary: `A diretoria autorizou a liberação temporária de ${player.name} por ${PERSONAL_LEAVE_LABELS[req.reason].toLowerCase()}, respeitando o período acordado.`,
        relatedClubId: userClub.id,
        relatedPlayerId: player.id,
        privacy: req.privacy === 'publico' ? 'publico' : 'imprensa',
        verificationStatus: 'fato_confirmado',
      });
    }
  }

  const nextNewsFeed = newsArticle
    ? prependNewsArticles(migrated.newsFeed, [newsArticle])
    : migrated.newsFeed;
  const nextBehaviorSystem: ClubBehavioralSystemState = {
    ...system,
    leaveRequests: remainingRequests,
    leaveHistory: [updatedReq, ...(system.leaveHistory || [])].slice(0, MAX_LEAVE_HISTORY),
    processedEventIds: newsArticle
      ? Array.from(new Set([...system.processedEventIds, newsArticle.id])).slice(-80)
      : system.processedEventIds,
  };

  return {
    state: {
      ...migrated,
      players: nextPlayers,
      newsFeed: nextNewsFeed,
      behaviorSystem: nextBehaviorSystem,
    },
    resolved: true,
    request: updatedReq,
    newsArticle,
  };
}

/**
 * Checks whether the competent club authority exists and is not vacant,
 * reusing `owner.coach`, `owner.staff`, `owner.sportingDirector`, and `owner.vacantStaffRoles`.
 */
export function isLeaveDepartmentAvailable(
  state: GameState,
  recipient: PersonalLeaveRecipient,
): boolean {
  if (recipient === 'ceo') return true;
  const owner = state.owner;
  const vacantSet = new Set(owner.vacantStaffRoles || []);
  const staff = Array.isArray(owner.staff) ? owner.staff : [];

  if (recipient === 'treinador') {
    return Boolean(owner.coach && owner.coach.name?.trim());
  }
  if (recipient === 'diretor_futebol') {
    if (vacantSet.has('Diretor de Futebol')) return false;
    return (
      staff.some((s) => s.role === 'Diretor de Futebol' || s.id === 'staff_director') ||
      Boolean(owner.sportingDirector?.name?.trim())
    );
  }
  if (recipient === 'diretor_base') {
    if (vacantSet.has('Diretor de Base')) return false;
    return staff.some((s) => s.role === 'Diretor de Base' || s.id === 'staff_youth_director');
  }
  return false;
}

/**
 * Computes rounds elapsed between two (season, round) points across season rollovers,
 * supporting variable calendar lengths (e.g., 32- and 38-round seasons).
 */
export function roundsElapsedAcrossSeasons(
  prevSeason: number,
  prevRound: number,
  curSeason: number,
  curRound: number,
  seasonLength: number,
): number {
  if (curSeason < prevSeason) return 0;
  if (curSeason === prevSeason) return Math.max(0, curRound - prevRound);
  const safeLen = Math.max(1, seasonLength);
  const fullSeasonsBetween = curSeason - prevSeason - 1;
  const remainingInPrev = Math.max(0, safeLen - prevRound);
  return Math.max(0, fullSeasonsBetween * safeLen + remainingInPrev + curRound);
}

export const SPONTANEOUS_LEAVE_COOLDOWN_ROUNDS = 12;

/**
 * Returns true if the player already has a pending/recent personal leave request
 * within the continuous 12-round cooldown (preserved across season boundaries).
 */
export function isPlayerOnLeaveRequestCooldown(
  state: GameState,
  playerId: string,
  currentRound: number = state.currentRound,
  extraRequests: PersonalLeaveRequest[] = [],
): boolean {
  const sys = state.behaviorSystem;
  const allRequests = [
    ...extraRequests,
    ...(sys?.leaveRequests || []),
    ...(sys?.leaveHistory || []),
  ];
  const seasonLen = Math.max(1, state.totalRounds || 38);
  return allRequests.some((lr) => {
    if (lr.playerId !== playerId) return false;
    const reqSeason = lr.requestedSeason ?? state.season;
    const reqRound = lr.requestedRound ?? 1;
    const elapsed = roundsElapsedAcrossSeasons(
      reqSeason,
      reqRound,
      state.season,
      currentRound,
      seasonLen,
    );
    return elapsed < SPONTANEOUS_LEAVE_COOLDOWN_ROUNDS;
  });
}

/**
 * Autonomously evaluates and resolves routine department-owned personal leave requests
 * using the true responsible authority (`decidedBy: req.recipient`).
 * If the designated department authority is vacant/unavailable, escalates the request
 * to the CEO instead of leaving it stuck pending indefinitely.
 * Requests with `requiresCEODecision === true` or `recipient === 'ceo'` are never touched.
 */
export function processAutonomousDepartmentLeaveRequests(
  state: GameState,
  currentRound: number = state.currentRound,
): GameState {
  const migrated = migrateBehavioralSystemState(state);
  const system = migrated.behaviorSystem;
  if (!system) return migrated;

  const pendingRoutine = (system.leaveRequests || []).filter(
    (r) => r.status === 'pendente' && !r.requiresCEODecision && r.recipient !== 'ceo',
  );
  if (pendingRoutine.length === 0) return migrated;

  let working: GameState = migrated;
  const userClubId = working.userClubId;

  for (const req of pendingRoutine) {
    // Re-read current pending item in case prior iterations mutated state
    const currentReq = (working.behaviorSystem?.leaveRequests || []).find(
      (r) => r.id === req.id && r.status === 'pendente',
    );
    if (!currentReq || currentReq.requiresCEODecision || currentReq.recipient === 'ceo') {
      continue;
    }

    // Fallback when department authority is missing/vacant: escalate to CEO
    if (!isLeaveDepartmentAvailable(working, currentReq.recipient)) {
      const updatedRequests = (working.behaviorSystem?.leaveRequests || []).map((r) =>
        r.id === currentReq.id
          ? {
              ...r,
              recipient: 'ceo' as const,
              requiresCEODecision: true,
              decisionNote: `Encaminhado ao CEO por ausência de responsável disponível (${currentReq.recipient}).`,
            }
          : r,
      );
      working = {
        ...working,
        behaviorSystem: {
          ...working.behaviorSystem!,
          leaveRequests: updatedRequests,
        },
      };
      continue;
    }

    const isYouthPool = currentReq.recipient === 'diretor_base';
    const eligibleCount = Object.values(working.players).filter(
      (p) =>
        p.clubId === userClubId &&
        (isYouthPool ? isYouthAcademyPlayer(p) : isSeniorSquadPlayer(p)) &&
        !isPlayerUnavailableDueToInjury(p) &&
        !isPlayerUnavailableBehaviorally(p, currentRound, working.season),
    ).length;

    let action: 'aprovar' | 'negociar' | 'recusar' = 'aprovar';
    let approvedMatches: number | undefined;
    let decisionNote = 'Aprovado pelo departamento responsável após avaliação do pedido pessoal.';

    if (
      currentReq.reason === 'casamento' ||
      currentReq.reason === 'nascimento_adocao' ||
      currentReq.urgency === 'alta'
    ) {
      action = 'aprovar';
      decisionNote = `Aprovado por ${currentReq.recipient} considerando a natureza e urgência do pedido pessoal.`;
    } else if (currentReq.requestedMatches >= 2 && currentReq.urgency === 'baixa') {
      action = 'negociar';
      approvedMatches = 1;
      decisionNote = `Duração ajustada por ${currentReq.recipient} para 1 partida, conciliando o pedido com o calendário.`;
    } else if (currentReq.urgency === 'baixa' && eligibleCount < 13) {
      action = 'recusar';
      decisionNote = `Recusado temporariamente por ${currentReq.recipient} devido ao elenco reduzido disponível nesta rodada.`;
    }

    const result = resolvePersonalLeaveRequest(working, currentReq.id, {
      action,
      decidedBy: currentReq.recipient,
      approvedMatches,
      decisionNote,
    });
    if (result.resolved) {
      working = result.state;
    }
  }

  return working;
}

/**
 * Rare selector for sporting/behavioral occurrences (parties, alcohol/lateness, public conflicts,
 * traffic offenses). Personality traits are NOT used as indicators of criminality.
 * Prior disciplinary history may contribute to recurring sporting indiscipline.
 */
function pickEligibleDisciplinaryEvent(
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
function pickUltraRareLegalEvent(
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

/**
 * Weekly/Round behavioral processor called once per completed round in seasonEngine.ts.
 */
export function advanceBehavioralRound(state: GameState, completedRound: number): GameState {
  const migrated = migrateBehavioralSystemState(state);
  const userClub = migrated.clubs[migrated.userClubId];
  const system = migrated.behaviorSystem;
  if (!userClub || !system) return migrated;

  const rng = createSeededRng(
    `beh_round_${migrated.worldSeed || 1}_s${migrated.season}_r${completedRound}`,
  );
  const nextPlayers: Record<string, Player> = { ...migrated.players };
  const nextPlayerTrust: Record<string, number> = { ...(migrated.playerTrust || {}) };
  let nextNegotiations = migrated.negotiations ? { ...migrated.negotiations } : undefined;
  const generatedNews: NewsArticle[] = [];
  const processedIds = new Set(system.processedEventIds);

  const pushUniqueNews = (article: NewsArticle) => {
    if (!processedIds.has(article.id)) {
      processedIds.add(article.id);
      generatedNews.push(article);
    }
  };

  // Inspect user's match(es) from completedRound (supports irregular calendars & doubleheaders)
  const userFixtures = migrated.fixtures.filter(
    (f) =>
      f.round === completedRound &&
      f.played &&
      (f.homeClubId === userClub.id || f.awayClubId === userClub.id),
  );
  const userMatchesPlayed = userFixtures.length;
  const userFixture = userFixtures[userFixtures.length - 1];
  const userIsHome = userFixture ? userFixture.homeClubId === userClub.id : false;
  const userGoals = userFixture ? (userIsHome ? userFixture.homeGoals ?? 0 : userFixture.awayGoals ?? 0) : 0;
  const oppGoals = userFixture ? (userIsHome ? userFixture.awayGoals ?? 0 : userFixture.homeGoals ?? 0) : 0;
  const userOutcome: 'win' | 'draw' | 'loss' | 'none' = !userFixture
    ? 'none'
    : userGoals > oppGoals
      ? 'win'
      : userGoals < oppGoals
        ? 'loss'
        : 'draw';

  const reportPlayers = userFixture?.report?.players || {};
  const mvpId = userFixture?.report?.highlights.mvpPlayerId;
  const starterSet = new Set(userClub.tactics.starterIds);

  const dr = {
    ...system.dressingRooms[userClub.id],
    relations: [...(system.dressingRooms[userClub.id]?.relations || [])],
  };

  // Positive leadership presence buffers defeat fallout
  const leaderPlayers = dr.leaderIds
    .map((id) => nextPlayers[id])
    .filter((p): p is Player => Boolean(p && p.clubId === userClub.id));
  const hasPositiveLeaderBuffer = leaderPlayers.some(
    (l) => getPersonalityTraits(l).leadership >= 74 && (l.behavior?.coachRelation.trust ?? 65) >= 60,
  );

  let pendingSituations = system.pendingSituations
    .filter((s) => !s.resolved && s.expiresRound >= migrated.currentRound)
    .slice(0, MAX_PENDING_SITUATIONS);

  const addSituation = (sit: Omit<PendingBehavioralSituation, 'resolved'>) => {
    if (
      pendingSituations.some(
        (s) => s.entityId === sit.entityId && s.kind === sit.kind && !s.resolved,
      )
    ) {
      return;
    }
    if (pendingSituations.length >= MAX_PENDING_SITUATIONS) return;
    pendingSituations.push({ ...sit, resolved: false });
  };

  const userActivePlayers = Object.values(nextPlayers).filter(
    (p) => p.clubId === userClub.id && isPlayerActive(p),
  );
  const userSeniorPlayers = userActivePlayers.filter(isSeniorSquadPlayer);
  const userYouthPlayers = userActivePlayers.filter(isYouthAcademyPlayer);
  const userMedSupport = resolveClubMedicalSupport(migrated, userClub.id);

  // 1. Update each player's coach relationship, promises, personal life cooldown, and personality-driven morale
  const completedLeaveIds = new Set<string>();
  let nextLeaveRequests = [...(system.leaveRequests || [])];
  for (const rawPlayer of userActivePlayers) {
    let p = nextPlayers[rawPlayer.id];
    if (!p?.behavior) continue;

    const traits = getPersonalityTraits(p);
    const isYouth = isYouthAcademyPlayer(p);
    const isStarter = starterSet.has(p.id);
    const perf = reportPlayers[p.id];
    const playedMatch = Boolean(perf && perf.minutes > 0);
    const startedMatch = Boolean(perf?.started);
    const matchRating = perf?.rating ?? 0;

    const rel = { ...p.behavior.coachRelation };
    const life = { ...p.behavior.personalLife };
    let moraleDelta = 0;

    // Gradual city adaptation progress
    if (life.cityAdaptation < 92) {
      const adaptGain = traits.sociability >= 68 ? 2 : 1;
      life.cityAdaptation = clamp(life.cityAdaptation + adaptGain, 0, 100);
    }

    // Active personal life effect tick
    if (life.activeEffect && life.activeEffect.roundsRemaining > 0) {
      moraleDelta += Math.round(life.activeEffect.moraleModifier * 0.5);
      const remaining = life.activeEffect.roundsRemaining - 1;
      const prevUnavailable = life.activeEffect.unavailableRoundsRemaining ?? 0;
      const nextUnavailable =
        prevUnavailable > 0 && userMatchesPlayed > 0
          ? Math.max(0, prevUnavailable - userMatchesPlayed)
          : prevUnavailable;
      if (remaining > 0 || nextUnavailable > 0) {
        life.activeEffect = {
          ...life.activeEffect,
          roundsRemaining: Math.max(remaining, nextUnavailable),
          unavailableRoundsRemaining: nextUnavailable > 0 ? nextUnavailable : undefined,
        };
      } else {
        // Expired unconfirmed suspicion/investigation resolves neutrally (never auto-escalates to conviction)
        if (
          life.activeEffect.legalStatus === 'suspeita' ||
          life.activeEffect.legalStatus === 'investigacao'
        ) {
          life.activeLegalStatus = 'arquivado';
        } else if (
          life.activeEffect.category === 'disciplinar' &&
          life.activeLegalStatus !== 'condenacao'
        ) {
          life.activeLegalStatus = 'nenhum';
        }
        life.activeEffect = null;
      }
    }

    // Active approved personal leave tick (distinct from injury/suspension/indiscipline)
    const leaveStartSeason = life.activeLeave?.startedSeason ?? migrated.season;
    const leaveHasStarted =
      life.activeLeave &&
      (migrated.season > leaveStartSeason ||
        (migrated.season === leaveStartSeason && completedRound >= life.activeLeave.startedRound));
    if (life.activeLeave && leaveHasStarted) {
      const medicallyOut = isPlayerUnavailableDueToInjury(p);
      const prevLeaveMatches = life.activeLeave.matchesRemaining;
      // Do NOT decrement leave matches while a medical injury already prevents the player from playing
      const nextLeaveMatches =
        prevLeaveMatches > 0 && userMatchesPlayed > 0 && !medicallyOut
          ? Math.max(0, prevLeaveMatches - userMatchesPlayed)
          : prevLeaveMatches;
      const prevTrainingDays = life.activeLeave.trainingDaysRemaining;
      const trainingStep = medicallyOut ? 0 : userMatchesPlayed > 0 ? userMatchesPlayed * 3 : 1;
      const nextTrainingDays = Math.max(0, prevTrainingDays - trainingStep);

      if (nextLeaveMatches > 0 || nextTrainingDays > 0) {
        life.activeLeave = {
          ...life.activeLeave,
          matchesRemaining: nextLeaveMatches,
          trainingDaysRemaining: nextTrainingDays,
        };
      } else {
        completedLeaveIds.add(life.activeLeave.requestId);
        life.activeLeave = null;
      }
    }

    if (!isYouth && userOutcome !== 'none') {
      // Played vs benched reaction driven by personality
      if (playedMatch) {
        rel.consecutiveBenchRounds = 0;
        rel.opportunitySatisfaction = clamp(
          rel.opportunitySatisfaction + (startedMatch ? 3 : 1),
          10,
          100,
        );
        rel.fairnessPerception = clamp(rel.fairnessPerception + 1, 10, 100);

        if (matchRating >= 7.4) {
          rel.trust = clamp(rel.trust + 2, 5, 100);
          rel.respect = clamp(rel.respect + 2, 5, 100);
          moraleDelta += 2;
        }

        // Temperamental / vain player reaction to early substitution (< 65 min, not injured, not sent off)
        const subbedEarly = Boolean(
          perf?.subbedEarlyFriction ||
            (perf?.started &&
              perf.subbedOutMinute &&
              perf.subbedOutMinute <= 64 &&
              !perf.injured &&
              perf.redCards === 0),
        );
        if (subbedEarly && (traits.temperament <= 46 || traits.vanity >= 74) && traits.professionalism < 78) {
          rel.subbedEarlyFriction += 1;
          rel.fairnessPerception = clamp(rel.fairnessPerception - 5, 10, 100);
          rel.trust = clamp(rel.trust - 3, 5, 100);
          moraleDelta -= 4;
          p = recordPlayerMemory(p, {
            id: `mem_sub_${migrated.season}_${completedRound}_${p.id}`,
            season: migrated.season,
            round: completedRound,
            kind: 'substituicao',
            summary: `Ficou visivelmente incomodado ao ser substituído aos ${perf?.subbedOutMinute || 60}' na rodada ${completedRound}.`,
            sentiment: 'negativo',
            impactWeight: 5,
          });
          if (rel.subbedEarlyFriction >= 1 && rng() < 0.65) {
            addSituation({
              id: `sit_sub_${migrated.season}_${completedRound}_${p.id}`,
              targetType: 'player',
              entityId: p.id,
              entityName: p.name,
              entitySubtitle: `${p.position} · ${p.age} anos`,
              kind: 'substituicao_tensa',
              urgency: 'media',
              headline: `${p.name} questiona substituição precoce`,
              summary: `Incomodado por sair antes do esperado no último jogo, ${p.name} pediu para conversar sobre sua leitura da partida.`,
              createdSeason: migrated.season,
              createdRound: completedRound,
              expiresRound: migrated.currentRound + 2,
            });
          }
        } else if (rel.subbedEarlyFriction > 0 && startedMatch && (!perf?.subbedOutMinute || perf.subbedOutMinute >= 75)) {
          rel.subbedEarlyFriction = Math.max(0, rel.subbedEarlyFriction - 1);
        }
      } else if (p.fitness >= 65 && !((p.activeInjury?.roundsRemaining ?? 0) > 0)) {
        rel.consecutiveBenchRounds += 1;
        const ambitionPressure =
          traits.ambition >= 74 || p.ambition === 'Quer ser a estrela do time'
            ? 3.5
            : traits.ambition >= 58 || p.ambition === 'Quer ser titular'
              ? 2
              : 0.5;
        const loyaltyBuffer = traits.loyalty >= 75 || p.ambition === 'Aceita ser reserva' ? 0.5 : 1;
        const drop = Math.round(ambitionPressure * loyaltyBuffer);
        if (drop > 0) {
          rel.opportunitySatisfaction = clamp(rel.opportunitySatisfaction - drop, 8, 100);
          if (rel.consecutiveBenchRounds >= 3) {
            rel.fairnessPerception = clamp(rel.fairnessPerception - Math.ceil(drop * 0.6), 8, 100);
            moraleDelta -= Math.min(4, drop);
          }
        }
      }

      // Vanity check: vain star annoyed if another player steals MVP spotlight while they played poorly/benched
      if (
        mvpId &&
        mvpId !== p.id &&
        traits.vanity >= 76 &&
        traits.loyalty < 65 &&
        (!playedMatch || matchRating < 6.4) &&
        rng() < 0.16
      ) {
        moraleDelta -= 2;
        rel.fairnessPerception = clamp(rel.fairnessPerception - 2, 10, 100);
      }

      // Team outcome reaction differentiated by professionalism, resilience, and leadership buffer
      if (userOutcome === 'win') {
        rel.projectIdentification = clamp(rel.projectIdentification + 1, 10, 100);
        rel.respect = clamp(rel.respect + 1, 10, 100);
        moraleDelta += traits.competitiveness >= 70 ? 2 : 1;
      } else if (userOutcome === 'loss') {
        let lossPenalty = traits.resilience >= 74 || traits.professionalism >= 78 ? 1 : 3;
        if (hasPositiveLeaderBuffer && lossPenalty > 1) lossPenalty -= 1;
        moraleDelta -= lossPenalty;
        if (traits.professionalism < 60) {
          rel.respect = clamp(rel.respect - 1, 10, 100);
        }
      }
    } else if (isYouth) {
      // Youth players steadily build confidence or hunger depending on training & mentorship
      const hasMentor = dr.relations.some(
        (r) => r.type === 'mentoria' && (r.playerAId === p.id || r.playerBId === p.id),
      );
      if (hasMentor) {
        rel.projectIdentification = clamp(rel.projectIdentification + 1, 20, 100);
        moraleDelta += 1;
      }
      if (p.age >= 18 && traits.ambition >= 74 && rng() < 0.08) {
        addSituation({
          id: `sit_youth_${migrated.season}_${completedRound}_${p.id}`,
          targetType: 'player',
          entityId: p.id,
          entityName: p.name,
          entitySubtitle: `Base (${p.youthCategory?.toUpperCase() || 'SUB-20'}) · ${p.position}`,
          kind: 'oportunidade_base',
          urgency: 'media',
          headline: `${p.name} pede oportunidade no profissional`,
          summary: `Destaque nos treinos da base, ${p.name} procurou a comissão para saber se terá chances no time principal.`,
          createdSeason: migrated.season,
          createdRound: completedRound,
          expiresRound: migrated.currentRound + 3,
        });
      }
    }

    // Evaluate active behavioral promises
    const nextPromises: PlayerBehavioralPromise[] = [];
    for (const pr of p.behavior?.activePromises || []) {
      if (pr.status !== 'ativa') {
        nextPromises.push(pr);
        continue;
      }
      let updatedPr = { ...pr };
      if (pr.kind === 'mais_minutos' || pr.kind === 'titularidade') {
        const hit = pr.kind === 'titularidade' ? startedMatch : playedMatch;
        if (hit) {
          updatedPr.progressMatches = (updatedPr.progressMatches || 0) + 1;
        }
        const target = pr.targetMatches || 2;
        if ((updatedPr.progressMatches || 0) >= target) {
          updatedPr.status = 'cumprida';
          rel.trust = clamp(rel.trust + 9, 5, 100);
          rel.respect = clamp(rel.respect + 6, 5, 100);
          rel.fairnessPerception = clamp(rel.fairnessPerception + 8, 5, 100);
          moraleDelta += 5;
          p = recordPlayerMemory(p, {
            id: `mem_pr_ok_${pr.id}`,
            season: migrated.season,
            round: completedRound,
            kind: 'promessa_cumprida',
            summary: `Promessa cumprida: ${pr.description}`,
            sentiment: 'positivo',
            impactWeight: 8,
          });
        } else if (
          migrated.season > pr.deadlineSeason ||
          (migrated.season === pr.deadlineSeason && completedRound >= pr.deadlineRound)
        ) {
          updatedPr.status = 'quebrada';
          rel.trust = clamp(rel.trust - 14, 5, 100);
          rel.respect = clamp(rel.respect - 8, 5, 100);
          rel.fairnessPerception = clamp(rel.fairnessPerception - 12, 5, 100);
          moraleDelta -= 8;
          p = recordPlayerMemory(p, {
            id: `mem_pr_fail_${pr.id}`,
            season: migrated.season,
            round: completedRound,
            kind: 'promessa_quebrada',
            summary: `Promessa descumprida: ${pr.description}`,
            sentiment: 'negativo',
            impactWeight: 9,
          });
          addSituation({
            id: `sit_pr_fail_${pr.id}`,
            targetType: 'player',
            entityId: p.id,
            entityName: p.name,
            entitySubtitle: `${p.position} · ${p.age} anos`,
            kind: 'promessa_quebrada',
            urgency: 'alta',
            headline: `${p.name} cobra promessa não cumprida`,
            summary: `O prazo combinado para "${pr.description}" venceu e ${p.name} demonstrou frustração com a palavra dada.`,
            createdSeason: migrated.season,
            createdRound: completedRound,
            expiresRound: migrated.currentRound + 3,
          });
          pushUniqueNews(
            createBehavioralNewsArticle({
              id: `news_beh_pr_fail_${pr.id}`,
              season: migrated.season,
              round: completedRound,
              category: 'diretoria',
              headline: `Clima pesado: ${p.name} demonstra frustração por promessa não cumprida no ${userClub.shortName}`,
              summary: `Fontes próximas ao vestiário indicam que ${p.name} esperava receber a sequência prometida nas últimas rodadas e pediu reunião interna.`,
              relatedClubId: userClub.id,
              relatedPlayerId: p.id,
            }),
          );
        }
      } else if (pr.kind === 'espaco_base') {
        if (p.squadLevel === 'senior') {
          updatedPr.status = 'cumprida';
          rel.trust = clamp(rel.trust + 10, 5, 100);
          moraleDelta += 6;
          p = recordPlayerMemory(p, {
            id: `mem_pr_base_ok_${pr.id}`,
            season: migrated.season,
            round: completedRound,
            kind: 'promessa_cumprida',
            summary: 'Recebeu a promoção prometida para o elenco profissional.',
            sentiment: 'positivo',
            impactWeight: 8,
          });
        } else if (
          migrated.season > pr.deadlineSeason ||
          (migrated.season === pr.deadlineSeason && completedRound >= pr.deadlineRound)
        ) {
          updatedPr.status = 'quebrada';
          rel.trust = clamp(rel.trust - 10, 5, 100);
          moraleDelta -= 5;
          p = recordPlayerMemory(p, {
            id: `mem_pr_base_fail_${pr.id}`,
            season: migrated.season,
            round: completedRound,
            kind: 'promessa_quebrada',
            summary: 'Esperava espaço no profissional dentro do prazo combinado e não foi promovido.',
            sentiment: 'negativo',
            impactWeight: 7,
          });
        }
      } else if (
        migrated.season > pr.deadlineSeason ||
        (migrated.season === pr.deadlineSeason && completedRound >= pr.deadlineRound)
      ) {
        if (pr.kind === 'transferencia' && p.isTransferListed) {
          updatedPr.status = 'cumprida';
          rel.respect = clamp(rel.respect + 4, 5, 100);
        } else if (pr.kind === 'resolucao_conflito') {
          const stillHasConflict = dr.relations.some(
            (r) => r.type === 'conflito' && (r.playerAId === p.id || r.playerBId === p.id),
          );
          updatedPr.status = stillHasConflict ? 'quebrada' : 'cumprida';
          if (updatedPr.status === 'cumprida') {
            rel.trust = clamp(rel.trust + 6, 5, 100);
          } else {
            rel.trust = clamp(rel.trust - 8, 5, 100);
          }
        }
      }
      nextPromises.push(updatedPr);
    }

    // Recompute coach relationship status
    rel.lastUpdatedSeason = migrated.season;
    rel.lastUpdatedRound = completedRound;
    const { status, statusLabel } = deriveCoachRelationStatus(rel);
    const updatedCoachRel: CoachRelationshipState = {
      ...rel,
      status,
      statusLabel,
    };

    // Trigger proactive unhappy-reserve situation for restless ambitious/competitive players
    if (
      !isYouth &&
      !isStarter &&
      rel.consecutiveBenchRounds >= 3 &&
      rel.opportunitySatisfaction <= 48 &&
      traits.ambition >= 62 &&
      !nextPromises.some((pr) => pr.status === 'ativa' && (pr.kind === 'mais_minutos' || pr.kind === 'titularidade')) &&
      rng() < 0.42
    ) {
      addSituation({
        id: `sit_bench_${migrated.season}_${completedRound}_${p.id}`,
        targetType: 'player',
        entityId: p.id,
        entityName: p.name,
        entitySubtitle: `${p.position} · ${p.age} anos`,
        kind: 'reserva_insatisfeito',
        urgency: rel.consecutiveBenchRounds >= 5 ? 'alta' : 'media',
        headline: `${p.name} quer conversar sobre falta de minutos`,
        summary: `Sem atuar como esperava nas últimas rodadas, ${p.name} procurou o comando para entender seu espaço no elenco.`,
        createdSeason: migrated.season,
        createdRound: completedRound,
        expiresRound: migrated.currentRound + 3,
      });
      if (rel.consecutiveBenchRounds >= 4 && rng() < 0.45) {
        pushUniqueNews(
          createBehavioralNewsArticle({
            id: `news_beh_unhappy_${migrated.season}_${completedRound}_${p.id}`,
            season: migrated.season,
            round: completedRound,
            category: 'diretoria',
            headline: `Inquietação no elenco: ${p.name} busca mais espaço no ${userClub.shortName}`,
            summary: `Pouco aproveitado nas últimas rodadas, ${p.name} manifestou internamente o desejo de receber mais minutos em campo.`,
            relatedClubId: userClub.id,
            relatedPlayerId: p.id,
          }),
        );
      }
    }

    // Etapa 7.7: Individualized health & recovery behavioral consequences
    let nextMedicalPsychology = p.behavior?.medicalPsychology;
    if (!isYouth) {
      const medOutcome = evaluatePlayerMedicalBehaviorRound({
        state: migrated,
        player: p,
        completedRound,
        userFixture,
        playedMinutes: perf?.minutes ?? 0,
        matchRating,
        isStarter,
        consecutiveBenchRounds: updatedCoachRel.consecutiveBenchRounds,
        coachTrust: updatedCoachRel.trust,
        trainingLevel: userMedSupport.trainingLevel,
        hasFitnessCoach: userMedSupport.fitnessCoachRating !== null,
        healthParkLevel: userMedSupport.healthParkLevel,
        fitnessCoachRating: userMedSupport.fitnessCoachRating,
        doctorRating: userMedSupport.doctorRating,
        physioRating: userMedSupport.physioRating,
      });
      nextMedicalPsychology = medOutcome.medicalPsychology;
      if (medOutcome.changed || medOutcome.moraleDelta !== 0) {
        moraleDelta += medOutcome.moraleDelta;
        updatedCoachRel.trust = clamp(updatedCoachRel.trust + medOutcome.coachRelDelta.trust, 5, 100);
        updatedCoachRel.respect = clamp(updatedCoachRel.respect + medOutcome.coachRelDelta.respect, 5, 100);
        updatedCoachRel.fairnessPerception = clamp(
          updatedCoachRel.fairnessPerception + medOutcome.coachRelDelta.fairnessPerception,
          5,
          100,
        );
        updatedCoachRel.projectIdentification = clamp(
          updatedCoachRel.projectIdentification + medOutcome.coachRelDelta.projectIdentification,
          5,
          100,
        );
        const derivedMedRel = deriveCoachRelationStatus(updatedCoachRel);
        updatedCoachRel.status = derivedMedRel.status;
        updatedCoachRel.statusLabel = derivedMedRel.statusLabel;

        for (const mem of medOutcome.memories) {
          p = recordPlayerMemory(p, mem);
        }
        if (medOutcome.situation) {
          addSituation(medOutcome.situation);
        }
      }
    }

    const updatedMorale = clamp(p.morale + moraleDelta, 18, 99);
    // Keep legacy playerTrust synced smoothly with coachRelation.trust
    nextPlayerTrust[p.id] = clamp(
      Math.round((nextPlayerTrust[p.id] ?? updatedCoachRel.trust) * 0.45 + updatedCoachRel.trust * 0.55),
      10,
      100,
    );

    const nextBehProfile: PlayerBehavioralProfile = {
      ...p.behavior!,
      coachRelation: updatedCoachRel,
      personalLife: life,
      memories: p.behavior?.memories || [],
      activePromises: nextPromises.slice(-6),
      medicalPsychology: nextMedicalPsychology,
      currentSituationTag: '',
      squadStandingLabel: '',
    };
    const playerForTag: Player = { ...p, morale: updatedMorale, behavior: nextBehProfile };
    nextBehProfile.currentSituationTag = derivePlayerSituationTag(
      playerForTag,
      updatedCoachRel,
      life,
      isStarter,
      dr.relations,
    );
    nextBehProfile.squadStandingLabel = deriveSquadStandingLabel(playerForTag, isStarter, dr);

    nextPlayers[p.id] = {
      ...p,
      morale: updatedMorale,
      behavior: nextBehProfile,
    };
  }

  // 2. Controlled Personal Life Event Generator (natural frequency; absence of events is normal)
  let lastPersonalEventRound = system.lastPersonalEventRound;
  const roundsSincePersonal = completedRound - lastPersonalEventRound;
  const isPersonalWindowRound = completedRound >= 3 && (completedRound - 3) % 5 === 0;
  const shouldRollPersonal =
    isPersonalWindowRound && (roundsSincePersonal >= 6 || roundsSincePersonal < 0) && rng() < 0.25;

  if (shouldRollPersonal && userActivePlayers.length > 0) {
    const eligiblePlayers = userActivePlayers
      .map((p) => nextPlayers[p.id])
      .filter((p) => {
        const life = p.behavior?.personalLife;
        if (!life || life.activeEffect) return false;
        const cooledDown =
          !life.lastEventSeason ||
          life.lastEventSeason < migrated.season ||
          completedRound - (life.lastEventRound || 0) >= 18;
        return cooledDown;
      });

    if (eligiblePlayers.length > 0) {
      // Fairness weighting: avoid concentrating events on players with higher history count
      const weighted = eligiblePlayers.map((p) => ({
        player: p,
        weight: 1 / (1 + (p.behavior?.personalLife.eventHistory?.length ?? 0) * 0.75),
      }));
      const totalW = weighted.reduce((s, w) => s + w.weight, 0);
      let rollW = rng() * totalW;
      let chosen = weighted[0].player;
      for (const item of weighted) {
        rollW -= item.weight;
        if (rollW <= 0) {
          chosen = item.player;
          break;
        }
      }

      const evKind = pickEligiblePersonalEvent(chosen, userClub, migrated.season, rng);
      if (evKind) {
        const tempState: GameState = {
          ...migrated,
          players: nextPlayers,
          negotiations: nextNegotiations,
          behaviorSystem: {
            ...system,
            pendingSituations: Array.from(system.pendingSituations),
            processedEventIds: Array.from(processedIds),
          },
        };
        const result = applyPersonalLifeEvent(tempState, chosen.id, evKind, {
          round: completedRound,
        });
        if (result.applied) {
          nextPlayers[chosen.id] = result.state.players[chosen.id];
          nextNegotiations = result.state.negotiations;
          lastPersonalEventRound = completedRound;
          if (result.newsArticle) {
            pushUniqueNews(result.newsArticle);
          }
          if (result.situation) {
            addSituation(result.situation);
          }

          // Spontaneous personal leave request tied to compatible personal life events
          const leaveMap: Partial<
            Record<
              PersonalLifeEventKind,
              {
                reason: PersonalLeaveReason;
                urgency: PersonalLeaveUrgency;
                matches: number;
                prob: number;
              }
            >
          > = {
            casamento: { reason: 'casamento', urgency: 'media', matches: 1, prob: 0.55 },
            nascimento_filho: { reason: 'nascimento_adocao', urgency: 'alta', matches: 2, prob: 0.7 },
            falecimento_familiar: { reason: 'falecimento_familiar', urgency: 'critica', matches: 2, prob: 0.85 },
            problema_familiar: { reason: 'saude_familiar', urgency: 'alta', matches: 1, prob: 0.45 },
            mudanca_residencia: { reason: 'mudanca_emergencia', urgency: 'baixa', matches: 1, prob: 0.2 },
          };
          const mappedLeave = leaveMap[evKind];
          const recentLeaveForPlayer = isPlayerOnLeaveRequestCooldown(
            migrated,
            chosen.id,
            completedRound,
            nextLeaveRequests,
          );
          if (mappedLeave && !recentLeaveForPlayer && rng() < mappedLeave.prob) {
            const leaveState: GameState = {
              ...migrated,
              currentRound: completedRound,
              players: nextPlayers,
              behaviorSystem: {
                ...system,
                leaveRequests: nextLeaveRequests,
                processedEventIds: Array.from(processedIds),
              },
            };
            const createdLeave = createPersonalLeaveRequest(leaveState, chosen.id, {
              reason: mappedLeave.reason,
              urgency: mappedLeave.urgency,
              requestedMatches: mappedLeave.matches,
              startRound: completedRound + 1,
            });
            if (createdLeave.created && createdLeave.request) {
              nextLeaveRequests = [createdLeave.request, ...nextLeaveRequests];
            }
          }
        }
      }
    }
  }

  // 2b. Rare Sporting Disciplinary Occurrence check (separated from legal/criminal cases)
  if (completedRound >= 5 && rng() < 0.0022 && userSeniorPlayers.length > 0) {
    const discCandidates = userSeniorPlayers
      .map((p) => nextPlayers[p.id])
      .filter((p) => p && !p.behavior?.personalLife.activeEffect);
    if (discCandidates.length > 0) {
      const startIdx = Math.floor(rng() * discCandidates.length);
      for (let i = 0; i < discCandidates.length; i++) {
        const candidate = discCandidates[(startIdx + i) % discCandidates.length];
        const picked = pickEligibleDisciplinaryEvent(candidate, migrated.season, rng);
        if (picked) {
          const tempState: GameState = {
            ...migrated,
            players: nextPlayers,
            negotiations: nextNegotiations,
            behaviorSystem: {
              ...system,
              pendingSituations: Array.from(system.pendingSituations),
              processedEventIds: Array.from(processedIds),
            },
          };
          const discRes = applyPersonalLifeEvent(tempState, candidate.id, picked.kind, {
            round: completedRound,
            privacy: picked.privacy,
            legalStatus: picked.legalStatus,
          });
          if (discRes.applied) {
            nextPlayers[candidate.id] = discRes.state.players[candidate.id];
            if (discRes.newsArticle) {
              pushUniqueNews(discRes.newsArticle);
            }
            if (discRes.situation) {
              addSituation(discRes.situation);
            }
          }
          break;
        }
      }
    }
  }

  // 2c. Extremely rare Legal Occurrence check:
  // Global per-club probability (~0.02%/round => < 0.8% per club per season, NEVER multiplied by squad size),
  // completely independent from personality traits, with club-wide consecutive-season cooldown.
  const clubHadRecentLegalEvent = userSeniorPlayers.some((p) =>
    (nextPlayers[p.id]?.behavior?.personalLife.eventHistory || []).some(
      (h) =>
        (h.kind === 'ocorrencia_criminal' || h.kind === 'agressao_violencia') &&
        migrated.season - h.season <= 1,
    ),
  );
  if (
    completedRound >= 6 &&
    !clubHadRecentLegalEvent &&
    rng() < 0.0002 &&
    userSeniorPlayers.length > 0
  ) {
    const legalPicked = pickUltraRareLegalEvent(
      userSeniorPlayers.map((p) => nextPlayers[p.id]).filter(Boolean),
      migrated.season,
      rng,
    );
    if (legalPicked) {
      const tempState: GameState = {
        ...migrated,
        players: nextPlayers,
        negotiations: nextNegotiations,
        behaviorSystem: {
          ...system,
          pendingSituations: Array.from(system.pendingSituations),
          processedEventIds: Array.from(processedIds),
        },
      };
      const legalRes = applyPersonalLifeEvent(tempState, legalPicked.player.id, legalPicked.kind, {
        round: completedRound,
        privacy: legalPicked.privacy,
        legalStatus: legalPicked.legalStatus,
      });
      if (legalRes.applied) {
        nextPlayers[legalPicked.player.id] = legalRes.state.players[legalPicked.player.id];
        if (legalRes.newsArticle) {
          pushUniqueNews(legalRes.newsArticle);
        }
        if (legalRes.situation) {
          addSituation(legalRes.situation);
        }
      }
    }
  }

  // 3. Dressing Room Dynamics Evolution (balanced positive, neutral, and occasional negative ties)
  const existingConflictCount = dr.relations.filter((r) => r.type === 'conflito').length;
  // Positive dynamic: Captain praises or mentors a youth/young player
  if (completedRound % 4 === 2 && dr.captainId && rng() < 0.52) {
    const captain = nextPlayers[dr.captainId];
    const youngCandidate =
      userYouthPlayers.find((y) => y.age >= 16) ||
      userSeniorPlayers.find((s) => s.id !== dr.captainId && s.age <= 21);
    if (captain && youngCandidate) {
      const key = [captain.id, youngCandidate.id].sort().join('__');
      const existing = dr.relations.find((r) => [r.playerAId, r.playerBId].sort().join('__') === key);
      if (existing) {
        existing.strength = clamp(existing.strength + 6, -100, 100);
        existing.lastUpdatedRound = completedRound;
      } else {
        dr.relations.push({
          id: `rel_${userClub.id}_${key}`,
          clubId: userClub.id,
          playerAId: captain.id,
          playerBId: youngCandidate.id,
          type: 'mentoria',
          strength: 66,
          startedSeason: migrated.season,
          startedRound: completedRound,
          lastUpdatedRound: completedRound,
          note: `${captain.name} elogiou a postura de ${youngCandidate.name} e passou a acompanhá-lo nos treinos.`,
        });
      }
      nextPlayers[youngCandidate.id] = {
        ...nextPlayers[youngCandidate.id],
        morale: clamp(nextPlayers[youngCandidate.id].morale + 4, 18, 99),
      };
      nextPlayers[youngCandidate.id] = recordPlayerMemory(nextPlayers[youngCandidate.id], {
        id: `mem_mentor_${migrated.season}_${completedRound}_${youngCandidate.id}`,
        season: migrated.season,
        round: completedRound,
        kind: 'relacao',
        summary: `Recebeu apoio e elogios públicos do capitão ${captain.name}.`,
        sentiment: 'positivo',
        impactWeight: 6,
        relatedEntityId: captain.id,
        relatedEntityName: captain.name,
      });
      pushUniqueNews(
        createBehavioralNewsArticle({
          id: `news_beh_mentor_${migrated.season}_${completedRound}_${youngCandidate.id}`,
          season: migrated.season,
          round: completedRound,
          category: 'desempenho',
          headline: `Vestiário forte: ${captain.name} elogia evolução do jovem ${youngCandidate.name}`,
          summary: `Capitão do ${userClub.name} destacou o empenho de ${youngCandidate.name} nos treinamentos da semana e reforçou o ambiente de integração no CT.`,
          relatedClubId: userClub.id,
          relatedPlayerId: youngCandidate.id,
          quote: {
            speaker: captain.name,
            role: `Capitão do ${userClub.shortName}`,
            text: `${youngCandidate.name} escuta, trabalha sério e tem personalidade. Nosso papel é dar confiança para ele crescer no clube.`,
          },
        }),
      );
    }
  }

  // Positive collective news: Group backing the coach/project after a strong run
  if (userOutcome === 'win' && dr.atmosphere >= 74 && completedRound % 5 === 0 && rng() < 0.5) {
    const spokesperson = leaderPlayers[0] || userSeniorPlayers[0];
    if (spokesperson) {
      pushUniqueNews(
        createBehavioralNewsArticle({
          id: `news_beh_backing_${migrated.season}_${completedRound}`,
          season: migrated.season,
          round: completedRound,
          category: 'diretoria',
          headline: `Grupo fechado: elenco do ${userClub.shortName} demonstra apoio público ao comando`,
          summary: `Após a vitória na rodada ${completedRound}, lideranças lideradas por ${spokesperson.name} destacaram a confiança no projeto técnico e na condução do vestiário.`,
          relatedClubId: userClub.id,
          relatedPlayerId: spokesperson.id,
        }),
      );
    }
  }

  // Rare negative dynamic: Escalate a heated rivalry or clash into a dressing-room conflict (only if 0 active conflicts)
  if (existingConflictCount === 0 && completedRound >= 3 && rng() < (userOutcome === 'loss' ? 0.24 : 0.09)) {
    const rivalRel = dr.relations.find((r) => r.type === 'rivalidade' || r.type === 'disputa_posicao');
    const volatilePlayer = userSeniorPlayers.find(
      (p) => getPersonalityTraits(p).temperament <= 48 || getPersonalityTraits(p).vanity >= 72,
    );
    const pairA = rivalRel ? nextPlayers[rivalRel.playerAId] : volatilePlayer;
    const pairB = rivalRel
      ? nextPlayers[rivalRel.playerBId]
      : userSeniorPlayers.find(
          (p) =>
            pairA &&
            p.id !== pairA.id &&
            (p.position === pairA.position || getPersonalityTraits(p).competitiveness >= 70),
        );

    if (pairA && pairB) {
      if (rivalRel) {
        rivalRel.type = 'conflito';
        rivalRel.strength = clamp(rivalRel.strength - 28, -95, -35);
        rivalRel.lastUpdatedRound = completedRound;
        rivalRel.note = `Discussão mais ríspida em treino elevou a tensão entre ${pairA.name} e ${pairB.name}.`;
      } else {
        const key = [pairA.id, pairB.id].sort().join('__');
        dr.relations.push({
          id: `rel_${userClub.id}_${key}`,
          clubId: userClub.id,
          playerAId: pairA.id,
          playerBId: pairB.id,
          type: 'conflito',
          strength: -52,
          startedSeason: migrated.season,
          startedRound: completedRound,
          lastUpdatedRound: completedRound,
          note: `Desentendimento no treino gerou atrito entre ${pairA.name} e ${pairB.name}.`,
        });
      }

      nextPlayers[pairA.id] = recordPlayerMemory(
        { ...nextPlayers[pairA.id], morale: clamp(nextPlayers[pairA.id].morale - 4, 18, 99) },
        {
          id: `mem_conf_${migrated.season}_${completedRound}_${pairA.id}`,
          season: migrated.season,
          round: completedRound,
          kind: 'conflito',
          summary: `Teve atrito interno com ${pairB.name} durante os treinamentos da semana.`,
          sentiment: 'negativo',
          impactWeight: 6,
          relatedEntityId: pairB.id,
          relatedEntityName: pairB.name,
        },
      );
      nextPlayers[pairB.id] = recordPlayerMemory(
        { ...nextPlayers[pairB.id], morale: clamp(nextPlayers[pairB.id].morale - 4, 18, 99) },
        {
          id: `mem_conf_${migrated.season}_${completedRound}_${pairB.id}`,
          season: migrated.season,
          round: completedRound,
          kind: 'conflito',
          summary: `Teve desentendimento no CT com ${pairA.name}.`,
          sentiment: 'negativo',
          impactWeight: 6,
          relatedEntityId: pairA.id,
          relatedEntityName: pairA.name,
        },
      );

      addSituation({
        id: `sit_conf_${migrated.season}_${completedRound}_${pairA.id}`,
        targetType: 'player',
        entityId: pairA.id,
        entityName: pairA.name,
        entitySubtitle: `${pairA.position} · Atrito com ${pairB.name}`,
        relatedPlayerId: pairB.id,
        kind: 'conflito_vestiario',
        urgency: 'alta',
        headline: `Atrito no CT entre ${pairA.name} e ${pairB.name}`,
        summary: `Os dois trocaram cobranças ríspidas no treino e o clima no vestiário pede intervenção para evitar desgaste maior.`,
        createdSeason: migrated.season,
        createdRound: completedRound,
        expiresRound: migrated.currentRound + 3,
      });

      pushUniqueNews(
        createBehavioralNewsArticle({
          id: `news_beh_conflict_${migrated.season}_${completedRound}_${pairA.id}`,
          season: migrated.season,
          round: completedRound,
          category: 'diretoria',
          headline: `Faísca no treino: ${pairA.name} e ${pairB.name} protagonizam discussão no ${userClub.shortName}`,
          summary: `O episódio ocorreu durante atividade fechada no CT e mobilizou as lideranças do grupo para acalmar os ânimos.`,
          relatedClubId: userClub.id,
          relatedPlayerId: pairA.id,
        }),
      );
    }
  }

  // Recompute dressing room atmosphere after updates
  const refreshedSeniors = userSeniorPlayers.map((p) => nextPlayers[p.id]);
  const drMetrics = computeDressingRoomAtmosphere(refreshedSeniors, dr.relations, dr.leaderIds);
  dr.atmosphere = drMetrics.atmosphere;
  dr.cohesionLabel = drMetrics.cohesionLabel;
  dr.recentSummary = drMetrics.recentSummary;

  // 4. Proactive Agent Outreaches (controlled cadence: ~every 3-4 rounds)
  let agentOutreaches = system.agentOutreaches
    .map((o) =>
      o.status === 'pendente' && o.expiresRound < migrated.currentRound
        ? { ...o, status: 'expirada' as const }
        : o,
    )
    .filter((o) => o.status === 'pendente' || completedRound - o.round <= 5)
    .slice(0, 6);

  let lastAgentOutreachRound = system.lastAgentOutreachRound;
  const pendingOutreachCount = agentOutreaches.filter((o) => o.status === 'pendente').length;
  const shouldGenerateAgentOutreach =
    nextNegotiations &&
    pendingOutreachCount < MAX_AGENT_OUTREACHES &&
    completedRound >= 2 &&
    (completedRound - lastAgentOutreachRound >= 3 || completedRound - lastAgentOutreachRound < 0) &&
    rng() < 0.62;

  if (shouldGenerateAgentOutreach && nextNegotiations) {
    const agents = Object.values(nextNegotiations.agents || {});
    const restlessClient = refreshedSeniors.find(
      (p) =>
        p.agentId &&
        nextNegotiations!.agents[p.agentId] &&
        ((p.behavior?.coachRelation.consecutiveBenchRounds ?? 0) >= 2 ||
          p.behavior?.coachRelation.status === 'inquieto' ||
          p.behavior?.coachRelation.status === 'frustrado'),
    );

    let newOutreach: AgentOutreachItem | null = null;
    if (restlessClient && restlessClient.agentId) {
      const ag = nextNegotiations.agents[restlessClient.agentId];
      const kind: AgentOutreachKind =
        ag.loyaltyBias < 55 || restlessClient.behavior?.coachRelation.status === 'frustrado'
          ? 'sugerir_transferencia'
          : 'questionar_situacao';
      newOutreach = {
        id: `ag_out_${migrated.season}_${completedRound}_${ag.id}_${restlessClient.id}`,
        agentId: ag.id,
        agentName: ag.name,
        agencyName: ag.agencyName,
        kind,
        playerId: restlessClient.id,
        playerName: restlessClient.name,
        headline:
          kind === 'sugerir_transferencia'
            ? `${ag.name} sugere avaliar mercado por ${restlessClient.name}`
            : `${ag.name} questiona utilização de ${restlessClient.name}`,
        summary:
          kind === 'sugerir_transferencia'
            ? `Representante de ${restlessClient.name} (${ag.agencyName}) procurou o clube sinalizando sondagens e perguntando se o atleta está nos planos.`
            : `${ag.name} (${ag.agencyName}) pediu conversa para entender por que ${restlessClient.name} vem recebendo poucos minutos.`,
        season: migrated.season,
        round: completedRound,
        expiresRound: migrated.currentRound + 3,
        status: 'pendente',
      };
    } else if (agents.length > 0) {
      const ag = agents[Math.floor(rng() * agents.length)];
      const agRelScore = nextNegotiations.agentRelations?.[ag.id]?.score ?? 55;
      const roll = rng();
      if (roll < 0.55) {
        // Pitch an external player represented by this agent
        const pitchCandidate = Object.values(nextPlayers).find(
          (p) =>
            p.clubId !== userClub.id &&
            isSeniorSquadPlayer(p) &&
            !p.activeLoan &&
            p.agentId === ag.id &&
            p.overall >= Math.max(58, userClub.reputation - 8) &&
            p.overall <= userClub.reputation + 8,
        );
        if (pitchCandidate) {
          newOutreach = {
            id: `ag_out_pitch_${migrated.season}_${completedRound}_${ag.id}`,
            agentId: ag.id,
            agentName: ag.name,
            agencyName: ag.agencyName,
            kind: 'apresentar_jogador',
            playerId: pitchCandidate.id,
            playerName: pitchCandidate.name,
            headline: `${ag.name} oferece ${pitchCandidate.name} (${pitchCandidate.position}) ao clube`,
            summary: `O empresário da ${ag.agencyName} colocou ${pitchCandidate.name} (${pitchCandidate.age} anos) no radar da diretoria como oportunidade de mercado.`,
            season: migrated.season,
            round: completedRound,
            expiresRound: migrated.currentRound + 4,
            status: 'pendente',
          };
        }
      }
      if (!newOutreach && agRelScore >= 48) {
        newOutreach = {
          id: `ag_out_event_${migrated.season}_${completedRound}_${ag.id}`,
          agentId: ag.id,
          agentName: ag.name,
          agencyName: ag.agencyName,
          kind: 'convite_social',
          headline: `Convite de ${ag.name} (${ag.agencyName}) para encontro de mercado`,
          summary: `${ag.name} convidou você para um jantar reservado com representantes e dirigentes para estreitar relacionamento e discutir tendências da janela.`,
          season: migrated.season,
          round: completedRound,
          expiresRound: migrated.currentRound + 3,
          status: 'pendente',
        };
      }
    }

    if (newOutreach && !agentOutreaches.some((o) => o.id === newOutreach!.id)) {
      agentOutreaches = [newOutreach, ...agentOutreaches];
      lastAgentOutreachRound = completedRound;
      if (newOutreach.kind !== 'convite_social') {
        pushUniqueNews(
          createBehavioralNewsArticle({
            id: `news_${newOutreach.id}`,
            season: migrated.season,
            round: completedRound,
            category: 'mercado',
            headline: `Bastidores: empresário ${newOutreach.agentName} procura a cúpula do ${userClub.shortName}`,
            summary: newOutreach.summary,
            relatedClubId: userClub.id,
            relatedPlayerId: newOutreach.playerId,
          }),
        );
      }
    }
  }

  const nextState: GameState = {
    ...migrated,
    players: nextPlayers,
    playerTrust: nextPlayerTrust,
    negotiations: nextNegotiations,
    newsFeed:
      generatedNews.length > 0
        ? prependNewsArticles(migrated.newsFeed, generatedNews)
        : migrated.newsFeed,
    behaviorSystem: {
      ...system,
      dressingRooms: {
        ...system.dressingRooms,
        [userClub.id]: dr,
      },
      pendingSituations,
      agentOutreaches,
      lastPersonalEventRound,
      lastAgentOutreachRound,
      processedEventIds: Array.from(processedIds).slice(-90),
      leaveRequests: nextLeaveRequests,
      leaveHistory: (system.leaveHistory || []).map((entry) =>
        completedLeaveIds.has(entry.id)
          ? { ...entry, status: 'concluida' as const }
          : entry,
      ),
    },
  };

  return processAutonomousDepartmentLeaveRequests(nextState, completedRound);
}

// ============================================================================
// MULTI-TURN CHAINED CONVERSATION ENGINE
// ============================================================================

function getPlayerSituationChoices(
  kind: DialogueSituationKind,
  turn: number,
  player: Player,
  hasBrokenPromises: boolean,
): DialogueChoiceOption[] {
  if (turn === 1) {
    switch (kind) {
      case 'reserva_insatisfeito':
      case 'oportunidade_base':
        return [
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Demonstrar compreensão e valorizar o esforço',
            previewHint: 'Acolhe a frustração sem assumir promessa rígida',
          },
          {
            id: 'c_prometer',
            intent: 'prometer_oportunidades',
            label:
              kind === 'oportunidade_base'
                ? 'Prometer integração ao time principal nas próximas rodadas'
                : 'Prometer minutos nas próximas 3 rodadas',
            previewHint: hasBrokenPromises
              ? 'Atenção: há promessa quebrada no histórico'
              : 'Cria compromisso monitorado pelo jogador',
          },
          {
            id: 'c_explicar',
            intent: 'explicar_decisao',
            label: 'Explicar a decisão tática com franqueza',
            previewHint: 'Busca respeito pela clareza e justiça',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Cobrar profissionalismo e resposta nos treinos',
            previewHint: 'Firmeza direta — pode gerar atrito com perfis temperamentais',
          },
        ];
      case 'promessa_quebrada':
        return [
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Assumir a falha e pedir voto de confiança',
            previewHint: 'Tenta reconstruir respeito com sinceridade',
          },
          {
            id: 'c_negociar',
            intent: 'negociar_solucao',
            label: 'Negociar um novo plano claro (ou facilitar saída)',
            previewHint: 'Abre solução realista para ambos os lados',
          },
          {
            id: 'c_explicar',
            intent: 'explicar_decisao',
            label: 'Explicar que o contexto do time mudou',
            previewHint: 'Defende a decisão técnica da comissão',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Exigir comprometimento acima de interesses pessoais',
            previewHint: 'Postura rígida — alto risco de desgaste',
          },
        ];
      case 'conflito_vestiario':
        return [
          {
            id: 'c_mediar',
            intent: 'mediar',
            label: 'Mediar uma reconciliação entre os envolvidos',
            previewHint: 'Busca baixar a temperatura e preservar o grupo',
          },
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Ouvir o lado do jogador com calma',
            previewHint: 'Fortalece vínculo individual, mas pode manter atrito',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Cobrar disciplina rígida no CT',
            previewHint: 'Enquadra o comportamento em nome do coletivo',
          },
        ];
      case 'vida_pessoal':
        return [
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Oferecer apoio humano e respaldo da diretoria',
            previewHint: 'Prioriza o bem-estar e fortalece lealdade',
          },
          {
            id: 'c_negociar',
            intent: 'negociar_solucao',
            label: 'Ajustar rotina de treinos com a comissão técnica',
            previewHint: 'Apoio prático na adaptação temporária',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Pedir que mantenha o foco total dentro de campo',
            previewHint: 'Tom frio — pode magoar em momentos delicados',
          },
        ];
      case 'ocorrencia_disciplinar':
        return [
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Cobrar postura profissional e responsabilidade com o clube',
            previewHint: 'Marca posição firme diante da ocorrência',
          },
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Ouvir a versão do atleta e oferecer acompanhamento interno',
            previewHint: 'Preserva o diálogo institucional com cautela',
          },
          {
            id: 'c_negociar',
            intent: 'negociar_solucao',
            label: 'Combinar medidas preventivas e orientação com o departamento jurídico',
            previewHint: 'Foco em conduta e proteção institucional',
          },
        ];
      case 'substituicao_tensa':
        return [
          {
            id: 'c_explicar',
            intent: 'explicar_decisao',
            label: 'Explicar o motivo tático e físico da substituição',
            previewHint: 'Mostra respeito sem abrir mão da autoridade',
          },
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Reconhecer a competitividade e acalmar os ânimos',
            previewHint: 'Abaixa a tensão com atletas de personalidade forte',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Cobrar respeito às decisões diante do grupo',
            previewHint: 'Marca posição firme — pode provocar reação defensiva',
          },
        ];
      case 'retorno_lesao':
      case 'preocupacao_saude':
        return [
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Dar respaldo humano e garantir condução cuidadosa no retorno',
            previewHint: 'Reduz receio e ansiedade preservando a confiança',
          },
          {
            id: 'c_explicar',
            intent: 'explicar_decisao',
            label: 'Explicar o plano gradual junto ao DM e à comissão',
            previewHint: 'Alinha expectativas sobre carga e minutos no retorno',
          },
          {
            id: 'c_negociar',
            intent: 'negociar_solucao',
            label: 'Combinar acompanhamento próximo com médico e fisioterapeuta',
            previewHint: 'Reforça segurança na transição física',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Cobrar postura firme e paciência na rotina do CT',
            previewHint: 'Pode soar frio para atletas com receio ou frustrados',
          },
        ];
      default:
        return [
          {
            id: 'c_elogiar',
            intent: 'elogiar',
            label: 'Reconhecer dedicação e importância no elenco',
            previewHint: 'Reforça confiança e identificação com o clube',
          },
          {
            id: 'c_explicar',
            intent: 'explicar_decisao',
            label: 'Alinhar expectativas sobre papel no projeto',
            previewHint: 'Clareza sobre espaço e objetivos na temporada',
          },
          {
            id: 'c_prometer',
            intent: 'prometer_oportunidades',
            label:
              player.squadLevel === 'youth'
                ? 'Prometer espaço no profissional em breve'
                : 'Prometer mais oportunidades nos próximos jogos',
            previewHint: 'Assume compromisso cobrado nas próximas rodadas',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Cobrar evolução e intensidade nos treinos',
            previewHint: 'Pressiona por resposta competitiva',
          },
        ];
    }
  }

  // Turn 2 follow-up choices
  return [
    {
      id: 'c_t2_acordo',
      intent: 'negociar_solucao',
      label: 'Selar acordo claro e virar a página juntos',
      previewHint: 'Busca encerrar com alinhamento construtivo',
    },
    {
      id: 'c_t2_prometer',
      intent: 'prometer_oportunidades',
      label: 'Reforçar compromisso de oportunidades em campo',
      previewHint: 'Registra promessa monitorada se ainda não houver',
    },
    {
      id: 'c_t2_firme',
      intent: 'profissionalismo',
      label: 'Manter a posição firme e cobrar resposta no CT',
      previewHint: 'Autoridade direta antes de encerrar',
    },
    {
      id: 'c_t2_encerrar',
      intent: 'encerrar',
      label: 'Encerrar a conversa por agora',
      previewHint: 'Finaliza o diálogo sem novos compromissos',
    },
  ];
}

function getAgentChoices(kind: DialogueSituationKind, turn: number): DialogueChoiceOption[] {
  if (kind === 'convite_empresario' && turn === 1) {
    return [
      {
        id: 'ag_aceitar',
        intent: 'aceitar_convite',
        label: 'Aceitar convite e estreitar relacionamento',
        previewHint: 'Melhora abertura com o empresário e rede de contatos',
      },
      {
        id: 'ag_negociar',
        intent: 'negociar_solucao',
        label: 'Agradecer e propor reunião objetiva no CT',
        previewHint: 'Postura institucional equilibrada',
      },
      {
        id: 'ag_recusar',
        intent: 'recusar_convite',
        label: 'Recusar educadamente por foco no calendário',
        previewHint: 'Mantém independência sem gerar grandes custos',
      },
    ];
  }

  if (turn === 1) {
    return [
      {
        id: 'ag_explicar',
        intent: 'explicar_decisao',
        label: 'Explicar o planejamento esportivo do clube',
        previewHint: 'Transparência institucional com o representante',
      },
      {
        id: 'ag_negociar',
        intent: 'negociar_solucao',
        label: 'Mostrar abertura para construir uma solução conjunta',
        previewHint: 'Aproxima o agente e melhora relacionamento',
      },
      {
        id: 'ag_profissionalismo',
        intent: 'profissionalismo',
        label: 'Deixar claro que decisões técnicas são do clube',
        previewHint: 'Marca autoridade — agentes duros podem resistir',
      },
      {
        id: 'ag_encerrar',
        intent: 'encerrar',
        label: 'Agradecer o contato e encerrar por enquanto',
        previewHint: 'Encerra sem compromisso',
      },
    ];
  }

  return [
    {
      id: 'ag_t2_aproximar',
      intent: 'negociar_solucao',
      label: 'Manter canal aberto para a próxima janela',
      previewHint: 'Fecha com cordialidade e confiança',
    },
    {
      id: 'ag_t2_firme',
      intent: 'profissionalismo',
      label: 'Reforçar os limites do clube e encerrar',
      previewHint: 'Encerra em tom firme',
    },
    {
      id: 'ag_t2_encerrar',
      intent: 'encerrar',
      label: 'Encerrar conversa',
      previewHint: 'Finaliza imediatamente',
    },
  ];
}

export function startChainedDialogue(
  state: GameState,
  params: {
    targetType: 'player' | 'agent';
    entityId: string;
    situationId?: string;
    situationKind?: DialogueSituationKind;
    relatedPlayerId?: string;
  },
): { state: GameState; session: ChainedDialogueSession | null; error?: string } {
  const migrated = migrateBehavioralSystemState(state);
  const system = migrated.behaviorSystem!;
  const userClub = migrated.clubs[migrated.userClubId];

  if (params.targetType === 'player') {
    const player = migrated.players[params.entityId];
    if (!player || player.clubId !== userClub.id || !player.behavior) {
      return { state: migrated, session: null, error: 'Atleta indisponível para conversa.' };
    }

    const pending = params.situationId
      ? system.pendingSituations.find((s) => s.id === params.situationId)
      : system.pendingSituations.find((s) => s.entityId === player.id && !s.resolved);

    const kind: DialogueSituationKind =
      params.situationKind ||
      pending?.kind ||
      (player.behavior.personalLife.activeEffect?.sentiment === 'negativo'
        ? 'vida_pessoal'
        : player.behavior.coachRelation.consecutiveBenchRounds >= 3
          ? 'reserva_insatisfeito'
          : 'iniciativa_treinador');

    const relatedPlayerId = params.relatedPlayerId || pending?.relatedPlayerId;
    const relatedPlayer = relatedPlayerId ? migrated.players[relatedPlayerId] : undefined;
    const traits = getPersonalityTraits(player);
    const brokenMemory = player.behavior.memories.find((m) => m.kind === 'promessa_quebrada');
    const positiveMemory = player.behavior.memories.find(
      (m) => m.kind === 'promessa_cumprida' || m.kind === 'reconciliacao',
    );

    let openingText = '';
    let title = `Conversa com ${player.name}`;
    const initiatedBy: 'character' | 'manager' = pending ? 'character' : 'manager';

    if (kind === 'reserva_insatisfeito') {
      title = 'Cobrança por mais minutos';
      openingText =
        traits.temperament <= 45
          ? `Com todo respeito, estou treinando bem e mal entro nos jogos. Não vim para ficar assistindo do banco. Quero saber qual é a real comigo.`
          : `Presidente, vim conversar com franqueza. Sinto que posso ajudar muito mais em campo e fico inquieto vendo as rodadas passarem sem sequência.`;
    } else if (kind === 'promessa_quebrada') {
      title = 'Promessa não cumprida';
      openingText = `A gente tinha combinado um caminho e o prazo passou sem acontecer. Para mim palavra vale muito — como vou confiar no que vem pela frente agora?`;
    } else if (kind === 'conflito_vestiario') {
      title = 'Mediação de atrito no CT';
      openingText = `O clima com ${relatedPlayer?.name || 'o companheiro'} esquentou no treino. Não quero prejudicar o ${userClub.shortName}, mas também não vou engolir falta de respeito quieto.`;
    } else if (kind === 'vida_pessoal') {
      const activeLife = player.behavior.personalLife.activeEffect;
      const eventKind = activeLife?.kind ?? 'problema_familiar';
      const readiness = evaluatePersonalDisclosureReadiness(player, eventKind, {
        privacy: activeLife?.privacy,
      });
      if (!readiness.acceptsConversation && initiatedBy === 'manager') {
        const refusedPlayer = recordPlayerMemory(player, {
          id: `mem_refuse_${migrated.season}_${migrated.currentRound}_${player.id}_${eventKind}`,
          season: migrated.season,
          round: migrated.currentRound,
          kind: 'conversa',
          summary: `Preferiu não aprofundar assunto pessoal (${activeLife?.label || 'vida particular'}) em conversa com a diretoria.`,
          sentiment: readiness.reactionTone === 'irritacao' ? 'negativo' : 'neutro',
          impactWeight: 4,
        });
        return {
          state: {
            ...migrated,
            players: { ...migrated.players, [refusedPlayer.id]: refusedPlayer },
          },
          session: null,
          error: readiness.refusalReason || `${player.name} preferiu não tratar desse assunto pessoal agora.`,
        };
      }
      title = `Apoio pessoal · ${activeLife?.label || 'Momento fora de campo'}`;
      if (readiness.opennessLevel === 'aberto') {
        openingText = `Agradeço muito por abrir espaço para conversar. ${activeLife?.summary || 'Estou atravessando uma fase pessoal intensa fora de campo'} e confio no ${userClub.shortName} para atravessar isso bem.`;
      } else if (readiness.opennessLevel === 'cauteloso') {
        openingText = `Aceitei conversar porque sei que o clube acompanha minha rotina, mas prefiro não entrar em todos os detalhes. ${activeLife?.label ? `Sobre "${activeLife.label.toLowerCase()}", ` : ''}estou tentando resolver isso com calma fora do CT.`;
      } else {
        openingText =
          readiness.reactionTone === 'irritacao'
            ? `Sendo direto: não gosto de trazer minha vida pessoal para dentro do clube. Sei o que preciso fazer em campo.`
            : `Prefiro resolver questões pessoais com ${readiness.preferredConfidant === 'empresario' ? 'meu empresário' : 'minha família'}, mas agradeço o contato.`;
      }
    } else if (kind === 'ocorrencia_disciplinar') {
      const activeLife = player.behavior.personalLife.activeEffect;
      const legalStatus = activeLife?.legalStatus ?? 'nenhum';
      title = `Acompanhamento interno · ${activeLife?.label || 'Ocorrência fora de campo'}`;
      if (legalStatus === 'suspeita' || legalStatus === 'investigacao' || legalStatus === 'acusacao') {
        openingText =
          traits.temperament <= 44
            ? `Quero deixar claro que o caso ainda está em apuração e não aceito ser julgado antes da hora. Meu advogado está acompanhando tudo.`
            : `Estou ciente da repercussão e sei que o clube precisa acompanhar. A situação ainda está ${LEGAL_STATUS_LABELS[legalStatus]} e estou colaborando com as orientações.`;
      } else if (traits.professionalism >= 60) {
        openingText = `Reconheço que a situação fora de campo não foi ideal e estou aqui para ouvir a posição do clube.`;
      } else if (traits.temperament <= 45) {
        openingText = `Acho que estão aumentando o que aconteceu fora do meu horário de trabalho, mas vou ouvir o que você tem a dizer.`;
      } else {
        openingText = `Sei que o episódio chamou atenção. Não quis prejudicar o ambiente no ${userClub.shortName}.`;
      }
    } else if (kind === 'substituicao_tensa') {
      title = 'Reação após substituição';
      openingText = `Saí de cabeça quente no último jogo porque sentia que ainda podia decidir. Não gostei de sair tão cedo e queria entender o motivo.`;
    } else if (kind === 'oportunidade_base') {
      title = 'Espaço no elenco profissional';
      openingText = `Tenho me dedicado todos os dias na base e sinto que estou pronto para treinar ou ter minutos no profissional. O clube vê esse passo próximo?`;
    } else if (kind === 'retorno_lesao' || kind === 'preocupacao_saude') {
      const medView = describePlayerMedicalBehaviorQualitative(player);
      title =
        kind === 'retorno_lesao'
          ? 'Planejamento de retorno pós-lesão'
          : 'Conversa sobre condição física e recuperação';
      openingText =
        medView.toneHint === 'cauteloso'
          ? `Quero ajudar o ${userClub.shortName}, mas estou sendo sincero: depois dos episódios recentes no DM, ainda sinto receio de forçar antes da hora. Preciso sentir segurança nesse processo.`
          : medView.toneHint === 'frustrado'
            ? `Ficar de fora assistindo aos jogos pesa muito para mim. Quero saber como vamos conduzir esse período para eu voltar forte e ajudar de verdade.`
            : medView.toneHint === 'ansioso'
              ? `Já me sinto com muita vontade de voltar a jogar logo. Sei que o DM recomenda calma, mas quero entender qual é o plano real para os meus minutos.`
              : `Agradeço o espaço para conversar sobre minha recuperação e o retorno gradual ao elenco.`;
    } else {
      title = `Alinhamento individual · ${player.name}`;
      if (brokenMemory) {
        openingText = `Pode falar. Ainda tenho na memória aquela promessa que não se cumpriu (${brokenMemory.summary.toLowerCase()}), então prefiro uma conversa bem direta hoje.`;
      } else if (positiveMemory) {
        openingText = `Sempre bom conversar com vocês. Lembro bem de como cumpriram o que combinamos antes, então estou aberto para ouvir o que pensam para as próximas rodadas.`;
      } else if (traits.loyalty >= 75) {
        openingText = `Estou sempre à disposição pelo ${userClub.shortName}. O que você gostaria de alinhar comigo nesta semana?`;
      } else {
        openingText = `Vamos conversar. Como a diretoria e a comissão avaliam meu momento atual no elenco?`;
      }
    }

    const session: ChainedDialogueSession = {
      id: `dlg_${player.id}_${migrated.season}_${migrated.currentRound}_${Date.now()}`,
      targetType: 'player',
      entityId: player.id,
      entityName: player.name,
      entitySubtitle:
        player.squadLevel === 'youth'
          ? `Base (${player.youthCategory?.toUpperCase() || 'SUB-20'}) · ${player.position}`
          : `${player.position} · ${player.age} anos · ${player.behavior.coachRelation.statusLabel}`,
      relatedPlayerId,
      situationKind: kind,
      situationId: pending?.id,
      initiatedBy,
      title,
      season: migrated.season,
      round: migrated.currentRound,
      turn: 1,
      maxTurns: 2,
      status: 'ativa',
      messages: [
        {
          id: `msg_open_${Date.now()}`,
          turn: 1,
          sender: 'character',
          senderName: player.name,
          text: openingText,
        },
      ],
      availableChoices: getPlayerSituationChoices(kind, 1, player, Boolean(brokenMemory)),
      chosenIntents: [],
    };

    return {
      state: {
        ...migrated,
        behaviorSystem: {
          ...system,
          activeDialogues: {
            ...system.activeDialogues,
            [player.id]: session,
          },
        },
      },
      session,
    };
  }

  // Agent chained dialogue
  const agent: PlayerAgent | undefined = migrated.negotiations?.agents?.[params.entityId];
  if (!agent) {
    return { state: migrated, session: null, error: 'Empresário não encontrado.' };
  }
  const outreach = params.situationId
    ? system.agentOutreaches.find((o) => o.id === params.situationId)
    : system.agentOutreaches.find((o) => o.agentId === agent.id && o.status === 'pendente');

  const kind: DialogueSituationKind =
    outreach?.kind === 'convite_social' ? 'convite_empresario' : 'abordagem_empresario';
  const relatedPlayer = outreach?.playerId ? migrated.players[outreach.playerId] : undefined;
  const agRel = migrated.negotiations?.agentRelations?.[agent.id]?.score ?? 55;

  let openingText = '';
  if (outreach?.kind === 'convite_social') {
    openingText = `Olá, Presidente. Estou reunindo alguns dirigentes e parceiros de mercado esta semana e seria ótimo contar com a presença do ${userClub.shortName} para estreitarmos laços.`;
  } else if (outreach?.kind === 'apresentar_jogador' && relatedPlayer) {
    openingText = `Trago uma oportunidade que encaixa no perfil do ${userClub.shortName}: ${relatedPlayer.name} (${relatedPlayer.position}, ${relatedPlayer.age} anos). Se houver interesse, posso facilitar a ponte.`;
  } else if (outreach?.kind === 'sugerir_transferencia' && relatedPlayer) {
    openingText = `Precisamos ser pragmáticos sobre ${relatedPlayer.name}. O mercado já me procurou e, se ele não tiver espaço real aqui, talvez seja melhor trabalharmos uma saída organizada.`;
  } else if (outreach?.kind === 'questionar_situacao' && relatedPlayer) {
    openingText = `Estou acompanhando de perto a situação de ${relatedPlayer.name}. Ele quer ajudar, mas está preocupado com a falta de sequência. Qual é o plano do clube?`;
  } else {
    openingText =
      agRel >= 65
        ? `Sempre um prazer falar com o ${userClub.shortName}. Nossa agência valoriza a transparência de vocês — como podemos colaborar nesta janela?`
        : agRel <= 42
          ? `Espero que desta vez possamos ser mais objetivos. Nossas últimas conversas deixaram certa desconfiança, mas estou ouvindo.`
          : `Boa tarde, Presidente. A ${agent.agencyName} está atenta aos movimentos do ${userClub.shortName}. Sobre o que deseja tratar?`;
  }

  const session: ChainedDialogueSession = {
    id: `dlg_ag_${agent.id}_${migrated.season}_${migrated.currentRound}_${Date.now()}`,
    targetType: 'agent',
    entityId: agent.id,
    entityName: agent.name,
    entitySubtitle: `${agent.agencyName} · Empresário`,
    relatedPlayerId: relatedPlayer?.id,
    situationKind: kind,
    situationId: outreach?.id,
    initiatedBy: outreach ? 'character' : 'manager',
    title: outreach ? outreach.headline : `Reunião com ${agent.name}`,
    season: migrated.season,
    round: migrated.currentRound,
    turn: 1,
    maxTurns: 2,
    status: 'ativa',
    messages: [
      {
        id: `msg_ag_open_${Date.now()}`,
        turn: 1,
        sender: 'character',
        senderName: agent.name,
        text: openingText,
      },
    ],
    availableChoices: getAgentChoices(kind, 1),
    chosenIntents: [],
  };

  return {
    state: {
      ...migrated,
      behaviorSystem: {
        ...system,
        activeDialogues: {
          ...system.activeDialogues,
          [agent.id]: session,
        },
      },
    },
    session,
  };
}

export function advanceChainedDialogueTurn(
  state: GameState,
  entityId: string,
  choiceId: string,
): { state: GameState; session: ChainedDialogueSession | null; impactSummary: string } {
  const migrated = migrateBehavioralSystemState(state);
  const system = migrated.behaviorSystem!;
  const session = system.activeDialogues[entityId];
  if (!session || session.status !== 'ativa') {
    return { state: migrated, session: session || null, impactSummary: '' };
  }

  const choice = session.availableChoices.find((c) => c.id === choiceId);
  if (!choice) {
    return { state: migrated, session, impactSummary: '' };
  }

  const userClub = migrated.clubs[migrated.userClubId];
  const managerName = migrated.owner.name;
  const nextPlayers = { ...migrated.players };
  const nextPlayerTrust = { ...(migrated.playerTrust || {}) };
  let nextNegotiations = migrated.negotiations ? { ...migrated.negotiations } : undefined;
  const dr = {
    ...system.dressingRooms[userClub.id],
    relations: [...(system.dressingRooms[userClub.id]?.relations || [])],
  };
  let generatedNews: NewsArticle | null = null;

  const isClosing = choice.intent === 'encerrar' || session.turn >= session.maxTurns;
  const nextTurn = session.turn + 1;

  const managerMsg: DialogueTurnMessage = {
    id: `msg_mgr_${Date.now()}_${session.turn}`,
    turn: session.turn,
    sender: 'manager',
    senderName: managerName,
    text: choice.label,
  };

  let characterReply = '';
  let toneTag = 'Equilibrado';
  let impactSummary = '';

  if (session.targetType === 'player') {
    let player = nextPlayers[entityId];
    if (!player || !player.behavior) {
      return { state: migrated, session: null, impactSummary: '' };
    }
    const traits = getPersonalityTraits(player);
    const rel = { ...player.behavior.coachRelation };
    const hasBrokenPromise = player.behavior.memories.some((m) => m.kind === 'promessa_quebrada');
    let moraleDelta = 0;
    let trustDelta = 0;
    let respectDelta = 0;
    let fairnessDelta = 0;
    let projectDelta = 0;
    let createdPromise: PlayerBehavioralPromise | null = null;
    let memorySummary = '';
    let memoryKind: PlayerMemoryKind = 'conversa';
    let memorySentiment: 'positivo' | 'neutro' | 'negativo' = 'neutro';

    switch (choice.intent) {
      case 'compreensao':
        if (session.situationKind === 'vida_pessoal') {
          const isReserved = traits.sociability < 46 || rel.trust < 48;
          if (isReserved) {
            trustDelta = 3;
            respectDelta = 4;
            projectDelta = 2;
            moraleDelta = 2;
            toneTag = 'Discreto';
            characterReply = `Agradeço por respeitar meu espaço. Prefiro manter esse tema fora do vestiário e seguir focado no trabalho.`;
            memorySummary = 'Valorizou a discrição do clube ao tratar um tema pessoal de forma reservada.';
            memorySentiment = 'positivo';
          } else {
            trustDelta = 9;
            respectDelta = 6;
            projectDelta = 6;
            moraleDelta = 5;
            toneTag = 'Acolhedor';
            characterReply = `Obrigado mesmo por entender o momento humano além do campo. Esse respaldo faz toda a diferença para eu retribuir ao ${userClub.shortName}.`;
            memorySummary = 'Sentiu forte apoio humano do clube em um momento pessoal delicado.';
            memorySentiment = 'positivo';
          }
        } else if (session.situationKind === 'ocorrencia_disciplinar') {
          trustDelta = traits.loyalty >= 60 ? 5 : 2;
          respectDelta = 4;
          moraleDelta = 2;
          toneTag = 'Cauteloso';
          characterReply =
            traits.temperament <= 44
              ? `Pelo menos vocês me ouviram antes de sair tirando conclusão. Vou resolver isso fora de campo.`
              : `Agradeço pela postura equilibrada do clube. Vou seguir todas as orientações internas.`;
          memorySummary = 'Sentiu que o clube adotou postura cautelosa ao ouvir sua versão em ocorrência fora de campo.';
          memorySentiment = 'neutro';
        } else if (session.situationKind === 'retorno_lesao' || session.situationKind === 'preocupacao_saude') {
          trustDelta = 7;
          respectDelta = 5;
          projectDelta = 4;
          moraleDelta = 3;
          toneTag = 'Apoiado';
          characterReply = `Saber que o clube pensa no meu físico além do próximo jogo me dá tranquilidade. Vou respeitar cada etapa para voltar confiante.`;
          memoryKind = 'saude';
          memorySummary = 'Sentiu respaldo da diretoria e comissão durante recuperação/retorno pós-lesão.';
          memorySentiment = 'positivo';
        } else if (traits.temperament <= 44 && session.situationKind === 'promessa_quebrada') {
          trustDelta = 3;
          respectDelta = 4;
          moraleDelta = 2;
          toneTag = 'Cauteloso';
          characterReply = `Valorizo você assumir o erro em vez de inventar desculpa, mas vou precisar ver atitude prática nas próximas semanas.`;
          memorySummary = 'Aceitou pedido de desculpas após promessa quebrada, mas segue em alerta.';
          memorySentiment = 'neutro';
        } else {
          trustDelta = 5;
          fairnessDelta = 4;
          moraleDelta = 3;
          toneTag = 'Receptivo';
          characterReply = `Bom ouvir que vocês acompanham meu esforço no dia a dia. Vou continuar focado para estar pronto quando surgir a brecha.`;
          memorySummary = 'Teve conversa aberta com o comando e saiu sentindo-se ouvido.';
          memorySentiment = 'positivo';
        }
        break;

      case 'profissionalismo':
        if (session.situationKind === 'vida_pessoal') {
          if (traits.professionalism >= 78 && traits.temperament >= 58) {
            trustDelta = -2;
            respectDelta = 2;
            moraleDelta = -1;
            toneTag = 'Contido';
            characterReply = `Entendo o lado profissional do clube. Vou tentar separar as coisas, embora não seja simples neste momento.`;
            memorySummary = 'Ouviu cobrança por foco durante fase pessoal e respondeu com contenção.';
            memorySentiment = 'neutro';
          } else {
            trustDelta = -10;
            respectDelta = -6;
            moraleDelta = -6;
            toneTag = 'Magoado';
            characterReply = `Eu sei das minhas obrigações, mas esperava um mínimo de sensibilidade num momento difícil. Vou cumprir meu contrato, mas isso marca.`;
            memorySummary = 'Sentiu frieza do comando ao compartilhar uma dificuldade pessoal.';
            memorySentiment = 'negativo';
          }
        } else if (session.situationKind === 'ocorrencia_disciplinar') {
          if (traits.professionalism >= 62 && traits.temperament >= 50) {
            respectDelta = 5;
            trustDelta = 1;
            moraleDelta = -1;
            toneTag = 'Responsável';
            characterReply = `Justo. Sei da responsabilidade de vestir a camisa do ${userClub.shortName} e não vou repetir esse erro.`;
            memorySummary = 'Aceitou cobrança disciplinar com maturidade após ocorrência fora de campo.';
            memorySentiment = 'neutro';
          } else {
            trustDelta = -7;
            respectDelta = -4;
            moraleDelta = -4;
            toneTag = 'Defensivo';
            characterReply = `Não acho justo me tratarem como culpado de tudo só por causa da repercussão. Vou seguir treinando, mas não gostei do tom.`;
            memorySummary = 'Reagiu na defensiva a cobrança disciplinar firme.';
            memorySentiment = 'negativo';
          }
        } else if (
          (session.situationKind === 'retorno_lesao' || session.situationKind === 'preocupacao_saude') &&
          traits.professionalism < 76
        ) {
          trustDelta = -6;
          fairnessDelta = -4;
          moraleDelta = -4;
          toneTag = 'Inseguro';
          characterReply = `Estou me esforçando todo dia para voltar bem. Esperava mais compreensão sobre o que passei no DM em vez de cobrança fria.`;
          memoryKind = 'saude';
          memorySummary = 'Sentiu pouca compreensão sobre sua condição física em conversa pós-lesão.';
          memorySentiment = 'negativo';
        } else if (traits.professionalism >= 72 && traits.temperament >= 55) {
          respectDelta = 6;
          trustDelta = 2;
          moraleDelta = 2;
          toneTag = 'Profissional';
          characterReply = `Justo. Cobrança faz parte de clube grande — vou responder trabalhando ainda mais forte no CT.`;
          memorySummary = 'Reagiu com maturidade a uma cobrança direta por profissionalismo.';
          memorySentiment = 'positivo';
        } else {
          // Backfires on temperamental / vain / low-professionalism players!
          trustDelta = -8;
          fairnessDelta = -7;
          moraleDelta = -5;
          toneTag = 'Defensivo';
          characterReply = `Fácil cobrar profissionalismo quando não é você ficando de fora sem explicação. Essa postura só afasta o grupo.`;
          memorySummary = 'Reagiu mal a uma cobrança ríspida e aumentou o desgaste com o comando.';
          memorySentiment = 'negativo';
        }
        break;

      case 'prometer_oportunidades':
        if (hasBrokenPromise) {
          trustDelta = -3;
          fairnessDelta = -2;
          moraleDelta = -1;
          toneTag = 'Desconfiado';
          characterReply = `Você já prometeu antes e não cumpriu. Vou cobrar em campo, mas não espere que eu acredite só na palavra desta vez.`;
          memorySummary = 'Recebeu nova promessa com ceticismo por causa de histórico quebrado.';
          memorySentiment = 'negativo';
        } else {
          trustDelta = 7;
          fairnessDelta = 6;
          moraleDelta = 5;
          toneTag = 'Motivado';
          characterReply =
            player.squadLevel === 'youth'
              ? `É tudo o que eu queria ouvir! Vou dar a vida nos treinos para honrar essa chance no profissional.`
              : `Combinado. Vou corresponder quando entrar — só peço que cumpram o que está sendo dito aqui.`;
          memoryKind = 'promessa_feita';
          memorySummary =
            player.squadLevel === 'youth'
              ? 'Recebeu promessa de espaço no profissional nas próximas rodadas.'
              : 'Recebeu promessa de oportunidades nas próximas 3 rodadas.';
          memorySentiment = 'positivo';
        }
        if (!player.behavior.activePromises.some((pr) => pr.status === 'ativa')) {
          const promiseKind: BehavioralPromiseKind =
            player.squadLevel === 'youth' ? 'espaco_base' : 'mais_minutos';
          const deadlineRound = Math.min(migrated.totalRounds, migrated.currentRound + 3);
          createdPromise = {
            id: `pr_${player.id}_${migrated.season}_${migrated.currentRound}`,
            kind: promiseKind,
            description:
              promiseKind === 'espaco_base'
                ? 'Promover ao profissional nas próximas rodadas'
                : 'Atuar em pelo menos 2 das próximas 3 rodadas',
            madeSeason: migrated.season,
            madeRound: migrated.currentRound,
            deadlineSeason: migrated.season,
            deadlineRound,
            status: 'ativa',
            targetMatches: promiseKind === 'mais_minutos' ? 2 : undefined,
            progressMatches: 0,
          };
        }
        break;

      case 'explicar_decisao':
        if (traits.vanity >= 76 && traits.temperament <= 46) {
          trustDelta = -2;
          respectDelta = 1;
          moraleDelta = -2;
          toneTag = 'Contrariado';
          characterReply = `Entendi o seu ponto, mas continuo achando que eu deveria estar em campo. Não concordo com essa leitura.`;
          memorySummary = 'Discordou das justificativas técnicas sobre sua utilização.';
          memorySentiment = 'negativo';
        } else {
          respectDelta = 6;
          fairnessDelta = 6;
          trustDelta = 3;
          moraleDelta = 2;
          toneTag = 'Esclarecido';
          characterReply = `Agradeço a transparência. Mesmo querendo jogar mais, saber exatamente o critério ajuda a trabalhar em cima do que falta.`;
          memorySummary = 'Valorizou a transparência nas explicações sobre decisões técnicas.';
          memorySentiment = 'positivo';
        }
        rel.subbedEarlyFriction = 0;
        break;

      case 'mediar': {
        const conflictRel = dr.relations.find(
          (r) => r.type === 'conflito' && (r.playerAId === player.id || r.playerBId === player.id),
        );
        if (conflictRel) {
          const otherId = conflictRel.playerAId === player.id ? conflictRel.playerBId : conflictRel.playerAId;
          const otherPlayer = nextPlayers[otherId];
          conflictRel.type = 'respeito';
          conflictRel.strength = 22;
          conflictRel.lastUpdatedRound = migrated.currentRound;
          conflictRel.note = `Mediação da diretoria encerrou o atrito entre ${player.name} e ${otherPlayer?.name || 'colega'}.`;
          if (otherPlayer) {
            nextPlayers[otherId] = recordPlayerMemory(
              { ...otherPlayer, morale: clamp(otherPlayer.morale + 3, 18, 99) },
              {
                id: `mem_rec_${migrated.season}_${migrated.currentRound}_${otherId}`,
                season: migrated.season,
                round: migrated.currentRound,
                kind: 'reconciliacao',
                summary: `Reconciliou-se com ${player.name} após mediação do comando.`,
                sentiment: 'positivo',
                impactWeight: 6,
                relatedEntityId: player.id,
                relatedEntityName: player.name,
              },
            );
          }
          trustDelta = 6;
          respectDelta = 7;
          moraleDelta = 4;
          toneTag = 'Conciliador';
          characterReply = `Certo. Pelo bem do ${userClub.shortName}, vou conversar com ${otherPlayer?.name || 'ele'} e zerar essa história hoje mesmo.`;
          memoryKind = 'reconciliacao';
          memorySummary = `Reconciliou-se com ${otherPlayer?.name || 'colega'} após mediação no vestiário.`;
          memorySentiment = 'positivo';
        } else {
          trustDelta = 3;
          moraleDelta = 2;
          toneTag = 'Conciliador';
          characterReply = `Pode contar comigo para manter o ambiente leve no CT.`;
        }
        break;
      }

      case 'elogiar':
        if (traits.vanity >= 65 || traits.loyalty >= 65) {
          trustDelta = 7;
          projectDelta = 6;
          moraleDelta = 5;
          toneTag = 'Valorizado';
          characterReply = `Fico muito feliz com o reconhecimento. Sinto que meu trabalho é visto aqui e quero retribuir dentro de campo.`;
          memorySummary = 'Recebeu reconhecimento individual que fortaleceu identificação com o clube.';
          memorySentiment = 'positivo';
        } else {
          trustDelta = 4;
          moraleDelta = 3;
          toneTag = 'Motivado';
          characterReply = `Obrigado pela confiança. Seguirei mantendo o foco para ajudar a equipe.`;
        }
        break;

      case 'negociar_solucao':
        trustDelta = 5;
        respectDelta = 5;
        fairnessDelta = 5;
        moraleDelta = 3;
        toneTag = 'Construtivo';
        if (session.situationKind === 'promessa_quebrada') {
          characterReply = `Fechado. Preferia que tudo tivesse ocorrido antes, mas um plano honesto agora já mostra respeito.`;
          memorySummary = 'Chegou a um novo alinhamento honesto após ruído anterior.';
        } else {
          characterReply = `Esse equilíbrio funciona para mim. Vamos seguir trabalhando juntos com clareza.`;
          memorySummary = 'Alinhou solução prática em conversa direta com o comando.';
        }
        memorySentiment = 'positivo';
        break;

      case 'encerrar':
      default:
        toneTag = 'Encerrado';
        characterReply = `Tudo bem, vamos seguir a rotina de treinos e conversar novamente quando precisar.`;
        break;
    }

    rel.trust = clamp(rel.trust + trustDelta, 5, 100);
    rel.respect = clamp(rel.respect + respectDelta, 5, 100);
    rel.fairnessPerception = clamp(rel.fairnessPerception + fairnessDelta, 5, 100);
    rel.projectIdentification = clamp(rel.projectIdentification + projectDelta, 5, 100);
    rel.lastUpdatedSeason = migrated.season;
    rel.lastUpdatedRound = migrated.currentRound;
    const { status, statusLabel } = deriveCoachRelationStatus(rel);

    const updatedPromises = createdPromise
      ? [...player.behavior.activePromises, createdPromise].slice(-6)
      : player.behavior.activePromises;

    const adjustedMedPsych = applyMedicalDialogueIntentAdjustment(player, choice.intent);
    player = {
      ...player,
      morale: clamp(player.morale + moraleDelta, 18, 99),
      behavior: {
        ...player.behavior,
        coachRelation: { ...rel, status, statusLabel },
        activePromises: updatedPromises,
        medicalPsychology: adjustedMedPsych ?? player.behavior.medicalPsychology,
      },
    };

    if (memorySummary) {
      player = recordPlayerMemory(player, {
        id: `mem_dlg_${migrated.season}_${migrated.currentRound}_${player.id}_${session.turn}_${choice.intent}`,
        season: migrated.season,
        round: migrated.currentRound,
        kind: memoryKind,
        summary: memorySummary,
        sentiment: memorySentiment,
        impactWeight: createdPromise || memoryKind === 'reconciliacao' ? 7 : 5,
      });
    }

    // Recompute standing/situation tag
    const isStarter = userClub.tactics.starterIds.includes(player.id);
    player = {
      ...player,
      behavior: {
        ...player.behavior!,
        currentSituationTag: derivePlayerSituationTag(
          player,
          player.behavior!.coachRelation,
          player.behavior!.personalLife,
          isStarter,
          dr.relations,
        ),
        squadStandingLabel: deriveSquadStandingLabel(player, isStarter, dr),
      },
    };

    nextPlayers[player.id] = player;
    nextPlayerTrust[player.id] = clamp(
      Math.round((nextPlayerTrust[player.id] ?? rel.trust) * 0.4 + rel.trust * 0.6),
      10,
      100,
    );

    // Sync with negotiations.playerRelations if present
    if (nextNegotiations) {
      const existingPr = nextNegotiations.playerRelations?.[player.id];
      const delta = Math.round((trustDelta + respectDelta) * 0.5);
      nextNegotiations = {
        ...nextNegotiations,
        playerRelations: {
          ...(nextNegotiations.playerRelations || {}),
          [player.id]: {
            entityId: player.id,
            entityType: 'player',
            score: clamp((existingPr?.score ?? 58) + delta, 10, 100),
            completedDeals: existingPr?.completedDeals ?? 0,
            failedNegotiations: existingPr?.failedNegotiations ?? 0,
            rejectedOffers: existingPr?.rejectedOffers ?? 0,
            promisesKept: existingPr?.promisesKept ?? 0,
            promisesBroken: existingPr?.promisesBroken ?? 0,
            rivalryLevel: existingPr?.rivalryLevel ?? 0,
            lastInteractionSeason: migrated.season,
            lastInteractionRound: migrated.currentRound,
            recentNote: memorySummary || `Conversa no gabinete (${toneTag})`,
          },
        },
      };
    }

    // Publish news on major loyalty/reconciliation statements
    if (isClosing && memoryKind === 'reconciliacao') {
      generatedNews = createBehavioralNewsArticle({
        id: `news_beh_reconcile_${migrated.season}_${migrated.currentRound}_${player.id}`,
        season: migrated.season,
        round: migrated.currentRound,
        category: 'diretoria',
        headline: `Paz selada no CT: mediação encerra atrito envolvendo ${player.name} no ${userClub.shortName}`,
        summary: `A diretoria conduziu conversa direta no vestiário e o ambiente voltou à normalidade para a sequência da temporada.`,
        relatedClubId: userClub.id,
        relatedPlayerId: player.id,
      });
    } else if (isClosing && rel.status === 'aliado' && traits.loyalty >= 74 && trustDelta >= 5) {
      generatedNews = createBehavioralNewsArticle({
        id: `news_beh_stay_${migrated.season}_${migrated.currentRound}_${player.id}`,
        season: migrated.season,
        round: migrated.currentRound,
        category: 'diretoria',
        headline: `Identificação: ${player.name} reforça desejo de seguir fazendo história no ${userClub.shortName}`,
        summary: `Após diálogo positivo com a cúpula do clube, ${player.name} sinalizou total comprometimento com o projeto esportivo.`,
        relatedClubId: userClub.id,
        relatedPlayerId: player.id,
      });
    }

    const parts: string[] = [];
    if (moraleDelta !== 0) parts.push(`Moral ${moraleDelta > 0 ? '+' : ''}${moraleDelta}`);
    if (trustDelta !== 0) parts.push(`Confiança ${trustDelta > 0 ? '+' : ''}${trustDelta}`);
    if (createdPromise) parts.push(`Promessa registrada até S${createdPromise.deadlineRound}`);
    if (memoryKind === 'reconciliacao') parts.push('Conflito resolvido no vestiário');
    impactSummary = parts.length > 0 ? parts.join(' · ') : 'Diálogo registrado';
  } else {
    // Agent turn resolution
    const agent = nextNegotiations?.agents?.[entityId];
    if (!agent || !nextNegotiations) {
      return { state: migrated, session: null, impactSummary: '' };
    }
    let relDelta = 0;
    switch (choice.intent) {
      case 'aceitar_convite':
        relDelta = 9;
        toneTag = 'Parceria';
        characterReply = `Excelente! O encontro foi produtivo e fortaleceu muito a ponte entre a ${agent.agencyName} e o ${userClub.shortName}. Conte comigo nas próximas janelas.`;
        break;
      case 'recusar_convite':
        relDelta = agent.patience >= 4 ? -1 : -4;
        toneTag = 'Formal';
        characterReply = `Compreendo a agenda apertada. Fica para uma próxima oportunidade — seguimos em contato profissional.`;
        break;
      case 'negociar_solucao':
        relDelta = 6;
        toneTag = 'Construtivo';
        characterReply = `Ótimo ouvir abertura da diretoria. Vamos manter esse canal direto para construir boas operações para os dois lados.`;
        break;
      case 'explicar_decisao':
        relDelta = agent.careerFocus >= 70 ? 4 : 1;
        toneTag = 'Transparente';
        characterReply = `Agradeço pela clareza sobre o projeto esportivo. Vou repassar essa leitura ao atleta e acompanhar a evolução nas próximas rodadas.`;
        break;
      case 'profissionalismo':
        relDelta = agent.loyaltyBias >= 68 ? -2 : -7;
        toneTag = 'Tenso';
        characterReply = `Respeito a autonomia do clube, mas também defendo a carreira dos meus clientes. Se o cenário não melhorar, o mercado tem outras portas.`;
        break;
      default:
        relDelta = 0;
        toneTag = 'Encerrado';
        characterReply = `Perfeito, seguimos conversando ao longo da temporada.`;
        break;
    }

    const prevRel = nextNegotiations.agentRelations?.[agent.id];
    const nextScore = clamp((prevRel?.score ?? 55) + relDelta, 10, 100);
    nextNegotiations = {
      ...nextNegotiations,
      agentRelations: {
        ...(nextNegotiations.agentRelations || {}),
        [agent.id]: {
          entityId: agent.id,
          entityType: 'agent',
          score: nextScore,
          completedDeals: prevRel?.completedDeals ?? 0,
          failedNegotiations: prevRel?.failedNegotiations ?? 0,
          rejectedOffers: prevRel?.rejectedOffers ?? 0,
          promisesKept: prevRel?.promisesKept ?? 0,
          promisesBroken: prevRel?.promisesBroken ?? 0,
          rivalryLevel: prevRel?.rivalryLevel ?? 0,
          lastInteractionSeason: migrated.season,
          lastInteractionRound: migrated.currentRound,
          recentNote: `Conversa sobre ${session.title} (${toneTag})`,
        },
      },
    };
    impactSummary =
      relDelta !== 0
        ? `Relação com ${agent.name} ${relDelta > 0 ? '+' : ''}${relDelta} (${nextScore}/100)`
        : `Contato registrado com ${agent.agencyName}`;
  }

  const charMsg: DialogueTurnMessage = {
    id: `msg_char_${Date.now()}_${session.turn}`,
    turn: session.turn,
    sender: 'character',
    senderName: session.entityName,
    text: characterReply,
    toneTag,
  };

  const nextMessages = [...session.messages, managerMsg, charMsg];
  const nextChoices: DialogueChoiceOption[] = isClosing
    ? []
    : session.targetType === 'player'
      ? getPlayerSituationChoices(
          session.situationKind,
          nextTurn,
          nextPlayers[entityId],
          Boolean(nextPlayers[entityId]?.behavior?.memories.some((m) => m.kind === 'promessa_quebrada')),
        )
      : getAgentChoices(session.situationKind, nextTurn);

  const updatedSession: ChainedDialogueSession = {
    ...session,
    turn: isClosing ? session.turn : nextTurn,
    status: isClosing ? 'concluida' : 'ativa',
    messages: nextMessages,
    availableChoices: nextChoices,
    outcomeSummary: isClosing ? impactSummary : session.outcomeSummary,
    chosenIntents: [...session.chosenIntents, choice.intent],
  };

  // Mark linked situation / outreach resolved when closing
  const nextPendingSituations = isClosing
    ? system.pendingSituations.map((s) =>
        s.id === session.situationId || (s.entityId === entityId && s.kind === session.situationKind)
          ? { ...s, resolved: true }
          : s,
      )
    : system.pendingSituations;

  const nextAgentOutreaches = isClosing
    ? system.agentOutreaches.map((o) =>
        o.id === session.situationId || (session.targetType === 'agent' && o.agentId === entityId && o.status === 'pendente')
          ? { ...o, status: 'respondida' as const }
          : o,
      )
    : system.agentOutreaches;

  // Recompute dressing room atmosphere if player dialogue changed morale/conflict
  const seniorSquad = Object.values(nextPlayers).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
  );
  const drMetrics = computeDressingRoomAtmosphere(seniorSquad, dr.relations, dr.leaderIds);
  dr.atmosphere = drMetrics.atmosphere;
  dr.cohesionLabel = drMetrics.cohesionLabel;
  dr.recentSummary = drMetrics.recentSummary;

  const nextRecentSummaries = isClosing
    ? [
        {
          id: updatedSession.id,
          entityId,
          entityName: session.entityName,
          season: migrated.season,
          round: migrated.currentRound,
          outcomeSummary: impactSummary,
        },
        ...system.recentDialogueSummaries,
      ].slice(0, 20)
    : system.recentDialogueSummaries;

  return {
    state: {
      ...migrated,
      players: nextPlayers,
      playerTrust: nextPlayerTrust,
      negotiations: nextNegotiations,
      newsFeed: generatedNews ? prependNewsArticles(migrated.newsFeed, [generatedNews]) : migrated.newsFeed,
      behaviorSystem: {
        ...system,
        dressingRooms: {
          ...system.dressingRooms,
          [userClub.id]: dr,
        },
        pendingSituations: nextPendingSituations,
        agentOutreaches: nextAgentOutreaches,
        activeDialogues: {
          ...system.activeDialogues,
          [entityId]: updatedSession,
        },
        recentDialogueSummaries: nextRecentSummaries,
      },
    },
    session: updatedSession,
    impactSummary,
  };
}

/**
 * Multi-season carryover: preserves memories, evolves long-term relationships & dressing room,
 * cleans retired/departed ties, and refreshes captain/leaders for the new season.
 */
export function advanceBehavioralSeason(
  state: GameState,
  finishedSeason: number,
  nextSeason: number,
): GameState {
  const migrated = migrateBehavioralSystemState(state);
  const userClub = migrated.clubs[migrated.userClubId];
  const system = migrated.behaviorSystem;
  if (!userClub || !system) return migrated;

  const nextPlayers: Record<string, Player> = { ...migrated.players };
  const starterSet = new Set(userClub.tactics.starterIds);

  for (const [id, p] of Object.entries(nextPlayers)) {
    if (p.clubId !== userClub.id || !isPlayerActive(p) || !p.behavior) continue;
    const rel = { ...p.behavior.coachRelation };
    // Gentle preseason reset of short-term bench/sub friction while preserving trust, respect & memories
    rel.consecutiveBenchRounds = 0;
    rel.subbedEarlyFriction = 0;
    rel.opportunitySatisfaction = clamp(Math.round(rel.opportunitySatisfaction * 0.7 + 64 * 0.3), 25, 92);
    rel.lastUpdatedSeason = nextSeason;
    rel.lastUpdatedRound = 1;
    const { status, statusLabel } = deriveCoachRelationStatus(rel);

    const life: PlayerPersonalLife = {
      ...p.behavior.personalLife,
      cityAdaptation: clamp(p.behavior.personalLife.cityAdaptation + 10, 45, 98),
      activeEffect: null,
    };

    // Expire or settle leftover promises from finished season
    const carriedPromises = p.behavior.activePromises.filter(
      (pr) => pr.status === 'ativa' && pr.deadlineSeason >= nextSeason,
    );

    const carriedMed = p.behavior.medicalPsychology
      ? {
          ...p.behavior.medicalPsychology,
          physicalConfidence: clamp(p.behavior.medicalPsychology.physicalConfidence + 14, 40, 100),
          reinjuryFear: Math.max(0, p.behavior.medicalPsychology.reinjuryFear - 18),
          absenceFrustration: Math.max(0, p.behavior.medicalPsychology.absenceFrustration - 24),
          returnAnxiety: Math.max(0, p.behavior.medicalPsychology.returnAnxiety - 24),
          reliefRoundsRemaining: 0,
        }
      : undefined;

    nextPlayers[id] = {
      ...p,
      behavior: {
        ...p.behavior,
        coachRelation: { ...rel, status, statusLabel },
        personalLife: life,
        activePromises: carriedPromises,
        medicalPsychology: carriedMed,
      },
    };
  }

  const seniorSquad = Object.values(nextPlayers).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
  );
  const youthSquad = Object.values(nextPlayers).filter(
    (p) => p.clubId === userClub.id && isYouthAcademyPlayer(p),
  );
  const validIds = new Set([...seniorSquad.map((p) => p.id), ...youthSquad.map((p) => p.id)]);

  const prevDr = system.dressingRooms[userClub.id];
  const carriedRelations = (prevDr?.relations || [])
    .filter((r) => validIds.has(r.playerAId) && validIds.has(r.playerBId))
    .map((r) => ({
      ...r,
      // Conflicts soften slightly across seasons unless unresolved
      type: r.type === 'conflito' && r.strength > -60 ? ('rivalidade' as const) : r.type,
      strength:
        r.type === 'amizade' || r.type === 'mentoria'
          ? clamp(r.strength + 3, -100, 100)
          : r.strength,
    }));

  const sortedLeaders = [...seniorSquad].sort(
    (a, b) => getPersonalityTraits(b).leadership - getPersonalityTraits(a).leadership,
  );
  const captainId =
    prevDr?.captainId && validIds.has(prevDr.captainId)
      ? prevDr.captainId
      : sortedLeaders[0]?.id;
  const leaderIds = sortedLeaders.slice(0, Math.min(3, sortedLeaders.length)).map((p) => p.id);

  const metrics = computeDressingRoomAtmosphere(seniorSquad, carriedRelations, leaderIds);
  const refreshedDr: DressingRoomState = {
    ...(prevDr || buildInitialDressingRoom(userClub, seniorSquad, youthSquad, nextSeason, 1)),
    captainId,
    leaderIds,
    relations: carriedRelations,
    atmosphere: metrics.atmosphere,
    cohesionLabel: metrics.cohesionLabel,
    recentSummary:
      finishedSeason > 0
        ? `Início da T${nextSeason}: ${metrics.recentSummary}`
        : metrics.recentSummary,
  };

  for (const p of [...seniorSquad, ...youthSquad]) {
    const cur = nextPlayers[p.id];
    if (cur?.behavior) {
      nextPlayers[p.id] = {
        ...cur,
        behavior: {
          ...cur.behavior,
          currentSituationTag: derivePlayerSituationTag(
            cur,
            cur.behavior.coachRelation,
            cur.behavior.personalLife,
            starterSet.has(cur.id),
            refreshedDr.relations,
          ),
          squadStandingLabel: deriveSquadStandingLabel(cur, starterSet.has(cur.id), refreshedDr),
        },
      };
    }
  }

  return {
    ...migrated,
    players: nextPlayers,
    behaviorSystem: {
      ...system,
      dressingRooms: {
        ...system.dressingRooms,
        [userClub.id]: refreshedDr,
      },
      pendingSituations: [],
      agentOutreaches: [],
      activeDialogues: {},
      lastPersonalEventRound: 0,
      lastAgentOutreachRound: 0,
    },
  };
}

/**
 * Helper for UI: returns concise, human-centric behavioral details for a player (no raw personality number wall).
 */
export function getPlayerBehavioralOverview(
  state: GameState,
  player: Player,
): {
  coachStatusLabel: string;
  coachStatus: CoachRelationshipStatus;
  situationTag: string;
  squadStandingLabel: string;
  personalLifeSummary: string;
  activeLifeEffect: ActivePersonalLifeEffect | null;
  activePromises: PlayerBehavioralPromise[];
  memories: PlayerMemoryEntry[];
  relevantRelations: Array<{
    id: string;
    otherPlayerId: string;
    otherPlayerName: string;
    type: PeerRelationType;
    typeLabel: string;
    note: string;
    sentiment: 'positivo' | 'neutro' | 'negativo';
  }>;
  pendingSituation?: PendingBehavioralSituation;
  medicalBehaviorTag?: string;
  medicalBehaviorSummary?: string;
} {
  const beh = player.behavior;
  const dr = player.clubId ? state.behaviorSystem?.dressingRooms?.[player.clubId] : undefined;

  const peerLabels: Record<PeerRelationType, { label: string; sentiment: 'positivo' | 'neutro' | 'negativo' }> = {
    amizade: { label: 'Amizade', sentiment: 'positivo' },
    mentoria: { label: 'Mentoria', sentiment: 'positivo' },
    respeito: { label: 'Respeito profissional', sentiment: 'positivo' },
    disputa_posicao: { label: 'Disputa por vaga', sentiment: 'neutro' },
    rivalidade: { label: 'Rivalidade interna', sentiment: 'negativo' },
    conflito: { label: 'Conflito ativo', sentiment: 'negativo' },
  };

  const relevantRelations = (dr?.relations || [])
    .filter((r) => r.playerAId === player.id || r.playerBId === player.id)
    .map((r) => {
      const otherId = r.playerAId === player.id ? r.playerBId : r.playerAId;
      const other = state.players[otherId];
      const meta = peerLabels[r.type];
      return {
        id: r.id,
        otherPlayerId: otherId,
        otherPlayerName: other?.name || 'Companheiro',
        type: r.type,
        typeLabel: meta.label,
        note: r.note,
        sentiment: meta.sentiment,
      };
    });

  const life = beh?.personalLife;
  let personalLifeSummary = 'Rotina pessoal estável e adaptada ao clube.';
  if (life) {
    const maritalLabel =
      life.maritalStatus === 'casado'
        ? 'Casado'
        : life.maritalStatus === 'relacionamento'
          ? 'Em relacionamento'
          : life.maritalStatus === 'separado'
            ? 'Separado'
            : life.maritalStatus === 'divorciado'
              ? 'Divorciado'
              : 'Solteiro';
    const kidsLabel = life.hasChildren
      ? life.childrenCount === 1
        ? ' · 1 filho'
        : ` · ${life.childrenCount} filhos`
      : '';
    const propertyLabel = life.ownsProperty ? ' · Imóvel próprio' : '';
    const adaptLabel =
      life.cityAdaptation >= 78
        ? 'Totalmente adaptado à cidade'
        : life.cityAdaptation >= 58
          ? 'Adaptando-se bem à rotina local'
          : 'Ainda em adaptação fora de campo';
    personalLifeSummary = `${maritalLabel}${kidsLabel}${propertyLabel} · ${adaptLabel}`;
  }

  const pendingSituation = state.behaviorSystem?.pendingSituations.find(
    (s) => s.entityId === player.id && !s.resolved,
  );

  const medView = describePlayerMedicalBehaviorQualitative(player);

  return {
    coachStatusLabel: beh?.coachRelation.statusLabel || 'Relação profissional',
    coachStatus: beh?.coachRelation.status || 'profissional',
    situationTag: beh?.currentSituationTag || 'Integrado ao grupo',
    squadStandingLabel: beh?.squadStandingLabel || 'Integrado ao elenco',
    personalLifeSummary,
    activeLifeEffect: life?.activeEffect || null,
    activePromises: (beh?.activePromises || []).filter((pr) => pr.status === 'ativa'),
    memories: (beh?.memories || []).slice(0, 6),
    relevantRelations,
    pendingSituation,
    medicalBehaviorTag: medView.tag || undefined,
    medicalBehaviorSummary: medView.summary || undefined,
  };
}

export function countUrgentBehavioralAlerts(state: GameState): number {
  const sys = state.behaviorSystem;
  if (!sys) return 0;
  const sits = sys.pendingSituations.filter((s) => !s.resolved).length;
  const outs = sys.agentOutreaches.filter((o) => o.status === 'pendente').length;
  const leaves = (sys.leaveRequests || []).filter((r) => r.status === 'pendente').length;
  return sits + outs + leaves;
}

export interface PlayerAIProposalExecutionResult {
  state: GameState;
  applied: boolean;
  summary?: string;
  rejectedReason?: string;
}

const PROMISE_KIND_METADATA: Record<
  BehavioralPromiseKind,
  { label: string; defaultDescription: string; targetMatches?: number; roundsWindow: number }
> = {
  mais_minutos: {
    label: 'Mais minutos em campo',
    defaultDescription: 'Dar mais minutos nas próximas rodadas conforme o rendimento nos treinos.',
    targetMatches: 3,
    roundsWindow: 6,
  },
  titularidade: {
    label: 'Sequência como titular',
    defaultDescription: 'Oferecer sequência no time titular nas próximas partidas.',
    targetMatches: 4,
    roundsWindow: 7,
  },
  renovacao: {
    label: 'Abrir diálogo de renovação',
    defaultDescription: 'Avaliar renovação contratual junto à diretoria nas próximas semanas.',
    roundsWindow: 8,
  },
  transferencia: {
    label: 'Avaliar saída no mercado',
    defaultDescription: 'Considerar propostas adequadas de mercado caso surja oportunidade.',
    roundsWindow: 8,
  },
  espaco_base: {
    label: 'Espaço gradual para a base',
    defaultDescription: 'Integrar gradualmente o jovem aos planos da equipe principal.',
    targetMatches: 2,
    roundsWindow: 7,
  },
  resolucao_conflito: {
    label: 'Mediação de conflito no vestiário',
    defaultDescription: 'Acompanhar e mediar o clima interno para restabelecer harmonia no grupo.',
    roundsWindow: 5,
  },
};

/**
 * Engine-owned bridge that evaluates and applies a validated AI proposal strictly inside
 * existing behavioral systems (coachRelation, playerTrust, existing morale drift,
 * activePromises, and dressingRoom relations).
 *
 * Guarantees:
 * - Never creates a parallel morale system.
 * - Never alters technical/physical/mental attributes, overall, potential, contracts, wages, or finances.
 * - Enforces one coach-relationship adjustment per player per round to prevent farming.
 * - Every applied consequence returns a transparent human-readable summary.
 */
export function applyValidatedPlayerAIProposal(
  state: GameState,
  playerId: string,
  proposal: {
    type: 'adjust_coach_relationship' | 'register_behavioral_promise' | 'adjust_peer_relation';
    rationale: string;
    direction?: 'positiva' | 'neutra' | 'negativa';
    intensity?: 'leve' | 'moderada';
    promiseKind?: BehavioralPromiseKind;
    peerPlayerId?: string;
  },
  options?: {
    alreadyAdjustedThisRound?: boolean;
  },
): PlayerAIProposalExecutionResult {
  const migrated = migrateBehavioralSystemState(state);
  const club = migrated.clubs[migrated.userClubId];
  const player = migrated.players[playerId];
  if (!club || !player || player.clubId !== migrated.userClubId || !player.behavior) {
    return {
      state: migrated,
      applied: false,
      rejectedReason: 'Atleta não pertence ao elenco atual do clube.',
    };
  }

  const starterSet = new Set(club.tactics?.starterIds || []);
  const room = migrated.behaviorSystem?.dressingRooms?.[migrated.userClubId];

  if (proposal.type === 'adjust_coach_relationship') {
    if (options?.alreadyAdjustedThisRound) {
      return {
        state: migrated,
        applied: false,
        rejectedReason: 'Relação com este atleta já foi ajustada nesta semana.',
      };
    }
    const direction = proposal.direction || 'neutra';
    if (direction === 'neutra') {
      return {
        state: migrated,
        applied: false,
        rejectedReason: 'Conversa manteve a relação estável.',
      };
    }

    const sign = direction === 'positiva' ? 1 : -1;
    const step = proposal.intensity === 'moderada' ? 4 : 2;
    const moraleStep = proposal.intensity === 'moderada' ? 2 : 1;

    const prevRel = player.behavior.coachRelation;
    const nextTrust = clamp(prevRel.trust + sign * step, 12, 98);
    const nextRespect = clamp(prevRel.respect + sign * Math.max(1, step - 1), 15, 98);
    const nextFairness = clamp(prevRel.fairnessPerception + sign * Math.max(1, step - 1), 15, 98);
    const nextProject = clamp(
      prevRel.projectIdentification + (sign > 0 ? 1 : -1),
      15,
      98,
    );

    const partialRel = {
      ...prevRel,
      trust: nextTrust,
      respect: nextRespect,
      fairnessPerception: nextFairness,
      projectIdentification: nextProject,
      lastUpdatedSeason: migrated.season,
      lastUpdatedRound: migrated.currentRound,
    };
    const { status, statusLabel } = deriveCoachRelationStatus(partialRel);
    const nextCoachRel: CoachRelationshipState = {
      ...partialRel,
      status,
      statusLabel,
    };

    const nextMorale = clamp(player.morale + sign * moraleStep, 18, 98);
    const adjustedMedPsych = applyMedicalDialogueIntentAdjustment(
      player,
      sign > 0 ? 'positiva' : 'negativa',
    );
    const updatedPlayer: Player = {
      ...player,
      morale: nextMorale,
      behavior: {
        ...player.behavior,
        coachRelation: nextCoachRel,
        medicalPsychology: adjustedMedPsych ?? player.behavior.medicalPsychology,
        currentSituationTag: derivePlayerSituationTag(
          {
            ...player,
            behavior: {
              ...player.behavior,
              medicalPsychology: adjustedMedPsych ?? player.behavior.medicalPsychology,
            },
          },
          nextCoachRel,
          player.behavior.personalLife,
          starterSet.has(player.id),
          room?.relations || [],
        ),
        squadStandingLabel: deriveSquadStandingLabel(player, starterSet.has(player.id), room),
      },
    };

    return {
      state: {
        ...migrated,
        players: {
          ...migrated.players,
          [player.id]: updatedPlayer,
        },
        playerTrust: {
          ...(migrated.playerTrust || {}),
          [player.id]: nextTrust,
        },
      },
      applied: true,
      summary:
        sign > 0
          ? `Relação com a comissão fortalecida (${statusLabel}).`
          : `Desgaste registrado na relação com a comissão (${statusLabel}).`,
    };
  }

  if (proposal.type === 'register_behavioral_promise') {
    const kind = proposal.promiseKind;
    if (!kind || !PROMISE_KIND_METADATA[kind]) {
      return {
        state: migrated,
        applied: false,
        rejectedReason: 'Tipo de promessa não reconhecido pelo motor.',
      };
    }

    const activePromises = player.behavior.activePromises.filter((p) => p.status === 'ativa');
    if (activePromises.some((p) => p.kind === kind)) {
      return {
        state: migrated,
        applied: false,
        rejectedReason: 'Já existe uma promessa ativa equivalente para este atleta.',
      };
    }
    if (activePromises.length >= 3) {
      return {
        state: migrated,
        applied: false,
        rejectedReason: 'Limite de promessas simultâneas atingido para este atleta.',
      };
    }

    const meta = PROMISE_KIND_METADATA[kind];
    const rawDeadlineRound = migrated.currentRound + meta.roundsWindow;
    const deadlineSeason =
      rawDeadlineRound > migrated.totalRounds ? migrated.season + 1 : migrated.season;
    const deadlineRound =
      rawDeadlineRound > migrated.totalRounds
        ? Math.min(migrated.totalRounds, rawDeadlineRound - migrated.totalRounds)
        : rawDeadlineRound;

    const cleanRationale = proposal.rationale.trim();
    const description =
      cleanRationale.length >= 12 ? cleanRationale.slice(0, 160) : meta.defaultDescription;

    const newPromise: PlayerBehavioralPromise = {
      id: `prom_ai_${player.id}_${migrated.season}_${migrated.currentRound}_${kind}`,
      kind,
      description,
      madeSeason: migrated.season,
      madeRound: migrated.currentRound,
      deadlineSeason,
      deadlineRound,
      status: 'ativa',
      targetMatches: meta.targetMatches,
      progressMatches: 0,
    };

    const withPromise: Player = recordPlayerMemory(
      {
        ...player,
        behavior: {
          ...player.behavior,
          activePromises: [newPromise, ...player.behavior.activePromises].slice(0, 6),
        },
      },
      {
        season: migrated.season,
        round: migrated.currentRound,
        kind: 'promessa_feita',
        summary: `Compromisso assumido em conversa individual: ${meta.label} (prazo T${deadlineSeason} S${deadlineRound}).`,
        sentiment: 'positivo',
        impactWeight: 8,
      },
    );

    return {
      state: {
        ...migrated,
        players: {
          ...migrated.players,
          [player.id]: withPromise,
        },
      },
      applied: true,
      summary: `Compromisso registrado no motor: ${meta.label} (prazo T${deadlineSeason} S${deadlineRound}).`,
    };
  }

  if (proposal.type === 'adjust_peer_relation') {
    const peerId = proposal.peerPlayerId;
    const peer = peerId ? migrated.players[peerId] : undefined;
    if (!room || !peer || peer.id === player.id || peer.clubId !== migrated.userClubId) {
      return {
        state: migrated,
        applied: false,
        rejectedReason: 'Companheiro de elenco inválido para ajuste de vestiário.',
      };
    }

    const direction = proposal.direction || 'positiva';
    const existingIdx = room.relations.findIndex(
      (r) =>
        (r.playerAId === player.id && r.playerBId === peer.id) ||
        (r.playerAId === peer.id && r.playerBId === player.id),
    );

    if (existingIdx < 0 && direction === 'negativa') {
      return {
        state: migrated,
        applied: false,
        rejectedReason: 'Não é permitido criar conflito sem vínculo prévio no vestiário.',
      };
    }

    const nextRelations = [...room.relations];
    let updatedPlayer = player;
    let summaryText = '';

    if (existingIdx >= 0) {
      const existing = nextRelations[existingIdx];
      const delta =
        direction === 'positiva'
          ? proposal.intensity === 'moderada'
            ? 14
            : 8
          : direction === 'negativa'
            ? proposal.intensity === 'moderada'
              ? -12
              : -7
            : 0;
      if (delta === 0) {
        return { state: migrated, applied: false, rejectedReason: 'Sem alteração de vínculo.' };
      }

      const nextStrength = clamp(existing.strength + delta, -95, 95);
      let nextType: PeerRelationType = existing.type;
      let nextNote = existing.note;

      if (existing.type === 'conflito' && nextStrength >= -5) {
        nextType = 'respeito';
        nextNote = `Clima amenizado após conversa individual com a comissão (T${migrated.season} S${migrated.currentRound}).`;
        updatedPlayer = recordPlayerMemory(updatedPlayer, {
          season: migrated.season,
          round: migrated.currentRound,
          kind: 'reconciliacao',
          summary: `Atrito com ${peer.name} amenizado após mediação com o treinador.`,
          sentiment: 'positivo',
          impactWeight: 7,
          relatedEntityId: peer.id,
          relatedEntityName: peer.name,
        });
      }

      nextRelations[existingIdx] = {
        ...existing,
        type: nextType,
        strength: nextStrength,
        lastUpdatedRound: migrated.currentRound,
        note: nextNote,
      };
      summaryText =
        nextType !== existing.type
          ? `Tensão com ${peer.name} amenizada no vestiário.`
          : delta > 0
            ? `Relação com ${peer.name} fortalecida no vestiário.`
            : `Tensão com ${peer.name} acentuada no vestiário.`;
    } else {
      // Only positive new bonds (veteran-youth mentorship or newcomer integration)
      const isVeteranYouth =
        (player.age >= 27 && peer.age <= 21) || (peer.age >= 27 && player.age <= 21);
      const newType: PeerRelationType = isVeteranYouth ? 'mentoria' : 'respeito';
      nextRelations.push({
        id: `rel_ai_${player.id}_${peer.id}_${migrated.season}_${migrated.currentRound}`,
        clubId: migrated.userClubId,
        playerAId: player.id,
        playerBId: peer.id,
        type: newType,
        strength: 28,
        startedSeason: migrated.season,
        startedRound: migrated.currentRound,
        lastUpdatedRound: migrated.currentRound,
        note: isVeteranYouth
          ? `Aproximação entre liderança experiente e jovem incentivada pela comissão.`
          : `Integração positiva no grupo estimulada em conversa individual.`,
      });
      summaryText = isVeteranYouth
        ? `Aproximação de mentoria com ${peer.name} iniciada no vestiário.`
        : `Integração positiva com ${peer.name} registrada no vestiário.`;
    }

    const clubSeniorPlayers = Object.values(migrated.players).filter(
      (p) => p.clubId === migrated.userClubId && isSeniorSquadPlayer(p),
    );
    const { atmosphere, cohesionLabel, recentSummary } = computeDressingRoomAtmosphere(
      clubSeniorPlayers,
      nextRelations,
      room.leaderIds,
    );

    const nextRoom: DressingRoomState = {
      ...room,
      relations: nextRelations,
      atmosphere,
      cohesionLabel,
      recentSummary,
    };

    return {
      state: {
        ...migrated,
        players: {
          ...migrated.players,
          [updatedPlayer.id]: updatedPlayer,
        },
        behaviorSystem: {
          ...migrated.behaviorSystem!,
          dressingRooms: {
            ...migrated.behaviorSystem!.dressingRooms,
            [migrated.userClubId]: nextRoom,
          },
        },
      },
      applied: true,
      summary: summaryText,
    };
  }

  return {
    state: migrated,
    applied: false,
    rejectedReason: 'Tipo de proposta não aplicável.',
  };
}

