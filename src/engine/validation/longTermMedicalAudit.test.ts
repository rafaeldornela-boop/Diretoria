import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeDistribution,
  formatLongTermMedicalAuditMarkdown,
  poissonRatePer1000CI,
  runLongTermMedicalAudit,
} from './longTermMedicalAudit';

test('1. helpers estatísticos de distribuição e taxa Poisson/Byar por 1.000 min', () => {
  const d = computeDistribution([1, 2, 3, 4, 10]);
  assert.equal(d.n, 5);
  assert.equal(d.mean, 4);
  assert.equal(d.median, 3);
  assert.equal(d.min, 1);
  assert.equal(d.max, 10);

  const zeroRate = poissonRatePer1000CI(0, 1000);
  assert.equal(zeroRate.ratePer1000, 0);
  assert.equal(zeroRate.low, 0);
  assert.ok(zeroRate.high !== null && zeroRate.high > 3);

  const rate = poissonRatePer1000CI(20, 100000);
  assert.ok(rate.ratePer1000 !== null && Math.abs(rate.ratePer1000 - 0.2) < 1e-12);
  assert.ok(rate.low !== null && rate.low < 0.2);
  assert.ok(rate.high !== null && rate.high > 0.2);
});

test('2. auditoria de longo prazo Etapa 7.8A é determinística e respeita invariantes profissionais', () => {
  const cfg = {
    label: 'teste_curto',
    scenarios: [
      {
        userClubId: 'flamengo',
        seeds: [202699],
        seasonsPerSeed: 1,
        maxRoundsPerSeason: 5,
      },
    ],
    includeAIClubs: true,
  };
  const a = runLongTermMedicalAudit(cfg);
  const b = runLongTermMedicalAudit(cfg);

  assert.equal(a.totals.totalNewInjuries, b.totals.totalNewInjuries);
  assert.equal(a.totals.totalMinutesExposed, b.totals.totalMinutesExposed);
  assert.equal(a.recovery.clearedInjuriesObserved, b.recovery.clearedInjuriesObserved);
  assert.deepEqual(a.totals.byFamily, b.totals.byFamily);
  assert.deepEqual(a.institutional.staffPayrollUserRuns, b.institutional.staffPayrollUserRuns);

  // Invariante crítico: altas clínicas profissionais nunca excedem lesões profissionais com ausência
  assert.ok(
    a.recovery.clearedInjuriesObserved <= a.totals.withAbsence,
    `Altas (${a.recovery.clearedInjuriesObserved}) não podem exceder lesões profissionais com ausência (${a.totals.withAbsence})`,
  );

  // Clubes IA possuem suporte institucional implícito (nunca zero global)
  const aiCapLabels = a.institutional.byCapacityLabel.map((c) => c.key);
  assert.ok(aiCapLabels.length >= 2);
  assert.ok(a.byDivision.some((d) => d.key === 'br_a (T1)'));
  assert.ok(a.byDivision.some((d) => d.key === 'br_d (T4)'));

  // Folha salarial usa fonte única canônica
  const sp = a.institutional.staffPayrollUserRuns[0];
  assert.ok(sp.weeklyTotalStaffPayroll > 0);
  assert.equal(sp.cumulativeSeasonStaffPayroll, sp.weeklyTotalStaffPayroll * sp.roundsObserved);

  // Sem Brier Score
  assert.equal(a.methodologyNotes.brierScoreComputed, false);
  assert.equal(a.methodologyNotes.usesCanonicalResolveClubMedicalSupport, true);
  assert.equal(a.methodologyNotes.usesCanonicalComputeWeeklyStaffPayroll, true);

  // Relatório Markdown renderiza seções obrigatórias
  const md = formatLongTermMedicalAuditMarkdown(a);
  assert.match(md, /1\. Lesões por Família/);
  assert.match(md, /4\. Recuperação, Recondicionamento e Recorrência/);
  assert.match(md, /6\. Estrutura Institucional/);
  assert.match(md, /7\. Comportamento e Psicologia da Saúde/);
});
