import type {
  DialogueChoiceIntent,
  Fixture,
  GameState,
  InjuryHistoryEntry,
  PendingBehavioralSituation,
  Player,
  PlayerMedicalPsychologyState,
  PlayerMemoryEntry,
  ReturnManagementPerception,
} from '../types/game';
import {
  hasActiveInjury,
  isPlayerUnavailableDueToInjury,
  ROUNDS_PER_SEASON_INDEX,
} from './injuryEngine';
import { clamp } from './playerIdentityEngine';
import {
  assessPlayerReturnToPlay,
  type ReturnToPlayAssessment,
} from './returnToPlayEngine';

const RECENT_HISTORY_LOOKBACK_ROUNDS = 20;
const SITUATION_COOLDOWN_ROUNDS = 4;
const MAX_MISSED_DECISIVE_IDS = 4;

export interface MedicalBehaviorCoachRelDelta {
  trust: number;
  respect: number;
  fairnessPerception: number;
  projectIdentification: number;
}

export interface MedicalBehaviorMemoryDraft extends Omit<PlayerMemoryEntry, 'id'> {
  id: string;
}

export interface MedicalBehaviorRoundResult {
  /** Undefined when the player has no active/recent medical context and is at baseline. */
  medicalPsychology?: PlayerMedicalPsychologyState;
  moraleDelta: number;
  coachRelDelta: MedicalBehaviorCoachRelDelta;
  memories: MedicalBehaviorMemoryDraft[];
  situation?: Omit<PendingBehavioralSituation, 'resolved'>;
  changed: boolean;
}

export interface QualitativeMedicalBehaviorView {
  hasConcern: boolean;
  tag: string;
  summary: string;
  urgency: 'baixa' | 'media' | 'alta';
  toneHint: 'positivo' | 'neutro' | 'cauteloso' | 'frustrado' | 'ansioso';
  perception: ReturnManagementPerception;
}

function toAbsRound(season: number, round: number): number {
  return Math.max(0, season) * ROUNDS_PER_SEASON_INDEX + Math.max(0, round);
}

function extractTraitFactors(player: Player) {
  const p = player.personality;
  const traits = player.specialTraits || [];

  const resilience = p?.resilience ?? 60;
  const composure = p?.composure ?? 62;
  const professionalism = p?.professionalism ?? 65;
  const discipline = p?.discipline ?? professionalism;
  const ambition = p?.ambition ?? 62;
  const competitiveness = p?.competitiveness ?? ambition;
  const temperament = p?.temperament ?? 62;
  const loyalty = p?.loyalty ?? 62;

  const isMentallyStrong = traits.includes('Forte mentalmente');
  const isModelPro = traits.includes('Profissional exemplar');
  const isTemperamental = traits.includes('Temperamental');
  const isAmbitiousTrait =
    traits.includes('Ambicioso') ||
    player.ambition === 'Quer ser a estrela do time' ||
    player.ambition === 'Quer jogar em um clube maior' ||
    player.ambition === 'Busca oportunidades na seleção';
  const isDecisive =
    traits.includes('Decisivo') || traits.includes('Bom em jogos decisivos');
  const isShakyInBigGames = traits.includes('Treme em grandes jogos');
  const acceptsBench = player.ambition === 'Aceita ser reserva';
  const isLoyal = traits.includes('Leal ao clube') || loyalty >= 76;

  // Derived behavioral sensitivities in [0.45, 1.55] — no new personality attributes created
  const resilienceBuffer = clamp(
    1 - (resilience - 60) * 0.011 - (isMentallyStrong ? 0.22 : 0) - (isModelPro ? 0.08 : 0),
    0.42,
    1.45,
  );

  const fearSensitivity = clamp(
    1 +
      (58 - composure) * 0.012 +
      (58 - resilience) * 0.008 +
      (isShakyInBigGames ? 0.22 : 0) -
      (isMentallyStrong ? 0.25 : 0),
    0.45,
    1.6,
  );

  const frustrationSensitivity = clamp(
    1 +
      (ambition - 60) * 0.009 +
      (competitiveness - 60) * 0.006 +
      (58 - temperament) * 0.007 +
      (isAmbitiousTrait ? 0.18 : 0) +
      (isTemperamental ? 0.2 : 0) -
      (acceptsBench ? 0.28 : 0) -
      (isModelPro ? 0.14 : 0) -
      (resilience >= 74 ? 0.18 : 0),
    0.38,
    1.6,
  );

  const anxietySensitivity = clamp(
    1 +
      (ambition - 60) * 0.01 +
      (competitiveness - 60) * 0.008 +
      (isAmbitiousTrait ? 0.22 : 0) -
      (discipline - 60) * 0.008 -
      (isModelPro ? 0.24 : 0) -
      (acceptsBench ? 0.25 : 0),
    0.35,
    1.6,
  );

  const gradualAcceptance = clamp(
    0.5 +
      (professionalism - 55) * 0.009 +
      (discipline - 55) * 0.007 +
      (isModelPro ? 0.22 : 0) +
      (isLoyal ? 0.1 : 0) -
      (isTemperamental ? 0.18 : 0) -
      (ambition >= 80 && !isModelPro ? 0.12 : 0),
    0.1,
    1.0,
  );

  return {
    resilience,
    composure,
    professionalism,
    discipline,
    ambition,
    competitiveness,
    temperament,
    loyalty,
    isMentallyStrong,
    isModelPro,
    isTemperamental,
    isAmbitiousTrait,
    isDecisive,
    isShakyInBigGames,
    acceptsBench,
    isLoyal,
    resilienceBuffer,
    fearSensitivity,
    frustrationSensitivity,
    anxietySensitivity,
    gradualAcceptance,
  };
}

export function createBaselineMedicalPsychology(
  season: number,
  round: number,
): PlayerMedicalPsychologyState {
  return {
    physicalConfidence: 100,
    reinjuryFear: 0,
    absenceFrustration: 0,
    returnAnxiety: 0,
    returnManagementPerception: 'equilibrado',
    statusTag: '',
    lastProcessedSeason: season,
    lastProcessedRound: round,
    postClearanceCleanAppearances: 0,
    reliefRoundsRemaining: 0,
  };
}

export function isBaselineMedicalPsychology(
  med?: PlayerMedicalPsychologyState | null,
): boolean {
  if (!med) return true;
  return (
    med.physicalConfidence >= 96 &&
    med.reinjuryFear <= 6 &&
    med.absenceFrustration <= 6 &&
    med.returnAnxiety <= 6 &&
    med.reliefRoundsRemaining <= 0 &&
    med.returnManagementPerception === 'equilibrado'
  );
}

export function hasActiveMedicalPsychologyConcern(player: Player): boolean {
  const med = player.behavior?.medicalPsychology;
  if (!med) return false;
  return (
    med.physicalConfidence <= 84 ||
    med.reinjuryFear >= 24 ||
    med.absenceFrustration >= 26 ||
    med.returnAnxiety >= 28 ||
    med.returnManagementPerception === 'pressionado' ||
    med.returnManagementPerception === 'esquecido'
  );
}

/**
 * Determines whether a completed fixture counts as a decisive match using only real Fixture data.
 */
export function isDecisiveFixtureForClub(
  state: GameState,
  fixture: Fixture | undefined,
  clubId: string,
): boolean {
  if (!fixture) return false;
  if (fixture.homeClubId !== clubId && fixture.awayClubId !== clubId) return false;
  if (fixture.isKnockout) return true;
  const stage = (fixture.stageName || '').toLowerCase();
  if (/final|semi|quarta|oitava|mata|playoff|decis|rep/i.test(stage)) return true;

  // Late-season league fixture in top-4/title/relegation zone
  const totalRounds = state.totalRounds || 32;
  if (!fixture.cupId && fixture.round >= Math.max(1, totalRounds - 4)) {
    const rawTable = state.standings[fixture.leagueId];
    const table = rawTable
      ? Object.values(rawTable).slice().sort((a, b) => b.points - a.points)
      : [];
    const idx = table.findIndex((s) => s.clubId === clubId);
    if (idx >= 0 && (idx <= 3 || idx >= Math.max(4, table.length - 4))) {
      return true;
    }
  }
  return false;
}

function getRecentInjuryEntries(
  player: Player,
  season: number,
  round: number,
): InjuryHistoryEntry[] {
  const nowAbs = toAbsRound(season, round);
  return (player.injuryHistory || []).filter((entry) => {
    const entrySeason = entry.clearedSeason ?? entry.season;
    const entryRound = entry.clearedRound ?? entry.round;
    const gap = nowAbs - toAbsRound(entrySeason, entryRound);
    return gap >= 0 && gap <= RECENT_HISTORY_LOOKBACK_ROUNDS;
  });
}

function deriveMedicalStatusTag(med: PlayerMedicalPsychologyState): string {
  if (med.reliefRoundsRemaining > 0 && med.physicalConfidence >= 86 && med.reinjuryFear < 25) {
    return 'Confiança recuperada pós-lesão';
  }
  if (med.returnManagementPerception === 'pressionado' && med.reinjuryFear >= 30) {
    return 'Tenso com retorno apressado';
  }
  if (med.reinjuryFear >= 48) {
    return 'Receio de nova lesão';
  }
  if (med.absenceFrustration >= 50) {
    return 'Frustrado pelo afastamento';
  }
  if (med.returnAnxiety >= 48) {
    return 'Ansioso para voltar';
  }
  if (med.physicalConfidence <= 70) {
    return 'Recuperando confiança física';
  }
  if (med.returnManagementPerception === 'respaldado' && med.reinjuryFear >= 18) {
    return 'Apoiado no retorno gradual';
  }
  if (med.reinjuryFear >= 26) {
    return 'Cauteloso com o físico';
  }
  if (med.absenceFrustration >= 28) {
    return 'Inquieto com tempo no DM';
  }
  if (med.returnAnxiety >= 30) {
    return 'Com pressa para retornar';
  }
  return '';
}

function isSituationOffCooldown(
  med: PlayerMedicalPsychologyState,
  season: number,
  round: number,
): boolean {
  if (med.lastSituationSeason == null || med.lastSituationRound == null) return true;
  const gap = toAbsRound(season, round) - toAbsRound(med.lastSituationSeason, med.lastSituationRound);
  return gap >= SITUATION_COOLDOWN_ROUNDS || gap < 0;
}

function findLatestSignificantHistoryEntry(
  player: Player,
): InjuryHistoryEntry | undefined {
  const hist = player.injuryHistory || [];
  if (hist.length === 0) return undefined;
  return hist[0];
}

/**
 * Pure, deterministic per-round evaluator translating real injury/reconditioning episodes
 * into individualized behavioral state (confidence, fear, frustration, anxiety, relief).
 *
 * Guarantees:
 * - Zero effect on players without active/recent injury history and no active state.
 * - Zero duplicated medical history (reads player.activeInjury & player.injuryHistory).
 * - Strict idempotency per episode/fixture/round.
 * - Natural decay back to baseline; never creates permanent penalties.
 */
export function evaluatePlayerMedicalBehaviorRound(input: {
  state: GameState;
  player: Player;
  completedRound: number;
  userFixture?: Fixture;
  playedMinutes: number;
  matchRating: number;
  isStarter: boolean;
  consecutiveBenchRounds: number;
  coachTrust: number;
  trainingLevel: number;
  hasFitnessCoach: boolean;
  healthParkLevel: number;
  fitnessCoachRating: number | null;
  doctorRating: number | null;
  physioRating: number | null;
  returnToPlay?: ReturnToPlayAssessment | null;
}): MedicalBehaviorRoundResult {
  const {
    state,
    player,
    completedRound,
    userFixture,
    playedMinutes,
    matchRating,
    isStarter,
    consecutiveBenchRounds,
    coachTrust,
  } = input;

  const season = state.season;
  const existing = player.behavior?.medicalPsychology;
  const activeInj = player.activeInjury;
  const unavailable = isPlayerUnavailableDueToInjury(player);
  const hasInjury = hasActiveInjury(player);
  const recentHistory = getRecentInjuryEntries(player, season, completedRound);
  const latestEntry = findLatestSignificantHistoryEntry(player);

  // Fast exit: untouched player with zero medical history/context stays strictly untouched.
  if (!existing && !hasInjury && recentHistory.length === 0) {
    return {
      medicalPsychology: undefined,
      moraleDelta: 0,
      coachRelDelta: { trust: 0, respect: 0, fairnessPerception: 0, projectIdentification: 0 },
      memories: [],
      changed: false,
    };
  }

  // Idempotency guard if already processed for the exact same season & round
  if (
    existing &&
    existing.lastProcessedSeason === season &&
    existing.lastProcessedRound === completedRound
  ) {
    return {
      medicalPsychology: existing,
      moraleDelta: 0,
      coachRelDelta: { trust: 0, respect: 0, fairnessPerception: 0, projectIdentification: 0 },
      memories: [],
      changed: false,
    };
  }

  const f = extractTraitFactors(player);
  const prev = existing ?? createBaselineMedicalPsychology(season, completedRound);
  const med: PlayerMedicalPsychologyState = {
    ...prev,
    missedDecisiveMatchIds: prev.missedDecisiveMatchIds ? [...prev.missedDecisiveMatchIds] : [],
    lastProcessedSeason: season,
    lastProcessedRound: completedRound,
  };

  let moraleDelta = 0;
  const coachRelDelta: MedicalBehaviorCoachRelDelta = {
    trust: 0,
    respect: 0,
    fairnessPerception: 0,
    projectIdentification: 0,
  };
  const memories: MedicalBehaviorMemoryDraft[] = [];
  let situation: Omit<PendingBehavioralSituation, 'resolved'> | undefined;

  if (med.reliefRoundsRemaining > 0) {
    med.reliefRoundsRemaining = Math.max(0, med.reliefRoundsRemaining - 1);
  }

  const recurrenceCount = recentHistory.filter((h) => h.isRecurrence).length;
  const recentInjuryCount = recentHistory.length;
  const isRecurrentProfile = recurrenceCount >= 1 || recentInjuryCount >= 2;
  const clubId = player.clubId || state.userClubId;

  // Determine return-to-play assessment read-only (reuse when supplied)
  const rtp =
    input.returnToPlay !== undefined
      ? input.returnToPlay
      : assessPlayerReturnToPlay({
          player,
          season,
          round: completedRound,
          trainingLevel: input.trainingLevel,
          hasFitnessCoach: input.hasFitnessCoach,
          healthParkLevel: input.healthParkLevel,
          fitnessCoachRating: input.fitnessCoachRating,
          doctorRating: input.doctorRating,
          physioRating: input.physioRating,
          recentPostClearanceAppearances: med.postClearanceCleanAppearances,
        });

  const severityWeight =
    activeInj?.severity === 'long_term'
      ? 1.5
      : activeInj?.severity === 'incapacitating'
        ? 1.0
        : activeInj?.severity === 'monitoring'
          ? 0.5
          : 0.25;

  // =========================================================================
  // 1. ACTIVE INJURY: fear, absence frustration, return anxiety, missed games
  // =========================================================================
  if (hasInjury && activeInj) {
    const episodeKey =
      activeInj.id || `act_${activeInj.family}_${activeInj.startedSeason}_${activeInj.startedRound}`;
    const isNewEpisode = med.lastInjuryEventId !== episodeKey;
    const isSerious =
      activeInj.severity === 'long_term' || activeInj.severity === 'incapacitating';
    const isLongAbsence =
      activeInj.roundsRemaining >= 3 || activeInj.initialRounds >= 3;
    const isRecurrentEpisode = Boolean(activeInj.recurrenceOfInjuryId || isRecurrentProfile);

    if (isNewEpisode) {
      med.lastInjuryEventId = episodeKey;
      med.postClearanceCleanAppearances = 0;
      med.reliefRoundsRemaining = 0;
      med.returnManagementPerception = 'equilibrado';

      if (unavailable) {
        const confDrop = Math.round(
          (isSerious ? (activeInj.severity === 'long_term' ? 22 : 12) : 6) *
            (isRecurrentEpisode ? 1.3 : 1.0) *
            f.resilienceBuffer,
        );
        med.physicalConfidence = clamp(med.physicalConfidence - confDrop, 28, 100);

        if (isRecurrentEpisode) {
          const fearSpike = Math.round(
            (activeInj.recurrenceOfInjuryId ? 24 : 14) * severityWeight * f.fearSensitivity,
          );
          med.reinjuryFear = clamp(med.reinjuryFear + fearSpike, 0, 92);
          if (fearSpike >= 14 && !f.isMentallyStrong) {
            moraleDelta -= 1;
          }
          memories.push({
            id: `mem_med_inj_${episodeKey}`,
            season,
            round: completedRound,
            kind: 'saude',
            summary: `Voltou a sofrer problema físico (${activeInj.label || 'lesão'}) e demonstrou receio de novas recidivas.`,
            sentiment: 'negativo',
            impactWeight: activeInj.severity === 'long_term' ? 8 : 6,
          });
        } else if (activeInj.severity === 'long_term' || isLongAbsence) {
          const fearSpike = Math.round(12 * f.fearSensitivity);
          med.reinjuryFear = clamp(med.reinjuryFear + fearSpike, 0, 92);
          memories.push({
            id: `mem_med_inj_${episodeKey}`,
            season,
            round: completedRound,
            kind: 'saude',
            summary: `Enfrentou afastamento importante por ${activeInj.label || 'lesão'}, impactando sua confiança física temporariamente.`,
            sentiment: 'negativo',
            impactWeight: 7,
          });
        }
      }
    }

    if (unavailable) {
      // Prolonged absence frustration — buffered strongly by resilience & professionalism
      const baseFrust = isLongAbsence ? 8 : activeInj.severity === 'incapacitating' ? 4 : 1;
      const frustGain = Math.round(baseFrust * f.frustrationSensitivity);
      med.absenceFrustration = clamp(med.absenceFrustration + frustGain, 0, 92);

      // Gentle morale drag only when frustration truly accumulates (never generic for every injured athlete)
      if (med.absenceFrustration >= 42 && f.resilience < 72 && !f.isModelPro) {
        moraleDelta -= med.absenceFrustration >= 68 ? 2 : 1;
      }

      // Return anxiety rises near clearance after moderate/severe injury for ambitious/competitive players
      if (isSerious && activeInj.roundsRemaining <= 2) {
        const anxGain = Math.round((activeInj.roundsRemaining <= 1 ? 14 : 8) * f.anxietySensitivity);
        med.returnAnxiety = clamp(med.returnAnxiety + anxGain, 0, 92);
      }

      // Missed decisive match reaction
      if (
        userFixture &&
        isDecisiveFixtureForClub(state, userFixture, clubId) &&
        !med.missedDecisiveMatchIds!.includes(userFixture.id)
      ) {
        med.missedDecisiveMatchIds = [
          userFixture.id,
          ...med.missedDecisiveMatchIds!,
        ].slice(0, MAX_MISSED_DECISIVE_IDS);

        const decGain = Math.round(
          (f.isDecisive || f.isAmbitiousTrait ? 16 : 9) * f.frustrationSensitivity,
        );
        med.absenceFrustration = clamp(med.absenceFrustration + decGain, 0, 92);
        if (f.ambition >= 68 || f.isDecisive) {
          moraleDelta -= f.resilience >= 76 ? 1 : 2;
        }
        if (decGain >= 10) {
          memories.push({
            id: `mem_med_decisive_${userFixture.id}_${player.id}`,
            season,
            round: completedRound,
            kind: 'saude',
            summary: `Ficou frustrado por desfalcar o time em partida decisiva (${userFixture.stageName || userFixture.competitionName || 'jogo importante'}) devido a lesão.`,
            sentiment: 'negativo',
            impactWeight: 6,
          });
        }
      }
    } else {
      // Mild discomfort: minor awareness, no severe frustration
      med.reinjuryFear = clamp(med.reinjuryFear + (isRecurrentProfile ? Math.round(3 * f.fearSensitivity) : 0), 0, 75);
      med.absenceFrustration = Math.max(0, med.absenceFrustration - 4);
    }

    // Proactive concern situation when fear or frustration crosses threshold
    if (
      unavailable &&
      isSituationOffCooldown(med, season, completedRound) &&
      (med.reinjuryFear >= 52 || med.absenceFrustration >= 58)
    ) {
      const isFearPrimary = med.reinjuryFear >= med.absenceFrustration;
      med.lastSituationSeason = season;
      med.lastSituationRound = completedRound;
      situation = {
        id: `sit_med_${season}_${completedRound}_${player.id}`,
        targetType: 'player',
        entityId: player.id,
        entityName: player.name,
        entitySubtitle: `${player.position} · ${player.age} anos`,
        kind: 'preocupacao_saude',
        urgency: med.reinjuryFear >= 68 || med.absenceFrustration >= 72 ? 'alta' : 'media',
        headline: isFearPrimary
          ? `${player.name} demonstra receio com novas lesões`
          : `${player.name} está frustrado com o longo afastamento`,
        summary: isFearPrimary
          ? `Após episódios recentes no departamento médico, ${player.name} manifestou preocupação com o próprio físico e gostaria de conversar sobre seu retorno.`
          : `Sentindo falta de estar em campo, ${player.name} demonstrou inquietação durante o período de recuperação.`,
        createdSeason: season,
        createdRound: completedRound,
        expiresRound: state.currentRound + 3,
      };
    }
  } else {
    // =========================================================================
    // 2. CLEARED / POST-INJURY RECONDITIONING & RETURN MANAGEMENT
    // =========================================================================
    const srcInj = rtp?.sourceInjury ?? null;
    const clearedKey = srcInj?.id || latestEntry?.id;
    const isInReconditioning = Boolean(rtp && rtp.needsReconditioning);
    const isSignificantRecent = Boolean(
      srcInj && (srcInj.roundsMissed >= 2 || (srcInj.severity !== 'discomfort' && srcInj.severity !== 'monitoring') || srcInj.isRecurrence),
    );

    if (playedMinutes > 0) {
      med.postClearanceCleanAppearances += 1;
    }

    if (isInReconditioning && srcInj && rtp) {
      const wasNewClearance = Boolean(clearedKey && med.lastClearedEventId !== clearedKey);
      if (wasNewClearance) {
        med.lastClearedEventId = clearedKey;
        med.postClearanceCleanAppearances = playedMinutes > 0 ? 1 : 0;
        if (srcInj.isRecurrence || isRecurrentProfile) {
          med.reinjuryFear = clamp(
            Math.max(med.reinjuryFear, Math.round(28 * f.fearSensitivity)),
            0,
            92,
          );
        }
        if (isSignificantRecent) {
          med.returnAnxiety = clamp(
            Math.max(med.returnAnxiety, Math.round(24 * f.anxietySensitivity)),
            0,
            90,
          );
        }
      }

      const recMax = rtp.recommendedMaxMinutes;
      const wasRushed = playedMinutes > 0 && playedMinutes >= recMax + 20;
      const wasManagedGradually = playedMinutes === 0 || playedMinutes <= recMax + 10;

      if (wasRushed) {
        // Aggressive / rushed return reaction depends on personality & trust
        const insecureOrFragile =
          f.fearSensitivity >= 1.05 || srcInj.isRecurrence || coachTrust < 55;
        if (insecureOrFragile) {
          med.returnManagementPerception = 'pressionado';
          const fearBump = Math.round(14 * f.fearSensitivity);
          med.reinjuryFear = clamp(med.reinjuryFear + fearBump, 0, 92);
          med.physicalConfidence = clamp(med.physicalConfidence - Math.round(8 * f.resilienceBuffer), 28, 100);
          coachRelDelta.trust = -2;
          coachRelDelta.fairnessPerception = -2;
          moraleDelta -= 2;
          memories.push({
            id: `mem_med_rtn_${srcInj.id}_rush`,
            season,
            round: completedRound,
            kind: 'saude',
            summary: `Sentiu-se pressionado ao jogar acima do limite recomendado (${playedMinutes} min) no retorno de lesão.`,
            sentiment: 'negativo',
            impactWeight: 7,
          });
          if (isSituationOffCooldown(med, season, completedRound)) {
            med.lastSituationSeason = season;
            med.lastSituationRound = completedRound;
            situation = {
              id: `sit_rtn_${season}_${completedRound}_${player.id}`,
              targetType: 'player',
              entityId: player.id,
              entityName: player.name,
              entitySubtitle: `${player.position} · ${player.age} anos`,
              kind: 'retorno_lesao',
              urgency: 'media',
              headline: `${player.name} questiona carga no retorno pós-lesão`,
              summary: `Após atuar ${playedMinutes} minutos durante o recondicionamento, ${player.name} expressou receio de forçar antes da hora.`,
              createdSeason: season,
              createdRound: completedRound,
              expiresRound: state.currentRound + 3,
            };
          }
        } else if (matchRating >= 6.8) {
          // Ambitious/resilient player handled the vote of confidence well
          med.returnManagementPerception = 'equilibrado';
          med.returnAnxiety = Math.max(0, med.returnAnxiety - 14);
          med.physicalConfidence = clamp(med.physicalConfidence + 6, 30, 100);
          coachRelDelta.respect = 1;
          moraleDelta += 1;
        }
      } else if (wasManagedGradually) {
        // Gradual / protective management reaction depends on professionalism vs impatience
        if (f.gradualAcceptance >= 0.55 || coachTrust >= 60) {
          med.returnManagementPerception = 'respaldado';
          med.reinjuryFear = Math.max(0, med.reinjuryFear - (f.isMentallyStrong ? 7 : 5));
          med.absenceFrustration = Math.max(0, med.absenceFrustration - 6);
          med.returnAnxiety = Math.max(0, med.returnAnxiety - 6);
          med.physicalConfidence = clamp(med.physicalConfidence + 5, 30, 100);
          coachRelDelta.trust = 1;
          coachRelDelta.respect = 1;
          if (wasNewClearance && isSignificantRecent) {
            memories.push({
              id: `mem_med_rtn_${srcInj.id}_care`,
              season,
              round: completedRound,
              kind: 'saude',
              summary: `Valorizou o cuidado do clube e do treinador na condução gradual do seu retorno após lesão.`,
              sentiment: 'positivo',
              impactWeight: 6,
            });
          }
        } else {
          // Very ambitious / low-trust / low-discipline athlete grows impatient with gradual cap
          med.returnAnxiety = clamp(med.returnAnxiety + Math.round(7 * f.anxietySensitivity), 0, 90);
          med.absenceFrustration = clamp(med.absenceFrustration + 4, 0, 90);
          if (isSituationOffCooldown(med, season, completedRound) && med.returnAnxiety >= 52) {
            med.lastSituationSeason = season;
            med.lastSituationRound = completedRound;
            situation = {
              id: `sit_rtn_anx_${season}_${completedRound}_${player.id}`,
              targetType: 'player',
              entityId: player.id,
              entityName: player.name,
              entitySubtitle: `${player.position} · ${player.age} anos`,
              kind: 'retorno_lesao',
              urgency: 'media',
              headline: `${player.name} quer acelerar o retorno ao time`,
              summary: `Já liberado pelo DM, ${player.name} demonstrou ansiedade para receber mais minutos do que o plano gradual recomenda.`,
              createdSeason: season,
              createdRound: completedRound,
              expiresRound: state.currentRound + 3,
            };
          }
        }
      }
    } else {
      // Fully cleared (no active injury, no ongoing reconditioning):
      // Rebuild physical confidence & naturally decay residual fear, frustration, anxiety.
      const cleanMatchBoost = playedMinutes > 0 ? 7 : 0;
      const confRecover = Math.round(
        (5 + cleanMatchBoost + (f.resilience >= 72 ? 3 : 0)) / Math.max(0.75, f.resilienceBuffer),
      );
      med.physicalConfidence = clamp(med.physicalConfidence + confRecover, 28, 100);
      med.reinjuryFear = Math.max(0, med.reinjuryFear - (playedMinutes > 0 ? 9 : 5));
      med.absenceFrustration = Math.max(0, med.absenceFrustration - (playedMinutes > 0 ? 11 : 6));
      med.returnAnxiety = Math.max(0, med.returnAnxiety - (playedMinutes > 0 ? 12 : 7));

      // Ignored after full clearance following major injury
      if (
        !isStarter &&
        consecutiveBenchRounds >= 3 &&
        (f.ambition >= 64 || f.isAmbitiousTrait) &&
        recentHistory.some((h) => h.roundsMissed >= 3)
      ) {
        med.returnManagementPerception = 'esquecido';
      } else if (med.returnManagementPerception !== 'respaldado' || med.reinjuryFear < 12) {
        if (med.reinjuryFear < 12 && med.absenceFrustration < 12 && med.returnAnxiety < 12) {
          med.returnManagementPerception = 'equilibrado';
        }
      }

      // One-shot relief and satisfaction after successful full recovery
      const reliefCandidate =
        latestEntry &&
        (latestEntry.roundsMissed >= 2 ||
          latestEntry.severity === 'incapacitating' ||
          latestEntry.severity === 'long_term' ||
          latestEntry.isRecurrence)
          ? latestEntry
          : null;
      if (
        reliefCandidate &&
        med.lastReliefEventId !== reliefCandidate.id &&
        (med.postClearanceCleanAppearances >= 2 ||
          (med.physicalConfidence >= 86 && med.reinjuryFear <= 20))
      ) {
        med.lastReliefEventId = reliefCandidate.id;
        med.reliefRoundsRemaining = 2;
        med.physicalConfidence = clamp(med.physicalConfidence + 8, 30, 100);
        med.reinjuryFear = Math.max(0, med.reinjuryFear - 10);
        med.absenceFrustration = Math.max(0, med.absenceFrustration - 12);
        med.returnAnxiety = Math.max(0, med.returnAnxiety - 12);
        moraleDelta += 2;
        if (med.returnManagementPerception === 'respaldado' || coachTrust >= 60) {
          coachRelDelta.trust = 1;
          coachRelDelta.projectIdentification = 1;
        }
        memories.push({
          id: `mem_med_relief_${reliefCandidate.id}`,
          season,
          round: completedRound,
          kind: 'saude',
          summary: `Alívio e satisfação após completar recuperação da lesão (${reliefCandidate.label}) e voltar a sentir confiança no próprio físico.`,
          sentiment: 'positivo',
          impactWeight: 6,
        });
      }
    }
  }

  // Clamp total per-round deltas strictly so health behavior stays balanced and gradual
  moraleDelta = clamp(moraleDelta, -4, 4);
  coachRelDelta.trust = clamp(coachRelDelta.trust, -3, 3);
  coachRelDelta.respect = clamp(coachRelDelta.respect, -3, 3);
  coachRelDelta.fairnessPerception = clamp(coachRelDelta.fairnessPerception, -3, 3);
  coachRelDelta.projectIdentification = clamp(coachRelDelta.projectIdentification, -2, 2);

  med.statusTag = deriveMedicalStatusTag(med);

  const changed =
    !existing ||
    existing.physicalConfidence !== med.physicalConfidence ||
    existing.reinjuryFear !== med.reinjuryFear ||
    existing.absenceFrustration !== med.absenceFrustration ||
    existing.returnAnxiety !== med.returnAnxiety ||
    existing.returnManagementPerception !== med.returnManagementPerception ||
    existing.statusTag !== med.statusTag ||
    existing.reliefRoundsRemaining !== med.reliefRoundsRemaining ||
    existing.postClearanceCleanAppearances !== med.postClearanceCleanAppearances ||
    existing.lastInjuryEventId !== med.lastInjuryEventId ||
    existing.lastClearedEventId !== med.lastClearedEventId ||
    existing.lastReliefEventId !== med.lastReliefEventId ||
    memories.length > 0 ||
    Boolean(situation);

  return {
    medicalPsychology: isBaselineMedicalPsychology(med) && !hasInjury ? undefined : med,
    moraleDelta,
    coachRelDelta,
    memories,
    situation,
    changed,
  };
}

/**
 * Adjusts transient health-related psychology after a player conversation intent.
 * Called strictly inside engine-owned dialogue handlers (never directly from free-form AI text).
 */
export function applyMedicalDialogueIntentAdjustment(
  player: Player,
  intent: DialogueChoiceIntent | 'positiva' | 'negativa',
): PlayerMedicalPsychologyState | undefined {
  const med = player.behavior?.medicalPsychology;
  if (!med) return undefined;

  const f = extractTraitFactors(player);
  const next: PlayerMedicalPsychologyState = { ...med };

  if (intent === 'compreensao' || intent === 'elogiar' || intent === 'positiva') {
    next.reinjuryFear = Math.max(0, next.reinjuryFear - Math.round(9 * Math.max(0.7, f.gradualAcceptance)));
    next.absenceFrustration = Math.max(0, next.absenceFrustration - 10);
    next.returnAnxiety = Math.max(0, next.returnAnxiety - 7);
    next.physicalConfidence = clamp(next.physicalConfidence + 5, 28, 100);
    if (next.returnManagementPerception !== 'pressionado') {
      next.returnManagementPerception = 'respaldado';
    }
  } else if (intent === 'explicar_decisao' || intent === 'negociar_solucao') {
    next.returnAnxiety = Math.max(0, next.returnAnxiety - 10);
    next.absenceFrustration = Math.max(0, next.absenceFrustration - 6);
    next.reinjuryFear = Math.max(0, next.reinjuryFear - 4);
    if (f.gradualAcceptance >= 0.55) {
      next.returnManagementPerception = 'respaldado';
    }
  } else if (intent === 'profissionalismo' || intent === 'negativa') {
    if (f.isModelPro && intent === 'profissionalismo') {
      next.absenceFrustration = Math.max(0, next.absenceFrustration - 4);
    } else {
      next.absenceFrustration = clamp(next.absenceFrustration + 6, 0, 95);
      next.reinjuryFear = clamp(next.reinjuryFear + 5, 0, 95);
    }
  }

  next.statusTag = deriveMedicalStatusTag(next);
  return next;
}

/**
 * Qualitative PT-BR summary of a player's health-related behavioral state.
 * Never exposes hidden physicalProfile numbers or internal numerical scales.
 */
export function describePlayerMedicalBehaviorQualitative(
  player: Player,
): QualitativeMedicalBehaviorView {
  const med = player.behavior?.medicalPsychology;
  if (!med) {
    return {
      hasConcern: false,
      tag: '',
      summary: '',
      urgency: 'baixa',
      toneHint: 'neutro',
      perception: 'equilibrado',
    };
  }

  const tag = med.statusTag || deriveMedicalStatusTag(med);
  const perception = med.returnManagementPerception;

  if (med.reliefRoundsRemaining > 0 && med.physicalConfidence >= 86 && med.reinjuryFear < 25) {
    return {
      hasConcern: false,
      tag: tag || 'Confiança recuperada pós-lesão',
      summary: 'Sente alívio após a recuperação e voltou a atuar com confiança na própria condição física.',
      urgency: 'baixa',
      toneHint: 'positivo',
      perception,
    };
  }

  const parts: string[] = [];
  if (med.returnManagementPerception === 'pressionado' && med.reinjuryFear >= 28) {
    parts.push('demonstra desconforto com a sensação de retorno apressado');
  } else if (med.returnManagementPerception === 'esquecido') {
    parts.push('sente-se deixado de lado após a liberação médica');
  }
  if (med.reinjuryFear >= 48) {
    parts.push('demonstra receio acentuado de sofrer nova lesão');
  } else if (med.reinjuryFear >= 26) {
    parts.push('mantém cautela ao forçar o físico');
  }
  if (med.absenceFrustration >= 50) {
    parts.push('mostra frustração relevante pelo afastamento prolongado');
  } else if (med.absenceFrustration >= 28) {
    parts.push('está inquieto por ficar fora das partidas');
  }
  if (med.returnAnxiety >= 48) {
    parts.push('demonstra forte ansiedade para retomar minutos completos');
  } else if (med.returnAnxiety >= 30) {
    parts.push('quer acelerar seu retorno ao time');
  }
  if (med.physicalConfidence <= 70) {
    parts.push('ainda reconstrói confiança na própria condição física');
  }
  if (med.returnManagementPerception === 'respaldado' && parts.length > 0) {
    parts.push('mas reconhece o cuidado do clube na condução do retorno');
  }

  if (parts.length === 0) {
    return {
      hasConcern: false,
      tag: '',
      summary: '',
      urgency: 'baixa',
      toneHint: 'neutro',
      perception,
    };
  }

  const urgency: 'baixa' | 'media' | 'alta' =
    med.reinjuryFear >= 62 || med.absenceFrustration >= 65 || (med.returnManagementPerception === 'pressionado' && med.reinjuryFear >= 42)
      ? 'alta'
      : med.reinjuryFear >= 40 || med.absenceFrustration >= 42 || med.returnAnxiety >= 44
        ? 'media'
        : 'baixa';

  const toneHint: QualitativeMedicalBehaviorView['toneHint'] =
    med.reinjuryFear >= med.absenceFrustration && med.reinjuryFear >= med.returnAnxiety
      ? 'cauteloso'
      : med.absenceFrustration >= med.returnAnxiety
        ? 'frustrado'
        : 'ansioso';

  return {
    hasConcern: true,
    tag: tag || 'Atenção comportamental pós-lesão',
    summary: `No plano comportamental, ${parts.join(' e ')}.`,
    urgency,
    toneHint,
    perception,
  };
}
