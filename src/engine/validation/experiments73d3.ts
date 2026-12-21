/**
 * Controlled offline experiments for Etapa 7.3D.3.
 * Compares Baseline (original) vs Variant A (remove binary FP/FN jump),
 * Variant B (A + aligned family/overall scores), Variant C1 (B + kept honest
 * precision scale), and Variant C2 (B + modest CT-4+ facility precision curve).
 *
 * Strictly read-only: NEVER modifies production files or injury probabilities.
 *
 * Run on DEV seeds (for design/selection):
 *   npx tsx src/engine/validation/experiments73d3.ts --group dev
 * Run on BRAND-NEW untouched FINAL_TEST_SEEDS (for final verification):
 *   npx tsx src/engine/validation/experiments73d3.ts --group final
 */

import type { ClubEmployee, ClubStaffCoach, GameState, InjuryFamily, InjuryOrigin, Player } from '../../types/game';
import {
  buildDeterministicOpponentCoach,
  ensureCoachCompetencies,
  ensureCoachPersonalityTraits,
} from '../coachDecisionInfrastructure';
import {
  ROUNDS_PER_SEASON_INDEX,
  computeRecurrenceMultiplier,
  ensurePlayerPhysicalProfile,
} from '../injuryEngine';
import { createMatchRng, deriveMatchSeed } from '../matchSeed';
import { evaluatePlayerMedicalIntelligence, type PerceivedRiskLevel } from '../medicalIntelligenceEngine';
import { TOTAL_SEASON_ROUNDS, advanceRoundAndSimulateOthers, createNewGameState } from '../seasonEngine';
import { DEV_SEEDS, extractNewInjuriesForRound } from './medicalValidationHarness';

export const FINAL_TEST_SEEDS: readonly number[] = [202631, 202632, 202633, 202634];

type VariantId = 'baseline' | 'A_no_jump' | 'B_aligned' | 'C2_facility';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const riskLevelFromScore = (s: number): Exclude<PerceivedRiskLevel, 'confirmado'> =>
  s >= 70 ? 'alto' : s >= 50 ? 'elevado' : s >= 30 ? 'moderado' : 'baixo';

const FAMILY_AREAS: Record<InjuryFamily, string[]> = {
  muscular: ['posterior_coxa', 'panturrilha', 'adutor', 'quadriceps'],
  ligament_joint: ['joelho', 'tornozelo', 'ombro'],
  contusion: ['tornozelo', 'joelho', 'costela', 'coxa'],
};

function maxRecFor(p: Player, fam: InjuryFamily, season: number, round: number, fit: number): number {
  const hist = p.injuryHistory;
  if (!Array.isArray(hist) || hist.length === 0) return 1.0;
  const areas = new Set<string>(FAMILY_AREAS[fam]);
  for (const h of hist) {
    if (h?.family === fam && h.bodyArea?.trim()) areas.add(h.bodyArea);
  }
  let m = 1.0;
  for (const a of areas) {
    const r = computeRecurrenceMultiplier(hist, fam, a, season, round, fit, ROUNDS_PER_SEASON_INDEX);
    if (r.multiplier > m) m = r.multiplier;
  }
  return m;
}

function nonlinearFitnessLoad(trueFitness: number): number {
  // Mirrors non-linear fatigue curves in injuryEngine.ts (evaluateMuscularInjury & evaluateLigamentJointInjury)
  if (trueFitness >= 88) return clamp((100 - trueFitness) * 0.5, 0, 6);
  if (trueFitness >= 82) return 6 + ((88 - trueFitness) / 6) * 9;
  if (trueFitness >= 70) return 15 + ((82 - trueFitness) / 12) * 27;
  if (trueFitness >= 55) return 42 + ((70 - trueFitness) / 15) * 36;
  return clamp(78 + ((55 - trueFitness) / 20) * 22, 78, 100);
}

interface VariantEval {
  score: number;
  level: Exclude<PerceivedRiskLevel, 'confirmado'>;
  conf: 'baixa' | 'media' | 'alta';
  muscScore: number;
  jointScore: number;
  contScore: number;
  rawScore: number;
  coachScore: number;
  coachLevel: Exclude<PerceivedRiskLevel, 'confirmado'>;
}

interface Row {
  seed: number;
  playerId: string;
  clubId: string;
  isUserClub: boolean;
  roundMinutes: number;
  prevMinutes: number;
  isGK: boolean;
  anyH1: boolean;
  matchH1: boolean;
  trainH1: boolean;
  muscH1: boolean;
  jointH1: boolean;
  contH1: boolean;
  variants: Record<VariantId, VariantEval>;
}

function evalVariant(
  variant: VariantId,
  ctx: {
    player: Player;
    clubId: string;
    season: number;
    round: number;
    worldSeed: number;
    trainingLevel: number;
    healthParkActive: boolean;
    fitnessCoach: ClubEmployee | null;
    coach: Partial<ClubStaffCoach> | null;
    prevMinutes: number;
  },
): VariantEval {
  const { player, clubId, season, round, worldSeed, trainingLevel, healthParkActive, fitnessCoach, coach, prevMinutes } = ctx;
  const profile = ensurePlayerPhysicalProfile(player);
  const trueFitness = clamp(player.fitness, 0, 100);
  const recentMin = clamp(prevMinutes, 0, 120);
  const age = clamp(player.age, 15, 45);
  const muscRec = maxRecFor(player, 'muscular', season, round, trueFitness);
  const jointRec = maxRecFor(player, 'ligament_joint', season, round, trueFitness);
  const contRec = maxRecFor(player, 'contusion', season, round, trueFitness);
  const maxRec = Math.max(muscRec, jointRec, contRec);
  const strength = clamp(player.attributes?.strength ?? 65, 0, 100);

  let muscScore: number;
  let jointScore: number;
  let contScore: number;
  let rawScore: number;

  if (variant === 'baseline' || variant === 'A_no_jump') {
    const ageWear = age > 28 ? (age - 28) * 1.15 : 0;
    const fatigueStress = Math.max(0, 88 - trueFitness) * 1.15 + Math.max(0, recentMin - 60) * 0.22;
    muscScore = clamp((100 - profile.muscleRecovery) * 0.45 + profile.injuryProneness * 0.35 + fatigueStress * 0.25 + (muscRec - 1) * 42 + ageWear, 0, 100);
    jointScore = clamp((100 - profile.jointStability) * 0.55 + profile.injuryProneness * 0.3 + (jointRec - 1) * 42 + ageWear * 0.65, 0, 100);
    contScore = clamp((100 - profile.impactResistance) * 0.55 + profile.injuryProneness * 0.2 + (contRec - 1) * 34, 0, 100);
    const maxFam = Math.max(muscScore, jointScore, contScore);
    rawScore = clamp(maxFam * 0.45 + profile.injuryProneness * 0.2 + fatigueStress * 0.28 + (maxRec - 1) * 20, 0, 100);
  } else {
    // B / C2: aligned scores preserving ALL 4 physical profile attributes
    const ageWear = age > 30 ? (age - 30) * 0.6 : 0;
    const recentLoad = Math.max(0, recentMin - 45) * 0.22;
    const fatigueStress = clamp(nonlinearFitnessLoad(trueFitness) + recentLoad, 0, 100);
    // muscleRecovery acts strongly below 55 in match muscular injuries, plus smoothly in training
    const recVuln = profile.muscleRecovery < 55
      ? 55 + ((55 - profile.muscleRecovery) / 30) * 45
      : ((100 - profile.muscleRecovery) / 45) * 55;
    muscScore = clamp(
      fatigueStress * 0.58 + recVuln * 0.18 + profile.injuryProneness * 0.18 + (muscRec - 1) * 36 + ageWear * 0.35,
      0,
      100,
    );
    // ligament/joint includes fatigue (1.55x in injuryEngine when fitness<65) + preserved jointStability
    jointScore = clamp(
      fatigueStress * 0.42 + (100 - profile.jointStability) * 0.3 + profile.injuryProneness * 0.2 + (jointRec - 1) * 36 + ageWear * 0.25,
      0,
      100,
    );
    // contusion includes strength (strengthShield in match contusions) + preserved impactResistance
    contScore = clamp(
      (100 - profile.impactResistance) * 0.34 + (100 - strength) * 0.22 + profile.injuryProneness * 0.18 + fatigueStress * 0.14 + (contRec - 1) * 28,
      0,
      100,
    );
    const maxFam = Math.max(muscScore, jointScore, contScore);
    const gkFactor = player.position === 'GOL' ? 0.62 : 1.0;
    rawScore = clamp(
      (fatigueStress * 0.62 + maxFam * 0.22 + profile.injuryProneness * 0.1 + (maxRec - 1) * 16) * gkFactor,
      0,
      100,
    );
  }

  // Precision
  const fitR = fitnessCoach && Number.isFinite(fitnessCoach.rating) ? clamp(fitnessCoach.rating, 50, 99) : null;
  const lvl = clamp(Math.round(trainingLevel), 1, 5);
  const facilityScore = variant === 'C2_facility' ? 0.18 + (lvl - 1) * 0.09 : 0.18 + (lvl - 1) * 0.075;
  const staffScore = fitR !== null ? 0.18 + ((fitR - 50) / 49) * 0.24 : 0;
  const medPrecision = clamp(facilityScore + staffScore + (healthParkActive ? 0.08 : 0), 0.22, 0.96);
  const conf = medPrecision >= 0.72 ? 'alta' : medPrecision >= 0.45 ? 'media' : 'baixa';

  const medRng = createMatchRng(deriveMatchSeed(`med_intel:v1:${clubId}:${player.id}:${round}:medical`, season, worldSeed));
  let medScore: number;
  if (variant === 'baseline') {
    medRng(); // fitnessNoiseRoll
    const rNoise = medRng();
    const fnRoll = medRng();
    const fpRoll = medRng();
    const half = (1 - medPrecision) * 32;
    medScore = clamp(rawScore + (rNoise * 2 - 1) * half, 0, 100);
    const isSev = rawScore >= 60;
    const isMod = rawScore >= 32;
    const fnP = isSev ? clamp((1 - medPrecision) * 0.34, 0.01, 0.28) : clamp((1 - medPrecision) * 0.68, 0.04, 0.56);
    const fpP = clamp((1 - medPrecision) * 0.32, 0.02, 0.26);
    if (isMod && fnRoll < fnP) medScore = clamp(medScore - (22 + (1 - medPrecision) * 18), 0, 100);
    else if (!isMod && fpRoll < fpP) medScore = clamp(Math.max(medScore, 36) + 18 + (1 - medPrecision) * 16, 0, 100);
  } else {
    // Natural continuous centered bell-shaped noise (zero artificial binary FP/FN jump!)
    const n1 = medRng();
    const n2 = medRng();
    const half = (1 - medPrecision) * 24;
    medScore = clamp(rawScore + (n1 + n2 - 1) * half, 0, 100);
  }

  // Coach lens
  const baseCoach: ClubStaffCoach = {
    name: coach?.name || `Treinador (${clubId})`,
    style: coach?.style ?? 'Equilibrado',
    rating: coach?.rating ?? 68,
    preferredFormation: coach?.preferredFormation ?? '4-3-3',
    weeklyWage: coach?.weeklyWage ?? 0,
    isInterim: Boolean(coach?.isInterim),
    competencies: coach?.competencies ? { ...coach.competencies } : undefined,
    personalityTraits: coach?.personalityTraits ? { ...coach.personalityTraits } : undefined,
  };
  const fullCoach = ensureCoachPersonalityTraits(ensureCoachCompetencies(baseCoach));
  const comp = fullCoach.competencies!;
  const traits = fullCoach.personalityTraits!;
  const pNorm = clamp((comp.perception - 40) / 59, 0, 1);
  const jNorm = clamp((comp.judgment - 40) / 59, 0, 1);
  const coachPrecision = clamp(0.24 + pNorm * 0.48 + jNorm * 0.16, 0.22, 0.88);
  const riskAppetite = clamp(traits.riskAppetite, 1, 100);
  const demandingness = clamp(traits.demandingness, 1, 100);
  const bias = clamp(((50 - riskAppetite) / 50) * 9 + ((50 - demandingness) / 50) * 7, -16, 16);

  const coachRng = createMatchRng(deriveMatchSeed(`med_intel:v1:${clubId}:${player.id}:${round}:coach`, season, worldSeed));
  let coachScore: number;
  if (variant === 'baseline') {
    coachRng();
    const rNoise = coachRng();
    const fnRoll = coachRng();
    const fpRoll = coachRng();
    const half = (1 - coachPrecision) * 32;
    coachScore = clamp(rawScore + (rNoise * 2 - 1) * half + bias, 0, 100);
    const isSev = rawScore >= 60;
    const isMod = rawScore >= 32;
    const rNeg = riskAppetite > 65 ? 0.12 : 0;
    const rPos = riskAppetite < 35 ? 0.1 : 0;
    const fnP = isSev ? clamp((1 - coachPrecision) * 0.36 + rNeg * 0.65, 0.04, 0.36) : clamp((1 - coachPrecision) * 0.72 + rNeg, 0.08, 0.68);
    const fpP = clamp((1 - coachPrecision) * 0.34 + rPos, 0.03, 0.34);
    if (isMod && fnRoll < fnP) coachScore = clamp(coachScore - (22 + (1 - coachPrecision) * 18), 0, 100);
    else if (!isMod && fpRoll < fpP) coachScore = clamp(Math.max(coachScore, 36) + 18 + (1 - coachPrecision) * 16, 0, 100);
  } else {
    const n1 = coachRng();
    const n2 = coachRng();
    const half = (1 - coachPrecision) * 24;
    coachScore = clamp(rawScore + (n1 + n2 - 1) * half + bias, 0, 100);
  }

  return {
    score: medScore,
    level: riskLevelFromScore(medScore),
    conf,
    muscScore,
    jointScore,
    contScore,
    rawScore,
    coachScore,
    coachLevel: riskLevelFromScore(coachScore),
  };
}

function auroc(rows: Row[], sFn: (r: Row) => number, yFn: (r: Row) => boolean): number | null {
  const n = rows.length;
  let pos = 0, neg = 0;
  const pairs: { s: number; y: 0 | 1 }[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const y = yFn(rows[i]) ? 1 : 0;
    if (y) pos++; else neg++;
    pairs[i] = { s: sFn(rows[i]), y };
  }
  if (pos === 0 || neg === 0) return null;
  pairs.sort((a, b) => a.s - b.s);
  let sum = 0, i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && pairs[j + 1].s === pairs[i].s) j++;
    const rank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) if (pairs[k].y === 1) sum += rank;
    i = j + 1;
  }
  return (sum - (pos * (pos + 1)) / 2) / (pos * neg);
}

function binMetrics(rows: Row[], pFn: (r: Row) => boolean, yFn: (r: Row) => boolean) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) {
    const p = pFn(r), y = yFn(r);
    if (p && y) tp++; else if (p) fp++; else if (y) fn++; else tn++;
  }
  const n = tp + fp + fn + tn;
  const pos = tp + fn;
  const neg = fp + tn;
  const pp = tp + fp;
  const rec = pos ? tp / pos : 0;
  const spec = neg ? tn / neg : 0;
  const prec = pp ? tp / pp : 0;
  const base = n ? pos / n : 0;
  return { n, pos, pp, prec, rec, spec, ba: (rec + spec) / 2, lift: base ? prec / base : 0 };
}

function clusterBootBA(rows: Row[], keyFn: (r: Row) => string, pFn: (r: Row) => boolean, yFn: (r: Row) => boolean, B = 200) {
  const m = new Map<string, [number, number, number, number]>();
  for (const r of rows) {
    const k = keyFn(r);
    let c = m.get(k);
    if (!c) { c = [0, 0, 0, 0]; m.set(k, c); }
    const p = pFn(r), y = yFn(r);
    if (p && y) c[0]++; else if (p) c[1]++; else if (y) c[2]++; else c[3]++;
  }
  const arr = Array.from(m.values());
  const rng = createMatchRng(20260731);
  const bas: number[] = [];
  for (let b = 0; b < B; b++) {
    let tp = 0, fp = 0, fn = 0, tn = 0;
    for (let i = 0; i < arr.length; i++) {
      const c = arr[Math.floor(rng() * arr.length)];
      tp += c[0]; fp += c[1]; fn += c[2]; tn += c[3];
    }
    if (tp + fn > 0 && fp + tn > 0) bas.push((tp / (tp + fn) + tn / (fp + tn)) / 2);
  }
  bas.sort((a, b) => a - b);
  return `[${(bas[Math.floor(bas.length * 0.025)] * 100).toFixed(2)}%, ${(bas[Math.min(bas.length - 1, Math.floor(bas.length * 0.975))] * 100).toFixed(2)}%]`;
}

function main() {
  const idx = process.argv.indexOf('--group');
  const group = idx >= 0 ? process.argv[idx + 1] : 'dev';
  const seeds = group === 'final' ? FINAL_TEST_SEEDS : DEV_SEEDS;
  const variants: VariantId[] = ['baseline', 'A_no_jump', 'B_aligned', 'C2_facility'];
  const rows: Row[] = [];
  let baselineVerifyMismatch = 0;

  for (const seed of seeds) {
    let state: GameState = createNewGameState('flamengo', undefined, { worldSeed: seed });
    const season = state.season;
    let prevMin = new Map<string, number>();
    for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
      const userFC = state.owner?.staff?.find((e) => e.role === 'Preparador Físico' || e.id === 'staff_fitness') ?? null;
      const userHP = (state.town?.projects?.healthPark ?? 0) > 0;
      const beforePlayers = state.players;
      const beforeMin = new Map<string, number>();
      const aiCoachCache = new Map<string, ReturnType<typeof buildDeterministicOpponentCoach>>();
      const rRows: Row[] = [];

      for (const p of Object.values(beforePlayers)) {
        if (!p.clubId || p.squadLevel === 'youth') continue;
        const club = state.clubs[p.clubId];
        if (!club) continue;
        beforeMin.set(p.id, p.seasonStats.minutes);
        if (p.activeInjury) continue;
        const isUser = club.id === state.userClubId;
        let coach: Partial<ClubStaffCoach> | null;
        if (isUser) coach = state.owner?.coach ?? null;
        else {
          let cc = aiCoachCache.get(club.id);
          if (!cc) { cc = buildDeterministicOpponentCoach(club, season, state.worldSeed ?? seed); aiCoachCache.set(club.id, cc); }
          coach = cc;
        }
        const ctx = {
          player: p,
          clubId: club.id,
          season,
          round: r,
          worldSeed: state.worldSeed ?? seed,
          trainingLevel: club.facilities?.training ?? 2,
          healthParkActive: isUser ? userHP : false,
          fitnessCoach: isUser ? userFC : null,
          coach,
          prevMinutes: prevMin.get(p.id) ?? 0,
        };
        const ve = {} as Record<VariantId, VariantEval>;
        for (const v of variants) ve[v] = evalVariant(v, ctx);

        if (r === 1 && seed === seeds[0] && group === 'dev') {
          const real = evaluatePlayerMedicalIntelligence({
            player: p, season, round: r, clubId: club.id, trainingLevel: ctx.trainingLevel,
            healthParkLevel: ctx.healthParkActive ? 1 : 0, fitnessCoach: ctx.fitnessCoach, coach: ctx.coach,
            recentMatchMinutes: ctx.prevMinutes, worldSeed: ctx.worldSeed,
          });
          if (real.medicalAssessment.riskLevel !== ve.baseline.level) baselineVerifyMismatch++;
        }

        rRows.push({
          seed, playerId: p.id, clubId: club.id, isUserClub: isUser, roundMinutes: 0, prevMinutes: ctx.prevMinutes,
          isGK: p.position === 'GOL', anyH1: false, matchH1: false, trainH1: false, muscH1: false, jointH1: false, contH1: false,
          variants: ve,
        });
      }

      state = advanceRoundAndSimulateOthers(state);
      const thisMin = new Map<string, number>();
      for (const [pid, mb] of beforeMin.entries()) {
        const pa = state.players[pid];
        if (!pa) continue;
        const delta = pa.seasonStats.minutes - mb;
        if (delta > 0) thisMin.set(pid, delta);
      }
      prevMin = thisMin;
      const evs = extractNewInjuriesForRound(beforePlayers, state.players, season, r);
      const evMap = new Map<string, typeof evs>();
      for (const e of evs) {
        const arr = evMap.get(e.playerId) ?? [];
        arr.push(e);
        evMap.set(e.playerId, arr);
      }
      for (const row of rRows) {
        row.roundMinutes = thisMin.get(row.playerId) ?? 0;
        const pevs = evMap.get(row.playerId);
        if (pevs) {
          row.anyH1 = true;
          for (const e of pevs) {
            if (e.origin === 'match') row.matchH1 = true; else row.trainH1 = true;
            if (e.family === 'muscular') row.muscH1 = true;
            else if (e.family === 'ligament_joint') row.jointH1 = true;
            else row.contH1 = true;
          }
        }
        rows.push(row);
      }
    }
  }

  const played = rows.filter((r) => r.roundMinutes > 0);
  const bench = rows.filter((r) => r.roundMinutes === 0);
  console.log(`GROUP=${group} | seeds=${seeds.join(',')} | N=${rows.length} | JOG=${played.length} | NAO=${bench.length} | inj=${rows.filter((r) => r.anyH1).length} | baselineVerifyMismatch=${baselineVerifyMismatch}`);

  console.log('\n=== COMPARATIVO GERAL (H1) ===');
  console.log('Variant     | AUC All | AUC JOG | AUC NAO | AUC Match | AUC Train | elev+ N | Prec   | Rec    | Spec   | BA     | Lift  | ClubBoot BA');
  for (const v of variants) {
    const bm = binMetrics(rows, (r) => r.variants[v].level === 'elevado' || r.variants[v].level === 'alto', (r) => r.anyH1);
    const cb = clusterBootBA(rows, (r) => `${r.seed}:${r.clubId}`, (r) => r.variants[v].level === 'elevado' || r.variants[v].level === 'alto', (r) => r.anyH1);
    console.log([
      v.padEnd(11),
      auroc(rows, (r) => r.variants[v].score, (r) => r.anyH1)!.toFixed(4),
      auroc(played, (r) => r.variants[v].score, (r) => r.anyH1)!.toFixed(4),
      auroc(bench, (r) => r.variants[v].score, (r) => r.anyH1)!.toFixed(4),
      auroc(played, (r) => r.variants[v].score, (r) => r.matchH1)!.toFixed(4),
      auroc(rows, (r) => r.variants[v].score, (r) => r.trainH1)!.toFixed(4),
      String(bm.pp).padStart(7),
      `${(bm.prec * 100).toFixed(2)}%`,
      `${(bm.rec * 100).toFixed(2)}%`,
      `${(bm.spec * 100).toFixed(2)}%`,
      `${(bm.ba * 100).toFixed(2)}%`,
      `${bm.lift.toFixed(2)}x`,
      cb,
    ].join(' | '));
  }

  console.log('\n=== TREINADOR (H1) ===');
  for (const v of variants) {
    const bm = binMetrics(rows, (r) => r.variants[v].coachLevel === 'elevado' || r.variants[v].coachLevel === 'alto', (r) => r.anyH1);
    console.log(`${v.padEnd(11)} | AUC All=${auroc(rows, (r) => r.variants[v].coachScore, (r) => r.anyH1)!.toFixed(4)} | elev+=${bm.pp} | Prec=${(bm.prec * 100).toFixed(2)}% | Rec=${(bm.rec * 100).toFixed(2)}% | Spec=${(bm.spec * 100).toFixed(2)}% | BA=${(bm.ba * 100).toFixed(2)}% | Lift=${bm.lift.toFixed(2)}x`);
  }

  console.log('\n=== MONOTONICIDADE POR FAIXA (H1) ===');
  for (const v of variants) {
    const parts = (['baixo', 'moderado', 'elevado', 'alto'] as const).map((b) => {
      const sub = rows.filter((r) => r.variants[v].level === b);
      const ev = sub.filter((r) => r.anyH1).length;
      return `${b}:${ev}/${sub.length}(${sub.length ? ((ev / sub.length) * 100).toFixed(2) : 'n/d'}%)`;
    });
    const confs = (['baixa', 'media', 'alta'] as const).map((c) => `${c}:${rows.filter((r) => r.variants[v].conf === c).length}`);
    console.log(`${v.padEnd(11)} | ${parts.join(' | ')} || conf=[${confs.join(', ')}]`);
  }

  console.log('\n=== AUROC POR FAMÍLIA (H1) ===');
  for (const v of variants) {
    console.log(`${v.padEnd(11)} | muscScore→musc=${auroc(rows, (r) => r.variants[v].muscScore, (r) => r.muscH1)!.toFixed(4)} | jointScore→joint=${auroc(rows, (r) => r.variants[v].jointScore, (r) => r.jointH1)!.toFixed(4)} | contScore→cont=${auroc(rows, (r) => r.variants[v].contScore, (r) => r.contH1)!.toFixed(4)} | score→musc=${auroc(rows, (r) => r.variants[v].score, (r) => r.muscH1)!.toFixed(4)} | score→joint=${auroc(rows, (r) => r.variants[v].score, (r) => r.jointH1)!.toFixed(4)} | score→cont=${auroc(rows, (r) => r.variants[v].score, (r) => r.contH1)!.toFixed(4)}`);
  }

  console.log('\n=== POR SEED (AUROC DM) ===');
  for (const seed of seeds) {
    const sr = rows.filter((r) => r.seed === seed);
    console.log(`seed ${seed} (inj=${sr.filter((r) => r.anyH1).length}): ` + variants.map((v) => `${v}=${auroc(sr, (r) => r.variants[v].score, (r) => r.anyH1)!.toFixed(4)}`).join(' | '));
  }
}

main();
