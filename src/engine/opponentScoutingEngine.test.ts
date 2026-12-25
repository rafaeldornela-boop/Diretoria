import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type {
  ClubStaffCoach,
  FormationKey,
  GameState,
  MatchEvent,
  TacticsConfig,
} from '../types/game';
import {
  applyCoachOpponentPreparationToTactics,
  formatOpponentIntelForStaffPrompt,
  generateOpponentScoutReport,
  interpretOpponentReport,
  migrateOpponentScoutingState,
  persistOpponentIntel,
  prepareNextMatchOpponentIntel,
  type OpponentObservedMatchSample,
} from './opponentScoutingEngine';
import { advanceRoundAndSimulateOthers, createNewGameState } from './seasonEngine';
import { migrateParsedSave } from './saveMigration';

function buildBaseState(): GameState {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  state.currentRound = 8;
  return state;
}

function getOpponentId(state: GameState): string {
  const ids = Object.keys(state.clubs).filter((id) => id !== state.userClubId);
  assert.ok(ids.length > 0, 'Expected at least one opponent club');
  return ids[0];
}

function makeCounterAttackEvents(fixtureId: string, oppIsHome: boolean): MatchEvent[] {
  const oppSide: 'home' | 'away' = oppIsHome ? 'home' : 'away';
  const otherSide: 'home' | 'away' = oppIsHome ? 'away' : 'home';
  return [
    {
      id: `${fixtureId}_e1`,
      minute: 18,
      team: oppSide,
      type: 'goal',
      playerId: 'opp_fw_1',
      playerName: 'Bruno Rápido',
      assistPlayerId: 'opp_mid_1',
      assistPlayerName: 'Lucas Passe',
      xg: 0.42,
      description: 'Gol de contra-ataque pela direita',
      phase: 'contra_ataque',
      corridor: 'direito',
    },
    {
      id: `${fixtureId}_e2`,
      minute: 31,
      team: oppSide,
      type: 'shot_saved',
      playerId: 'opp_fw_1',
      playerName: 'Bruno Rápido',
      xg: 0.25,
      description: 'Transição rápida pelo corredor direito',
      phase: 'transicao',
      corridor: 'direito',
    },
    {
      id: `${fixtureId}_e3`,
      minute: 44,
      team: oppSide,
      type: 'corner',
      playerId: 'opp_mid_1',
      playerName: 'Lucas Passe',
      description: 'Escanteio cobrado',
      phase: 'bola_parada',
      corridor: 'direito',
    },
    {
      id: `${fixtureId}_e4`,
      minute: 55,
      team: oppSide,
      type: 'shot_off',
      playerId: 'opp_fw_1',
      playerName: 'Bruno Rápido',
      xg: 0.19,
      description: 'Finalização após contra-ataque',
      phase: 'contra_ataque',
      corridor: 'central',
    },
    {
      id: `${fixtureId}_e5`,
      minute: 62,
      team: oppSide,
      type: 'foul',
      playerId: 'opp_cb_1',
      playerName: 'Marcos Firme',
      description: 'Falta dura no meio',
    },
    {
      id: `${fixtureId}_e6`,
      minute: 68,
      team: oppSide,
      type: 'yellow_card',
      playerId: 'opp_cb_1',
      playerName: 'Marcos Firme',
      description: 'Cartão amarelo',
    },
    {
      id: `${fixtureId}_e7`,
      minute: 74,
      team: otherSide,
      type: 'goal',
      playerId: 'other_fw_1',
      playerName: 'Rival Atacante',
      xg: 0.35,
      description: 'Gol sofrido pelo lado esquerdo',
      phase: 'bola_parada',
      corridor: 'esquerdo',
    },
    {
      id: `${fixtureId}_e8`,
      minute: 81,
      team: otherSide,
      type: 'shot_saved',
      playerId: 'other_fw_1',
      playerName: 'Rival Atacante',
      xg: 0.18,
      description: 'Chute pelo lado esquerdo',
      corridor: 'esquerdo',
    },
  ];
}

function makeRichHistory(
  rounds: number[],
  formations: FormationKey[],
): OpponentObservedMatchSample[] {
  return rounds.map((round, idx) => {
    const fixtureId = `obs_r${round}_${idx}`;
    const isHome = idx % 2 === 0;
    return {
      fixtureId,
      round,
      isHome,
      goalsFor: 2,
      goalsAgainst: 1,
      xgFor: 1.7,
      xgAgainst: 1.05,
      formation: formations[idx % formations.length],
      events: makeCounterAttackEvents(fixtureId, isHome),
    };
  });
}

function makeCoach(overrides: Partial<ClubStaffCoach>): ClubStaffCoach {
  return {
    id: overrides.id ?? 'coach_test',
    name: overrides.name ?? 'Treinador Teste',
    style: overrides.style ?? 'Equilibrado',
    rating: overrides.rating ?? 78,
    preferredFormation: overrides.preferredFormation ?? '4-2-3-1',
    weeklyWage: 50000,
    competencies: overrides.competencies ?? { perception: 78, judgment: 78, execution: 75 },
    personalityTraits: overrides.personalityTraits ?? {
      riskAppetite: 52,
      patience: 56,
      adaptability: 62,
      demandingness: 58,
    },
  };
}

describe('opponentScoutingEngine (ETAPA 3.2)', () => {
  it('1. excellent scout + excellent coach yields high confidence, accurate reading, and coherent plan', () => {
    const state = buildBaseState();
    const oppId = getOpponentId(state);
    const history = makeRichHistory([3, 4, 5, 6, 7], ['4-2-3-1']);
    const report = generateOpponentScoutReport(state, oppId, {
      referenceRound: 8,
      scoutOverride: { id: 'sc_elite', name: 'Carlos Elite', quality: 19 },
      observedHistory: history,
    });
    const coach = makeCoach({
      name: 'Helena Analítica',
      style: 'Equilibrado',
      rating: 89,
      competencies: { perception: 88, judgment: 86, execution: 84 },
      personalityTraits: { riskAppetite: 48, patience: 60, adaptability: 72, demandingness: 65 },
    });
    const interp = interpretOpponentReport(report, coach, {
      currentTactics: { defensiveLine: 'media', mentality: 'equilibrada', pressing: 'padrao' },
    });

    assert.equal(report.confidenceLevel, 'alta');
    assert.ok(report.confidenceScore >= 78);
    assert.equal(report.perceivedFormation, '4-2-3-1');
    assert.equal(report.consistency, 'alta');
    assert.equal(report.isStale, false);
    assert.ok(report.keyPlayers.some((p) => p.playerName === 'Bruno Rápido'));
    assert.ok(report.setPieceAndTransitionNotes.length > 0);
    assert.equal(interp.perceivedReliability, 'alta');
    assert.equal(interp.decidedBy, 'coach');
    assert.equal(interp.ceoOverrideAllowed, false);
    assert.equal(interp.misreadOccurred, false);
    assert.equal(interp.matchdayTacticsAdjustment.defensiveLine, 'baixa');
    assert.ok(interp.recommendations.some((r) => r.status === 'aceita'));
  });

  it('2. excellent scout + weak coach causes misread or flawed tactical conclusion', () => {
    const state = buildBaseState();
    const oppId = getOpponentId(state);
    const history = makeRichHistory([3, 4, 5, 6, 7], ['4-2-3-1']);
    const report = generateOpponentScoutReport(state, oppId, {
      referenceRound: 8,
      scoutOverride: { id: 'sc_elite', name: 'Carlos Elite', quality: 19 },
      observedHistory: history,
    });
    const weakCoach = makeCoach({
      name: 'Júlio Teimoso',
      style: 'Ofensivo',
      rating: 56,
      competencies: { perception: 48, judgment: 50, execution: 52 },
      personalityTraits: { riskAppetite: 72, patience: 35, adaptability: 40, demandingness: 55 },
    });
    const interp = interpretOpponentReport(report, weakCoach, {
      currentTactics: { defensiveLine: 'media' },
    });

    assert.equal(report.confidenceLevel, 'alta');
    assert.equal(interp.misreadOccurred, true);
    assert.equal(interp.matchdayTacticsAdjustment.defensiveLine, 'alta');
    assert.ok(interp.recommendations.some((r) => r.isMisguided === true));
  });

  it('3. weak scout + excellent coach recognizes noise and downgrades perceived reliability', () => {
    const state = buildBaseState();
    const oppId = getOpponentId(state);
    const history = makeRichHistory([3, 4, 5, 6, 7], ['4-3-3']);
    const report = generateOpponentScoutReport(state, oppId, {
      referenceRound: 8,
      scoutOverride: { id: 'sc_weak', name: 'Pedro Novato', quality: 4 },
      observedHistory: history,
    });
    const eliteCoach = makeCoach({
      name: 'Marina Estratégica',
      style: 'Equilibrado',
      rating: 90,
      competencies: { perception: 90, judgment: 88, execution: 84 },
      personalityTraits: { riskAppetite: 44, patience: 68, adaptability: 50, demandingness: 70 },
    });
    const interp = interpretOpponentReport(report, eliteCoach);

    assert.ok(report.confidenceScore <= 52, `Expected capped weak-scout score, got ${report.confidenceScore}`);
    assert.ok(report.limitations.some((l) => l.includes('Baixa capacidade técnica')));
    assert.ok(interp.recognizedLimitations.length > 0);
    assert.ok(interp.perceivedReliability === 'baixa' || interp.perceivedReliability === 'muito_baixa');
    assert.equal(interp.misreadOccurred, false);
  });

  it('4. weak scout + weak coach results in missed warnings and low-quality reading', () => {
    const state = buildBaseState();
    const oppId = getOpponentId(state);
    const history = makeRichHistory([3, 4, 5, 6, 7], ['4-4-2']);
    const report = generateOpponentScoutReport(state, oppId, {
      referenceRound: 8,
      scoutOverride: { id: 'sc_weak', name: 'Pedro Novato', quality: 3 },
      observedHistory: history,
    });
    const weakCoach = makeCoach({
      name: 'Roberto Improvisado',
      style: 'Ofensivo',
      rating: 54,
      competencies: { perception: 45, judgment: 46, execution: 50 },
      personalityTraits: { riskAppetite: 68, patience: 35, adaptability: 50, demandingness: 45 },
    });
    const interp = interpretOpponentReport(report, weakCoach);

    assert.ok(report.confidenceScore <= 52);
    assert.ok(interp.missedWarnings.length > 0, 'Weak coach should miss observable warnings');
    assert.equal(interp.misreadOccurred, true);
  });

  it('5. few observed matches caps confidence and flags reduced sample', () => {
    const state = buildBaseState();
    const oppId = getOpponentId(state);
    const oneMatch = makeRichHistory([7], ['4-2-3-1']);
    const report = generateOpponentScoutReport(state, oppId, {
      referenceRound: 8,
      scoutOverride: { id: 'sc_elite', name: 'Carlos Elite', quality: 19 },
      observedHistory: oneMatch,
    });

    assert.equal(report.matchesObserved, 1);
    assert.ok(report.confidenceScore <= 42, `Expected 1-match cap <=42, got ${report.confidenceScore}`);
    assert.equal(report.observationBasis, 'amostra_reduzida');
    assert.ok(report.isIncomplete);
    assert.ok(report.limitations.some((l) => l.includes('apenas 1 partida')));
  });

  it('6. stale/old information severely reduces reliability and flags dados_antigos', () => {
    const state = buildBaseState();
    const oppId = getOpponentId(state);
    const oldHistory = makeRichHistory([1, 2], ['3-5-2']);
    const report = generateOpponentScoutReport(state, oppId, {
      referenceRound: 10,
      scoutOverride: { id: 'sc_elite', name: 'Carlos Elite', quality: 19 },
      observedHistory: oldHistory,
    });
    const eliteCoach = makeCoach({
      name: 'Helena Analítica',
      competencies: { perception: 86, judgment: 84, execution: 80 },
    });
    const interp = interpretOpponentReport(report, eliteCoach);

    assert.equal(report.isStale, true);
    assert.equal(report.observationBasis, 'dados_antigos');
    assert.equal(report.roundsSinceLastObservation, 8);
    assert.ok(report.confidenceScore <= 40, `Expected stale cap <=40, got ${report.confidenceScore}`);
    assert.ok(report.limitations.some((l) => l.includes('desatualizados')));
    assert.ok(interp.recommendations.every((r) => r.status === 'rejeitada' || r.status === 'adaptada'));
  });

  it('7. opponent frequently changing formation yields low consistency and structural contradiction', () => {
    const state = buildBaseState();
    const oppId = getOpponentId(state);
    const chaoticHistory = makeRichHistory(
      [3, 4, 5, 6, 7],
      ['4-3-3', '5-3-2', '3-5-2', '4-4-2', '4-1-4-1'],
    );
    const report = generateOpponentScoutReport(state, oppId, {
      referenceRound: 8,
      scoutOverride: { id: 'sc_elite', name: 'Carlos Elite', quality: 18 },
      observedHistory: chaoticHistory,
    });

    assert.equal(report.consistency, 'baixa');
    assert.ok(report.formationChangesObserved >= 3);
    assert.ok(report.confidenceScore <= 56);
    assert.ok(report.contradictions.some((c) => c.includes('Inconsistência estrutural')));
  });

  it('8. incomplete report (0 matches) leaks ZERO hidden opponent tactics or player ratings', () => {
    const state = buildBaseState();
    const oppId = getOpponentId(state);
    state.clubs[oppId].tactics.formation = '5-3-2';

    const report = generateOpponentScoutReport(state, oppId, {
      referenceRound: 1,
      observedHistory: [],
      scoutOverride: { id: 'sc_elite', name: 'Carlos Elite', quality: 20 },
    });
    const coach = makeCoach({ name: 'Treinador Prudente' });
    const interp = interpretOpponentReport(report, coach);
    const promptText = formatOpponentIntelForStaffPrompt(report, interp);

    assert.equal(report.matchesObserved, 0);
    assert.equal(report.observationBasis, 'sem_dados');
    assert.equal(report.perceivedFormation, null);
    assert.equal(report.perceivedStyle, 'Indefinido');
    assert.equal(report.isIncomplete, true);
    assert.ok(report.confidenceScore <= 18);
    assert.equal(report.keyPlayers.length, 0);
    assert.equal(interp.overallDecision, 'cautela_sem_dados');
    assert.deepEqual(interp.matchdayTacticsAdjustment, {});
    assert.equal(promptText.includes('5-3-2'), false, 'Must not leak hidden opponent formation');
    assert.equal(promptText.includes('isMisread'), false, 'Must not leak internal audit flag');
  });

  it('9. coach autonomously rejects recommendation conflicting with rigid tactical identity', () => {
    const state = buildBaseState();
    const oppId = getOpponentId(state);
    const history = makeRichHistory([3, 4, 5, 6, 7], ['4-2-3-1']);
    const report = generateOpponentScoutReport(state, oppId, {
      referenceRound: 8,
      scoutOverride: { id: 'sc_elite', name: 'Carlos Elite', quality: 18 },
      observedHistory: history,
    });
    const rigidOffensiveCoach = makeCoach({
      name: 'Sérgio Dogmático',
      style: 'Ofensivo',
      rating: 80,
      competencies: { perception: 75, judgment: 76, execution: 78 },
      personalityTraits: { riskAppetite: 75, patience: 35, adaptability: 25, demandingness: 70 },
    });
    const interp = interpretOpponentReport(report, rigidOffensiveCoach);

    const rejected = interp.recommendations.find(
      (r) => r.target === 'defensiveLine' && r.proposedValue === 'baixa',
    );
    assert.ok(rejected, 'Expected defensiveLine->baixa recommendation to be evaluated');
    assert.equal(rejected.status, 'rejeitada');
    assert.equal(rejected.appliedValue, null);
    assert.equal(interp.matchdayTacticsAdjustment.defensiveLine, undefined);
    assert.equal(interp.decidedBy, 'coach');
    assert.equal(interp.ceoOverrideAllowed, false);
  });

  it('10. coach partially applies/adapts recommendation balancing scout alert and club model', () => {
    const state = buildBaseState();
    const oppId = getOpponentId(state);
    const history = makeRichHistory([3, 4, 5, 6, 7], ['4-2-3-1']);
    const report = generateOpponentScoutReport(state, oppId, {
      referenceRound: 8,
      scoutOverride: { id: 'sc_elite', name: 'Carlos Elite', quality: 18 },
      observedHistory: history,
    });
    const balancedAdaptiveCoach = makeCoach({
      name: 'Tiago Flexível',
      style: 'Ofensivo',
      rating: 82,
      competencies: { perception: 78, judgment: 76, execution: 76 },
      personalityTraits: { riskAppetite: 55, patience: 60, adaptability: 58, demandingness: 55 },
    });
    const interp = interpretOpponentReport(report, balancedAdaptiveCoach, {
      currentTactics: { defensiveLine: 'alta' },
    });

    const adapted = interp.recommendations.find((r) => r.target === 'defensiveLine');
    assert.ok(adapted, 'Expected defensiveLine recommendation');
    assert.equal(adapted.status, 'adaptada');
    assert.equal(adapted.proposedValue, 'baixa');
    assert.equal(adapted.appliedValue, 'media');
    assert.equal(interp.matchdayTacticsAdjustment.defensiveLine, 'media');

    const baseTactics: TacticsConfig = { ...state.clubs[state.userClubId].tactics, defensiveLine: 'alta' };
    const applied = applyCoachOpponentPreparationToTactics(baseTactics, interp);
    assert.equal(baseTactics.defensiveLine, 'alta', 'Must never mutate base tactics');
    assert.equal(applied.tactics.defensiveLine, 'media');
    assert.equal(applied.appliedChanges.defensiveLine, 'media');
  });

  it('11. persists cleanly across save migration and keeps legacy saves compatible & idempotent', () => {
    const state = buildBaseState();
    // Legacy save lacking opponentScouting migrates cleanly without injecting extra keys
    const legacy: GameState = { ...state };
    delete legacy.opponentScouting;
    const migratedLegacy = migrateParsedSave(legacy);
    assert.ok(migratedLegacy);
    assert.equal(migratedLegacy.opponentScouting, undefined);

    // Partial/corrupted opponentScouting object is normalized safely
    const partial = {
      ...migratedLegacy,
      opponentScouting: { appliedFixtureIds: ['fx_dup', 'fx_dup', 123] },
    } as unknown as GameState;
    const normalizedPartial = migrateOpponentScoutingState(partial);
    assert.equal(normalizedPartial.opponentScouting?.version, 1);
    assert.deepEqual(normalizedPartial.opponentScouting?.reports, {});
    assert.deepEqual(normalizedPartial.opponentScouting?.interpretations, {});
    assert.deepEqual(normalizedPartial.opponentScouting?.appliedFixtureIds, ['fx_dup']);

    // Roundtrip with saved report + interpretation + appliedFixtureIds
    const intel = prepareNextMatchOpponentIntel(migratedLegacy);
    assert.ok(intel);
    const withIntel = persistOpponentIntel(migratedLegacy, intel, true);
    const withIntelTwice = persistOpponentIntel(withIntel, intel, true);
    assert.deepEqual(
      withIntelTwice.opponentScouting?.appliedFixtureIds,
      withIntel.opponentScouting?.appliedFixtureIds,
      'appliedFixtureIds must be idempotent',
    );
    const reloaded = migrateParsedSave(JSON.parse(JSON.stringify(withIntel)) as GameState);
    assert.ok(reloaded);
    assert.deepEqual(
      reloaded.opponentScouting?.reports[intel.reportKey],
      intel.report,
    );
    assert.deepEqual(
      reloaded.opponentScouting?.interpretations[intel.reportKey],
      intel.interpretation,
    );
    assert.ok(reloaded.opponentScouting?.appliedFixtureIds.includes(intel.report.fixtureId!));

    // Re-running migration does not duplicate or wipe anything
    const twice = migrateOpponentScoutingState(reloaded);
    assert.equal(twice, reloaded);
  });

  it('12. is strictly deterministic across repeated runs and contains zero Math.random calls', () => {
    const state = buildBaseState();
    const oppId = getOpponentId(state);
    const history = makeRichHistory([3, 4, 5, 6, 7], ['4-2-3-1', '4-3-3']);
    const coach = makeCoach({
      name: 'Determinístico Silva',
      competencies: { perception: 72, judgment: 74, execution: 70 },
    });

    const r1 = generateOpponentScoutReport(state, oppId, {
      referenceRound: 8,
      scoutOverride: { id: 'sc_mid', name: 'Olheiro Fixo', quality: 7 },
      observedHistory: history,
    });
    const r2 = generateOpponentScoutReport(state, oppId, {
      referenceRound: 8,
      scoutOverride: { id: 'sc_mid', name: 'Olheiro Fixo', quality: 7 },
      observedHistory: history,
    });
    const i1 = interpretOpponentReport(r1, coach);
    const i2 = interpretOpponentReport(r2, coach);

    assert.deepEqual(r1, r2);
    assert.deepEqual(i1, i2);

    const engineSource = fs.readFileSync(
      path.join(process.cwd(), 'src/engine/opponentScoutingEngine.ts'),
      'utf8',
    );
    assert.equal(engineSource.includes('Math.random('), false, 'Engine must not call Math.random()');
  });

  it('13. missing xG is never replaced by goals and omits synthetic xG contradictions/patterns', () => {
    const state = buildBaseState();
    const oppId = getOpponentId(state);

    // Explicitly pass matches without xG (null/undefined) — including via state.fixtures
    const noXgHistory: OpponentObservedMatchSample[] = [3, 4, 5, 6, 7].map((round, idx) => ({
      fixtureId: `no_xg_${round}`,
      round,
      isHome: idx % 2 === 0,
      goalsFor: 2,
      goalsAgainst: 1,
      xgFor: null,
      xgAgainst: null,
      formation: '4-2-3-1',
      events: makeCounterAttackEvents(`no_xg_${round}`, idx % 2 === 0),
    }));

    const report = generateOpponentScoutReport(state, oppId, {
      referenceRound: 8,
      scoutOverride: { id: 'sc_elite', name: 'Carlos Elite', quality: 19 },
      observedHistory: noXgHistory,
    });

    assert.equal(report.hasXgData, false);
    assert.equal(report.xgMatchesObserved, 0);
    assert.ok(
      report.limitations.some((l) => l.includes('sem dados reais de xG')),
      'Expected explicit limitation noting absent xG data',
    );
    assert.equal(
      report.contradictions.some((c) => /xG/i.test(c)),
      false,
      'Must never emit xG contradictions without real xG samples',
    );
    const allPatternEvidence = [
      ...report.offensivePatterns,
      ...report.defensivePatterns,
      ...report.setPieceAndTransitionNotes,
    ]
      .map((p) => p.evidence)
      .join(' ');
    assert.equal(
      /\d+(\.\d+)?\s*xG/i.test(allPatternEvidence),
      false,
      `Must never synthesize numeric xG values in evidence, got: ${allPatternEvidence}`,
    );

    // Also test via extractObservableMatchesFromState when fixture homeXg/awayXg are NaN/undefined
    const stateNoXg = buildBaseState();
    const fx = stateNoXg.fixtures.find(
      (f) => f.round === 1 && f.homeClubId !== stateNoXg.userClubId,
    );
    assert.ok(fx, 'Expected a round-1 fixture for an opponent club');
    const fixtureOppId = fx.homeClubId;
    fx.played = true;
    fx.homeGoals = 3;
    fx.awayGoals = 0;
    fx.homeXg = Number.NaN;
    fx.awayXg = Number.NaN;
    fx.events = [];
    const fromState = generateOpponentScoutReport(stateNoXg, fixtureOppId, {
      referenceRound: 8,
      scoutOverride: { id: 'sc_elite', name: 'Carlos Elite', quality: 19 },
    });
    assert.equal(fromState.hasXgData, false);
    assert.equal(fromState.xgMatchesObserved, 0);
    assert.equal(
      fromState.contradictions.some((c) => /xG/i.test(c)),
      false,
    );
  });

  it('14. coach execution competency produces real, deterministic, observable differences in applied tactics', () => {
    const state = buildBaseState();
    const oppId = getOpponentId(state);
    const history = makeRichHistory([3, 4, 5, 6, 7], ['4-2-3-1']);
    const report = generateOpponentScoutReport(state, oppId, {
      referenceRound: 8,
      scoutOverride: { id: 'sc_elite', name: 'Carlos Elite', quality: 19 },
      observedHistory: history,
    });

    const highExecCoach = makeCoach({
      id: 'coach_exec_test',
      name: 'Treinador Execução Alta',
      style: 'Equilibrado',
      rating: 84,
      competencies: { perception: 82, judgment: 82, execution: 90 },
      personalityTraits: { riskAppetite: 50, patience: 60, adaptability: 72, demandingness: 60 },
    });
    const lowExecCoach = makeCoach({
      id: 'coach_exec_test',
      name: 'Treinador Execução Baixa',
      style: 'Equilibrado',
      rating: 72,
      competencies: { perception: 82, judgment: 82, execution: 38 },
      personalityTraits: { riskAppetite: 50, patience: 60, adaptability: 72, demandingness: 60 },
    });

    const highInterp = interpretOpponentReport(report, highExecCoach, {
      currentTactics: { defensiveLine: 'media', width: 'equilibrada' },
    });
    const lowInterp = interpretOpponentReport(report, lowExecCoach, {
      currentTactics: { defensiveLine: 'media', width: 'equilibrada' },
    });
    const lowInterpRepeat = interpretOpponentReport(report, lowExecCoach, {
      currentTactics: { defensiveLine: 'media', width: 'equilibrada' },
    });

    assert.equal(highInterp.executionQuality, 'alta');
    assert.equal(lowInterp.executionQuality, 'baixa');
    assert.ok(highInterp.recommendations.every((r) => r.executionOutcome === 'completa'));
    assert.ok(
      lowInterp.recommendations.some(
        (r) => r.executionOutcome === 'parcial' || r.executionOutcome === 'imprecisa',
      ),
      'Low execution coach must produce at least one partial or imprecise execution outcome',
    );
    assert.notDeepEqual(
      lowInterp.matchdayTacticsAdjustment,
      highInterp.matchdayTacticsAdjustment,
      'Execution competency must change the effective tactical preparation, not just confidence',
    );
    assert.deepEqual(lowInterp, lowInterpRepeat, 'Execution outcome must be deterministic');
  });

  it('15. integrated advanceRoundAndSimulateOthers applies preparation cleanly without mutating base tactics, respects execution, and stays deterministic', () => {
    const setupSeasonState = (execution: number): GameState => {
      const s = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
      s.owner.coach = makeCoach({
        id: 'coach_integrated',
        name: 'Comissão Integrada',
        style: 'Equilibrado',
        rating: 82,
        competencies: { perception: 84, judgment: 84, execution },
        personalityTraits: { riskAppetite: 50, patience: 60, adaptability: 72, demandingness: 60 },
      });
      // Advance 3 rounds first so real match history exists for scouting
      let working = s;
      for (let i = 0; i < 3; i++) {
        working = advanceRoundAndSimulateOthers(working);
      }
      return working;
    };

    const baseHighA = setupSeasonState(90);
    const baseHighB = structuredClone(baseHighA);
    const baseLow = setupSeasonState(36);

    const userClubId = baseHighA.userClubId;
    const savedTacticsBefore = structuredClone(baseHighA.clubs[userClubId].tactics);
    const targetRound = baseHighA.currentRound;
    const userFx = baseHighA.fixtures.find(
      (f) =>
        f.round === targetRound &&
        !f.played &&
        (f.homeClubId === userClubId || f.awayClubId === userClubId),
    );
    assert.ok(userFx, 'Expected an unplayed user fixture in the target round');

    // Run real round simulation twice for high execution (determinism check)
    const afterHighA = advanceRoundAndSimulateOthers(baseHighA);
    const afterHighB = advanceRoundAndSimulateOthers(baseHighB);
    const afterLow = advanceRoundAndSimulateOthers(baseLow);

    // 1. Original saved tactical instructions in GameState are NEVER mutated by opponent preparation
    // (starterIds/benchIds may rotate normally post-round due to fitness/suspensions).
    const pickTacticalInstructions = (t: TacticsConfig) => ({
      formation: t.formation,
      mentality: t.mentality,
      defensiveLine: t.defensiveLine,
      pressing: t.pressing,
      passingStyle: t.passingStyle,
      tempo: t.tempo,
      width: t.width,
      slotRoles: t.slotRoles,
    });
    assert.deepEqual(
      pickTacticalInstructions(afterHighA.clubs[userClubId].tactics),
      pickTacticalInstructions(savedTacticsBefore),
      'Base saved tactics must never be mutated by pre-match opponent preparation',
    );
    assert.deepEqual(
      pickTacticalInstructions(afterLow.clubs[userClubId].tactics),
      pickTacticalInstructions(savedTacticsBefore),
      'Base saved tactics must never be mutated under low execution either',
    );

    // 2. Fixture marked applied & intel persisted idempotently
    assert.ok(afterHighA.opponentScouting?.appliedFixtureIds.includes(userFx.id));
    const reportKey = `fx:${userFx.id}`;
    const highInterp = afterHighA.opponentScouting?.interpretations[reportKey];
    const lowInterp = afterLow.opponentScouting?.interpretations[reportKey];
    assert.ok(highInterp, 'Expected persisted coach interpretation for high execution');
    assert.ok(lowInterp, 'Expected persisted coach interpretation for low execution');
    assert.equal(highInterp.decidedBy, 'coach');
    assert.equal(highInterp.ceoOverrideAllowed, false);
    assert.equal(highInterp.executionQuality, 'alta');
    assert.equal(lowInterp.executionQuality, 'baixa');

    // 3. Re-running advanceRoundAndSimulateOthers on already-played round doesn't duplicate appliedFixtureIds
    const countApplied = (afterHighA.opponentScouting?.appliedFixtureIds || []).filter(
      (id) => id === userFx.id,
    ).length;
    assert.equal(countApplied, 1);

    // 4. Determinism across identical executions
    const fxA = afterHighA.fixtures.find((f) => f.id === userFx.id)!;
    const fxB = afterHighB.fixtures.find((f) => f.id === userFx.id)!;
    assert.deepEqual(
      afterHighA.opponentScouting?.reports[reportKey],
      afterHighB.opponentScouting?.reports[reportKey],
    );
    assert.deepEqual(highInterp, afterHighB.opponentScouting?.interpretations[reportKey]);
    assert.equal(fxA.homeGoals, fxB.homeGoals);
    assert.equal(fxA.awayGoals, fxB.awayGoals);
  });

  it('16. Bounded deterministic retention (Item F): caps reports, interpretations, and appliedFixtureIds while preserving recent entries', () => {
    let state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
    const oppId = Object.keys(state.clubs).find((id) => id !== state.userClubId)!;
    const baseReport = generateOpponentScoutReport(state, oppId, { referenceRound: 5 });
    const baseInterp = interpretOpponentReport(baseReport, state.owner.coach);

    // Persist 60 reports across seasons 1..3 and mark 140 fixtures applied
    for (let i = 1; i <= 60; i++) {
      const season = i <= 20 ? 1 : i <= 40 ? 2 : 3;
      const round = ((i - 1) % 20) + 1;
      const fxId = `fx_ret_${i}`;
      const key = `fx:${fxId}`;
      state = persistOpponentIntel(
        state,
        {
          reportKey: key,
          report: {
            ...baseReport,
            id: `rep_${i}`,
            fixtureId: fxId,
            generatedAtSeason: season,
            generatedAtRound: round,
          },
          interpretation: {
            ...baseInterp,
            id: `int_${i}`,
            reportId: `rep_${i}`,
            fixtureId: fxId,
          },
          reusedFromCache: false,
        },
        true,
      );
    }

    assert.ok(state.opponentScouting);
    assert.equal(Object.keys(state.opponentScouting.reports).length, 48);
    assert.equal(Object.keys(state.opponentScouting.interpretations).length, 48);
    assert.ok(state.opponentScouting.reports['fx:fx_ret_60'], 'Most recent report must be preserved');
    assert.equal(state.opponentScouting.reports['fx:fx_ret_1'], undefined, 'Oldest report must be pruned');
    assert.ok(state.opponentScouting.appliedFixtureIds.includes('fx_ret_60'));

    // Exceeding appliedFixtureIds cap via legacy save migrates cleanly and idempotently
    const oversizedApplied = Array.from({ length: 150 }, (_, idx) => `fx_old_${idx + 1}`);
    const legacyOversized = {
      ...state,
      opponentScouting: {
        ...state.opponentScouting,
        appliedFixtureIds: oversizedApplied,
      },
    };
    const migratedOnce = migrateOpponentScoutingState(legacyOversized);
    assert.equal(migratedOnce.opponentScouting!.appliedFixtureIds.length, 120);
    assert.ok(migratedOnce.opponentScouting!.appliedFixtureIds.includes('fx_old_150'));
    assert.ok(!migratedOnce.opponentScouting!.appliedFixtureIds.includes('fx_old_1'));

    const migratedTwice = migrateOpponentScoutingState(migratedOnce);
    assert.equal(migratedTwice, migratedOnce, 'Migration must be idempotent once within limits');
  });
});
