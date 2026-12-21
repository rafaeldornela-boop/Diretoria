/**
 * CLI entrypoint for the isolated offline medical intelligence validation
 * harness (Etapa 7.3D.1).
 *
 * Examples:
 *   npx tsx src/engine/validation/runMedicalValidation.ts --group dev --seasons 1
 *   npx tsx src/engine/validation/runMedicalValidation.ts --group eval --seasons 1
 *   npx tsx src/engine/validation/runMedicalValidation.ts --seeds 202601,202602 --seasons 2 --user-club santos
 *   npx tsx src/engine/validation/runMedicalValidation.ts --group eval --seasons 1 --json /tmp/med-eval.json
 */

import { writeFileSync } from 'node:fs';
import {
  DEV_SEEDS,
  EVAL_SEEDS,
  formatValidationReportMarkdown,
  runMedicalValidation,
  type ValidationRunConfig,
} from './medicalValidationHarness';

function parseArgs(argv: string[]): { config: ValidationRunConfig; jsonPath?: string } {
  let groupLabel: ValidationRunConfig['groupLabel'] = 'eval';
  let seeds: readonly number[] = EVAL_SEEDS;
  let seasonsPerSeed = 1;
  let maxRoundsPerSeason: number | undefined;
  let userClubId = 'flamengo';
  let clubScope: 'all' | 'user' = 'all';
  let jsonPath: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--group' && next) {
      i += 1;
      if (next === 'dev') {
        groupLabel = 'dev';
        seeds = DEV_SEEDS;
      } else if (next === 'eval') {
        groupLabel = 'eval';
        seeds = EVAL_SEEDS;
      } else if (next === 'all') {
        groupLabel = 'custom';
        seeds = [...DEV_SEEDS, ...EVAL_SEEDS];
      } else {
        throw new Error(`Grupo inválido: ${next}. Use dev, eval ou all.`);
      }
    } else if (arg === '--seeds' && next) {
      i += 1;
      groupLabel = 'custom';
      const parsed = next
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n));
      if (parsed.length === 0) {
        throw new Error(`Nenhuma seed válida em --seeds ${next}`);
      }
      seeds = parsed;
    } else if (arg === '--seasons' && next) {
      i += 1;
      const n = Number(next);
      if (!Number.isInteger(n) || n < 1) throw new Error(`Valor inválido para --seasons: ${next}`);
      seasonsPerSeed = n;
    } else if (arg === '--rounds' && next) {
      i += 1;
      const n = Number(next);
      if (!Number.isInteger(n) || n < 1) throw new Error(`Valor inválido para --rounds: ${next}`);
      maxRoundsPerSeason = n;
    } else if (arg === '--user-club' && next) {
      i += 1;
      userClubId = next;
    } else if (arg === '--club-scope' && next) {
      i += 1;
      if (next !== 'all' && next !== 'user') {
        throw new Error(`Escopo inválido para --club-scope: ${next}. Use all ou user.`);
      }
      clubScope = next;
    } else if (arg === '--json' && next) {
      i += 1;
      jsonPath = next;
    }
  }

  return {
    config: {
      groupLabel,
      seeds,
      seasonsPerSeed,
      maxRoundsPerSeason,
      userClubId,
      clubScope,
    },
    jsonPath,
  };
}

function main(): void {
  const { config, jsonPath } = parseArgs(process.argv.slice(2));
  const report = runMedicalValidation(config);
  const markdown = formatValidationReportMarkdown(report);
  process.stdout.write(`${markdown}\n`);

  if (jsonPath) {
    writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    process.stderr.write(`Relatório JSON salvo em ${jsonPath}\n`);
  }
}

main();
