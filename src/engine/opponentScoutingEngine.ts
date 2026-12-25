import type {
  ClubStaffCoach,
  CoachCompetencies,
  CoachPersonalityTraits,
  DefensiveLine,
  Fixture,
  FormationKey,
  GameState,
  MatchEvent,
  Mentality,
  PassingStyle,
  PitchCorridor,
  PressingStyle,
  TacticsConfig,
  TempoStyle,
  WidthStyle,
} from '../types/game';
import type { CoachTacticalAdjustment } from '../types/coachDecision';
import {
  ensureCoachCompetencies,
  ensureCoachPersonalityTraits,
} from './coachDecisionInfrastructure';
import { createMatchRng, deriveMatchSeed } from './matchSeed';

export type OpponentObservationBasis =
  | 'historico_completo'
  | 'amostra_reduzida'
  | 'dados_antigos'
  | 'sem_dados';

export type OpponentConfidenceLevel =
  | 'muito_baixa'
  | 'baixa'
  | 'media'
  | 'alta';

export type OpponentConsistencyLevel =
  | 'alta'
  | 'media'
  | 'baixa'
  | 'indeterminada';

export type OpponentPatternCategory =
  | 'ofensivo'
  | 'defensivo'
  | 'bola_parada'
  | 'transicao'
  | 'vulnerabilidade'
  | 'comportamento';

export interface OpponentObservedPattern {
  category: OpponentPatternCategory;
  label: string;
  confidence: number; // 0..100
  evidence: string;
  /** Internal audit flag indicating a distorted reading caused by low scout quality or weak sample. */
  isMisread?: boolean;
}

export interface OpponentObservedPlayer {
  playerId: string;
  playerName: string;
  role: 'decisivo' | 'vulneravel' | 'indisciplinado';
  summary: string;
  confidence: number; // 0..100
  matchesSampled: number;
}

export interface OpponentObservedMatchSample {
  fixtureId: string;
  round: number;
  isHome: boolean;
  goalsFor: number;
  goalsAgainst: number;
  xgFor?: number | null;
  xgAgainst?: number | null;
  formation?: FormationKey | null;
  events?: MatchEvent[];
  dominantCorridor?: PitchCorridor;
}

export interface OpponentScoutReport {
  id: string;
  fixtureId: string | null;
  opponentClubId: string;
  opponentClubName: string;
  scoutId: string;
  scoutName: string;
  scoutRoleLabel: string;
  scoutQuality: number; // 1..20
  generatedAtSeason: number;
  generatedAtRound: number;
  matchesObserved: number;
  xgMatchesObserved?: number;
  hasXgData?: boolean;
  lastObservedRound: number | null;
  roundsSinceLastObservation: number | null;
  observationBasis: OpponentObservationBasis;
  consistency: OpponentConsistencyLevel;
  formationChangesObserved: number;
  observedFormations: FormationKey[];
  perceivedFormation: FormationKey | null;
  perceivedStyle: string;
  confidenceScore: number; // 0..100
  confidenceLevel: OpponentConfidenceLevel;
  isIncomplete: boolean;
  isStale: boolean;
  limitations: string[];
  offensivePatterns: OpponentObservedPattern[];
  defensivePatterns: OpponentObservedPattern[];
  setPieceAndTransitionNotes: OpponentObservedPattern[];
  keyPlayers: OpponentObservedPlayer[];
  vulnerabilities: OpponentObservedPlayer[];
  contradictions: string[];
  summary: string;
  reportHash: string;
}

export type CoachPrepRecommendationStatus =
  | 'aceita'
  | 'adaptada'
  | 'rejeitada';

export type CoachExecutionOutcome =
  | 'completa'
  | 'parcial'
  | 'imprecisa'
  | 'nao_aplicada';

export interface CoachOpponentRecommendation {
  id: string;
  title: string;
  priority: 'alta' | 'media' | 'baixa';
  target: keyof CoachTacticalAdjustment;
  proposedValue: string;
  appliedValue: string | null;
  status: CoachPrepRecommendationStatus;
  coachRationale: string;
  sourcePattern: string;
  confidence: number; // 0..100
  /** Internal audit flag when a low-competence coach draws a counterproductive conclusion. */
  isMisguided?: boolean;
  /** Real deterministic execution outcome derived from coach `execution` competency. */
  executionOutcome?: CoachExecutionOutcome;
  executionNote?: string;
}

export type CoachOpponentOverallDecision =
  | 'aplicar_plano'
  | 'ajustes_parciais'
  | 'manter_base'
  | 'cautela_sem_dados';

export interface CoachOpponentInterpretation {
  id: string;
  reportId: string;
  fixtureId: string | null;
  opponentClubId: string;
  coachId: string;
  coachName: string;
  coachStyle: ClubStaffCoach['style'];
  coachRating: number;
  competencies: CoachCompetencies;
  personalityTraits: CoachPersonalityTraits;
  perceivedReliability: OpponentConfidenceLevel;
  reliabilityAssessment: string;
  recognizedLimitations: string[];
  missedWarnings: string[];
  primaryThreats: string[];
  priorities: string[];
  recommendations: CoachOpponentRecommendation[];
  overallDecision: CoachOpponentOverallDecision;
  matchdayTacticsAdjustment: CoachTacticalAdjustment;
  decidedBy: 'coach';
  ceoOverrideAllowed: false;
  summary: string;
  misreadOccurred: boolean;
  executionQuality?: 'alta' | 'media' | 'baixa';
}

export interface OpponentScoutingState {
  version: 1;
  reports: Record<string, OpponentScoutReport>;
  interpretations: Record<string, CoachOpponentInterpretation>;
  appliedFixtureIds: string[];
}

export interface GenerateOpponentReportOptions {
  fixtureId?: string | null;
  referenceRound?: number;
  scoutOverride?: {
    id?: string;
    name: string;
    roleLabel?: string;
    quality: number; // 1..20
  };
  /** Optional explicit observable match samples (used by tests or external scouting inputs). */
  observedHistory?: OpponentObservedMatchSample[];
  maxMatches?: number;
  seedSalt?: string;
}

export interface InterpretOpponentReportOptions {
  currentTactics?: Partial<TacticsConfig>;
  isKnockout?: boolean;
  isHome?: boolean;
  seedSalt?: string;
}

export interface PreparedOpponentIntel {
  reportKey: string;
  report: OpponentScoutReport;
  interpretation: CoachOpponentInterpretation;
  reusedFromCache: boolean;
}

const VALID_FORMATIONS: readonly FormationKey[] = [
  '4-3-3',
  '4-2-3-1',
  '3-5-2',
  '4-4-2',
  '5-3-2',
  '4-1-4-1',
];

const FORMATION_NEIGHBORS: Record<FormationKey, readonly FormationKey[]> = {
  '4-3-3': ['4-2-3-1', '4-1-4-1'],
  '4-2-3-1': ['4-3-3', '4-4-2'],
  '3-5-2': ['5-3-2', '4-4-2'],
  '4-4-2': ['4-1-4-1', '4-2-3-1'],
  '5-3-2': ['3-5-2', '4-4-2'],
  '4-1-4-1': ['4-3-3', '4-4-2'],
};

const VALID_MENTALITIES = new Set<Mentality>([
  'defensiva',
  'equilibrada',
  'ofensiva',
  'pressao_total',
]);
const VALID_DEFENSIVE_LINES = new Set<DefensiveLine>(['baixa', 'media', 'alta']);
const VALID_PRESSING = new Set<PressingStyle>([
  'contencao',
  'padrao',
  'gegenpress',
]);
const VALID_PASSING = new Set<PassingStyle>(['curto', 'misto', 'direto']);
const VALID_TEMPO = new Set<TempoStyle>(['lento', 'padrao', 'veloz']);
const VALID_WIDTH = new Set<WidthStyle>(['estreita', 'equilibrada', 'larga']);

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function confidenceLevelFromScore(score: number): OpponentConfidenceLevel {
  if (score >= 74) return 'alta';
  if (score >= 52) return 'media';
  if (score >= 32) return 'baixa';
  return 'muito_baixa';
}

function reliabilityRank(level: OpponentConfidenceLevel): number {
  switch (level) {
    case 'alta':
      return 3;
    case 'media':
      return 2;
    case 'baixa':
      return 1;
    default:
      return 0;
  }
}

function levelFromRank(rank: number): OpponentConfidenceLevel {
  if (rank >= 3) return 'alta';
  if (rank === 2) return 'media';
  if (rank === 1) return 'baixa';
  return 'muito_baixa';
}

function mapStaffRatingToScoutQuality(rating: number): number {
  const safe = Number.isFinite(rating) ? rating : 60;
  return clamp(Math.round((safe - 50) * 0.4 + 2), 1, 20);
}

function resolveClubScout(
  state: GameState,
  override?: GenerateOpponentReportOptions['scoutOverride'],
): { id: string; name: string; roleLabel: string; quality: number; improvised: boolean } {
  if (override) {
    return {
      id: override.id || 'scout_override',
      name: override.name,
      roleLabel: override.roleLabel || 'Olheiro Designado',
      quality: clamp(Math.round(override.quality), 1, 20),
      improvised: false,
    };
  }

  const staffHead = state.owner?.staff?.find((m) => m.role === 'Chefe de Olheiros');
  const headCandidate = staffHead
    ? {
        id: staffHead.id,
        name: staffHead.name,
        roleLabel: 'Chefe de Olheiros',
        quality: mapStaffRatingToScoutQuality(staffHead.rating),
        improvised: false,
      }
    : null;

  const hiredScouts = (state.scouts || []).filter((s) => s.hired);
  const bestScout =
    hiredScouts.length > 0
      ? [...hiredScouts].sort(
          (a, b) =>
            b.judgingAbility - a.judgingAbility ||
            b.adaptability - a.adaptability ||
            a.id.localeCompare(b.id),
        )[0]
      : null;

  const scoutCandidate = bestScout
    ? {
        id: bestScout.id,
        name: bestScout.name,
        roleLabel: 'Olheiro Sênior',
        quality: clamp(Math.round(bestScout.judgingAbility), 1, 20),
        improvised: false,
      }
    : null;

  if (headCandidate && scoutCandidate) {
    return scoutCandidate.quality > headCandidate.quality
      ? scoutCandidate
      : headCandidate;
  }
  if (headCandidate) return headCandidate;
  if (scoutCandidate) return scoutCandidate;

  return {
    id: 'scout_improvised',
    name: 'Observação Interna Improvisada',
    roleLabel: 'Análise Limitada',
    quality: 4,
    improvised: true,
  };
}

function buildReportKey(
  season: number,
  opponentClubId: string,
  round: number,
  fixtureId?: string | null,
): string {
  if (fixtureId) return `fx:${fixtureId}`;
  return `club:${opponentClubId}:S${season}:R${round}`;
}

function extractObservableMatchesFromState(
  state: GameState,
  opponentClubId: string,
  referenceRound: number,
  maxMatches: number,
): OpponentObservedMatchSample[] {
  const candidates = (state.fixtures || [])
    .filter(
      (fx: Fixture) =>
        fx.played &&
        fx.round < referenceRound &&
        fx.homeGoals !== null &&
        fx.awayGoals !== null &&
        (fx.homeClubId === opponentClubId || fx.awayClubId === opponentClubId),
    )
    .sort((a, b) => b.round - a.round || a.id.localeCompare(b.id))
    .slice(0, maxMatches);

  return candidates.map((fx) => {
    const isHome = fx.homeClubId === opponentClubId;
    const ownFormation = fx.report
      ? isHome
        ? fx.report.homeFormation
        : fx.report.awayFormation
      : null;
    const goalsFor = (isHome ? fx.homeGoals : fx.awayGoals) ?? 0;
    const goalsAgainst = (isHome ? fx.awayGoals : fx.homeGoals) ?? 0;
    const rawXgFor = isHome ? fx.homeXg : fx.awayXg;
    const rawXgAgainst = isHome ? fx.awayXg : fx.homeXg;
    const xgFor =
      typeof rawXgFor === 'number' && Number.isFinite(rawXgFor)
        ? round2(rawXgFor)
        : null;
    const xgAgainst =
      typeof rawXgAgainst === 'number' && Number.isFinite(rawXgAgainst)
        ? round2(rawXgAgainst)
        : null;

    return {
      fixtureId: fx.id,
      round: fx.round,
      isHome,
      goalsFor,
      goalsAgainst,
      xgFor,
      xgAgainst,
      formation: ownFormation,
      events: fx.events,
    };
  });
}

function inferStyleFromObservableMetrics(metrics: {
  avgGoalsFor: number;
  avgGoalsAgainst: number;
  avgXgFor: number | null;
  avgXgAgainst: number | null;
  counterShare: number;
  setPieceShare: number;
  avgCornersFor: number;
  avgFouls: number;
}): string {
  if (metrics.counterShare >= 0.32 && metrics.avgGoalsFor >= 1.1) {
    return 'Transição rápida';
  }
  if (
    metrics.avgXgAgainst !== null &&
    metrics.avgXgFor !== null &&
    metrics.avgXgAgainst <= 0.95 &&
    metrics.avgGoalsAgainst <= 1.0 &&
    metrics.avgXgFor <= 1.35
  ) {
    return 'Bloco compacto';
  }
  if (
    metrics.avgXgFor !== null &&
    metrics.avgXgFor >= 1.65 &&
    metrics.avgCornersFor >= 5
  ) {
    return 'Ofensivo propositivo';
  }
  if (
    metrics.avgFouls >= 13 &&
    (metrics.avgXgAgainst !== null
      ? metrics.avgXgAgainst <= 1.35
      : metrics.avgGoalsAgainst <= 1.35)
  ) {
    return 'Pressão física';
  }
  if (metrics.setPieceShare >= 0.3 && metrics.avgCornersFor >= 4.5) {
    return 'Jogo direto e bola parada';
  }
  if (
    metrics.avgXgFor !== null &&
    metrics.avgXgAgainst !== null &&
    metrics.avgXgFor >= 1.4 &&
    metrics.avgXgAgainst >= 1.4
  ) {
    return 'Jogo aberto e vertical';
  }
  if (
    metrics.avgXgFor === null &&
    metrics.avgXgAgainst === null &&
    metrics.avgGoalsAgainst <= 0.8 &&
    metrics.avgGoalsFor <= 1.2
  ) {
    return 'Bloco compacto';
  }
  return 'Equilibrado';
}

const CORRIDOR_LABELS: Record<PitchCorridor, string> = {
  esquerdo: 'lado esquerdo',
  central: 'corredor central',
  direito: 'lado direito',
};

function shortHash(input: string): string {
  const h1 = deriveMatchSeed(input, 1, 2026);
  const h2 = deriveMatchSeed(`v2:${input}`, 2, 2026);
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function formatPatternList(patterns: OpponentObservedPattern[]): string {
  return patterns.map((p) => p.label).join('; ');
}

function pickWrongFormation(
  base: FormationKey | null,
  rng: () => number,
): FormationKey {
  if (base && FORMATION_NEIGHBORS[base]) {
    const options = FORMATION_NEIGHBORS[base];
    return options[Math.floor(rng() * options.length) % options.length];
  }
  return VALID_FORMATIONS[Math.floor(rng() * VALID_FORMATIONS.length) % VALID_FORMATIONS.length];
}

function pickWrongStyle(actualStyle: string, rng: () => number): string {
  const alternatives: Record<string, string[]> = {
    'Transição rápida': ['Ofensivo propositivo', 'Equilibrado'],
    'Bloco compacto': ['Jogo aberto e vertical', 'Equilibrado'],
    'Ofensivo propositivo': ['Bloco compacto', 'Jogo direto e bola parada'],
    'Pressão física': ['Equilibrado', 'Ofensivo propositivo'],
    'Jogo direto e bola parada': ['Ofensivo propositivo', 'Transição rápida'],
    'Jogo aberto e vertical': ['Bloco compacto', 'Equilibrado'],
    Equilibrado: ['Ofensivo propositivo', 'Bloco compacto'],
  };
  const pool = alternatives[actualStyle] || ['Equilibrado', 'Transição rápida'];
  return pool[Math.floor(rng() * pool.length) % pool.length];
}

/**
 * Generates a deterministic pre-match opponent scouting report using strictly
 * observable match history (played fixtures before the reference round).
 * Never inspects hidden opponent tactics or unreleased player attributes.
 */
export function generateOpponentScoutReport(
  state: GameState,
  opponentClubId: string,
  options: GenerateOpponentReportOptions = {},
): OpponentScoutReport {
  const season = state.season ?? 1;
  const worldSeed = state.worldSeed ?? 2026;
  const referenceRound = options.referenceRound ?? state.currentRound ?? 1;
  const maxMatches = clamp(options.maxMatches ?? 5, 1, 10);
  const fixtureId = options.fixtureId ?? null;
  const oppClub = state.clubs[opponentClubId];
  const opponentClubName = oppClub?.name || opponentClubId;
  const scout = resolveClubScout(state, options.scoutOverride);

  const rawSamples = options.observedHistory
    ? [...options.observedHistory]
        .filter((s) => s.round < referenceRound)
        .sort((a, b) => b.round - a.round || a.fixtureId.localeCompare(b.fixtureId))
        .slice(0, maxMatches)
    : extractObservableMatchesFromState(state, opponentClubId, referenceRound, maxMatches);

  const matchesObserved = rawSamples.length;
  const lastObservedRound = matchesObserved > 0 ? rawSamples[0].round : null;
  const roundsSinceLastObservation =
    lastObservedRound !== null ? Math.max(0, referenceRound - lastObservedRound) : null;
  const isStale = roundsSinceLastObservation !== null && roundsSinceLastObservation >= 6;
  const reportId = `oppscout_${shortHash(`${season}:${worldSeed}:${referenceRound}:${opponentClubId}:${scout.id}:${fixtureId || 'none'}:${options.seedSalt || ''}`)}`;

  const seed = deriveMatchSeed(
    `opp_scout:${opponentClubId}:${scout.id}:${scout.quality}:${referenceRound}:${fixtureId || 'none'}:${options.seedSalt || ''}`,
    season,
    worldSeed,
  );
  const rng = createMatchRng(seed);

  const limitations: string[] = [];
  const contradictions: string[] = [];

  if (scout.improvised) {
    limitations.push('Clube sem Chefe de Olheiros ou olheiro contratado; leitura feita de forma improvisada.');
  } else if (scout.quality <= 6) {
    limitations.push('Baixa capacidade técnica de observação do olheiro designado; risco elevado de ruído na leitura.');
  }

  // Case: Zero observable matches — return honest incomplete report with NO hidden leaks
  if (matchesObserved === 0) {
    limitations.push('Nenhuma partida recente do adversário disponível para observação.');
    limitations.push('Esquema, estilo e padrões não puderam ser confirmados em campo.');
    const noDataScore = clamp(Math.round(6 + scout.quality * 0.55), 5, 18);
    const summary = `Relatório incompleto sobre ${opponentClubName}: sem partidas observáveis antes da rodada ${referenceRound}. Preparação deve se apoiar no modelo base do próprio elenco.`;
    return {
      id: reportId,
      fixtureId,
      opponentClubId,
      opponentClubName,
      scoutId: scout.id,
      scoutName: scout.name,
      scoutRoleLabel: scout.roleLabel,
      scoutQuality: scout.quality,
      generatedAtSeason: season,
      generatedAtRound: referenceRound,
      matchesObserved: 0,
      xgMatchesObserved: 0,
      hasXgData: false,
      lastObservedRound: null,
      roundsSinceLastObservation: null,
      observationBasis: 'sem_dados',
      consistency: 'indeterminada',
      formationChangesObserved: 0,
      observedFormations: [],
      perceivedFormation: null,
      perceivedStyle: 'Indefinido',
      confidenceScore: noDataScore,
      confidenceLevel: 'muito_baixa',
      isIncomplete: true,
      isStale: false,
      limitations,
      offensivePatterns: [],
      defensivePatterns: [],
      setPieceAndTransitionNotes: [],
      keyPlayers: [],
      vulnerabilities: [],
      contradictions: [],
      summary,
      reportHash: shortHash(`${reportId}:sem_dados:${noDataScore}`),
    };
  }

  // Aggregate observable stats and event telemetry
  let totalGoalsFor = 0;
  let totalGoalsAgainst = 0;
  let totalXgFor = 0;
  let totalXgAgainst = 0;
  let matchesWithXgFor = 0;
  let matchesWithXgAgainst = 0;
  let matchesWithXg = 0;
  let totalGoalsForInXgMatches = 0;
  let totalGoalsAgainstInXgMatches = 0;
  let matchesWithEvents = 0;
  let counterActionsFor = 0;
  let counterGoalsAgainst = 0;
  let setPieceActionsFor = 0;
  let setPieceGoalsAgainst = 0;
  let cornersFor = 0;
  let cornersAgainst = 0;
  let foulsFor = 0;
  let cardsFor = 0;
  let shotsFor = 0;
  let shotsAgainst = 0;
  const corridorFor: Record<PitchCorridor, number> = { esquerdo: 0, central: 0, direito: 0 };
  const corridorAgainst: Record<PitchCorridor, number> = { esquerdo: 0, central: 0, direito: 0 };

  const playerAgg = new Map<
    string,
    {
      playerId: string;
      playerName: string;
      goals: number;
      assists: number;
      shots: number;
      xg: number;
      cards: number;
      fouls: number;
      bigChancesMissed: number;
      matches: Set<string>;
    }
  >();

  const formationsInOrder: FormationKey[] = [];
  let matchesWithFormation = 0;

  for (const sample of rawSamples) {
    totalGoalsFor += sample.goalsFor;
    totalGoalsAgainst += sample.goalsAgainst;
    const hasSampleXgFor = typeof sample.xgFor === 'number' && Number.isFinite(sample.xgFor);
    const hasSampleXgAgainst =
      typeof sample.xgAgainst === 'number' && Number.isFinite(sample.xgAgainst);
    if (hasSampleXgFor) {
      totalXgFor += sample.xgFor!;
      matchesWithXgFor += 1;
      totalGoalsForInXgMatches += sample.goalsFor;
    }
    if (hasSampleXgAgainst) {
      totalXgAgainst += sample.xgAgainst!;
      matchesWithXgAgainst += 1;
      totalGoalsAgainstInXgMatches += sample.goalsAgainst;
    }
    if (hasSampleXgFor && hasSampleXgAgainst) {
      matchesWithXg += 1;
    }

    if (sample.formation) {
      matchesWithFormation += 1;
      formationsInOrder.push(sample.formation);
    }

    if (sample.dominantCorridor) {
      corridorFor[sample.dominantCorridor] += 2;
    }

    const events = sample.events;
    if (events && events.length > 0) {
      matchesWithEvents += 1;
      const oppSide: 'home' | 'away' = sample.isHome ? 'home' : 'away';
      for (const ev of events) {
        const isOppEvent = ev.team === oppSide;
        const isOffensiveAction =
          ev.type === 'goal' ||
          ev.type === 'shot_saved' ||
          ev.type === 'shot_off' ||
          ev.type === 'key_pass';

        if (isOppEvent) {
          if (isOffensiveAction) {
            if (ev.phase === 'contra_ataque' || ev.phase === 'transicao') counterActionsFor += 1;
            if (ev.phase === 'bola_parada') setPieceActionsFor += 1;
            if (ev.corridor) corridorFor[ev.corridor] += 1;
          }
          if (ev.type === 'goal' || ev.type === 'shot_saved' || ev.type === 'shot_off') {
            shotsFor += 1;
          }
          if (ev.type === 'corner') cornersFor += 1;
          if (ev.type === 'foul') foulsFor += 1;
          if (ev.type === 'yellow_card' || ev.type === 'red_card') {
            cardsFor += ev.type === 'red_card' ? 2 : 1;
          }

          if (ev.playerId && ev.playerName) {
            const cur = playerAgg.get(ev.playerId) || {
              playerId: ev.playerId,
              playerName: ev.playerName,
              goals: 0,
              assists: 0,
              shots: 0,
              xg: 0,
              cards: 0,
              fouls: 0,
              bigChancesMissed: 0,
              matches: new Set<string>(),
            };
            cur.matches.add(sample.fixtureId);
            if (ev.type === 'goal') cur.goals += 1;
            if (ev.type === 'shot_saved' || ev.type === 'shot_off' || ev.type === 'goal') {
              cur.shots += 1;
              cur.xg += ev.xg ?? 0;
            }
            if (ev.type === 'foul') cur.fouls += 1;
            if (ev.type === 'yellow_card') cur.cards += 1;
            if (ev.type === 'red_card') cur.cards += 2;
            if (ev.type === 'big_chance_missed') cur.bigChancesMissed += 1;
            playerAgg.set(ev.playerId, cur);
          }

          if (ev.assistPlayerId && ev.assistPlayerName && ev.type === 'goal') {
            const ast = playerAgg.get(ev.assistPlayerId) || {
              playerId: ev.assistPlayerId,
              playerName: ev.assistPlayerName,
              goals: 0,
              assists: 0,
              shots: 0,
              xg: 0,
              cards: 0,
              fouls: 0,
              bigChancesMissed: 0,
              matches: new Set<string>(),
            };
            ast.matches.add(sample.fixtureId);
            ast.assists += 1;
            playerAgg.set(ev.assistPlayerId, ast);
          }
        } else {
          // Actions suffered by the opponent
          if (ev.type === 'goal' || ev.type === 'shot_saved' || ev.type === 'shot_off') {
            shotsAgainst += 1;
            if (ev.corridor) corridorAgainst[ev.corridor] += 1;
          }
          if (ev.type === 'goal') {
            if (ev.phase === 'contra_ataque' || ev.phase === 'transicao') counterGoalsAgainst += 1;
            if (ev.phase === 'bola_parada') setPieceGoalsAgainst += 1;
          }
          if (ev.type === 'corner') cornersAgainst += 1;
        }
      }
    }
  }

  const avgGoalsFor = round2(totalGoalsFor / matchesObserved);
  const avgGoalsAgainst = round2(totalGoalsAgainst / matchesObserved);
  const avgXgFor: number | null =
    matchesWithXgFor > 0 ? round2(totalXgFor / matchesWithXgFor) : null;
  const avgXgAgainst: number | null =
    matchesWithXgAgainst > 0 ? round2(totalXgAgainst / matchesWithXgAgainst) : null;
  const avgGoalsForInXgMatches =
    matchesWithXgFor > 0 ? round2(totalGoalsForInXgMatches / matchesWithXgFor) : null;
  const avgGoalsAgainstInXgMatches =
    matchesWithXgAgainst > 0 ? round2(totalGoalsAgainstInXgMatches / matchesWithXgAgainst) : null;
  const hasXgData = matchesWithXg > 0;
  const avgCornersFor = round2(cornersFor / matchesObserved);
  const avgCornersAgainst = round2(cornersAgainst / matchesObserved);
  const avgFouls = round2(foulsFor / matchesObserved);
  const totalTaggedActions = Math.max(1, counterActionsFor + setPieceActionsFor + shotsFor);
  const counterShare = counterActionsFor / totalTaggedActions;
  const setPieceShare = setPieceActionsFor / totalTaggedActions;

  // Analyze formation consistency strictly from observable formations
  let formationChangesObserved = 0;
  for (let i = 1; i < formationsInOrder.length; i++) {
    if (formationsInOrder[i] !== formationsInOrder[i - 1]) {
      formationChangesObserved += 1;
    }
  }
  const formationCounts = new Map<FormationKey, number>();
  for (const f of formationsInOrder) {
    formationCounts.set(f, (formationCounts.get(f) || 0) + 1);
  }
  const observedFormations = [...formationCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([f]) => f);
  const mostFrequentFormation = observedFormations[0] || null;

  let consistency: OpponentConsistencyLevel = 'indeterminada';
  if (formationsInOrder.length >= 2) {
    if (formationChangesObserved === 0) consistency = 'alta';
    else if (formationChangesObserved / Math.max(1, formationsInOrder.length - 1) <= 0.5) {
      consistency = 'media';
    } else {
      consistency = 'baixa';
    }
  } else if (matchesObserved >= 3) {
    const goalSpread = Math.max(...rawSamples.map((s) => s.goalsFor)) - Math.min(...rawSamples.map((s) => s.goalsFor));
    consistency = goalSpread <= 2 ? 'media' : 'baixa';
  }

  // Limitations and data completeness flags
  const isIncomplete =
    matchesObserved < 2 ||
    matchesWithEvents === 0 ||
    (matchesWithFormation === 0 && matchesObserved >= 1);

  if (matchesObserved === 1) {
    limitations.push('Amostra muito curta: apenas 1 partida observada.');
  } else if (matchesObserved === 2) {
    limitations.push('Amostra reduzida: apenas 2 partidas observadas.');
  }
  if (matchesWithEvents === 0) {
    limitations.push(
      hasXgData
        ? 'Relatórios sem eventos detalhados; leitura baseada apenas em placares e xG.'
        : 'Relatórios sem eventos detalhados nem xG; leitura baseada apenas em placares.',
    );
  }
  if (matchesWithXg === 0) {
    limitations.push(
      'Amostra sem dados reais de xG nas partidas observadas; conclusões de xG foram omitidas.',
    );
  } else if (matchesWithXg < matchesObserved) {
    limitations.push(
      `Amostra de xG incompleta: disponível em apenas ${matchesWithXg} de ${matchesObserved} jogo(s) observado(s).`,
    );
  }
  if (matchesWithFormation === 0) {
    limitations.push('Escalações e desenhos táticos exatos não estavam disponíveis nas observações.');
  }
  if (isStale) {
    limitations.push(
      `Dados desatualizados: última partida observada ocorreu há ${roundsSinceLastObservation} rodadas (R${lastObservedRound}).`,
    );
  } else if (roundsSinceLastObservation !== null && roundsSinceLastObservation >= 4) {
    limitations.push(
      `Observação envelhecendo: último registro foi há ${roundsSinceLastObservation} rodadas (R${lastObservedRound}).`,
    );
  }
  if (consistency === 'baixa') {
    limitations.push(
      `Adversário pouco previsível: alternou o desenho tático ${formationChangesObserved} vez(es) em ${formationsInOrder.length} jogo(s) analisado(s).`,
    );
  }

  // Contradictions detectable strictly from observable data (never synthesize xG contradictions without >=2 real xG samples)
  if (
    matchesWithXgFor >= 2 &&
    avgXgFor !== null &&
    avgGoalsForInXgMatches !== null &&
    avgGoalsForInXgMatches - avgXgFor >= 0.75
  ) {
    contradictions.push(
      `Produção real de gols (${avgGoalsForInXgMatches}/j) bem acima do xG (${avgXgFor}/j): eficiência pode não ser sustentável.`,
    );
  }
  if (
    matchesWithXgFor >= 2 &&
    avgXgFor !== null &&
    avgGoalsForInXgMatches !== null &&
    avgXgFor - avgGoalsForInXgMatches >= 0.75
  ) {
    contradictions.push(
      `Criação superior à conversão: xG de ${avgXgFor}/j para apenas ${avgGoalsForInXgMatches} gol(s)/j.`,
    );
  }
  if (
    matchesWithXgAgainst >= 2 &&
    avgXgAgainst !== null &&
    avgGoalsAgainstInXgMatches !== null &&
    avgXgAgainst - avgGoalsAgainstInXgMatches >= 0.7
  ) {
    contradictions.push(
      `Defesa sofreu menos gols (${avgGoalsAgainstInXgMatches}/j) do que o volume concedido em xG (${avgXgAgainst}/j).`,
    );
  }
  if (consistency === 'baixa' && observedFormations.length >= 2) {
    contradictions.push(
      `Inconsistência estrutural entre ${observedFormations.slice(0, 3).join(', ')}.`,
    );
  }

  // Transparent deterministic confidence formula
  const scoutFactor = scout.quality / 20;
  const sampleFactor = Math.min(1, matchesObserved / 5);
  const freshnessFactor =
    roundsSinceLastObservation === null
      ? 0
      : roundsSinceLastObservation <= 1
        ? 1
        : roundsSinceLastObservation === 2
          ? 0.88
          : roundsSinceLastObservation === 3
            ? 0.72
            : roundsSinceLastObservation === 4
              ? 0.56
              : roundsSinceLastObservation === 5
                ? 0.4
                : roundsSinceLastObservation <= 8
                  ? 0.24
                  : 0.12;
  const consistencyFactor =
    consistency === 'alta'
      ? 1
      : consistency === 'media'
        ? 0.72
        : consistency === 'baixa'
          ? 0.4
          : 0.55;

  let confidenceScore = Math.round(
    (0.38 * scoutFactor +
      0.24 * sampleFactor +
      0.22 * freshnessFactor +
      0.16 * consistencyFactor) *
      100,
  );

  // Hard honesty caps
  if (matchesObserved === 1) confidenceScore = Math.min(confidenceScore, 42);
  if (matchesObserved === 2) confidenceScore = Math.min(confidenceScore, 62);
  if (isStale) confidenceScore = Math.min(confidenceScore, 40);
  else if (roundsSinceLastObservation !== null && roundsSinceLastObservation >= 4) {
    confidenceScore = Math.min(confidenceScore, 58);
  }
  if (scout.quality <= 6) confidenceScore = Math.min(confidenceScore, 52);
  if (consistency === 'baixa') confidenceScore = Math.min(confidenceScore, 56);
  if (isIncomplete && matchesObserved >= 2) {
    confidenceScore = Math.max(15, confidenceScore - 10);
  }
  confidenceScore = clamp(confidenceScore, 10, 96);

  const confidenceLevel = confidenceLevelFromScore(confidenceScore);

  const observationBasis: OpponentObservationBasis = isStale
    ? 'dados_antigos'
    : matchesObserved < 3 || isIncomplete
      ? 'amostra_reduzida'
      : 'historico_completo';

  // Determine actual observable style & formation, then apply scout-quality distortion when appropriate
  const baseStyle = inferStyleFromObservableMetrics({
    avgGoalsFor,
    avgGoalsAgainst,
    avgXgFor,
    avgXgAgainst,
    counterShare,
    setPieceShare,
    avgCornersFor,
    avgFouls,
  });

  const errorProbability =
    scout.quality >= 16
      ? isStale || matchesObserved === 1
        ? 0.14
        : 0.0
      : scout.quality >= 12
        ? isStale || matchesObserved <= 1
          ? 0.28
          : 0.08
        : scout.quality >= 8
          ? 0.34
          : 0.68;

  const misreadFormation = mostFrequentFormation !== null && rng() < errorProbability;
  const misreadStyle = rng() < errorProbability;
  const misreadPattern = rng() < errorProbability;

  const perceivedFormation: FormationKey | null = mostFrequentFormation
    ? misreadFormation
      ? pickWrongFormation(mostFrequentFormation, rng)
      : mostFrequentFormation
    : scout.quality <= 6 && matchesObserved >= 2
      ? pickWrongFormation(null, rng)
      : null;

  const perceivedStyle = misreadStyle ? pickWrongStyle(baseStyle, rng) : baseStyle;

  // Build observed offensive, defensive, and set-piece/transition patterns
  const offensivePatterns: OpponentObservedPattern[] = [];
  const defensivePatterns: OpponentObservedPattern[] = [];
  const setPieceAndTransitionNotes: OpponentObservedPattern[] = [];

  const maxOffCorridor = (['esquerdo', 'central', 'direito'] as PitchCorridor[]).sort(
    (a, b) => corridorFor[b] - corridorFor[a],
  )[0];
  if (corridorFor[maxOffCorridor] >= 2) {
    offensivePatterns.push({
      category: 'ofensivo',
      label: `Concentração ofensiva pelo ${CORRIDOR_LABELS[maxOffCorridor]}`,
      confidence: clamp(confidenceScore - 4, 15, 95),
      evidence: `${corridorFor[maxOffCorridor]} ações ofensivas registradas nesse corredor em ${matchesObserved} jogo(s).`,
    });
  }

  if ((avgXgFor !== null && avgXgFor >= 1.55) || avgGoalsFor >= 1.7) {
    offensivePatterns.push({
      category: 'ofensivo',
      label: 'Volume ofensivo elevado e presença na área',
      confidence: clamp(confidenceScore, 20, 95),
      evidence:
        avgXgFor !== null
          ? `Média de ${avgGoalsFor} gol(s)/j e ${avgXgFor} xG/j.`
          : `Média de ${avgGoalsFor} gol(s)/j (sem dados de xG).`,
    });
  } else if (
    avgXgFor !== null
      ? avgXgFor <= 0.9 && avgGoalsFor <= 0.85
      : avgGoalsFor <= 0.85
  ) {
    offensivePatterns.push({
      category: 'ofensivo',
      label: 'Baixa produção ofensiva sustentada',
      confidence: clamp(confidenceScore, 20, 94),
      evidence:
        avgXgFor !== null
          ? `Apenas ${avgGoalsFor} gol(s)/j e ${avgXgFor} xG/j na amostra.`
          : `Apenas ${avgGoalsFor} gol(s)/j na amostra (sem dados de xG).`,
    });
  } else if (matchesWithEvents > 0 && shotsFor / matchesObserved >= 12) {
    offensivePatterns.push({
      category: 'ofensivo',
      label: 'Finaliza com frequência de média e curta distância',
      confidence: clamp(confidenceScore - 6, 18, 92),
      evidence: `${round2(shotsFor / matchesObserved)} finalizações por jogo observado.`,
    });
  }

  if (misreadPattern && scout.quality <= 8) {
    offensivePatterns.unshift({
      category: 'ofensivo',
      label:
        (avgXgFor !== null ? avgXgFor <= 1.15 : avgGoalsFor <= 1.15)
          ? 'Impressão de ataque muito agressivo pelos lados'
          : 'Aparente dificuldade crônica na criação ofensiva',
      confidence: clamp(Math.round(confidenceScore + 8), 22, 62),
      evidence: 'Percepção subjetiva baseada em trechos isolados das partidas.',
      isMisread: true,
    });
  }

  // Defensive patterns
  const maxDefCorridor = (['esquerdo', 'central', 'direito'] as PitchCorridor[]).sort(
    (a, b) => corridorAgainst[b] - corridorAgainst[a],
  )[0];
  if (corridorAgainst[maxDefCorridor] >= 2) {
    defensivePatterns.push({
      category: 'vulnerabilidade',
      label: `Cede finalizações pelo ${CORRIDOR_LABELS[maxDefCorridor]}`,
      confidence: clamp(confidenceScore - 3, 18, 94),
      evidence: `${corridorAgainst[maxDefCorridor]} finalizações sofridas nesse setor.`,
    });
  }

  if ((avgXgAgainst !== null && avgXgAgainst >= 1.55) || avgGoalsAgainst >= 1.7) {
    defensivePatterns.push({
      category: 'defensivo',
      label: 'Fragilidade defensiva e exposição da última linha',
      confidence: clamp(confidenceScore, 20, 95),
      evidence:
        avgXgAgainst !== null
          ? `Sofreu ${avgGoalsAgainst} gol(s)/j com ${avgXgAgainst} xG contra/j.`
          : `Sofreu ${avgGoalsAgainst} gol(s)/j (sem dados de xG contra).`,
    });
  } else if (
    avgXgAgainst !== null
      ? avgXgAgainst <= 0.95 && avgGoalsAgainst <= 1.0
      : avgGoalsAgainst <= 1.0
  ) {
    defensivePatterns.push({
      category: 'defensivo',
      label: 'Organização defensiva sólida e compacta',
      confidence: clamp(confidenceScore, 20, 95),
      evidence:
        avgXgAgainst !== null
          ? `Sofreu apenas ${avgGoalsAgainst} gol(s)/j (${avgXgAgainst} xG contra/j).`
          : `Sofreu apenas ${avgGoalsAgainst} gol(s)/j (sem dados de xG contra).`,
    });
  }

  if (avgFouls >= 13 || cardsFor / matchesObserved >= 2.5) {
    defensivePatterns.push({
      category: 'comportamento',
      label: 'Marcação agressiva com risco disciplinar',
      confidence: clamp(confidenceScore - 2, 18, 92),
      evidence: `${avgFouls} faltas/j e ${round2(cardsFor / matchesObserved)} índice de cartões/j.`,
    });
  }

  if (misreadPattern && scout.quality <= 8 && defensivePatterns.length > 0) {
    defensivePatterns[0] = {
      ...defensivePatterns[0],
      label:
        (avgXgAgainst !== null ? avgXgAgainst >= 1.4 : avgGoalsAgainst >= 1.4)
          ? 'Defesa aparenta solidez mesmo cedendo chances'
          : 'Aparente desorganização crônica nas costas dos laterais',
      isMisread: true,
    };
  }

  // Set pieces & transitions
  if (counterShare >= 0.25) {
    setPieceAndTransitionNotes.push({
      category: 'transicao',
      label: 'Ameaça forte em contra-ataques e transições rápidas',
      confidence: clamp(confidenceScore - 2, 20, 94),
      evidence: `${counterActionsFor} ações ofensivas em transição/contra-ataque.`,
    });
  }
  if (counterGoalsAgainst >= 1) {
    setPieceAndTransitionNotes.push({
      category: 'vulnerabilidade',
      label: 'Vulnerável à recomposição defensiva em transição',
      confidence: clamp(confidenceScore - 5, 18, 90),
      evidence: `Sofreu ${counterGoalsAgainst} gol(s) em contra-ataque/transição.`,
    });
  }
  if (setPieceShare >= 0.22 || avgCornersFor >= 5) {
    setPieceAndTransitionNotes.push({
      category: 'bola_parada',
      label: 'Recorre com peso à bola parada e escanteios',
      confidence: clamp(confidenceScore - 4, 18, 92),
      evidence: `${setPieceActionsFor} lances de bola parada ofensiva e ${avgCornersFor} escanteios/j.`,
    });
  }
  if (setPieceGoalsAgainst >= 1 || avgCornersAgainst >= 5.5) {
    setPieceAndTransitionNotes.push({
      category: 'bola_parada',
      label: 'Espaços concedidos na bola parada defensiva',
      confidence: clamp(confidenceScore - 6, 18, 88),
      evidence: `${setPieceGoalsAgainst} gol(s) sofrido(s) em bola parada e ${avgCornersAgainst} escanteios cedidos/j.`,
    });
  }

  // Key players & vulnerabilities (strictly from observed match events)
  const observedPlayersList = [...playerAgg.values()];
  const keyPlayers: OpponentObservedPlayer[] = observedPlayersList
    .filter((p) => p.goals + p.assists > 0 || p.shots >= 3)
    .sort(
      (a, b) =>
        b.goals * 3 + b.assists * 2 + b.shots * 0.4 - (a.goals * 3 + a.assists * 2 + a.shots * 0.4) ||
        a.playerId.localeCompare(b.playerId),
    )
    .slice(0, scout.quality >= 13 ? 3 : 2)
    .map((p) => ({
      playerId: p.playerId,
      playerName: p.playerName,
      role: 'decisivo',
      summary: `${p.goals} gol(s), ${p.assists} assistência(s) e ${p.shots} finalização(ões) em ${p.matches.size} jogo(s) observado(s).`,
      confidence: clamp(confidenceScore - (p.matches.size === 1 ? 14 : 4), 15, 95),
      matchesSampled: p.matches.size,
    }));

  const vulnerabilities: OpponentObservedPlayer[] = observedPlayersList
    .filter((p) => p.cards >= 2 || p.fouls >= 3 || p.bigChancesMissed >= 2)
    .sort(
      (a, b) =>
        b.cards * 2 + b.fouls + b.bigChancesMissed * 1.5 - (a.cards * 2 + a.fouls + a.bigChancesMissed * 1.5) ||
        a.playerId.localeCompare(b.playerId),
    )
    .slice(0, scout.quality >= 12 ? 2 : 1)
    .map((p) => ({
      playerId: p.playerId,
      playerName: p.playerName,
      role: p.cards >= 2 || p.fouls >= 3 ? 'indisciplinado' : 'vulneravel',
      summary:
        p.cards >= 2 || p.fouls >= 3
          ? `${p.fouls} falta(s) e ${p.cards} índice de cartões na amostra observada.`
          : `Desperdiçou ${p.bigChancesMissed} chance(s) clara(s) nas partidas observadas.`,
      confidence: clamp(confidenceScore - 8, 15, 90),
      matchesSampled: p.matches.size,
    }));

  // Limit depth for weak scouts
  const finalOff = scout.quality <= 7 ? offensivePatterns.slice(0, 1) : offensivePatterns.slice(0, 3);
  const finalDef = scout.quality <= 7 ? defensivePatterns.slice(0, 1) : defensivePatterns.slice(0, 3);
  const finalSp =
    scout.quality <= 7 ? setPieceAndTransitionNotes.slice(0, 1) : setPieceAndTransitionNotes.slice(0, 3);

  const summaryParts = [
    `${opponentClubName}: ${matchesObserved} jogo(s) observado(s)${lastObservedRound !== null ? ` (último R${lastObservedRound})` : ''}`,
    perceivedFormation ? `esquema provável ${perceivedFormation}` : 'esquema não confirmado',
    `perfil "${perceivedStyle}"`,
    `confiança ${confidenceLevel.replace('_', ' ')} (${confidenceScore}%)`,
  ];
  if (isStale) summaryParts.push('dados antigos');
  else if (consistency === 'baixa') summaryParts.push('variação tática alta');
  else if (isIncomplete) summaryParts.push('leitura parcial');

  const summary = `${summaryParts.join(' | ')}.`;

  return {
    id: reportId,
    fixtureId,
    opponentClubId,
    opponentClubName,
    scoutId: scout.id,
    scoutName: scout.name,
    scoutRoleLabel: scout.roleLabel,
    scoutQuality: scout.quality,
    generatedAtSeason: season,
    generatedAtRound: referenceRound,
    matchesObserved,
    xgMatchesObserved: matchesWithXg,
    hasXgData,
    lastObservedRound,
    roundsSinceLastObservation,
    observationBasis,
    consistency,
    formationChangesObserved,
    observedFormations,
    perceivedFormation,
    perceivedStyle,
    confidenceScore,
    confidenceLevel,
    isIncomplete,
    isStale,
    limitations,
    offensivePatterns: finalOff,
    defensivePatterns: finalDef,
    setPieceAndTransitionNotes: finalSp,
    keyPlayers,
    vulnerabilities,
    contradictions,
    summary,
    reportHash: shortHash(
      `${reportId}:${perceivedFormation || 'none'}:${perceivedStyle}:${confidenceScore}:${finalOff.length}:${finalDef.length}`,
    ),
  };
}

function moderateValueForAdaptation(
  target: keyof CoachTacticalAdjustment,
  proposed: string,
): string {
  switch (target) {
    case 'mentality':
      if (proposed === 'pressao_total') return 'ofensiva';
      if (proposed === 'ofensiva') return 'equilibrada';
      if (proposed === 'defensiva') return 'equilibrada';
      return 'equilibrada';
    case 'defensiveLine':
      if (proposed === 'alta' || proposed === 'baixa') return 'media';
      return 'media';
    case 'pressing':
      if (proposed === 'gegenpress' || proposed === 'contencao') return 'padrao';
      return 'padrao';
    case 'passingStyle':
      if (proposed === 'curto' || proposed === 'direto') return 'misto';
      return 'misto';
    case 'tempo':
      if (proposed === 'veloz' || proposed === 'lento') return 'padrao';
      return 'padrao';
    case 'width':
      if (proposed === 'larga' || proposed === 'estreita') return 'equilibrada';
      return 'equilibrada';
  }
}

function pickImperfectExecutionValue(
  target: keyof CoachTacticalAdjustment,
  intended: string,
  rng: () => number,
): string {
  const alternatives: Record<keyof CoachTacticalAdjustment, Record<string, string[]>> = {
    mentality: {
      defensiva: ['equilibrada', 'ofensiva'],
      equilibrada: ['ofensiva', 'defensiva'],
      ofensiva: ['equilibrada', 'pressao_total'],
      pressao_total: ['ofensiva', 'equilibrada'],
    },
    defensiveLine: {
      baixa: ['media', 'alta'],
      media: ['alta', 'baixa'],
      alta: ['media', 'baixa'],
    },
    pressing: {
      contencao: ['padrao', 'gegenpress'],
      padrao: ['gegenpress', 'contencao'],
      gegenpress: ['padrao', 'contencao'],
    },
    passingStyle: {
      curto: ['misto', 'direto'],
      misto: ['direto', 'curto'],
      direto: ['misto', 'curto'],
    },
    tempo: {
      lento: ['padrao', 'veloz'],
      padrao: ['veloz', 'lento'],
      veloz: ['padrao', 'lento'],
    },
    width: {
      estreita: ['equilibrada', 'larga'],
      equilibrada: ['larga', 'estreita'],
      larga: ['equilibrada', 'estreita'],
    },
  };
  const pool = alternatives[target]?.[intended] || [moderateValueForAdaptation(target, intended)];
  return pool[Math.floor(rng() * pool.length) % pool.length];
}

function resolveCoachExecutionEffect(params: {
  execution: number;
  target: keyof CoachTacticalAdjustment;
  intendedValue: string;
  currentVal: string | undefined;
  isMisguided: boolean;
  seedKey: string;
  season: number;
  round: number;
  coachName: string;
}): {
  finalValue: string;
  outcome: CoachExecutionOutcome;
  note?: string;
} {
  const { execution, target, intendedValue, currentVal, isMisguided, seedKey, season, round, coachName } = params;

  // High execution competency implements the coach's tactical plan faithfully.
  if (execution >= 74) {
    return { finalValue: intendedValue, outcome: 'completa' };
  }

  // If the recommendation is already a tactical misread, keep the flawed choice coherent.
  if (isMisguided) {
    return {
      finalValue: intendedValue,
      outcome: 'completa',
      note: `${coachName} transmitiu a orientação exatamente como planejada, apesar da leitura equivocada.`,
    };
  }

  const rng = createMatchRng(deriveMatchSeed(`opp_exec:${seedKey}`, season, round));
  const roll = rng();
  const moderate = moderateValueForAdaptation(target, intendedValue);

  if (execution >= 56) {
    // Medium execution: may absorb only a partial version of demanding adjustments.
    const partialChance = clamp((74 - execution) * 0.028, 0.14, 0.48);
    if (roll < partialChance && moderate !== intendedValue) {
      return {
        finalValue: moderate,
        outcome: 'parcial',
        note: `Execução parcial: a comissão não consolidou todo o ajuste de ${target} (${intendedValue} → ${moderate}).`,
      };
    }
    return { finalValue: intendedValue, outcome: 'completa' };
  }

  // Low execution (< 56): elevated deterministic chance of imprecise or partial implementation.
  const impreciseChance = clamp((60 - execution) * 0.032, 0.35, 0.78);
  const partialChance = clamp(impreciseChance + 0.18, 0.55, 0.94);

  if (roll < impreciseChance) {
    const drifted = pickImperfectExecutionValue(target, intendedValue, rng);
    if (drifted !== intendedValue) {
      return {
        finalValue: drifted,
        outcome: 'imprecisa',
        note: `Falha de execução (${coachName}, exec. ${execution}): ajuste de ${target} saiu desalinhado (${intendedValue} → ${drifted}).`,
      };
    }
  }

  if (roll < partialChance && moderate !== intendedValue && moderate !== currentVal) {
    return {
      finalValue: moderate,
      outcome: 'parcial',
      note: `Execução parcial (${coachName}, exec. ${execution}): time aplicou apenas parte da instrução de ${target} (${intendedValue} → ${moderate}).`,
    };
  }

  return {
    finalValue: intendedValue,
    outcome: 'completa',
  };
}

function isRadicalForStyle(
  style: ClubStaffCoach['style'],
  target: keyof CoachTacticalAdjustment,
  proposed: string,
): boolean {
  if (style === 'Defesa Sólida') {
    return (
      (target === 'mentality' && (proposed === 'ofensiva' || proposed === 'pressao_total')) ||
      (target === 'defensiveLine' && proposed === 'alta') ||
      (target === 'pressing' && proposed === 'gegenpress')
    );
  }
  if (style === 'Ofensivo') {
    return (
      (target === 'mentality' && proposed === 'defensiva') ||
      (target === 'defensiveLine' && proposed === 'baixa') ||
      (target === 'pressing' && proposed === 'contencao')
    );
  }
  if (style === 'Posse & Base') {
    return (
      (target === 'passingStyle' && proposed === 'direto') ||
      (target === 'tempo' && proposed === 'veloz')
    );
  }
  return false;
}

/**
 * Interprets an opponent scouting report through the coach's competencies,
 * tactical identity, and personality traits. Respects full coach autonomy:
 * recommendations can be accepted, adapted (partially applied), or rejected.
 */
export function interpretOpponentReport(
  report: OpponentScoutReport,
  coach: ClubStaffCoach,
  options: InterpretOpponentReportOptions = {},
): CoachOpponentInterpretation {
  const enrichedCoach = ensureCoachPersonalityTraits(ensureCoachCompetencies(coach));
  const competencies = enrichedCoach.competencies!;
  const traits = enrichedCoach.personalityTraits!;
  const currentTactics = options.currentTactics || {};

  const coachId = enrichedCoach.id || `coach_${shortHash(enrichedCoach.name)}`;
  const interpretationSkill =
    competencies.perception * 0.5 +
    competencies.judgment * 0.35 +
    competencies.execution * 0.15;

  const isStrongInterpreter =
    competencies.perception >= 74 || (competencies.perception >= 68 && competencies.judgment >= 72);
  const isWeakInterpreter = competencies.perception < 58 && competencies.judgment < 60;

  // Evaluate report warnings: strong coaches spot limitations/contradictions; weak coaches can miss them
  const allWarnings = [...report.limitations, ...report.contradictions];
  const recognizedLimitations: string[] = [];
  const missedWarnings: string[] = [];

  for (const w of allWarnings) {
    const isCriticalFreshnessOrSample =
      w.includes('Nenhuma partida') || w.includes('apenas 1 partida');
    if (isStrongInterpreter || isCriticalFreshnessOrSample) {
      recognizedLimitations.push(w);
    } else if (isWeakInterpreter) {
      missedWarnings.push(w);
    } else if (competencies.perception >= 62) {
      recognizedLimitations.push(w);
    } else {
      missedWarnings.push(w);
    }
  }

  // Perceived reliability diverges from report confidence depending on coach perception
  let perceivedRank = reliabilityRank(report.confidenceLevel);
  let misreadOccurred = false;

  if (report.matchesObserved === 0) {
    perceivedRank = 0;
  } else if (isStrongInterpreter) {
    if (report.isStale || report.consistency === 'baixa') {
      perceivedRank = Math.max(0, Math.min(perceivedRank, 1));
    } else if (report.scoutQuality <= 6) {
      perceivedRank = Math.max(1, perceivedRank - 1);
    }
  } else if (isWeakInterpreter) {
    // Weak coach may overtrust stale, inconsistent or noisy scout reports
    if ((report.isStale || report.scoutQuality <= 7 || report.contradictions.length > 0) && perceivedRank < 2) {
      perceivedRank = Math.min(2, perceivedRank + 1);
      misreadOccurred = true;
    }
  }

  const perceivedReliability = levelFromRank(perceivedRank);

  let reliabilityAssessment: string;
  if (report.matchesObserved === 0) {
    reliabilityAssessment = 'Sem dados observáveis do adversário; manter convicções e observar nos primeiros minutos.';
  } else if (isStrongInterpreter && (report.isStale || report.scoutQuality <= 6 || report.consistency === 'baixa')) {
    reliabilityAssessment =
      'Relatório com sinais claros de baixa confiabilidade; usar apenas como referência secundária e priorizar leitura em tempo real.';
  } else if (perceivedReliability === 'alta') {
    reliabilityAssessment = 'Material recente, consistente e confiável para embasar ajustes específicos de preparação.';
  } else if (perceivedReliability === 'media') {
    reliabilityAssessment = 'Base útil, mas exige cautela nas apostas táticas por conter limitações de amostra ou detalhe.';
  } else {
    reliabilityAssessment = 'Confiança limitada; evitar grandes rupturas no plano de jogo baseadas apenas neste dossiê.';
  }

  const primaryThreats: string[] = [];
  const priorities: string[] = [];

  if (report.matchesObserved === 0) {
    priorities.push('Estabilidade do plano base e leitura de campo nos primeiros 15 minutos');
    const interpretationId = `oppint_${shortHash(`${report.id}:${coachId}:sem_dados`)}`;
    return {
      id: interpretationId,
      reportId: report.id,
      fixtureId: report.fixtureId,
      opponentClubId: report.opponentClubId,
      coachId,
      coachName: enrichedCoach.name,
      coachStyle: enrichedCoach.style,
      coachRating: enrichedCoach.rating,
      competencies,
      personalityTraits: traits,
      perceivedReliability: 'muito_baixa',
      reliabilityAssessment,
      recognizedLimitations,
      missedWarnings,
      primaryThreats: [],
      priorities,
      recommendations: [],
      overallDecision: 'cautela_sem_dados',
      matchdayTacticsAdjustment: {},
      decidedBy: 'coach',
      ceoOverrideAllowed: false,
      summary: `${enrichedCoach.name} manteve o plano base por ausência de observação prévia de ${report.opponentClubName}.`,
      misreadOccurred: false,
    };
  }

  // Extract perceived threats (different coaches weight threats differently)
  const allPatterns = [
    ...report.offensivePatterns,
    ...report.defensivePatterns,
    ...report.setPieceAndTransitionNotes,
  ];
  for (const kp of report.keyPlayers.slice(0, 2)) {
    primaryThreats.push(`${kp.playerName}: ${kp.summary}`);
  }
  for (const p of allPatterns) {
    if (p.category === 'transicao' || p.category === 'bola_parada' || p.category === 'ofensivo') {
      if (primaryThreats.length < 4) {
        primaryThreats.push(p.label);
      }
    }
  }

  // Draft candidate recommendations from patterns + coach reading
  interface DraftRec {
    key: string;
    title: string;
    priority: 'alta' | 'media' | 'baixa';
    target: keyof CoachTacticalAdjustment;
    proposedValue: string;
    sourcePattern: string;
    confidence: number;
    isMisguided?: boolean;
  }

  const drafts: DraftRec[] = [];
  const hasCounterThreat = allPatterns.some(
    (p) => p.category === 'transicao' && /contra-ataque|transições rápidas/i.test(p.label),
  );
  const hasStrongOffense = allPatterns.some(
    (p) => p.category === 'ofensivo' && /volume ofensivo elevado|ataque muito agressivo/i.test(p.label),
  );
  const hasWeakDefense = allPatterns.some(
    (p) => p.category === 'defensivo' && /fragilidade defensiva|desorganização crônica/i.test(p.label),
  );
  const hasSolidDefense = allPatterns.some(
    (p) => p.category === 'defensivo' && /solidez|sólida e compacta/i.test(p.label),
  );
  const hasLeftOrRightFlankThreat = allPatterns.some(
    (p) => p.category === 'ofensivo' && /lado esquerdo|lado direito/i.test(p.label),
  );
  const hasFlankVulnerability = allPatterns.some(
    (p) => p.category === 'vulnerabilidade' && /lado esquerdo|lado direito/i.test(p.label),
  );
  const hasSetPieceThreat = allPatterns.some(
    (p) => p.category === 'bola_parada' && /recorre com peso/i.test(p.label),
  );
  const hasTransitionVulnerability = allPatterns.some(
    (p) => p.category === 'vulnerabilidade' && /recomposição defensiva em transição/i.test(p.label),
  );
  const hasAnyPatternMisread = allPatterns.some((p) => p.isMisread);

  if (hasAnyPatternMisread && isStrongInterpreter) {
    priorities.push('Validar em campo padrões suspeitos do relatório antes de reagir');
  }

  if (hasCounterThreat) {
    if (isWeakInterpreter && competencies.judgment < 56) {
      // Weak coach misdiagnoses counter threat and pushes line too high
      drafts.push({
        key: 'misread_counter_line',
        title: 'Subir a última linha para abafar a saída',
        priority: 'alta',
        target: 'defensiveLine',
        proposedValue: 'alta',
        sourcePattern: 'Ameaça em transições rápidas (leitura invertida)',
        confidence: clamp(report.confidenceScore + 10, 28, 70),
        isMisguided: true,
      });
      misreadOccurred = true;
    } else {
      drafts.push({
        key: 'protect_counter_line',
        title: 'Recuar a linha defensiva contra transições',
        priority: 'alta',
        target: 'defensiveLine',
        proposedValue: 'baixa',
        sourcePattern: 'Ameaça forte em contra-ataques e transições rápidas',
        confidence: report.confidenceScore,
      });
      priorities.push('Proteger as costas da defesa contra contra-ataques');
    }
  }

  if (hasStrongOffense && !hasCounterThreat) {
    if (isWeakInterpreter && competencies.perception < 54 && traits.riskAppetite >= 55) {
      drafts.push({
        key: 'misread_attack_mentality',
        title: 'Trocar franca ofensiva contra ataque forte',
        priority: 'alta',
        target: 'mentality',
        proposedValue: 'pressao_total',
        sourcePattern: 'Volume ofensivo elevado (risco subestimado)',
        confidence: clamp(report.confidenceScore, 30, 68),
        isMisguided: true,
      });
      misreadOccurred = true;
    } else {
      drafts.push({
        key: 'contain_strong_attack',
        title: 'Reduzir exposição defensiva no bloco inicial',
        priority: options.isHome ? 'media' : 'alta',
        target: 'mentality',
        proposedValue: enrichedCoach.style === 'Defesa Sólida' ? 'defensiva' : 'equilibrada',
        sourcePattern: 'Volume ofensivo elevado e presença na área',
        confidence: report.confidenceScore,
      });
      priorities.push('Compactar setores para reduzir xG concedido');
    }
  }

  if (hasWeakDefense) {
    drafts.push({
      key: 'exploit_weak_defense',
      title: 'Aumentar agressividade ofensiva sobre defesa exposta',
      priority: 'alta',
      target: 'mentality',
      proposedValue:
        traits.riskAppetite >= 62 ? 'pressao_total' : 'ofensiva',
      sourcePattern: 'Fragilidade defensiva e exposição da última linha',
      confidence: report.confidenceScore,
    });
    priorities.push('Explorar vulnerabilidade da última linha adversária');
  } else if (hasSolidDefense) {
    drafts.push({
      key: 'break_compact_block',
      title: 'Trabalhar circulação paciente para abrir bloco compacto',
      priority: 'media',
      target: 'passingStyle',
      proposedValue: 'curto',
      sourcePattern: 'Organização defensiva sólida e compacta',
      confidence: report.confidenceScore,
    });
    priorities.push('Paciência na circulação para desmontar bloco baixo');
  }

  if (hasTransitionVulnerability) {
    drafts.push({
      key: 'speed_transition',
      title: 'Acelerar ritmo para explorar recomposição lenta',
      priority: 'media',
      target: 'tempo',
      proposedValue: 'veloz',
      sourcePattern: 'Vulnerável à recomposição defensiva em transição',
      confidence: report.confidenceScore,
    });
    priorities.push('Transições verticais rápidas após retomada');
  }

  if (hasFlankVulnerability) {
    drafts.push({
      key: 'exploit_flanks',
      title: 'Ampliar amplitude ofensiva pelos corredores',
      priority: 'media',
      target: 'width',
      proposedValue: 'larga',
      sourcePattern: 'Espaços cedidos pelos lados do campo',
      confidence: report.confidenceScore,
    });
  } else if (hasLeftOrRightFlankThreat) {
    drafts.push({
      key: 'compact_flanks',
      title: 'Fechar corredores internos e reforçar ajuda lateral',
      priority: 'media',
      target: 'width',
      proposedValue: 'estreita',
      sourcePattern: 'Concentração ofensiva pelos corredores laterais',
      confidence: report.confidenceScore,
    });
  }

  if (hasSetPieceThreat) {
    priorities.push('Disciplina próxima à área e atenção redobrada em escanteios');
    if (!drafts.some((d) => d.target === 'pressing')) {
      drafts.push({
        key: 'avoid_fouls_pressing',
        title: 'Controlar pressão para evitar faltas perto da área',
        priority: 'baixa',
        target: 'pressing',
        proposedValue: 'contencao',
        sourcePattern: 'Peso ofensivo em bola parada e escanteios',
        confidence: clamp(report.confidenceScore - 4, 15, 92),
      });
    }
  }

  // Fallback when report observed matches but had no sharp polar patterns
  if (drafts.length === 0) {
    drafts.push({
      key: 'balanced_press',
      title: 'Manter marcação equilibrada e leitura progressiva',
      priority: 'baixa',
      target: 'pressing',
      proposedValue: enrichedCoach.style === 'Ofensivo' ? 'gegenpress' : 'padrao',
      sourcePattern: `Perfil observado: ${report.perceivedStyle}`,
      confidence: report.confidenceScore,
    });
    priorities.push('Executar modelo equilibrado com ajustes ao vivo');
  }

  // Evaluate each recommendation autonomously using coach style, competencies & personality traits
  const recommendations: CoachOpponentRecommendation[] = [];
  const appliedTargets = new Set<keyof CoachTacticalAdjustment>();
  const matchdayTacticsAdjustment: CoachTacticalAdjustment = {};

  for (const d of drafts.slice(0, 4)) {
    if (appliedTargets.has(d.target)) continue;
    const radical = isRadicalForStyle(enrichedCoach.style, d.target, d.proposedValue);
    const moderate = moderateValueForAdaptation(d.target, d.proposedValue);
    const currentVal = currentTactics[d.target];

    let status: CoachPrepRecommendationStatus;
    let appliedValue: string | null;
    let rationale: string;

    // Strong coach discards noisy/stale/inconsistent recommendations unless risk is low
    if (
      isStrongInterpreter &&
      (report.isStale ||
        report.consistency === 'baixa' ||
        (report.scoutQuality <= 6 && !d.isMisguided && hasAnyPatternMisread))
    ) {
      if (d.priority === 'alta' && traits.adaptability >= 60 && moderate !== currentVal) {
        status = 'adaptada';
        appliedValue = moderate;
        rationale = `Relatório limitado ou volátil: ${enrichedCoach.name} adotou versão cautelosa (${moderate}) em vez de ${d.proposedValue}.`;
      } else {
        status = 'rejeitada';
        appliedValue = null;
        rationale = `${enrichedCoach.name} rejeitou a mudança por baixa confiabilidade dos dados (amostra antiga, inconsistente ou ruído de observação).`;
      }
    } else if (radical && traits.adaptability < 45) {
      status = 'rejeitada';
      appliedValue = null;
      rationale = `${enrichedCoach.name} preservou a identidade ${enrichedCoach.style} e recusou mudar ${d.target} para ${d.proposedValue}.`;
    } else if (
      (radical && traits.adaptability >= 45 && traits.adaptability < 72) ||
      (perceivedReliability === 'baixa' && d.proposedValue !== moderate) ||
      (perceivedReliability === 'media' && traits.patience >= 62 && radical)
    ) {
      status = 'adaptada';
      appliedValue = moderate;
      rationale = `${enrichedCoach.name} adaptou parcialmente a sugestão (${d.proposedValue} → ${moderate}) para equilibrar o alerta do scout com o modelo ${enrichedCoach.style}.`;
    } else if (
      perceivedReliability === 'muito_baixa' &&
      !isWeakInterpreter &&
      traits.riskAppetite < 65
    ) {
      status = 'rejeitada';
      appliedValue = null;
      rationale = `Confiança insuficiente no relatório para alterar ${d.target} antes do apito inicial.`;
    } else {
      status = 'aceita';
      appliedValue = d.proposedValue;
      rationale = d.isMisguided
        ? `${enrichedCoach.name} confiou demais na própria leitura e decidiu ajustar ${d.target} para ${d.proposedValue}.`
        : `${enrichedCoach.name} acolheu o ajuste de ${d.target} para ${d.proposedValue} com base na leitura pré-jogo.`;
    }

    let executionOutcome: CoachExecutionOutcome = 'nao_aplicada';
    let executionNote: string | undefined;
    if (appliedValue !== null) {
      const execRes = resolveCoachExecutionEffect({
        execution: competencies.execution,
        target: d.target,
        intendedValue: appliedValue,
        currentVal,
        isMisguided: Boolean(d.isMisguided),
        seedKey: `${report.id}:${coachId}:${d.key}`,
        season: report.generatedAtSeason,
        round: report.generatedAtRound,
        coachName: enrichedCoach.name,
      });
      appliedValue = execRes.finalValue;
      executionOutcome = execRes.outcome;
      executionNote = execRes.note;
      if (execRes.note) {
        rationale = `${rationale} ${execRes.note}`;
      }
      if (execRes.outcome === 'imprecisa') {
        misreadOccurred = true;
      }
    }

    if (appliedValue && appliedValue !== currentVal) {
      appliedTargets.add(d.target);
      (matchdayTacticsAdjustment as Record<string, string>)[d.target] = appliedValue;
    }

    recommendations.push({
      id: `opprec_${shortHash(`${report.id}:${coachId}:${d.key}`)}`,
      title: d.title,
      priority: d.priority,
      target: d.target,
      proposedValue: d.proposedValue,
      appliedValue,
      status,
      coachRationale: rationale,
      sourcePattern: d.sourcePattern,
      confidence: clamp(
        Math.round(d.confidence * (0.65 + (interpretationSkill / 100) * 0.35)),
        15,
        96,
      ),
      isMisguided: d.isMisguided,
      executionOutcome,
      executionNote,
    });
  }

  const executionQuality: 'alta' | 'media' | 'baixa' =
    competencies.execution >= 74 ? 'alta' : competencies.execution >= 56 ? 'media' : 'baixa';

  const acceptedCount = recommendations.filter((r) => r.status === 'aceita').length;
  const adaptedCount = recommendations.filter((r) => r.status === 'adaptada').length;
  const rejectedCount = recommendations.filter((r) => r.status === 'rejeitada').length;

  let overallDecision: CoachOpponentOverallDecision;
  if (acceptedCount > 0 && rejectedCount === 0 && adaptedCount === 0) {
    overallDecision = 'aplicar_plano';
  } else if (acceptedCount > 0 || adaptedCount > 0) {
    overallDecision = 'ajustes_parciais';
  } else {
    overallDecision = 'manter_base';
  }

  const summary = `${enrichedCoach.name} (${enrichedCoach.style}) avaliou o relatório de ${report.opponentClubName} como confiabilidade ${perceivedReliability.replace('_', ' ')}: ${acceptedCount} aceita(s), ${adaptedCount} adaptada(s), ${rejectedCount} rejeitada(s). Decisão autônoma do treinador.`;

  return {
    id: `oppint_${shortHash(`${report.id}:${coachId}:${overallDecision}:${recommendations.length}`)}`,
    reportId: report.id,
    fixtureId: report.fixtureId,
    opponentClubId: report.opponentClubId,
    coachId,
    coachName: enrichedCoach.name,
    coachStyle: enrichedCoach.style,
    coachRating: enrichedCoach.rating,
    competencies,
    personalityTraits: traits,
    perceivedReliability,
    reliabilityAssessment,
    recognizedLimitations,
    missedWarnings,
    primaryThreats,
    priorities: priorities.length > 0 ? priorities : ['Manter organização coletiva base'],
    recommendations,
    overallDecision,
    matchdayTacticsAdjustment,
    decidedBy: 'coach',
    ceoOverrideAllowed: false,
    summary,
    misreadOccurred,
    executionQuality,
  };
}

/**
 * Pure helper that applies ONLY the coach's autonomously approved tactical adjustments
 * onto a cloned matchday TacticsConfig. Never mutates baseTactics and never adds buffs.
 */
export function applyCoachOpponentPreparationToTactics(
  baseTactics: TacticsConfig,
  interpretation: CoachOpponentInterpretation | null | undefined,
): { tactics: TacticsConfig; appliedChanges: CoachTacticalAdjustment } {
  if (!interpretation) {
    return { tactics: baseTactics, appliedChanges: {} };
  }
  const adj = interpretation.matchdayTacticsAdjustment || {};
  const applied: CoachTacticalAdjustment = {};
  const next: TacticsConfig = { ...baseTactics };

  if (adj.mentality && VALID_MENTALITIES.has(adj.mentality) && adj.mentality !== baseTactics.mentality) {
    next.mentality = adj.mentality;
    applied.mentality = adj.mentality;
  }
  if (
    adj.defensiveLine &&
    VALID_DEFENSIVE_LINES.has(adj.defensiveLine) &&
    adj.defensiveLine !== baseTactics.defensiveLine
  ) {
    next.defensiveLine = adj.defensiveLine;
    applied.defensiveLine = adj.defensiveLine;
  }
  if (adj.pressing && VALID_PRESSING.has(adj.pressing) && adj.pressing !== baseTactics.pressing) {
    next.pressing = adj.pressing;
    applied.pressing = adj.pressing;
  }
  if (
    adj.passingStyle &&
    VALID_PASSING.has(adj.passingStyle) &&
    adj.passingStyle !== baseTactics.passingStyle
  ) {
    next.passingStyle = adj.passingStyle;
    applied.passingStyle = adj.passingStyle;
  }
  if (adj.tempo && VALID_TEMPO.has(adj.tempo) && adj.tempo !== baseTactics.tempo) {
    next.tempo = adj.tempo;
    applied.tempo = adj.tempo;
  }
  if (adj.width && VALID_WIDTH.has(adj.width) && adj.width !== baseTactics.width) {
    next.width = adj.width;
    applied.width = adj.width;
  }

  return { tactics: Object.keys(applied).length > 0 ? next : baseTactics, appliedChanges: applied };
}

/**
 * Finds the user's next unplayed fixture (or specific fixtureId) and produces/reuses
 * the deterministic scout report and autonomous coach interpretation without mutating
 * the input state.
 */
export function prepareNextMatchOpponentIntel(
  state: GameState,
  fixtureId?: string,
): PreparedOpponentIntel | null {
  const fixture = fixtureId
    ? state.fixtures.find((f) => f.id === fixtureId)
    : [...state.fixtures]
        .filter(
          (f) =>
            !f.played &&
            (f.homeClubId === state.userClubId || f.awayClubId === state.userClubId),
        )
        .sort((a, b) => a.round - b.round || a.id.localeCompare(b.id))[0];

  if (!fixture) return null;
  const isHome = fixture.homeClubId === state.userClubId;
  const opponentClubId = isHome ? fixture.awayClubId : fixture.homeClubId;
  const reportKey = buildReportKey(state.season ?? 1, opponentClubId, fixture.round, fixture.id);

  const cachedReport = state.opponentScouting?.reports?.[reportKey];
  const cachedInterp = state.opponentScouting?.interpretations?.[reportKey];
  if (cachedReport && cachedInterp) {
    return {
      reportKey,
      report: cachedReport,
      interpretation: cachedInterp,
      reusedFromCache: true,
    };
  }

  const report = generateOpponentScoutReport(state, opponentClubId, {
    fixtureId: fixture.id,
    referenceRound: fixture.round,
  });

  const userClub = state.clubs[state.userClubId];
  const interpretation = interpretOpponentReport(report, state.owner.coach, {
    currentTactics: userClub?.tactics,
    isKnockout: Boolean(fixture.isKnockout),
    isHome,
  });

  return {
    reportKey,
    report,
    interpretation,
    reusedFromCache: false,
  };
}

export const MAX_OPPONENT_SCOUT_REPORTS = 48;
export const MAX_OPPONENT_SCOUT_INTERPRETATIONS = 48;
export const MAX_OPPONENT_APPLIED_FIXTURE_IDS = 120;

function compareReportRecency(
  aKey: string,
  a: { generatedAtSeason?: number; generatedAtRound?: number },
  bKey: string,
  b: { generatedAtSeason?: number; generatedAtRound?: number },
): number {
  const seasonDiff = (b.generatedAtSeason ?? 0) - (a.generatedAtSeason ?? 0);
  if (seasonDiff !== 0) return seasonDiff;
  const roundDiff = (b.generatedAtRound ?? 0) - (a.generatedAtRound ?? 0);
  if (roundDiff !== 0) return roundDiff;
  return aKey.localeCompare(bKey);
}

export function pruneOpponentScoutingState(
  scouting: OpponentScoutingState,
): OpponentScoutingState {
  const reportEntries = Object.entries(scouting.reports || {}).sort(([kA, rA], [kB, rB]) =>
    compareReportRecency(kA, rA, kB, rB),
  );
  const keptReports: Record<string, OpponentScoutReport> = {};
  const keptKeys = new Set<string>();
  for (const [key, rep] of reportEntries.slice(0, MAX_OPPONENT_SCOUT_REPORTS)) {
    keptReports[key] = rep;
    keptKeys.add(key);
  }

  const keptInterpretations: Record<string, CoachOpponentInterpretation> = {};
  const interpEntries = Object.entries(scouting.interpretations || {});
  for (const [key, interp] of interpEntries) {
    if (keptKeys.has(key)) {
      keptInterpretations[key] = interp;
    }
  }
  if (Object.keys(keptInterpretations).length < MAX_OPPONENT_SCOUT_INTERPRETATIONS) {
    const remainingSlots =
      MAX_OPPONENT_SCOUT_INTERPRETATIONS - Object.keys(keptInterpretations).length;
    const orphanInterps = interpEntries
      .filter(([key]) => !keptKeys.has(key))
      .sort(([kA], [kB]) => kB.localeCompare(kA))
      .slice(0, remainingSlots);
    for (const [key, interp] of orphanInterps) {
      keptInterpretations[key] = interp;
    }
  }

  // Deduplicate keeping the most recently appended fixture IDs at the tail
  const seen = new Set<string>();
  const reversedDedup: string[] = [];
  const rawApplied = Array.isArray(scouting.appliedFixtureIds) ? scouting.appliedFixtureIds : [];
  for (let i = rawApplied.length - 1; i >= 0; i--) {
    const id = rawApplied[i];
    if (typeof id !== 'string' || seen.has(id)) continue;
    seen.add(id);
    reversedDedup.push(id);
    if (reversedDedup.length >= MAX_OPPONENT_APPLIED_FIXTURE_IDS) break;
  }
  reversedDedup.reverse();

  return {
    version: 1,
    reports: keptReports,
    interpretations: keptInterpretations,
    appliedFixtureIds: reversedDedup,
  };
}

/**
 * Returns a new GameState with the prepared opponent intel persisted idempotently
 * and bounded by deterministic retention limits.
 */
export function persistOpponentIntel(
  state: GameState,
  intel: PreparedOpponentIntel,
  markFixtureApplied = false,
): GameState {
  const prev = state.opponentScouting || {
    version: 1 as const,
    reports: {},
    interpretations: {},
    appliedFixtureIds: [],
  };
  const nextApplied =
    markFixtureApplied && intel.report.fixtureId && !prev.appliedFixtureIds.includes(intel.report.fixtureId)
      ? [...prev.appliedFixtureIds, intel.report.fixtureId]
      : prev.appliedFixtureIds;

  const pruned = pruneOpponentScoutingState({
    version: 1,
    reports: {
      ...prev.reports,
      [intel.reportKey]: intel.report,
    },
    interpretations: {
      ...prev.interpretations,
      [intel.reportKey]: intel.interpretation,
    },
    appliedFixtureIds: nextApplied,
  });

  return {
    ...state,
    opponentScouting: pruned,
  };
}

/**
 * Formats opponent scouting and coach interpretation into a compact, advisory PT-BR summary
 * for staff meetings and Chefe de Olheiros context prompts. Never leaks hidden truth.
 */
export function formatOpponentIntelForStaffPrompt(
  report: OpponentScoutReport,
  interpretation?: CoachOpponentInterpretation | null,
): string {
  const parts: string[] = [
    `Adversário: ${report.opponentClubName} (${report.matchesObserved} jogo(s) obs., conf. ${report.confidenceLevel.replace('_', ' ')} ${report.confidenceScore}%)`,
    `Esquema percebido: ${report.perceivedFormation || 'não confirmado'} | Perfil: ${report.perceivedStyle}`,
  ];
  if (report.offensivePatterns.length > 0) {
    parts.push(`Ataque: ${formatPatternList(report.offensivePatterns)}`);
  }
  if (report.defensivePatterns.length > 0) {
    parts.push(`Defesa: ${formatPatternList(report.defensivePatterns)}`);
  }
  if (report.setPieceAndTransitionNotes.length > 0) {
    parts.push(`Transições/Bola parada: ${formatPatternList(report.setPieceAndTransitionNotes)}`);
  }
  if (report.keyPlayers.length > 0) {
    parts.push(`Destaques obs.: ${report.keyPlayers.map((p) => p.playerName).join(', ')}`);
  }
  if (report.limitations.length > 0) {
    parts.push(`Limitações: ${report.limitations.slice(0, 2).join(' ')}`);
  }
  if (interpretation) {
    const recSummary = interpretation.recommendations
      .slice(0, 3)
      .map((r) => `${r.target}→${r.appliedValue ?? 'mantido'} (${r.status})`)
      .join('; ');
    parts.push(
      `Avaliação autônoma do treinador (${interpretation.coachName}): conf. percebida ${interpretation.perceivedReliability.replace('_', ' ')} | ${recSummary || 'plano base mantido'}.`,
    );
  }
  return parts.join(' | ');
}

/**
 * Idempotent migration helper for legacy saves lacking `opponentScouting`.
 * Never overwrites valid existing reports, interpretations, or appliedFixtureIds,
 * while enforcing bounded deterministic retention when legacy saves exceed caps.
 */
export function migrateOpponentScoutingState(state: GameState): GameState {
  const existing = state.opponentScouting;
  // Preserve optional undefined state so fresh/legacy saves keep exact key shape until intel is generated.
  if (existing === undefined || existing === null) {
    return state;
  }
  const reportsValid = Boolean(existing.reports && typeof existing.reports === 'object');
  const interpsValid = Boolean(existing.interpretations && typeof existing.interpretations === 'object');
  const appliedValid = Array.isArray(existing.appliedFixtureIds);

  if (
    existing.version === 1 &&
    reportsValid &&
    interpsValid &&
    appliedValid &&
    Object.keys(existing.reports).length <= MAX_OPPONENT_SCOUT_REPORTS &&
    Object.keys(existing.interpretations).length <= MAX_OPPONENT_SCOUT_INTERPRETATIONS &&
    existing.appliedFixtureIds.length <= MAX_OPPONENT_APPLIED_FIXTURE_IDS
  ) {
    return state;
  }

  return {
    ...state,
    opponentScouting: pruneOpponentScoutingState({
      version: 1,
      reports: reportsValid ? { ...existing.reports } : {},
      interpretations: interpsValid ? { ...existing.interpretations } : {},
      appliedFixtureIds: appliedValid
        ? existing.appliedFixtureIds.filter((id) => typeof id === 'string')
        : [],
    }),
  };
}
