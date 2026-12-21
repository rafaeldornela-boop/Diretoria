import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createNewGameState } from '../engine/seasonEngine';
import type { ActivePlayerInjury, Fixture, GameState, Player } from '../types/game';
import type { PerceivedConditionBand } from '../engine/medicalIntelligenceEngine';
import {
  CONDITION_BAND_META,
  buildPlayerMedicalView,
  buildPlayerMedicalViewFromState,
  extractRecentRoundMinutesMap,
  extractSeniorFitnessCoach,
} from './medicalDisplay';
import {
  MedicalAlertChip,
  MedicalConditionBadge,
  PlayerMedicalSection,
} from '../components/PlayerMedicalUI';

function makeSeniorState(worldSeed = 2026): GameState {
  return createNewGameState('flamengo', undefined, { worldSeed });
}

function getUserSeniorPlayers(state: GameState): Player[] {
  return Object.values(state.players).filter(
    (p) => p.clubId === state.userClubId && p.squadLevel !== 'youth',
  );
}

const HIDDEN_TERM_REGEX =
  /physicalProfile|injuryProneness|muscleRecovery|impactResistance|jointStability|riskScore/i;

function makeFixtureWithMinutes(
  clubId: string,
  season: number,
  round: number,
  playerMinutes: Record<string, number>,
): Fixture {
  const players: Record<string, { minutes: number }> = {};
  for (const [id, minutes] of Object.entries(playerMinutes)) {
    players[id] = { minutes };
  }
  return {
    id: `fix_${season}_${round}`,
    season,
    round,
    homeClubId: clubId,
    awayClubId: 'palmeiras',
    played: true,
    homeGoals: 1,
    awayGoals: 0,
    report: {
      season,
      round,
      players,
    },
  } as unknown as Fixture;
}

test('1. mapeamento qualitativo de condições físicas é consistente e completo', () => {
  const expected: Record<PerceivedConditionBand, string> = {
    otima: 'Excelente',
    adequada: 'Boa',
    desgaste_leve: 'Adequada',
    sobrecarga: 'Desgaste',
    critica: 'Sobrecarga',
    lesionado: 'Lesionado',
  };
  for (const [band, label] of Object.entries(expected)) {
    const meta = CONDITION_BAND_META[band as PerceivedConditionBand];
    assert.equal(meta.label, label);
    assert.equal(meta.shortLabel, label);
  }
});

test('2. lesão confirmada indisponível exibe fato sólido, família, gravidade e estimativa de retorno', () => {
  const state = makeSeniorState(2026);
  const basePlayer = getUserSeniorPlayers(state)[0];
  const injury: ActivePlayerInjury = {
    id: 'inj_test_1',
    label: 'Estiramento no posterior da coxa',
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    severity: 'incapacitating',
    origin: 'match',
    startedSeason: state.season,
    startedRound: state.currentRound,
    roundsRemaining: 4,
    initialRounds: 4,
    recoveryProgress: 0,
    unavailableForMatch: true,
    aggravationRisk: 0.35,
  };
  const injuredPlayer: Player = {
    ...basePlayer,
    fitness: 72,
    activeInjury: injury,
  };

  const view = buildPlayerMedicalViewFromState(state, injuredPlayer, state.userClubId);
  assert.equal(view.hasConfirmedInjury, true);
  assert.equal(view.hasUnavailableInjury, true);
  assert.equal(view.conditionBand, 'lesionado');
  assert.equal(view.conditionLabel, 'Lesionado');
  assert.equal(view.badge.kind, 'confirmed_injury');
  assert.equal(view.badge.isConfirmedFact, true);
  assert.equal(view.needsAttention, true);
  assert.match(view.badge.label, /Lesão · Muscular/);

  const html = renderToStaticMarkup(React.createElement(PlayerMedicalSection, { view }));
  assert.match(html, /Fato clínico confirmado/);
  assert.match(html, /Indisponível/);
  assert.match(html, /Estiramento no posterior da coxa/);
  assert.match(html, /Muscular/);
  assert.match(html, /Incapacitante/);
  assert.match(html, /Fato/);
  assert.doesNotMatch(html, /72%/);
  assert.doesNotMatch(html, HIDDEN_TERM_REGEX);

  const chipHtml = renderToStaticMarkup(
    React.createElement(MedicalAlertChip, { view, surface: 'light' }),
  );
  assert.doesNotMatch(chipHtml, /border-dashed/);
  assert.match(chipHtml, /Lesão · Muscular/);
});

test('3. desconforto confirmado é tratado como fato sem marcar indisponibilidade', () => {
  const state = makeSeniorState(2026);
  const basePlayer = getUserSeniorPlayers(state)[1];
  const injury: ActivePlayerInjury = {
    id: 'inj_disc_1',
    label: 'Desconforto na panturrilha',
    family: 'muscular',
    bodyArea: 'panturrilha',
    severity: 'discomfort',
    origin: 'training',
    startedSeason: state.season,
    startedRound: state.currentRound,
    roundsRemaining: 0,
    initialRounds: 1,
    recoveryProgress: 0,
    unavailableForMatch: false,
    aggravationRisk: 0.15,
  };
  const player: Player = {
    ...basePlayer,
    fitness: 81,
    activeInjury: injury,
  };

  const view = buildPlayerMedicalViewFromState(state, player, state.userClubId);
  assert.equal(view.hasConfirmedInjury, true);
  assert.equal(view.hasUnavailableInjury, false);
  assert.equal(view.badge.kind, 'confirmed_discomfort');
  assert.equal(view.badge.isConfirmedFact, true);
  assert.match(view.badge.label, /Desconforto · Muscular/);
  assert.doesNotMatch(view.conditionLabel, /%/);

  const html = renderToStaticMarkup(React.createElement(PlayerMedicalSection, { view }));
  assert.match(html, /Desconforto ativo/);
  assert.doesNotMatch(html, /81%/);
  assert.doesNotMatch(html, HIDDEN_TERM_REGEX);
});

test('4. estimativas e divergências são visualmente distintas de fatos (borda tracejada) sem vazar atributos ocultos', () => {
  const state = makeSeniorState(2026);
  const players = getUserSeniorPlayers(state);
  let sawDivergence = false;
  let sawEstimateBadge = false;

  for (let round = 1; round <= 12 && (!sawDivergence || !sawEstimateBadge); round++) {
    for (const p of players) {
      const stressed: Player = {
        ...p,
        activeInjury: undefined,
        fitness: round % 2 === 0 ? 52 : 66,
      };
      const view = buildPlayerMedicalView({
        player: stressed,
        clubId: state.userClubId,
        season: state.season,
        round,
        trainingLevel: state.clubs[state.userClubId]?.facilities?.training ?? 2,
        healthParkActive: false,
        fitnessCoach: extractSeniorFitnessCoach(state.owner?.staff),
        coach: state.owner?.coach ?? null,
        recentMatchMinutes: 90,
        worldSeed: state.worldSeed,
      });

      assert.equal(view.hasConfirmedInjury, false);
      assert.equal(view.badge.isConfirmedFact, false);
      assert.doesNotMatch(view.badge.title, HIDDEN_TERM_REGEX);

      if (view.badge.kind === 'risk' || view.badge.kind === 'wear') {
        sawEstimateBadge = true;
        const chipHtml = renderToStaticMarkup(
          React.createElement(MedicalAlertChip, { view, surface: 'dark' }),
        );
        assert.match(chipHtml, /border-dashed/);
        assert.doesNotMatch(chipHtml, HIDDEN_TERM_REGEX);
      }

      if (view.divergence?.hasDivergence) {
        sawDivergence = true;
        const html = renderToStaticMarkup(
          React.createElement(PlayerMedicalSection, { view }),
        );
        assert.match(html, /Avaliações estimadas \(consultivas\)/);
        assert.match(html, /Divergência/);
        assert.match(html, /border-dashed/);
        assert.doesNotMatch(html, /52%|66%/);
        assert.doesNotMatch(html, HIDDEN_TERM_REGEX);
      }
    }
  }

  assert.equal(
    sawEstimateBadge || sawDivergence,
    true,
    'Deveria encontrar estimativa ou divergência determinística',
  );
});

test('5. visão externa de clube rival oculta avaliações internas, treinador e sinais privados', () => {
  const state = makeSeniorState(2026);
  const rival = Object.values(state.players).find(
    (p): p is Player & { clubId: string } =>
      typeof p.clubId === 'string' &&
      p.clubId !== state.userClubId &&
      p.squadLevel !== 'youth',
  );
  assert.ok(rival, 'Deve existir jogador rival');

  const stressedRival: Player = {
    ...rival,
    fitness: 45,
    activeInjury: undefined,
  };
  const view = buildPlayerMedicalViewFromState(state, stressedRival, rival.clubId);
  assert.equal(view.isExternalView, true);
  assert.equal(view.coachAssessment, null);
  assert.equal(view.divergence, null);
  assert.equal(view.badge.kind, 'none');

  const html = renderToStaticMarkup(React.createElement(PlayerMedicalSection, { view }));
  assert.match(html, /Observação externa/);
  assert.doesNotMatch(html, /Percepção do Treinador/);
  assert.doesNotMatch(html, /Avaliação Médica/);
  assert.doesNotMatch(html, /Sinais suspeitos/);
  assert.doesNotMatch(html, /45%/);
  assert.doesNotMatch(html, HIDDEN_TERM_REGEX);

  const injuredRival: Player = {
    ...rival,
    activeInjury: {
      id: 'inj_rival_1',
      label: 'Entorse no tornozelo',
      family: 'ligament_joint',
      bodyArea: 'tornozelo',
      severity: 'monitoring',
      origin: 'match',
      startedSeason: state.season,
      startedRound: state.currentRound,
      roundsRemaining: 2,
      initialRounds: 2,
      recoveryProgress: 0,
      unavailableForMatch: true,
      aggravationRisk: 0.25,
    },
  };
  const injuredView = buildPlayerMedicalViewFromState(state, injuredRival, rival.clubId);
  assert.equal(injuredView.hasConfirmedInjury, true);
  assert.equal(injuredView.badge.isConfirmedFact, true);
  const injuredHtml = renderToStaticMarkup(
    React.createElement(PlayerMedicalSection, { view: injuredView }),
  );
  assert.match(injuredHtml, /Entorse no tornozelo/);
  assert.match(injuredHtml, /Observação externa/);
  assert.doesNotMatch(injuredHtml, /Percepção do Treinador/);
});

test('6. compatibilidade com saves legados e campos opcionais ausentes', () => {
  const state = makeSeniorState(2026);
  const basePlayer = getUserSeniorPlayers(state)[0];
  const legacyPlayer: Player = {
    ...basePlayer,
    physicalProfile: undefined,
    injuryHistory: undefined,
    activeInjury: undefined,
    fitness: 89,
  };

  const viewNoState = buildPlayerMedicalViewFromState(
    undefined,
    legacyPlayer,
    state.userClubId,
  );
  assert.equal(viewNoState.hasConfirmedInjury, false);
  assert.ok(
    Object.values(CONDITION_BAND_META).some((m) => m.label === viewNoState.conditionLabel),
  );

  const viewNoStaff = buildPlayerMedicalView({
    player: legacyPlayer,
    clubId: state.userClubId,
    fitnessCoach: null,
    coach: null,
    healthParkActive: false,
    recentMatchMinutes: 0,
  });
  assert.equal(viewNoStaff.hasConfirmedInjury, false);
  assert.equal(extractSeniorFitnessCoach(undefined), null);

  const badgeHtml = renderToStaticMarkup(
    React.createElement(MedicalConditionBadge, { view: viewNoStaff, surface: 'light' }),
  );
  assert.doesNotMatch(badgeHtml, /89%/);
  assert.doesNotMatch(badgeHtml, HIDDEN_TERM_REGEX);

  const sectionHtml = renderToStaticMarkup(
    React.createElement(PlayerMedicalSection, { view: viewNoStaff }),
  );
  assert.match(sectionHtml, /Situação Médica/);
  assert.doesNotMatch(sectionHtml, HIDDEN_TERM_REGEX);
});

test('7. extractRecentRoundMinutesMap usa apenas rodada atual ou anterior (nunca total da temporada)', () => {
  const clubId = 'flamengo';
  const fresh = makeFixtureWithMinutes(clubId, 2026, 4, { p1: 90, p2: 32 });
  const mapFresh = extractRecentRoundMinutesMap({
    lastMatchResult: fresh,
    clubId,
    season: 2026,
    currentRound: 5,
  });
  assert.deepEqual(mapFresh, { p1: 90, p2: 32 });

  const stale = makeFixtureWithMinutes(clubId, 2026, 2, { p1: 90 });
  const mapStale = extractRecentRoundMinutesMap({
    lastMatchResult: stale,
    clubId,
    season: 2026,
    currentRound: 5,
  });
  assert.deepEqual(mapStale, {});

  const wrongSeason = makeFixtureWithMinutes(clubId, 2025, 4, { p1: 90 });
  const mapWrongSeason = extractRecentRoundMinutesMap({
    lastMatchResult: wrongSeason,
    clubId,
    season: 2026,
    currentRound: 5,
  });
  assert.deepEqual(mapWrongSeason, {});
});

test('8. determinismo da camada visual para mesma rodada e clube', () => {
  const state = makeSeniorState(2026);
  const p = getUserSeniorPlayers(state)[2];
  const a = buildPlayerMedicalViewFromState(state, p, state.userClubId);
  const b = buildPlayerMedicalViewFromState(state, p, state.userClubId);
  assert.deepEqual(a, b);
});
