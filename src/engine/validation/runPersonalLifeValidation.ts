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
  GameState,
  LegalStatus,
  PersonalLeaveRequest,
  PersonalLifeEventKind,
  PersonalLifeEventRecord,
  Player,
} from '../../types/game';

/**
 * ETAPA 3.3 — Validador estatístico integrado do sistema de vida pessoal, disciplina,
 * infrações de trânsito, processos jurídicos, licenças pessoais e disponibilidade do elenco.
 *
 * REGRAS:
 * - Usa exclusivamente `TOTAL_SEASON_ROUNDS` (32 rodadas) e identificadores oficiais
 *   de `BRAZILIAN_CLUB_SEEDS` (`sao_paulo`, `atletico_mg`, etc.).
 * - Valida explicitamente que cada clube solicitado foi carregado sem fallback silencioso.
 * - Coorte A executa exclusivamente `advanceBehavioralRound()` SEM partidas concluídas
 *   (`fixtures: []`), medindo geração de eventos pessoais, indisciplina, ocorrências jurídicas
 *   e solicitações de licença sem fabricar placares, relatórios, minutos ou efeitos de participação.
 * - Coorte B executa `advanceRoundAndSimulateOthers()` e `startNextSeason()` completos como
 *   verificação de integração real (lesões, MatchReports, base, envelhecimento, aposentadorias).
 * - Sincronização temporal fiel ao motor real: `currentRound = completedRound + 1`
 *   durante `advanceBehavioralRound(state, completedRound)`.
 * - Separa rigorosamente elenco profissional (`isPlayerActive && isSeniorSquadPlayer`),
 *   categorias de base (`isPlayerActive && isYouthAcademyPlayer`) e exclui aposentados.
 * - Diferencia explicitamente frequência em temporada única (S1, sem cooldown anual prévio)
 *   de frequência ao longo de temporadas consecutivas com cooldown (S2+).
 * - NÃO altera regras, probabilidades ou motores do jogo.
 */

export const COHORT_A_CAREERS_PER_CLUB = 400;
export const COHORT_A_SEASONS_PER_CAREER = 5; // 6 clubs * 400 * 5 = 12,000 isolated event-only club-seasons
export const MIN_INFORMATIVE_LEGAL_EVENTS = 50;
export const COHORT_B_CLUBS = ['flamengo', 'palmeiras', 'sao_paulo'];
export const COHORT_B_SEASONS_PER_CLUB = 3; // 3 clubs * 3 consecutive seasons = 9 full-world seasons

export interface WilsonConfidenceInterval {
  observed: number;
  trials: number;
  ratePct: number;
  lower95Pct: number;
  upper95Pct: number;
}

/**
 * Wilson score 95% confidence interval for binomial proportions (reliable for rare events).
 */
export function computeWilsonCI95(observed: number, trials: number): WilsonConfidenceInterval {
  if (trials <= 0) {
    return { observed, trials, ratePct: 0, lower95Pct: 0, upper95Pct: 0 };
  }
  const z = 1.959963984540054;
  const p = observed / trials;
  const z2 = z * z;
  const denom = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denom;
  const margin = (z / denom) * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials));
  return {
    observed,
    trials,
    ratePct: Number((p * 100).toFixed(4)),
    lower95Pct: Number((Math.max(0, center - margin) * 100).toFixed(4)),
    upper95Pct: Number((Math.min(1, center + margin) * 100).toFixed(4)),
  };
}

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
  scheduleSummary: {
    totalRounds: number;
    simulatedMatchesInCohortA: number;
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
  exposureExclusive: number;
  exposureOverlappedInjury: number;
  completed: boolean;
}

interface PoolAvailabilityAcc {
  activeEffectPlayerRounds: {
    injury: number;
    personalLeave: number;
    disciplinaryOrLegal: number;
  };
  effectiveUnavailabilityPlayerRounds: number;
  totalUniqueUnavailablePlayerMatchExposure: number;
  injuryPlayerMatchExposure: number;
  suspensionPlayerMatchExposure: number;
  leavePlayerMatchExposureExclusive: number;
  disciplinaryOrLegalPlayerMatchExposure: number;
  overlapLeaveInjuryPlayerMatchExposure: number;
  overlapLeaveDisciplinaryPlayerMatchExposure: number;
  overlapInjuryDisciplinaryPlayerMatchExposure: number;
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
    totalUniqueUnavailablePlayerMatchExposure: 0,
    injuryPlayerMatchExposure: 0,
    suspensionPlayerMatchExposure: 0,
    leavePlayerMatchExposureExclusive: 0,
    disciplinaryOrLegalPlayerMatchExposure: 0,
    overlapLeaveInjuryPlayerMatchExposure: 0,
    overlapLeaveDisciplinaryPlayerMatchExposure: 0,
    overlapInjuryDisciplinaryPlayerMatchExposure: 0,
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
    avgUniqueUnavailablePlayerMatchExposurePerSeason: Number(
      (poolAcc.totalUniqueUnavailablePlayerMatchExposure / n).toFixed(2),
    ),
    unavailablePlayerMatchExposure: poolAcc.totalUniqueUnavailablePlayerMatchExposure,
    byCausePlayerMatchExposure: {
      injury: poolAcc.injuryPlayerMatchExposure,
      suspension: poolAcc.suspensionPlayerMatchExposure,
      personalLeaveExclusive: poolAcc.leavePlayerMatchExposureExclusive,
      disciplinaryOrLegalNonSuspension: poolAcc.disciplinaryOrLegalPlayerMatchExposure,
    },
    overlapsPlayerMatchExposure: {
      leaveAndInjury: poolAcc.overlapLeaveInjuryPlayerMatchExposure,
      leaveAndDisciplinary: poolAcc.overlapLeaveDisciplinaryPlayerMatchExposure,
      injuryAndDisciplinary: poolAcc.overlapInjuryDisciplinaryPlayerMatchExposure,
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
      `[ETAPA 3.3] Clube divergente: solicitado '${requestedClubId}', carregado '${state.userClubId}'. Fallback silencioso bloqueado.`,
    );
  }
  const club = state.clubs[state.userClubId];
  if (!club) {
    throw new Error(`[ETAPA 3.3] Clube '${requestedClubId}' ausente em state.clubs.`);
  }
  if (club.id !== requestedClubId) {
    throw new Error(
      `[ETAPA 3.3] ID interno do clube divergente: esperado '${requestedClubId}', encontrado '${club.id}'.`,
    );
  }
  const squad = Object.values(state.players).filter((p) => p.clubId === requestedClubId);
  if (squad.length === 0) {
    throw new Error(`[ETAPA 3.3] Clube '${requestedClubId}' carregado sem atletas no elenco.`);
  }
}

/**
 * Builds the starting bundle for Cohort A (pure isolated event-frequency run).
 * Keeps strictly the user club and its players; NO opponent squads and NO fixtures
 * are attached so `advanceBehavioralRound()` never executes match-dependent behavior.
 */
export function buildClubBaseBundle(clubId: string): ClubBaseBundle {
  const full = createNewGameState(clubId);
  assertRequestedClubLoaded(full, clubId);

  const userClubId = full.userClubId;
  const userClub = full.clubs[userClubId];

  const keptPlayers: GameState['players'] = {};
  let professionalCount = 0;
  let youthCount = 0;
  let retiredCount = 0;
  for (const [id, p] of Object.entries(full.players)) {
    if (p.clubId === userClubId) {
      keptPlayers[id] = p;
      const pool = classifyPlayerPool(p);
      if (pool === 'professional') professionalCount++;
      else if (pool === 'youth') youthCount++;
      else retiredCount++;
    }
  }

  const trimmed: GameState = {
    ...full,
    season: 1,
    currentRound: 1,
    totalRounds: TOTAL_SEASON_ROUNDS,
    clubs: { [userClubId]: userClub },
    players: keptPlayers,
    fixtures: [],
    lastMatchResult: null,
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
    scheduleSummary: {
      totalRounds: TOTAL_SEASON_ROUNDS,
      simulatedMatchesInCohortA: 0,
    },
  };
}

function collectSeasonEvents(
  state: GameState,
  season: number,
): Array<{ playerId: string; pool: SquadPool; record: PersonalLifeEventRecord }> {
  const out: Array<{ playerId: string; pool: SquadPool; record: PersonalLifeEventRecord }> = [];
  for (const p of Object.values(state.players)) {
    if (p.clubId !== state.userClubId) continue;
    const pool = classifyPlayerPool(p);
    if (pool === 'retired') continue;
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
    // Common personal events (explicitly separated: professional vs youth vs club total)
    totalCommonPro: 0,
    totalCommonYouth: 0,
    seasonsZeroCommonPro: 0,
    seasonsZeroCommonClub: 0,
    commonDistPro: { '0': 0, '1': 0, '2': 0, '3': 0, '4+': 0 } as Record<string, number>,
    commonDistClub: { '0': 0, '1': 0, '2': 0, '3': 0, '4+': 0 } as Record<string, number>,
    commonPlayerDistPro: { '0': 0, '1': 0, '2+': 0 } as Record<string, number>,
    maxCommonInSeasonPro: 0,
    maxCommonInSeasonClub: 0,
    maxCommonPerPlayerInSeasonPro: 0,
    commonByKindPro: {} as Record<string, number>,
    commonByKindYouth: {} as Record<string, number>,
    commonByPeriodPro: {
      '1-8': 0,
      '9-16': 0,
      '17-24': 0,
      '25-32': 0,
    } as Record<string, number>,
    // Sporting disciplinary (WITHOUT infracao_transito; pro only)
    totalSportingDiscPro: 0,
    totalSportingDiscYouth: 0,
    seasonsWithSportingDiscPro: 0,
    sportingByKindPro: {} as Record<string, number>,
    sportingPlayerDistPro: { '0': 0, '1': 0, '2+': 0 } as Record<string, number>,
    // Traffic infractions (separated explicitly, with legalStatus)
    totalTrafficInfractionsPro: 0,
    totalTrafficInfractionsYouth: 0,
    seasonsWithTrafficInfractionPro: 0,
    trafficByStatusPro: createEmptyLegalStatusMap(),
    trafficPlayerDistPro: { '0': 0, '1': 0, '2+': 0 } as Record<string, number>,
    // Legal proceedings (ocorrencia_criminal, agressao_violencia)
    totalLegalProceedingsPro: 0,
    totalLegalProceedingsYouth: 0,
    seasonsWithLegalProceedingPro: 0,
    legalByKindPro: {} as Record<string, number>,
    legalByStatusPro: createEmptyLegalStatusMap(),
    legalPlayerDistPro: { '0': 0, '1': 0, '2+': 0 } as Record<string, number>,
    // Combined legal status (traffic infractions + legal proceedings, no double counting)
    allLegalByStatusPro: createEmptyLegalStatusMap(),
    // Leaves (operational consequences + explicit routing buckets + pro/youth split)
    leavesSpontaneousGenerated: 0,
    leavesGeneratedPro: 0,
    leavesGeneratedYouth: 0,
    leavesLinkedToPersonalEvent: 0,
    leavesUnlinkedToPersonalEvent: 0,
    leavesLinkedPro: 0,
    leavesUnlinkedPro: 0,
    leavesLinkedYouth: 0,
    leavesUnlinkedYouth: 0,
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
    // Combined season-level statistics for PROFESSIONAL squad (no youth mixed in!)
    seasonsNoOccurrencesPro: 0,
    seasonsOnlyPersonalPro: 0,
    seasonsOnlyDisciplinaryPro: 0,
    seasonsOnlyTrafficInfractionPro: 0,
    seasonsOnlyLegalProceedingPro: 0,
    seasonsOnlyUnlinkedLeavePro: 0,
    seasonsTwoOrMoreCategoriesPro: 0,
    totalEventOccurrencesDistPro: { '0': 0, '1': 0, '2': 0, '3': 0, '4': 0, '5+': 0 } as Record<string, number>,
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
  const totalCommonClub = acc.totalCommonPro + acc.totalCommonYouth;

  return {
    seasonsSimulated: acc.seasonsSimulated,
    avgMatchesPlayedPerSeason: Number((acc.totalMatchesPlayedByClub / n).toFixed(2)),
    commonPersonalEvents: {
      professional: {
        total: acc.totalCommonPro,
        avgPerClubSeason: Number((acc.totalCommonPro / n).toFixed(4)),
        pctZeroSeasons: Number(((acc.seasonsZeroCommonPro / n) * 100).toFixed(2)),
        distributionCounts: acc.commonDistPro,
        distributionPct: Object.fromEntries(
          Object.entries(acc.commonDistPro).map(([k, v]) => [k, Number(((v / n) * 100).toFixed(2))]),
        ),
        playerSeasonDistribution: acc.commonPlayerDistPro,
        maxInSingleSeason: acc.maxCommonInSeasonPro,
        maxPerSinglePlayerInSeason: acc.maxCommonPerPlayerInSeasonPro,
        byPeriod: acc.commonByPeriodPro,
        byKind: acc.commonByKindPro,
      },
      youth: {
        total: acc.totalCommonYouth,
        avgPerClubSeason: Number((acc.totalCommonYouth / n).toFixed(4)),
        byKind: acc.commonByKindYouth,
      },
      clubAllActive: {
        total: totalCommonClub,
        avgPerClubSeason: Number((totalCommonClub / n).toFixed(4)),
        pctZeroSeasons: Number(((acc.seasonsZeroCommonClub / n) * 100).toFixed(2)),
        distributionCounts: acc.commonDistClub,
        maxInSingleSeason: acc.maxCommonInSeasonClub,
      },
    },
    sportingDisciplinaryEvents: {
      note: 'Elenco profissional ativo; exclui infracao_transito (trafficInfractions) e processos jurídicos (legalProceedings).',
      professionalTotal: acc.totalSportingDiscPro,
      youthTotal: acc.totalSportingDiscYouth,
      avgPerClubSeasonPro: Number((acc.totalSportingDiscPro / n).toFixed(4)),
      seasonsWithAtLeastOnePro: acc.seasonsWithSportingDiscPro,
      pctSeasonsWithAtLeastOnePro: Number(((acc.seasonsWithSportingDiscPro / n) * 100).toFixed(2)),
      seasonRateCI95: computeWilsonCI95(acc.seasonsWithSportingDiscPro, acc.seasonsSimulated),
      professionalPlayerSeasonDistribution: acc.sportingPlayerDistPro,
      byKindPro: acc.sportingByKindPro,
    },
    trafficInfractions: {
      professionalTotal: acc.totalTrafficInfractionsPro,
      youthTotal: acc.totalTrafficInfractionsYouth,
      avgPerClubSeasonPro: Number((acc.totalTrafficInfractionsPro / n).toFixed(4)),
      seasonsWithAtLeastOnePro: acc.seasonsWithTrafficInfractionPro,
      pctSeasonsWithAtLeastOnePro: Number(((acc.seasonsWithTrafficInfractionPro / n) * 100).toFixed(2)),
      seasonRateCI95: computeWilsonCI95(acc.seasonsWithTrafficInfractionPro, acc.seasonsSimulated),
      professionalPlayerSeasonDistribution: acc.trafficPlayerDistPro,
      byStatusPro: acc.trafficByStatusPro,
    },
    legalProceedings: {
      professionalTotal: acc.totalLegalProceedingsPro,
      youthTotal: acc.totalLegalProceedingsYouth,
      avgPerClubSeasonPro: Number((acc.totalLegalProceedingsPro / n).toFixed(6)),
      seasonsWithAtLeastOnePro: acc.seasonsWithLegalProceedingPro,
      pctSeasonsWithAtLeastOnePro: Number(((acc.seasonsWithLegalProceedingPro / n) * 100).toFixed(4)),
      seasonRateCI95: computeWilsonCI95(acc.seasonsWithLegalProceedingPro, acc.seasonsSimulated),
      minInformativeTargetMet: acc.totalLegalProceedingsPro >= MIN_INFORMATIVE_LEGAL_EVENTS,
      professionalPlayerSeasonDistribution: acc.legalPlayerDistPro,
      byKindPro: acc.legalByKindPro,
      byStatusPro: acc.legalByStatusPro,
    },
    allLegalAndTrafficByStatusPro: acc.allLegalByStatusPro,
    personalLeaves: {
      spontaneousGenerated: acc.leavesSpontaneousGenerated,
      byPool: {
        professional: acc.leavesGeneratedPro,
        youth: acc.leavesGeneratedYouth,
      },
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
      unavailableMatchExposureExclusiveProfessional:
        acc.professionalAvailability.leavePlayerMatchExposureExclusive,
      unavailableMatchExposureExclusiveYouth:
        acc.youthAvailability.leavePlayerMatchExposureExclusive,
      overlapWithInjuryMatchExposureProfessional:
        acc.professionalAvailability.overlapLeaveInjuryPlayerMatchExposure,
      overlapWithSuspensionMatchExposure: 0,
      byReason: acc.leavesByReason,
    },
    combinedSeasonStatisticsProfessional: {
      note: 'Restrito ao elenco profissional ativo (isPlayerActive && isSeniorSquadPlayer). Licenças vinculadas a um evento pessoal são consequências operacionais e NÃO contam como segunda categoria independente.',
      seasonsWithNoOccurrences: acc.seasonsNoOccurrencesPro,
      seasonsOnlyPersonal: acc.seasonsOnlyPersonalPro,
      seasonsOnlyDisciplinary: acc.seasonsOnlyDisciplinaryPro,
      seasonsOnlyTrafficInfraction: acc.seasonsOnlyTrafficInfractionPro,
      seasonsOnlyLegalProceeding: acc.seasonsOnlyLegalProceedingPro,
      seasonsOnlyUnlinkedLeave: acc.seasonsOnlyUnlinkedLeavePro,
      seasonsWithTwoOrMoreCategories: acc.seasonsTwoOrMoreCategoriesPro,
      pctTwoOrMoreCategories: Number(((acc.seasonsTwoOrMoreCategoriesPro / n) * 100).toFixed(2)),
      totalEventOccurrencesPerSeasonDistribution: acc.totalEventOccurrencesDistPro,
      professionalPlayerSeasonsAffectedByMultipleCategories: acc.playerSeasonsMultipleCategoriesPro,
    },
    squadAvailability: {
      metricDefinitionNote:
        'unavailablePlayerMatchExposure mede exposição de atletas indisponíveis em rodadas com partida do clube, sem afirmar que o atleta teria sido relacionado ou entrado em campo.',
      retiredPlayersExcludedCount: acc.retiredPlayersExcluded,
      professional: {
        distinction: {
          occurrencesRecordedProfessional: {
            common: acc.totalCommonPro,
            sportingDisciplinary: acc.totalSportingDiscPro,
            trafficInfractions: acc.totalTrafficInfractionsPro,
            legalProceedings: acc.totalLegalProceedingsPro,
            linkedLeaveConsequences: acc.leavesLinkedPro,
            unlinkedLeaveRequests: acc.leavesUnlinkedPro,
          },
          activeEffectPlayerRounds: acc.professionalAvailability.activeEffectPlayerRounds,
          effectiveUnavailabilityPlayerRounds:
            acc.professionalAvailability.effectiveUnavailabilityPlayerRounds,
          unavailablePlayerMatchExposure:
            acc.professionalAvailability.totalUniqueUnavailablePlayerMatchExposure,
        },
        ...finalizePoolAcc(acc.professionalAvailability, acc.seasonsSimulated),
      },
      youth: {
        occurrencesRecordedYouth: {
          common: acc.totalCommonYouth,
          sportingDisciplinary: acc.totalSportingDiscYouth,
          trafficInfractions: acc.totalTrafficInfractionsYouth,
          legalProceedings: acc.totalLegalProceedingsYouth,
          linkedLeaveConsequences: acc.leavesLinkedYouth,
          unlinkedLeaveRequests: acc.leavesUnlinkedYouth,
        },
        ...finalizePoolAcc(acc.youthAvailability, acc.seasonsSimulated),
      },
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
  const allReqs = getAllLeaveRequests(state);
  if (allReqs.length === 0) return;
  let allEvents: Array<{ playerId: string; record: PersonalLifeEventRecord }> | null = null;
  for (const req of allReqs) {
    if (!seenReqIds.has(req.id)) {
      seenReqIds.add(req.id);
      acc.leavesSpontaneousGenerated++;
      const player = state.players[req.playerId];
      const pool = player ? classifyPlayerPool(player) : 'retired';
      if (pool === 'professional') acc.leavesGeneratedPro++;
      else if (pool === 'youth') acc.leavesGeneratedYouth++;

      if (allEvents === null) {
        allEvents = collectAllEventsInState(state);
      }
      const linked = isLeaveLinkedToPersonalEvent(req, allEvents);
      if (linked) {
        acc.leavesLinkedToPersonalEvent++;
        if (pool === 'professional') acc.leavesLinkedPro++;
        else if (pool === 'youth') acc.leavesLinkedYouth++;
      } else {
        acc.leavesUnlinkedToPersonalEvent++;
        if (pool === 'professional') acc.leavesUnlinkedPro++;
        else if (pool === 'youth') acc.leavesUnlinkedYouth++;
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
  const proSet = new Set<string>();
  for (const p of Object.values(state.players)) {
    if (p.clubId !== userClubId) continue;
    const pool = classifyPlayerPool(p);
    if (pool === 'professional') {
      proPlayerIds.push(p.id);
      proSet.add(p.id);
    } else if (pool === 'retired') {
      acc.retiredPlayersExcluded++;
    }
  }

  const events = collectSeasonEvents(state, season);
  let seasonCommonPro = 0;
  let seasonCommonYouth = 0;
  let seasonDiscPro = 0;
  let seasonTrafficPro = 0;
  let seasonLegalPro = 0;

  const playerCommonCountPro = new Map<string, number>();
  const playerDiscCountPro = new Map<string, number>();
  const playerTrafficCountPro = new Map<string, number>();
  const playerLegalCountPro = new Map<string, number>();
  const playerUnlinkedLeaveCountPro = new Map<string, number>();

  for (const { playerId, pool, record } of events) {
    const cls = classifyPersonalLifeEvent(record.kind);
    const st: LegalStatus | 'nenhum' = record.legalStatus || 'nenhum';
    if (pool === 'professional') {
      if (cls === 'legal_proceeding') {
        seasonLegalPro++;
        acc.legalByKindPro[record.kind] = (acc.legalByKindPro[record.kind] || 0) + 1;
        acc.legalByStatusPro[st] = (acc.legalByStatusPro[st] || 0) + 1;
        acc.allLegalByStatusPro[st] = (acc.allLegalByStatusPro[st] || 0) + 1;
        playerLegalCountPro.set(playerId, (playerLegalCountPro.get(playerId) || 0) + 1);
      } else if (cls === 'traffic_infraction') {
        seasonTrafficPro++;
        acc.trafficByStatusPro[st] = (acc.trafficByStatusPro[st] || 0) + 1;
        acc.allLegalByStatusPro[st] = (acc.allLegalByStatusPro[st] || 0) + 1;
        playerTrafficCountPro.set(playerId, (playerTrafficCountPro.get(playerId) || 0) + 1);
      } else if (cls === 'sporting_disciplinary') {
        seasonDiscPro++;
        acc.sportingByKindPro[record.kind] = (acc.sportingByKindPro[record.kind] || 0) + 1;
        playerDiscCountPro.set(playerId, (playerDiscCountPro.get(playerId) || 0) + 1);
      } else {
        seasonCommonPro++;
        acc.commonByKindPro[record.kind] = (acc.commonByKindPro[record.kind] || 0) + 1;
        const nextCnt = (playerCommonCountPro.get(playerId) || 0) + 1;
        playerCommonCountPro.set(playerId, nextCnt);
        if (nextCnt > acc.maxCommonPerPlayerInSeasonPro) {
          acc.maxCommonPerPlayerInSeasonPro = nextCnt;
        }
        if (record.round <= 8) acc.commonByPeriodPro['1-8']++;
        else if (record.round <= 16) acc.commonByPeriodPro['9-16']++;
        else if (record.round <= 24) acc.commonByPeriodPro['17-24']++;
        else acc.commonByPeriodPro['25-32']++;
      }
    } else if (pool === 'youth') {
      if (cls === 'legal_proceeding') acc.totalLegalProceedingsYouth++;
      else if (cls === 'traffic_infraction') acc.totalTrafficInfractionsYouth++;
      else if (cls === 'sporting_disciplinary') acc.totalSportingDiscYouth++;
      else {
        seasonCommonYouth++;
        acc.commonByKindYouth[record.kind] = (acc.commonByKindYouth[record.kind] || 0) + 1;
      }
    }
  }

  trackLeaveTransitions(state, acc, seenRequestIds, seenResolvedIds, unlinkedReqIds);

  let seasonUnlinkedLeavesPro = 0;
  for (const req of getAllLeaveRequests(state)) {
    if (req.requestedSeason === season && unlinkedReqIds.has(req.id) && proSet.has(req.playerId)) {
      seasonUnlinkedLeavesPro++;
      playerUnlinkedLeaveCountPro.set(
        req.playerId,
        (playerUnlinkedLeaveCountPro.get(req.playerId) || 0) + 1,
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
    const c = playerCommonCountPro.get(pid) || 0;
    acc.commonPlayerDistPro[c === 0 ? '0' : c === 1 ? '1' : '2+']++;
    const d = playerDiscCountPro.get(pid) || 0;
    acc.sportingPlayerDistPro[d === 0 ? '0' : d === 1 ? '1' : '2+']++;
    const t = playerTrafficCountPro.get(pid) || 0;
    acc.trafficPlayerDistPro[t === 0 ? '0' : t === 1 ? '1' : '2+']++;
    const l = playerLegalCountPro.get(pid) || 0;
    acc.legalPlayerDistPro[l === 0 ? '0' : l === 1 ? '1' : '2+']++;
    const ul = playerUnlinkedLeaveCountPro.get(pid) || 0;
    const catCount =
      (c > 0 ? 1 : 0) +
      (d > 0 ? 1 : 0) +
      (t > 0 ? 1 : 0) +
      (l > 0 ? 1 : 0) +
      (ul > 0 ? 1 : 0);
    if (catCount >= 2) acc.playerSeasonsMultipleCategoriesPro++;
  }

  acc.totalCommonPro += seasonCommonPro;
  acc.totalCommonYouth += seasonCommonYouth;
  acc.totalSportingDiscPro += seasonDiscPro;
  acc.totalTrafficInfractionsPro += seasonTrafficPro;
  acc.totalLegalProceedingsPro += seasonLegalPro;

  const bucket = (val: number) => (val >= 4 ? '4+' : String(val));
  acc.commonDistPro[bucket(seasonCommonPro)]++;
  if (seasonCommonPro === 0) acc.seasonsZeroCommonPro++;
  if (seasonCommonPro > acc.maxCommonInSeasonPro) acc.maxCommonInSeasonPro = seasonCommonPro;

  const seasonCommonClub = seasonCommonPro + seasonCommonYouth;
  acc.commonDistClub[bucket(seasonCommonClub)]++;
  if (seasonCommonClub === 0) acc.seasonsZeroCommonClub++;
  if (seasonCommonClub > acc.maxCommonInSeasonClub) acc.maxCommonInSeasonClub = seasonCommonClub;

  if (seasonDiscPro > 0) acc.seasonsWithSportingDiscPro++;
  if (seasonTrafficPro > 0) acc.seasonsWithTrafficInfractionPro++;
  if (seasonLegalPro > 0) acc.seasonsWithLegalProceedingPro++;

  const activeCatsPro =
    (seasonCommonPro > 0 ? 1 : 0) +
    (seasonDiscPro > 0 ? 1 : 0) +
    (seasonTrafficPro > 0 ? 1 : 0) +
    (seasonLegalPro > 0 ? 1 : 0) +
    (seasonUnlinkedLeavesPro > 0 ? 1 : 0);
  if (activeCatsPro === 0) acc.seasonsNoOccurrencesPro++;
  else if (activeCatsPro >= 2) acc.seasonsTwoOrMoreCategoriesPro++;
  else if (seasonCommonPro > 0) acc.seasonsOnlyPersonalPro++;
  else if (seasonDiscPro > 0) acc.seasonsOnlyDisciplinaryPro++;
  else if (seasonTrafficPro > 0) acc.seasonsOnlyTrafficInfractionPro++;
  else if (seasonLegalPro > 0) acc.seasonsOnlyLegalProceedingPro++;
  else if (seasonUnlinkedLeavesPro > 0) acc.seasonsOnlyUnlinkedLeavePro++;

  const totalOccPro =
    seasonCommonPro + seasonDiscPro + seasonTrafficPro + seasonLegalPro + seasonUnlinkedLeavesPro;
  acc.totalEventOccurrencesDistPro[totalOccPro >= 5 ? '5+' : String(totalOccPro)]++;
}

export function measureRoundBeforeAdvance(
  s: GameState,
  round: number,
  matchesScheduled: number,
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
          exposureExclusive: 0,
          exposureOverlappedInjury: 0,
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

    if (onLeave && matchesScheduled > 0) {
      if (onInjury) {
        poolAcc.overlapLeaveInjuryPlayerMatchExposure += matchesScheduled;
        const t = activeTracks.get(leave!.requestId);
        if (t) t.exposureOverlappedInjury += matchesScheduled;
      } else {
        poolAcc.leavePlayerMatchExposureExclusive += matchesScheduled;
        const t = activeTracks.get(leave!.requestId);
        if (t) t.exposureExclusive += matchesScheduled;
      }
    }
    if (onLeave && onDisc && matchesScheduled > 0) {
      poolAcc.overlapLeaveDisciplinaryPlayerMatchExposure += matchesScheduled;
    }
    if (onInjury && onDisc && matchesScheduled > 0) {
      poolAcc.overlapInjuryDisciplinaryPlayerMatchExposure += matchesScheduled;
    }
    if (onInjury && matchesScheduled > 0) poolAcc.injuryPlayerMatchExposure += matchesScheduled;
    if (onDisc && matchesScheduled > 0) {
      poolAcc.disciplinaryOrLegalPlayerMatchExposure += matchesScheduled;
    }

    if (onInjury || onLeave || onDisc) {
      flags.unavailTotal++;
      poolAcc.effectiveUnavailabilityPlayerRounds++;
      if (matchesScheduled > 0) poolAcc.totalUniqueUnavailablePlayerMatchExposure += matchesScheduled;
    }
    if (onLeave || onDisc) flags.unavailNonMed++;
  }

  const updatePoolRoundFlags = (
    poolAcc: PoolAvailabilityAcc,
    flags: typeof proFlags,
  ) => {
    let excessNonMed = false;
    let excessTotal = false;
    if (matchesScheduled > 0) {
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

export interface CohortASeasonSplit {
  singleSeasonNoPriorCooldown: {
    seasons: number;
    commonPro: number;
    sportingDiscPro: number;
    trafficPro: number;
    legalPro: number;
    seasonsWithLegalPro: number;
    legalSeasonRateCI95: WilsonConfidenceInterval;
    sportingDiscSeasonRateCI95: WilsonConfidenceInterval;
    trafficSeasonRateCI95: WilsonConfidenceInterval;
  };
  consecutiveSeasonsWithCooldown: {
    seasons: number;
    commonPro: number;
    sportingDiscPro: number;
    trafficPro: number;
    legalPro: number;
    seasonsWithLegalPro: number;
    legalSeasonRateCI95: WilsonConfidenceInterval;
    sportingDiscSeasonRateCI95: WilsonConfidenceInterval;
    trafficSeasonRateCI95: WilsonConfidenceInterval;
  };
}

interface RawSeasonSplit {
  s1Seasons: number;
  s1CommonPro: number;
  s1DiscPro: number;
  s1DiscSeasons: number;
  s1TrafficPro: number;
  s1TrafficSeasons: number;
  s1LegalPro: number;
  s1LegalSeasons: number;
  consecSeasons: number;
  consecCommonPro: number;
  consecDiscPro: number;
  consecDiscSeasons: number;
  consecTrafficPro: number;
  consecTrafficSeasons: number;
  consecLegalPro: number;
  consecLegalSeasons: number;
}

function createEmptySeasonSplit(): RawSeasonSplit {
  return {
    s1Seasons: 0,
    s1CommonPro: 0,
    s1DiscPro: 0,
    s1DiscSeasons: 0,
    s1TrafficPro: 0,
    s1TrafficSeasons: 0,
    s1LegalPro: 0,
    s1LegalSeasons: 0,
    consecSeasons: 0,
    consecCommonPro: 0,
    consecDiscPro: 0,
    consecDiscSeasons: 0,
    consecTrafficPro: 0,
    consecTrafficSeasons: 0,
    consecLegalPro: 0,
    consecLegalSeasons: 0,
  };
}

function finalizeSeasonSplit(raw: RawSeasonSplit): CohortASeasonSplit {
  return {
    singleSeasonNoPriorCooldown: {
      seasons: raw.s1Seasons,
      commonPro: raw.s1CommonPro,
      sportingDiscPro: raw.s1DiscPro,
      trafficPro: raw.s1TrafficPro,
      legalPro: raw.s1LegalPro,
      seasonsWithLegalPro: raw.s1LegalSeasons,
      legalSeasonRateCI95: computeWilsonCI95(raw.s1LegalSeasons, raw.s1Seasons),
      sportingDiscSeasonRateCI95: computeWilsonCI95(raw.s1DiscSeasons, raw.s1Seasons),
      trafficSeasonRateCI95: computeWilsonCI95(raw.s1TrafficSeasons, raw.s1Seasons),
    },
    consecutiveSeasonsWithCooldown: {
      seasons: raw.consecSeasons,
      commonPro: raw.consecCommonPro,
      sportingDiscPro: raw.consecDiscPro,
      trafficPro: raw.consecTrafficPro,
      legalPro: raw.consecLegalPro,
      seasonsWithLegalPro: raw.consecLegalSeasons,
      legalSeasonRateCI95: computeWilsonCI95(raw.consecLegalSeasons, raw.consecSeasons),
      sportingDiscSeasonRateCI95: computeWilsonCI95(raw.consecDiscSeasons, raw.consecSeasons),
      trafficSeasonRateCI95: computeWilsonCI95(raw.consecTrafficSeasons, raw.consecSeasons),
    },
  };
}

export function runCohortACareer(
  bundle: ClubBaseBundle,
  worldSeed: number,
  seasonsCount: number,
  acc: Accumulator,
  onBeforeBehaviorRound?: (info: { season: number; completedRound: number; stateCurrentRound: number }) => void,
  seasonSplit?: RawSeasonSplit,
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
    // Cohort A NEVER simulates matches or fabricates fixtures/reports/minutes
    s.fixtures = [];
    s.lastMatchResult = null;

    let proCrossOverlap = false;
    let youthCrossOverlap = false;

    for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
      // Measure active-effect player-rounds with matchesScheduled = 0 (no matches simulated)
      const roundStats = measureRoundBeforeAdvance(s, r, 0, acc, activeTracks);
      if (roundStats.pro.crossOverlap) proCrossOverlap = true;
      if (roundStats.youth.crossOverlap) youthCrossOverlap = true;

      // Exact temporal sequence of seasonEngine.advanceRoundAndSimulateOthers():
      // currentRound is ALREADY incremented to completedRound + 1 before advanceBehavioralRound(state, completedRound).
      s.currentRound = r + 1;
      onBeforeBehaviorRound?.({ season, completedRound: r, stateCurrentRound: s.currentRound });
      s = advanceBehavioralRound(s, r);
      trackLeaveTransitions(s, acc, seenReqIds, seenResolvedIds, unlinkedReqIds);
      finalizeCompletedLeavesAfterRound(s, roundStats.activeLeaveIdsBefore, activeTracks, acc);
    }

    if (proCrossOverlap) acc.professionalAvailability.seasonsWithCrossCategoryOverlap++;
    if (youthCrossOverlap) acc.youthAvailability.seasonsWithCrossCategoryOverlap++;

    if (seasonSplit) {
      const seasonEvs = collectSeasonEvents(s, season).filter((e) => e.pool === 'professional');
      let cPro = 0;
      let dPro = 0;
      let tPro = 0;
      let lPro = 0;
      for (const { record } of seasonEvs) {
        const cls = classifyPersonalLifeEvent(record.kind);
        if (cls === 'legal_proceeding') lPro++;
        else if (cls === 'traffic_infraction') tPro++;
        else if (cls === 'sporting_disciplinary') dPro++;
        else cPro++;
      }
      if (season === 1) {
        seasonSplit.s1Seasons++;
        seasonSplit.s1CommonPro += cPro;
        seasonSplit.s1DiscPro += dPro;
        if (dPro > 0) seasonSplit.s1DiscSeasons++;
        seasonSplit.s1TrafficPro += tPro;
        if (tPro > 0) seasonSplit.s1TrafficSeasons++;
        seasonSplit.s1LegalPro += lPro;
        if (lPro > 0) seasonSplit.s1LegalSeasons++;
      } else {
        seasonSplit.consecSeasons++;
        seasonSplit.consecCommonPro += cPro;
        seasonSplit.consecDiscPro += dPro;
        if (dPro > 0) seasonSplit.consecDiscSeasons++;
        seasonSplit.consecTrafficPro += tPro;
        if (tPro > 0) seasonSplit.consecTrafficSeasons++;
        seasonSplit.consecLegalPro += lPro;
        if (lPro > 0) seasonSplit.consecLegalSeasons++;
      }
    }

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
    `[ETAPA 3.3] Validating all ${CLUB_IDS.length} official club IDs (isolated event-only Cohort A + full-engine Cohort B)...`,
  );
  const bundles = CLUB_IDS.map((cid) => buildClubBaseBundle(cid));

  console.log(
    `[ETAPA 3.3] Cohort A: ${CLUB_IDS.length * COHORT_A_CAREERS_PER_CLUB} careers x ${COHORT_A_SEASONS_PER_CAREER} seasons = ${totalCohortASeasons} isolated event-only club-seasons (advanceBehavioralRound only, NO matches simulated, exact temporal sync, NO artificial CEO approvals)...`,
  );
  const cohortAAcc = createEmptyAccumulator();
  const seasonSplit = createEmptySeasonSplit();
  for (let ci = 0; ci < bundles.length; ci++) {
    const bundle = bundles[ci];
    for (let k = 0; k < COHORT_A_CAREERS_PER_CLUB; k++) {
      const seed = 10_000 + (ci * COHORT_A_CAREERS_PER_CLUB + k) * 7919;
      runCohortACareer(bundle, seed, COHORT_A_SEASONS_PER_CAREER, cohortAAcc, undefined, seasonSplit);
    }
  }

  // Consecutive-season legal cooldown verification (isolated, no matches)
  let cooldownViolationsIsolated = 0;
  const cooldownTrials = 50;
  for (let i = 0; i < cooldownTrials; i++) {
    const bundle = bundles[i % bundles.length];
    const base = structuredClone(bundle.baseState);
    base.worldSeed = 900_000 + i * 101;
    base.season = 1;
    base.totalRounds = TOTAL_SEASON_ROUNDS;
    base.fixtures = [];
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
    s2.fixtures = [];
    for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
      s2.currentRound = r + 1;
      s2 = advanceBehavioralRound(s2, r);
    }
    const s2Legal = collectSeasonEvents(s2, 2).filter((e) =>
      LEGAL_PROCEEDING_KINDS.has(e.record.kind),
    );
    if (s2Legal.length > 0) cooldownViolationsIsolated++;
  }

  // Real startNextSeason() transition cooldown verification (preserves continuity via official rollover)
  let cooldownViolationsRealRollover = 0;
  const realRolloverTrials = 3;
  for (let i = 0; i < realRolloverTrials; i++) {
    const clubId = CLUB_IDS[i % CLUB_IDS.length];
    let s1 = createNewGameState(clubId);
    assertRequestedClubLoaded(s1, clubId);
    s1.worldSeed = 950_000 + i * 313;
    const pId = Object.keys(s1.players).find(
      (id) => s1.players[id].clubId === s1.userClubId && isSeniorSquadPlayer(s1.players[id]),
    )!;
    const injected = applyPersonalLifeEvent(s1, pId, 'ocorrencia_criminal', {
      round: 10,
      legalStatus: 'investigacao',
      privacy: 'publico',
    });
    let s2 = startNextSeason(injected.state);
    assertRequestedClubLoaded(s2, clubId);
    for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
      s2 = advanceRoundAndSimulateOthers(s2);
    }
    const s2Legal = collectSeasonEvents(s2, s2.season).filter((e) =>
      LEGAL_PROCEEDING_KINDS.has(e.record.kind),
    );
    if (s2Legal.length > 0) cooldownViolationsRealRollover++;
  }

  // Exact seed determinism check across 3 consecutive seasons (isolated Cohort A)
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
    `[ETAPA 3.3] Cohort B: ${COHORT_B_CLUBS.length} clubs x ${COHORT_B_SEASONS_PER_CLUB} consecutive seasons = ${COHORT_B_CLUBS.length * COHORT_B_SEASONS_PER_CLUB} full-world seasons (advanceRoundAndSimulateOthers + startNextSeason)...`,
  );
  const cohortB = runCohortBIntegrated();

  const cohortAMetrics = finalizeAccumulator(cohortAAcc);
  const legalObserved = cohortAMetrics.legalProceedings.professionalTotal;
  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
  console.log('\n=== RESULTADO DA VALIDACAO ESTATISTICA INTEGRADA (ETAPA 3.3) ===');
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
        cohortA_IsolatedEventFrequency: {
          description:
            'Coorte A isolada para geração de eventos pessoais, indisciplina, ocorrências jurídicas e licenças via advanceBehavioralRound() SEM partidas concluídas. NÃO mede efeitos de participação em partida nem substitui a Coorte B.',
          matchParticipationSimulated: false,
          omittedSystems: [
            'Simulação de partidas (fixtures = [], sem placares, relatórios ou minutos)',
            'Efeitos dependentes de participação (banco consecutivo, satisfação com oportunidades, justiça, promessas de minutos, moral pós-jogo)',
            'Transição anual startNextSeason() (envelhecimento, base, aposentadorias, reposição populacional)',
            'Lesões médicas em partida/treino e mercado de transferências',
            'Decisões manuais do CEO',
          ],
          clubs: CLUB_IDS,
          careersPerClub: COHORT_A_CAREERS_PER_CLUB,
          seasonsPerCareer: COHORT_A_SEASONS_PER_CAREER,
          totalClubSeasons: totalCohortASeasons,
          legalSampleTarget: {
            minimumInformative: MIN_INFORMATIVE_LEGAL_EVENTS,
            observed: legalObserved,
            targetMet: legalObserved >= MIN_INFORMATIVE_LEGAL_EVENTS,
            note:
              legalObserved >= MIN_INFORMATIVE_LEGAL_EVENTS
                ? 'Amostra atingiu o mínimo informativo (>= 50 ocorrências jurídicas) sem alterar probabilidades.'
                : 'Amostra abaixo de 50 ocorrências jurídicas; interpretar com cautela usando os intervalos de Wilson 95%.',
          },
          singleSeasonVsConsecutiveCooldownBreakdown: finalizeSeasonSplit(seasonSplit),
          metrics: cohortAMetrics,
        },
        cohortB_FullEngineIntegrated: {
          description:
            'Coorte B integrada executando advanceRoundAndSimulateOthers() e startNextSeason() completos com MatchReports reais, lesões reais, mata-mata, base, envelhecimento e aposentadorias. NÃO equivalente em escala à Coorte A.',
          matchParticipationSimulated: true,
          ...cohortB,
        },
        consecutiveSeasonLegalCooldown: {
          isolatedNoMatches: {
            trials: cooldownTrials,
            violationsInSeason2: cooldownViolationsIsolated,
            confirmed: cooldownViolationsIsolated === 0,
          },
          realStartNextSeasonRollover: {
            trials: realRolloverTrials,
            violationsInSeason2: cooldownViolationsRealRollover,
            confirmed: cooldownViolationsRealRollover === 0,
          },
        },
        seedReproducibility: {
          seed: 424242,
          seasonsChecked: 3,
          identicalEventHistory: detEventsA === detEventsB,
          identicalLeaveHistory: detLeavesA === detLeavesB,
          confirmed: reproducible,
        },
        engineLimitationsDocumented: [
          'Suspensões automáticas por cartões amarelos/vermelhos não existem como estado persistido no motor atual (suspensionPlayerMatchExposure = 0).',
          'Não existe motor autônomo de decisão do CEO para licenças encaminhadas ao CEO (obrigatórias ou por preferência do jogador).',
          'A métrica unavailablePlayerMatchExposure (reportada apenas na Coorte B) mede exposição à indisponibilidade em rodadas com jogo do clube, não partidas em que o atleta comprovadamente teria jogado.',
          'A Coorte A não utiliza startNextSeason() nem lesões médicas, portanto mede exclusivamente a frequência de geração do motor comportamental com elenco fixo.',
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
