import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  TOTAL_SEASON_ROUNDS,
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
} from '../seasonEngine';
import {
  advanceBehavioralRound,
  applyPersonalLifeEvent,
  isPlayerOnApprovedLeave,
} from '../playerBehaviorEngine';
import { isPlayerUnavailableDueToInjury } from '../injuryEngine';
import {
  isPlayerActive,
  isSeniorSquadPlayer,
  isYouthAcademyPlayer,
} from '../worldPopulationEngine';
import type {
  Fixture,
  GameState,
  LegalStatus,
  PersonalLeaveRequest,
  PersonalLifeEventKind,
  PersonalLifeEventRecord,
  Player,
} from '../../types/game';

/**
 * ETAPA 3.2 — Validador estatístico integrado do sistema de vida pessoal, disciplina,
 * infrações de trânsito, processos jurídicos, licenças pessoais e disponibilidade do elenco.
 *
 * REGRAS:
 * - Usa exclusivamente `TOTAL_SEASON_ROUNDS` (32 rodadas) e identificadores oficiais
 *   de `BRAZILIAN_CLUB_SEEDS` (`sao_paulo`, `atletico_mg`, etc.).
 * - Valida explicitamente que cada clube solicitado foi carregado sem fallback silencioso.
 * - Coorte A NÃO inventa placares nem relatórios individuais (`MatchReport`): métricas
 *   dependentes de participação em partidas ficam restritas à Coorte B.
 * - Separa elenco profissional (`isPlayerActive` + `isSeniorSquadPlayer`), categorias de
 *   base (`isPlayerActive` + `isYouthAcademyPlayer`) e exclui aposentados.
 * - Licenças vinculadas a eventos pessoais são contabilizadas como consequências
 *   operacionais, sem duplicar categorias nas estatísticas combinadas.
 * - Distingue decisão obrigatória do CEO (`requiresCEODecision`) de encaminhamento por
 *   preferência do jogador (`!requiresCEODecision && recipient === 'ceo'`).
 * - Separa claramente disciplina esportiva, infrações de trânsito (`infracao_transito`)
 *   e processos jurídicos (`ocorrencia_criminal`, `agressao_violencia`), com status jurídico.
 * - NÃO altera regras, probabilidades ou motores do jogo.
 */

export const COHORT_A_CAREERS_PER_CLUB = 100;
export const COHORT_A_SEASONS_PER_CAREER = 5; // 6 clubs * 100 * 5 = 3,000 club-seasons
export const COHORT_B_CLUBS = ['flamengo', 'palmeiras', 'sao_paulo'];
export const COHORT_B_SEASONS_PER_CLUB = 3; // 3 clubs * 3 consecutive seasons = 9 full-world seasons

export const CLUB_IDS = [
  'flamengo',
  'palmeiras',
  'corinthians',
  'sao_paulo',
  'atletico_mg',
  'gremio',
];

export const LEGAL_PROCEEDING_KINDS = new Set<string>([
  'ocorrencia_criminal',
  'agressao_violencia',
]);
export const TRAFFIC_INFRACTION_KINDS = new Set<string>(['infracao_transito']);
export const SPORTING_DISC_KINDS = new Set<string>([
  'flagra_festa',
  'problema_alcool_indisciplina',
  'conflito_publico',
]);

/** Maps each personal event kind to the leave reason it can spontaneously generate. */
export const EVENT_TO_LEAVE_REASON: Partial<Record<PersonalLifeEventKind, string>> = {
  casamento: 'casamento',
  nascimento_filho: 'nascimento_adocao',
  falecimento_familiar: 'falecimento_familiar',
  problema_familiar: 'saude_familiar',
  mudanca_residencia: 'mudanca_emergencia',
};

const EXCESSIVE_NON_MEDICAL_SIMULTANEOUS = 3;
const EXCESSIVE_TOTAL_SIMULTANEOUS = 5;

export type EventClassification =
  | 'common_personal'
  | 'sporting_disciplinary'
  | 'traffic_infraction'
  | 'legal_proceeding';

export function classifyPersonalLifeEvent(kind: string): EventClassification {
  if (LEGAL_PROCEEDING_KINDS.has(kind)) return 'legal_proceeding';
  if (TRAFFIC_INFRACTION_KINDS.has(kind)) return 'traffic_infraction';
  if (SPORTING_DISC_KINDS.has(kind)) return 'sporting_disciplinary';
  return 'common_personal';
}

export type LeaveRoutingBucket =
  | 'mandatory_ceo'
  | 'player_preference_ceo'
  | 'departmental';

export function classifyLeaveRouting(req: PersonalLeaveRequest): LeaveRoutingBucket {
  if (req.requiresCEODecision) return 'mandatory_ceo';
  if (req.recipient === 'ceo') return 'player_preference_ceo';
  return 'departmental';
}

export function isLeaveLinkedToPersonalEvent(
  req: PersonalLeaveRequest,
  eventsInCareer: Array<{ playerId: string; record: PersonalLifeEventRecord }>,
): boolean {
  return eventsInCareer.some(({ playerId, record }) => {
    if (playerId !== req.playerId) return false;
    if (record.season !== req.requestedSeason || record.round !== req.requestedRound) {
      return false;
    }
    const mappedReason = EVENT_TO_LEAVE_REASON[record.kind];
    if (!mappedReason) return false;
    return req.reason === mappedReason || req.reason === 'motivo_pessoal_sigiloso';
  });
}

export type SquadPool = 'professional' | 'youth' | 'retired';

export function classifyPlayerPool(player: Player): SquadPool {
  if (!isPlayerActive(player)) return 'retired';
  if (isSeniorSquadPlayer(player)) return 'professional';
  if (isYouthAcademyPlayer(player)) return 'youth';
  return 'retired';
}

export interface ClubBaseBundle {
  clubId: string;
  clubName: string;
  leagueId: string;
  professionalCount: number;
  youthCount: number;
  retiredCount: number;
  baseState: GameState;
  fixtureTemplate: Fixture[];
  scheduleSummary: {
    totalRounds: number;
    roundsWithZeroMatches: number;
    roundsWithOneMatch: number;
    roundsWithTwoPlusMatches: number;
    totalScheduledMatches: number;
  };
}

interface LeaveLifecycleTrack {
  requestId: string;
  playerId: string;
  pool: SquadPool;
  reason: string;
  startedSeason: number;
  startedRound: number;
  approvedMatches: number;
  initialTrainingDays: number;
  roundsElapsed: number;
  matchesMissedExclusive: number;
  matchesOverlappedInjury: number;
  completed: boolean;
}

interface PoolAvailabilityAcc {
  activeEffectPlayerRounds: {
    injury: number;
    personalLeave: number;
    disciplinaryOrLegal: number;
  };
  effectiveUnavailabilityPlayerRounds: number;
  totalUniquePlayerMatchesMissed: number;
  injuryPlayerMatchesMissed: number;
  suspensionPlayerMatchesMissed: number;
  leavePlayerMatchesMissedExclusive: number;
  disciplinaryOrLegalPlayerMatchesMissed: number;
  overlapLeaveInjuryPlayerMatches: number;
  overlapLeaveDisciplinaryPlayerMatches: number;
  overlapInjuryDisciplinaryPlayerMatches: number;
  maxSimultaneousUnavailable: number;
  maxSimultaneousNonMedical: number;
  seasonsWithExcessiveNonMedical: number;
  seasonsWithExcessiveTotal: number;
  roundsWithCrossCategoryOverlap: number;
  seasonsWithCrossCategoryOverlap: number;
}

function createEmptyPoolAcc(): PoolAvailabilityAcc {
  return {
    activeEffectPlayerRounds: {
      injury: 0,
      personalLeave: 0,
      disciplinaryOrLegal: 0,
    },
    effectiveUnavailabilityPlayerRounds: 0,
    totalUniquePlayerMatchesMissed: 0,
    injuryPlayerMatchesMissed: 0,
    suspensionPlayerMatchesMissed: 0,
    leavePlayerMatchesMissedExclusive: 0,
    disciplinaryOrLegalPlayerMatchesMissed: 0,
    overlapLeaveInjuryPlayerMatches: 0,
    overlapLeaveDisciplinaryPlayerMatches: 0,
    overlapInjuryDisciplinaryPlayerMatches: 0,
    maxSimultaneousUnavailable: 0,
    maxSimultaneousNonMedical: 0,
    seasonsWithExcessiveNonMedical: 0,
    seasonsWithExcessiveTotal: 0,
    roundsWithCrossCategoryOverlap: 0,
    seasonsWithCrossCategoryOverlap: 0,
  };
}

function finalizePoolAcc(poolAcc: PoolAvailabilityAcc, seasons: number) {
  const n = Math.max(1, seasons);
  return {
    activeEffectPlayerRounds: poolAcc.activeEffectPlayerRounds,
    effectiveUnavailabilityPlayerRounds: poolAcc.effectiveUnavailabilityPlayerRounds,
    avgUniquePlayerMatchesMissedPerSeason: Number(
      (poolAcc.totalUniquePlayerMatchesMissed / n).toFixed(2),
    ),
    totalUniquePlayerMatchesMissed: poolAcc.totalUniquePlayerMatchesMissed,
    byCausePlayerMatches: {
      injury: poolAcc.injuryPlayerMatchesMissed,
      suspension: poolAcc.suspensionPlayerMatchesMissed,
      personalLeaveExclusive: poolAcc.leavePlayerMatchesMissedExclusive,
      disciplinaryOrLegalNonSuspension: poolAcc.disciplinaryOrLegalPlayerMatchesMissed,
    },
    overlapsPlayerMatches: {
      leaveAndInjury: poolAcc.overlapLeaveInjuryPlayerMatches,
      leaveAndDisciplinary: poolAcc.overlapLeaveDisciplinaryPlayerMatches,
      injuryAndDisciplinary: poolAcc.overlapInjuryDisciplinaryPlayerMatches,
      suspensionNotImplemented: true,
    },
    maxSimultaneousUnavailableInMatchRound: poolAcc.maxSimultaneousUnavailable,
    maxSimultaneousNonMedicalInMatchRound: poolAcc.maxSimultaneousNonMedical,
    seasonsWithExcessiveNonMedical: {
      threshold: EXCESSIVE_NON_MEDICAL_SIMULTANEOUS,
      count: poolAcc.seasonsWithExcessiveNonMedical,
      pct: Number(((poolAcc.seasonsWithExcessiveNonMedical / n) * 100).toFixed(2)),
    },
    seasonsWithExcessiveTotal: {
      threshold: EXCESSIVE_TOTAL_SIMULTANEOUS,
      count: poolAcc.seasonsWithExcessiveTotal,
      pct: Number(((poolAcc.seasonsWithExcessiveTotal / n) * 100).toFixed(2)),
    },
    roundsWithCrossCategoryOverlap: poolAcc.roundsWithCrossCategoryOverlap,
    seasonsWithCrossCategoryOverlap: poolAcc.seasonsWithCrossCategoryOverlap,
  };
}

function createEmptyLegalStatusMap(): Record<string, number> {
  return {
    suspeita: 0,
    investigacao: 0,
    acusacao: 0,
    condenacao: 0,
    nenhum: 0,
  };
}

export function assertRequestedClubLoaded(state: GameState, requestedClubId: string): void {
  if (state.userClubId !== requestedClubId) {
    throw new Error(
      `[ETAPA 3.2] Clube divergente: solicitado '${requestedClubId}', carregado '${state.userClubId}'. Fallback silencioso bloqueado.`,
    );
  }
  const club = state.clubs[state.userClubId];
  if (!club) {
    throw new Error(`[ETAPA 3.2] Clube '${requestedClubId}' ausente em state.clubs.`);
  }
  if (club.id !== requestedClubId) {
    throw new Error(
      `[ETAPA 3.2] ID interno do clube divergente: esperado '${requestedClubId}', encontrado '${club.id}'.`,
    );
  }
  const squad = Object.values(state.players).filter((p) => p.clubId === requestedClubId);
  if (squad.length === 0) {
    throw new Error(`[ETAPA 3.2] Clube '${requestedClubId}' carregado sem atletas no elenco.`);
  }
}

export function buildClubBaseBundle(clubId: string): ClubBaseBundle {
  const full = createNewGameState(clubId);
  assertRequestedClubLoaded(full, clubId);

  const userClubId = full.userClubId;
  const userClub = full.clubs[userClubId];
  const oppClubId = Object.keys(full.clubs).find((id) => id !== userClubId)!;
  const userPlayers: GameState['players'] = {};
  let professionalCount = 0;
  let youthCount = 0;
  let retiredCount = 0;
  for (const [id, p] of Object.entries(full.players)) {
    if (p.clubId === userClubId) {
      userPlayers[id] = p;
      const pool = classifyPlayerPool(p);
      if (pool === 'professional') professionalCount++;
      else if (pool === 'youth') youthCount++;
      else retiredCount++;
    }
  }

  const realUserFixtures = full.fixtures.filter(
    (f) => f.homeClubId === userClubId || f.awayClubId === userClubId,
  );
  const oppIds = new Set(
    realUserFixtures.map((f) => (f.homeClubId === userClubId ? f.awayClubId : f.homeClubId)),
  );
  const keptClubs: GameState['clubs'] = {
    [userClubId]: userClub,
    [oppClubId]: full.clubs[oppClubId],
  };
  for (const oid of oppIds) {
    if (full.clubs[oid]) keptClubs[oid] = full.clubs[oid];
  }

  const countsByRound = new Map<number, number>();
  for (const fx of realUserFixtures) {
    countsByRound.set(fx.round, (countsByRound.get(fx.round) || 0) + 1);
  }
  let r0 = 0;
  let r1 = 0;
  let r2 = 0;
  for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
    const c = countsByRound.get(r) || 0;
    if (c === 0) r0++;
    else if (c === 1) r1++;
    else r2++;
  }

  const trimmed: GameState = {
    ...full,
    season: 1,
    currentRound: 1,
    totalRounds: TOTAL_SEASON_ROUNDS,
    clubs: keptClubs,
    players: userPlayers,
    fixtures: [],
    newsFeed: [],
  };
  assertRequestedClubLoaded(trimmed, clubId);

  return {
    clubId,
    clubName: userClub.name,
    leagueId: userClub.leagueId,
    professionalCount,
    youthCount,
    retiredCount,
    baseState: trimmed,
    fixtureTemplate: realUserFixtures,
    scheduleSummary: {
      totalRounds: TOTAL_SEASON_ROUNDS,
      roundsWithZeroMatches: r0,
      roundsWithOneMatch: r1,
      roundsWithTwoPlusMatches: r2,
      totalScheduledMatches: realUserFixtures.length,
    },
  };
}

function cloneSeasonFixtures(template: Fixture[], season: number): Fixture[] {
  return template.map((fx) => ({
    ...fx,
    id: `val_s${season}_${fx.id}`,
    played: false,
    homeGoals: null,
    awayGoals: null,
    homeXg: 0,
    awayXg: 0,
    events: [],
  }));
}

/**
 * Marks scheduled fixtures for `round` as played WITHOUT inventing scorelines or fake
 * individual `MatchReport`s. Cohort A explicitly excludes participation-dependent metrics.
 */
function markRoundFixturesElapsedNoReport(state: GameState, round: number): number {
  let playedCount = 0;
  const userClubId = state.userClubId;
  state.fixtures = state.fixtures.map((fx) => {
    if (fx.round !== round) return fx;
    if (fx.homeClubId !== userClubId && fx.awayClubId !== userClubId) return fx;
    playedCount++;
    return {
      ...fx,
      played: true,
      homeGoals: null,
      awayGoals: null,
      homeXg: 0,
      awayXg: 0,
      events: [],
    };
  });
  return playedCount;
}

function collectSeasonEvents(
  state: GameState,
  season: number,
): Array<{ playerId: string; pool: SquadPool; record: PersonalLifeEventRecord }> {
  const out: Array<{ playerId: string; pool: SquadPool; record: PersonalLifeEventRecord }> = [];
  for (const p of Object.values(state.players)) {
    if (p.clubId !== state.userClubId) continue;
    const pool = classifyPlayerPool(p);
    const hist = p.behavior?.personalLife.eventHistory || [];
    for (const rec of hist) {
      if (rec.season === season) {
        out.push({ playerId: p.id, pool, record: rec });
      }
    }
  }
  return out;
}

function collectAllEventsInState(
  state: GameState,
): Array<{ playerId: string; record: PersonalLifeEventRecord }> {
  const out: Array<{ playerId: string; record: PersonalLifeEventRecord }> = [];
  for (const p of Object.values(state.players)) {
    if (p.clubId !== state.userClubId) continue;
    const hist = p.behavior?.personalLife.eventHistory || [];
    for (const rec of hist) {
      out.push({ playerId: p.id, record: rec });
    }
  }
  return out;
}

function getAllLeaveRequests(state: GameState): PersonalLeaveRequest[] {
  return [
    ...(state.behaviorSystem?.leaveRequests || []),
    ...(state.behaviorSystem?.leaveHistory || []),
  ];
}

export function createEmptyAccumulator() {
  return {
    seasonsSimulated: 0,
    totalMatchesPlayedByClub: 0,
    retiredPlayersExcluded: 0,
    // Common personal events
    totalCommon: 0,
    seasonsZeroCommon: 0,
    commonDist: { '0': 0, '1': 0, '2': 0, '3': 0, '4+': 0 } as Record<string, number>,
    commonPlayerDistPro: { '0': 0, '1': 0, '2+': 0 } as Record<string, number>,
    maxCommonInSeason: 0,
    maxCommonPerPlayerInSeason: 0,
    commonByKind: {} as Record<string, number>,
    commonByPeriod: {
      '1-8': 0,
      '9-16': 0,
      '17-24': 0,
      '25-32': 0,
    } as Record<string, number>,
    // Sporting disciplinary (WITHOUT infracao_transito)
    totalSportingDisc: 0,
    seasonsWithSportingDisc: 0,
    sportingByKind: {} as Record<string, number>,
    sportingPlayerDistPro: { '0': 0, '1': 0, '2+': 0 } as Record<string, number>,
    // Traffic infractions (separated explicitly, with legalStatus!)
    totalTrafficInfractions: 0,
    seasonsWithTrafficInfraction: 0,
    trafficByStatus: createEmptyLegalStatusMap(),
    trafficPlayerDistPro: { '0': 0, '1': 0, '2+': 0 } as Record<string, number>,
    // Legal proceedings (ocorrencia_criminal, agressao_violencia)
    totalLegalProceedings: 0,
    seasonsWithLegalProceeding: 0,
    legalByKind: {} as Record<string, number>,
    legalByStatus: createEmptyLegalStatusMap(),
    legalPlayerDistPro: { '0': 0, '1': 0, '2+': 0 } as Record<string, number>,
    // Combined legal status (traffic infractions + legal proceedings, no double counting)
    allLegalByStatus: createEmptyLegalStatusMap(),
    // Leaves (operational consequences + explicit routing buckets)
    leavesSpontaneousGenerated: 0,
    leavesLinkedToPersonalEvent: 0,
    leavesUnlinkedToPersonalEvent: 0,
    leavesMandatoryCEO: 0,
    leavesPlayerPreferenceCEO: 0,
    leavesRoutedDepartmental: 0,
    leavesAutonomousDepartmentDecisions: 0,
    leavesPendingAtSeasonEnd: 0,
    leavesPendingMandatoryCEOAtSeasonEnd: 0,
    leavesPendingPlayerPreferenceCEOAtSeasonEnd: 0,
    leavesPendingDepartmentalAtSeasonEnd: 0,
    leavesApproved: 0,
    leavesNegotiated: 0,
    leavesRejected: 0,
    leavesStarted: 0,
    leavesCompleted: 0,
    leavesByReason: {} as Record<string, number>,
    leaveAffectedPlayersSet: new Set<string>(),
    leaveTotalDurationRounds: 0,
    leaveMaxDurationRounds: 0,
    leaveTotalTrainingDays: 0,
    leaveMaxTrainingDays: 0,
    leaveTotalApprovedMatches: 0,
    leaveMaxApprovedMatches: 0,
    // Combined season-level statistics (event categories; linked leaves are NOT counted as a 2nd category!)
    seasonsNoOccurrences: 0,
    seasonsOnlyPersonal: 0,
    seasonsOnlyDisciplinary: 0,
    seasonsOnlyTrafficInfraction: 0,
    seasonsOnlyLegalProceeding: 0,
    seasonsOnlyUnlinkedLeave: 0,
    seasonsTwoOrMoreCategories: 0,
    totalEventOccurrencesDist: { '0': 0, '1': 0, '2': 0, '3': 0, '4': 0, '5+': 0 } as Record<string, number>,
    playerSeasonsMultipleCategoriesPro: 0,
    // Separated squad availability pools
    professionalAvailability: createEmptyPoolAcc(),
    youthAvailability: createEmptyPoolAcc(),
  };
}

export type Accumulator = ReturnType<typeof createEmptyAccumulator>;

export function finalizeAccumulator(acc: Accumulator) {
  const n = Math.max(1, acc.seasonsSimulated);
  const autoCount = acc.leavesAutonomousDepartmentDecisions;
  const startedCount = Math.max(1, acc.leavesStarted);

  return {
    seasonsSimulated: acc.seasonsSimulated,
    avgMatchesPlayedPerSeason: Number((acc.totalMatchesPlayedByClub / n).toFixed(2)),
    commonPersonalEvents: {
      total: acc.totalCommon,
      avgPerClubSeason: Number((acc.totalCommon / n).toFixed(4)),
      pctZeroSeasons: Number(((acc.seasonsZeroCommon / n) * 100).toFixed(2)),
      distributionCounts: acc.commonDist,
      distributionPct: Object.fromEntries(
        Object.entries(acc.commonDist).map(([k, v]) => [k, Number(((v / n) * 100).toFixed(2))]),
      ),
      professionalPlayerSeasonDistribution: acc.commonPlayerDistPro,
      maxInSingleSeason: acc.maxCommonInSeason,
      maxPerSinglePlayerInSeason: acc.maxCommonPerPlayerInSeason,
      byPeriod: acc.commonByPeriod,
      byKind: acc.commonByKind,
    },
    sportingDisciplinaryEvents: {
      note: 'Exclui infracao_transito (contabilizada em trafficInfractions) e processos jurídicos (contabilizados em legalProceedings).',
      total: acc.totalSportingDisc,
      avgPerClubSeason: Number((acc.totalSportingDisc / n).toFixed(4)),
      seasonsWithAtLeastOne: acc.seasonsWithSportingDisc,
      pctSeasonsWithAtLeastOne: Number(((acc.seasonsWithSportingDisc / n) * 100).toFixed(2)),
      professionalPlayerSeasonDistribution: acc.sportingPlayerDistPro,
      byKind: acc.sportingByKind,
    },
    trafficInfractions: {
      total: acc.totalTrafficInfractions,
      avgPerClubSeason: Number((acc.totalTrafficInfractions / n).toFixed(4)),
      seasonsWithAtLeastOne: acc.seasonsWithTrafficInfraction,
      pctSeasonsWithAtLeastOne: Number(((acc.seasonsWithTrafficInfraction / n) * 100).toFixed(2)),
      professionalPlayerSeasonDistribution: acc.trafficPlayerDistPro,
      byStatus: acc.trafficByStatus,
    },
    legalProceedings: {
      total: acc.totalLegalProceedings,
      avgPerClubSeason: Number((acc.totalLegalProceedings / n).toFixed(6)),
      seasonsWithAtLeastOne: acc.seasonsWithLegalProceeding,
      pctSeasonsWithAtLeastOne: Number(((acc.seasonsWithLegalProceeding / n) * 100).toFixed(4)),
      professionalPlayerSeasonDistribution: acc.legalPlayerDistPro,
      byKind: acc.legalByKind,
      byStatus: acc.legalByStatus,
    },
    allLegalAndTrafficByStatus: acc.allLegalByStatus,
    personalLeaves: {
      spontaneousGenerated: acc.leavesSpontaneousGenerated,
      avgSpontaneousPerSeason: Number((acc.leavesSpontaneousGenerated / n).toFixed(4)),
      linkageToPersonalEvents: {
        linkedOperationalConsequences: acc.leavesLinkedToPersonalEvent,
        unlinkedStandaloneRequests: acc.leavesUnlinkedToPersonalEvent,
      },
      routing: {
        mandatoryCEODecision: acc.leavesMandatoryCEO,
        routedToCEOByPlayerPreference: acc.leavesPlayerPreferenceCEO,
        routedToDepartment: acc.leavesRoutedDepartmental,
        autonomousDepartmentDecisions: autoCount,
      },
      pendingAtSeasonEnd: {
        total: acc.leavesPendingAtSeasonEnd,
        mandatoryCEO: acc.leavesPendingMandatoryCEOAtSeasonEnd,
        playerPreferenceCEO: acc.leavesPendingPlayerPreferenceCEOAtSeasonEnd,
        departmental: acc.leavesPendingDepartmentalAtSeasonEnd,
      },
      decisionsBySystem: {
        approved: acc.leavesApproved,
        negotiated: acc.leavesNegotiated,
        rejected: acc.leavesRejected,
      },
      ratesPctOverAutonomousDecisions:
        autoCount > 0
          ? {
              approved: Number(((acc.leavesApproved / autoCount) * 100).toFixed(2)),
              negotiated: Number(((acc.leavesNegotiated / autoCount) * 100).toFixed(2)),
              rejected: Number(((acc.leavesRejected / autoCount) * 100).toFixed(2)),
            }
          : null,
      ceoDecisionNote:
        'O jogo não possui motor autônomo de decisão do CEO. Pedidos obrigatórios do CEO e pedidos encaminhados ao CEO por preferência do jogador permanecem legitimamente pendentes.',
      started: acc.leavesStarted,
      completed: acc.leavesCompleted,
      avgDurationRounds: acc.leavesStarted > 0 ? Number((acc.leaveTotalDurationRounds / startedCount).toFixed(2)) : 0,
      maxDurationRounds: acc.leaveMaxDurationRounds,
      avgTrainingDays: acc.leavesStarted > 0 ? Number((acc.leaveTotalTrainingDays / startedCount).toFixed(2)) : 0,
      maxTrainingDays: acc.leaveMaxTrainingDays,
      avgApprovedMatches: acc.leavesStarted > 0 ? Number((acc.leaveTotalApprovedMatches / startedCount).toFixed(2)) : 0,
      maxApprovedMatches: acc.leaveMaxApprovedMatches,
      uniqueAffectedPlayers: acc.leaveAffectedPlayersSet.size,
      matchesLostExclusiveProfessional: acc.professionalAvailability.leavePlayerMatchesMissedExclusive,
      matchesLostExclusiveYouth: acc.youthAvailability.leavePlayerMatchesMissedExclusive,
      overlapWithInjuryMatchesProfessional: acc.professionalAvailability.overlapLeaveInjuryPlayerMatches,
      overlapWithSuspensionMatches: 0,
      byReason: acc.leavesByReason,
    },
    combinedSeasonStatistics: {
      note: 'Licenças vinculadas a um evento pessoal são consequências operacionais e NÃO contam como segunda categoria independente.',
      seasonsWithNoOccurrences: acc.seasonsNoOccurrences,
      seasonsOnlyPersonal: acc.seasonsOnlyPersonal,
      seasonsOnlyDisciplinary: acc.seasonsOnlyDisciplinary,
      seasonsOnlyTrafficInfraction: acc.seasonsOnlyTrafficInfraction,
      seasonsOnlyLegalProceeding: acc.seasonsOnlyLegalProceeding,
      seasonsOnlyUnlinkedLeave: acc.seasonsOnlyUnlinkedLeave,
      seasonsWithTwoOrMoreCategories: acc.seasonsTwoOrMoreCategories,
      pctTwoOrMoreCategories: Number(((acc.seasonsTwoOrMoreCategories / n) * 100).toFixed(2)),
      totalEventOccurrencesPerSeasonDistribution: acc.totalEventOccurrencesDist,
      professionalPlayerSeasonsAffectedByMultipleCategories: acc.playerSeasonsMultipleCategoriesPro,
    },
    squadAvailability: {
      retiredPlayersExcludedCount: acc.retiredPlayersExcluded,
      professional: {
        distinction: {
          occurrencesRecorded: {
            common: acc.totalCommon,
            sportingDisciplinary: acc.totalSportingDisc,
            trafficInfractions: acc.totalTrafficInfractions,
            legalProceedings: acc.totalLegalProceedings,
            linkedLeaveConsequences: acc.leavesLinkedToPersonalEvent,
            unlinkedLeaveRequests: acc.leavesUnlinkedToPersonalEvent,
          },
          activeEffectPlayerRounds: acc.professionalAvailability.activeEffectPlayerRounds,
          effectiveUnavailabilityPlayerRounds:
            acc.professionalAvailability.effectiveUnavailabilityPlayerRounds,
          matchesActuallyMissedPlayerMatches:
            acc.professionalAvailability.totalUniquePlayerMatchesMissed,
        },
        ...finalizePoolAcc(acc.professionalAvailability, acc.seasonsSimulated),
      },
      youth: finalizePoolAcc(acc.youthAvailability, acc.seasonsSimulated),
    },
  };
}

export function trackLeaveTransitions(
  state: GameState,
  acc: Accumulator,
  seenReqIds: Set<string>,
  seenResolvedIds: Set<string>,
  unlinkedReqIds: Set<string>,
) {
  const allEvents = collectAllEventsInState(state);
  for (const req of getAllLeaveRequests(state)) {
    if (!seenReqIds.has(req.id)) {
      seenReqIds.add(req.id);
      acc.leavesSpontaneousGenerated++;
      if (isLeaveLinkedToPersonalEvent(req, allEvents)) {
        acc.leavesLinkedToPersonalEvent++;
      } else {
        acc.leavesUnlinkedToPersonalEvent++;
        unlinkedReqIds.add(req.id);
      }

      const routing = classifyLeaveRouting(req);
      if (routing === 'mandatory_ceo') acc.leavesMandatoryCEO++;
      else if (routing === 'player_preference_ceo') acc.leavesPlayerPreferenceCEO++;
      else acc.leavesRoutedDepartmental++;

      acc.leavesByReason[req.reason] = (acc.leavesByReason[req.reason] || 0) + 1;
      acc.leaveAffectedPlayersSet.add(req.playerId);
    }
    if (req.status !== 'pendente' && !seenResolvedIds.has(req.id)) {
      seenResolvedIds.add(req.id);
      if (req.resolvedBy && req.resolvedBy !== 'ceo') {
        acc.leavesAutonomousDepartmentDecisions++;
      }
      if (req.status === 'aprovada' || req.status === 'concluida') {
        if (
          req.approvedMatches !== undefined &&
          req.approvedMatches < req.requestedMatches
        ) {
          acc.leavesNegotiated++;
        } else {
          acc.leavesApproved++;
        }
      } else if (req.status === 'negociada') {
        acc.leavesNegotiated++;
      } else if (req.status === 'recusada') {
        acc.leavesRejected++;
      }
    }
  }
}

function recordSeasonEventsAndLeaves(
  state: GameState,
  season: number,
  acc: Accumulator,
  seenRequestIds: Set<string>,
  seenResolvedIds: Set<string>,
  unlinkedReqIds: Set<string>,
) {
  acc.seasonsSimulated++;
  const userClubId = state.userClubId;
  const proPlayerIds: string[] = [];
  for (const p of Object.values(state.players)) {
    if (p.clubId !== userClubId) continue;
    const pool = classifyPlayerPool(p);
    if (pool === 'professional') proPlayerIds.push(p.id);
    else if (pool === 'retired') acc.retiredPlayersExcluded++;
  }

  const events = collectSeasonEvents(state, season);
  let seasonCommon = 0;
  let seasonDisc = 0;
  let seasonTraffic = 0;
  let seasonLegal = 0;
  const playerCommonCount = new Map<string, number>();
  const playerDiscCount = new Map<string, number>();
  const playerTrafficCount = new Map<string, number>();
  const playerLegalCount = new Map<string, number>();
  const playerUnlinkedLeaveCount = new Map<string, number>();

  for (const { playerId, pool, record } of events) {
    const cls = classifyPersonalLifeEvent(record.kind);
    const st: LegalStatus | 'nenhum' = record.legalStatus || 'nenhum';
    if (cls === 'legal_proceeding') {
      seasonLegal++;
      acc.legalByKind[record.kind] = (acc.legalByKind[record.kind] || 0) + 1;
      acc.legalByStatus[st] = (acc.legalByStatus[st] || 0) + 1;
      acc.allLegalByStatus[st] = (acc.allLegalByStatus[st] || 0) + 1;
      if (pool === 'professional') {
        playerLegalCount.set(playerId, (playerLegalCount.get(playerId) || 0) + 1);
      }
    } else if (cls === 'traffic_infraction') {
      seasonTraffic++;
      acc.trafficByStatus[st] = (acc.trafficByStatus[st] || 0) + 1;
      acc.allLegalByStatus[st] = (acc.allLegalByStatus[st] || 0) + 1;
      if (pool === 'professional') {
        playerTrafficCount.set(playerId, (playerTrafficCount.get(playerId) || 0) + 1);
      }
    } else if (cls === 'sporting_disciplinary') {
      seasonDisc++;
      acc.sportingByKind[record.kind] = (acc.sportingByKind[record.kind] || 0) + 1;
      if (pool === 'professional') {
        playerDiscCount.set(playerId, (playerDiscCount.get(playerId) || 0) + 1);
      }
    } else {
      seasonCommon++;
      acc.commonByKind[record.kind] = (acc.commonByKind[record.kind] || 0) + 1;
      if (pool === 'professional') {
        const nextCnt = (playerCommonCount.get(playerId) || 0) + 1;
        playerCommonCount.set(playerId, nextCnt);
        if (nextCnt > acc.maxCommonPerPlayerInSeason) {
          acc.maxCommonPerPlayerInSeason = nextCnt;
        }
      }
      if (record.round <= 8) acc.commonByPeriod['1-8']++;
      else if (record.round <= 16) acc.commonByPeriod['9-16']++;
      else if (record.round <= 24) acc.commonByPeriod['17-24']++;
      else acc.commonByPeriod['25-32']++;
    }
  }

  trackLeaveTransitions(state, acc, seenRequestIds, seenResolvedIds, unlinkedReqIds);

  let seasonUnlinkedLeaves = 0;
  for (const req of getAllLeaveRequests(state)) {
    if (req.requestedSeason === season && unlinkedReqIds.has(req.id)) {
      seasonUnlinkedLeaves++;
      playerUnlinkedLeaveCount.set(
        req.playerId,
        (playerUnlinkedLeaveCount.get(req.playerId) || 0) + 1,
      );
    }
    if (req.status === 'pendente' && req.requestedSeason === season) {
      acc.leavesPendingAtSeasonEnd++;
      const routing = classifyLeaveRouting(req);
      if (routing === 'mandatory_ceo') acc.leavesPendingMandatoryCEOAtSeasonEnd++;
      else if (routing === 'player_preference_ceo') {
        acc.leavesPendingPlayerPreferenceCEOAtSeasonEnd++;
      } else acc.leavesPendingDepartmentalAtSeasonEnd++;
    }
  }

  for (const pid of proPlayerIds) {
    const c = playerCommonCount.get(pid) || 0;
    acc.commonPlayerDistPro[c === 0 ? '0' : c === 1 ? '1' : '2+']++;
    const d = playerDiscCount.get(pid) || 0;
    acc.sportingPlayerDistPro[d === 0 ? '0' : d === 1 ? '1' : '2+']++;
    const t = playerTrafficCount.get(pid) || 0;
    acc.trafficPlayerDistPro[t === 0 ? '0' : t === 1 ? '1' : '2+']++;
    const l = playerLegalCount.get(pid) || 0;
    acc.legalPlayerDistPro[l === 0 ? '0' : l === 1 ? '1' : '2+']++;
    const ul = playerUnlinkedLeaveCount.get(pid) || 0;
    const catCount =
      (c > 0 ? 1 : 0) +
      (d > 0 ? 1 : 0) +
      (t > 0 ? 1 : 0) +
      (l > 0 ? 1 : 0) +
      (ul > 0 ? 1 : 0);
    if (catCount >= 2) acc.playerSeasonsMultipleCategoriesPro++;
  }

  acc.totalCommon += seasonCommon;
  acc.totalSportingDisc += seasonDisc;
  acc.totalTrafficInfractions += seasonTraffic;
  acc.totalLegalProceedings += seasonLegal;

  if (seasonCommon === 0) {
    acc.seasonsZeroCommon++;
    acc.commonDist['0']++;
  } else if (seasonCommon === 1) acc.commonDist['1']++;
  else if (seasonCommon === 2) acc.commonDist['2']++;
  else if (seasonCommon === 3) acc.commonDist['3']++;
  else acc.commonDist['4+']++;

  if (seasonCommon > acc.maxCommonInSeason) acc.maxCommonInSeason = seasonCommon;
  if (seasonDisc > 0) acc.seasonsWithSportingDisc++;
  if (seasonTraffic > 0) acc.seasonsWithTrafficInfraction++;
  if (seasonLegal > 0) acc.seasonsWithLegalProceeding++;

  const activeCats =
    (seasonCommon > 0 ? 1 : 0) +
    (seasonDisc > 0 ? 1 : 0) +
    (seasonTraffic > 0 ? 1 : 0) +
    (seasonLegal > 0 ? 1 : 0) +
    (seasonUnlinkedLeaves > 0 ? 1 : 0);
  if (activeCats === 0) acc.seasonsNoOccurrences++;
  else if (activeCats >= 2) acc.seasonsTwoOrMoreCategories++;
  else if (seasonCommon > 0) acc.seasonsOnlyPersonal++;
  else if (seasonDisc > 0) acc.seasonsOnlyDisciplinary++;
  else if (seasonTraffic > 0) acc.seasonsOnlyTrafficInfraction++;
  else if (seasonLegal > 0) acc.seasonsOnlyLegalProceeding++;
  else if (seasonUnlinkedLeaves > 0) acc.seasonsOnlyUnlinkedLeave++;

  const totalOcc = seasonCommon + seasonDisc + seasonTraffic + seasonLegal + seasonUnlinkedLeaves;
  acc.totalEventOccurrencesDist[totalOcc >= 5 ? '5+' : String(totalOcc)]++;
}

export function measureRoundBeforeAdvance(
  s: GameState,
  round: number,
  matchesPlayed: number,
  acc: Accumulator,
  activeTracks: Map<string, LeaveLifecycleTrack>,
) {
  const proFlags = {
    unavailTotal: 0,
    unavailNonMed: 0,
    hasInjury: false,
    hasLeave: false,
    hasDisc: false,
  };
  const youthFlags = {
    unavailTotal: 0,
    unavailNonMed: 0,
    hasInjury: false,
    hasLeave: false,
    hasDisc: false,
  };
  const activeLeaveIdsBefore = new Set<string>();

  for (const p of Object.values(s.players)) {
    if (p.clubId !== s.userClubId) continue;
    const pool = classifyPlayerPool(p);
    if (pool === 'retired') continue;

    const poolAcc = pool === 'professional' ? acc.professionalAvailability : acc.youthAvailability;
    const flags = pool === 'professional' ? proFlags : youthFlags;

    const onInjury = isPlayerUnavailableDueToInjury(p);
    const leave = p.behavior?.personalLife.activeLeave;
    const onLeave = Boolean(
      leave && leave.matchesRemaining > 0 && isPlayerOnApprovedLeave(p, round, s.season),
    );
    const onDisc = (p.behavior?.personalLife.activeEffect?.unavailableRoundsRemaining ?? 0) > 0;

    if (onInjury) {
      flags.hasInjury = true;
      poolAcc.activeEffectPlayerRounds.injury++;
    }
    if (onLeave) {
      flags.hasLeave = true;
      poolAcc.activeEffectPlayerRounds.personalLeave++;
    }
    if (onDisc) {
      flags.hasDisc = true;
      poolAcc.activeEffectPlayerRounds.disciplinaryOrLegal++;
    }

    if (leave && isPlayerOnApprovedLeave(p, round, s.season)) {
      activeLeaveIdsBefore.add(leave.requestId);
      let track = activeTracks.get(leave.requestId);
      if (!track) {
        track = {
          requestId: leave.requestId,
          playerId: p.id,
          pool,
          reason: leave.reason,
          startedSeason: leave.startedSeason,
          startedRound: leave.startedRound,
          approvedMatches: leave.totalMatchesApproved,
          initialTrainingDays: leave.trainingDaysRemaining,
          roundsElapsed: 0,
          matchesMissedExclusive: 0,
          matchesOverlappedInjury: 0,
          completed: false,
        };
        activeTracks.set(leave.requestId, track);
        acc.leavesStarted++;
        acc.leaveTotalTrainingDays += leave.trainingDaysRemaining;
        acc.leaveMaxTrainingDays = Math.max(acc.leaveMaxTrainingDays, leave.trainingDaysRemaining);
        acc.leaveTotalApprovedMatches += leave.totalMatchesApproved;
        acc.leaveMaxApprovedMatches = Math.max(
          acc.leaveMaxApprovedMatches,
          leave.totalMatchesApproved,
        );
      }
      track.roundsElapsed++;
    }

    if (onLeave && matchesPlayed > 0) {
      if (onInjury) {
        poolAcc.overlapLeaveInjuryPlayerMatches += matchesPlayed;
        const t = activeTracks.get(leave!.requestId);
        if (t) t.matchesOverlappedInjury += matchesPlayed;
      } else {
        poolAcc.leavePlayerMatchesMissedExclusive += matchesPlayed;
        const t = activeTracks.get(leave!.requestId);
        if (t) t.matchesMissedExclusive += matchesPlayed;
      }
    }
    if (onLeave && onDisc && matchesPlayed > 0) {
      poolAcc.overlapLeaveDisciplinaryPlayerMatches += matchesPlayed;
    }
    if (onInjury && onDisc && matchesPlayed > 0) {
      poolAcc.overlapInjuryDisciplinaryPlayerMatches += matchesPlayed;
    }
    if (onInjury && matchesPlayed > 0) poolAcc.injuryPlayerMatchesMissed += matchesPlayed;
    if (onDisc && matchesPlayed > 0) poolAcc.disciplinaryOrLegalPlayerMatchesMissed += matchesPlayed;

    if (onInjury || onLeave || onDisc) {
      flags.unavailTotal++;
      poolAcc.effectiveUnavailabilityPlayerRounds++;
      if (matchesPlayed > 0) poolAcc.totalUniquePlayerMatchesMissed += matchesPlayed;
    }
    if (onLeave || onDisc) flags.unavailNonMed++;
  }

  const updatePoolRoundFlags = (
    poolAcc: PoolAvailabilityAcc,
    flags: typeof proFlags,
  ) => {
    let excessNonMed = false;
    let excessTotal = false;
    if (matchesPlayed > 0) {
      poolAcc.maxSimultaneousUnavailable = Math.max(
        poolAcc.maxSimultaneousUnavailable,
        flags.unavailTotal,
      );
      poolAcc.maxSimultaneousNonMedical = Math.max(
        poolAcc.maxSimultaneousNonMedical,
        flags.unavailNonMed,
      );
      if (flags.unavailNonMed >= EXCESSIVE_NON_MEDICAL_SIMULTANEOUS) excessNonMed = true;
      if (flags.unavailTotal >= EXCESSIVE_TOTAL_SIMULTANEOUS) excessTotal = true;
    }
    const cats = (flags.hasInjury ? 1 : 0) + (flags.hasLeave ? 1 : 0) + (flags.hasDisc ? 1 : 0);
    const crossOverlap = cats >= 2;
    if (crossOverlap) poolAcc.roundsWithCrossCategoryOverlap++;
    return { excessNonMed, excessTotal, crossOverlap };
  };

  return {
    activeLeaveIdsBefore,
    pro: updatePoolRoundFlags(acc.professionalAvailability, proFlags),
    youth: updatePoolRoundFlags(acc.youthAvailability, youthFlags),
  };
}

function finalizeCompletedLeavesAfterRound(
  s: GameState,
  activeLeaveIdsBefore: Set<string>,
  activeTracks: Map<string, LeaveLifecycleTrack>,
  acc: Accumulator,
) {
  const activeLeaveIdsAfter = new Set<string>();
  for (const p of Object.values(s.players)) {
    if (p.clubId !== s.userClubId) continue;
    const lv = p.behavior?.personalLife.activeLeave;
    if (lv) activeLeaveIdsAfter.add(lv.requestId);
  }
  for (const id of activeLeaveIdsBefore) {
    if (!activeLeaveIdsAfter.has(id)) {
      const track = activeTracks.get(id);
      if (track && !track.completed) {
        track.completed = true;
        acc.leavesCompleted++;
        acc.leaveTotalDurationRounds += track.roundsElapsed;
        acc.leaveMaxDurationRounds = Math.max(acc.leaveMaxDurationRounds, track.roundsElapsed);
      }
    }
  }
}

export function runCohortACareer(
  bundle: ClubBaseBundle,
  worldSeed: number,
  seasonsCount: number,
  acc: Accumulator,
): GameState {
  let s: GameState = structuredClone(bundle.baseState);
  s.worldSeed = worldSeed;

  const activeTracks = new Map<string, LeaveLifecycleTrack>();
  const seenReqIds = new Set<string>();
  const seenResolvedIds = new Set<string>();
  const unlinkedReqIds = new Set<string>();

  for (let season = 1; season <= seasonsCount; season++) {
    s.season = season;
    s.totalRounds = TOTAL_SEASON_ROUNDS;
    s.currentRound = 1;
    s.fixtures = cloneSeasonFixtures(bundle.fixtureTemplate, season);

    let proExcessNonMed = false;
    let proExcessTotal = false;
    let proCrossOverlap = false;
    let youthExcessNonMed = false;
    let youthExcessTotal = false;
    let youthCrossOverlap = false;

    for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
      // Matches seasonEngine.advanceRoundAndSimulateOthers(): currentRound === r during advanceBehavioralRound
      s.currentRound = r;
      const matchesPlayed = markRoundFixturesElapsedNoReport(s, r);
      acc.totalMatchesPlayedByClub += matchesPlayed;

      const roundStats = measureRoundBeforeAdvance(s, r, matchesPlayed, acc, activeTracks);
      if (roundStats.pro.excessNonMed) proExcessNonMed = true;
      if (roundStats.pro.excessTotal) proExcessTotal = true;
      if (roundStats.pro.crossOverlap) proCrossOverlap = true;
      if (roundStats.youth.excessNonMed) youthExcessNonMed = true;
      if (roundStats.youth.excessTotal) youthExcessTotal = true;
      if (roundStats.youth.crossOverlap) youthCrossOverlap = true;

      s = advanceBehavioralRound(s, r);
      trackLeaveTransitions(s, acc, seenReqIds, seenResolvedIds, unlinkedReqIds);
      finalizeCompletedLeavesAfterRound(s, roundStats.activeLeaveIdsBefore, activeTracks, acc);
      // Mirror seasonEngine.advanceRoundAndSimulateOthers(): increment currentRound after completing round r
      s.currentRound = r + 1;
    }

    if (proExcessNonMed) acc.professionalAvailability.seasonsWithExcessiveNonMedical++;
    if (proExcessTotal) acc.professionalAvailability.seasonsWithExcessiveTotal++;
    if (proCrossOverlap) acc.professionalAvailability.seasonsWithCrossCategoryOverlap++;
    if (youthExcessNonMed) acc.youthAvailability.seasonsWithExcessiveNonMedical++;
    if (youthExcessTotal) acc.youthAvailability.seasonsWithExcessiveTotal++;
    if (youthCrossOverlap) acc.youthAvailability.seasonsWithCrossCategoryOverlap++;

    recordSeasonEventsAndLeaves(s, season, acc, seenReqIds, seenResolvedIds, unlinkedReqIds);
  }

  return s;
}

function runCohortBIntegrated(): {
  clubs: string[];
  seasonsPerClub: number;
  totalClubSeasons: number;
  summary: ReturnType<typeof finalizeAccumulator>;
} {
  const acc = createEmptyAccumulator();
  for (let ci = 0; ci < COHORT_B_CLUBS.length; ci++) {
    const clubId = COHORT_B_CLUBS[ci];
    let s = createNewGameState(clubId);
    assertRequestedClubLoaded(s, clubId);
    s.worldSeed = 777_000 + ci * 1009;

    const seenReqIds = new Set<string>();
    const seenResolvedIds = new Set<string>();
    const unlinkedReqIds = new Set<string>();
    const activeTracks = new Map<string, LeaveLifecycleTrack>();

    for (let season = 1; season <= COHORT_B_SEASONS_PER_CLUB; season++) {
      let proExcessNonMed = false;
      let proExcessTotal = false;
      let proCrossOverlap = false;
      let youthExcessNonMed = false;
      let youthExcessTotal = false;
      let youthCrossOverlap = false;

      for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
        const scheduledMatches = s.fixtures.filter(
          (f) =>
            !f.played &&
            f.round === r &&
            (f.homeClubId === s.userClubId || f.awayClubId === s.userClubId),
        ).length;
        acc.totalMatchesPlayedByClub += scheduledMatches;

        const roundStats = measureRoundBeforeAdvance(s, r, scheduledMatches, acc, activeTracks);
        if (roundStats.pro.excessNonMed) proExcessNonMed = true;
        if (roundStats.pro.excessTotal) proExcessTotal = true;
        if (roundStats.pro.crossOverlap) proCrossOverlap = true;
        if (roundStats.youth.excessNonMed) youthExcessNonMed = true;
        if (roundStats.youth.excessTotal) youthExcessTotal = true;
        if (roundStats.youth.crossOverlap) youthCrossOverlap = true;

        s = advanceRoundAndSimulateOthers(s);
        trackLeaveTransitions(s, acc, seenReqIds, seenResolvedIds, unlinkedReqIds);
        finalizeCompletedLeavesAfterRound(s, roundStats.activeLeaveIdsBefore, activeTracks, acc);
      }

      if (proExcessNonMed) acc.professionalAvailability.seasonsWithExcessiveNonMedical++;
      if (proExcessTotal) acc.professionalAvailability.seasonsWithExcessiveTotal++;
      if (proCrossOverlap) acc.professionalAvailability.seasonsWithCrossCategoryOverlap++;
      if (youthExcessNonMed) acc.youthAvailability.seasonsWithExcessiveNonMedical++;
      if (youthExcessTotal) acc.youthAvailability.seasonsWithExcessiveTotal++;
      if (youthCrossOverlap) acc.youthAvailability.seasonsWithCrossCategoryOverlap++;

      recordSeasonEventsAndLeaves(s, s.season, acc, seenReqIds, seenResolvedIds, unlinkedReqIds);

      if (season < COHORT_B_SEASONS_PER_CLUB) {
        s = startNextSeason(s);
        assertRequestedClubLoaded(s, clubId);
      }
    }
  }

  return {
    clubs: COHORT_B_CLUBS,
    seasonsPerClub: COHORT_B_SEASONS_PER_CLUB,
    totalClubSeasons: COHORT_B_CLUBS.length * COHORT_B_SEASONS_PER_CLUB,
    summary: finalizeAccumulator(acc),
  };
}

export function main() {
  const t0 = Date.now();
  const totalCohortASeasons = CLUB_IDS.length * COHORT_A_CAREERS_PER_CLUB * COHORT_A_SEASONS_PER_CAREER;
  console.log(
    `[ETAPA 3.2] Validating all ${CLUB_IDS.length} official club IDs and building ${TOTAL_SEASON_ROUNDS}-round schedules...`,
  );
  const bundles = CLUB_IDS.map((cid) => buildClubBaseBundle(cid));

  console.log(
    `[ETAPA 3.2] Cohort A: ${CLUB_IDS.length * COHORT_A_CAREERS_PER_CLUB} careers x ${COHORT_A_SEASONS_PER_CAREER} seasons = ${totalCohortASeasons} club-seasons (no fake scorelines/MatchReports, no artificial CEO approvals)...`,
  );
  const cohortAAcc = createEmptyAccumulator();
  for (let ci = 0; ci < bundles.length; ci++) {
    const bundle = bundles[ci];
    for (let k = 0; k < COHORT_A_CAREERS_PER_CLUB; k++) {
      const seed = 10_000 + (ci * COHORT_A_CAREERS_PER_CLUB + k) * 7919;
      runCohortACareer(bundle, seed, COHORT_A_SEASONS_PER_CAREER, cohortAAcc);
    }
  }

  // Consecutive-season legal cooldown verification (200 trials with real 32-round schedule)
  let cooldownViolations = 0;
  const cooldownTrials = 200;
  for (let i = 0; i < cooldownTrials; i++) {
    const bundle = bundles[i % bundles.length];
    const base = structuredClone(bundle.baseState);
    base.worldSeed = 900_000 + i * 101;
    base.season = 1;
    base.totalRounds = TOTAL_SEASON_ROUNDS;
    const pId = Object.keys(base.players).find(
      (id) => base.players[id].clubId === base.userClubId && isSeniorSquadPlayer(base.players[id]),
    )!;
    const injected = applyPersonalLifeEvent(base, pId, 'ocorrencia_criminal', {
      round: 10,
      legalStatus: 'investigacao',
      privacy: 'publico',
    });
    let s2 = injected.state;
    s2.season = 2;
    s2.totalRounds = TOTAL_SEASON_ROUNDS;
    s2.fixtures = cloneSeasonFixtures(bundle.fixtureTemplate, 2);
    for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
      s2.currentRound = r;
      markRoundFixturesElapsedNoReport(s2, r);
      s2 = advanceBehavioralRound(s2, r);
      s2.currentRound = r + 1;
    }
    const s2Legal = collectSeasonEvents(s2, 2).filter((e) =>
      LEGAL_PROCEEDING_KINDS.has(e.record.kind),
    );
    if (s2Legal.length > 0) cooldownViolations++;
  }

  // Exact seed determinism check across 3 consecutive seasons
  const detAccA = createEmptyAccumulator();
  const detAccB = createEmptyAccumulator();
  const detA = runCohortACareer(bundles[0], 424242, 3, detAccA);
  const detB = runCohortACareer(bundles[0], 424242, 3, detAccB);
  const detEventsA = JSON.stringify([
    collectSeasonEvents(detA, 1),
    collectSeasonEvents(detA, 2),
    collectSeasonEvents(detA, 3),
  ]);
  const detEventsB = JSON.stringify([
    collectSeasonEvents(detB, 1),
    collectSeasonEvents(detB, 2),
    collectSeasonEvents(detB, 3),
  ]);
  const detLeavesA = JSON.stringify(getAllLeaveRequests(detA));
  const detLeavesB = JSON.stringify(getAllLeaveRequests(detB));
  const reproducible = detEventsA === detEventsB && detLeavesA === detLeavesB;

  console.log(
    `[ETAPA 3.2] Cohort B: ${COHORT_B_CLUBS.length} clubs x ${COHORT_B_SEASONS_PER_CLUB} consecutive seasons = ${COHORT_B_CLUBS.length * COHORT_B_SEASONS_PER_CLUB} full-world seasons (advanceRoundAndSimulateOthers + startNextSeason)...`,
  );
  const cohortB = runCohortBIntegrated();

  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
  console.log('\n=== RESULTADO DA VALIDACAO ESTATISTICA INTEGRADA (ETAPA 3.2) ===');
  console.log(
    JSON.stringify(
      {
        officialCalendarConstant: {
          TOTAL_SEASON_ROUNDS,
          verifiedClubs: bundles.map((b) => ({
            clubId: b.clubId,
            clubName: b.clubName,
            leagueId: b.leagueId,
            professionalCount: b.professionalCount,
            youthCount: b.youthCount,
            retiredCount: b.retiredCount,
            ...b.scheduleSummary,
          })),
        },
        elapsedSeconds: Number(elapsedSec),
        cohortA_LargeScaleBehavioral: {
          description:
            'Coorte em larga escala focada em frequência comportamental, disciplina, infrações, processos jurídicos e licenças. NÃO equivalente à Coorte B.',
          matchParticipationSimulated: false,
          excludedParticipationMetrics: [
            'opportunitySatisfaction',
            'consecutiveBenchRounds',
            'matchRating / MVP',
            'reações a vitória/derrota dependentes de placar real',
          ],
          omittedSystems: [
            'Simulação real de partidas (`simulateMatch` / `MatchReport`) — placares NÃO são inventados',
            'Transição anual `startNextSeason()` (envelhecimento, base, aposentadorias, reposição populacional)',
            'Lesões médicas reais e progressão dinâmica de mata-mata',
            'Decisões manuais do CEO',
          ],
          clubs: CLUB_IDS,
          careersPerClub: COHORT_A_CAREERS_PER_CLUB,
          seasonsPerCareer: COHORT_A_SEASONS_PER_CAREER,
          totalClubSeasons: totalCohortASeasons,
          metrics: finalizeAccumulator(cohortAAcc),
        },
        cohortB_FullEngineIntegrated: {
          description:
            'Coorte integrada executando advanceRoundAndSimulateOthers() e startNextSeason() completos com MatchReports reais, lesões reais, mata-mata, base, envelhecimento e aposentadorias. NÃO equivalente em escala à Coorte A.',
          matchParticipationSimulated: true,
          ...cohortB,
        },
        consecutiveSeasonLegalCooldown: {
          trials: cooldownTrials,
          violationsInSeason2: cooldownViolations,
          confirmed: cooldownViolations === 0,
        },
        seedReproducibility: {
          seed: 424242,
          seasonsChecked: 3,
          identicalEventHistory: detEventsA === detEventsB,
          identicalLeaveHistory: detLeavesA === detLeavesB,
          confirmed: reproducible,
        },
        engineLimitationsDocumented: [
          'Suspensões automáticas por cartões amarelos/vermelhos não existem como estado persistido no motor atual (suspensionMatchesMissed = 0).',
          'Não existe motor autônomo de decisão do CEO para licenças encaminhadas ao CEO (obrigatórias ou por preferência do jogador).',
        ],
      },
      null,
      2,
    ),
  );
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main();
}
