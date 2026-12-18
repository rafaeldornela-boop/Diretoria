import type {
  CoachDecision,
  CoachDecisionEntropy,
  CoachDecisionRecord,
  CoachDiagnostic,
  CoachDiagnosticType,
  CoachMatchAnalysis,
  CoachMatchProfile,
  CoachMatchSnapshot,
  CoachPlayerSnapshot,
  CoachTacticalAdjustment,
  DeepReadonly,
} from '../types/coachDecision';
import type {
  ClubStaffCoach,
  DefensiveLine,
  FormationKey,
  Mentality,
  PassingStyle,
  PlayerRole,
  Position,
  PressingStyle,
  TempoStyle,
  WidthStyle,
} from '../types/game';
import { createCoachDecisionId } from './coachDecisionInfrastructure';
import { FORMATION_SLOTS, isRoleCompatibleWithPosition } from './tacticsEngine';

export interface CoachEvaluationInput {
  snapshot: DeepReadonly<CoachMatchSnapshot>;
  profile: DeepReadonly<CoachMatchProfile>;
  previousRecords: readonly DeepReadonly<CoachDecisionRecord>[];
  entropy: CoachDecisionEntropy;
}

export interface CoachJudgmentResult {
  decision: CoachDecision;
  rationale: string;
  confidence: number; // 0..1
}

export interface CoachEvaluationResult {
  analysis: CoachMatchAnalysis;
  decision: CoachDecision;
  rationale: string;
  confidence: number; // 0..1
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function safeRoll(rolls: readonly number[], idx: number, streamName = 'entropy'): number {
  if (idx < 0 || idx >= rolls.length) {
    throw new Error(
      `Insufficient deterministic rolls in ${streamName}: requested index ${idx}, available ${rolls.length}.`,
    );
  }
  const raw = rolls[idx];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new Error(
      `Invalid deterministic roll in ${streamName} at index ${idx}.`,
    );
  }
  return clamp(raw, 0, 0.999999);
}

export function getPlayerFitForPosition(
  candidate: DeepReadonly<CoachPlayerSnapshot>,
  targetPos: Position,
): number {
  if (candidate.naturalPosition === targetPos) return 1.0;
  if (candidate.secondaryPositions.includes(targetPos)) return 0.92;
  return 0;
}

function countPlayerActions(p: DeepReadonly<CoachPlayerSnapshot>): number {
  return (
    p.stats.passesAttempted +
    p.stats.shots +
    p.stats.tackles +
    p.stats.interceptions +
    p.stats.duelsWon +
    p.stats.duelsLost +
    p.stats.foulsCommitted
  );
}

function getPerceptionNoise(
  perception: number,
  roll: number,
): { detected: boolean; severityAdj: number; confidenceMult: number } {
  // High perception (>= 85): very rarely misses, sharp severity read
  // Low perception (<= 60): plausible chance to miss moderate signals, noisier confidence
  const norm = clamp((perception - 45) / 54, 0, 1); // 0..1
  const confidenceMult = 0.62 + norm * 0.36; // 0.62..0.98
  const severityAdj = (roll - 0.5) * (1 - norm) * 18;
  return { detected: true, severityAdj, confidenceMult };
}

function shouldMissDiagnostic(
  perception: number,
  rawSeverity: number,
  roll: number,
): boolean {
  if (rawSeverity >= 78) return false; // Severe obvious signals are never missed
  const norm = clamp((perception - 45) / 54, 0, 1);
  const missProb = clamp((1 - norm) * (1 - rawSeverity / 90) * 0.55, 0, 0.42);
  return roll < missProb;
}

function pickPrimaryConcern(
  diagnostics: readonly CoachDiagnostic[],
): CoachDiagnosticType | undefined {
  if (diagnostics.length === 0) return undefined;
  let best = diagnostics[0];
  let bestWeight = best.severity * (0.65 + best.confidence * 0.35);
  for (let i = 1; i < diagnostics.length; i++) {
    const d = diagnostics[i];
    const w = d.severity * (0.65 + d.confidence * 0.35);
    if (w > bestWeight) {
      bestWeight = w;
      best = d;
    }
  }
  return best.type;
}

function buildAnalysisSummary(
  diagnostics: readonly CoachDiagnostic[],
  primaryConcern: CoachDiagnosticType | undefined,
  minute: number,
): string {
  if (diagnostics.length === 0) {
    return `Aos ${minute}', equipe estável sem sinais relevantes de correção imediata.`;
  }
  const labels: Record<CoachDiagnosticType, string> = {
    fatigue: 'desgaste físico',
    individual_underperformance: 'queda de rendimento individual',
    defensive_pressure: 'pressão defensiva adversária',
    low_chance_creation: 'baixa criação ofensiva',
    attacking_inefficiency: 'ineficiência nas finalizações',
    midfield_control: 'perda de controle no meio-campo',
    disciplinary_risk: 'risco disciplinar',
    game_state: 'urgência do placar',
  };
  const primaryLabel = primaryConcern ? labels[primaryConcern] : 'ajustes pontuais';
  return `Aos ${minute}', ${diagnostics.length} sinal(is) identificado(s); prioridade em ${primaryLabel}.`;
}

/**
 * STAGE A: PERCEPTION
 * Reads only the immutable CoachMatchSnapshot, CoachMatchProfile, and pre-sampled entropy.
 * Produces structured diagnostics without proposing or executing any action.
 */
export function perceiveMatchSnapshot(
  snapshot: DeepReadonly<CoachMatchSnapshot>,
  profile: DeepReadonly<CoachMatchProfile>,
  entropy: CoachDecisionEntropy,
): CoachMatchAnalysis {
  const perception = clamp(profile.competencies.perception, 1, 100);
  const { ownTeam, opponentTeam, minute, scoreDiff, deltaFromPrevious } = snapshot;
  const diagnostics: CoachDiagnostic[] = [];

  const activePlayers = ownTeam.players.filter((p) => p.onPitch && !p.sentOff);
  const activeOutfield = activePlayers.filter((p) => p.matchPosition !== 'GOL');
  const activeAvgFitness =
    activeOutfield.length > 0
      ? activeOutfield.reduce((s, p) => s + p.fitness, 0) / activeOutfield.length
      : ownTeam.averageFitness;

  // 1. Fatigue (collective and individual — strictly on-pitch players)
  {
    const roll = safeRoll(entropy.perceptionRolls, 0);
    const noise = getPerceptionNoise(perception, roll);
    const mostTired = [...activeOutfield].sort((a, b) => a.fitness - b.fitness)[0];
    const teamFatigueDrop = activeAvgFitness < 78;
    const individualTired = mostTired && mostTired.fitness < 74;
    const outlierTired =
      mostTired && activeAvgFitness - mostTired.fitness >= 8.5 && mostTired.fitness < 82;
    const highIntensityLate =
      minute >= 55 &&
      (ownTeam.tactics.pressing === 'gegenpress' || ownTeam.tactics.tempo === 'veloz') &&
      activeAvgFitness < 82;

    if (teamFatigueDrop || individualTired || outlierTired || highIntensityLate) {
      const evidence: string[] = [];
      let rawSeverity = 0;

      if (teamFatigueDrop) {
        rawSeverity = Math.max(rawSeverity, clamp((82 - activeAvgFitness) * 3.0, 22, 85));
        evidence.push(`Condição física média dos jogadores de linha em campo: ${activeAvgFitness.toFixed(1)}%.`);
      }
      if (highIntensityLate) {
        rawSeverity = Math.max(rawSeverity, 42);
        evidence.push('Intensidade alta (pressão/ritmo) acelerando desgaste coletivo.');
      }
      if (mostTired && (individualTired || outlierTired)) {
        const indSev = clamp((80 - mostTired.fitness) * 3.4, 28, 92);
        rawSeverity = Math.max(rawSeverity, indSev);
        evidence.push(
          `${mostTired.name} apresenta condição física em ${mostTired.fitness.toFixed(1)}% (média em campo: ${activeAvgFitness.toFixed(1)}%).`,
        );
      }

      if (!shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'fatigue',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.55 + rawSeverity / 220) * noise.confidenceMult, 0.25, 0.96)),
          evidence,
          affectedPlayerId: mostTired && (individualTired || outlierTired) ? mostTired.playerId : undefined,
        });
      }
    }
  }

  // 2. Individual underperformance (requires minutes, actions & context — never raw rating alone)
  {
    const roll = safeRoll(entropy.perceptionRolls, 1);
    const noise = getPerceptionNoise(perception, roll);
    const candidate = activeOutfield
      .filter((p) => p.minutesPlayed >= 25 && countPlayerActions(p) >= 6 && p.stats.goals === 0)
      .map((p) => {
        const perfDelta = deltaFromPrevious?.playerPerformanceDeltas[p.playerId] ?? 0;
        const duelDeficit = p.stats.duelsLost - p.stats.duelsWon;
        const lowPass =
          p.stats.passesAttempted >= 8 && p.stats.passAccuracyPct < 66;
        const score =
          (6.2 - p.livePerformanceScore) * 38 +
          Math.max(0, -perfDelta) * 28 +
          Math.max(0, duelDeficit - 1) * 9 +
          (lowPass ? 14 : 0) +
          (p.positionalCompatibility < 0.88 ? 10 : 0);
        return { p, perfDelta, duelDeficit, lowPass, score };
      })
      .sort((a, b) => b.score - a.score)[0];

    if (candidate && candidate.score >= 30 && candidate.p.livePerformanceScore <= 6.05) {
      const evidence: string[] = [
        `${candidate.p.name} (${candidate.p.matchPosition}, ${candidate.p.minutesPlayed}') com nota momentânea ${candidate.p.livePerformanceScore.toFixed(1)} em ${countPlayerActions(candidate.p)} ações.`,
      ];
      if (candidate.perfDelta <= -0.25) {
        evidence.push(`Queda de ${Math.abs(candidate.perfDelta).toFixed(2)} na avaliação desde a leitura anterior.`);
      }
      if (candidate.duelDeficit >= 2) {
        evidence.push(`Duelos perdidos superam ganhos (${candidate.p.stats.duelsWon}/${candidate.p.stats.duelsLost}).`);
      }
      if (candidate.lowPass) {
        evidence.push(`Precisão de passes baixa (${candidate.p.stats.passAccuracyPct}%).`);
      }

      const rawSeverity = clamp(candidate.score, 24, 88);
      if (!shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'individual_underperformance',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.48 + rawSeverity / 210) * noise.confidenceMult, 0.25, 0.94)),
          evidence,
          affectedPlayerId: candidate.p.playerId,
        });
      }
    }
  }

  // 3. Defensive pressure (opponent xG, shots conceded, persistent interval surge)
  {
    const roll = safeRoll(entropy.perceptionRolls, 2);
    const noise = getPerceptionNoise(perception, roll);
    const oppXg = opponentTeam.momentaryStats.xg;
    const oppShots = opponentTeam.momentaryStats.shots;
    const oppXgDelta = deltaFromPrevious?.xgAgainstDelta ?? 0;
    const oppShotsDelta = deltaFromPrevious?.shotsAgainstDelta ?? 0;
    const highXgRate = minute >= 20 && oppXg / Math.max(15, minute) >= 0.022;
    const intervalPressure = oppXgDelta >= 0.35 || oppShotsDelta >= 3;
    const transitionRisk =
      opponentTeam.momentaryStats.counterAttacks >= 2 &&
      ownTeam.tactics.defensiveLine === 'alta';

    if (highXgRate || intervalPressure || transitionRisk) {
      const evidence: string[] = [];
      let rawSeverity = 0;

      if (highXgRate) {
        rawSeverity = Math.max(rawSeverity, clamp(oppXg * 42 + oppShots * 2.2, 26, 88));
        evidence.push(`Adversário acumula ${oppXg.toFixed(2)} xG em ${oppShots} finalizações.`);
      }
      if (intervalPressure) {
        rawSeverity = Math.max(rawSeverity, clamp(oppXgDelta * 80 + oppShotsDelta * 7, 30, 90));
        evidence.push(`Crescimento recente de pressão: +${oppXgDelta.toFixed(2)} xG e +${oppShotsDelta} chute(s) sofridos.`);
      }
      if (transitionRisk) {
        rawSeverity = Math.max(rawSeverity, 48);
        evidence.push(`Vulnerabilidade em transições (${opponentTeam.momentaryStats.counterAttacks} contra-ataques sofridos com linha alta).`);
      }

      if (!shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'defensive_pressure',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.52 + rawSeverity / 210) * noise.confidenceMult, 0.25, 0.95)),
          evidence,
        });
      }
    }
  }

  // 4. Low chance creation (never confuses low possession alone with low production!)
  {
    const roll = safeRoll(entropy.perceptionRolls, 3);
    const noise = getPerceptionNoise(perception, roll);
    const ownXg = ownTeam.momentaryStats.xg;
    const ownShots = ownTeam.momentaryStats.shots;
    const ownShotsDelta = deltaFromPrevious?.shotsForDelta ?? 0;
    const xgDelta = deltaFromPrevious?.xgForDelta ?? 0;
    const poorRate = minute >= 25 && ownShots <= Math.floor(minute / 16) && ownXg < 0.35;
    const possessionWithoutShots =
      minute >= 30 && ownTeam.momentaryStats.possessionPct >= 54 && ownXg < 0.45 && ownShots <= 4;
    const stalledInterval =
      deltaFromPrevious !== null &&
      minute >= 35 &&
      ownShotsDelta === 0 &&
      xgDelta < 0.08;

    if (poorRate || possessionWithoutShots || stalledInterval) {
      const evidence: string[] = [];
      let rawSeverity = 0;

      if (poorRate) {
        rawSeverity = Math.max(rawSeverity, clamp(68 - ownShots * 10 - ownXg * 40, 26, 78));
        evidence.push(`Produção ofensiva reduzida: ${ownShots} finalizações e ${ownXg.toFixed(2)} xG até os ${minute}'.`);
      }
      if (possessionWithoutShots) {
        rawSeverity = Math.max(rawSeverity, 54);
        evidence.push(`Posse de ${ownTeam.momentaryStats.possessionPct}% sem converter em chances (${ownXg.toFixed(2)} xG).`);
      }
      if (stalledInterval) {
        rawSeverity = Math.max(rawSeverity, 42);
        evidence.push('Nenhuma finalização produzida desde a última avaliação.');
      }

      if (!shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'low_chance_creation',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.5 + rawSeverity / 220) * noise.confidenceMult, 0.25, 0.93)),
          evidence,
        });
      }
    }
  }

  // 5. Attacking inefficiency (high xG vs goals scored mismatch)
  {
    const roll = safeRoll(entropy.perceptionRolls, 4);
    const noise = getPerceptionNoise(perception, roll);
    const ownXg = ownTeam.momentaryStats.xg;
    const goals = ownTeam.score;
    const bigMissed = ownTeam.momentaryStats.bigChancesMissed;
    const xgGap = ownXg - goals;

    if ((minute >= 25 && xgGap >= 0.75) || bigMissed >= 2) {
      const rawSeverity = clamp(xgGap * 38 + bigMissed * 14, 28, 86);
      const evidence: string[] = [
        `Descompasso entre xG (${ownXg.toFixed(2)}) e gols marcados (${goals}).`,
      ];
      if (bigMissed > 0) {
        evidence.push(`${bigMissed} chance(s) clara(s) desperdiçada(s).`);
      }

      if (!shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'attacking_inefficiency',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.54 + rawSeverity / 220) * noise.confidenceMult, 0.25, 0.94)),
          evidence,
        });
      }
    }
  }

  // 6. Midfield control (uses intervalPossessionPct when available, not raw cumulative delta!)
  {
    const roll = safeRoll(entropy.perceptionRolls, 5);
    const noise = getPerceptionNoise(perception, roll);
    const intervalPoss = deltaFromPrevious?.intervalPossessionPct ?? null;
    const passAcc = ownTeam.momentaryStats.passAccuracyPct;
    const passDelta = deltaFromPrevious?.passAccuracyPctDelta ?? 0;
    const lowIntervalPoss = intervalPoss !== null && intervalPoss <= 40;
    const poorCirculation = ownTeam.momentaryStats.passesAttempted >= 20 && passAcc < 70;
    const droppingControl =
      lowIntervalPoss || (intervalPoss !== null && intervalPoss <= 44 && passDelta <= -4);

    if (droppingControl || poorCirculation) {
      const evidence: string[] = [];
      let rawSeverity = 0;

      if (intervalPoss !== null && (lowIntervalPoss || droppingControl)) {
        rawSeverity = Math.max(rawSeverity, clamp((50 - intervalPoss) * 3.8, 28, 82));
        evidence.push(`Posse estimada no último intervalo em ${intervalPoss}%.`);
      }
      if (poorCirculation) {
        rawSeverity = Math.max(rawSeverity, clamp((76 - passAcc) * 3.5, 25, 76));
        evidence.push(`Circulação comprometida: precisão de passes em ${passAcc}%.`);
      }

      if (!shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'midfield_control',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.5 + rawSeverity / 215) * noise.confidenceMult, 0.25, 0.92)),
          evidence,
        });
      }
    }
  }

  // 7. Disciplinary risk (yellow cards + fouls committed)
  {
    const roll = safeRoll(entropy.perceptionRolls, 6);
    const noise = getPerceptionNoise(perception, roll);
    const booked = activeOutfield
      .filter((p) => p.stats.yellowCards >= 1)
      .sort((a, b) => b.stats.foulsCommitted - a.stats.foulsCommitted)[0];

    if (booked && (booked.stats.foulsCommitted >= 2 || minute >= 50)) {
      const rawSeverity = clamp(
        34 + booked.stats.foulsCommitted * 12 + (booked.matchPosition === 'VOL' || booked.matchPosition === 'ZAG' ? 12 : 0),
        30,
        82,
      );
      if (!shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'disciplinary_risk',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.62 + rawSeverity / 260) * noise.confidenceMult, 0.3, 0.96)),
          evidence: [
            `${booked.name} já possui cartão amarelo e ${booked.stats.foulsCommitted} falta(s) cometida(s).`,
          ],
          affectedPlayerId: booked.playerId,
        });
      }
    }
  }

  // 8. Game state context (minute, scoreline, knockout urgency)
  {
    const roll = safeRoll(entropy.perceptionRolls, 7);
    const noise = getPerceptionNoise(perception, roll);
    const trailingLate = scoreDiff < 0 && minute >= 55;
    const protectingLeadLate = scoreDiff > 0 && minute >= 65;
    const knockoutTieLate = snapshot.isKnockout && scoreDiff === 0 && minute >= 65;

    if (trailingLate || protectingLeadLate || knockoutTieLate) {
      let rawSeverity = 40;
      const evidence: string[] = [];

      if (trailingLate) {
        rawSeverity = clamp(45 + (minute - 50) * 1.1 + Math.abs(scoreDiff) * 10, 45, 95);
        evidence.push(`Equipe em desvantagem (${ownTeam.score}x${opponentTeam.score}) aos ${minute}'.`);
      } else if (protectingLeadLate) {
        rawSeverity = clamp(38 + (minute - 60) * 1.0 - (scoreDiff >= 2 ? 12 : 0), 30, 80);
        evidence.push(`Vantagem de ${scoreDiff} gol(s) (${ownTeam.score}x${opponentTeam.score}) na reta final (${minute}').`);
      } else {
        rawSeverity = clamp(48 + (minute - 60) * 0.9, 44, 82);
        evidence.push(`Empate em jogo eliminatório aos ${minute}'.`);
      }

      if (!shouldMissDiagnostic(perception, rawSeverity, roll)) {
        diagnostics.push({
          type: 'game_state',
          severity: Math.round(clamp(rawSeverity + noise.severityAdj, 15, 100)),
          confidence: round2(clamp((0.72 + rawSeverity / 300) * noise.confidenceMult, 0.35, 0.98)),
          evidence,
        });
      }
    }
  }

  // Plausible borderline misread for low-perception coaches (never fabricated out of thin air)
  const fpRoll = safeRoll(entropy.falsePositiveRolls, 0);
  if (
    perception <= 62 &&
    diagnostics.length === 0 &&
    minute >= 35 &&
    opponentTeam.momentaryStats.shots >= 5 &&
    fpRoll < (65 - perception) / 100
  ) {
    diagnostics.push({
      type: 'defensive_pressure',
      severity: 32,
      confidence: 0.36,
      evidence: [
        `Leitura cautelosa: adversário somou ${opponentTeam.momentaryStats.shots} finalizações até os ${minute}'.`,
      ],
    });
  }

  const primaryConcern = pickPrimaryConcern(diagnostics);
  return {
    evaluationId: snapshot.evaluationId,
    minute,
    diagnostics,
    primaryConcern,
    summary: buildAnalysisSummary(diagnostics, primaryConcern, minute),
  };
}

interface CandidateDecision {
  decision: CoachDecision;
  score: number;
  rationale: string;
  confidence: number;
  tag: string;
}

function getStyleBias(
  style: ClubStaffCoach['style'],
  tag: string,
  scoreDiff: number,
  minute: number,
): number {
  switch (style) {
    case 'Ofensivo':
      if (tag === 'mentalidade_ofensiva' || tag === 'pressao_alta' || tag === 'ritmo_veloz') {
        return scoreDiff <= 0 ? 11 : 4;
      }
      if (tag === 'mentalidade_defensiva' || tag === 'linha_baixa' || tag === 'pressao_contencao') {
        return scoreDiff > 0 && minute >= 75 ? 1 : -9;
      }
      return 0;
    case 'Defesa Sólida':
      if (tag === 'mentalidade_defensiva' || tag === 'linha_baixa' || tag === 'pressao_contencao') {
        return scoreDiff >= 0 ? 12 : -2;
      }
      if (tag === 'mentalidade_ofensiva' || tag === 'pressao_alta') {
        return scoreDiff < 0 && minute >= 65 ? 3 : -8;
      }
      return 0;
    case 'Posse & Base':
      if (tag === 'passe_curto' || tag === 'ritmo_lento' || tag === 'sub_fresh') {
        return 8;
      }
      if (tag === 'passe_direto') {
        return -7;
      }
      return 0;
    case 'Equilibrado':
      if (tag === 'no_action') return 3;
      if (tag === 'mentalidade_equilibrada' || tag === 'sub_fresh') return 5;
      return 0;
  }
}

function wasRecentlyProposed(
  previousRecords: readonly DeepReadonly<CoachDecisionRecord>[],
  decision: CoachDecision,
  currentMinute: number,
): boolean {
  for (let i = previousRecords.length - 1; i >= 0; i--) {
    const rec = previousRecords[i];
    if (decision.type === 'formation_change') {
      if (rec.decision.type === 'formation_change') {
        if (currentMinute - rec.minute <= 35) return true;
        if (rec.decision.newFormation === decision.newFormation) return true;
      }
      continue;
    }
    if (decision.type === 'role_or_position_adjustment') {
      if (
        rec.decision.type === 'role_or_position_adjustment' &&
        rec.decision.playerId === decision.playerId &&
        currentMinute - rec.minute <= 30
      ) {
        return true;
      }
      continue;
    }
    if (currentMinute - rec.minute > 25) break;
    if (rec.decision.type !== decision.type) continue;
    if (decision.type === 'tactical_adjustment' && rec.decision.type === 'tactical_adjustment') {
      const sameKeys = Object.keys(decision.changes) as (keyof CoachTacticalAdjustment)[];
      if (sameKeys.length > 0 && sameKeys.every((k) => rec.decision.type === 'tactical_adjustment' && rec.decision.changes[k] === decision.changes[k])) {
        return true;
      }
    }
    if (
      decision.type === 'substitution' &&
      rec.decision.type === 'substitution' &&
      rec.decision.outPlayerId === decision.outPlayerId
    ) {
      return true;
    }
  }
  return false;
}

interface FormationStructureProfile {
  key: FormationKey;
  defenders: number;
  midfielders: number;
  attackers: number;
  wingCover: number;
  attackBias: number;
  defenseBias: number;
  midfieldBias: number;
}

const AVAILABLE_FORMATIONS: readonly FormationKey[] = [
  '4-3-3',
  '4-2-3-1',
  '3-5-2',
  '4-4-2',
  '5-3-2',
  '4-1-4-1',
];

function describeFormation(key: FormationKey): FormationStructureProfile {
  const slots = FORMATION_SLOTS[key];
  let defenders = 0;
  let midfielders = 0;
  let attackers = 0;
  let wingCover = 0;
  for (const s of slots) {
    if (s.position === 'ZAG' || s.position === 'LD' || s.position === 'LE') defenders++;
    if (s.position === 'VOL' || s.position === 'MC' || s.position === 'MEI') midfielders++;
    if (s.position === 'ATA' || s.position === 'PE' || s.position === 'PD') attackers++;
    if (s.position === 'LD' || s.position === 'LE' || s.position === 'PE' || s.position === 'PD') {
      wingCover++;
    }
  }
  const attackBias = attackers >= 3 ? 2 : key === '3-5-2' ? 1.5 : key === '4-2-3-1' ? 1.5 : key === '4-4-2' ? 1 : 0;
  const defenseBias = key === '5-3-2' ? 3 : key === '4-1-4-1' ? 2 : key === '4-4-2' ? 1.2 : key === '4-2-3-1' ? 0.8 : 0;
  const midfieldBias = midfielders >= 3 ? 1.5 + (midfielders - 3) * 0.8 : 0.4;
  return { key, defenders, midfielders, attackers, wingCover, attackBias, defenseBias, midfieldBias };
}

function estimateFormationCompatibility(
  activePlayers: readonly DeepReadonly<CoachPlayerSnapshot>[],
  formation: FormationKey,
): number {
  const slots = FORMATION_SLOTS[formation];
  if (activePlayers.length === 0 || !slots) return 0;

  // Compute exact best match average across outfield + GK using natural/secondary positions
  const remainingSlots = new Set<number>(slots.map((s) => s.slotIndex));
  let totalFit = 0;
  const sorted = [...activePlayers].sort((a, b) => {
    const aGk = a.naturalPosition === 'GOL' ? 0 : 1;
    const bGk = b.naturalPosition === 'GOL' ? 0 : 1;
    return aGk - bGk;
  });

  for (const p of sorted) {
    let bestSlot = -1;
    let bestFit = -1;
    for (const sIdx of remainingSlots) {
      const slotPos = slots[sIdx].position;
      let fit = 0.72;
      if (p.naturalPosition === slotPos) fit = 1.0;
      else if (p.secondaryPositions.includes(slotPos)) fit = 0.92;
      else if ((p.naturalPosition === 'GOL') !== (slotPos === 'GOL')) fit = 0.45;
      else if (
        (slotPos === 'LE' && p.naturalPosition === 'LD') ||
        (slotPos === 'LD' && p.naturalPosition === 'LE') ||
        (slotPos === 'PE' && p.naturalPosition === 'PD') ||
        (slotPos === 'PD' && p.naturalPosition === 'PE') ||
        (slotPos === 'VOL' && p.naturalPosition === 'MC') ||
        (slotPos === 'MC' && p.naturalPosition === 'VOL') ||
        (slotPos === 'MC' && p.naturalPosition === 'MEI') ||
        (slotPos === 'MEI' && p.naturalPosition === 'MC') ||
        (slotPos === 'ZAG' && p.naturalPosition === 'VOL') ||
        (slotPos === 'VOL' && p.naturalPosition === 'ZAG')
      ) {
        fit = 0.88;
      }
      if (fit > bestFit) {
        bestFit = fit;
        bestSlot = sIdx;
      }
    }
    if (bestSlot >= 0) {
      remainingSlots.delete(bestSlot);
      totalFit += bestFit;
    }
  }

  return totalFit / Math.max(1, sorted.length);
}

function findBestBenchReplacement(
  outPlayer: DeepReadonly<CoachPlayerSnapshot>,
  bench: readonly DeepReadonly<CoachPlayerSnapshot>[],
  preferYouthOrFresh: boolean,
): { player: DeepReadonly<CoachPlayerSnapshot>; fit: number } | null {
  const compatible = bench
    .map((cand) => ({
      player: cand,
      fit: getPlayerFitForPosition(cand, outPlayer.matchPosition),
    }))
    .filter((entry) => entry.fit > 0);
  if (compatible.length === 0) return null;

  let best = compatible[0];
  let bestScore = -1;

  for (const entry of compatible) {
    const fitnessBonus = entry.player.fitness / 100;
    const score =
      entry.player.overall * entry.fit * (0.8 + fitnessBonus * 0.2) +
      (preferYouthOrFresh && entry.player.fitness >= 92 ? 2.5 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }

  return best;
}

/**
 * STAGE B: JUDGMENT
 * Evaluates valid candidate responses (substitution, tactical_adjustment, formation_change,
 * role_or_position_adjustment, no_action) against diagnostics, competencies.judgment, style,
 * minute, scoreline, and history.
 */
export function judgeMatchDecision(
  snapshot: DeepReadonly<CoachMatchSnapshot>,
  profile: DeepReadonly<CoachMatchProfile>,
  analysis: DeepReadonly<CoachMatchAnalysis>,
  previousRecords: readonly DeepReadonly<CoachDecisionRecord>[],
  entropy: CoachDecisionEntropy,
): CoachJudgmentResult {
  const judgment = clamp(profile.competencies.judgment, 1, 100);
  const { ownTeam, minute, scoreDiff, fixtureId, ownSide, evaluationIndex } = snapshot;
  const decisionId = createCoachDecisionId(fixtureId, ownSide, minute, evaluationIndex);

  const diagMap = new Map<CoachDiagnosticType, DeepReadonly<CoachDiagnostic>>();
  for (const d of analysis.diagnostics) {
    const prev = diagMap.get(d.type);
    if (!prev || d.severity > prev.severity) {
      diagMap.set(d.type, d);
    }
  }

  const bench = ownTeam.players.filter((p) => p.status === 'bench' && p.availableForSubstitution);
  const activeOutfield = ownTeam.players.filter(
    (p) => p.onPitch && !p.sentOff && !p.injured && p.matchPosition !== 'GOL',
  );

  const candidates: CandidateDecision[] = [];

  // Always include no_action baseline
  const maxSeverity = analysis.diagnostics.reduce((m, d) => Math.max(m, d.severity), 0);
  const noActionBase =
    analysis.diagnostics.length === 0
      ? 60
      : clamp(46 - maxSeverity * 0.42 + (minute <= 25 ? 10 : 0), 8, 52);
  candidates.push({
    decision: {
      type: 'no_action',
      decisionId,
      reason:
        analysis.diagnostics.length === 0
          ? 'Sem necessidade de intervenção: equipe cumpre o plano atual.'
          : 'Aguardar evolução do jogo antes de realizar uma mudança.',
      confidence: round2(clamp(0.55 + (noActionBase / 120) * 0.35, 0.35, 0.92)),
    },
    score: noActionBase + getStyleBias(profile.style, 'no_action', scoreDiff, minute),
    rationale:
      analysis.diagnostics.length === 0
        ? 'Análise não apontou problemas relevantes; manter estrutura atual.'
        : 'Benefício imediato de intervenção ainda não supera o risco de desorganização.',
    confidence: round2(clamp(0.55 + (noActionBase / 120) * 0.35, 0.35, 0.92)),
    tag: 'no_action',
  });

  // Substitution candidates (fatigue, underperformance, disciplinary_risk)
  if (ownTeam.substitutionsRemaining > 0 && bench.length > 0 && minute >= 40) {
    const subDiagTypes: CoachDiagnosticType[] = [
      'fatigue',
      'individual_underperformance',
      'disciplinary_risk',
    ];
    const consideredOut = new Set<string>();

    for (const type of subDiagTypes) {
      const d = diagMap.get(type);
      if (!d || !d.affectedPlayerId || consideredOut.has(d.affectedPlayerId)) continue;
      const outPlayer = activeOutfield.find((p) => p.playerId === d.affectedPlayerId);
      if (!outPlayer || outPlayer.minutesPlayed < 20) continue;

      const replacement = findBestBenchReplacement(
        outPlayer,
        bench,
        profile.style === 'Posse & Base',
      );
      if (!replacement) continue;

      consideredOut.add(outPlayer.playerId);
      const fitBonus = (replacement.fit - 0.8) * 30;
      const lateBonus = minute >= 60 ? 10 : minute >= 50 ? 3 : -8;
      const subScore =
        d.severity * 0.78 +
        fitBonus +
        lateBonus +
        getStyleBias(profile.style, 'sub_fresh', scoreDiff, minute);

      const reason =
        type === 'fatigue'
          ? `Substituição por desgaste: entra ${replacement.player.name} no lugar de ${outPlayer.name}.`
          : type === 'disciplinary_risk'
            ? `Substituição preventiva por cartão amarelo: entra ${replacement.player.name} no lugar de ${outPlayer.name}.`
            : `Substituição técnica: entra ${replacement.player.name} no lugar de ${outPlayer.name}.`;

      const decision: CoachDecision = {
        type: 'substitution',
        decisionId,
        outPlayerId: outPlayer.playerId,
        inPlayerId: replacement.player.playerId,
        targetSlotIndex: outPlayer.slotIndex ?? undefined,
        targetPosition: outPlayer.matchPosition,
        targetRole: outPlayer.assignedRole,
        reason,
        confidence: round2(clamp(d.confidence * 0.9 + (replacement.fit - 0.85) * 0.25, 0.35, 0.94)),
      };

      const repeatPenalty = wasRecentlyProposed(previousRecords, decision, minute) ? 28 : 0;
      candidates.push({
        decision,
        score: subScore - repeatPenalty,
        rationale: `${reason} (compatibilidade posicional ${(replacement.fit * 100).toFixed(0)}%)`,
        confidence: decision.confidence,
        tag: 'sub_fresh',
      });
    }
  }

  // Tactical adjustment candidates
  const tactics = ownTeam.tactics;
  const pushCandidate = (
    changes: CoachTacticalAdjustment,
    score: number,
    rationale: string,
    tag: string,
    confidence: number,
  ) => {
    const decision: CoachDecision = {
      type: 'tactical_adjustment',
      decisionId,
      changes,
      reason: rationale,
      confidence: round2(clamp(confidence, 0.3, 0.95)),
    };
    const repeatPenalty = wasRecentlyProposed(previousRecords, decision, minute) ? 30 : 0;
    candidates.push({
      decision,
      score: score + getStyleBias(profile.style, tag, scoreDiff, minute) - repeatPenalty,
      rationale,
      confidence: decision.confidence,
      tag,
    });
  };

  // Trailing or low creation -> more offensive mentality
  const gameStateDiag = diagMap.get('game_state');
  const lowCreationDiag = diagMap.get('low_chance_creation');
  const atkIneffDiag = diagMap.get('attacking_inefficiency');
  const defPressDiag = diagMap.get('defensive_pressure');
  const midDiag = diagMap.get('midfield_control');
  const fatigueDiag = diagMap.get('fatigue');

  if (
    (scoreDiff < 0 && minute >= 50) ||
    (lowCreationDiag && lowCreationDiag.severity >= 45 && scoreDiff <= 0)
  ) {
    const nextMentality: Mentality | undefined =
      tactics.mentality === 'defensiva'
        ? 'equilibrada'
        : tactics.mentality === 'equilibrada'
          ? 'ofensiva'
          : tactics.mentality === 'ofensiva' && scoreDiff < 0 && minute >= 70
            ? 'pressao_total'
            : undefined;
    if (nextMentality) {
      const base =
        Math.max(gameStateDiag?.severity ?? 0, lowCreationDiag?.severity ?? 0) * 0.72 +
        (scoreDiff < 0 ? 12 : 0) +
        (minute >= 70 ? 8 : 0);
      pushCandidate(
        { mentality: nextMentality },
        base,
        `Avançar mentalidade para "${nextMentality}" para aumentar volume ofensivo.`,
        'mentalidade_ofensiva',
        0.72,
      );
    }
  }

  // Protecting lead or heavy defensive pressure -> more defensive posture / lower line
  if (
    (defPressDiag && defPressDiag.severity >= 40) ||
    (scoreDiff > 0 && minute >= 65)
  ) {
    const nextMentality: Mentality | undefined =
      tactics.mentality === 'pressao_total'
        ? 'ofensiva'
        : tactics.mentality === 'ofensiva'
          ? 'equilibrada'
          : tactics.mentality === 'equilibrada' &&
              ((scoreDiff > 0 && minute >= 72) ||
                (scoreDiff >= 0 && (defPressDiag?.severity ?? 0) >= 55))
            ? 'defensiva'
            : undefined;
    if (nextMentality) {
      const base =
        Math.max(defPressDiag?.severity ?? 0, scoreDiff > 0 ? (gameStateDiag?.severity ?? 40) : 0) *
          0.7 +
        (scoreDiff > 0 ? 8 : 0);
      pushCandidate(
        { mentality: nextMentality },
        base,
        `Ajustar mentalidade para "${nextMentality}" para reduzir exposição defensiva.`,
        nextMentality === 'equilibrada' ? 'mentalidade_equilibrada' : 'mentalidade_defensiva',
        0.74,
      );
    }

    if (tactics.defensiveLine === 'alta' && defPressDiag && defPressDiag.severity >= 45) {
      const nextLine: DefensiveLine = 'media';
      pushCandidate(
        { defensiveLine: nextLine },
        defPressDiag.severity * 0.74 + 6,
        'Recuar linha defensiva para "media" para fechar espaços nas costas da zaga.',
        'linha_baixa',
        0.75,
      );
    } else if (tactics.defensiveLine === 'media' && defPressDiag && defPressDiag.severity >= 60) {
      const nextLine: DefensiveLine = 'baixa';
      pushCandidate(
        { defensiveLine: nextLine },
        defPressDiag.severity * 0.7 + 4,
        'Baixar linha defensiva para "baixa" para proteger a área diante da pressão.',
        'linha_baixa',
        0.72,
      );
    }
  }

  // Midfield control loss -> adjust passing style or tempo
  if (midDiag && midDiag.severity >= 40) {
    if (tactics.passingStyle !== 'curto') {
      const nextPass: PassingStyle = 'curto';
      pushCandidate(
        { passingStyle: nextPass },
        midDiag.severity * 0.72 + 4,
        'Adotar estilo de passe "curto" para retomar circulação e controle no meio-campo.',
        'passe_curto',
        0.69,
      );
    }
    if (tactics.tempo === 'veloz') {
      const nextTempo: TempoStyle = 'padrao';
      pushCandidate(
        { tempo: nextTempo },
        midDiag.severity * 0.65 + 4,
        'Reduzir ritmo para "padrao" para diminuir perdas de bola no meio.',
        'ritmo_lento',
        0.66,
      );
    }
  }

  // High collective fatigue -> lower pressing/tempo to preserve energy
  if (fatigueDiag && fatigueDiag.severity >= 45 && scoreDiff >= 0) {
    if (tactics.pressing === 'gegenpress') {
      const nextPress: PressingStyle = 'padrao';
      pushCandidate(
        { pressing: nextPress },
        fatigueDiag.severity * 0.68 + 4,
        'Reduzir pressão para "padrao" diante da queda física coletiva.',
        'pressao_contencao',
        0.7,
      );
    }
  }

  // Low creation or inefficiency -> widen or speed up play
  if (
    (lowCreationDiag && lowCreationDiag.severity >= 45) ||
    (atkIneffDiag && atkIneffDiag.severity >= 50)
  ) {
    if (tactics.width !== 'larga' && scoreDiff <= 0) {
      const nextWidth: WidthStyle = 'larga';
      pushCandidate(
        { width: nextWidth },
        Math.max(lowCreationDiag?.severity ?? 0, atkIneffDiag?.severity ?? 0) * 0.62,
        'Abrir largura para "larga" buscando atacar melhor pelos corredores.',
        'largura_larga',
        0.64,
      );
    }
    if (tactics.pressing !== 'gegenpress' && scoreDiff < 0 && minute >= 60 && (fatigueDiag?.severity ?? 0) < 55) {
      const nextPress: PressingStyle = 'gegenpress';
      pushCandidate(
        { pressing: nextPress },
        Math.max(gameStateDiag?.severity ?? 45, lowCreationDiag?.severity ?? 0) * 0.68,
        'Aumentar pressão para "gegenpress" para recuperar a bola mais perto da área.',
        'pressao_alta',
        0.67,
      );
    }
    if (tactics.passingStyle === 'curto' && scoreDiff < 0 && minute >= 72) {
      const nextPass: PassingStyle = 'direto';
      pushCandidate(
        { passingStyle: nextPass },
        (gameStateDiag?.severity ?? 50) * 0.66,
        'Acelerar com passes em estilo "direto" na reta final em busca do empate.',
        'passe_direto',
        0.62,
      );
    }
  }

  // Phase 3E.1: Structural formation_change candidates (max 5 alternative formations).
  // Deliberately avoids churning shapes early or repeatedly without strong match evidence.
  const hasStructuralTrigger =
    minute >= 35 &&
    ((scoreDiff < 0 && minute >= 50) ||
      (scoreDiff > 0 && minute >= 65) ||
      (defPressDiag !== undefined && defPressDiag.severity >= 52) ||
      (lowCreationDiag !== undefined && lowCreationDiag.severity >= 52) ||
      (midDiag !== undefined && midDiag.severity >= 50));

  if (hasStructuralTrigger) {
    const activeAll = ownTeam.players.filter((p) => p.onPitch && !p.sentOff);
    const currentProfile = describeFormation(tactics.formation);
    const wideExposure =
      defPressDiag !== undefined &&
      defPressDiag.severity >= 48 &&
      snapshot.opponentTeam.tactics.width === 'larga';

    for (const targetKey of AVAILABLE_FORMATIONS) {
      if (targetKey === tactics.formation) continue;

      const targetProfile = describeFormation(targetKey);
      const squadFit = estimateFormationCompatibility(activeAll, targetKey);
      // Do not propose a shape that severely mismatches available on-pitch players
      if (squadFit < 0.78) continue;

      let rawScore = 18;
      const reasonParts: string[] = [];

      // Trailing or low chance creation -> favor more attacking structure
      if (
        (scoreDiff < 0 && minute >= 50) ||
        (lowCreationDiag && lowCreationDiag.severity >= 52 && scoreDiff <= 0)
      ) {
        const atkGain = targetProfile.attackBias - currentProfile.attackBias;
        if (atkGain > 0) {
          rawScore += atkGain * 14 + (scoreDiff < 0 ? 12 : 4);
          reasonParts.push('mais presença ofensiva');
        } else if (atkGain < 0) {
          rawScore -= 12;
        }
      }

      // Protecting a lead or facing heavy defensive pressure -> favor defensive solidity
      if ((scoreDiff > 0 && minute >= 65) || (defPressDiag && defPressDiag.severity >= 52)) {
        const defGain = targetProfile.defenseBias - currentProfile.defenseBias;
        if (defGain > 0) {
          rawScore += defGain * 11 + (scoreDiff > 0 ? 10 : 5);
          reasonParts.push('maior proteção defensiva');
        } else if (defGain < 0 && scoreDiff > 0) {
          rawScore -= 14;
        }
      }

      // Losing midfield control -> favor midfield density
      if (midDiag && midDiag.severity >= 50) {
        const midGain = targetProfile.midfieldBias - currentProfile.midfieldBias;
        if (midGain > 0) {
          rawScore += midGain * 14 + midDiag.severity * 0.22;
          reasonParts.push('equilíbrio numérico no meio-campo');
        }
      }

      // Corridor exposure -> favor flank cover
      if (wideExposure) {
        const wingGain = targetProfile.wingCover - currentProfile.wingCover;
        if (wingGain > 0) {
          rawScore += wingGain * 8;
          reasonParts.push('melhor cobertura nos corredores');
        }
      }

      // Squad compatibility & coach preferred formation
      rawScore += (squadFit - 0.85) * 65;
      if (targetKey === profile.preferredFormation) {
        rawScore += 7;
      }

      // Style alignment (flexible preference, never a rigid rule)
      if (profile.style === 'Ofensivo') {
        rawScore += (targetProfile.attackBias - currentProfile.attackBias) * 4;
      } else if (profile.style === 'Defesa Sólida') {
        rawScore += (targetProfile.defenseBias - currentProfile.defenseBias) * 4;
      } else if (profile.style === 'Posse & Base') {
        rawScore += (targetProfile.midfieldBias - currentProfile.midfieldBias) * 4;
      }

      if (reasonParts.length === 0) continue;

      const decision: CoachDecision = {
        type: 'formation_change',
        decisionId,
        newFormation: targetKey,
        // Omit slotAssignments so matchSimulationEngine derives the globally optimal
        // DP assignment directly against live on-pitch players at execution time.
        reason: `Mudança de formação para ${targetKey} buscando ${reasonParts.join(' e ')}.`,
        confidence: round2(clamp(0.55 + (squadFit - 0.8) * 1.1, 0.4, 0.92)),
      };

      const repeatPenalty = wasRecentlyProposed(previousRecords, decision, minute) ? 45 : 0;
      const finalCandScore = rawScore - repeatPenalty;
      if (finalCandScore <= 15) continue;

      candidates.push({
        decision,
        score: finalCandScore,
        rationale: `${decision.reason} (compatibilidade estimada ${(squadFit * 100).toFixed(0)}%)`,
        confidence: decision.confidence,
        tag: 'formation_change',
      });
    }
  }

  // Phase 3E.2: Individual improvisation / role_or_position_adjustment candidates (max 3).
  // Driven strictly by real tactical need, player profile, familiarity, and history.
  const MAX_IMPROVISATION_CANDIDATES = 3;
  const needAttackRole =
    (scoreDiff < 0 && minute >= 40) ||
    (lowCreationDiag !== undefined && lowCreationDiag.severity >= 45);
  const needDefenseRole =
    (scoreDiff > 0 && minute >= 58) ||
    (defPressDiag !== undefined && defPressDiag.severity >= 45);
  const needMidfieldRole = midDiag !== undefined && midDiag.severity >= 42;

  if (needAttackRole || needDefenseRole || needMidfieldRole) {
    const improvisationCandidates: CandidateDecision[] = [];

    const getProfileRoleBonus = (
      p: DeepReadonly<CoachPlayerSnapshot>,
      role: PlayerRole,
    ): number => {
      const prof = p.playingProfile;
      if (!prof) return 0;
      if (role === 'Armador Avançado' && prof === 'Armador') return 8;
      if (role === 'Box-to-Box' && prof === 'Box-to-Box') return 8;
      if (role === 'Volante Primeiro' && (prof === 'Volante Marcador' || prof === 'Volante Construtor')) return 7;
      if (role === 'Lateral Ofensivo' && prof === 'Lateral Ofensivo') return 8;
      if (role === 'Ala Invertido' && prof === 'Lateral Defensivo') return 6;
      if (role === 'Falso 9' && (prof === 'Atacante Móvel' || prof === 'Armador')) return 7;
      if (role === 'Centroavante Fixo' && prof === 'Finalizador') return 7;
      if (role === 'Ponta Invertido' && prof === 'Ponta Driblador') return 7;
      if (role === 'Extremo Clássico' && prof === 'Ponta Velocista') return 7;
      return 0;
    };

    const getFamiliarityBonus = (
      p: DeepReadonly<CoachPlayerSnapshot>,
      targetPos: Position,
    ): number => {
      if (p.naturalPosition === targetPos) return 8;
      const explicitFam = p.positionFamiliarity?.[targetPos];
      if (typeof explicitFam === 'number') {
        return explicitFam >= 75 ? 6 : explicitFam >= 60 ? 3 : -4;
      }
      if (p.secondaryPositions.includes(targetPos)) return 5;
      return -2;
    };

    const tryPushRoleAdjust = (
      p: DeepReadonly<CoachPlayerSnapshot>,
      targetPos: Position,
      targetRole: PlayerRole,
      baseScore: number,
      reason: string,
      confidence: number,
    ) => {
      if (p.slotIndex === null || p.naturalPosition === 'GOL' || p.matchPosition === 'GOL') {
        return;
      }
      if (targetPos === 'GOL') return;
      if (!isRoleCompatibleWithPosition(targetRole, targetPos)) return;
      if (p.matchPosition === targetPos && p.assignedRole === targetRole) return;

      const decision: CoachDecision = {
        type: 'role_or_position_adjustment',
        decisionId,
        playerId: p.playerId,
        slotIndex: p.slotIndex,
        newPosition: targetPos !== p.matchPosition ? targetPos : undefined,
        newRole: targetRole,
        reason,
        confidence: round2(clamp(confidence, 0.35, 0.92)),
      };

      const styleBonus =
        profile.style === 'Ofensivo' &&
        (targetRole === 'Lateral Ofensivo' ||
          targetRole === 'Armador Avançado' ||
          targetRole === 'Ponta Invertido')
          ? 6
          : profile.style === 'Defesa Sólida' &&
              (targetRole === 'Volante Primeiro' ||
                targetRole === 'Ala Invertido' ||
                targetRole === 'Extremo Clássico')
            ? 6
            : profile.style === 'Posse & Base' &&
                (targetRole === 'Armador Avançado' ||
                  targetRole === 'Falso 9' ||
                  targetRole === 'Box-to-Box')
              ? 6
              : 0;

      const repeatPenalty = wasRecentlyProposed(previousRecords, decision, minute) ? 40 : 0;
      const score =
        baseScore +
        getProfileRoleBonus(p, targetRole) +
        getFamiliarityBonus(p, targetPos) +
        styleBonus -
        repeatPenalty;

      if (score <= 15) return;
      improvisationCandidates.push({
        decision,
        score,
        rationale: reason,
        confidence: decision.confidence,
        tag: 'role_or_position_adjustment',
      });
    };

    for (const p of activeOutfield) {
      if (p.slotIndex === null || p.minutesPlayed < 15) continue;

      if (needAttackRole) {
        if (p.matchPosition === 'VOL' && p.assignedRole === 'Volante Primeiro') {
          const canPushToMei =
            p.secondaryPositions.includes('MEI') ||
            (p.positionFamiliarity?.MEI ?? 0) >= 65;
          if (canPushToMei) {
            tryPushRoleAdjust(
              p,
              'MEI',
              'Armador Avançado',
              42 + (scoreDiff < 0 ? 8 : 2),
              `Adiantar ${p.name} de VOL para MEI (Armador Avançado) para aumentar criação.`,
              0.7,
            );
          } else {
            tryPushRoleAdjust(
              p,
              'VOL',
              'Box-to-Box',
              38 + (scoreDiff < 0 ? 6 : 2),
              `Liberar ${p.name} como Box-to-Box para apoiar o ataque sem perder presença no meio.`,
              0.68,
            );
          }
        } else if (p.matchPosition === 'MC' && p.assignedRole === 'Box-to-Box') {
          tryPushRoleAdjust(
            p,
            'MC',
            'Armador Avançado',
            37 + (lowCreationDiag?.severity ?? 0) * 0.25,
            `Ajustar função de ${p.name} para Armador Avançado em busca de passes decisivos.`,
            0.69,
          );
        } else if (p.matchPosition === 'ATA' && p.assignedRole === 'Centroavante Fixo' && lowCreationDiag && lowCreationDiag.severity >= 50) {
          tryPushRoleAdjust(
            p,
            'ATA',
            'Falso 9',
            35 + lowCreationDiag.severity * 0.28,
            `Recuar ${p.name} para função de Falso 9 para conectar o meio ao ataque.`,
            0.66,
          );
        } else if ((p.matchPosition === 'LD' || p.matchPosition === 'LE') && p.assignedRole === 'Ala Invertido') {
          tryPushRoleAdjust(
            p,
            p.matchPosition,
            'Lateral Ofensivo',
            36 + (scoreDiff < 0 ? 7 : 2),
            `Abrir ${p.name} como Lateral Ofensivo para dar profundidade pelo corredor.`,
            0.68,
          );
        }
      }

      if (needDefenseRole) {
        if ((p.matchPosition === 'LD' || p.matchPosition === 'LE') && p.assignedRole === 'Lateral Ofensivo') {
          tryPushRoleAdjust(
            p,
            p.matchPosition,
            'Ala Invertido',
            39 + (scoreDiff > 0 ? 8 : 3),
            `Recuar ${p.name} para Ala Invertido para reforçar a proteção defensiva e o meio.`,
            0.71,
          );
        } else if ((p.matchPosition === 'VOL' || p.matchPosition === 'MC') && p.assignedRole === 'Box-to-Box' && (scoreDiff > 0 || (defPressDiag?.severity ?? 0) >= 52)) {
          tryPushRoleAdjust(
            p,
            p.matchPosition,
            'Volante Primeiro',
            38 + (scoreDiff > 0 ? 7 : 4),
            `Fixar ${p.name} como Volante Primeiro para proteger a entrada da área.`,
            0.7,
          );
        } else if ((p.matchPosition === 'PE' || p.matchPosition === 'PD') && p.assignedRole === 'Ponta Invertido' && (defPressDiag?.severity ?? 0) >= 50) {
          tryPushRoleAdjust(
            p,
            p.matchPosition,
            'Extremo Clássico',
            35 + (defPressDiag?.severity ?? 0) * 0.22,
            `Ajustar ${p.name} como Extremo Clássico para recompor o corredor lateral.`,
            0.65,
          );
        }
      }

      if (needMidfieldRole) {
        if (p.matchPosition === 'MC' && p.assignedRole === 'Volante Primeiro') {
          tryPushRoleAdjust(
            p,
            'MC',
            'Box-to-Box',
            36 + (midDiag?.severity ?? 0) * 0.25,
            `Dar mobilidade a ${p.name} como Box-to-Box para retomar o controle do meio-campo.`,
            0.67,
          );
        }
      }
    }

    improvisationCandidates.sort((a, b) => b.score - a.score);
    for (let i = 0; i < Math.min(MAX_IMPROVISATION_CANDIDATES, improvisationCandidates.length); i++) {
      candidates.push(improvisationCandidates[i]);
    }
  }

  // Apply judgment competency noise deterministically
  // Higher judgment selects the best-scoring coherent option.
  // Lower judgment can swap close options or under-react/over-react plausibly.
  const normJudgment = clamp((judgment - 45) / 54, 0, 1); // 0..1
  const jitterSpread = (1 - normJudgment) * 26;

  if (entropy.judgmentRolls.length < candidates.length) {
    throw new Error(
      `Insufficient deterministic rolls in judgmentRolls: ${candidates.length} candidates require at least ${candidates.length} rolls, got ${entropy.judgmentRolls.length}.`,
    );
  }

  const ranked = candidates
    .map((c, idx) => {
      const jRoll = safeRoll(entropy.judgmentRolls, idx, 'judgmentRolls');
      const jitter = (jRoll - 0.5) * jitterSpread;
      return { ...c, finalScore: c.score + jitter };
    })
    .sort((a, b) => b.finalScore - a.finalScore);

  const chosen = ranked[0];
  return {
    decision: chosen.decision,
    rationale: chosen.rationale,
    confidence: round2(clamp(chosen.confidence * (0.68 + normJudgment * 0.3), 0.25, 0.96)),
  };
}

/**
 * STAGE C: ORCHESTRATION (No Execution)
 * Runs perception and judgment for a single coach evaluation checkpoint.
 * Never mutates match state or invokes applyCoachDecision().
 */
export function evaluateCoachDecision(
  input: CoachEvaluationInput,
): CoachEvaluationResult {
  const analysis = perceiveMatchSnapshot(input.snapshot, input.profile, input.entropy);
  const judgment = judgeMatchDecision(
    input.snapshot,
    input.profile,
    analysis,
    input.previousRecords,
    input.entropy,
  );
  return {
    analysis,
    decision: judgment.decision,
    rationale: judgment.rationale,
    confidence: judgment.confidence,
  };
}
