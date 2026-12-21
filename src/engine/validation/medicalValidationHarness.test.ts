import assert from 'node:assert/strict';
import test from 'node:test';
import { createNewGameState } from '../seasonEngine';
import type { ActivePlayerInjury, GameState, InjuryHistoryEntry, Player } from '../../types/game';
import {
  DEV_SEEDS,
  EVAL_SEEDS,
  collectPreRoundSnapshots,
  extractNewInjuriesForRound,
  formatValidationReportMarkdown,
  isNonOverlappingH3Round,
  runMedicalValidation,
} from './medicalValidationHarness';
import {
  computeBinaryMetrics,
  computeMeanAndSd,
  createEmptyConfusion,
  recordConfusion,
  wilsonCI,
} from './medicalValidationMetrics';

test('1. sementes DEV e EVAL são estritamente disjuntas', () => {
  const devSet = new Set(DEV_SEEDS);
  assert.ok(DEV_SEEDS.length >= 2);
  assert.ok(EVAL_SEEDS.length >= 3);
  for (const s of EVAL_SEEDS) {
    assert.equal(devSet.has(s), false, `Seed ${s} não pode estar em DEV e EVAL simultaneamente`);
  }
});

test('2. métricas binárias e Wilson CI produzem valores exatos e tratam denominadores zero', () => {
  const c = createEmptyConfusion();
  for (let i = 0; i < 6; i++) recordConfusion(c, true, true); // TP=6
  for (let i = 0; i < 4; i++) recordConfusion(c, true, false); // FP=4
  for (let i = 0; i < 2; i++) recordConfusion(c, false, true); // FN=2
  for (let i = 0; i < 88; i++) recordConfusion(c, false, false); // TN=88

  const m = computeBinaryMetrics(c);
  assert.equal(m.n, 100);
  assert.equal(m.positives, 8);
  assert.equal(m.negatives, 92);
  assert.equal(m.predictedPositives, 10);
  assert.equal(m.precision, 0.6);
  assert.equal(m.recall, 0.75);
  assert.equal(m.specificity, 88 / 92);
  assert.equal(m.fpr, 4 / 92);
  assert.equal(m.fnr, 0.25);
  assert.equal(m.balancedAccuracy, (0.75 + 88 / 92) / 2);
  assert.equal(m.baseRate, 0.08);
  assert.equal(m.lift, 0.6 / 0.08);
  assert.equal(m.sampleStatus, 'baixa_amostra');

  assert.ok(m.precisionCI);
  assert.ok(m.precisionCI.low < 0.6 && m.precisionCI.high > 0.6);

  const empty = computeBinaryMetrics(createEmptyConfusion());
  assert.equal(empty.precision, null);
  assert.equal(empty.recall, null);
  assert.equal(empty.specificity, null);
  assert.equal(empty.balancedAccuracy, null);
  assert.equal(empty.sampleStatus, 'sem_positivos');
  assert.equal(wilsonCI(0, 0), null);

  const stats = computeMeanAndSd([0.2, 0.4, 0.6]);
  assert.ok(stats.mean !== null && Math.abs(stats.mean - 0.4) < 1e-12);
  assert.ok(stats.sd !== null && stats.sd > 0);
});

test('3. collectPreRoundSnapshots exclui jogadores com lesão ativa e usa apenas minutos da rodada anterior', () => {
  const state: GameState = createNewGameState('flamengo', undefined, { worldSeed: 202601 });
  const seniors = Object.values(state.players).filter(
    (p) => p.clubId === state.userClubId && p.squadLevel !== 'youth',
  );
  assert.ok(seniors.length >= 2);
  const injured = seniors[0];
  const healthy = seniors[1];

  const activeInjury: ActivePlayerInjury = {
    id: 'inj_preexisting',
    family: 'muscular',
    severity: 'incapacitating',
    bodyArea: 'posterior_coxa',
    label: 'Estiramento prévio',
    origin: 'match',
    startedSeason: state.season,
    startedRound: 1,
    initialRounds: 3,
    roundsRemaining: 3,
    recoveryProgress: 0,
    unavailableForMatch: true,
    aggravationRisk: 0.3,
  };

  const modifiedState: GameState = {
    ...state,
    players: {
      ...state.players,
      [injured.id]: { ...injured, activeInjury },
      [healthy.id]: {
        ...healthy,
        seasonStats: { ...healthy.seasonStats, minutes: 900 }, // high cumulative season total
      },
    },
  };

  const prevMinutes = new Map<string, number>([[healthy.id, 72]]);
  const res = collectPreRoundSnapshots(modifiedState, 202601, prevMinutes, 'user');

  assert.equal(res.excludedActiveInjuryCount, 1);
  assert.equal(
    res.snapshots.some((s) => s.playerId === injured.id),
    false,
    'Jogador já lesionado deve ser excluído',
  );

  const healthySnap = res.snapshots.find((s) => s.playerId === healthy.id);
  assert.ok(healthySnap);
  assert.equal(
    healthySnap.recentMatchMinutes,
    72,
    'Deve usar estritamente os minutos da rodada anterior, nunca o acumulado da temporada (900)',
  );
});

test('4. extractNewInjuriesForRound separa origem match/training, ignora lesões pré-existentes e não duplica por ID', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 202601 });
  const seniors = Object.values(state.players).filter(
    (p) => p.clubId === state.userClubId && p.squadLevel !== 'youth',
  );
  const pMatch = seniors[0];
  const pTrain = seniors[1];

  const oldEntry: InjuryHistoryEntry = {
    id: 'inj_old_r1',
    family: 'contusion',
    severity: 'monitoring',
    bodyArea: 'tornozelo',
    label: 'Contusão antiga',
    origin: 'match',
    season: state.season,
    round: 1,
    roundsMissed: 1,
  };
  const newMatchEntry: InjuryHistoryEntry = {
    id: 'inj_new_match_r3',
    family: 'ligament_joint',
    severity: 'incapacitating',
    bodyArea: 'joelho',
    label: 'Entorse no joelho',
    origin: 'match',
    season: state.season,
    round: 3,
    roundsMissed: 4,
    isRecurrence: true,
  };
  const newTrainEntry: InjuryHistoryEntry = {
    id: 'inj_new_train_r3',
    family: 'muscular',
    severity: 'discomfort',
    bodyArea: 'panturrilha',
    label: 'Desconforto muscular no treino',
    origin: 'training',
    season: state.season,
    round: 3,
    roundsMissed: 0,
  };

  const beforePlayers: Record<string, Player> = {
    [pMatch.id]: { ...pMatch, injuryHistory: [oldEntry] },
    [pTrain.id]: { ...pTrain, injuryHistory: [] },
  };
  const afterPlayers: Record<string, Player> = {
    [pMatch.id]: {
      ...pMatch,
      injuryHistory: [oldEntry, newMatchEntry],
      activeInjury: {
        id: 'inj_new_match_r3', // same ID -> must NOT be double counted
        family: 'ligament_joint',
        severity: 'incapacitating',
        bodyArea: 'joelho',
        label: 'Entorse no joelho',
        origin: 'match',
        startedSeason: state.season,
        startedRound: 3,
        initialRounds: 4,
        roundsRemaining: 4,
        unavailableForMatch: true,
        aggravationRisk: 0.3,
      },
    },
    [pTrain.id]: { ...pTrain, injuryHistory: [newTrainEntry] },
  };

  const events = extractNewInjuriesForRound(beforePlayers, afterPlayers, state.season, 3);
  assert.equal(events.length, 2);

  const matchEv = events.find((e) => e.id === 'inj_new_match_r3');
  assert.ok(matchEv);
  assert.equal(matchEv.origin, 'match');
  assert.equal(matchEv.family, 'ligament_joint');
  assert.equal(matchEv.isRecurrence, true);

  const trainEv = events.find((e) => e.id === 'inj_new_train_r3');
  assert.ok(trainEv);
  assert.equal(trainEv.origin, 'training');
  assert.equal(trainEv.family, 'muscular');
  assert.equal(trainEv.roundsMissed, 0);
});

test('5. janelas H3 não-sobrepostas nunca compartilham rodadas', () => {
  const rounds = Array.from({ length: 30 }, (_, i) => i + 1).filter(isNonOverlappingH3Round);
  assert.deepEqual(rounds, [1, 4, 7, 10, 13, 16, 19, 22, 25, 28]);
  for (let i = 1; i < rounds.length; i++) {
    assert.ok(rounds[i] >= rounds[i - 1] + 3);
  }
});

test('6. execução end-to-end determinística usando os motores reais (seed curta)', () => {
  const cfg = {
    groupLabel: 'custom' as const,
    seeds: [202699],
    seasonsPerSeed: 1,
    maxRoundsPerSeason: 4,
    userClubId: 'flamengo',
    clubScope: 'all' as const,
  };
  const a = runMedicalValidation(cfg);
  const b = runMedicalValidation(cfg);

  assert.equal(a.totalPredictions, b.totalPredictions);
  assert.equal(a.totalNewInjuries, b.totalNewInjuries);
  assert.equal(a.totalExcludedActiveInjury, b.totalExcludedActiveInjury);
  assert.deepEqual(a.injuryDistribution, b.injuryDistribution);
  assert.deepEqual(
    a.horizons.H1.medical.operatingPoints.risk_elevated_plus,
    b.horizons.H1.medical.operatingPoints.risk_elevated_plus,
  );
  assert.deepEqual(
    a.horizons.H3.medical.operatingPoints.risk_elevated_plus,
    b.horizons.H3.medical.operatingPoints.risk_elevated_plus,
  );
  assert.equal(a.notes.internalScoreExported, false);
  assert.equal(a.notes.brierScoreComputed, false);
  assert.ok(a.totalClubsObserved >= 60);
  assert.ok(a.totalPredictions > 0);
  assert.ok(a.horizons.H3_nonoverlap.medical.operatingPoints.risk_elevated_plus.n > 0);

  const md = formatValidationReportMarkdown(a);
  assert.match(md, /Horizonte H1/);
  assert.match(md, /Horizonte H3/);
  assert.match(md, /H3 Não-Sobreposto/);
  assert.match(md, /Brier Score/);
  assert.match(md, /resolveClubMedicalSupport/);

  // Etapa 7.6 / 7.8A: clubes IA NÃO devem ser classificados como sem suporte médico
  assert.ok(a.institutionalSupportSummary.aiClubsObserved >= 60);
  assert.ok(
    a.institutionalSupportSummary.aiWithFitnessCoach > 0,
    'Clubes IA devem ter suporte implícito de Preparador Físico via resolveClubMedicalSupport()',
  );
  assert.ok(
    a.institutionalSupportSummary.aiWithDoctor > 0,
    'Clubes IA elegíveis devem ter suporte implícito de Médico via resolveClubMedicalSupport()',
  );
  assert.ok(
    a.institutionalSupportSummary.aiWithPhysio > 0,
    'Clubes IA elegíveis devem ter suporte implícito de Fisioterapeuta via resolveClubMedicalSupport()',
  );
  assert.ok(a.institutionalSupportSummary.userWithFitnessCoach >= 1);
  assert.ok(a.institutionalSupportSummary.userHealthParkLevelsSeen.length >= 1);
});

test('7. collectPreRoundSnapshots reutiliza resolveClubMedicalSupport e não zera suporte de clubes IA', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 202611 });
  const res = collectPreRoundSnapshots(state, 202611, new Map(), 'all');
  const aiSnaps = res.snapshots.filter((s) => !s.isUserClub);
  const userSnaps = res.snapshots.filter((s) => s.isUserClub);

  assert.ok(userSnaps.length > 0);
  assert.ok(aiSnaps.length > 0);
  assert.ok(userSnaps.every((s) => s.supportSource === 'user_staff'));
  assert.ok(aiSnaps.every((s) => s.supportSource === 'ai_implicit'));
  assert.ok(
    aiSnaps.some((s) => s.hasFitnessCoach && s.hasDoctor && s.hasPhysio && s.fitnessCoachRating !== null),
    'Clubes IA devem registrar ratings implícitos de staff médico',
  );
});

test('8. extractNewInjuriesForRound captura lesões pós-rodada carimbadas com r+1 quando habilitado', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 202611 });
  const p = Object.values(state.players).find(
    (pl) => pl.clubId === state.userClubId && pl.squadLevel !== 'youth',
  );
  assert.ok(p);

  const trainNextStamp: InjuryHistoryEntry = {
    id: 'inj_post_round_train',
    family: 'muscular',
    severity: 'incapacitating',
    bodyArea: 'panturrilha',
    label: 'Estiramento em treino pós-rodada',
    origin: 'training',
    season: state.season,
    round: 6,
    roundsMissed: 3,
  };

  const beforePlayers: Record<string, Player> = {
    [p.id]: { ...p, injuryHistory: [] },
  };
  const afterPlayers: Record<string, Player> = {
    [p.id]: { ...p, injuryHistory: [trainNextStamp] },
  };

  assert.equal(extractNewInjuriesForRound(beforePlayers, afterPlayers, state.season, 5).length, 0);
  const captured = extractNewInjuriesForRound(beforePlayers, afterPlayers, state.season, 5, {
    includeAdjacentNextRound: true,
  });
  assert.equal(captured.length, 1);
  assert.equal(captured[0].id, 'inj_post_round_train');
  assert.equal(captured[0].origin, 'training');
});

