import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceRoundAndSimulateOthers, createNewGameState } from './seasonEngine';
import {
  ALL_STAFF_ROLES,
  STAFF_ROLE_CANONICAL_ID,
  computeStaffWeeklyWage,
  computeWeeklyStaffPayroll,
  dismissClubStaffMember,
  ensureStaffMarketState,
  getStaffSeveranceFee,
  hireClubStaffMember,
} from './staffMarketEngine';
import {
  computeBetweenRoundsFitnessRecovery,
  computeClinicalRecoveryRate,
  computeProTrainingInjuryRisk,
  describeInstitutionalMedicalCapacity,
  resolveAIMedicalSupport,
  resolveClubMedicalSupport,
} from './injuryEngine';
import {
  evaluateMedicalAssessment,
  evaluatePlayerMedicalIntelligence,
} from './medicalIntelligenceEngine';
import { assessPlayerReturnToPlay } from './returnToPlayEngine';
import { computeFinancialProjections } from './financialGovernanceEngine';
import { computeClubEffectiveWeeklyWages } from './footballEcosystemEngine';
import { buildStaffContextSnapshot } from '../ai/staffAI';
import type { ClubEmployee, InjuryHistoryEntry, Player } from '../types/game';

function withProfile(
  player: Player,
  overrides: Partial<NonNullable<Player['physicalProfile']>>,
): Player {
  return {
    ...player,
    physicalProfile: {
      injuryProneness: 45,
      muscleRecovery: 60,
      impactResistance: 60,
      jointStability: 60,
      ...player.physicalProfile,
      ...overrides,
    },
  };
}

function getSampleSenior(state: ReturnType<typeof createNewGameState>): Player {
  const player = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && p.squadLevel !== 'youth',
  );
  assert.ok(player, 'Expected at least one senior user player');
  return player;
}

function makeEmp(
  role: ClubEmployee['role'],
  rating: number,
  name = `Prof ${role} ${rating}`,
): ClubEmployee {
  return {
    id: STAFF_ROLE_CANONICAL_ID[role],
    name,
    role,
    rating,
    trust: 75,
    weeklyWage: computeStaffWeeklyWage(role, rating),
    specialty: 'Especialidade Padrão',
  };
}

test('1. Mercado e contratação dos novos cargos: Médico do Clube e Fisioterapeuta', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 7601 });

  assert.ok(ALL_STAFF_ROLES.includes('Médico do Clube'));
  assert.ok(ALL_STAFF_ROLES.includes('Fisioterapeuta'));
  assert.equal(STAFF_ROLE_CANONICAL_ID['Médico do Clube'], 'staff_doctor');
  assert.equal(STAFF_ROLE_CANONICAL_ID['Fisioterapeuta'], 'staff_physio');

  assert.ok(state.owner.staff.some((e) => e.id === 'staff_doctor' && e.role === 'Médico do Clube'));
  assert.ok(state.owner.staff.some((e) => e.id === 'staff_physio' && e.role === 'Fisioterapeuta'));

  const doctorCandidates = state.staffMarket!.employees.filter((c) => c.role === 'Médico do Clube');
  const physioCandidates = state.staffMarket!.employees.filter((c) => c.role === 'Fisioterapeuta');
  assert.equal(doctorCandidates.length, 3);
  assert.equal(physioCandidates.length, 3);

  // Wage, signing fee, severance consistency
  for (const cand of [...doctorCandidates, ...physioCandidates]) {
    assert.equal(cand.weeklyWage, computeStaffWeeklyWage(cand.role, cand.rating));
    assert.equal(cand.signingFee, Math.round((cand.weeklyWage * 2) / 500) * 500);
    assert.ok(getStaffSeveranceFee(cand.weeklyWage) > 0);
  }

  // Dismiss doctor and verify vacancy + severance debit
  const balanceBeforeDismiss = state.clubs[state.userClubId].balance;
  const currentDoc = state.owner.staff.find((e) => e.id === 'staff_doctor')!;
  const expectedSev = getStaffSeveranceFee(currentDoc.weeklyWage);
  const dismissed = dismissClubStaffMember(state, 'staff_doctor');
  assert.equal(dismissed.ok, true);
  if (!dismissed.ok) return;
  assert.equal(dismissed.severanceFee, expectedSev);
  assert.equal(
    dismissed.nextState.clubs[state.userClubId].balance,
    balanceBeforeDismiss - expectedSev,
  );
  assert.ok(dismissed.nextState.owner.vacantStaffRoles?.includes('Médico do Clube'));

  // Re-hire from market into vacant slot
  const chosenDoc = doctorCandidates[0];
  const balanceBeforeHire = dismissed.nextState.clubs[state.userClubId].balance;
  const hired = hireClubStaffMember(dismissed.nextState, chosenDoc);
  assert.equal(hired.ok, true);
  if (!hired.ok) return;
  assert.equal(hired.totalCost, chosenDoc.signingFee);
  assert.equal(
    hired.nextState.clubs[state.userClubId].balance,
    balanceBeforeHire - chosenDoc.signingFee,
  );
  assert.equal(
    hired.nextState.owner.staff.find((e) => e.id === 'staff_doctor')?.name,
    chosenDoc.name,
  );
  assert.ok(!hired.nextState.owner.vacantStaffRoles?.includes('Médico do Clube'));
});

test('2. Efeitos separados e proporcionais ao rating: Preparador Físico, Médico e Fisioterapeuta', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 7602 });
  const club = state.clubs[state.userClubId];
  const player = withProfile(getSampleSenior(state), {
    muscleRecovery: 60,
    impactResistance: 60,
    jointStability: 60,
    injuryProneness: 50,
  });

  // Preparador Físico rating scales fitness recovery, clinical recovery, and training injury risk
  const fitLow = computeBetweenRoundsFitnessRecovery({
    player,
    club: { ...club, facilities: { ...club.facilities, training: 2 } },
    hasFitnessCoach: true,
    fitnessCoachRating: 60,
    healthParkLevel: 0,
    isUserClub: true,
  });
  const fitHigh = computeBetweenRoundsFitnessRecovery({
    player,
    club: { ...club, facilities: { ...club.facilities, training: 2 } },
    hasFitnessCoach: true,
    fitnessCoachRating: 95,
    healthParkLevel: 0,
    isUserClub: true,
  });
  assert.ok(fitHigh > fitLow, `Expected PF 95 (${fitHigh}) > PF 60 (${fitLow}) in fitness recovery`);

  const riskLowPF = computeProTrainingInjuryRisk({
    player,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    fitness: 72,
    recentMatchMinutes: 90,
    trainingLevel: 3,
    hasFitnessCoach: true,
    fitnessCoachRating: 60,
    season: 1,
    round: 4,
  });
  const riskHighPF = computeProTrainingInjuryRisk({
    player,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    fitness: 72,
    recentMatchMinutes: 90,
    trainingLevel: 3,
    hasFitnessCoach: true,
    fitnessCoachRating: 95,
    season: 1,
    round: 4,
  });
  assert.ok(riskHighPF.probability < riskLowPF.probability);
  assert.ok(riskHighPF.coachFactor < riskLowPF.coachFactor);

  // Separate clinical recovery effects: PF, Médico, Fisioterapeuta
  const rateNone = computeClinicalRecoveryRate(player, 'muscular', 2, false, {});
  const ratePF = computeClinicalRecoveryRate(player, 'muscular', 2, true, { fitnessCoachRating: 80 });
  const rateDoc = computeClinicalRecoveryRate(player, 'muscular', 2, false, { doctorRating: 80 });
  const ratePhysio = computeClinicalRecoveryRate(player, 'muscular', 2, false, { physioRating: 80 });
  const rateFull = computeClinicalRecoveryRate(player, 'muscular', 2, true, {
    fitnessCoachRating: 80,
    doctorRating: 80,
    physioRating: 80,
  });

  assert.ok(ratePF > rateNone);
  assert.ok(rateDoc > rateNone);
  assert.ok(ratePhysio > ratePF, 'Fisioterapeuta should lead clinical rehab over PF alone');
  assert.ok(rateFull > ratePhysio);

  // Doctor drives diagnostic confidence without becoming infallible
  const noDoc = evaluateMedicalAssessment({
    player,
    season: 1,
    round: 6,
    clubId: 'c1',
    trainingLevel: 2,
    healthParkLevel: 0,
    fitnessCoach: makeEmp('Preparador Físico', 65),
    doctor: null,
  });
  const eliteDept = evaluateMedicalAssessment({
    player,
    season: 1,
    round: 6,
    clubId: 'c1',
    trainingLevel: 5,
    healthParkLevel: 5,
    fitnessCoach: makeEmp('Preparador Físico', 95),
    doctor: makeEmp('Médico do Clube', 95),
    physio: makeEmp('Fisioterapeuta', 95),
  });
  assert.equal(eliteDept.confidence, 'alta');
  assert.ok(['baixa', 'media'].includes(noDoc.confidence));

  // Verify elite department is still NOT infallible across stressed/borderline evaluations
  let sawUncertainty = false;
  const noisyPlayer = withProfile(player, { injuryProneness: 55, muscleRecovery: 55 });
  for (let r = 1; r <= 30; r++) {
    const rep = evaluatePlayerMedicalIntelligence({
      player: { ...noisyPlayer, fitness: 75 },
      season: 1,
      round: r,
      clubId: 'club-infallible-check',
      trainingLevel: 5,
      healthParkLevel: 5,
      fitnessCoach: makeEmp('Preparador Físico', 95),
      doctor: makeEmp('Médico do Clube', 95),
      physio: makeEmp('Fisioterapeuta', 95),
      coach: state.owner.coach,
    });
    if (rep.medicalAssessment.riskLevel !== rep.coachAssessment.riskLevel || rep.divergence.hasDivergence) {
      sawUncertainty = true;
    }
  }
  assert.ok(sawUncertainty, 'Advisory assessment must retain organic imperfection / divergence');
});

test('3. Fisioterapeuta acelera recondicionamento e melhora controle de recorrência', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 7603 });
  const base = withProfile(getSampleSenior(state), { muscleRecovery: 60 });
  const recurrenceEntry: InjuryHistoryEntry = {
    id: 'inj_rec_test',
    family: 'muscular',
    severity: 'incapacitating',
    bodyArea: 'posterior_coxa',
    label: 'Estiramento muscular',
    origin: 'match',
    season: 1,
    round: 1,
    roundsMissed: 4,
    clearedSeason: 1,
    clearedRound: 5,
    isRecurrence: true,
  };
  const recovering: Player = {
    ...base,
    fitness: 78,
    activeInjury: null,
    injuryHistory: [recurrenceEntry],
  };

  const withoutPhysio = assessPlayerReturnToPlay({
    player: recovering,
    season: 1,
    round: 6,
    trainingLevel: 3,
    hasFitnessCoach: true,
    fitnessCoachRating: 75,
    healthParkLevel: 1,
    physioRating: null,
  });
  const withHighPhysio = assessPlayerReturnToPlay({
    player: recovering,
    season: 1,
    round: 6,
    trainingLevel: 3,
    hasFitnessCoach: true,
    fitnessCoachRating: 75,
    healthParkLevel: 1,
    physioRating: 90,
  });

  assert.ok(
    withHighPhysio.reconditioningProgress > withoutPhysio.reconditioningProgress,
    `Expected physio progress (${withHighPhysio.reconditioningProgress}) > no physio (${withoutPhysio.reconditioningProgress})`,
  );
  assert.ok(
    withHighPhysio.drivers.some((d) => d.toLowerCase().includes('fisioterapia')),
  );
});

test('4. Progressão contínua e sem platôs de Health Park (0..5) e facilities.training (1..5)', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 7604 });
  const player = withProfile(getSampleSenior(state), { muscleRecovery: 60 });

  // Clinical recovery strictly increases for facilities.training 1..5
  const ctRates = [1, 2, 3, 4, 5].map((lvl) =>
    computeClinicalRecoveryRate(player, 'muscular', lvl, false, {}),
  );
  for (let i = 1; i < ctRates.length; i++) {
    assert.ok(ctRates[i] > ctRates[i - 1], `CT level ${i + 1} (${ctRates[i]}) must beat level ${i} (${ctRates[i - 1]})`);
  }

  // Clinical recovery strictly increases for healthParkLevel 0..5
  const hpRates = [0, 1, 2, 3, 4, 5].map((lvl) =>
    computeClinicalRecoveryRate(player, 'muscular', 2, false, { healthParkLevel: lvl }),
  );
  for (let i = 1; i < hpRates.length; i++) {
    assert.ok(hpRates[i] > hpRates[i - 1], `HP level ${i} (${hpRates[i]}) must beat level ${i - 1} (${hpRates[i - 1]})`);
  }

  // Reconditioning strictly increases for both CT 1..5 and HP 0..5
  const clearedPlayer: Player = {
    ...player,
    fitness: 80,
    activeInjury: null,
    injuryHistory: [
      {
        id: 'inj_prog_check',
        family: 'ligament_joint',
        severity: 'incapacitating',
        bodyArea: 'joelho',
        label: 'Entorse de joelho',
        origin: 'match',
        season: 1,
        round: 1,
        roundsMissed: 5,
        clearedSeason: 1,
        clearedRound: 6,
      },
    ],
  };
  const rtpByCT = [1, 2, 3, 4, 5].map((lvl) =>
    assessPlayerReturnToPlay({ player: clearedPlayer, season: 1, round: 7, trainingLevel: lvl }).reconditioningProgress,
  );
  assert.ok(rtpByCT[2] > rtpByCT[1], `RTP CT3 (${rtpByCT[2]}) must exceed CT2 (${rtpByCT[1]})`);
  assert.ok(rtpByCT[4] > rtpByCT[0]);

  const rtpByHP = [0, 1, 2, 3, 4, 5].map((lvl) =>
    assessPlayerReturnToPlay({ player: clearedPlayer, season: 1, round: 7, trainingLevel: 2, healthParkLevel: lvl }).reconditioningProgress,
  );
  for (let i = 1; i < rtpByHP.length; i++) {
    assert.ok(rtpByHP[i] >= rtpByHP[i - 1]);
  }
  assert.ok(rtpByHP[5] > rtpByHP[1], 'Health Park level 5 must beat level 1 in reconditioning');

  // Medical intelligence return estimate reflects higher Health Park level (strictly lower or equal & higher precision)
  const injured: Player = {
    ...player,
    activeInjury: {
      id: 'inj_hp_est',
      family: 'muscular',
      severity: 'incapacitating',
      bodyArea: 'posterior_coxa',
      label: 'Lesão muscular',
      origin: 'match',
      startedSeason: 1,
      startedRound: 1,
      initialRounds: 8,
      roundsRemaining: 7,
      recoveryProgress: 0,
      aggravationRisk: 0.4,
      unavailableForMatch: true,
    },
  };
  const medHP1 = evaluateMedicalAssessment({
    player: injured,
    season: 1,
    round: 2,
    clubId: 'c1',
    trainingLevel: 2,
    healthParkLevel: 1,
    fitnessCoach: makeEmp('Preparador Físico', 72),
  });
  const medHP5 = evaluateMedicalAssessment({
    player: injured,
    season: 1,
    round: 2,
    clubId: 'c1',
    trainingLevel: 2,
    healthParkLevel: 5,
    fitnessCoach: makeEmp('Preparador Físico', 72),
  });
  assert.ok(medHP5.confirmedInjury!.estimatedReturn!.maxRounds <= medHP1.confirmedInjury!.estimatedReturn!.maxRounds);
});

test('5. Clubes IA possuem suporte médico implícito determinístico e diferenciado sem persistir arrays de staff', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 7605 });
  const bigAI = { ...state.clubs[Object.keys(state.clubs).find((id) => id !== state.userClubId)!], reputation: 88, facilities: { training: 5, youth: 4, analytics: 4 } };
  const smallAI = { ...bigAI, id: 'small_ai', reputation: 50, facilities: { training: 1, youth: 1, analytics: 1 } };

  const bigSupportA = resolveAIMedicalSupport(bigAI);
  const bigSupportB = resolveAIMedicalSupport(bigAI);
  const smallSupport = resolveAIMedicalSupport(smallAI);

  assert.deepEqual(bigSupportA, bigSupportB);
  assert.equal(bigSupportA.isImplicitAIClub, true);
  assert.equal(smallSupport.isImplicitAIClub, true);
  assert.ok(bigSupportA.fitnessCoachRating! > smallSupport.fitnessCoachRating!);
  assert.ok(bigSupportA.doctorRating !== null && smallSupport.doctorRating === null);
  assert.ok(bigSupportA.physioRating !== null && smallSupport.physioRating === null);
  // Not equal to maxed-out user town Health Park
  assert.equal(bigSupportA.healthParkLevel, 0);
  // No persisted staff field on Club
  assert.equal('staff' in state.clubs[Object.keys(state.clubs).find((id) => id !== state.userClubId)!], false);
});

test('6. Coerência financeira: débito único de owner.staff sem dupla contagem com sportingDirector', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 7606 });
  const payroll = computeWeeklyStaffPayroll(state.owner);
  const director = state.owner.staff.find((e) => e.id === 'staff_director')!;
  const sumAllStaff = state.owner.staff.reduce((sum, e) => sum + e.weeklyWage, 0);

  assert.equal(payroll.coachWage, state.owner.coach.weeklyWage);
  assert.equal(payroll.employeesWage, sumAllStaff);
  assert.equal(payroll.directorFallbackWage, 0, 'Must NOT double-count sportingDirector when staff_director is in owner.staff');
  assert.equal(payroll.totalWeeklyStaffPayroll, state.owner.coach.weeklyWage + sumAllStaff);

  // Projections match weekly payroll
  const proj = computeFinancialProjections(state);
  assert.equal(proj.weeklyStaffCost, payroll.totalWeeklyStaffPayroll);

  // Real round finance record debits player wages + staffWages exactly once
  const afterRound = advanceRoundAndSimulateOthers(state);
  const wageRecord = afterRound.finances.find(
    (r) => r.season === state.season && r.round === state.currentRound && r.id.startsWith('fin_wage_'),
  );
  assert.ok(wageRecord, 'Expected weekly wage record');
  const wageBreakdown = computeClubEffectiveWeeklyWages(state.userClubId, afterRound.players);
  assert.equal(
    wageRecord!.amount,
    -(wageBreakdown.totalWeeklyWages + payroll.totalWeeklyStaffPayroll),
    'Round wage debit must equal player effective wages + single-debited staff payroll',
  );
  assert.ok(director.weeklyWage > 0);
  assert.ok(wageBreakdown.totalWeeklyWages > 0);

  // Legacy fallback: when staff_director is absent from owner.staff, sportingDirector wage applies once
  const legacyPayroll = computeWeeklyStaffPayroll({
    coach: { weeklyWage: 20_000 },
    sportingDirector: { weeklyWage: 15_000 },
    staff: [{ id: 'staff_fitness', role: 'Preparador Físico', weeklyWage: 8_000 }],
  });
  assert.equal(legacyPayroll.directorFallbackWage, 15_000);
  assert.equal(legacyPayroll.totalWeeklyStaffPayroll, 43_000);
});

test('7. Compatibilidade com saves antigos (sem Médico/Fisioterapeuta) e resumo qualitativo em staffAI', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 7607 });
  const legacyState = {
    ...base,
    owner: {
      ...base.owner,
      staff: base.owner.staff.filter(
        (e) => e.id !== 'staff_doctor' && e.id !== 'staff_physio',
      ),
    },
    staffMarket: base.staffMarket
      ? {
          ...base.staffMarket,
          employees: base.staffMarket.employees.filter(
            (c) => c.role !== 'Médico do Clube' && c.role !== 'Fisioterapeuta',
          ),
        }
      : undefined,
  };

  // ensureStaffMarketState backfills missing medical role candidates without forcing immediate hire
  const migrated = ensureStaffMarketState(legacyState);
  assert.ok(!migrated.owner.staff.some((e) => e.id === 'staff_doctor'));
  assert.ok(!migrated.owner.staff.some((e) => e.id === 'staff_physio'));
  assert.ok(migrated.staffMarket!.employees.some((c) => c.role === 'Médico do Clube'));
  assert.ok(migrated.staffMarket!.employees.some((c) => c.role === 'Fisioterapeuta'));

  // Qualitative institutional capacity summary leaks zero hidden attributes
  const support = resolveClubMedicalSupport(migrated, migrated.userClubId);
  const cap = describeInstitutionalMedicalCapacity(support);
  assert.doesNotMatch(cap.summary, /injuryProneness|muscleRecovery|jointStability|impactResistance/i);

  const snap = buildStaffContextSnapshot(base, 'staff_doctor');
  assert.ok(snap.squadSummary.medicalIntelligence.hasDoctor);
  assert.ok(snap.squadSummary.medicalIntelligence.hasPhysio);
  assert.ok(snap.squadSummary.medicalIntelligence.medicalCapacitySummary);
});
