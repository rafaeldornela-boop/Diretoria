import type {
  ActivePersonalLifeEffect,
  Club,
  ClubBehavioralSystemState,
  CoachRelationshipState,
  CoachRelationshipStatus,
  DressingRoomAffinityGroup,
  DressingRoomState,
  GameState,
  MaritalStatus,
  PeerRelationType,
  PendingBehavioralSituation,
  Player,
  PlayerBehavioralProfile,
  PlayerBehavioralPromise,
  PlayerMemoryEntry,
  PlayerPeerRelation,
  PlayerPersonalLife,
} from '../types/game';
import { clamp, createSeededRng } from './deterministicRng';
import {
  isPlayerActive,
  isSeniorSquadPlayer,
  isYouthAcademyPlayer,
} from './playerEligibility';
import { ensurePlayerIdentity } from './playerIdentityEngine';
import { describePlayerMedicalBehaviorQualitative, hasActiveMedicalPsychologyConcern } from './playerMedicalBehaviorEngine';

/**
 * Core behavioral profile, personality traits, memories, dressing room chemistry,
 * migration/initialization, match/renewal modifiers, and read-only UI selectors.
 */

export const BEHAVIOR_SYSTEM_VERSION = 1;
const MAX_MEMORIES_PER_PLAYER = 12;
export const MAX_PENDING_SITUATIONS = 4;
export const MAX_AGENT_OUTREACHES = 3;
export const MAX_PERSONAL_EVENT_HISTORY = 16;


export function getPersonalityTraits(player: Player) {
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
  let maritalStatus: MaritalStatus;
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

export function hydratePersonalLifeDefaults(life: PlayerPersonalLife): PlayerPersonalLife {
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

export function buildInitialDressingRoom(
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

  for (const id in nextPlayers) {
    const p = nextPlayers[id];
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
    initiativeCooldowns:
      existingSystem?.initiativeCooldowns && typeof existingSystem.initiativeCooldowns === 'object'
        ? existingSystem.initiativeCooldowns
        : undefined,
    initiativeLastEvaluatedKey: existingSystem?.initiativeLastEvaluatedKey,
    ignoredSituationIds: Array.isArray(existingSystem?.ignoredSituationIds)
      ? existingSystem!.ignoredSituationIds.slice(-60)
      : undefined,
    initiativeReferrals: Array.isArray(existingSystem?.initiativeReferrals)
      ? existingSystem!.initiativeReferrals.slice(0, 24)
      : undefined,
    agentOutreachCooldowns:
      existingSystem?.agentOutreachCooldowns &&
      typeof existingSystem.agentOutreachCooldowns === 'object'
        ? existingSystem.agentOutreachCooldowns
        : undefined,
    agentOutreachLastEvaluatedKey: existingSystem?.agentOutreachLastEvaluatedKey,
    ignoredOutreachIds: Array.isArray(existingSystem?.ignoredOutreachIds)
      ? existingSystem!.ignoredOutreachIds.slice(-60)
      : undefined,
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

export interface PersonalLifeContractModifiers {
  hasPersonalLifeData: boolean;
  /** Modest, bounded multiplier on desired weekly wage (0.94..1.08). */
  wageExpectationMultiplier: number;
  /** Preferred contract duration bias in years (-1..+1). */
  preferredYearsDelta: number;
  /** Adjustment to contract-length evaluation when offer is >= 3 years (-0.04..+0.06). */
  longContractPreferenceAdj: number;
  /** Modest shift in sporting interest / openness to relocate (-14..+14). */
  sportingInterestDelta: number;
  /** Shift in willingness to accept a transfer AWAY from current club (-18..+18). */
  transferOutWillingnessDelta: number;
  /** Additional resistance when relocating abroad while rooted (-12..0). */
  abroadRelocationPenalty: number;
  /** Modest shift in renewal trust/willingness with current club (-10..+10). */
  renewalTrustDelta: number;
  /** Renewal wage tolerance delta (-0.06..+0.07); negative = willing to accept less to stay. */
  renewalWageToleranceDelta: number;
  /** Optional concise human-readable note grounded in real recorded state/events. */
  contextualNote?: string;
  /** Distinct active personal-life signal identifiers. */
  signals: string[];
}

function getPersonalEventRecencyWeight(
  currentSeason: number,
  currentRound: number,
  eventSeason: number,
  eventRound: number,
): number {
  const currentAbs = currentSeason * 32 + currentRound;
  const eventAbs = eventSeason * 32 + eventRound;
  const elapsed = Math.max(0, currentAbs - eventAbs);
  if (elapsed <= 6) return 1.0;
  if (elapsed <= 16) return 0.65;
  if (elapsed <= 32) return 0.35;
  if (elapsed <= 64) return 0.15;
  return 0;
}

const NEUTRAL_PERSONAL_LIFE_MODIFIERS: PersonalLifeContractModifiers = {
  hasPersonalLifeData: false,
  wageExpectationMultiplier: 1.0,
  preferredYearsDelta: 0,
  longContractPreferenceAdj: 0,
  sportingInterestDelta: 0,
  transferOutWillingnessDelta: 0,
  abroadRelocationPenalty: 0,
  renewalTrustDelta: 0,
  renewalWageToleranceDelta: 0,
  signals: [],
};

/**
 * Evaluates gradual, strictly bounded contractual modifiers derived from real
 * player personal-life state and recorded eventHistory.
 *
 * - Players without behavior/personalLife (or with neutral baseline and no events)
 *   receive exact neutral modifiers (1.0 / 0) preserving prior behavior.
 * - Recorded events decay temporally so historical occurrences are never
 *   re-applied each round as if newly happened.
 */
export function computePersonalLifeContractModifiers(
  state: GameState,
  player: Player | undefined,
): PersonalLifeContractModifiers {
  const life = player?.behavior?.personalLife;
  if (!player || !life) return { ...NEUTRAL_PERSONAL_LIFE_MODIFIERS, signals: [] };

  let wageDelta = 0;
  let longContractAdj = 0;
  let sportingInterestDelta = 0;
  let transferOutDelta = 0;
  let abroadPenalty = 0;
  let renewalTrustDelta = 0;
  let renewalWageTolDelta = 0;
  const signals: string[] = [];
  const notes: string[] = [];

  const pushSignal = (sig: string) => {
    if (!signals.includes(sig)) signals.push(sig);
  };

  // 1. Durable family & rootedness state (steady traits, not event-looped)
  if (life.maritalStatus === 'casado') {
    longContractAdj += 0.015;
    transferOutDelta -= 3;
    abroadPenalty -= 2;
    renewalTrustDelta += 1;
    renewalWageTolDelta -= 0.01;
    pushSignal('casado');
  } else if (life.maritalStatus === 'separado' || life.maritalStatus === 'divorciado') {
    transferOutDelta += 3;
    wageDelta += 0.01;
    pushSignal('separacao_divorcio');
  }

  if (life.hasChildren && (life.childrenCount ?? 0) > 0) {
    longContractAdj += 0.025;
    transferOutDelta -= 5;
    abroadPenalty -= 4;
    renewalWageTolDelta -= 0.015;
    renewalTrustDelta += 2;
    pushSignal('filhos');
    notes.push('busca estabilidade contratual para a família');
  }

  if (life.ownsProperty) {
    longContractAdj += 0.01;
    transferOutDelta -= 4;
    abroadPenalty -= 3;
    renewalWageTolDelta -= 0.01;
    renewalTrustDelta += 1;
    pushSignal('imovel_proprio');
  }

  // 2. Continuous satisfaction & family stability with neutral dead-zone (58..74)
  const cityAdapt = Number.isFinite(life.cityAdaptation) ? life.cityAdaptation : 66;
  if (cityAdapt < 58) {
    const dissat = clamp((58 - cityAdapt) / 58, 0, 1);
    transferOutDelta += Math.round(dissat * 12);
    renewalTrustDelta -= Math.round(dissat * 6);
    renewalWageTolDelta += dissat * 0.04;
    sportingInterestDelta -= Math.round(dissat * 4);
    pushSignal('baixa_adaptacao_cidade');
    if (cityAdapt <= 45) {
      notes.push('demonstra insatisfação com a adaptação à cidade');
    }
  } else if (cityAdapt > 74) {
    const sat = clamp((cityAdapt - 74) / 26, 0, 1);
    transferOutDelta -= Math.round(sat * 10);
    renewalTrustDelta += Math.round(sat * 5);
    renewalWageTolDelta -= sat * 0.03;
    pushSignal('alta_adaptacao_cidade');
    if (cityAdapt >= 82 && notes.length === 0) {
      notes.push('está muito bem adaptado à cidade e ao clube');
    }
  }

  const famStab = Number.isFinite(life.familyStability) ? life.familyStability : 66;
  if (famStab > 74) {
    const stab = clamp((famStab - 74) / 26, 0, 1);
    longContractAdj += stab * 0.025;
    transferOutDelta -= Math.round(stab * 6);
    abroadPenalty -= Math.round(stab * 5);
    renewalWageTolDelta -= stab * 0.02;
    pushSignal('estabilidade_familiar');
    if (famStab >= 84 && !notes.some((n) => n.includes('estabilidade'))) {
      notes.unshift('valoriza estabilidade familiar e contratos mais seguros');
    }
  } else if (famStab < 50) {
    const instab = clamp((50 - famStab) / 50, 0, 1);
    transferOutDelta += Math.round(instab * 6);
    longContractAdj -= instab * 0.015;
    renewalTrustDelta -= Math.round(instab * 3);
    pushSignal('instabilidade_familiar');
  }

  // 3. Recorded personal life events with deduplication and temporal decay
  const seenEventIds = new Set<string>();
  const strongestWeightByKind = new Map<string, number>();
  for (const ev of life.eventHistory || []) {
    if (!ev || !ev.id || seenEventIds.has(ev.id)) continue;
    seenEventIds.add(ev.id);
    if (!Number.isFinite(ev.season) || !Number.isFinite(ev.round)) continue;
    const w = getPersonalEventRecencyWeight(state.season, state.currentRound, ev.season, ev.round);
    if (w <= 0) continue;
    const prev = strongestWeightByKind.get(ev.kind) ?? 0;
    if (w > prev) strongestWeightByKind.set(ev.kind, w);
  }

  for (const [kind, w] of strongestWeightByKind.entries()) {
    switch (kind) {
      case 'casamento':
        longContractAdj += 0.015 * w;
        transferOutDelta -= 4 * w;
        abroadPenalty -= 3 * w;
        renewalWageTolDelta -= 0.01 * w;
        pushSignal('evento_casamento');
        break;
      case 'nascimento_filho':
        longContractAdj += 0.025 * w;
        wageDelta += 0.02 * w;
        transferOutDelta -= 6 * w;
        abroadPenalty -= 4 * w;
        renewalTrustDelta += 2 * w;
        pushSignal('evento_nascimento_filho');
        break;
      case 'compra_imovel':
        transferOutDelta -= 5 * w;
        abroadPenalty -= 4 * w;
        renewalWageTolDelta -= 0.015 * w;
        renewalTrustDelta += 2 * w;
        pushSignal('evento_compra_imovel');
        break;
      case 'separacao':
      case 'divorcio':
        wageDelta += 0.025 * w;
        transferOutDelta += 6 * w;
        renewalTrustDelta -= 3 * w;
        pushSignal('evento_separacao');
        break;
      case 'problema_familiar':
      case 'falecimento_familiar':
        longContractAdj += 0.01 * w;
        transferOutDelta -= 2 * w;
        pushSignal('evento_familiar_sensivel');
        break;
      case 'dificuldade_financeira':
        wageDelta += 0.04 * w;
        transferOutDelta += 4 * w;
        renewalWageTolDelta += 0.025 * w;
        pushSignal('evento_dificuldade_financeira');
        if (w >= 0.65 && notes.length < 2) {
          notes.push('busca maior segurança financeira no próximo vínculo');
        }
        break;
      case 'conquista_pessoal':
        renewalTrustDelta += 2 * w;
        renewalWageTolDelta -= 0.01 * w;
        pushSignal('evento_conquista_pessoal');
        break;
      case 'mudanca_residencia':
        transferOutDelta -= 2 * w;
        break;
      case 'troca_empresario':
        wageDelta += 0.02 * w;
        transferOutDelta += 3 * w;
        renewalWageTolDelta += 0.015 * w;
        pushSignal('evento_troca_empresario');
        break;
      default:
        break;
    }
  }

  // Confirmed legal stress moderates financial demands rather than inflating them
  if (life.activeLegalStatus === 'acusacao' || life.activeLegalStatus === 'condenacao') {
    wageDelta -= 0.02;
    longContractAdj += 0.01;
    pushSignal('situacao_juridica_ativa');
  }

  const clampedLongAdj = Number(clamp(longContractAdj, -0.04, 0.06).toFixed(4));
  const preferredYearsDelta =
    clampedLongAdj >= 0.025 && player.age <= 32
      ? 1
      : clampedLongAdj <= -0.025
        ? -1
        : 0;

  const hasPersonalLifeData = signals.length > 0;
  if (!hasPersonalLifeData) {
    return { ...NEUTRAL_PERSONAL_LIFE_MODIFIERS, signals: [] };
  }

  return {
    hasPersonalLifeData: true,
    wageExpectationMultiplier: Number(clamp(1 + wageDelta, 0.94, 1.08).toFixed(4)),
    preferredYearsDelta,
    longContractPreferenceAdj: clampedLongAdj,
    sportingInterestDelta: clamp(Math.round(sportingInterestDelta), -14, 14),
    transferOutWillingnessDelta: clamp(Math.round(transferOutDelta), -18, 18),
    abroadRelocationPenalty: clamp(Math.round(abroadPenalty), -12, 0),
    renewalTrustDelta: clamp(Math.round(renewalTrustDelta), -10, 10),
    renewalWageToleranceDelta: Number(clamp(renewalWageTolDelta, -0.06, 0.07).toFixed(4)),
    contextualNote: notes.length > 0 ? notes[0] : undefined,
    signals,
  };
}

/**
 * Behavioral modifiers for contract renewals & negotiation engine
 * (loyalty, trust, broken promises, and personal-life stability/adaptation).
 */
export function getBehavioralRenewalModifiers(
  state: GameState,
  playerId: string,
): {
  wageToleranceMultiplier: number; // < 1.0 means willing to accept lower raise/wage (loyal/rooted)
  refusingRenewal: boolean;
  refusalReason?: string;
  personalLife?: PersonalLifeContractModifiers;
} {
  const player = state.players[playerId];
  if (!player) return { wageToleranceMultiplier: 1.0, refusingRenewal: false };

  const traits = getPersonalityTraits(player);
  const beh = player.behavior;
  const personalLife = computePersonalLifeContractModifiers(state, player);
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

  // Fold bounded personal-life tolerance gently (0 if neutral/missing)
  mult += personalLife.renewalWageToleranceDelta;

  const brokenMemories = (beh?.memories || []).filter((m) => m.kind === 'promessa_quebrada').length;
  const brokenPromises = (beh?.activePromises || []).filter((pr) => pr.status === 'quebrada').length;

  if (
    beh &&
    (beh.coachRelation.status === 'rompido' || (brokenPromises > 0 && beh.coachRelation.trust < 40))
  ) {
    return {
      wageToleranceMultiplier: clamp(mult, 0.84, 1.25),
      refusingRenewal: true,
      refusalReason: `${player.name} não confia no projeto atual após promessas descumpridas e pediu para reavaliar sua permanência antes de discutir renovação.`,
      personalLife,
    };
  }

  // Strong city dissatisfaction paired with fragile trust may lead the player to pause renewal
  if (
    beh &&
    beh.personalLife.cityAdaptation < 35 &&
    beh.coachRelation.trust + personalLife.renewalTrustDelta < 45
  ) {
    return {
      wageToleranceMultiplier: clamp(mult, 0.84, 1.25),
      refusingRenewal: true,
      refusalReason: `${player.name} relatou dificuldade de adaptação à cidade e questões pessoais que o fazem hesitar antes de assumir um novo vínculo longo.`,
      personalLife,
    };
  }

  if (brokenMemories > 0) {
    mult += 0.05 * Math.min(2, brokenMemories);
  }

  return {
    wageToleranceMultiplier: clamp(mult, 0.84, 1.25),
    refusingRenewal: false,
    personalLife,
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
