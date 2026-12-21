import assert from 'node:assert/strict';
import test from 'node:test';
import {
  InjuryHistoryEntry,
  Player,
  PlayerPhysicalProfile,
} from '../types/game';
import { createNewGameState, advanceRoundAndSimulateOthers } from './seasonEngine';
import { buildActiveInjuryFromTraining } from './injuryEngine';
import { getClubYouthPlayers } from './youthAcademyEngine';
import {
  advanceYouthDevelopmentRound,
  computeYouthTrainingInjuryRisk,
} from './youthDevelopmentEngine';

function withProfile(player: Player, overrides: Partial<PlayerPhysicalProfile>): Player {
  return {
    ...player,
    fitness: 85,
    activeInjury: null,
    injuryHistory: [],
    physicalProfile: {
      injuryProneness: 50,
      muscleRecovery: 60,
      impactResistance: 60,
      jointStability: 60,
      ...overrides,
    },
  };
}

function makeClearedHistory(params: {
  id: string;
  family: InjuryHistoryEntry['family'];
  bodyArea: string;
  clearedSeason: number;
  clearedRound: number;
  severity?: InjuryHistoryEntry['severity'];
}): InjuryHistoryEntry {
  return {
    id: params.id,
    family: params.family,
    severity: params.severity ?? 'incapacitating',
    bodyArea: params.bodyArea,
    label: `Lesão prévia (${params.bodyArea})`,
    origin: 'training',
    season: params.clearedSeason,
    round: Math.max(1, params.clearedRound - 2),
    roundsMissed: 3,
    clearedSeason: params.clearedSeason,
    clearedRound: params.clearedRound,
  };
}

function getSampleYouth(): { state: ReturnType<typeof createNewGameState>; youth: Player } {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 7101 });
  const youth = getClubYouthPlayers(state.players, state.userClubId).find((p) => p.age >= 15)!;
  assert.ok(youth);
  return { state, youth: structuredClone(youth) };
}

test('1. Equivalent players with different injuryProneness receive proportionally different bounded risk', () => {
  const { youth } = getSampleYouth();
  const lowProne = withProfile(youth, { injuryProneness: 20 });
  const neutral = withProfile(youth, { injuryProneness: 50 });
  const highProne = withProfile(youth, { injuryProneness: 85 });

  const rLow = computeYouthTrainingInjuryRisk({
    player: lowProne,
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    season: 1,
    round: 10,
    hasPreventionShield: false,
  });
  const rMid = computeYouthTrainingInjuryRisk({
    player: neutral,
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    season: 1,
    round: 10,
    hasPreventionShield: false,
  });
  const rHigh = computeYouthTrainingInjuryRisk({
    player: highProne,
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    season: 1,
    round: 10,
    hasPreventionShield: false,
  });

  assert.equal(rMid.baseRisk, 0.11);
  assert.equal(rMid.pronenessMultiplier, 1);
  assert.equal(rMid.effectiveRisk, 0.11);

  assert.ok(rLow.pronenessMultiplier < rMid.pronenessMultiplier);
  assert.ok(rHigh.pronenessMultiplier > rMid.pronenessMultiplier);
  assert.ok(rLow.effectiveRisk < rMid.effectiveRisk);
  assert.ok(rHigh.effectiveRisk > rMid.effectiveRisk);

  // Bounds respected [0.72, 1.32]
  assert.ok(rLow.pronenessMultiplier >= 0.72 && rHigh.pronenessMultiplier <= 1.32);

  // Prevention shield stays preserved (0.25x)
  const rShielded = computeYouthTrainingInjuryRisk({
    player: highProne,
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    season: 1,
    round: 10,
    hasPreventionShield: true,
  });
  assert.equal(rShielded.preventionShield, 0.25);
  assert.equal(rShielded.effectiveRisk, Math.round(rHigh.effectiveRisk * 0.25 * 10000) / 10000);
});

test('2 & 3. Recurrence increases risk for matching family/area and does not penalize unrelated family or contusion area', () => {
  const { youth } = getSampleYouth();
  const clean = withProfile(youth, { injuryProneness: 50 });

  const withHamstringHistory: Player = {
    ...clean,
    injuryHistory: [
      makeClearedHistory({
        id: 'prev_ham',
        family: 'muscular',
        bodyArea: 'posterior_coxa',
        clearedSeason: 1,
        clearedRound: 8,
      }),
    ],
  };

  // Same family & same bodyArea -> strong controlled boost
  const sameArea = computeYouthTrainingInjuryRisk({
    player: withHamstringHistory,
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    season: 1,
    round: 10,
    hasPreventionShield: false,
  });
  assert.ok(sameArea.recurrenceMultiplier > 1.3);
  assert.ok(sameArea.recurrenceMultiplier <= 2.3);
  assert.equal(sameArea.matchedInjuryId, 'prev_ham');
  assert.ok(sameArea.effectiveRisk > 0.11);

  // Different family (ligament_joint) -> NO penalty (1.0x)
  const diffFamily = computeYouthTrainingInjuryRisk({
    player: withHamstringHistory,
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'ligament_joint',
    bodyArea: 'joelho',
    season: 1,
    round: 10,
    hasPreventionShield: false,
  });
  assert.equal(diffFamily.recurrenceMultiplier, 1);
  assert.equal(diffFamily.matchedInjuryId, undefined);
  assert.equal(diffFamily.effectiveRisk, 0.11);

  // Contusion on different body area -> NO penalty (1.0x)
  const withAnkleContusion: Player = {
    ...clean,
    injuryHistory: [
      makeClearedHistory({
        id: 'prev_cont',
        family: 'contusion',
        bodyArea: 'tornozelo',
        clearedSeason: 1,
        clearedRound: 9,
      }),
    ],
  };
  const diffContusionArea = computeYouthTrainingInjuryRisk({
    player: withAnkleContusion,
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'contusion',
    bodyArea: 'ombro',
    season: 1,
    round: 10,
    hasPreventionShield: false,
  });
  assert.equal(diffContusionArea.recurrenceMultiplier, 1);
  assert.equal(diffContusionArea.matchedInjuryId, undefined);
});

test('4. Old injuries decay temporally and cease adding recurrence risk after the active window', () => {
  const { youth } = getSampleYouth();
  const player: Player = {
    ...withProfile(youth, { injuryProneness: 50 }),
    injuryHistory: [
      makeClearedHistory({
        id: 'old_ham',
        family: 'muscular',
        bodyArea: 'posterior_coxa',
        clearedSeason: 1,
        clearedRound: 2,
      }),
    ],
  };

  const recent = computeYouthTrainingInjuryRisk({
    player,
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    season: 1,
    round: 4, // 2 rounds since clearance
    hasPreventionShield: false,
  });
  const later = computeYouthTrainingInjuryRisk({
    player,
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    season: 1,
    round: 7, // 5 rounds since clearance
    hasPreventionShield: false,
  });
  const expired = computeYouthTrainingInjuryRisk({
    player,
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    season: 1,
    round: 12, // 10 rounds since clearance (>= 8 round window)
    hasPreventionShield: false,
  });

  assert.ok(recent.recurrenceMultiplier > later.recurrenceMultiplier);
  assert.ok(later.recurrenceMultiplier > expired.recurrenceMultiplier);
  assert.equal(expired.recurrenceMultiplier, 1);
  assert.equal(expired.matchedInjuryId, undefined);
});

test('5. Physical attributes affect ONLY their corresponding injury family', () => {
  const { youth } = getSampleYouth();
  const specialist = withProfile(youth, {
    injuryProneness: 50,
    muscleRecovery: 95, // strong for muscular
    impactResistance: 60, // neutral for contusion
    jointStability: 25, // weak for ligament_joint
  });

  const musc = computeYouthTrainingInjuryRisk({
    player: specialist,
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'muscular',
    bodyArea: 'adutor',
    season: 1,
    round: 10,
    hasPreventionShield: false,
  });
  const cont = computeYouthTrainingInjuryRisk({
    player: specialist,
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'contusion',
    bodyArea: 'tornozelo',
    season: 1,
    round: 10,
    hasPreventionShield: false,
  });
  const lig = computeYouthTrainingInjuryRisk({
    player: specialist,
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'ligament_joint',
    bodyArea: 'joelho',
    season: 1,
    round: 10,
    hasPreventionShield: false,
  });

  assert.equal(musc.physicalMultiplier, 1.0, 'High muscleRecovery must NOT lower muscular risk');
  assert.equal(musc.effectiveRisk, 0.11);
  assert.equal(cont.physicalMultiplier, 1.0, 'Neutral impactResistance should yield 1.0x');
  assert.ok(lig.physicalMultiplier > 1.0, 'Low jointStability should raise ligament/joint risk');
  assert.ok(cont.effectiveRisk < lig.effectiveRisk);

  // Low muscleRecovery still increases muscular injury risk
  const weakMusc = computeYouthTrainingInjuryRisk({
    player: withProfile(youth, { injuryProneness: 50, muscleRecovery: 25 }),
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'muscular',
    bodyArea: 'adutor',
    season: 1,
    round: 10,
    hasPreventionShield: false,
  });
  assert.ok(weakMusc.physicalMultiplier > 1.0, 'Low muscleRecovery should raise muscular risk');
  assert.ok(weakMusc.effectiveRisk > 0.11);

  // High impactResistance & jointStability still preserve symmetric reduction
  const strongImpact = computeYouthTrainingInjuryRisk({
    player: withProfile(youth, { injuryProneness: 50, impactResistance: 95 }),
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'contusion',
    bodyArea: 'tornozelo',
    season: 1,
    round: 10,
    hasPreventionShield: false,
  });
  const strongJoint = computeYouthTrainingInjuryRisk({
    player: withProfile(youth, { injuryProneness: 50, jointStability: 95 }),
    overloadState: 'sobrecarga',
    fatigue: 70,
    family: 'ligament_joint',
    bodyArea: 'joelho',
    season: 1,
    round: 10,
    hasPreventionShield: false,
  });
  assert.ok(strongImpact.physicalMultiplier < 1.0, 'High impactResistance should lower contusion risk');
  assert.ok(strongJoint.physicalMultiplier < 1.0, 'High jointStability should lower ligament/joint risk');

  // Extreme combination (esgotado + fragile + max recurrence) MUST be capped at 0.40
  const fragileRecurrent: Player = {
    ...withProfile(youth, { injuryProneness: 88, muscleRecovery: 25 }),
    fitness: 40,
    injuryHistory: [
      makeClearedHistory({
        id: 'rec_1',
        family: 'muscular',
        bodyArea: 'posterior_coxa',
        clearedSeason: 1,
        clearedRound: 10,
        severity: 'long_term',
      }),
      makeClearedHistory({
        id: 'rec_2',
        family: 'muscular',
        bodyArea: 'posterior_coxa',
        clearedSeason: 1,
        clearedRound: 10,
        severity: 'long_term',
      }),
      makeClearedHistory({
        id: 'rec_3',
        family: 'muscular',
        bodyArea: 'posterior_coxa',
        clearedSeason: 1,
        clearedRound: 10,
        severity: 'long_term',
      }),
    ],
  };
  const extreme = computeYouthTrainingInjuryRisk({
    player: fragileRecurrent,
    overloadState: 'esgotado',
    fatigue: 95,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    season: 1,
    round: 10,
    hasPreventionShield: false,
  });
  assert.equal(extreme.recurrenceMultiplier, 2.3);
  assert.equal(extreme.effectiveRisk, 0.4);
});

test('6. Already injured players receive zero new injury risk and never stack injuries in advanceYouthDevelopmentRound', () => {
  const { state, youth } = getSampleYouth();
  const activeInj = buildActiveInjuryFromTraining({
    playerId: youth.id,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    label: 'Estiramento muscular',
    season: state.season,
    round: state.currentRound,
    rounds: 4,
  });
  const injuredYouth: Player = {
    ...withProfile(youth, { injuryProneness: 88, muscleRecovery: 25 }),
    activeInjury: activeInj,
    injuryHistory: [
      {
        id: activeInj.id,
        family: activeInj.family,
        severity: activeInj.severity,
        bodyArea: activeInj.bodyArea,
        label: activeInj.label,
        origin: 'training',
        season: state.season,
        round: state.currentRound,
        roundsMissed: 4,
      },
    ],
    youthDevelopment: {
      ...youth.youthDevelopment!,
      trainingLoad: 95,
      fatigue: 95,
      overloadState: 'esgotado',
      activeSpecialProgram: null,
    },
  };

  const risk = computeYouthTrainingInjuryRisk({
    player: injuredYouth,
    overloadState: 'esgotado',
    fatigue: 95,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    season: state.season,
    round: state.currentRound,
    hasPreventionShield: false,
  });
  assert.equal(risk.effectiveRisk, 0);

  const nextState = advanceYouthDevelopmentRound({
    ...state,
    players: { ...state.players, [youth.id]: injuredYouth },
  });
  assert.equal(nextState.players[youth.id].injuryHistory?.length, 1);
  assert.equal(nextState.players[youth.id].activeInjury?.id, activeInj.id);
});

test('7 & 8. Training injuries are recorded once in unified history with origin=training and recover once per round without double-decrement', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 7108 });
  const clubId = state.userClubId;
  const youth = getClubYouthPlayers(state.players, clubId).find((p) => p.age >= 15)!;
  assert.ok(youth);

  const activeInj = buildActiveInjuryFromTraining({
    playerId: youth.id,
    family: 'muscular',
    bodyArea: 'adutor',
    label: 'Estiramento leve no adutor',
    season: state.season,
    round: state.currentRound,
    rounds: 5,
    origin: 'training',
  });
  state = {
    ...state,
    owner: {
      ...state.owner,
      staff: state.owner.staff.filter((s) => s.role !== 'Preparador Físico'),
    },
    clubs: {
      ...state.clubs,
      [clubId]: {
        ...state.clubs[clubId],
        facilities: { ...state.clubs[clubId].facilities, training: 2 },
      },
    },
    players: {
      ...state.players,
      [youth.id]: {
        ...withProfile(youth, { muscleRecovery: 60 }),
        activeInjury: activeInj,
        injuryHistory: [
          {
            id: activeInj.id,
            family: activeInj.family,
            severity: activeInj.severity,
            bodyArea: activeInj.bodyArea,
            label: activeInj.label,
            origin: 'training',
            season: state.season,
            round: state.currentRound,
            roundsMissed: 5,
          },
        ],
        youthDevelopment: {
          ...youth.youthDevelopment!,
          activeSpecialProgram: null,
        },
      },
    },
  };

  // Full round tick: exactly 1 unit decrement (5 -> 4), no duplicate history entry, origin='training' preserved
  const afterRound = advanceRoundAndSimulateOthers(state);
  const updated = afterRound.players[youth.id];
  assert.equal(updated.activeInjury?.roundsRemaining, 4);
  assert.equal(updated.activeInjury?.origin, 'training');
  assert.equal(updated.injuryHistory?.length, 1);
  assert.equal(updated.injuryHistory?.[0].origin, 'training');
});
