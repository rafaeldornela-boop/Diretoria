import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  sortLeagueStandings,
} from '../src/engine/seasonEngine';

const WORLD_SEED = 1234;
const LIMIT_MS = 20_000;
const RUN_COUNT = 3;
const RESULT_PREFIX = 'BENCHMARK_RESULT_MS:';

function runSingleSeasonSimulation(): number {
  const start = performance.now();
  let state = createNewGameState('flamengo', undefined, { worldSeed: WORLD_SEED });
  while (state.currentRound <= state.totalRounds) {
    state = advanceRoundAndSimulateOthers(state);
  }
  const elapsedMs = performance.now() - start;

  const brATable = sortLeagueStandings(state.standings.br_a);
  assert.equal(brATable.length, 12, 'Série A must have exactly 12 clubs');
  for (const row of brATable) {
    assert.equal(row.played, 22, 'Every Série A club must play exactly 22 league matches');
  }

  return elapsedMs;
}

function computeMedian(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function runIsolatedMeasurement(scriptPath: string): number {
  const child = spawnSync(process.execPath, ['--import', 'tsx', scriptPath, '--single'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  if (child.error) {
    throw child.error;
  }
  if (child.status !== 0) {
    throw new Error(
      `Isolated benchmark run failed (exit ${child.status}): ${child.stderr || child.stdout}`,
    );
  }

  const lines = child.stdout.trim().split(/\r?\n/);
  const resultLine = lines.find((line) => line.startsWith(RESULT_PREFIX));
  if (!resultLine) {
    throw new Error(`Missing benchmark measurement output: ${child.stdout}`);
  }

  const elapsedMs = Number(resultLine.slice(RESULT_PREFIX.length));
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    throw new Error(`Invalid benchmark measurement value: ${resultLine}`);
  }
  return elapsedMs;
}

function main(): void {
  if (process.argv.includes('--single')) {
    const elapsedMs = runSingleSeasonSimulation();
    console.log(`${RESULT_PREFIX}${elapsedMs.toFixed(2)}`);
    return;
  }

  const scriptPath = fileURLToPath(import.meta.url);
  const measurements: number[] = [];

  console.log(
    `DIRETORIA | Benchmark isolado de temporada completa (seed=${WORLD_SEED}, execuções=${RUN_COUNT}, limite mediana=<${LIMIT_MS} ms)`,
  );

  for (let i = 0; i < RUN_COUNT; i++) {
    const elapsedMs = runIsolatedMeasurement(scriptPath);
    measurements.push(elapsedMs);
    console.log(`Execução ${i + 1}/${RUN_COUNT}: ${elapsedMs.toFixed(2)} ms`);
  }

  const medianMs = computeMedian(measurements);
  console.log(`Mediana: ${medianMs.toFixed(2)} ms (limite: < ${LIMIT_MS} ms)`);

  if (medianMs >= LIMIT_MS) {
    console.error(
      `FALHA: mediana de ${medianMs.toFixed(2)} ms atingiu ou ultrapassou o limite de ${LIMIT_MS} ms.`,
    );
    process.exitCode = 1;
    return;
  }

  console.log('APROVADO: mediana dentro do limite de desempenho.');
}

main();
