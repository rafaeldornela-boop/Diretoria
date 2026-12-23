import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FormationKey, PlayerRole, Position } from '../types/game';
import {
  FORMATION_SLOTS,
  computeOptimalFormationAssignmentsFromProfiles,
  evaluateFormationAssignment,
  evaluatePositionalFit,
  isRoleCompatibleWithPosition,
  type FormationAssignmentCandidate,
  type FormationSlotAssignment,
} from './tacticsEngine';

/**
 * Fully independent unpruned reference implementation of the original bitmask DP:
 * - Uses evaluatePositionalFit directly (no fast path).
 * - Uses Set deduplication and spread sort (no scratch arrays).
 * - No single-GK fast-path locking.
 * - No greedy, 2-opt, free-slot move, suffixMax, or pruneFloor pruning.
 * - Evaluates EVERY reachable state mask in exact canonical order with 1e-12 tie-breaking.
 */
function referenceOptimalFormationAssignments(
  activePlayers: readonly FormationAssignmentCandidate[],
  targetFormation: FormationKey,
): { assignments: FormationSlotAssignment[]; bestScore: number } {
  const slots = FORMATION_SLOTS[targetFormation];
  if (!slots || slots.length === 0 || activePlayers.length === 0) {
    return { assignments: [], bestScore: 0 };
  }

  const sorted = [...activePlayers].sort((a, b) => {
    const aGk = a.position === 'GOL' || a.slotPos === 'GOL' ? 0 : 1;
    const bGk = b.position === 'GOL' || b.slotPos === 'GOL' ? 0 : 1;
    if (aGk !== bGk) return aGk - bGk;
    if (a.slotIndex !== b.slotIndex) return a.slotIndex - b.slotIndex;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const ordered: FormationAssignmentCandidate[] = [];
  const seenIds = new Set<string>();
  for (const cand of sorted) {
    if (seenIds.has(cand.id)) continue;
    seenIds.add(cand.id);
    ordered.push(cand);
  }

  const m = slots.length;
  const n = Math.min(ordered.length, m);
  if (n === 0) return { assignments: [], bestScore: 0 };

  const scores: number[][] = [];
  const fits: number[][] = [];
  for (let pi = 0; pi < n; pi++) {
    const p = ordered[pi];
    const isGk = p.position === 'GOL';
    const rowScore: number[] = [];
    const rowFit: number[] = [];
    for (let si = 0; si < m; si++) {
      const slot = slots[si];
      const fit = evaluatePositionalFit(p, slot.position).fitFactor;
      const gkAlignment = isGk === (slot.position === 'GOL') ? 0 : -1.0;
      const keepPosBonus = slot.position === p.slotPos ? 0.02 : 0;
      const keepRoleBonus = isRoleCompatibleWithPosition(p.role, slot.position) ? 0.01 : 0;
      rowFit.push(fit);
      rowScore.push(fit + gkAlignment + keepPosBonus + keepRoleBonus);
    }
    scores.push(rowScore);
    fits.push(rowFit);
  }

  const totalStates = 1 << m;
  const dp = new Float64Array(totalStates).fill(-Infinity);
  const parentSlot = new Int8Array(totalStates).fill(-1);
  dp[0] = 0;

  let bestMask = -1;
  let bestScore = -Infinity;
  for (let mask = 0; mask < totalStates; mask++) {
    const cur = dp[mask];
    if (cur === -Infinity) continue;
    let k = 0;
    for (let tmp = mask; tmp !== 0; tmp &= tmp - 1) k++;
    if (k === n) {
      if (cur > bestScore + 1e-12) {
        bestScore = cur;
        bestMask = mask;
      }
      continue;
    }
    if (k > n) continue;

    for (let s = 0; s < m; s++) {
      if ((mask & (1 << s)) !== 0) continue;
      const cand = cur + scores[k][s];
      const nextMask = mask | (1 << s);
      if (cand > dp[nextMask] + 1e-12) {
        dp[nextMask] = cand;
        parentSlot[nextMask] = s;
      }
    }
  }

  const assignedSlots = new Array<number>(n);
  let cursor = bestMask;
  for (let k = n - 1; k >= 0; k--) {
    const s = parentSlot[cursor];
    assignedSlots[k] = s;
    cursor &= ~(1 << s);
  }

  const assignments: FormationSlotAssignment[] = [];
  for (let k = 0; k < n; k++) {
    const p = ordered[k];
    const s = assignedSlots[k];
    const slot = slots[s];
    const role: PlayerRole = isRoleCompatibleWithPosition(p.role, slot.position)
      ? p.role
      : slot.defaultRole;
    assignments.push({
      slotIndex: slot.slotIndex,
      playerId: p.id,
      role,
      fitFactor: fits[k][s],
    });
  }
  assignments.sort((a, b) => a.slotIndex - b.slotIndex);
  return { assignments, bestScore };
}

/**
 * Independent raw score-matrix solver pair (unpruned vs pruned with greedy + 2-opt + free-slot lower bound)
 * to stress-test arbitrary matrices including tiny deltas (1e-13..1e-8), extremes, and 3/4/5-cycle 2-opt traps.
 */
function solveRawMatrixUnpruned(
  scoreMatrix: readonly (readonly number[])[],
): { assigned: number[]; bestScore: number } {
  const n = scoreMatrix.length;
  const m = scoreMatrix[0].length;
  const totalStates = 1 << m;
  const dp = new Float64Array(totalStates).fill(-Infinity);
  const parentSlot = new Int8Array(totalStates).fill(-1);
  dp[0] = 0;
  let bestMask = -1;
  let bestScore = -Infinity;
  for (let mask = 0; mask < totalStates; mask++) {
    const cur = dp[mask];
    if (cur === -Infinity) continue;
    let k = 0;
    for (let tmp = mask; tmp !== 0; tmp &= tmp - 1) k++;
    if (k === n) {
      if (cur > bestScore + 1e-12) {
        bestScore = cur;
        bestMask = mask;
      }
      continue;
    }
    if (k > n) continue;
    for (let s = 0; s < m; s++) {
      if ((mask & (1 << s)) !== 0) continue;
      const cand = cur + scoreMatrix[k][s];
      const nextMask = mask | (1 << s);
      if (cand > dp[nextMask] + 1e-12) {
        dp[nextMask] = cand;
        parentSlot[nextMask] = s;
      }
    }
  }
  const assigned = new Array<number>(n);
  let cursor = bestMask;
  for (let k = n - 1; k >= 0; k--) {
    const s = parentSlot[cursor];
    assigned[k] = s;
    cursor &= ~(1 << s);
  }
  return { assigned, bestScore };
}

function solveRawMatrixPrunedWith2Opt(
  scoreMatrix: readonly (readonly number[])[],
): { assigned: number[]; bestScore: number; prunedCount: number; heuristicScore: number } {
  const n = scoreMatrix.length;
  const m = scoreMatrix[0].length;
  const rowMax = new Float64Array(n);
  const suffixMax = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    let mx = -Infinity;
    for (let j = 0; j < m; j++) {
      if (scoreMatrix[i][j] > mx) mx = scoreMatrix[i][j];
    }
    rowMax[i] = mx;
  }
  suffixMax[n] = 0;
  for (let i = n - 1; i >= 0; i--) suffixMax[i] = suffixMax[i + 1] + rowMax[i];

  const hAssign = new Int8Array(n);
  let usedMask = 0;
  for (let i = 0; i < n; i++) {
    let bestS = -1;
    let bestV = -Infinity;
    for (let j = 0; j < m; j++) {
      if ((usedMask & (1 << j)) !== 0) continue;
      const v = scoreMatrix[i][j];
      if (v > bestV) {
        bestV = v;
        bestS = j;
      }
    }
    usedMask |= 1 << bestS;
    hAssign[i] = bestS;
  }
  for (let pass = 0; pass < 6; pass++) {
    let improved = false;
    for (let i = 0; i < n; i++) {
      const si = hAssign[i];
      for (let j = i + 1; j < n; j++) {
        const sj = hAssign[j];
        const delta =
          scoreMatrix[i][sj] + scoreMatrix[j][si] - (scoreMatrix[i][si] + scoreMatrix[j][sj]);
        if (delta > 1e-12) {
          hAssign[i] = sj;
          hAssign[j] = si;
          improved = true;
          break;
        }
      }
    }
    if (!improved) break;
  }
  if (n < m) {
    for (let i = 0; i < n; i++) {
      const si = hAssign[i];
      let curVal = scoreMatrix[i][si];
      let bestFree = -1;
      for (let s = 0; s < m; s++) {
        if ((usedMask & (1 << s)) !== 0) continue;
        const v = scoreMatrix[i][s];
        if (v > curVal + 1e-12) {
          curVal = v;
          bestFree = s;
        }
      }
      if (bestFree >= 0) {
        usedMask = (usedMask & ~(1 << si)) | (1 << bestFree);
        hAssign[i] = bestFree;
      }
    }
  }
  let exactHeuristicScore = 0;
  for (let i = 0; i < n; i++) exactHeuristicScore += scoreMatrix[i][hAssign[i]];
  const pruneFloor = exactHeuristicScore - 1e-9;

  const totalStates = 1 << m;
  const dp = new Float64Array(totalStates).fill(-Infinity);
  const parentSlot = new Int8Array(totalStates).fill(-1);
  dp[0] = 0;
  let bestMask = -1;
  let bestScore = -Infinity;
  let prunedCount = 0;
  for (let mask = 0; mask < totalStates; mask++) {
    const cur = dp[mask];
    if (cur === -Infinity) continue;
    let k = 0;
    for (let tmp = mask; tmp !== 0; tmp &= tmp - 1) k++;
    if (k === n) {
      if (cur > bestScore + 1e-12) {
        bestScore = cur;
        bestMask = mask;
      }
      continue;
    }
    if (k > n) continue;
    if (cur + suffixMax[k] < pruneFloor) {
      prunedCount++;
      continue;
    }
    const nextSuffix = suffixMax[k + 1];
    for (let s = 0; s < m; s++) {
      if ((mask & (1 << s)) !== 0) continue;
      const cand = cur + scoreMatrix[k][s];
      if (cand + nextSuffix < pruneFloor) {
        prunedCount++;
        continue;
      }
      const nextMask = mask | (1 << s);
      if (cand > dp[nextMask] + 1e-12) {
        dp[nextMask] = cand;
        parentSlot[nextMask] = s;
      }
    }
  }
  const assigned = new Array<number>(n);
  let cursor = bestMask;
  for (let k = n - 1; k >= 0; k--) {
    const s = parentSlot[cursor];
    assigned[k] = s;
    cursor &= ~(1 << s);
  }
  return { assigned, bestScore, prunedCount, heuristicScore: exactHeuristicScore };
}

function makeRng(seedInput: number): () => number {
  let state = seedInput >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function scoreAssignment(
  players: readonly FormationAssignmentCandidate[],
  formation: FormationKey,
  assignments: readonly FormationSlotAssignment[],
): number {
  const slots = FORMATION_SLOTS[formation];
  const sorted = [...players].sort((a, b) => {
    const aGk = a.position === 'GOL' || a.slotPos === 'GOL' ? 0 : 1;
    const bGk = b.position === 'GOL' || b.slotPos === 'GOL' ? 0 : 1;
    if (aGk !== bGk) return aGk - bGk;
    if (a.slotIndex !== b.slotIndex) return a.slotIndex - b.slotIndex;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const byId = new Map<string, FormationAssignmentCandidate>();
  for (const p of sorted) {
    if (!byId.has(p.id)) byId.set(p.id, p);
  }
  let total = 0;
  for (const a of assignments) {
    const p = byId.get(a.playerId)!;
    const slot = slots[a.slotIndex];
    const isGk = p.position === 'GOL';
    const fit = evaluatePositionalFit(p, slot.position).fitFactor;
    const gkAlignment = isGk === (slot.position === 'GOL') ? 0 : -1.0;
    const keepPosBonus = slot.position === p.slotPos ? 0.02 : 0;
    const keepRoleBonus = isRoleCompatibleWithPosition(p.role, slot.position) ? 0.01 : 0;
    total += fit + gkAlignment + keepPosBonus + keepRoleBonus;
  }
  return total;
}

const ALL_FORMATIONS: readonly FormationKey[] = [
  '4-3-3',
  '4-2-3-1',
  '3-5-2',
  '4-4-2',
  '5-3-2',
  '4-1-4-1',
];

const ALL_POSITIONS: readonly Position[] = [
  'GOL',
  'ZAG',
  'LD',
  'LE',
  'VOL',
  'MC',
  'MEI',
  'PD',
  'PE',
  'ATA',
];

const ALL_ROLES: readonly PlayerRole[] = [
  'Goleiro Líbero',
  'Zagueiro Construtor',
  'Zagueiro Rebatedor',
  'Lateral Ofensivo',
  'Ala Invertido',
  'Volante Primeiro',
  'Box-to-Box',
  'Armador Avançado',
  'Falso 9',
  'Centroavante Fixo',
  'Ponta Invertido',
  'Extremo Clássico',
];

describe('Etapa 4.2 — Auditoria Matemática da DP de Formação Tática', () => {
  it('1. 2.500 cenários determinísticos com todas as formações, tamanhos e restrições de GK coincidem 100% com a DP de referência', () => {
    const rng = makeRng(20260420);
    const CASES = 2500;

    for (let c = 0; c < CASES; c++) {
      const formation = ALL_FORMATIONS[c % ALL_FORMATIONS.length];
      const count = c % 15; // 0..14 (cobre vazio, subdimensionado, exato e excedente > 11)
      const gkMode = c % 6; // 0: sem GK, 1: 1 GK, 2: 2 GKs, 3: 3 GKs, 4: aleatório, 5: linha em slot GOL
      const players: FormationAssignmentCandidate[] = [];

      for (let i = 0; i < count; i++) {
        let pPos: Position = ALL_POSITIONS[1 + Math.floor(rng() * (ALL_POSITIONS.length - 1))];
        if (gkMode === 1 && i === 0) pPos = 'GOL';
        if (gkMode === 2 && i < 2) pPos = 'GOL';
        if (gkMode === 3 && i < 3) pPos = 'GOL';
        if (gkMode === 4 && rng() < 0.16) pPos = 'GOL';

        const slotPos: Position =
          gkMode === 5 && i === 0
            ? 'GOL'
            : ALL_POSITIONS[Math.floor(rng() * ALL_POSITIONS.length)];

        const fam: Partial<Record<Position, number>> = {};
        if (rng() < 0.45) {
          const altCount = 1 + Math.floor(rng() * 3);
          for (let a = 0; a < altCount; a++) {
            const alt = ALL_POSITIONS[1 + Math.floor(rng() * (ALL_POSITIONS.length - 1))];
            fam[alt] = 40 + Math.floor(rng() * 58);
          }
        }
        const secondary: Position[] | undefined =
          rng() < 0.4
            ? [ALL_POSITIONS[1 + Math.floor(rng() * (ALL_POSITIONS.length - 1))]]
            : undefined;

        const id = rng() < 0.04 && i > 0 ? players[Math.floor(rng() * players.length)].id : `p_${i}`;
        players.push({
          id,
          position: pPos,
          secondaryPositions: secondary,
          positionFamiliarity: Object.keys(fam).length > 0 ? fam : undefined,
          overall: 55 + Math.floor(rng() * 40),
          slotIndex: Math.floor(rng() * 11),
          slotPos,
          role: ALL_ROLES[Math.floor(rng() * ALL_ROLES.length)],
        });
      }

      const ref = referenceOptimalFormationAssignments(players, formation);
      const opt = computeOptimalFormationAssignmentsFromProfiles(players, formation);

      assert.deepEqual(opt, ref.assignments, `Mismatch at case ${c} (${formation}, n=${count}, gkMode=${gkMode})`);
      const optScore = scoreAssignment(players, formation, opt);
      assert.ok(
        Math.abs(optScore - ref.bestScore) <= 1e-12,
        `Score mismatch at case ${c}: opt=${optScore} ref=${ref.bestScore}`,
      );
    }
  });

  it('2. Caso de borda: > 11 jogadores com 1 GK natural além dos 11 primeiros (regressão corrigida no canLockGk)', () => {
    const players: FormationAssignmentCandidate[] = [];
    for (let i = 0; i < 11; i++) {
      players.push({
        id: `a_${String(i).padStart(2, '0')}`,
        position: 'ZAG',
        slotIndex: i,
        slotPos: 'GOL',
        role: 'Zagueiro Rebatedor',
        overall: 70,
      });
    }
    players.push({
      id: 'z_gk',
      position: 'GOL',
      slotIndex: 10,
      slotPos: 'GOL',
      role: 'Goleiro Líbero',
      overall: 70,
    });

    const ref = referenceOptimalFormationAssignments(players, '4-3-3');
    const opt = computeOptimalFormationAssignmentsFromProfiles(players, '4-3-3');
    assert.deepEqual(opt, ref.assignments);
    assert.equal(opt.some((a) => a.playerId === 'z_gk'), false);
  });

  it('3. Matrizes com empates massivos e diferenças minúsculas (1e-13..1e-8) preservam exatamente o desempate da DP', () => {
    const rng = makeRng(999111);
    const epsilons = [0, 1e-13, 5e-13, 9e-13, 1e-12, 1.1e-12, 5e-12, 1e-10, 1e-9, 1e-8];
    let totalPruned = 0;

    for (let t = 0; t < 1200; t++) {
      const n = 4 + (t % 5); // 4..8
      const m = n + (t % 3); // n..n+2 (quadradas e retangulares)
      const eps = epsilons[t % epsilons.length];
      const baseVal = t % 2 === 0 ? 0.84 : -0.52;
      const mat: number[][] = Array.from({ length: n }, () =>
        Array.from({ length: m }, () => baseVal + Math.floor(rng() * 3) * eps),
      );

      const ref = solveRawMatrixUnpruned(mat);
      const opt = solveRawMatrixPrunedWith2Opt(mat);
      totalPruned += opt.prunedCount;

      assert.deepEqual(opt.assigned, ref.assigned, `Raw tie mismatch at t=${t} eps=${eps}`);
      assert.equal(opt.bestScore, ref.bestScore, `Raw score mismatch at t=${t} eps=${eps}`);
    }

    assert.ok(totalPruned > 0, 'O teste deve efetivamente exercitar o critério de poda');
  });

  it('4. Matrizes com valores extremos e negativos garantem admissibilidade de heuristicScore e suffixMax', () => {
    const rng = makeRng(777333);
    const scales = [
      { min: -0.55, max: 1.03 },
      { min: -100, max: -1 },
      { min: 0, max: 0 },
      { min: -50, max: 50 },
      { min: 0.45, max: 0.45 },
    ];

    for (let t = 0; t < 600; t++) {
      const sc = scales[t % scales.length];
      const n = 5 + (t % 4); // 5..8
      const m = n + (t % 2); // n..n+1
      const mat: number[][] = Array.from({ length: n }, () =>
        Array.from({ length: m }, () => sc.min + rng() * (sc.max - sc.min)),
      );

      const ref = solveRawMatrixUnpruned(mat);
      const opt = solveRawMatrixPrunedWith2Opt(mat);

      assert.ok(
        opt.heuristicScore <= ref.bestScore + 1e-12,
        `Lower bound violated at t=${t}: h=${opt.heuristicScore} opt=${ref.bestScore}`,
      );
      assert.deepEqual(opt.assigned, ref.assigned, `Extreme mismatch at t=${t}`);
      assert.ok(Math.abs(opt.bestScore - ref.bestScore) <= 1e-12);
    }
  });

  it('5. Armadilhas adversariais para 2-opt (ciclo de comprimento 3, 4 e 5) ainda encontram o ótimo global exato', () => {
    // Ciclo-3: guloso e 2-opt ficam presos em ótimo local inferior; apenas rotação de 3 linhas atinge o ótimo
    const cycle3: number[][] = [
      [1.0, 0.9, 0.0, 0.0, 0.0],
      [0.0, 1.0, 0.9, 0.0, 0.0],
      [0.9, 0.0, 1.0, 0.0, 0.0],
      [0.0, 0.0, 0.0, 0.84, 0.84],
      [0.0, 0.0, 0.0, 0.84, 0.84],
    ];
    // Ciclo-4 e ciclo-5 com ótimos globais exigindo permutações multi-ciclo e folga retangular
    const cycle5Rect: number[][] = [
      [1.0, 0.98, 0.1, 0.1, 0.1, 0.7],
      [0.1, 1.0, 0.98, 0.1, 0.1, 0.1],
      [0.1, 0.1, 1.0, 0.98, 0.1, 0.1],
      [0.1, 0.1, 0.1, 1.0, 0.98, 0.1],
      [0.98, 0.1, 0.1, 0.1, 1.0, 0.1],
    ];
    // Armadilha clássica onde guloso escolhe (0,0)=1.0 e força todas as outras linhas a perderem 0.28 cada
    const greedyTrap: number[][] = [
      [1.0, 0.92, 0.92, 0.92, 0.72, 0.72],
      [0.99, 0.72, 0.72, 0.72, 0.72, 0.72],
      [0.72, 0.99, 0.72, 0.72, 0.72, 0.72],
      [0.72, 0.72, 0.99, 0.72, 0.72, 0.72],
      [0.72, 0.72, 0.72, 0.99, 0.72, 0.72],
      [0.72, 0.72, 0.72, 0.72, 0.99, 0.72],
    ];
    // Armadilha com todos os atletas competitivos por um único corredor com notas de familiaridade explícita
    const famPlayers: FormationAssignmentCandidate[] = [
      { id: 'p0', position: 'ATA', positionFamiliarity: { PD: 90, PE: 88, MEI: 75 }, slotIndex: 0, slotPos: 'ATA', role: 'Centroavante Fixo' },
      { id: 'p1', position: 'ATA', positionFamiliarity: { PD: 89, PE: 87 }, slotIndex: 1, slotPos: 'ATA', role: 'Falso 9' },
      { id: 'p2', position: 'ATA', positionFamiliarity: { PE: 89, MEI: 70 }, slotIndex: 2, slotPos: 'ATA', role: 'Centroavante Fixo' },
      { id: 'p3', position: 'PD', secondaryPositions: ['LD', 'MEI'], slotIndex: 3, slotPos: 'PD', role: 'Extremo Clássico' },
      { id: 'p4', position: 'PD', secondaryPositions: ['PE', 'ATA'], slotIndex: 4, slotPos: 'PD', role: 'Ponta Invertido' },
      { id: 'p5', position: 'PE', secondaryPositions: ['LE'], slotIndex: 5, slotPos: 'PE', role: 'Extremo Clássico' },
      { id: 'p6', position: 'ZAG', secondaryPositions: ['VOL'], slotIndex: 6, slotPos: 'ZAG', role: 'Zagueiro Construtor' },
      { id: 'p7', position: 'ZAG', secondaryPositions: ['LD'], slotIndex: 7, slotPos: 'ZAG', role: 'Zagueiro Rebatedor' },
      { id: 'p8', position: 'MC', secondaryPositions: ['VOL', 'MEI'], slotIndex: 8, slotPos: 'MC', role: 'Box-to-Box' },
      { id: 'p9', position: 'MC', secondaryPositions: ['VOL'], slotIndex: 9, slotPos: 'MC', role: 'Armador Avançado' },
      { id: 'p10', position: 'GOL', slotIndex: 10, slotPos: 'GOL', role: 'Goleiro Líbero' },
    ];

    for (const [label, mat] of [
      ['cycle3', cycle3],
      ['cycle5Rect', cycle5Rect],
      ['greedyTrap', greedyTrap],
    ] as const) {
      const ref = solveRawMatrixUnpruned(mat);
      const opt = solveRawMatrixPrunedWith2Opt(mat);
      assert.ok(opt.heuristicScore <= ref.bestScore + 1e-12, `${label}: lower bound exceeded optimum`);
      assert.deepEqual(opt.assigned, ref.assigned, `${label}: assignment mismatch`);
      assert.equal(opt.bestScore, ref.bestScore, `${label}: score mismatch`);
    }

    for (const formation of ALL_FORMATIONS) {
      const ref = referenceOptimalFormationAssignments(famPlayers, formation);
      const opt = computeOptimalFormationAssignmentsFromProfiles(famPlayers, formation);
      assert.deepEqual(opt, ref.assignments, `famPlayers mismatch on ${formation}`);
    }
  });

  it('6. Determinismo estrito: chamadas repetidas e permutações distintas da entrada geram saída idêntica', () => {
    const base: FormationAssignmentCandidate[] = [
      { id: 'gk', position: 'GOL', slotIndex: 0, slotPos: 'GOL', role: 'Goleiro Líbero' },
      { id: 'a', position: 'ZAG', slotIndex: 2, slotPos: 'ZAG', role: 'Zagueiro Construtor' },
      { id: 'b', position: 'ZAG', slotIndex: 3, slotPos: 'ZAG', role: 'Zagueiro Rebatedor' },
      { id: 'c', position: 'LD', slotIndex: 4, slotPos: 'LD', role: 'Lateral Ofensivo' },
      { id: 'd', position: 'LE', slotIndex: 1, slotPos: 'LE', role: 'Ala Invertido' },
      { id: 'e', position: 'VOL', slotIndex: 5, slotPos: 'VOL', role: 'Volante Primeiro' },
      { id: 'f', position: 'MC', slotIndex: 6, slotPos: 'MC', role: 'Box-to-Box' },
      { id: 'g', position: 'MC', slotIndex: 7, slotPos: 'MC', role: 'Armador Avançado' },
      { id: 'h', position: 'PD', slotIndex: 10, slotPos: 'PD', role: 'Ponta Invertido' },
      { id: 'i', position: 'PE', slotIndex: 8, slotPos: 'PE', role: 'Extremo Clássico' },
      { id: 'j', position: 'ATA', slotIndex: 9, slotPos: 'ATA', role: 'Centroavante Fixo' },
    ];

    const reversed = [...base].reverse();
    const first = computeOptimalFormationAssignmentsFromProfiles(base, '4-2-3-1');
    const second = computeOptimalFormationAssignmentsFromProfiles(reversed, '4-2-3-1');
    const ref = referenceOptimalFormationAssignments(base, '4-2-3-1');
    assert.deepEqual(first, ref.assignments);
    assert.deepEqual(second, ref.assignments);
  });

  it('7. Exercita explicitamente a fronteira exata de poda (cur + suffixMax[k] próximo de pruneFloor)', () => {
    // 10 jogadores competitivos em 10 slots forçam conflitos parciais onde o 2-opt eleva pruneFloor
    const rng = makeRng(424242);
    let totalPruned = 0;
    for (let t = 0; t < 400; t++) {
      const n = 7;
      const m = 8;
      const mat: number[][] = Array.from({ length: n }, () =>
        Array.from({ length: m }, () => {
          const r = rng();
          return r < 0.2 ? 1.0 : r < 0.5 ? 0.92 : r < 0.8 ? 0.84 : 0.72;
        }),
      );
      const ref = solveRawMatrixUnpruned(mat);
      const opt = solveRawMatrixPrunedWith2Opt(mat);
      totalPruned += opt.prunedCount;
      assert.deepEqual(opt.assigned, ref.assigned, `Boundary mismatch at t=${t}`);
      assert.equal(opt.bestScore, ref.bestScore, `Boundary score mismatch at t=${t}`);
    }
    assert.ok(totalPruned > 5000, `Expected substantial pruning, got ${totalPruned}`);
  });
});

function stripNonFiniteFamiliarity(
  players: readonly FormationAssignmentCandidate[],
): FormationAssignmentCandidate[] {
  return players.map((p) => {
    if (!p.positionFamiliarity) return p;
    const clean: Partial<Record<Position, number>> = {};
    for (const [pos, val] of Object.entries(p.positionFamiliarity) as Array<[Position, number | undefined]>) {
      if (typeof val === 'number' && Number.isFinite(val)) {
        clean[pos] = val;
      }
    }
    return {
      ...p,
      positionFamiliarity: Object.keys(clean).length > 0 ? clean : undefined,
    };
  });
}

function assertValidProductionAssignment(
  players: readonly FormationAssignmentCandidate[],
  formation: FormationKey,
  label: string,
): { assignments: FormationSlotAssignment[]; evalResult: ReturnType<typeof evaluateFormationAssignment> } {
  const slots = FORMATION_SLOTS[formation];
  const uniquePlayerIds = new Set(players.map((p) => p.id));
  const expectedCount = Math.min(uniquePlayerIds.size, slots.length);

  const assignments = computeOptimalFormationAssignmentsFromProfiles(players, formation);
  const evalResult = evaluateFormationAssignment(players, formation);

  assert.equal(assignments.length, expectedCount, `${label}: unexpected assignment count`);
  assert.deepEqual(evalResult.assignments, assignments, `${label}: evaluateFormationAssignment mismatch`);

  const seenPlayers = new Set<string>();
  const seenSlots = new Set<number>();
  for (let i = 0; i < assignments.length; i++) {
    const a = assignments[i];
    assert.ok(a !== undefined && a !== null, `${label}: assignment[${i}] is undefined/null`);
    assert.equal(typeof a.playerId, 'string', `${label}: invalid playerId type`);
    assert.ok(uniquePlayerIds.has(a.playerId), `${label}: unknown playerId ${a.playerId}`);
    assert.equal(seenPlayers.has(a.playerId), false, `${label}: duplicate playerId ${a.playerId}`);
    seenPlayers.add(a.playerId);

    assert.ok(
      Number.isInteger(a.slotIndex) && a.slotIndex >= 0 && a.slotIndex < slots.length,
      `${label}: invalid slotIndex ${a.slotIndex}`,
    );
    assert.ok(slots[a.slotIndex] !== undefined, `${label}: missing formation slot ${a.slotIndex}`);
    assert.equal(seenSlots.has(a.slotIndex), false, `${label}: duplicate slotIndex ${a.slotIndex}`);
    seenSlots.add(a.slotIndex);

    assert.equal(typeof a.role, 'string', `${label}: invalid role`);
    assert.ok(a.role.length > 0, `${label}: empty role`);
    assert.ok(Number.isFinite(a.fitFactor), `${label}: non-finite fitFactor ${a.fitFactor}`);
  }

  assert.ok(Number.isFinite(evalResult.averageFit), `${label}: non-finite averageFit`);
  assert.ok(Number.isFinite(evalResult.qualityWeightedFit), `${label}: non-finite qualityWeightedFit`);
  assert.ok(Number.isFinite(evalResult.roleRetentionRate), `${label}: non-finite roleRetentionRate`);
  assert.ok(Number.isFinite(evalResult.positionRetentionRate), `${label}: non-finite positionRetentionRate`);
  assert.ok(Number.isFinite(evalResult.averageEffectiveOverall), `${label}: non-finite averageEffectiveOverall`);

  const sanitized = stripNonFiniteFamiliarity(players);
  const expectedProd = computeOptimalFormationAssignmentsFromProfiles(sanitized, formation);
  const expectedRef = referenceOptimalFormationAssignments(sanitized, formation);
  const expectedEval = evaluateFormationAssignment(sanitized, formation);

  assert.deepEqual(assignments, expectedProd, `${label}: differs from absent-familiarity production result`);
  assert.deepEqual(assignments, expectedRef.assignments, `${label}: differs from absent-familiarity reference DP`);
  assert.deepEqual(evalResult, expectedEval, `${label}: evaluation metrics differ from absent-familiarity baseline`);

  const actualScore = scoreAssignment(sanitized, formation, assignments);
  assert.ok(Number.isFinite(actualScore), `${label}: non-finite total score`);
  assert.ok(
    Math.abs(actualScore - expectedRef.bestScore) <= 1e-12,
    `${label}: score mismatch actual=${actualScore} ref=${expectedRef.bestScore}`,
  );

  return { assignments, evalResult };
}

describe('Etapa 4.2.1 — Valores não finitos em positionFamiliarity no caminho real de produção', () => {
  it('8. NaN em familiaridade posicional (incluindo matriz totalmente contaminada por NaN) é tratado como ausente sem corromper a DP', () => {
    const allOutfieldNaN: Partial<Record<Position, number>> = {
      ZAG: Number.NaN,
      LD: Number.NaN,
      LE: Number.NaN,
      VOL: Number.NaN,
      MC: Number.NaN,
      MEI: Number.NaN,
      PD: Number.NaN,
      PE: Number.NaN,
      ATA: Number.NaN,
    };

    // Todos os 10 jogadores de linha fora de posição natural com NaN em todas as posições de linha
    // (sem o guard Number.isFinite, todas as células de linha viram NaN e quebram heurística/reconstrução).
    const squadWithSingleGk: FormationAssignmentCandidate[] = [
      { id: 'gk', position: 'GOL', positionFamiliarity: { ...allOutfieldNaN, GOL: Number.NaN }, overall: 80, slotIndex: 0, slotPos: 'GOL', role: 'Goleiro Líbero' },
      ...Array.from({ length: 10 }, (_, idx) => ({
        id: `out_${idx}`,
        position: 'ATA' as Position,
        secondaryPositions: idx % 2 === 0 ? (['MC'] as Position[]) : undefined,
        positionFamiliarity: allOutfieldNaN,
        overall: 70 + idx,
        slotIndex: idx + 1,
        slotPos: 'MC' as Position,
        role: 'Centroavante Fixo' as PlayerRole,
      })),
    ];

    // Também sem nenhum GK (força canLockGk = false com toda a matriz 11x11 exposta a NaN)
    const squadWithoutGk: FormationAssignmentCandidate[] = Array.from({ length: 11 }, (_, idx) => ({
      id: `nogk_${idx}`,
      position: 'ZAG' as Position,
      positionFamiliarity: { ...allOutfieldNaN, GOL: Number.NaN },
      overall: 68 + idx,
      slotIndex: idx,
      slotPos: 'ATA' as Position,
      role: 'Zagueiro Rebatedor' as PlayerRole,
    }));

    for (const formation of ALL_FORMATIONS) {
      assertValidProductionAssignment(squadWithSingleGk, formation, `all-NaN single-GK (${formation})`);
      assertValidProductionAssignment(squadWithoutGk, formation, `all-NaN no-GK (${formation})`);
    }
  });

  it('9. Infinity e -Infinity em familiaridade posicional são tratados como ausentes (sem clamp artificial para 0.98 ou 0.75)', () => {
    // Jogador ATA em slot ZAG: sem familiaridade cai em improvisado (0.72), NÃO 0.98 (Infinity) nem 0.75 (-Infinity).
    // Jogador MC com secondaryPositions=['LD']: sem familiaridade cai em secondary (0.92), NÃO 0.98 nem 0.75.
    const playersInfinity: FormationAssignmentCandidate[] = [
      { id: 'gk', position: 'GOL', overall: 78, slotIndex: 0, slotPos: 'GOL', role: 'Goleiro Líbero' },
      { id: 'inf_imp', position: 'ATA', positionFamiliarity: { ZAG: Number.POSITIVE_INFINITY, LD: Number.POSITIVE_INFINITY }, overall: 75, slotIndex: 1, slotPos: 'ZAG', role: 'Centroavante Fixo' },
      { id: 'inf_sec', position: 'MC', secondaryPositions: ['LD'], positionFamiliarity: { LD: Number.POSITIVE_INFINITY }, overall: 76, slotIndex: 2, slotPos: 'LD', role: 'Box-to-Box' },
      { id: 'ninf_imp', position: 'ATA', positionFamiliarity: { ZAG: Number.NEGATIVE_INFINITY, LE: Number.NEGATIVE_INFINITY }, overall: 74, slotIndex: 3, slotPos: 'LE', role: 'Falso 9' },
      { id: 'ninf_sec', position: 'VOL', secondaryPositions: ['ZAG'], positionFamiliarity: { ZAG: Number.NEGATIVE_INFINITY }, overall: 77, slotIndex: 4, slotPos: 'ZAG', role: 'Volante Primeiro' },
      { id: 'p5', position: 'LE', positionFamiliarity: { PE: Number.NEGATIVE_INFINITY }, overall: 75, slotIndex: 5, slotPos: 'LE', role: 'Ala Invertido' },
      { id: 'p6', position: 'VOL', positionFamiliarity: { MC: Number.POSITIVE_INFINITY }, overall: 76, slotIndex: 6, slotPos: 'VOL', role: 'Volante Primeiro' },
      { id: 'p7', position: 'MC', positionFamiliarity: { MEI: Number.NEGATIVE_INFINITY }, overall: 77, slotIndex: 7, slotPos: 'MC', role: 'Armador Avançado' },
      { id: 'p8', position: 'PD', positionFamiliarity: { PE: Number.POSITIVE_INFINITY }, overall: 78, slotIndex: 8, slotPos: 'PD', role: 'Extremo Clássico' },
      { id: 'p9', position: 'PE', positionFamiliarity: { PD: Number.NEGATIVE_INFINITY }, overall: 79, slotIndex: 9, slotPos: 'PE', role: 'Ponta Invertido' },
      { id: 'p10', position: 'ATA', positionFamiliarity: { MEI: Number.POSITIVE_INFINITY }, overall: 81, slotIndex: 10, slotPos: 'ATA', role: 'Centroavante Fixo' },
    ];

    for (const formation of ALL_FORMATIONS) {
      const { assignments } = assertValidProductionAssignment(playersInfinity, formation, `Infinity/-Infinity (${formation})`);
      const slots = FORMATION_SLOTS[formation];
      // Verifica explicitamente que nenhum jogador recebeu o antigo clamp artificial de Infinity (0.98)
      // quando sua única familiaridade para aquele slot era Infinity.
      for (const a of assignments) {
        const p = playersInfinity.find((cand) => cand.id === a.playerId)!;
        const slotPos = slots[a.slotIndex].position;
        const famVal = p.positionFamiliarity?.[slotPos];
        if (famVal === Number.POSITIVE_INFINITY && p.position !== slotPos) {
          assert.notEqual(a.fitFactor, 0.98, `${p.id} at ${slotPos} must not receive clamped Infinity fit 0.98`);
        }
        if (famVal === Number.NEGATIVE_INFINITY && p.position !== slotPos) {
          assert.notEqual(a.fitFactor, 0.75, `${p.id} at ${slotPos} must not receive clamped -Infinity fit 0.75`);
        }
      }
    }
  });

  it('10. Combinações de NaN, Infinity, -Infinity e familiaridades finitas válidas preservam comportamento exato em 300 cenários', () => {
    const rng = makeRng(20260421);
    const nonFiniteValues = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

    for (let c = 0; c < 300; c++) {
      const formation = ALL_FORMATIONS[c % ALL_FORMATIONS.length];
      const count = 1 + (c % 13); // 1..13 (subdimensionado, exato e > 11)
      const gkMode = c % 4; // 0: sem GK, 1: 1 GK, 2: 2 GKs, 3: aleatório
      const players: FormationAssignmentCandidate[] = [];

      for (let i = 0; i < count; i++) {
        let pPos: Position = ALL_POSITIONS[1 + Math.floor(rng() * (ALL_POSITIONS.length - 1))];
        if (gkMode === 1 && i === 0) pPos = 'GOL';
        if (gkMode === 2 && i < 2) pPos = 'GOL';
        if (gkMode === 3 && rng() < 0.15) pPos = 'GOL';

        const fam: Partial<Record<Position, number>> = {};
        const entryCount = 1 + Math.floor(rng() * 5);
        for (let e = 0; e < entryCount; e++) {
          const targetPos = ALL_POSITIONS[Math.floor(rng() * ALL_POSITIONS.length)];
          if (rng() < 0.65) {
            fam[targetPos] = nonFiniteValues[Math.floor(rng() * nonFiniteValues.length)];
          } else {
            // Valores finitos válidos (incluindo extremos 0 e 100) devem continuar sendo respeitados
            fam[targetPos] = Math.floor(rng() * 101);
          }
        }

        const secondary: Position[] | undefined =
          rng() < 0.35
            ? [ALL_POSITIONS[1 + Math.floor(rng() * (ALL_POSITIONS.length - 1))]]
            : undefined;

        players.push({
          id: `nf_${c}_${i}`,
          position: pPos,
          secondaryPositions: secondary,
          positionFamiliarity: fam,
          overall: 55 + Math.floor(rng() * 40),
          slotIndex: Math.floor(rng() * 11),
          slotPos: ALL_POSITIONS[Math.floor(rng() * ALL_POSITIONS.length)],
          role: ALL_ROLES[Math.floor(rng() * ALL_ROLES.length)],
        });
      }

      assertValidProductionAssignment(players, formation, `mixed non-finite case ${c} (${formation}, n=${count})`);
    }
  });

  it('11. Determinismo sob repetições e permutações com NaN, Infinity e -Infinity misturados', () => {
    const base: FormationAssignmentCandidate[] = [
      { id: 'gk', position: 'GOL', positionFamiliarity: { ZAG: Number.NaN }, overall: 80, slotIndex: 0, slotPos: 'GOL', role: 'Goleiro Líbero' },
      { id: 'a', position: 'ZAG', positionFamiliarity: { LD: Number.NaN, VOL: Number.POSITIVE_INFINITY, MC: 82 }, overall: 78, slotIndex: 1, slotPos: 'ZAG', role: 'Zagueiro Construtor' },
      { id: 'b', position: 'ZAG', positionFamiliarity: { LE: Number.NEGATIVE_INFINITY, ZAG: Number.NaN }, overall: 77, slotIndex: 2, slotPos: 'ZAG', role: 'Zagueiro Rebatedor' },
      { id: 'c', position: 'LD', positionFamiliarity: { PD: Number.POSITIVE_INFINITY, LE: Number.NaN }, overall: 76, slotIndex: 3, slotPos: 'LD', role: 'Lateral Ofensivo' },
      { id: 'd', position: 'LE', positionFamiliarity: { PE: Number.NEGATIVE_INFINITY, LD: 75 }, overall: 75, slotIndex: 4, slotPos: 'LE', role: 'Ala Invertido' },
      { id: 'e', position: 'VOL', positionFamiliarity: { MC: Number.NaN, ZAG: Number.NEGATIVE_INFINITY }, overall: 79, slotIndex: 5, slotPos: 'VOL', role: 'Volante Primeiro' },
      { id: 'f', position: 'MC', positionFamiliarity: { MEI: Number.POSITIVE_INFINITY, VOL: Number.NaN, PD: 88 }, overall: 81, slotIndex: 6, slotPos: 'MC', role: 'Box-to-Box' },
      { id: 'g', position: 'MC', positionFamiliarity: { PE: Number.NEGATIVE_INFINITY, ATA: Number.NaN }, overall: 78, slotIndex: 7, slotPos: 'MC', role: 'Armador Avançado' },
      { id: 'h', position: 'PD', positionFamiliarity: { ATA: Number.NaN, PE: Number.POSITIVE_INFINITY }, overall: 82, slotIndex: 8, slotPos: 'PD', role: 'Ponta Invertido' },
      { id: 'i', position: 'PE', positionFamiliarity: { PD: Number.NEGATIVE_INFINITY, MEI: 90 }, overall: 80, slotIndex: 9, slotPos: 'PE', role: 'Extremo Clássico' },
      { id: 'j', position: 'ATA', positionFamiliarity: { PD: Number.NaN, PE: Number.NEGATIVE_INFINITY, MEI: Number.POSITIVE_INFINITY }, overall: 84, slotIndex: 10, slotPos: 'ATA', role: 'Centroavante Fixo' },
    ];

    const reversed = [...base].reverse();
    const rotated = [...base.slice(5), ...base.slice(0, 5)];

    for (const formation of ALL_FORMATIONS) {
      const { assignments: first, evalResult: firstEval } = assertValidProductionAssignment(
        base,
        formation,
        `determinism base (${formation})`,
      );
      for (let rep = 0; rep < 5; rep++) {
        const repeat = computeOptimalFormationAssignmentsFromProfiles(base, formation);
        const revOut = computeOptimalFormationAssignmentsFromProfiles(reversed, formation);
        const rotOut = computeOptimalFormationAssignmentsFromProfiles(rotated, formation);
        const repeatEval = evaluateFormationAssignment(base, formation);
        assert.deepEqual(repeat, first, `repeat ${rep} diverged on ${formation}`);
        assert.deepEqual(revOut, first, `reversed ${rep} diverged on ${formation}`);
        assert.deepEqual(rotOut, first, `rotated ${rep} diverged on ${formation}`);
        assert.deepEqual(repeatEval, firstEval, `eval repeat ${rep} diverged on ${formation}`);
      }
    }
  });
});
