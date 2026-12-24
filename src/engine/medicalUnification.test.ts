import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  executeTransfer,
  startNextSeason,
} from './seasonEngine';
import {
  advanceYouthDevelopmentRound,
  assignYouthTrainingPlan,
  getYouthDevelopmentDiagnostic,
} from './youthDevelopmentEngine';
import {
  getClubYouthPlayers,
  moveYouthPlayerCategory,
  promoteYouthPlayerToSenior,
} from './youthAcademyEngine';
import {
  advancePlayerInjuryRecovery,
  buildActiveInjuryFromMatchDetail,
  buildActiveInjuryFromTraining,
  countPlayerInjuriesInSeason,
  hasActiveInjury,
  migrateInjurySystemState,
} from './injuryEngine';
import { buildPlayerDialogueContext } from '../ai/playerAI';
import { GameState, InjuryHistoryEntry, Player } from '../types/game';

function createOverloadedYouthState(worldSeed = 20260712): {
  state: GameState;
  clubId: string;
  youthIds: string[];
} {
  let state = createNewGameState('flamengo', undefined, { worldSeed });
  const clubId = state.userClubId;
  state = {
    ...state,
    clubs: {
      ...state.clubs,
      [clubId]: {
        ...state.clubs[clubId],
        facilities: {
          ...state.clubs[clubId].facilities,
          youth: 1,
          training: 1,
        },
      },
    },
  };
  const youths = getClubYouthPlayers(state.players, clubId);
  const youthIds = youths.slice(0, 10).map((p) => p.id);
  for (const id of youthIds) {
    state = assignYouthTrainingPlan(state, id, 'desenvolvimento_fisico', 'intensa').state;
    state = {
      ...state,
      players: {
        ...state.players,
        [id]: {
          ...state.players[id],
          youthDevelopment: {
            ...state.players[id].youthDevelopment!,
            trainingLoad: 92,
            fatigue: 86,
            overloadState: 'esgotado',
          },
        },
      },
    };
  }
  return { state, clubId, youthIds };
}

test('1. Youth training injury creates unified activeInjury + injuryHistory with origin="training"', () => {
  let { state, youthIds } = createOverloadedYouthState(7711);

  let injuredPlayer: Player | null = null;
  for (let r = 1; r <= 12 && !injuredPlayer; r++) {
    state = { ...state, currentRound: r };
    state = advanceYouthDevelopmentRound(state);
    for (const id of youthIds) {
      const p = state.players[id];
      if (hasActiveInjury(p)) {
        injuredPlayer = p;
        break;
      }
    }
  }

  assert.ok(injuredPlayer, 'Expected at least one overloaded youth player to suffer a training injury');
  assert.ok(injuredPlayer!.activeInjury);
  assert.equal(injuredPlayer!.activeInjury!.origin, 'training');
  assert.ok(injuredPlayer!.activeInjury!.roundsRemaining >= 2);
  assert.equal(injuredPlayer!.activeInjury!.unavailableForMatch, true);

  const hist = injuredPlayer!.injuryHistory ?? [];
  assert.ok(hist.length >= 1, 'Training injury must append to unified injuryHistory');
  const matching = hist.find((h) => h.id === injuredPlayer!.activeInjury!.id);
  assert.ok(matching, 'injuryHistory must contain matching entry for active training injury');
  assert.equal(matching!.origin, 'training');
  assert.equal(matching!.roundsMissed, injuredPlayer!.activeInjury!.initialRounds);
  assert.equal(countPlayerInjuriesInSeason(injuredPlayer, state.season), hist.filter((h) => h.season === state.season).length);

  // Legacy fields must NOT exist on youthDevelopment
  const rawDev = injuredPlayer!.youthDevelopment as unknown as Record<string, unknown>;
  assert.equal('injuryRoundsRemaining' in rawDev, false);
  assert.equal('injuryDescription' in rawDev, false);
  assert.equal('seasonInjuryCount' in rawDev, false);

  // Diagnostic and AI context read the unified activeInjury
  const diag = getYouthDevelopmentDiagnostic(
    injuredPlayer!,
    state.clubs[state.userClubId],
    state.season,
    state.currentRound,
  );
  assert.equal(diag.conditionLabel, 'Lesionado');
  assert.equal(diag.recentEvolutionLabel, 'Em Recuperação');

  const aiCtx = buildPlayerDialogueContext(state, injuredPlayer!.id);
  assert.ok(aiCtx?.physicalAndMedical.activeInjuryLabel?.includes(injuredPlayer!.activeInjury!.label));
});

test('2 & 3. promoteYouthPlayerToSenior preserves activeInjury and full career injuryHistory', () => {
  const baseState = createNewGameState('flamengo', undefined, { worldSeed: 4201 });
  const youths = getClubYouthPlayers(baseState.players, baseState.userClubId).filter((p) => p.age >= 15);
  assert.ok(youths.length > 0);
  const youth = youths[0];

  const pastInjury: InjuryHistoryEntry = {
    id: `inj_train_past_${youth.id}`,
    family: 'ligament_joint',
    severity: 'incapacitating',
    bodyArea: 'tornozelo',
    label: 'Entorse no tornozelo sob fadiga',
    origin: 'training',
    season: Math.max(1, baseState.season - 1),
    round: 8,
    roundsMissed: 4,
    clearedSeason: Math.max(1, baseState.season - 1),
    clearedRound: 12,
  };
  const activeTraining = buildActiveInjuryFromTraining({
    playerId: youth.id,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    label: 'Sobrecarga muscular na coxa',
    season: baseState.season,
    round: baseState.currentRound,
    rounds: 4,
    origin: 'training',
  });
  const activeEntry: InjuryHistoryEntry = {
    id: activeTraining.id,
    family: activeTraining.family,
    severity: activeTraining.severity,
    bodyArea: activeTraining.bodyArea,
    label: activeTraining.label,
    origin: 'training',
    season: baseState.season,
    round: baseState.currentRound,
    roundsMissed: 4,
  };

  const stateWithInjuredYouth: GameState = {
    ...baseState,
    players: {
      ...baseState.players,
      [youth.id]: {
        ...youth,
        activeInjury: activeTraining,
        injuryHistory: [pastInjury, activeEntry],
      },
    },
  };

  const promo = promoteYouthPlayerToSenior(stateWithInjuredYouth, youth.id);
  assert.equal(promo.ok, true);
  const promoted = promo.state.players[youth.id];

  assert.equal(promoted.squadLevel, 'senior');
  assert.deepEqual(promoted.activeInjury, activeTraining);
  assert.deepEqual(promoted.injuryHistory, [pastInjury, activeEntry]);
  assert.equal(promoted.activeInjury?.origin, 'training');
  assert.equal(promoted.injuryHistory?.length, 2);
});

test('4. Recovery advances cleanly before promotion (no double-decrement) and after promotion', () => {
  const baseState = createNewGameState('flamengo', undefined, { worldSeed: 5510 });
  const clubId = baseState.userClubId;
  const youth = getClubYouthPlayers(baseState.players, clubId).find((p) => p.age >= 15)!;
  assert.ok(youth);

  const activeTraining = buildActiveInjuryFromTraining({
    playerId: youth.id,
    family: 'muscular',
    bodyArea: 'adutor',
    label: 'Estiramento leve no adutor',
    season: baseState.season,
    round: baseState.currentRound,
    rounds: 4,
    origin: 'training',
  });
  const histEntry: InjuryHistoryEntry = {
    id: activeTraining.id,
    family: activeTraining.family,
    severity: activeTraining.severity,
    bodyArea: activeTraining.bodyArea,
    label: activeTraining.label,
    origin: 'training',
    season: baseState.season,
    round: baseState.currentRound,
    roundsMissed: 4,
  };

  let state: GameState = {
    ...baseState,
    players: {
      ...baseState.players,
      [youth.id]: {
        ...youth,
        physicalProfile: {
          injuryProneness: youth.physicalProfile?.injuryProneness ?? 50,
          muscleRecovery: 60,
          impactResistance: youth.physicalProfile?.impactResistance ?? 60,
          jointStability: youth.physicalProfile?.jointStability ?? 60,
        },
        activeInjury: activeTraining,
        injuryHistory: [histEntry],
        youthDevelopment: {
          ...youth.youthDevelopment!,
          activeSpecialProgram: null,
        },
      },
    },
  };

  // One full round tick while in youth: must decrement EXACTLY ONCE (4 -> 3), never double-decrement!
  state = advanceRoundAndSimulateOthers(state);
  assert.equal(
    state.players[youth.id].activeInjury?.roundsRemaining,
    3,
    'Youth injury must decrement by exactly 1 per round inside advanceRoundAndSimulateOthers',
  );

  // Promote while still injured (3 rounds remaining)
  const promo = promoteYouthPlayerToSenior(state, youth.id);
  assert.equal(promo.ok, true);
  state = promo.state;
  assert.equal(state.players[youth.id].activeInjury?.roundsRemaining, 3);

  // Ensure player isn't started in matches so recovery isn't re-injured randomly during test
  const club = state.clubs[clubId];
  state = {
    ...state,
    clubs: {
      ...state.clubs,
      [clubId]: {
        ...club,
        tactics: {
          ...club.tactics,
          starterIds: club.tactics.starterIds.filter((id) => id !== youth.id),
          benchIds: club.tactics.benchIds.filter((id) => id !== youth.id),
        },
      },
    },
  };

  // Advance recovery 3 rounds as senior -> clears to null and stamps clearedSeason/clearedRound
  for (let i = 0; i < 3; i++) {
    const step = advancePlayerInjuryRecovery(
      state.players[youth.id],
      state.season,
      state.currentRound + 1 + i,
      club.facilities.training,
      false,
    );
    state = {
      ...state,
      players: {
        ...state.players,
        [youth.id]: {
          ...state.players[youth.id],
          activeInjury: step.activeInjury,
          injuryHistory: step.injuryHistory,
        },
      },
    };
  }

  assert.equal(state.players[youth.id].activeInjury, null);
  const clearedEntry = state.players[youth.id].injuryHistory?.find((h) => h.id === activeTraining.id);
  assert.ok(clearedEntry);
  assert.equal(clearedEntry!.origin, 'training');
  assert.equal(clearedEntry!.clearedSeason, state.season);
  assert.ok(clearedEntry!.clearedRound != null);
});

test('5 & 6. Legacy youth injury migration converts fields cleanly and is strictly idempotent', () => {
  const baseState = createNewGameState('flamengo', undefined, { worldSeed: 8822 });
  const youths = getClubYouthPlayers(baseState.players, baseState.userClubId);
  const activeLegacyYouth = youths[0];
  const pastOnlyLegacyYouth = youths[1];
  const bothPresentYouth = youths[2];

  const existingUnified = buildActiveInjuryFromMatchDetail(
    {
      family: 'contusion',
      severity: 'monitoring',
      bodyArea: 'tornozelo',
      label: 'Contusão leve no tornozelo',
      rounds: 2,
      forcedExit: false,
    },
    bothPresentYouth.id,
    'fx_legacy_test',
    baseState.season,
    baseState.currentRound,
  );
  assert.equal(existingUnified.origin, 'match');

  const legacyState = structuredClone(baseState);
  (legacyState.players[activeLegacyYouth.id].youthDevelopment as unknown as Record<string, unknown>).injuryRoundsRemaining = 3;
  (legacyState.players[activeLegacyYouth.id].youthDevelopment as unknown as Record<string, unknown>).injuryDescription = 'Entorse no tornozelo sob fadiga';
  (legacyState.players[activeLegacyYouth.id].youthDevelopment as unknown as Record<string, unknown>).seasonInjuryCount = 2;
  legacyState.players[activeLegacyYouth.id].activeInjury = null;
  legacyState.players[activeLegacyYouth.id].injuryHistory = [];

  (legacyState.players[pastOnlyLegacyYouth.id].youthDevelopment as unknown as Record<string, unknown>).injuryRoundsRemaining = 0;
  (legacyState.players[pastOnlyLegacyYouth.id].youthDevelopment as unknown as Record<string, unknown>).seasonInjuryCount = 1;
  legacyState.players[pastOnlyLegacyYouth.id].activeInjury = null;
  legacyState.players[pastOnlyLegacyYouth.id].injuryHistory = [];

  // Existing unified active injury must NOT be overwritten by legacy field
  (legacyState.players[bothPresentYouth.id].youthDevelopment as unknown as Record<string, unknown>).injuryRoundsRemaining = 5;
  (legacyState.players[bothPresentYouth.id].youthDevelopment as unknown as Record<string, unknown>).injuryDescription = 'Sobrecarga muscular na coxa';
  (legacyState.players[bothPresentYouth.id].youthDevelopment as unknown as Record<string, unknown>).seasonInjuryCount = 1;
  legacyState.players[bothPresentYouth.id].activeInjury = existingUnified;
  legacyState.players[bothPresentYouth.id].injuryHistory = [];

  const mig1 = migrateInjurySystemState(legacyState);
  const p1 = mig1.players[activeLegacyYouth.id];
  assert.ok(p1.activeInjury);
  assert.equal(p1.activeInjury!.origin, 'training');
  assert.equal(p1.activeInjury!.family, 'ligament_joint');
  assert.equal(p1.activeInjury!.bodyArea, 'tornozelo');
  assert.equal(p1.activeInjury!.roundsRemaining, 3);
  assert.equal(p1.injuryHistory?.length, 2, 'Active + 1 prior season injury should be migrated');
  assert.equal('injuryRoundsRemaining' in (p1.youthDevelopment as unknown as Record<string, unknown>), false);
  assert.equal('injuryDescription' in (p1.youthDevelopment as unknown as Record<string, unknown>), false);
  assert.equal('seasonInjuryCount' in (p1.youthDevelopment as unknown as Record<string, unknown>), false);

  const p2 = mig1.players[pastOnlyLegacyYouth.id];
  assert.equal(p2.activeInjury, null);
  assert.equal(p2.injuryHistory?.length, 1);
  assert.equal(p2.injuryHistory![0].origin, 'training');
  assert.equal(p2.injuryHistory![0].clearedSeason, legacyState.season);

  const p3 = mig1.players[bothPresentYouth.id];
  assert.deepEqual(p3.activeInjury, existingUnified, 'Migration must not overwrite existing unified activeInjury');

  // Strict idempotency: second run returns identical state reference and zero duplicated history
  const mig2 = migrateInjurySystemState(mig1);
  assert.equal(mig2, mig1);
  assert.equal(mig2.players[activeLegacyYouth.id].injuryHistory?.length, 2);
  assert.equal(mig2.players[pastOnlyLegacyYouth.id].injuryHistory?.length, 1);
});

test('7 & 8. Transfers, category moves, and season rollover preserve activeInjury and injuryHistory', () => {
  const baseState = createNewGameState('flamengo', undefined, { worldSeed: 9912 });
  const otherSenior = Object.values(baseState.players).find(
    (p) => p.clubId && p.clubId !== baseState.userClubId && p.squadLevel === 'senior',
  )!;
  const userYouth = getClubYouthPlayers(baseState.players, baseState.userClubId).find(
    (p) => p.youthCategory === 'sub17',
  ) ?? getClubYouthPlayers(baseState.players, baseState.userClubId)[0];
  assert.ok(otherSenior);
  assert.ok(userYouth);

  const matchInjury = buildActiveInjuryFromMatchDetail(
    {
      family: 'muscular',
      severity: 'incapacitating',
      bodyArea: 'panturrilha',
      label: 'Estiramento na panturrilha',
      rounds: 3,
      forcedExit: true,
    },
    otherSenior.id,
    'fx_transfer_test',
    baseState.season,
    baseState.currentRound,
  );
  const matchHist: InjuryHistoryEntry = {
    id: matchInjury.id,
    family: matchInjury.family,
    severity: matchInjury.severity,
    bodyArea: matchInjury.bodyArea,
    label: matchInjury.label,
    origin: 'match',
    season: baseState.season,
    round: baseState.currentRound,
    roundsMissed: 3,
  };

  const youthTraining = buildActiveInjuryFromTraining({
    playerId: userYouth.id,
    family: 'muscular',
    bodyArea: 'adutor',
    label: 'Estiramento leve no adutor',
    season: baseState.season,
    round: baseState.currentRound,
    rounds: 4,
    origin: 'training',
  });
  const youthHist: InjuryHistoryEntry = {
    id: youthTraining.id,
    family: youthTraining.family,
    severity: youthTraining.severity,
    bodyArea: youthTraining.bodyArea,
    label: youthTraining.label,
    origin: 'training',
    season: baseState.season,
    round: baseState.currentRound,
    roundsMissed: 4,
  };

  const sellerDepthId = 'p_test_medical_seller_depth_33';
  let state: GameState = {
    ...baseState,
    players: {
      ...baseState.players,
      [sellerDepthId]: {
        ...otherSenior,
        id: sellerDepthId,
        name: 'Reserva Vendedor Teste',
        activeLoan: undefined,
        squadLevel: 'senior',
      },
      [otherSenior.id]: {
        ...otherSenior,
        activeInjury: matchInjury,
        injuryHistory: [matchHist],
      },
      [userYouth.id]: {
        ...userYouth,
        activeInjury: youthTraining,
        injuryHistory: [youthHist],
      },
    },
  };

  // Transfer preserves activeInjury + injuryHistory
  const transferredState = executeTransfer(state, otherSenior.id, 100000, 5000, 3);
  const movedSenior = transferredState.players[otherSenior.id];
  assert.equal(movedSenior.clubId, baseState.userClubId);
  assert.deepEqual(movedSenior.activeInjury, matchInjury);
  assert.deepEqual(movedSenior.injuryHistory, [matchHist]);

  // Youth category move preserves activeInjury + injuryHistory
  const movedCatRes = moveYouthPlayerCategory(
    transferredState,
    userYouth.id,
    userYouth.youthCategory === 'sub20' ? 'sub18' : 'sub20',
  );
  const stateAfterMove = movedCatRes.ok ? movedCatRes.state : transferredState;
  assert.deepEqual(stateAfterMove.players[userYouth.id].activeInjury, youthTraining);
  assert.deepEqual(stateAfterMove.players[userYouth.id].injuryHistory, [youthHist]);

  // Season rollover preserves activeInjury + injuryHistory on youth players
  const nextSeasonState = startNextSeason(stateAfterMove);
  const rolloverYouth = nextSeasonState.players[userYouth.id];
  assert.ok(rolloverYouth, 'Youth player must survive season rollover');
  assert.deepEqual(rolloverYouth.activeInjury, youthTraining);
  assert.deepEqual(rolloverYouth.injuryHistory, [youthHist]);
});
