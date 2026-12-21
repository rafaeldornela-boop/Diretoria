import type {
  ClubEmployee,
  ClubStaffCoach,
  Fixture,
  GameState,
  InjuryFamily,
  InjurySeverity,
  Player,
} from '../types/game';
import {
  evaluatePlayerMedicalIntelligence,
  type AdvisoryRecommendation,
  type AssessmentConfidence,
  type MedicalAssessmentDivergence,
  type MedicalIntelligenceAssessment,
  type PerceivedConditionBand,
  type PerceivedRiskLevel,
} from '../engine/medicalIntelligenceEngine';

// ---------------------------------------------------------------------------
// Qualitative labels (zero exposure of raw fitness% or physicalProfile)
// ---------------------------------------------------------------------------

export type DisplayConditionLabel =
  | 'Excelente'
  | 'Boa'
  | 'Adequada'
  | 'Desgaste'
  | 'Sobrecarga'
  | 'Lesionado';

export type VisualSemanticTone = 'emerald' | 'sky' | 'slate' | 'amber' | 'rose' | 'indigo';

export const CONDITION_BAND_META: Record<
  PerceivedConditionBand,
  { label: DisplayConditionLabel; tone: VisualSemanticTone; shortLabel: string }
> = {
  otima: { label: 'Excelente', tone: 'emerald', shortLabel: 'Excelente' },
  adequada: { label: 'Boa', tone: 'sky', shortLabel: 'Boa' },
  desgaste_leve: { label: 'Adequada', tone: 'slate', shortLabel: 'Adequada' },
  sobrecarga: { label: 'Desgaste', tone: 'amber', shortLabel: 'Desgaste' },
  critica: { label: 'Sobrecarga', tone: 'rose', shortLabel: 'Sobrecarga' },
  lesionado: { label: 'Lesionado', tone: 'rose', shortLabel: 'Lesionado' },
};

export const INJURY_FAMILY_LABELS: Record<InjuryFamily, string> = {
  muscular: 'Muscular',
  ligament_joint: 'Articular / Ligamentar',
  contusion: 'Impacto / Contusão',
};

export const INJURY_FAMILY_SHORT_LABELS: Record<InjuryFamily, string> = {
  muscular: 'Muscular',
  ligament_joint: 'Articular',
  contusion: 'Impacto',
};

export const INJURY_SEVERITY_LABELS: Record<InjurySeverity, string> = {
  discomfort: 'Desconforto',
  monitoring: 'Monitoramento',
  incapacitating: 'Incapacitante',
  long_term: 'Longa duração',
};

export const RISK_LEVEL_LABELS: Record<PerceivedRiskLevel, string> = {
  baixo: 'Baixo',
  moderado: 'Moderado',
  elevado: 'Elevado',
  alto: 'Alto',
  confirmado: 'Confirmado',
};

export const CONFIDENCE_LABELS: Record<AssessmentConfidence, string> = {
  baixa: 'Baixa',
  media: 'Média',
  alta: 'Alta',
};

export const RECOMMENDATION_LABELS: Record<AdvisoryRecommendation, string> = {
  liberado: 'Liberado',
  observar: 'Observar',
  restringir_carga: 'Restringir carga',
  preservar: 'Preservar',
  avaliacao_dm: 'Avaliação do DM',
  tratamento_dm: 'Em tratamento',
};

export const DIVERGENCE_LEVEL_LABELS: Record<MedicalAssessmentDivergence['level'], string> = {
  alinhada: 'Alinhada',
  leve: 'Leve',
  moderada: 'Moderada',
  significativa: 'Relevante',
};

// ---------------------------------------------------------------------------
// View-model types (pure read-only UI representation)
// ---------------------------------------------------------------------------

export interface PlayerMedicalBadgeInfo {
  kind: 'none' | 'confirmed_injury' | 'confirmed_discomfort' | 'risk' | 'wear' | 'divergence';
  label: string;
  shortLabel: string;
  tone: VisualSemanticTone;
  isConfirmedFact: boolean;
  title: string;
}

export interface PlayerMedicalView {
  playerId: string;
  isExternalView: boolean;
  conditionBand: PerceivedConditionBand;
  conditionLabel: DisplayConditionLabel;
  conditionTone: VisualSemanticTone;
  medicalAssessment: MedicalIntelligenceAssessment;
  coachAssessment: MedicalIntelligenceAssessment | null;
  divergence: MedicalAssessmentDivergence | null;
  badge: PlayerMedicalBadgeInfo;
  hasConfirmedInjury: boolean;
  hasUnavailableInjury: boolean;
  needsAttention: boolean;
}

// ---------------------------------------------------------------------------
// Helpers (strictly non-mutating, legacy-safe)
// ---------------------------------------------------------------------------

export function extractSeniorFitnessCoach(
  staff: ClubEmployee[] | undefined | null,
): ClubEmployee | null {
  if (!Array.isArray(staff)) return null;
  return (
    staff.find((e) => e.role === 'Preparador Físico' || e.id === 'staff_fitness') ?? null
  );
}

export function extractClubDoctor(
  staff: ClubEmployee[] | undefined | null,
): ClubEmployee | null {
  if (!Array.isArray(staff)) return null;
  return (
    staff.find((e) => e.role === 'Médico do Clube' || e.id === 'staff_doctor') ?? null
  );
}

export function extractClubPhysio(
  staff: ClubEmployee[] | undefined | null,
): ClubEmployee | null {
  if (!Array.isArray(staff)) return null;
  return (
    staff.find((e) => e.role === 'Fisioterapeuta' || e.id === 'staff_physio') ?? null
  );
}

export function extractRecentRoundMinutesMap(params: {
  lastMatchResult?: Fixture | null;
  fixtures?: Fixture[];
  clubId: string;
  season: number;
  currentRound: number;
}): Record<string, number> {
  const { lastMatchResult, fixtures, clubId, season, currentRound } = params;
  const candidate =
    lastMatchResult &&
    (lastMatchResult.homeClubId === clubId || lastMatchResult.awayClubId === clubId)
      ? lastMatchResult
      : Array.isArray(fixtures)
        ? [...fixtures]
            .filter(
              (f) => f.played && (f.homeClubId === clubId || f.awayClubId === clubId),
            )
            .sort((a, b) => b.round - a.round)[0] ?? null
        : null;

  const map: Record<string, number> = {};
  if (
    candidate?.played &&
    candidate.report?.players &&
    candidate.report.season === season &&
    candidate.report.round >= currentRound - 1
  ) {
    for (const [pid, perf] of Object.entries(candidate.report.players)) {
      if (perf && typeof perf.minutes === 'number' && Number.isFinite(perf.minutes)) {
        map[pid] = perf.minutes;
      }
    }
  }
  return map;
}

function buildBadgeInfo(
  medical: MedicalIntelligenceAssessment,
  coach: MedicalIntelligenceAssessment | null,
  divergence: MedicalAssessmentDivergence | null,
  isExternalView: boolean,
): PlayerMedicalBadgeInfo {
  const fact = medical.confirmedInjury;

  if (fact) {
    const familyShort = INJURY_FAMILY_SHORT_LABELS[fact.family];
    if (fact.unavailableForMatch) {
      return {
        kind: 'confirmed_injury',
        label: `Lesão · ${familyShort}`,
        shortLabel: `Lesão`,
        tone: 'rose',
        isConfirmedFact: true,
        title: `Fato confirmado: ${fact.label}${fact.estimatedReturn ? ` · ${fact.estimatedReturn.label}` : ''}`,
      };
    }
    return {
      kind: 'confirmed_discomfort',
      label: `Desconforto · ${familyShort}`,
      shortLabel: `Desc.`,
      tone: 'amber',
      isConfirmedFact: true,
      title: `Fato confirmado: ${fact.label}`,
    };
  }

  if (isExternalView) {
    return {
      kind: 'none',
      label: '',
      shortLabel: '',
      tone: 'slate',
      isConfirmedFact: false,
      title: '',
    };
  }

  // Significant/moderate divergence deserves quick visual surfacing
  if (
    divergence?.hasDivergence &&
    (divergence.level === 'significativa' || divergence.level === 'moderada') &&
    medical.riskLevel !== 'alto' &&
    medical.riskLevel !== 'elevado'
  ) {
    return {
      kind: 'divergence',
      label: 'Divergência',
      shortLabel: 'Div.',
      tone: 'indigo',
      isConfirmedFact: false,
      title: `${divergence.summary} (DM: ${RECOMMENDATION_LABELS[medical.recommendation]} · Trein.: ${coach ? RECOMMENDATION_LABELS[coach.recommendation] : '—'})`,
    };
  }

  const familySig = medical.suspectedSignals.find(
    (s) => s.kind === 'recurrence_watch' || s.kind === 'family_vulnerability',
  );
  if (medical.riskLevel === 'alto' || medical.riskLevel === 'elevado') {
    const famLabel = familySig?.family ? INJURY_FAMILY_SHORT_LABELS[familySig.family] : 'Geral';
    const isRecurrence = familySig?.kind === 'recurrence_watch';
    return {
      kind: 'risk',
      label: isRecurrence ? `Recorr. · ${famLabel}` : `Risco · ${famLabel}`,
      shortLabel: isRecurrence ? 'Rec.' : 'Risco',
      tone: medical.riskLevel === 'alto' ? 'rose' : 'amber',
      isConfirmedFact: false,
      title: `Estimativa (${CONFIDENCE_LABELS[medical.confidence]} conf.): risco ${RISK_LEVEL_LABELS[medical.riskLevel].toLowerCase()}${familySig ? ` — ${familySig.label}` : ''}.`,
    };
  }

  if (medical.riskLevel === 'moderado' && medical.suspectedSignals.length > 0) {
    const sig = familySig ?? medical.suspectedSignals[0];
    const detail = sig.family ? INJURY_FAMILY_SHORT_LABELS[sig.family] : 'Desgaste';
    return {
      kind: 'wear',
      label: `Atenção · ${detail}`,
      shortLabel: 'Atenção',
      tone: 'amber',
      isConfirmedFact: false,
      title: `Estimativa (${CONFIDENCE_LABELS[medical.confidence]} conf.): ${sig.label}.`,
    };
  }

  return {
    kind: 'none',
    label: '',
    shortLabel: '',
    tone: 'slate',
    isConfirmedFact: false,
    title: '',
  };
}

export interface BuildPlayerMedicalViewParams {
  player: Player;
  clubId: string;
  season?: number;
  round?: number;
  trainingLevel?: number;
  healthParkLevel?: number;
  fitnessCoach?: Pick<ClubEmployee, 'name' | 'rating' | 'trust' | 'specialty'> | null;
  doctor?: Pick<ClubEmployee, 'name' | 'rating' | 'trust' | 'specialty'> | null;
  physio?: Pick<ClubEmployee, 'name' | 'rating' | 'trust' | 'specialty'> | null;
  coach?: Partial<ClubStaffCoach> | null;
  recentMatchMinutes?: number;
  worldSeed?: number;
  isExternalView?: boolean;
}

export function buildPlayerMedicalView(
  params: BuildPlayerMedicalViewParams,
): PlayerMedicalView {
  const isExternalView = Boolean(params.isExternalView);
  const season = Number.isFinite(params.season) ? (params.season as number) : 1;
  const round = Number.isFinite(params.round) ? (params.round as number) : 1;

  const report = evaluatePlayerMedicalIntelligence({
    player: params.player,
    season,
    round,
    clubId: params.clubId,
    trainingLevel: isExternalView ? 1 : (params.trainingLevel ?? 2),
    healthParkLevel: isExternalView ? 0 : (params.healthParkLevel ?? 0),
    fitnessCoach: isExternalView ? null : (params.fitnessCoach ?? null),
    doctor: isExternalView ? null : (params.doctor ?? null),
    physio: isExternalView ? null : (params.physio ?? null),
    coach: isExternalView ? null : (params.coach ?? null),
    recentMatchMinutes: isExternalView ? 0 : (params.recentMatchMinutes ?? 0),
    worldSeed: params.worldSeed,
  });

  const med = report.medicalAssessment;
  const coachEval = isExternalView ? null : report.coachAssessment;
  const divergence = isExternalView ? null : report.divergence;
  const meta = CONDITION_BAND_META[med.conditionBand];
  const badge = buildBadgeInfo(med, coachEval, divergence, isExternalView);

  return {
    playerId: params.player.id,
    isExternalView,
    conditionBand: med.conditionBand,
    conditionLabel: meta.label,
    conditionTone: meta.tone,
    medicalAssessment: med,
    coachAssessment: coachEval,
    divergence,
    badge,
    hasConfirmedInjury: med.confirmedInjury !== null,
    hasUnavailableInjury: Boolean(med.confirmedInjury?.unavailableForMatch),
    needsAttention: badge.kind !== 'none',
  };
}

export function buildPlayerMedicalViewFromState(
  state: GameState | undefined,
  player: Player,
  clubId: string,
  options?: { isExternalView?: boolean; trainingLevel?: number },
): PlayerMedicalView {
  if (!state) {
    return buildPlayerMedicalView({
      player,
      clubId,
      trainingLevel: options?.trainingLevel ?? 2,
      isExternalView: options?.isExternalView,
    });
  }
  const club = state.clubs[clubId];
  const isExternal = options?.isExternalView ?? clubId !== state.userClubId;
  const recentMinutesMap = isExternal
    ? {}
    : extractRecentRoundMinutesMap({
        lastMatchResult: state.lastMatchResult,
        fixtures: state.fixtures,
        clubId,
        season: state.season,
        currentRound: state.currentRound,
      });

  return buildPlayerMedicalView({
    player,
    clubId,
    season: state.season,
    round: state.currentRound,
    trainingLevel: options?.trainingLevel ?? club?.facilities?.training ?? 2,
    healthParkLevel: state.town?.projects?.healthPark ?? 0,
    fitnessCoach: extractSeniorFitnessCoach(state.owner?.staff),
    doctor: extractClubDoctor(state.owner?.staff),
    physio: extractClubPhysio(state.owner?.staff),
    coach: state.owner?.coach ?? null,
    recentMatchMinutes: recentMinutesMap[player.id] ?? 0,
    worldSeed: state.worldSeed,
    isExternalView: isExternal,
  });
}
