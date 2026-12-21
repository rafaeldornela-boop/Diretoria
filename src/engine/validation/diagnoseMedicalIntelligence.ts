/**
 * Isolated read-only diagnostic experiments for Etapa 7.3D.2.
 *
 * Strictly does NOT modify any production engine, type, formula, probability,
 * or save. Re-runs the real `EVAL_SEEDS` simulation via `seasonEngine.ts` and
 * collects structured player-round rows to test:
 *  A. Exposure (round-R minutes, R-1 minutes, starter vs reserve, fitness x played)
 *  B. Physical attributes (injuryProneness, muscleRecovery, impactResistance,
 *     jointStability, strength) by origin (match vs training) & family
 *  C. Anatomy of `medicalAssessment` errors (raw score vs noise vs FP/FN jump)
 *     and club precision / confidence distributions
 *  D. Coach evaluation stratified by precision, riskAppetite, demandingness, exposure
 *  E. Ablation experiments (AUROC + balanced accuracy at top-20% alert rate)
 *  F. Cluster-aware uncertainty (naive Wilson vs player/club cluster bootstrap)
 *
 * Run:
 *   npx tsx src/engine/validation/diagnoseMedicalIntelligence.ts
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
import {
  evaluatePlayerMedicalIntelligence,
  type PerceivedRiskLevel,
} from '../medicalIntelligenceEngine';
import {
  TOTAL_SEASON_ROUNDS,
  advanceRoundAndSimulateOthers,
  createNewGameState,
} from '../seasonEngine';
import { EVAL_SEEDS, extractNewInjuriesForRound } from './medicalValidationHarness';
import { wilsonCI } from './medicalValidationMetrics';

interface DiagRow {
  seed: number;
  round: number;
  playerId: string;
  clubId: string;
  isUserClub: boolean;
  trainingLevel: number;
  isStarter: boolean;
  isGK: boolean;
  age: number;
  posGroup: 'GOL' | 'DEF' | 'MEI' | 'ATA';
  fitness: number;
  prevMinutes: number;
  roundMinutes: number; // realized exposure in round R (diagnostic only, NEVER fed to predictor)
  strength: number;
  injuryProneness: number;
  muscleRecovery: number;
  impactResistance: number;
  jointStability: number;
  maxRecurrence: number;
  fatigueStress: number;
  ageWear: number;
  muscularScore: number;
  jointScore: number;
  contusionScore: number;
  overallRiskScore: number;
  // Medical lens reconstruction (verified against real output)
  medPrecision: number;
  medConf: 'baixa' | 'media' | 'alta';
  medPerceivedNoJump: number;
  medPerceivedScore: number;
  medRiskLevel: Exclude<PerceivedRiskLevel, 'confirmado'>;
  medTrigFN: boolean;
  medTrigFP: boolean;
  // Coach lens reconstruction (verified against real output)
  coachPrecision: number;
  coachConf: 'baixa' | 'media' | 'alta';
  coachRiskAppetite: number;
  coachDemandingness: number;
  coachPerceivedScore: number;
  coachRiskLevel: Exclude<PerceivedRiskLevel, 'confirmado'>;
  coachTrigFN: boolean;
  coachTrigFP: boolean;
  // Outcomes in round R (H1)
  anyH1: boolean;
  matchH1: boolean;
  trainH1: boolean;
  muscH1: boolean;
  jointH1: boolean;
  contH1: boolean;
  matchMuscH1: boolean;
  matchJointH1: boolean;
  matchContH1: boolean;
  trainMuscH1: boolean;
  trainJointH1: boolean;
  trainContH1: boolean;
  absH1: boolean;
  // Outcomes in rounds [R, R+1, R+2] (H3)
  hasH3: boolean;
  anyH3: boolean;
  matchH3: boolean;
  trainH3: boolean;
  muscH3: boolean;
  jointH3: boolean;
  contH3: boolean;
}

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

function mirrorMedicalAndCoach(params: {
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
}) {
  const { player, clubId, season, round, worldSeed, trainingLevel, healthParkActive, fitnessCoach, coach, prevMinutes } = params;
  const profile = ensurePlayerPhysicalProfile(player);
  const trueFitness = clamp(player.fitness, 0, 100);
  const recentMatchMinutes = clamp(prevMinutes, 0, 120);
  const age = clamp(player.age, 15, 45);
  const ageWear = age > 28 ? (age - 28) * 1.15 : 0;
  const fatigueStress = Math.max(0, 88 - trueFitness) * 1.15 + Math.max(0, recentMatchMinutes - 60) * 0.22;

  const muscRec = maxRecFor(player, 'muscular', season, round, trueFitness);
  const jointRec = maxRecFor(player, 'ligament_joint', season, round, trueFitness);
  const contRec = maxRecFor(player, 'contusion', season, round, trueFitness);

  const muscularScore = clamp(
    (100 - profile.muscleRecovery) * 0.45 + profile.injuryProneness * 0.35 + fatigueStress * 0.25 + (muscRec - 1) * 42 + ageWear,
    0,
    100,
  );
  const jointScore = clamp(
    (100 - profile.jointStability) * 0.55 + profile.injuryProneness * 0.3 + (jointRec - 1) * 42 + ageWear * 0.65,
    0,
    100,
  );
  const contusionScore = clamp(
    (100 - profile.impactResistance) * 0.55 + profile.injuryProneness * 0.2 + (contRec - 1) * 34,
    0,
    100,
  );

  const maxFam = Math.max(muscularScore, jointScore, contusionScore);
  const maxRec = Math.max(muscRec, jointRec, contRec);
  const overallRiskScore = clamp(
    maxFam * 0.45 + profile.injuryProneness * 0.2 + fatigueStress * 0.28 + (maxRec - 1) * 20,
    0,
    100,
  );

  // Medical lens
  const fitR = fitnessCoach && Number.isFinite(fitnessCoach.rating) ? clamp(fitnessCoach.rating, 50, 99) : null;
  const medPrecision = clamp(
    0.18 + (clamp(Math.round(trainingLevel), 1, 5) - 1) * 0.075 + (fitR !== null ? 0.18 + ((fitR - 50) / 49) * 0.24 : 0) + (healthParkActive ? 0.08 : 0),
    0.22,
    0.96,
  );
  const medRng = createMatchRng(deriveMatchSeed(`med_intel:v1:${clubId}:${player.id}:${round}:medical`, season, worldSeed));
  medRng(); // fitnessNoiseRoll
  const medRiskNoise = medRng();
  const medFnRoll = medRng();
  const medFpRoll = medRng();
  const medHalf = (1 - medPrecision) * 32;
  const medNoJump = clamp(overallRiskScore + (medRiskNoise * 2 - 1) * medHalf, 0, 100);
  let medScore = medNoJump;
  const isTrueSev = overallRiskScore >= 60;
  const isTrueMod = overallRiskScore >= 32;
  const medFnProb = isTrueSev ? clamp((1 - medPrecision) * 0.34, 0.01, 0.28) : clamp((1 - medPrecision) * 0.68, 0.04, 0.56);
  const medFpProb = clamp((1 - medPrecision) * 0.32, 0.02, 0.26);
  const medTrigFN = isTrueMod && medFnRoll < medFnProb;
  const medTrigFP = !isTrueMod && medFpRoll < medFpProb;
  if (medTrigFN) medScore = clamp(medScore - (22 + (1 - medPrecision) * 18), 0, 100);
  else if (medTrigFP) medScore = clamp(Math.max(medScore, 36) + 18 + (1 - medPrecision) * 16, 0, 100);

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
  coachRng(); // fitnessNoiseRoll
  const coachRiskNoise = coachRng();
  const coachFnRoll = coachRng();
  const coachFpRoll = coachRng();
  const coachHalf = (1 - coachPrecision) * 32;
  let coachScore = clamp(overallRiskScore + (coachRiskNoise * 2 - 1) * coachHalf + bias, 0, 100);
  const rNegShift = riskAppetite > 65 ? 0.12 : 0;
  const rPosShift = riskAppetite < 35 ? 0.1 : 0;
  const coachFnProb = isTrueSev
    ? clamp((1 - coachPrecision) * 0.36 + rNegShift * 0.65, 0.04, 0.36)
    : clamp((1 - coachPrecision) * 0.72 + rNegShift, 0.08, 0.68);
  const coachFpProb = clamp((1 - coachPrecision) * 0.34 + rPosShift, 0.03, 0.34);
  const coachTrigFN = isTrueMod && coachFnRoll < coachFnProb;
  const coachTrigFP = !isTrueMod && coachFpRoll < coachFpProb;
  if (coachTrigFN) coachScore = clamp(coachScore - (22 + (1 - coachPrecision) * 18), 0, 100);
  else if (coachTrigFP) coachScore = clamp(Math.max(coachScore, 36) + 18 + (1 - coachPrecision) * 16, 0, 100);

  return {
    profile,
    fatigueStress,
    ageWear,
    maxRec,
    muscularScore,
    jointScore,
    contusionScore,
    overallRiskScore,
    medPrecision,
    medNoJump,
    medScore,
    medTrigFN,
    medTrigFP,
    coachPrecision,
    riskAppetite,
    demandingness,
    coachScore,
    coachTrigFN,
    coachTrigFP,
  };
}

/** Fast tie-aware AUROC (Mann-Whitney U / rank sum) for large arrays. */
function computeAUROC(rows: DiagRow[], scoreFn: (r: DiagRow) => number, labelFn: (r: DiagRow) => boolean): number | null {
  const n = rows.length;
  let pos = 0;
  let neg = 0;
  const pairs: { s: number; y: 0 | 1 }[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const y = labelFn(rows[i]) ? 1 : 0;
    if (y === 1) pos++;
    else neg++;
    pairs[i] = { s: scoreFn(rows[i]), y };
  }
  if (pos === 0 || neg === 0) return null;
  pairs.sort((a, b) => a.s - b.s);
  let rankSumPos = 0;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && pairs[j + 1].s === pairs[i].s) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) {
      if (pairs[k].y === 1) rankSumPos += avgRank;
    }
    i = j + 1;
  }
  return (rankSumPos - (pos * (pos + 1)) / 2) / (pos * neg);
}

/** Balanced accuracy at fixed top-20% alert threshold (apples-to-apples ablation comparison). */
function computeTopKMetrics(
  rows: DiagRow[],
  scoreFn: (r: DiagRow) => number,
  labelFn: (r: DiagRow) => boolean,
  frac = 0.2,
) {
  const n = rows.length;
  if (n === 0) return { ba: null, rec: null, spec: null, lift: null, pos: 0 };
  const scores = rows.map(scoreFn).sort((a, b) => b - a);
  const thr = scores[Math.min(n - 1, Math.floor(n * frac))];
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) {
    const pred = scoreFn(r) >= thr;
    const act = labelFn(r);
    if (pred && act) tp++;
    else if (pred) fp++;
    else if (act) fn++;
    else tn++;
  }
  const pos = tp + fn;
  const neg = fp + tn;
  const pp = tp + fp;
  if (pos === 0 || neg === 0 || pp === 0) return { ba: null, rec: null, spec: null, lift: null, pos };
  const rec = tp / pos;
  const spec = tn / neg;
  const prec = tp / pp;
  const base = pos / n;
  return { ba: (rec + spec) / 2, rec, spec, lift: prec / base, pos };
}

function posGroup(pos: Player['position']): DiagRow['posGroup'] {
  if (pos === 'GOL') return 'GOL';
  if (pos === 'ZAG' || pos === 'LD' || pos === 'LE') return 'DEF';
  if (pos === 'VOL' || pos === 'MC' || pos === 'MEI') return 'MEI';
  return 'ATA';
}

function fmtPct(v: number | null, d = 2) {
  return v == null || !Number.isFinite(v) ? 'n/d' : `${(v * 100).toFixed(d)}%`;
}

function fmtAuc(v: number | null) {
  return v == null || !Number.isFinite(v) ? 'n/d' : v.toFixed(4);
}

function collectDiagnosticDataset(seeds: readonly number[]): {
  rows: DiagRow[];
  mirrorMismatches: number;
  clubTrainingLevels: Record<number, number>;
} {
  const rows: DiagRow[] = [];
  let mirrorMismatches = 0;
  const clubTrainingLevels: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

  for (const seed of seeds) {
    let state: GameState = createNewGameState('flamengo', undefined, { worldSeed: seed });
    const season = state.season;
    let prevMinutes = new Map<string, number>();

    if (seed === seeds[0]) {
      for (const c of Object.values(state.clubs)) {
        const lvl = Math.min(5, Math.max(1, Math.round(c.facilities?.training ?? 2)));
        clubTrainingLevels[lvl] = (clubTrainingLevels[lvl] ?? 0) + 1;
      }
    }

    const roundRowsByRound = new Map<number, DiagRow[]>();
    const injByPlayerRound = new Map<string, { fam: InjuryFamily; orig: InjuryOrigin; abs: boolean }[]>();

    for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
      const userFC = state.owner?.staff?.find((e) => e.role === 'Preparador Físico' || e.id === 'staff_fitness') ?? null;
      const userHP = (state.town?.projects?.healthPark ?? 0) > 0;
      const beforePlayers = state.players;
      const beforeMin = new Map<string, number>();
      const starterByClub = new Map<string, Set<string>>();
      const aiCoachCache = new Map<string, ReturnType<typeof buildDeterministicOpponentCoach>>();
      const currentRows: DiagRow[] = [];

      for (const c of Object.values(state.clubs)) {
        starterByClub.set(c.id, new Set(c.tactics.starterIds));
      }

      for (const p of Object.values(beforePlayers)) {
        if (!p.clubId || p.squadLevel === 'youth') continue;
        const club = state.clubs[p.clubId];
        if (!club) continue;
        beforeMin.set(p.id, p.seasonStats.minutes);
        if (p.activeInjury) continue; // strictly exclude pre-existing injuries

        const isUser = club.id === state.userClubId;
        let coach: Partial<ClubStaffCoach> | null;
        if (isUser) coach = state.owner?.coach ?? null;
        else {
          let cc = aiCoachCache.get(club.id);
          if (!cc) {
            cc = buildDeterministicOpponentCoach(club, season, state.worldSeed ?? seed);
            aiCoachCache.set(club.id, cc);
          }
          coach = cc;
        }
        const fc = isUser ? userFC : null;
        const hp = isUser ? userHP : false;
        const pm = prevMinutes.get(p.id) ?? 0;

        const m = mirrorMedicalAndCoach({
          player: p,
          clubId: club.id,
          season,
          round: r,
          worldSeed: state.worldSeed ?? seed,
          trainingLevel: club.facilities?.training ?? 2,
          healthParkActive: hp,
          fitnessCoach: fc,
          coach,
          prevMinutes: pm,
        });

        // Verify mirror matches REAL engine output on every row of seed[0] round 1, 10, 20
        if (seed === seeds[0] && (r === 1 || r === 10 || r === 20)) {
          const real = evaluatePlayerMedicalIntelligence({
            player: p,
            season,
            round: r,
            clubId: club.id,
            trainingLevel: club.facilities?.training ?? 2,
            healthParkLevel: hp ? 1 : 0,
            fitnessCoach: fc,
            coach,
            recentMatchMinutes: pm,
            worldSeed: state.worldSeed ?? seed,
          });
          if (
            real.medicalAssessment.riskLevel !== riskLevelFromScore(m.medScore) ||
            real.coachAssessment.riskLevel !== riskLevelFromScore(m.coachScore)
          ) {
            mirrorMismatches++;
          }
        }

        const medConf = m.medPrecision >= 0.72 ? 'alta' : m.medPrecision >= 0.45 ? 'media' : 'baixa';
        const coachConf = m.coachPrecision >= 0.72 ? 'alta' : m.coachPrecision >= 0.45 ? 'media' : 'baixa';

        currentRows.push({
          seed,
          round: r,
          playerId: p.id,
          clubId: club.id,
          isUserClub: isUser,
          trainingLevel: club.facilities?.training ?? 2,
          isStarter: Boolean(starterByClub.get(club.id)?.has(p.id)),
          isGK: p.position === 'GOL',
          age: p.age,
          posGroup: posGroup(p.position),
          fitness: p.fitness,
          prevMinutes: pm,
          roundMinutes: 0,
          strength: p.attributes.strength,
          injuryProneness: m.profile.injuryProneness,
          muscleRecovery: m.profile.muscleRecovery,
          impactResistance: m.profile.impactResistance,
          jointStability: m.profile.jointStability,
          maxRecurrence: m.maxRec,
          fatigueStress: m.fatigueStress,
          ageWear: m.ageWear,
          muscularScore: m.muscularScore,
          jointScore: m.jointScore,
          contusionScore: m.contusionScore,
          overallRiskScore: m.overallRiskScore,
          medPrecision: m.medPrecision,
          medConf,
          medPerceivedNoJump: m.medNoJump,
          medPerceivedScore: m.medScore,
          medRiskLevel: riskLevelFromScore(m.medScore),
          medTrigFN: m.medTrigFN,
          medTrigFP: m.medTrigFP,
          coachPrecision: m.coachPrecision,
          coachConf,
          coachRiskAppetite: m.riskAppetite,
          coachDemandingness: m.demandingness,
          coachPerceivedScore: m.coachScore,
          coachRiskLevel: riskLevelFromScore(m.coachScore),
          coachTrigFN: m.coachTrigFN,
          coachTrigFP: m.coachTrigFP,
          anyH1: false,
          matchH1: false,
          trainH1: false,
          muscH1: false,
          jointH1: false,
          contH1: false,
          matchMuscH1: false,
          matchJointH1: false,
          matchContH1: false,
          trainMuscH1: false,
          trainJointH1: false,
          trainContH1: false,
          absH1: false,
          hasH3: r + 2 <= TOTAL_SEASON_ROUNDS,
          anyH3: false,
          matchH3: false,
          trainH3: false,
          muscH3: false,
          jointH3: false,
          contH3: false,
        });
      }

      // Advance real production round
      state = advanceRoundAndSimulateOthers(state);

      const thisMin = new Map<string, number>();
      for (const [pid, mb] of beforeMin.entries()) {
        const pa = state.players[pid];
        if (!pa) continue;
        const delta = pa.seasonStats.minutes - mb;
        if (delta > 0) thisMin.set(pid, delta);
      }
      prevMinutes = thisMin;

      const newEvs = extractNewInjuriesForRound(beforePlayers, state.players, season, r);
      const evMap = new Map<string, typeof newEvs>();
      for (const ev of newEvs) {
        const arr = evMap.get(ev.playerId);
        if (arr) arr.push(ev);
        else evMap.set(ev.playerId, [ev]);
        const key = `${ev.playerId}:${r}`;
        const list = injByPlayerRound.get(key) ?? [];
        list.push({ fam: ev.family, orig: ev.origin, abs: ev.roundsMissed > 0 });
        injByPlayerRound.set(key, list);
      }

      for (const row of currentRows) {
        row.roundMinutes = thisMin.get(row.playerId) ?? 0;
        const evs = evMap.get(row.playerId);
        if (evs) {
          row.anyH1 = true;
          for (const e of evs) {
            if (e.origin === 'match') row.matchH1 = true;
            else row.trainH1 = true;
            if (e.family === 'muscular') row.muscH1 = true;
            else if (e.family === 'ligament_joint') row.jointH1 = true;
            else row.contH1 = true;
            if (e.origin === 'match' && e.family === 'muscular') row.matchMuscH1 = true;
            if (e.origin === 'match' && e.family === 'ligament_joint') row.matchJointH1 = true;
            if (e.origin === 'match' && e.family === 'contusion') row.matchContH1 = true;
            if (e.origin === 'training' && e.family === 'muscular') row.trainMuscH1 = true;
            if (e.origin === 'training' && e.family === 'ligament_joint') row.trainJointH1 = true;
            if (e.origin === 'training' && e.family === 'contusion') row.trainContH1 = true;
            if (e.roundsMissed > 0) row.absH1 = true;
          }
        }
      }
      roundRowsByRound.set(r, currentRows);
    }

    for (const rRows of roundRowsByRound.values()) {
      for (const row of rRows) {
        if (row.hasH3) {
          const evs = [
            ...(injByPlayerRound.get(`${row.playerId}:${row.round}`) ?? []),
            ...(injByPlayerRound.get(`${row.playerId}:${row.round + 1}`) ?? []),
            ...(injByPlayerRound.get(`${row.playerId}:${row.round + 2}`) ?? []),
          ];
          if (evs.length > 0) {
            row.anyH3 = true;
            for (const e of evs) {
              if (e.orig === 'match') row.matchH3 = true;
              else row.trainH3 = true;
              if (e.fam === 'muscular') row.muscH3 = true;
              else if (e.fam === 'ligament_joint') row.jointH3 = true;
              else row.contH3 = true;
            }
          }
        }
        rows.push(row);
      }
    }
  }

  return { rows, mirrorMismatches, clubTrainingLevels };
}

function summarizeBucket(rows: DiagRow[], bucketFn: (r: DiagRow) => string, order: string[]) {
  const m = new Map<string, { n: number; any: number; match: number; train: number; minSum: number }>();
  for (const k of order) m.set(k, { n: 0, any: 0, match: 0, train: 0, minSum: 0 });
  for (const r of rows) {
    const k = bucketFn(r);
    const b = m.get(k);
    if (!b) continue;
    b.n++;
    b.minSum += r.roundMinutes;
    if (r.anyH1) b.any++;
    if (r.matchH1) b.match++;
    if (r.trainH1) b.train++;
  }
  return order.map((k) => {
    const b = m.get(k)!;
    return `  ${k.padEnd(18)} | N=${String(b.n).padStart(6)} | avgMin=${(b.n ? b.minSum / b.n : 0).toFixed(1).padStart(4)} | any=${b.any} (${fmtPct(b.n ? b.any / b.n : null)}) | match=${b.match} (${fmtPct(b.n ? b.match / b.n : null)}) | train=${b.train} (${fmtPct(b.n ? b.train / b.n : null)})`;
  });
}

function clusterBootstrapBA(
  rows: DiagRow[],
  clusterKeyFn: (r: DiagRow) => string,
  predFn: (r: DiagRow) => boolean,
  labelFn: (r: DiagRow) => boolean,
  B = 250,
): { prec: [number, number]; rec: [number, number]; spec: [number, number]; ba: [number, number] } {
  const clusters = new Map<string, [number, number, number, number]>();
  for (const r of rows) {
    const k = clusterKeyFn(r);
    let c = clusters.get(k);
    if (!c) {
      c = [0, 0, 0, 0];
      clusters.set(k, c);
    }
    const p = predFn(r);
    const y = labelFn(r);
    if (p && y) c[0]++;
    else if (p) c[1]++;
    else if (y) c[2]++;
    else c[3]++;
  }
  const arr = Array.from(clusters.values());
  const M = arr.length;
  const rng = createMatchRng(20260730);
  const precs: number[] = [];
  const recs: number[] = [];
  const specs: number[] = [];
  const bas: number[] = [];
  for (let b = 0; b < B; b++) {
    let tp = 0, fp = 0, fn = 0, tn = 0;
    for (let i = 0; i < M; i++) {
      const c = arr[Math.floor(rng() * M)];
      tp += c[0]; fp += c[1]; fn += c[2]; tn += c[3];
    }
    if (tp + fp > 0 && tp + fn > 0 && fp + tn > 0) {
      const rec = tp / (tp + fn);
      const spec = tn / (fp + tn);
      precs.push(tp / (tp + fp));
      recs.push(rec);
      specs.push(spec);
      bas.push((rec + spec) / 2);
    }
  }
  const q = (a: number[]): [number, number] => {
    a.sort((x, y) => x - y);
    return [a[Math.floor(a.length * 0.025)], a[Math.min(a.length - 1, Math.floor(a.length * 0.975))]];
  };
  return { prec: q(precs), rec: q(recs), spec: q(specs), ba: q(bas) };
}

function main() {
  const t0 = Date.now();
  const { rows, mirrorMismatches, clubTrainingLevels } = collectDiagnosticDataset(EVAL_SEEDS);
  const playedRows = rows.filter((r) => r.roundMinutes > 0);
  const benchRows = rows.filter((r) => r.roundMinutes === 0);
  const h3Rows = rows.filter((r) => r.hasH3);

  console.log(`DATASET: ${rows.length} rows | played(R)=${playedRows.length} | zeroMin(R)=${benchRows.length} | mirrorMismatches=${mirrorMismatches} | ${(Date.now() - t0) / 1000}s`);
  console.log(`CLUB trainingLevel dist (92 clubs): ${JSON.stringify(clubTrainingLevels)}`);

  console.log('\n=== A. EXPOSIÇÃO (H1) ===');
  console.log('Por minutos jogados NA PRÓPRIA rodada R (exposição real):');
  console.log(summarizeBucket(rows, (r) => r.roundMinutes === 0 ? '0 min' : r.roundMinutes < 45 ? '1-44 min' : r.roundMinutes < 75 ? '45-74 min' : r.roundMinutes < 90 ? '75-89 min' : '90+ min', ['0 min', '1-44 min', '45-74 min', '75-89 min', '90+ min']).join('\n'));
  console.log('Por minutos da rodada ANTERIOR R-1 (conhecidos pré-rodada):');
  console.log(summarizeBucket(rows, (r) => r.prevMinutes === 0 ? '0 min' : r.prevMinutes < 45 ? '1-44 min' : r.prevMinutes < 75 ? '45-74 min' : r.prevMinutes < 90 ? '75-89 min' : '90+ min', ['0 min', '1-44 min', '45-74 min', '75-89 min', '90+ min']).join('\n'));
  console.log('Titular vs Reserva:');
  console.log(summarizeBucket(rows, (r) => r.isStarter ? 'Titular' : 'Reserva', ['Titular', 'Reserva']).join('\n'));
  console.log('Fitness pré-rodada × Jogou na rodada R (separando fadiga de exposição):');
  console.log(
    summarizeBucket(
      rows,
      (r) => {
        const fb = r.fitness < 65 ? '<65' : r.fitness < 75 ? '65-74' : r.fitness < 85 ? '75-84' : r.fitness < 92 ? '85-91' : '92+';
        return `${fb}|${r.roundMinutes > 0 ? 'JOG' : 'NAO'}`;
      },
      ['<65|JOG', '65-74|JOG', '75-84|JOG', '85-91|JOG', '92+|JOG', '<65|NAO', '65-74|NAO', '75-84|NAO', '85-91|NAO', '92+|NAO'],
    ).join('\n'),
  );
  console.log('Por posição e idade:');
  console.log(summarizeBucket(rows, (r) => r.posGroup, ['GOL', 'DEF', 'MEI', 'ATA']).join('\n'));
  console.log(summarizeBucket(rows, (r) => r.age <= 22 ? '<=22' : r.age <= 27 ? '23-27' : r.age <= 31 ? '28-31' : '32+', ['<=22', '23-27', '28-31', '32+']).join('\n'));

  console.log('\n=== B. ATRIBUTOS FÍSICOS — AUROC ISOLADO POR ORIGEM E FAMÍLIA (H1) ===');
  const attrs: [string, (r: DiagRow) => number][] = [
    ['injuryProneness (+)', (r) => r.injuryProneness],
    ['100-muscleRecovery', (r) => 100 - r.muscleRecovery],
    ['100-impactResistance', (r) => 100 - r.impactResistance],
    ['100-jointStability', (r) => 100 - r.jointStability],
    ['100-strength', (r) => 100 - r.strength],
    ['100-fitness', (r) => 100 - r.fitness],
    ['prevMinutes (R-1)', (r) => r.prevMinutes],
    ['age', (r) => r.age],
    ['maxRecurrence', (r) => r.maxRecurrence],
  ];
  console.log('Atributo                | AnyAll | AnyJOG | MatchJ | TrainA | M:Musc | M:Jnt  | M:Cont | T:Musc | T:Jnt  | T:Cont');
  for (const [name, fn] of attrs) {
    console.log(
      [
        name.padEnd(23),
        fmtAuc(computeAUROC(rows, fn, (r) => r.anyH1)),
        fmtAuc(computeAUROC(playedRows, fn, (r) => r.anyH1)),
        fmtAuc(computeAUROC(playedRows, fn, (r) => r.matchH1)),
        fmtAuc(computeAUROC(rows, fn, (r) => r.trainH1)),
        fmtAuc(computeAUROC(playedRows, fn, (r) => r.matchMuscH1)),
        fmtAuc(computeAUROC(playedRows, fn, (r) => r.matchJointH1)),
        fmtAuc(computeAUROC(playedRows, fn, (r) => r.matchContH1)),
        fmtAuc(computeAUROC(rows, fn, (r) => r.trainMuscH1)),
        fmtAuc(computeAUROC(rows, fn, (r) => r.trainJointH1)),
        fmtAuc(computeAUROC(rows, fn, (r) => r.trainContH1)),
      ].join(' | '),
    );
  }

  console.log('\n=== C. ANATOMIA DO ERRO DA AVALIAÇÃO MÉDICA (FP/FN JUMP) ===');
  const modOrHigh = rows.filter((r) => r.overallRiskScore >= 32);
  const lowTrue = rows.filter((r) => r.overallRiskScore < 32);
  const fnTriggered = modOrHigh.filter((r) => r.medTrigFN);
  const fnNot = modOrHigh.filter((r) => !r.medTrigFN);
  const fpTriggered = lowTrue.filter((r) => r.medTrigFP);
  const fpNot = lowTrue.filter((r) => !r.medTrigFP);
  const rateH1 = (a: DiagRow[]) => `${a.filter((r) => r.anyH1).length}/${a.length} (${fmtPct(a.length ? a.filter((r) => r.anyH1).length / a.length : null)})`;
  console.log(`True score >=32 (n=${modOrHigh.length}): ${rateH1(modOrHigh)} | FN triggered: ${rateH1(fnTriggered)} | NOT FN: ${rateH1(fnNot)}`);
  console.log(`True score <32  (n=${lowTrue.length}): ${rateH1(lowTrue)} | FP triggered: ${rateH1(fpTriggered)} | NOT FP: ${rateH1(fpNot)}`);
  console.log('DM risco elevado+ vindo de FP vs genuíno:');
  const dmElev = rows.filter((r) => r.medRiskLevel === 'elevado' || r.medRiskLevel === 'alto');
  const dmElevFP = dmElev.filter((r) => r.medTrigFP);
  const dmElevReal = dmElev.filter((r) => !r.medTrigFP);
  console.log(`  DM elevado+ total: ${rateH1(dmElev)} | gerados por FP: ${rateH1(dmElevFP)} (${fmtPct(dmElevFP.length / dmElev.length)}) | sem FP: ${rateH1(dmElevReal)}`);
  const dmBaixo = rows.filter((r) => r.medRiskLevel === 'baixo');
  const dmBaixoFN = dmBaixo.filter((r) => r.medTrigFN);
  const dmBaixoReal = dmBaixo.filter((r) => !r.medTrigFN);
  console.log(`  DM baixo total:    ${rateH1(dmBaixo)} | derrubados por FN: ${rateH1(dmBaixoFN)} (${fmtPct(dmBaixoFN.length / dmBaixo.length)}) | sem FN: ${rateH1(dmBaixoReal)}`);
  console.log('Noiseless overallRiskScore monotonic bands (H1 / H3):');
  for (const band of ['<30', '30-49', '50-69', '70+']) {
    const sub1 = rows.filter((r) => (band === '<30' ? r.overallRiskScore < 30 : band === '30-49' ? r.overallRiskScore >= 30 && r.overallRiskScore < 50 : band === '50-69' ? r.overallRiskScore >= 50 && r.overallRiskScore < 70 : r.overallRiskScore >= 70));
    const sub3 = h3Rows.filter((r) => (band === '<30' ? r.overallRiskScore < 30 : band === '30-49' ? r.overallRiskScore >= 30 && r.overallRiskScore < 50 : band === '50-69' ? r.overallRiskScore >= 50 && r.overallRiskScore < 70 : r.overallRiskScore >= 70));
    console.log(`  ${band.padEnd(6)} | H1: ${rateH1(sub1)} | H3: ${sub3.filter((r) => r.anyH3).length}/${sub3.length} (${fmtPct(sub3.length ? sub3.filter((r) => r.anyH3).length / sub3.length : null)})`);
  }
  console.log('DM perceived WITHOUT FP/FN jump (noise only) bands (H1 / H3):');
  for (const band of ['baixo', 'moderado', 'elevado', 'alto']) {
    const sub1 = rows.filter((r) => riskLevelFromScore(r.medPerceivedNoJump) === band);
    const sub3 = h3Rows.filter((r) => riskLevelFromScore(r.medPerceivedNoJump) === band);
    console.log(`  ${band.padEnd(9)} | H1: ${rateH1(sub1)} | H3: ${sub3.filter((r) => r.anyH3).length}/${sub3.length} (${fmtPct(sub3.length ? sub3.filter((r) => r.anyH3).length / sub3.length : null)})`);
  }
  console.log(`Mean precision: DM=${(rows.reduce((s, r) => s + r.medPrecision, 0) / rows.length).toFixed(3)} | Coach=${(rows.reduce((s, r) => s + r.coachPrecision, 0) / rows.length).toFixed(3)}`);
  console.log(`Mean FN/FP trigger rates: DM FN=${fmtPct(fnTriggered.length / modOrHigh.length)} FP=${fmtPct(fpTriggered.length / lowTrue.length)} | Coach FN=${fmtPct(modOrHigh.filter((r) => r.coachTrigFN).length / modOrHigh.length)} FP=${fmtPct(lowTrue.filter((r) => r.coachTrigFP).length / lowTrue.length)}`);

  console.log('\n=== D. AVALIAÇÃO DO TREINADOR — ESTRATIFICAÇÃO (H1) ===');
  const coachTiers: [string, DiagRow[]][] = [
    ['conf:baixa', rows.filter((r) => r.coachConf === 'baixa')],
    ['conf:media', rows.filter((r) => r.coachConf === 'media')],
    ['conf:alta', rows.filter((r) => r.coachConf === 'alta')],
    ['riskApp<=38', rows.filter((r) => r.coachRiskAppetite <= 38)],
    ['riskApp 39-62', rows.filter((r) => r.coachRiskAppetite > 38 && r.coachRiskAppetite <= 62)],
    ['riskApp>=63', rows.filter((r) => r.coachRiskAppetite >= 63)],
    ['demand<=42', rows.filter((r) => r.coachDemandingness <= 42)],
    ['demand 43-62', rows.filter((r) => r.coachDemandingness > 42 && r.coachDemandingness <= 62)],
    ['demand>=63', rows.filter((r) => r.coachDemandingness >= 63)],
    ['Titular', rows.filter((r) => r.isStarter)],
    ['Reserva', rows.filter((r) => !r.isStarter)],
    ['Jogou R', playedRows],
    ['Não jogou R', benchRows],
  ];
  for (const [label, sub] of coachTiers) {
    const auc = computeAUROC(sub, (r) => r.coachPerceivedScore, (r) => r.anyH1);
    const aucDM = computeAUROC(sub, (r) => r.medPerceivedScore, (r) => r.anyH1);
    const aucRaw = computeAUROC(sub, (r) => r.overallRiskScore, (r) => r.anyH1);
    console.log(`  ${label.padEnd(15)} | N=${String(sub.length).padStart(6)} | ev=${String(sub.filter((r) => r.anyH1).length).padStart(4)} | AUC Trein=${fmtAuc(auc)} | DM=${fmtAuc(aucDM)} | Raw=${fmtAuc(aucRaw)}`);
  }

  console.log('\n=== E. EXPERIMENTOS DE ABLAÇÃO (AUROC + Top-20% BA/Lift em EVAL H1) ===');
  const ablateOverall = (r: DiagRow, drop: 'none' | 'prone' | 'rec' | 'imp' | 'jnt' | 'fat' | 'age' | 'recur') => {
    const pr = drop === 'prone' ? 45 : r.injuryProneness;
    const mr = drop === 'rec' ? 62 : r.muscleRecovery;
    const im = drop === 'imp' ? 58 : r.impactResistance;
    const jn = drop === 'jnt' ? 60 : r.jointStability;
    const ft = drop === 'fat' ? 0 : r.fatigueStress;
    const ag = drop === 'age' ? 0 : r.ageWear;
    const rc = drop === 'recur' ? 1 : r.maxRecurrence;
    const mS = clamp((100 - mr) * 0.45 + pr * 0.35 + ft * 0.25 + (rc - 1) * 42 + ag, 0, 100);
    const jS = clamp((100 - jn) * 0.55 + pr * 0.3 + (rc - 1) * 42 + ag * 0.65, 0, 100);
    const cS = clamp((100 - im) * 0.55 + pr * 0.2 + (rc - 1) * 34, 0, 100);
    return clamp(Math.max(mS, jS, cS) * 0.45 + pr * 0.2 + ft * 0.28 + (rc - 1) * 20, 0, 100);
  };
  const models: [string, (r: DiagRow) => number][] = [
    ['DM atual (c/ FP/FN jump)', (r) => r.medPerceivedScore],
    ['DM só ruído (sem FP/FN)', (r) => r.medPerceivedNoJump],
    ['Treinador atual', (r) => r.coachPerceivedScore],
    ['Raw overallRiskScore', (r) => r.overallRiskScore],
    ['Abl. sem injuryProneness', (r) => ablateOverall(r, 'prone')],
    ['Abl. sem muscleRecovery', (r) => ablateOverall(r, 'rec')],
    ['Abl. sem impactResistance', (r) => ablateOverall(r, 'imp')],
    ['Abl. sem jointStability', (r) => ablateOverall(r, 'jnt')],
    ['Abl. sem fatigueStress', (r) => ablateOverall(r, 'fat')],
    ['Abl. sem ageWear', (r) => ablateOverall(r, 'age')],
    ['Abl. sem recurrence', (r) => ablateOverall(r, 'recur')],
    ['Baseline: só 100-fitness', (r) => 100 - r.fitness],
    ['Baseline: só proneness', (r) => r.injuryProneness],
    ['Baseline: só prevMin(R-1)', (r) => r.prevMinutes],
    ['Fam: muscularScore', (r) => r.muscularScore],
    ['Fam: jointScore', (r) => r.jointScore],
    ['Fam: contusionScore', (r) => r.contusionScore],
  ];
  console.log('Modelo                    | AUC All | AUC JOG | AUC MatchJ | AUC Train | Top20 BA(All) | Lift(All) | Top20 BA(JOG)');
  for (const [name, fn] of models) {
    const tkAll = computeTopKMetrics(rows, fn, (r) => r.anyH1, 0.2);
    const tkJog = computeTopKMetrics(playedRows, fn, (r) => r.anyH1, 0.2);
    console.log(
      [
        name.padEnd(25),
        fmtAuc(computeAUROC(rows, fn, (r) => r.anyH1)),
        fmtAuc(computeAUROC(playedRows, fn, (r) => r.anyH1)),
        fmtAuc(computeAUROC(playedRows, fn, (r) => r.matchH1)),
        fmtAuc(computeAUROC(rows, fn, (r) => r.trainH1)),
        fmtPct(tkAll.ba, 2).padStart(13),
        (tkAll.lift ? `${tkAll.lift.toFixed(2)}x` : 'n/d').padStart(9),
        fmtPct(tkJog.ba, 2).padStart(13),
      ].join(' | '),
    );
  }

  console.log('\n=== E2. SCORES POR FAMÍLIA VS RESPECTIVA FAMÍLIA (H1) ===');
  for (const [label, sFn, yFn, sub] of [
    ['muscularScore vs match:musc (JOG)', (r: DiagRow) => r.muscularScore, (r: DiagRow) => r.matchMuscH1, playedRows],
    ['muscularScore vs train:musc (ALL)', (r: DiagRow) => r.muscularScore, (r: DiagRow) => r.trainMuscH1, rows],
    ['jointScore vs match:joint (JOG)', (r: DiagRow) => r.jointScore, (r: DiagRow) => r.matchJointH1, playedRows],
    ['jointScore vs train:joint (ALL)', (r: DiagRow) => r.jointScore, (r: DiagRow) => r.trainJointH1, rows],
    ['contusionScore vs match:cont (JOG)', (r: DiagRow) => r.contusionScore, (r: DiagRow) => r.matchContH1, playedRows],
    ['contusionScore vs train:cont (ALL)', (r: DiagRow) => r.contusionScore, (r: DiagRow) => r.trainContH1, rows],
    ['100-fitness vs match:joint (JOG)', (r: DiagRow) => 100 - r.fitness, (r: DiagRow) => r.matchJointH1, playedRows],
    ['100-strength vs match:cont (JOG)', (r: DiagRow) => 100 - r.strength, (r: DiagRow) => r.matchContH1, playedRows],
  ] as [string, (r: DiagRow) => number, (r: DiagRow) => boolean, DiagRow[]][]) {
    console.log(`  ${label.padEnd(36)} | AUC=${fmtAuc(computeAUROC(sub, sFn, yFn))} | ev=${sub.filter(yFn).length}/${sub.length}`);
  }

  console.log('\n=== F. INCERTEZA COM AGRUPAMENTO (CLUSTER BOOTSTRAP B=250 vs WILSON INGÊNUO) ===');
  const dmPred = (r: DiagRow) => r.medRiskLevel === 'elevado' || r.medRiskLevel === 'alto';
  const tp = rows.filter((r) => dmPred(r) && r.anyH1).length;
  const fp = rows.filter((r) => dmPred(r) && !r.anyH1).length;
  const fn = rows.filter((r) => !dmPred(r) && r.anyH1).length;
  const tn = rows.filter((r) => !dmPred(r) && !r.anyH1).length;
  const wPrec = wilsonCI(tp, tp + fp)!;
  const wRec = wilsonCI(tp, tp + fn)!;
  const wSpec = wilsonCI(tn, fp + tn)!;
  const byPlayer = clusterBootstrapBA(rows, (r) => `${r.seed}:${r.playerId}`, dmPred, (r) => r.anyH1);
  const byClub = clusterBootstrapBA(rows, (r) => `${r.seed}:${r.clubId}`, dmPred, (r) => r.anyH1);
  console.log(`Wilson ingênuo (H1 DM elev+):      Prec=[${fmtPct(wPrec.low)}, ${fmtPct(wPrec.high)}] (larg=${fmtPct(wPrec.high - wPrec.low)}) | Rec=[${fmtPct(wRec.low)}, ${fmtPct(wRec.high)}] (larg=${fmtPct(wRec.high - wRec.low)}) | Spec=[${fmtPct(wSpec.low)}, ${fmtPct(wSpec.high)}] (larg=${fmtPct(wSpec.high - wSpec.low)})`);
  console.log(`Cluster Player (B=250):            Prec=[${fmtPct(byPlayer.prec[0])}, ${fmtPct(byPlayer.prec[1])}] (larg=${fmtPct(byPlayer.prec[1] - byPlayer.prec[0])}) | Rec=[${fmtPct(byPlayer.rec[0])}, ${fmtPct(byPlayer.rec[1])}] (larg=${fmtPct(byPlayer.rec[1] - byPlayer.rec[0])}) | Spec=[${fmtPct(byPlayer.spec[0])}, ${fmtPct(byPlayer.spec[1])}] (larg=${fmtPct(byPlayer.spec[1] - byPlayer.spec[0])}) | BA=[${fmtPct(byPlayer.ba[0])}, ${fmtPct(byPlayer.ba[1])}]`);
  console.log(`Cluster Club   (B=250):            Prec=[${fmtPct(byClub.prec[0])}, ${fmtPct(byClub.prec[1])}] (larg=${fmtPct(byClub.prec[1] - byClub.prec[0])}) | Rec=[${fmtPct(byClub.rec[0])}, ${fmtPct(byClub.rec[1])}] (larg=${fmtPct(byClub.rec[1] - byClub.rec[0])}) | Spec=[${fmtPct(byClub.spec[0])}, ${fmtPct(byClub.spec[1])}] (larg=${fmtPct(byClub.spec[1] - byClub.spec[0])}) | BA=[${fmtPct(byClub.ba[0])}, ${fmtPct(byClub.ba[1])}]`);
  const inflP = (byPlayer.rec[1] - byPlayer.rec[0]) / (wRec.high - wRec.low);
  const inflC = (byClub.rec[1] - byClub.rec[0]) / (wRec.high - wRec.low);
  console.log(`Fator de inflação da largura do IC de Recall: Player=${inflP.toFixed(2)}x | Club=${inflC.toFixed(2)}x`);
  const byClubRaw = clusterBootstrapBA(rows, (r) => `${r.seed}:${r.clubId}`, (r) => r.overallRiskScore >= 50, (r) => r.anyH1);
  console.log(`Raw overallRiskScore>=50 Cluster Club: Prec=[${fmtPct(byClubRaw.prec[0])}, ${fmtPct(byClubRaw.prec[1])}] | Rec=[${fmtPct(byClubRaw.rec[0])}, ${fmtPct(byClubRaw.rec[1])}] | BA=[${fmtPct(byClubRaw.ba[0])}, ${fmtPct(byClubRaw.ba[1])}]`);
}

main();
