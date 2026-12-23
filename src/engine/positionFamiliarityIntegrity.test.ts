import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { judgeMatchDecision } from './coachDecisionEngine';
import {
  COACH_JUDGMENT_ROLL_COUNT,
  buildCoachMatchProfile,
} from './coachDecisionInfrastructure';
import { createSeededRng, ensurePlayerIdentity } from './playerIdentityEngine';
import { createNewGameState } from './seasonEngine';
import { getClubYouthPlayers, getYouthInfrastructureSpec } from './youthAcademyEngine';
import {
  createInitialYouthDevelopment,
  developYouthPlayerIndividualSeason,
} from './youthDevelopmentEngine';
import type {
  CoachDecisionEntropy,
  CoachMatchAnalysis,
  CoachMatchProfile,
  CoachMatchSnapshot,
  CoachPlayerSnapshot,
} from '../types/coachDecision';
import type {
  Player,
  PlayerAttributes,
  PlayerRole,
  Position,
  YouthIndividualDevelopment,
} from '../types/game';

const NON_FINITE_CASES: ReadonlyArray<{ label: string; value: number }> = [
  { label: 'NaN', value: Number.NaN },
  { label: 'Infinity', value: Number.POSITIVE_INFINITY },
  { label: '-Infinity', value: Number.NEGATIVE_INFINITY },
];

// ============================================================================
// Fixtures for CoachDecisionEngine (production judgeMatchDecision)
// ============================================================================

function makeCoachPlayer(
  id: string,
  pos: Position,
  role: PlayerRole,
  slotIndex: number | null,
  overrides: Partial<CoachPlayerSnapshot> = {},
): CoachPlayerSnapshot {
  const isBench = slotIndex === null;
  return {
    playerId: id,
    name: `Jogador ${id}`,
    naturalPosition: pos,
    secondaryPositions: [],
    matchPosition: pos,
    assignedRole: role,
    positionalCompatibility: 1.0,
    slotIndex,
    status: isBench ? 'bench' : 'on_pitch',
    onPitch: !isBench,
    started: !isBench,
    sentOff: false,
    injured: false,
    enteredMinute: 0,
    exitedMinute: null,
    minutesPlayed: isBench ? 0 : 65,
    fitness: isBench ? 95 : 88,
    overall: 78,
    availableForSubstitution: true,
    livePerformanceScore: 6.8,
    stats: {
      goals: 0,
      assists: 0,
      xg: 0.05,
      xa: 0.05,
      shots: 1,
      shotsOnTarget: 0,
      keyPasses: 1,
      passesAttempted: 20,
      passesCompleted: 17,
      passAccuracyPct: 85,
      tackles: 2,
      interceptions: 1,
      duelsWon: 3,
      duelsLost: 2,
      foulsCommitted: 0,
      saves: 0,
      goalsConceded: 0,
      yellowCards: 0,
      redCards: 0,
      offensiveActions: 3,
      defensiveActions: 3,
    },
    ...overrides,
  };
}

function makeVolToMeiSnapshot(volOverrides: Partial<CoachPlayerSnapshot>): CoachMatchSnapshot {
  // All outfield roles already attacking except 'vol' (VOL / Volante Primeiro),
  // 0 substitutions remaining, 2 formation changes used, and already aggressive tactics
  // so judgeMatchDecision isolates the exact canPushToMei decision branch for 'vol'.
  const starters: CoachPlayerSnapshot[] = [
    makeCoachPlayer('gk', 'GOL', 'Goleiro Líbero', 0, { fitness: 96 }),
    makeCoachPlayer('le', 'LE', 'Lateral Ofensivo', 1),
    makeCoachPlayer('z1', 'ZAG', 'Zagueiro Construtor', 2),
    makeCoachPlayer('z2', 'ZAG', 'Zagueiro Rebatedor', 3),
    makeCoachPlayer('ld', 'LD', 'Lateral Ofensivo', 4),
    makeCoachPlayer('vol', 'VOL', 'Volante Primeiro', 5, volOverrides),
    makeCoachPlayer('mc1', 'MC', 'Armador Avançado', 6),
    makeCoachPlayer('mc2', 'MC', 'Armador Avançado', 7),
    makeCoachPlayer('pe', 'PE', 'Ponta Invertido', 8),
    makeCoachPlayer('ata', 'ATA', 'Falso 9', 9),
    makeCoachPlayer('pd', 'PD', 'Ponta Invertido', 10),
  ];

  const ownTeam: CoachMatchSnapshot['ownTeam'] = {
    clubId: 'home_club',
    side: 'home',
    score: 0,
    formation: '4-3-3',
    tactics: {
      formation: '4-3-3',
      mentality: 'pressao_total',
      defensiveLine: 'alta',
      pressing: 'gegenpress',
      passingStyle: 'direto',
      tempo: 'veloz',
      width: 'larga',
      starterIds: starters.map((p) => p.playerId),
      benchIds: [],
      slotRoles: {},
    },
    substitutionsUsed: 5,
    substitutionsRemaining: 0,
    activePlayerCount: 11,
    averageFitness: 88,
    momentaryStats: {
      possessionPct: 54,
      possessionUnits: 120,
      shots: 6,
      shotsOnTarget: 2,
      shotsOffTarget: 4,
      bigChances: 0,
      bigChancesMissed: 0,
      xg: 0.45,
      passesAttempted: 210,
      passesCompleted: 175,
      passAccuracyPct: 83,
      tackles: 9,
      interceptions: 6,
      corners: 3,
      fouls: 6,
      yellowCards: 0,
      redCards: 0,
      saves: 2,
      counterAttacks: 1,
      setPieces: 2,
    },
    players: starters,
  };

  const opponentTeam: CoachMatchSnapshot['opponentTeam'] = {
    ...structuredClone(ownTeam),
    clubId: 'away_club',
    side: 'away',
    score: 1,
    momentaryStats: {
      ...ownTeam.momentaryStats,
      possessionPct: 46,
      possessionUnits: 102,
      shots: 7,
      shotsOnTarget: 3,
      xg: 0.95,
    },
  };

  return {
    evaluationId: 'eval_etapa423_home_m65',
    evaluationIndex: 6,
    fixtureId: 'fx_etapa423',
    season: 1,
    minute: 65,
    isKnockout: false,
    ownSide: 'home',
    scoreDiff: -1,
    ownTeam,
    opponentTeam,
    deltaFromPrevious: {
      previousEvaluationMinute: 55,
      minutesElapsed: 10,
      scoreDiffDelta: 0,
      goalsForDelta: 0,
      goalsAgainstDelta: 0,
      xgForDelta: 0.12,
      xgAgainstDelta: 0.14,
      shotsForDelta: 1,
      shotsOnTargetForDelta: 0,
      shotsAgainstDelta: 1,
      possessionPctDelta: 0,
      intervalPossessionPct: 54,
      passAccuracyPctDelta: 0,
      tacklesDelta: 2,
      interceptionsDelta: 1,
      averageFitnessDelta: -2.0,
      playerFitnessDeltas: {},
      playerPerformanceDeltas: {},
    },
  };
}

function makeAttackCoachProfile(): CoachMatchProfile {
  return buildCoachMatchProfile(
    {
      name: 'Técnico Ofensivo Teste',
      style: 'Ofensivo',
      rating: 88,
      preferredFormation: '4-3-3',
      weeklyWage: 50_000,
      trust: 80,
      isInterim: false,
      competencies: {
        perception: 92,
        judgment: 92,
        execution: 85,
      },
    },
    {
      clubId: 'home_club',
      side: 'home',
      season: 1,
      isUserClub: true,
    },
  );
}

const NEUTRAL_ENTROPY: CoachDecisionEntropy = {
  perceptionRolls: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
  falsePositiveRolls: [0.95, 0.95],
  judgmentRolls: new Array(COACH_JUDGMENT_ROLL_COUNT).fill(0.5),
};

const LOW_CREATION_ANALYSIS: CoachMatchAnalysis = {
  evaluationId: 'eval_etapa423_home_m65',
  minute: 65,
  primaryConcern: 'low_chance_creation',
  summary: 'Criação ofensiva insuficiente perdendo o jogo.',
  diagnostics: [
    {
      type: 'low_chance_creation',
      severity: 72,
      confidence: 0.9,
      evidence: ['Criação ofensiva insuficiente perdendo o jogo.'],
    },
  ],
};

// ============================================================================
// Fixtures for YouthDevelopmentEngine & PlayerIdentityEngine
// ============================================================================

function makeTestYouthPlayer(
  base: Player,
  overrides: Partial<Player> = {},
  devOverrides: Partial<YouthIndividualDevelopment> = {},
): Player {
  const merged: Player = {
    ...base,
    ...overrides,
    attributes: {
      ...base.attributes,
      ...(overrides.attributes || {}),
    },
    personality: {
      ...base.personality,
      ...(overrides.personality || {}),
    },
  };
  const baseDev = createInitialYouthDevelopment(merged, 1, 1);
  merged.youthDevelopment = {
    ...baseDev,
    ...devOverrides,
    competitiveLog: {
      ...baseDev.competitiveLog,
      ...(devOverrides.competitiveLog || {}),
    },
  };
  return merged;
}

function makeSampleAttributes(overrides: Partial<PlayerAttributes> = {}): PlayerAttributes {
  return {
    pace: 72,
    finishing: 68,
    passing: 76,
    dribbling: 74,
    tackling: 73,
    marking: 72,
    strength: 71,
    vision: 75,
    stamina: 78,
    goalkeeping: 18,
    ...overrides,
  };
}

describe('Etapa 4.2.3 — Integridade residual de positionFamiliarity', () => {
  describe('A. CoachDecisionEngine (canPushToMei em judgeMatchDecision)', () => {
    const coach = makeAttackCoachProfile();

    it('A1. NaN, Infinity e -Infinity em positionFamiliarity.MEI não autorizam avanço para MEI', () => {
      const baselineSnap = makeVolToMeiSnapshot({
        secondaryPositions: [],
        positionFamiliarity: { VOL: 100 },
      });
      const baseline = judgeMatchDecision(
        baselineSnap,
        coach,
        LOW_CREATION_ANALYSIS,
        [],
        NEUTRAL_ENTROPY,
      );
      assert.equal(baseline.decision.type, 'role_or_position_adjustment');
      if (baseline.decision.type === 'role_or_position_adjustment') {
        assert.equal(baseline.decision.playerId, 'vol');
        assert.equal(baseline.decision.newPosition, undefined);
        assert.equal(baseline.decision.newRole, 'Box-to-Box');
      }

      for (const nf of NON_FINITE_CASES) {
        const snap = makeVolToMeiSnapshot({
          secondaryPositions: [],
          positionFamiliarity: { VOL: 100, MEI: nf.value },
        });
        const res = judgeMatchDecision(snap, coach, LOW_CREATION_ANALYSIS, [], NEUTRAL_ENTROPY);
        assert.equal(res.decision.type, 'role_or_position_adjustment', `${nf.label}: expected role adjustment`);
        if (res.decision.type === 'role_or_position_adjustment') {
          assert.equal(res.decision.playerId, 'vol', `${nf.label}: expected vol`);
          assert.notEqual(
            res.decision.newPosition,
            'MEI',
            `${nf.label}: non-finite MEI familiarity must not authorize push to MEI`,
          );
          assert.equal(res.decision.newRole, 'Box-to-Box', `${nf.label}: should fall back to Box-to-Box`);
        }
        assert.deepEqual(res, baseline, `${nf.label}: result must match absent MEI familiarity`);
      }
    });

    it('A2. Valores finitos abaixo de 65, iguais a 65 e acima de 65 preservam o limiar exato', () => {
      for (const lowFam of [0, 40, 64, 64.99]) {
        const snap = makeVolToMeiSnapshot({
          secondaryPositions: [],
          positionFamiliarity: { VOL: 100, MEI: lowFam },
        });
        const res = judgeMatchDecision(snap, coach, LOW_CREATION_ANALYSIS, [], NEUTRAL_ENTROPY);
        assert.equal(res.decision.type, 'role_or_position_adjustment');
        if (res.decision.type === 'role_or_position_adjustment') {
          assert.equal(res.decision.newPosition, undefined, `MEI=${lowFam} must NOT push to MEI`);
          assert.equal(res.decision.newRole, 'Box-to-Box');
        }
      }

      for (const validFam of [65, 72, 90, 100]) {
        const snap = makeVolToMeiSnapshot({
          secondaryPositions: [],
          positionFamiliarity: { VOL: 100, MEI: validFam },
        });
        const res = judgeMatchDecision(snap, coach, LOW_CREATION_ANALYSIS, [], NEUTRAL_ENTROPY);
        assert.equal(res.decision.type, 'role_or_position_adjustment');
        if (res.decision.type === 'role_or_position_adjustment') {
          assert.equal(res.decision.playerId, 'vol');
          assert.equal(res.decision.newPosition, 'MEI', `MEI=${validFam} must authorize push to MEI`);
          assert.equal(res.decision.newRole, 'Armador Avançado');
        }
      }
    });

    it('A3. MEI em secondaryPositions continua autorizando avanço mesmo com familiaridade não finita', () => {
      const cleanSecSnap = makeVolToMeiSnapshot({
        secondaryPositions: ['MEI'],
        positionFamiliarity: { VOL: 100 },
      });
      const cleanSecRes = judgeMatchDecision(
        cleanSecSnap,
        coach,
        LOW_CREATION_ANALYSIS,
        [],
        NEUTRAL_ENTROPY,
      );
      assert.equal(cleanSecRes.decision.type, 'role_or_position_adjustment');
      if (cleanSecRes.decision.type === 'role_or_position_adjustment') {
        assert.equal(cleanSecRes.decision.newPosition, 'MEI');
        assert.equal(cleanSecRes.decision.newRole, 'Armador Avançado');
      }

      for (const nf of NON_FINITE_CASES) {
        const snap = makeVolToMeiSnapshot({
          secondaryPositions: ['MEI'],
          positionFamiliarity: { VOL: 100, MEI: nf.value },
        });
        const res = judgeMatchDecision(snap, coach, LOW_CREATION_ANALYSIS, [], NEUTRAL_ENTROPY);
        assert.equal(res.decision.type, 'role_or_position_adjustment', `${nf.label} with secondary MEI`);
        if (res.decision.type === 'role_or_position_adjustment') {
          assert.equal(res.decision.playerId, 'vol');
          assert.equal(res.decision.newPosition, 'MEI', `${nf.label}: secondary MEI must still qualify`);
          assert.equal(res.decision.newRole, 'Armador Avançado');
        }
        assert.deepEqual(res, cleanSecRes, `${nf.label}: must match secondary MEI with absent familiarity`);
      }
    });
  });

  describe('B. YouthDevelopmentEngine (developYouthPlayerIndividualSeason)', () => {
    const state = createNewGameState('flamengo', undefined, { worldSeed: 42301 });
    const club = state.clubs[state.userClubId];
    const baseYouth = getClubYouthPlayers(state.players, club.id).find((p) => p.position !== 'GOL')!;
    const catState = club.youthAcademy!.categories[baseYouth.youthCategory || 'sub17'];
    const infra = getYouthInfrastructureSpec(club.facilities.youth);

    function runSeason(player: Player, seed: string) {
      return developYouthPlayerIndividualSeason({
        player,
        club,
        categoryState: catState,
        categoryRosterSize: 16,
        infraDevMultiplier: infra.devMultiplier,
        infraRecoveryBonus: infra.recoveryBonus,
        infraRetentionBonus: infra.retentionBonus,
        categoryLabel: 'Sub-17',
        finishedSeason: 1,
        rng: createSeededRng(seed),
      });
    }

    function assertAllFamiliaritiesFinite(fam: Partial<Record<Position, number>>, label: string) {
      for (const [pos, val] of Object.entries(fam)) {
        assert.ok(
          typeof val === 'number' && Number.isFinite(val),
          `${label}: positionFamiliarity.${pos} must be finite, got ${String(val)}`,
        );
      }
    }

    it('B1. Familiaridade não finita na posição-alvo usa fallback 58 (resultado 76) sem mudança prematura', () => {
      const seed = 'youth_target_fallback_58';
      const absentBaselinePlayer = makeTestYouthPlayer(
        baseYouth,
        {
          id: 'yt_absent',
          age: 17,
          position: 'MC',
          secondaryPositions: ['VOL'],
          positionFamiliarity: { MC: 100 },
        },
        {
          currentPlan: 'funcao_especifica',
          targetPosition: 'MEI',
          continuityRounds: 8,
        },
      );
      const baseline = runSeason(absentBaselinePlayer, seed);
      assert.equal(baseline.player.position, 'MC');
      assert.equal(baseline.player.positionFamiliarity.MEI, 76); // clamp(58 + 18, 65, 100)
      assert.equal(baseline.entry.positionChange, undefined);

      for (const nf of NON_FINITE_CASES) {
        const corrupted = makeTestYouthPlayer(
          baseYouth,
          {
            id: 'yt_absent',
            age: 17,
            position: 'MC',
            secondaryPositions: ['VOL'],
            positionFamiliarity: { MC: 100, MEI: nf.value },
          },
          {
            currentPlan: 'funcao_especifica',
            targetPosition: 'MEI',
            continuityRounds: 8,
          },
        );
        const res = runSeason(corrupted, seed);
        assertAllFamiliaritiesFinite(res.player.positionFamiliarity, `target ${nf.label}`);
        assert.equal(res.player.position, 'MC', `target ${nf.label}: must not trigger premature position change`);
        assert.equal(res.player.positionFamiliarity.MEI, 76, `target ${nf.label}: expected 58+18=76`);
        assert.deepEqual(res.player.positionFamiliarity, baseline.player.positionFamiliarity);
        assert.equal(res.entry.positionChange, undefined);
      }
    });

    it('B2. Mudança planejada com familiaridade anterior não finita usa fallback 85 e preserva finitos', () => {
      const seed = 'youth_planned_change_old_85';
      const absentOldPlayer = makeTestYouthPlayer(
        baseYouth,
        {
          id: 'yt_plan_old',
          age: 17,
          position: 'MC',
          secondaryPositions: ['MEI'],
          positionFamiliarity: { MEI: 75 }, // 75 + 18 = 93 >= 90 -> mudança planejada para MEI
        },
        {
          currentPlan: 'funcao_especifica',
          targetPosition: 'MEI',
          continuityRounds: 8,
        },
      );
      const absentOldRes = runSeason(absentOldPlayer, seed);
      assert.deepEqual(absentOldRes.entry.positionChange, { from: 'MC', to: 'MEI' });
      assert.equal(absentOldRes.player.position, 'MEI');
      assert.equal(absentOldRes.player.positionFamiliarity.MEI, 100);
      assert.equal(absentOldRes.player.positionFamiliarity.MC, 85);

      for (const nf of NON_FINITE_CASES) {
        const corruptedOld = makeTestYouthPlayer(
          baseYouth,
          {
            id: 'yt_plan_old',
            age: 17,
            position: 'MC',
            secondaryPositions: ['MEI'],
            positionFamiliarity: { MC: nf.value, MEI: 75 },
          },
          {
            currentPlan: 'funcao_especifica',
            targetPosition: 'MEI',
            continuityRounds: 8,
          },
        );
        const res = runSeason(corruptedOld, seed);
        assertAllFamiliaritiesFinite(res.player.positionFamiliarity, `planned old ${nf.label}`);
        assert.deepEqual(res.entry.positionChange, { from: 'MC', to: 'MEI' });
        assert.equal(res.player.positionFamiliarity.MEI, 100);
        assert.equal(res.player.positionFamiliarity.MC, 85, `planned old ${nf.label}: expected fallback 85`);
        assert.deepEqual(res.player.positionFamiliarity, absentOldRes.player.positionFamiliarity);
      }

      // Regressão: valores finitos na posição-alvo e na posição anterior preservam comportamento exato
      const finiteTargetNoShift = makeTestYouthPlayer(
        baseYouth,
        {
          id: 'yt_plan_fin_noshift',
          age: 17,
          position: 'MC',
          secondaryPositions: ['MEI'],
          positionFamiliarity: { MC: 100, MEI: 70 }, // 70 + 18 = 88 (< 90)
        },
        { currentPlan: 'funcao_especifica', targetPosition: 'MEI', continuityRounds: 8 },
      );
      const noShiftRes = runSeason(finiteTargetNoShift, seed);
      assert.equal(noShiftRes.player.position, 'MC');
      assert.equal(noShiftRes.player.positionFamiliarity.MEI, 88);

      const finiteOldHigh = makeTestYouthPlayer(
        baseYouth,
        {
          id: 'yt_plan_old',
          age: 17,
          position: 'MC',
          secondaryPositions: ['MEI'],
          positionFamiliarity: { MC: 94, MEI: 75 },
        },
        { currentPlan: 'funcao_especifica', targetPosition: 'MEI', continuityRounds: 8 },
      );
      const highRes = runSeason(finiteOldHigh, seed);
      assert.equal(highRes.player.positionFamiliarity.MC, 94);

      const finiteOldLow = makeTestYouthPlayer(
        baseYouth,
        {
          id: 'yt_plan_old',
          age: 17,
          position: 'MC',
          secondaryPositions: ['MEI'],
          positionFamiliarity: { MC: 70, MEI: 75 },
        },
        { currentPlan: 'funcao_especifica', targetPosition: 'MEI', continuityRounds: 8 },
      );
      const lowRes = runSeason(finiteOldLow, seed);
      assert.equal(lowRes.player.positionFamiliarity.MC, 85); // piso 85 preservado
    });

    it('B3. Mudança orgânica (14-19 anos) com familiaridade natural não finita usa fallback 85 e preserva piso 82 para finitos', () => {
      // Encontra deterministicamente uma seed que dispara o ramo orgânico (rng() < 0.085)
      let organicSeed = '';
      for (let i = 0; i < 200; i++) {
        const probeSeed = `youth_organic_probe_${i}`;
        const probePlayer = makeTestYouthPlayer(
          baseYouth,
          {
            id: 'yt_org',
            age: 17,
            position: 'VOL',
            secondaryPositions: ['MC'],
            attributes: makeSampleAttributes(),
            positionFamiliarity: {},
          },
          { currentPlan: 'equilibrado', continuityRounds: 2 },
        );
        const probeRes = runSeason(probePlayer, probeSeed);
        if (probeRes.entry.positionChange?.from === 'VOL' && probeRes.entry.positionChange?.to === 'MC') {
          organicSeed = probeSeed;
          break;
        }
      }
      assert.ok(organicSeed.length > 0, 'Deve encontrar seed determinística que dispare mudança orgânica');

      const absentPlayer = makeTestYouthPlayer(
        baseYouth,
        {
          id: 'yt_org',
          age: 17,
          position: 'VOL',
          secondaryPositions: ['MC'],
          attributes: makeSampleAttributes(),
          positionFamiliarity: {},
        },
        { currentPlan: 'equilibrado', continuityRounds: 2 },
      );
      const absentRes = runSeason(absentPlayer, organicSeed);
      assert.deepEqual(absentRes.entry.positionChange, { from: 'VOL', to: 'MC' });
      assert.equal(absentRes.player.positionFamiliarity.MC, 100);
      assert.equal(absentRes.player.positionFamiliarity.VOL, 85);

      for (const nf of NON_FINITE_CASES) {
        const corrupted = makeTestYouthPlayer(
          baseYouth,
          {
            id: 'yt_org',
            age: 17,
            position: 'VOL',
            secondaryPositions: ['MC'],
            attributes: makeSampleAttributes(),
            positionFamiliarity: { VOL: nf.value },
          },
          { currentPlan: 'equilibrado', continuityRounds: 2 },
        );
        const res = runSeason(corrupted, organicSeed);
        assertAllFamiliaritiesFinite(res.player.positionFamiliarity, `organic ${nf.label}`);
        assert.deepEqual(res.entry.positionChange, { from: 'VOL', to: 'MC' });
        assert.equal(res.player.positionFamiliarity.MC, 100);
        assert.equal(res.player.positionFamiliarity.VOL, 85, `organic ${nf.label}: expected fallback 85`);
        assert.deepEqual(res.player.positionFamiliarity, absentRes.player.positionFamiliarity);
      }

      // Regressão: valores finitos preservam piso 82 e valores acima de 82
      const finiteBelow82 = makeTestYouthPlayer(
        baseYouth,
        {
          id: 'yt_org',
          age: 17,
          position: 'VOL',
          secondaryPositions: ['MC'],
          attributes: makeSampleAttributes(),
          positionFamiliarity: { VOL: 70 },
        },
        { currentPlan: 'equilibrado', continuityRounds: 2 },
      );
      assert.equal(runSeason(finiteBelow82, organicSeed).player.positionFamiliarity.VOL, 82);

      const finite84 = makeTestYouthPlayer(
        baseYouth,
        {
          id: 'yt_org',
          age: 17,
          position: 'VOL',
          secondaryPositions: ['MC'],
          attributes: makeSampleAttributes(),
          positionFamiliarity: { VOL: 84 },
        },
        { currentPlan: 'equilibrado', continuityRounds: 2 },
      );
      assert.equal(runSeason(finite84, organicSeed).player.positionFamiliarity.VOL, 84);

      const finite100 = makeTestYouthPlayer(
        baseYouth,
        {
          id: 'yt_org',
          age: 17,
          position: 'VOL',
          secondaryPositions: ['MC'],
          attributes: makeSampleAttributes(),
          positionFamiliarity: { VOL: 100 },
        },
        { currentPlan: 'equilibrado', continuityRounds: 2 },
      );
      assert.equal(runSeason(finite100, organicSeed).player.positionFamiliarity.VOL, 100);
    });
  });

  describe('C. PlayerIdentityEngine (ensurePlayerIdentity)', () => {
    const baseAttrs = makeSampleAttributes();
    const fixedPersonality: Player['personality'] = {
      archetype: 'Profissional Exemplar',
      professionalism: 78,
      ambition: 72,
      loyalty: 66,
      temperament: 70,
      consistency: 74,
      composure: 75,
      leadership: 64,
      vanity: 48,
      resilience: 73,
      sociability: 69,
      discipline: 77,
      competitiveness: 80,
    };

    it('C1. Familiaridade natural não finita em jogador completo é reparada para 100 sem alterar personalidade, atributos ou demais campos', () => {
      for (const nf of NON_FINITE_CASES) {
        const inputFam: Partial<Record<Position, number>> = { VOL: nf.value, MC: 81 };
        const input: Partial<Player> & Pick<Player, 'id' | 'position' | 'attributes' | 'age' | 'overall' | 'potential'> = {
          id: `complete_${nf.label}`,
          position: 'VOL',
          attributes: { ...baseAttrs },
          age: 23,
          overall: 76,
          potential: 82,
          playingProfile: 'Volante Construtor',
          role: 'Volante Primeiro',
          secondaryPositions: ['MC'],
          positionFamiliarity: inputFam,
          personality: { ...fixedPersonality },
          specialTraits: ['Profissional exemplar'],
          ambition: 'Quer ser titular',
        };

        const hydrated = ensurePlayerIdentity(input, 1);
        assert.equal(hydrated.positionFamiliarity.VOL, 100, `${nf.label}: natural familiarity must be repaired to 100`);
        assert.equal(hydrated.positionFamiliarity.MC, 81, `${nf.label}: finite secondary familiarity must be preserved`);
        assert.deepEqual(hydrated.personality, fixedPersonality);
        assert.deepEqual(hydrated.attributes, baseAttrs);
        assert.deepEqual(hydrated.secondaryPositions, ['MC']);
        assert.deepEqual(hydrated.specialTraits, ['Profissional exemplar']);
        assert.equal(hydrated.ambition, 'Quer ser titular');
        assert.equal(hydrated.playingProfile, 'Volante Construtor');
        assert.equal(hydrated.role, 'Volante Primeiro');
      }
    });

    it('C2. Reparo da familiaridade natural não consome RNG adicional (personalidade/traits/ambição gerados permanecem bit-idênticos)', () => {
      // Jogador tem secondaryPositions e positionFamiliarity presentes, mas sem personality/specialTraits/ambition.
      // Se derivePositionalIdentity fosse chamado para reparar NaN/Infinity/-Infinity, o stream de rng avançaria
      // e produziria personality/specialTraits/ambition diferentes da versão com VOL: 100.
      const validBase = ensurePlayerIdentity(
        {
          id: 'rng_check_player',
          position: 'VOL',
          attributes: { ...baseAttrs },
          age: 21,
          overall: 74,
          potential: 84,
          secondaryPositions: ['MC'],
          positionFamiliarity: { VOL: 100, MC: 79 },
        },
        1,
      );

      for (const nf of NON_FINITE_CASES) {
        const repaired = ensurePlayerIdentity(
          {
            id: 'rng_check_player',
            position: 'VOL',
            attributes: { ...baseAttrs },
            age: 21,
            overall: 74,
            potential: 84,
            secondaryPositions: ['MC'],
            positionFamiliarity: { VOL: nf.value, MC: 79 },
          },
          1,
        );

        assert.equal(repaired.positionFamiliarity.VOL, 100);
        assert.equal(repaired.positionFamiliarity.MC, 79);
        assert.deepEqual(
          repaired.personality,
          validBase.personality,
          `${nf.label}: personality diverged — extra RNG was consumed`,
        );
        assert.deepEqual(
          repaired.specialTraits,
          validBase.specialTraits,
          `${nf.label}: specialTraits diverged — extra RNG was consumed`,
        );
        assert.equal(
          repaired.ambition,
          validBase.ambition,
          `${nf.label}: ambition diverged — extra RNG was consumed`,
        );
        assert.deepEqual(repaired, validBase, `${nf.label}: full hydrated player must be bit-identical`);
      }
    });

    it('C3. Hidratação legada (campos ausentes) e jogadores com familiaridade natural finita preservam comportamento original', () => {
      // Caso legado 1: sem secondaryPositions nem positionFamiliarity
      const legacyEmpty = ensurePlayerIdentity(
        {
          id: 'legacy_empty',
          position: 'MC',
          attributes: { ...baseAttrs },
          age: 24,
          overall: 75,
          potential: 79,
        },
        2,
      );
      assert.equal(legacyEmpty.positionFamiliarity.MC, 100);
      assert.ok(Array.isArray(legacyEmpty.secondaryPositions));
      for (const val of Object.values(legacyEmpty.positionFamiliarity)) {
        assert.ok(typeof val === 'number' && Number.isFinite(val));
      }

      // Caso legado 2: secondaryPositions ausente + natural NaN -> hidrata normalmente e repara natural para 100
      const legacyPartial = ensurePlayerIdentity(
        {
          id: 'legacy_partial',
          position: 'MC',
          attributes: { ...baseAttrs },
          age: 24,
          overall: 75,
          potential: 79,
          positionFamiliarity: { MC: Number.NaN, MEI: 77 },
        },
        2,
      );
      assert.equal(legacyPartial.positionFamiliarity.MC, 100);
      assert.equal(legacyPartial.positionFamiliarity.MEI, 77);
      assert.ok(Array.isArray(legacyPartial.secondaryPositions));

      // Caso válido: familiaridade natural finita existente (ex.: 96) é preservada sem sobrescrever
      const validFinite = ensurePlayerIdentity(
        {
          id: 'valid_finite',
          position: 'MC',
          attributes: { ...baseAttrs },
          age: 24,
          overall: 75,
          potential: 79,
          secondaryPositions: ['MEI'],
          positionFamiliarity: { MC: 96, MEI: 80 },
          personality: { ...fixedPersonality },
          specialTraits: ['Profissional exemplar'],
          ambition: 'Quer ser titular',
        },
        2,
      );
      assert.equal(validFinite.positionFamiliarity.MC, 96);
      assert.equal(validFinite.positionFamiliarity.MEI, 80);
    });
  });
});
