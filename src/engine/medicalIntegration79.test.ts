import assert from 'node:assert/strict';
import test from 'node:test';
import { createNewGameState, advanceRoundAndSimulateOthers } from './seasonEngine';
import { assessPlayerPhysicalLoad, type RecentPlayerLoadExposure } from './physicalLoadEngine';
import { resolveClubMedicalSupport } from './injuryEngine';
import { runLongTermMedicalAudit } from './validation/longTermMedicalAudit';
import type { GameState, Player } from '../types/game';

function makeExposure(avgMinutes: number, count = 5, streak = 5): RecentPlayerLoadExposure {
  return {
    hasRecentHistory: count > 0,
    windowFixturesCount: count,
    appearances: count,
    starts: count,
    totalMinutes: avgMinutes * count,
    averageMinutesPerAppearance: count > 0 ? avgMinutes : 0,
    lastMatchMinutes: count > 0 ? avgMinutes : 0,
    consecutiveAppearances: streak,
    participationRate: count > 0 ? 1 : 0,
    sourceFixtureIds: Array.from({ length: count }, (_, i) => `fx_test_${i}`),
  };
}

function getSenior(state: GameState, clubId: string): Player {
  const club = state.clubs[clubId];
  const pid = club.tactics.starterIds.find((id) => state.players[id]?.position !== 'GOL')!;
  const p = state.players[pid];
  assert.ok(p);
  return structuredClone(p);
}

test('1 & 2. AI clubs receive canonical medical support and consider gradual return without persisting fake staff/payroll', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 7901 });
  const aiClubId = Object.keys(state.clubs).find((id) => id !== state.userClubId && state.clubs[id].leagueId === 'br_a')!;
  assert.ok(aiClubId);

  const support = resolveClubMedicalSupport(state, aiClubId);
  assert.equal(support.isImplicitAIClub, true);
  assert.ok(support.fitnessCoachRating !== null);

  // Give an AI starter a recently cleared injury so RTP applies on round 2
  const aiStarter = getSenior(state, aiClubId);
  const patched: GameState = {
    ...state,
    players: {
      ...state.players,
      [aiStarter.id]: {
        ...aiStarter,
        fitness: 76,
        activeInjury: null,
        injuryHistory: [
          {
            id: 'inj_ai_rtp_7901',
            family: 'muscular',
            severity: 'incapacitating',
            bodyArea: 'posterior_coxa',
            label: 'Estiramento muscular',
            origin: 'match',
            season: 1,
            round: 1,
            roundsMissed: 4,
            clearedSeason: 1,
            clearedRound: 1,
          },
        ],
      },
    },
  };

  // Run one round — must succeed cleanly with zero fake staff persisted on the AI club
  const next = advanceRoundAndSimulateOthers(patched);
  assert.equal((next.clubs[aiClubId] as unknown as { staff?: unknown }).staff, undefined);
  assert.equal(next.currentRound, patched.currentRound + 1);
});

test('3. User club with delegated coach and RTP player completes round cleanly without hard veto', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 7902 });
  const starter = getSenior(base, base.userClubId);
  const patched: GameState = {
    ...base,
    owner: { ...base.owner, delegateLineupToCoach: true },
    players: {
      ...base.players,
      [starter.id]: {
        ...starter,
        fitness: 78,
        activeInjury: null,
        injuryHistory: [
          {
            id: 'inj_user_rtp_7902',
            family: 'muscular',
            severity: 'long_term',
            bodyArea: 'posterior_coxa',
            label: 'Lesão muscular grave',
            origin: 'match',
            season: 1,
            round: 1,
            roundsMissed: 6,
            clearedSeason: 1,
            clearedRound: 1,
          },
        ],
      },
    },
  };
  const next = advanceRoundAndSimulateOthers(patched);
  assert.equal(next.currentRound, patched.currentRound + 1);
});

test('4 & 5. Physical load calibration: fit 68/90m×5 reaches elevado, extreme reaches critico, fresh stays normal, single factor stays atencao', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 7903 });
  const base = getSenior(state, state.userClubId);
  const neutral: Player = {
    ...base,
    activeInjury: null,
    injuryHistory: [],
    physicalProfile: {
      injuryProneness: 50,
      muscleRecovery: 60,
      impactResistance: 60,
      jointStability: 60,
    },
  };

  // Fresh reserve: normal
  const fresh = assessPlayerPhysicalLoad({
    player: { ...neutral, fitness: 95 },
    season: 1,
    round: 6,
    recentExposure: makeExposure(15, 1, 1),
  });
  assert.equal(fresh.loadLevel, 'normal');

  // Healthy starter playing 90m×5: atencao (NOT elevado)
  const healthyStarter = assessPlayerPhysicalLoad({
    player: { ...neutral, fitness: 86 },
    season: 1,
    round: 6,
    recentExposure: makeExposure(90, 5, 5),
  });
  assert.equal(healthyStarter.loadLevel, 'atencao');

  // Tired starter (fit 68, 90m×5): elevado!
  const tiredStarter = assessPlayerPhysicalLoad({
    player: { ...neutral, fitness: 68 },
    season: 1,
    round: 6,
    recentExposure: makeExposure(90, 5, 5),
  });
  assert.equal(tiredStarter.loadLevel, 'elevado');
  assert.ok(tiredStarter.loadScore >= 42 && tiredStarter.loadScore < 62);

  // Extreme multi-factor (fit 60, 90m×5, active recurrence): critico!
  const extreme = assessPlayerPhysicalLoad({
    player: {
      ...neutral,
      fitness: 60,
      injuryHistory: [
        {
          id: 'rec_7903',
          family: 'muscular',
          severity: 'long_term',
          bodyArea: 'posterior_coxa',
          label: 'Lesão grave',
          origin: 'match',
          season: 1,
          round: 2,
          roundsMissed: 4,
          clearedSeason: 1,
          clearedRound: 6,
        },
      ],
    },
    season: 1,
    round: 6,
    recentExposure: makeExposure(90, 5, 5),
  });
  assert.equal(extreme.loadLevel, 'critico');
  assert.ok(extreme.loadScore >= 62);

  // Single factor alone (fit 60, 0 min exposure, no injury history): stays <= atencao
  const singleFactor = assessPlayerPhysicalLoad({
    player: { ...neutral, fitness: 60 },
    season: 1,
    round: 6,
    recentExposure: makeExposure(0, 0, 0),
  });
  assert.ok(
    singleFactor.loadLevel === 'normal' || singleFactor.loadLevel === 'atencao',
    `Single factor alone must never reach elevado/critico, got ${singleFactor.loadLevel} (${singleFactor.loadScore})`,
  );
});

test('6. longTermMedicalAudit cleanly separates RTP metrics for user vs AI and starters vs bench', () => {
  const report = runLongTermMedicalAudit({
    label: 'Etapa 7.9 test',
    scenarios: [{ userClubId: 'flamengo', seeds: [202611], seasonsPerSeed: 1, maxRoundsPerSeason: 6 }],
    includeAIClubs: true,
  });
  const gr = report.recovery.gradualReturn;
  assert.ok(gr.byOwnership && gr.byRole);
  assert.equal(
    gr.byOwnership.userClub.appearances + gr.byOwnership.aiClubs.appearances,
    gr.gradualReturnAppearances,
  );
  assert.equal(
    gr.byRole.starters.appearances + gr.byRole.bench.appearances,
    gr.gradualReturnAppearances,
  );
  assert.equal(
    gr.byOwnership.userClub.exceededRecommendedMaxMinutes +
      gr.byOwnership.aiClubs.exceededRecommendedMaxMinutes,
    gr.exceededRecommendedMaxMinutes,
  );
});

test('7. Legacy saves missing physicalProfile/injuryHistory/lastProTrainingInjurySeason advance cleanly', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 7907 });
  const sample = getSenior(base, base.userClubId);
  const legacyState: GameState = {
    ...base,
    lastProTrainingInjurySeason: undefined,
    lastProTrainingInjuryRound: undefined,
    players: {
      ...base.players,
      [sample.id]: {
        ...sample,
        physicalProfile: undefined,
        injuryHistory: undefined,
        activeInjury: undefined,
      },
    },
  };
  const next = advanceRoundAndSimulateOthers(legacyState);
  assert.equal(next.currentRound, legacyState.currentRound + 1);
  assert.ok(next.players[sample.id]);
});
