/**
 * CLI entrypoint for Etapa 7.8A long-term statistical medical audit.
 *
 * Example:
 *   npx tsx src/engine/validation/runLongTermMedicalAudit.ts --clubs flamengo,bahia,guarani,portuguesa_sp --seeds 202611,202612 --seasons 1 --out-md /tmp/audit-78a.md --out-json /tmp/audit-78a.json
 */

import { writeFileSync } from 'node:fs';
import {
  formatLongTermMedicalAuditMarkdown,
  runLongTermMedicalAudit,
  type AuditConfig,
} from './longTermMedicalAudit';
import { EVAL_SEEDS } from './medicalValidationHarness';

function parseArgs(argv: string[]): { config: AuditConfig; outMd?: string; outJson?: string } {
  let label = 'Etapa 7.8A';
  let clubs = ['flamengo', 'bahia', 'guarani', 'portuguesa_sp'];
  let seeds: number[] = [...EVAL_SEEDS];
  let seasonsPerSeed = 1;
  let maxRoundsPerSeason: number | undefined;
  let outMd: string | undefined;
  let outJson: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--label' && next) {
      i += 1;
      label = next;
    } else if (arg === '--clubs' && next) {
      i += 1;
      clubs = next
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === '--seeds' && next) {
      i += 1;
      const parsed = next
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n));
      if (parsed.length === 0) throw new Error(`Seeds inválidas: ${next}`);
      seeds = parsed;
    } else if (arg === '--seasons' && next) {
      i += 1;
      const n = Number(next);
      if (!Number.isInteger(n) || n < 1) throw new Error(`--seasons inválido: ${next}`);
      seasonsPerSeed = n;
    } else if (arg === '--rounds' && next) {
      i += 1;
      const n = Number(next);
      if (!Number.isInteger(n) || n < 1) throw new Error(`--rounds inválido: ${next}`);
      maxRoundsPerSeason = n;
    } else if (arg === '--out-md' && next) {
      i += 1;
      outMd = next;
    } else if (arg === '--out-json' && next) {
      i += 1;
      outJson = next;
    }
  }

  return {
    config: {
      label,
      scenarios: clubs.map((userClubId) => ({
        userClubId,
        seeds,
        seasonsPerSeed,
        maxRoundsPerSeason,
      })),
      includeAIClubs: true,
    },
    outMd,
    outJson,
  };
}

function main(): void {
  const { config, outMd, outJson } = parseArgs(process.argv.slice(2));
  const report = runLongTermMedicalAudit(config);
  const md = formatLongTermMedicalAuditMarkdown(report);
  process.stdout.write(`${md}\n`);
  if (outMd) {
    writeFileSync(outMd, md, 'utf8');
    process.stderr.write(`Relatório Markdown salvo em ${outMd}\n`);
  }
  if (outJson) {
    writeFileSync(outJson, JSON.stringify(report, null, 2), 'utf8');
    process.stderr.write(`Relatório JSON salvo em ${outJson}\n`);
  }
}

main();
