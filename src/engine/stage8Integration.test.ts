import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  ActivePersonalLifeEffect,
  ActivePlayerInjury,
  GameState,
  LegalStatus,
  PersonalLeaveRequest,
  Player,
} from '../types/game';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
} from './seasonEngine';
import {
  advanceBehavioralRound,
  advanceBehavioralSeason,
  processAutonomousDepartmentLeaveRequests,
  resolvePersonalLeaveRequest,
} from './playerBehaviorEngine';
import {
  evaluateLoanProposal,
  executeLoanAgreement,
  getDefaultLoanOfferTerms,
  processSeasonEndLoans,
} from './loanEngine';
import { getEligibleLoanDestinations } from './loanEligibility';
import { evaluateManualLoanOffer, loanPlayerToClub } from './footballEcosystemEngine';
import { isPlayerActive, isSeniorSquadPlayer } from './playerEligibility';
import { autoPickBestLineup, canClubReleaseSeniorGoalkeeper, canClubReleaseSeniorPlayer } from './tacticsEngine';
import { migrateParsedSave } from './saveMigration';
import { isPlayerUnavailableDueToInjury } from './injuryEngine';

function makeIncapacitatingInjury(
  id: string,
  season: number,
  round: number,
  roundsRemaining = 4,
): ActivePlayerInjury {
  return {
    id,
    family: 'muscular',
    bodyArea: 'posterior_coxa',
    severity: 'incapacitating',
    label: 'Estiramento muscular',
    initialRounds: roundsRemaining,
    roundsRemaining,
    startedSeason: season,
    startedRound: round,
    unavailableForMatch: true,
    aggravationRisk: 0.3,
  };
}

const SEED = 1234;

function freshState(): GameState {
  return createNewGameState('flamengo', undefined, { worldSeed: SEED });
}

function makeLeaveRequest(
  state: GameState,
  player: Player,
  overrides: Partial<PersonalLeaveRequest> = {},
): PersonalLeaveRequest {
  return {
    id: `leave_s8_${player.id}`,
    playerId: player.id,
    playerName: player.name,
    clubId: state.userClubId,
    reason: 'saude_familiar',
    disclosedReason: true,
    urgency: 'media',
    requestedMatches: 1,
    requestedTrainingDays: 3,
    requestedSeason: state.season,
    requestedRound: state.currentRound,
    startRound: state.currentRound,
    recipient: 'treinador',
    requiresCEODecision: false,
    privacy: 'clube',
    status: 'pendente',
    playerMessage: 'Solicitação de licença de teste integrado.',
    ...overrides,
  };
}

function withPersonalLifeEffect(
  state: GameState,
  playerId: string,
  activeLegalStatus: LegalStatus,
  activeEffect: ActivePersonalLifeEffect | null,
): GameState {
  const player = state.players[playerId];
  return {
    ...state,
    players: {
      ...state.players,
      [playerId]: {
        ...player,
        behavior: {
          ...player.behavior!,
          personalLife: {
            ...player.behavior!.personalLife,
            activeLegalStatus,
            activeEffect,
          },
        },
      },
    },
  };
}

test('1. Season rollover preserves active legal/disciplinary cases, archives expired suspicion/investigation, preserves acusacao/condenacao, and settles plain disciplinary', () => {
  const base = freshState();
  const seniors = Object.values(base.players)
    .filter((p) => p.clubId === base.userClubId && isSeniorSquadPlayer(p) && isPlayerActive(p))
    .sort((a, b) => a.id.localeCompare(b.id));
  const [
    pInvestActive,
    pSuspActive,
    pInvestExpired,
    pSuspExpired,
    pAcusActive,
    pAcusExpired,
    pConvActive,
    pConvExpired,
    pDiscActive,
    pDiscExpired,
  ] = seniors;
  assert.ok(
    pInvestActive &&
      pSuspActive &&
      pInvestExpired &&
      pSuspExpired &&
      pAcusActive &&
      pAcusExpired &&
      pConvActive &&
      pConvExpired &&
      pDiscActive &&
      pDiscExpired,
  );

  const mkEffect = (
    overrides: Partial<ActivePersonalLifeEffect>,
  ): ActivePersonalLifeEffect => ({
    kind: 'ocorrencia_criminal',
    label: 'Ocorrência de teste',
    summary: 'Registro de teste.',
    sentiment: 'negativo',
    focusModifier: -0.02,
    moraleModifier: -2,
    roundsRemaining: 2,
    startedSeason: base.season,
    startedRound: base.currentRound,
    category: 'disciplinar',
    ...overrides,
  });

  let state = base;
  // 1. Investigação ativa
  state = withPersonalLifeEffect(
    state,
    pInvestActive.id,
    'investigacao',
    mkEffect({ legalStatus: 'investigacao', roundsRemaining: 2 }),
  );
  // 2. Suspeita ativa
  state = withPersonalLifeEffect(
    state,
    pSuspActive.id,
    'suspeita',
    mkEffect({ legalStatus: 'suspeita', roundsRemaining: 2 }),
  );
  // 3. Investigação expirada
  state = withPersonalLifeEffect(
    state,
    pInvestExpired.id,
    'investigacao',
    mkEffect({ legalStatus: 'investigacao', roundsRemaining: 0 }),
  );
  // 4. Suspeita expirada
  state = withPersonalLifeEffect(
    state,
    pSuspExpired.id,
    'suspeita',
    mkEffect({ legalStatus: 'suspeita', roundsRemaining: 0 }),
  );
  // 5. Acusação formal ativa
  state = withPersonalLifeEffect(
    state,
    pAcusActive.id,
    'acusacao',
    mkEffect({ legalStatus: 'acusacao', roundsRemaining: 2 }),
  );
  // 6. Acusação formal expirada
  state = withPersonalLifeEffect(
    state,
    pAcusExpired.id,
    'acusacao',
    mkEffect({ legalStatus: 'acusacao', roundsRemaining: 0 }),
  );
  // 7. Condenação ativa
  state = withPersonalLifeEffect(
    state,
    pConvActive.id,
    'condenacao',
    mkEffect({ legalStatus: 'condenacao', roundsRemaining: 2 }),
  );
  // 8. Condenação expirada
  state = withPersonalLifeEffect(
    state,
    pConvExpired.id,
    'condenacao',
    mkEffect({ legalStatus: 'condenacao', roundsRemaining: 0 }),
  );
  // 9a & 9b. Indisciplina sem acusação formal (ativa e expirada)
  state = withPersonalLifeEffect(
    state,
    pDiscActive.id,
    'nenhum',
    mkEffect({ kind: 'problema_alcool_indisciplina', legalStatus: undefined, roundsRemaining: 2 }),
  );
  state = withPersonalLifeEffect(
    state,
    pDiscExpired.id,
    'nenhum',
    mkEffect({ kind: 'problema_alcool_indisciplina', legalStatus: undefined, roundsRemaining: 0 }),
  );

  const rolled = advanceBehavioralSeason(state, state.season, state.season + 1);

  // Active cases keep BOTH activeLegalStatus and activeEffect
  assert.equal(rolled.players[pInvestActive.id].behavior!.personalLife.activeLegalStatus, 'investigacao');
  assert.ok(rolled.players[pInvestActive.id].behavior!.personalLife.activeEffect);
  assert.equal(rolled.players[pSuspActive.id].behavior!.personalLife.activeLegalStatus, 'suspeita');
  assert.ok(rolled.players[pSuspActive.id].behavior!.personalLife.activeEffect);
  assert.equal(rolled.players[pAcusActive.id].behavior!.personalLife.activeLegalStatus, 'acusacao');
  assert.ok(rolled.players[pAcusActive.id].behavior!.personalLife.activeEffect);
  assert.equal(rolled.players[pConvActive.id].behavior!.personalLife.activeLegalStatus, 'condenacao');
  assert.ok(rolled.players[pConvActive.id].behavior!.personalLife.activeEffect);
  assert.equal(rolled.players[pDiscActive.id].behavior!.personalLife.activeLegalStatus, 'nenhum');
  assert.ok(rolled.players[pDiscActive.id].behavior!.personalLife.activeEffect);

  // Expired suspicion/investigation archive neutrally and clear activeEffect
  assert.equal(rolled.players[pInvestExpired.id].behavior!.personalLife.activeLegalStatus, 'arquivado');
  assert.equal(rolled.players[pInvestExpired.id].behavior!.personalLife.activeEffect, null);
  assert.equal(rolled.players[pSuspExpired.id].behavior!.personalLife.activeLegalStatus, 'arquivado');
  assert.equal(rolled.players[pSuspExpired.id].behavior!.personalLife.activeEffect, null);

  // Expired formal charges ('acusacao', 'condenacao') clear activeEffect but KEEP legal status
  assert.equal(rolled.players[pAcusExpired.id].behavior!.personalLife.activeLegalStatus, 'acusacao');
  assert.equal(rolled.players[pAcusExpired.id].behavior!.personalLife.activeEffect, null);
  assert.equal(rolled.players[pConvExpired.id].behavior!.personalLife.activeLegalStatus, 'condenacao');
  assert.equal(rolled.players[pConvExpired.id].behavior!.personalLife.activeEffect, null);

  // Expired plain disciplinary clears activeEffect and keeps 'nenhum'
  assert.equal(rolled.players[pDiscExpired.id].behavior!.personalLife.activeLegalStatus, 'nenhum');
  assert.equal(rolled.players[pDiscExpired.id].behavior!.personalLife.activeEffect, null);
});

test('2. Stale pending leaveRequests for departed/retired players are rejected and pruned', () => {
  const base = freshState();
  const userSeniors = Object.values(base.players)
    .filter((p) => p.clubId === base.userClubId && isSeniorSquadPlayer(p) && isPlayerActive(p))
    .sort((a, b) => a.id.localeCompare(b.id));
  const transferred = userSeniors[0];
  const retired = userSeniors[1];
  const stayed = userSeniors[2];
  const otherClubId = Object.keys(base.clubs).find((id) => id !== base.userClubId)!;

  const reqTransferred = makeLeaveRequest(base, transferred, { id: 'lr_moved' });
  const reqRetired = makeLeaveRequest(base, retired, { id: 'lr_ret' });
  const reqStayed = makeLeaveRequest(base, stayed, {
    id: 'lr_stay',
    recipient: 'ceo',
    requiresCEODecision: true,
  });

  const state: GameState = {
    ...base,
    players: {
      ...base.players,
      [transferred.id]: { ...transferred, clubId: otherClubId },
      [retired.id]: { ...retired, careerStatus: 'retired' },
    },
    behaviorSystem: {
      ...base.behaviorSystem!,
      leaveRequests: [reqTransferred, reqRetired, reqStayed],
    },
  };

  // Manual resolution must refuse departed/retired athletes without applying activeLeave
  const resMoved = resolvePersonalLeaveRequest(state, reqTransferred.id, {
    action: 'aprovar',
    decidedBy: 'treinador',
  });
  assert.equal(resMoved.resolved, false);
  assert.equal(Boolean(resMoved.state.players[transferred.id].behavior?.personalLife.activeLeave), false);

  // Autonomous department processing skips & removes departed/retired requests cleanly
  const afterAuto = processAutonomousDepartmentLeaveRequests(state, state.currentRound);
  assert.deepEqual(
    (afterAuto.behaviorSystem!.leaveRequests || []).map((r) => r.id),
    [reqStayed.id],
  );
  assert.equal(Boolean(afterAuto.players[transferred.id].behavior?.personalLife.activeLeave), false);
  assert.equal(Boolean(afterAuto.players[retired.id].behavior?.personalLife.activeLeave), false);

  // advanceBehavioralRound also prunes stale requests
  const afterRound = advanceBehavioralRound(state, state.currentRound);
  assert.deepEqual(
    (afterRound.behaviorSystem!.leaveRequests || []).map((r) => r.id),
    [reqStayed.id],
  );

  // advanceBehavioralSeason also prunes departed/retired requests while keeping valid pending
  const afterSeason = advanceBehavioralSeason(state, state.season, state.season + 1);
  assert.deepEqual(
    (afterSeason.behaviorSystem!.leaveRequests || []).map((r) => r.id),
    [reqStayed.id],
  );
});

test('3. Loan eligibility, evaluation, and execution block loaning out the last eligible GK', () => {
  const base = freshState();
  base.currentRound = 1; // Transfer window open
  const userGks = Object.values(base.players).filter(
    (p) => p.clubId === base.userClubId && isSeniorSquadPlayer(p) && p.position === 'GOL',
  );
  assert.ok(userGks.length >= 2, 'Expected at least 2 user GKs');

  const work = structuredClone(base);
  // Ensure club has exactly 3 senior GKs, with 2 injured and 1 healthy
  const targetGk = userGks[0];
  if (userGks.length < 3) {
    const cloneGk: Player = {
      ...structuredClone(userGks[1]),
      id: `${userGks[1].id}_extra_gk`,
      name: 'Goleiro Reserva Extra',
    };
    work.players[cloneGk.id] = cloneGk;
    userGks.push(cloneGk);
  }
  const allGks = Object.values(work.players).filter(
    (p) => p.clubId === work.userClubId && isSeniorSquadPlayer(p) && p.position === 'GOL',
  );
  for (const gk of allGks) {
    if (gk.id === targetGk.id) continue;
    work.players[gk.id] = {
      ...gk,
      activeInjury: makeIncapacitatingInjury(`inj_gk_${gk.id}`, work.season, 1, 4),
    };
  }
  // Confirm targetGk is the sole match-eligible GK while total GK count is >= 3
  const squad = Object.values(work.players).filter(
    (p) => p.clubId === work.userClubId && isSeniorSquadPlayer(p),
  );
  assert.ok(squad.filter((p) => p.position === 'GOL').length >= 3);
  assert.equal(
    canClubReleaseSeniorGoalkeeper(squad, targetGk, work.currentRound, work.season).allowed,
    false,
  );

  // 1) Eligibility list must be empty
  assert.deepEqual(getEligibleLoanDestinations(work, targetGk.id), []);

  // 2) Proposal evaluation must reject
  const otherClub = Object.values(work.clubs).find((c) => c.id !== work.userClubId && c.leagueId !== 'conmebol_ext')!;
  const terms = getDefaultLoanOfferTerms(work, targetGk, 'out', 'simples', otherClub.id);
  const evalRes = evaluateLoanProposal({
    state: work,
    playerId: targetGk.id,
    targetClubId: otherClub.id,
    direction: 'out',
    terms,
  });
  assert.equal(evalRes.accepted, false);

  // 3) Execution must refuse (official loanEngine)
  const execRes = executeLoanAgreement({
    state: work,
    playerId: targetGk.id,
    targetClubId: otherClub.id,
    terms,
  });
  assert.equal(execRes.ok, false);
  assert.equal(execRes.state.players[targetGk.id].activeLoan, null);

  // 4) Legacy facade APIs (footballEcosystemEngine) also enforce GK eligibility
  const legacyEval = evaluateManualLoanOffer({
    state: work,
    playerId: targetGk.id,
    targetClubId: otherClub.id,
    direction: 'out',
    durationSeasons: 1,
    wageSharePct: 0.65,
  });
  assert.equal(legacyEval.accepted, false);

  const legacyExec = loanPlayerToClub({
    state: work,
    playerId: targetGk.id,
    targetClubId: otherClub.id,
    wageSharePct: 0.65,
  });
  assert.equal(legacyExec.ok, false);
  assert.equal(legacyExec.state.players[targetGk.id].activeLoan, null);

  // 5) Re-validation at execution: proposal initially valid becomes invalid after another GK injury
  const backupGk = allGks.find((g) => g.id !== targetGk.id)!;
  const initiallyValid = structuredClone(work);
  initiallyValid.players[backupGk.id] = { ...backupGk, activeInjury: null };
  assert.equal(
    canClubReleaseSeniorGoalkeeper(
      Object.values(initiallyValid.players).filter(
        (p) => p.clubId === initiallyValid.userClubId && isSeniorSquadPlayer(p),
      ),
      targetGk,
      initiallyValid.currentRound,
      initiallyValid.season,
    ).allowed,
    true,
  );
  // Before executing the previously evaluated proposal, backup GK suffers an incapacitating injury
  const afterInjury = structuredClone(initiallyValid);
  afterInjury.players[backupGk.id] = {
    ...backupGk,
    activeInjury: makeIncapacitatingInjury(`inj_late_${backupGk.id}`, afterInjury.season, 1, 3),
  };
  assert.equal(
    executeLoanAgreement({
      state: afterInjury,
      playerId: targetGk.id,
      targetClubId: otherClub.id,
      terms,
    }).ok,
    false,
  );
  assert.equal(
    loanPlayerToClub({
      state: afterInjury,
      playerId: targetGk.id,
      targetClubId: otherClub.id,
      wageSharePct: 0.65,
    }).ok,
    false,
  );
});

test('4. Save/reload persistence round-trip with pending events is stable and never duplicates', () => {
  const base = freshState();
  let state = advanceRoundAndSimulateOthers(base);
  state = advanceRoundAndSimulateOthers(state);

  const player = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p) && isPlayerActive(p),
  )!;
  const pendingReq = makeLeaveRequest(state, player, {
    id: 'lr_rt_1',
    recipient: 'ceo',
    requiresCEODecision: true,
  });
  state = {
    ...state,
    behaviorSystem: {
      ...state.behaviorSystem!,
      leaveRequests: [pendingReq],
    },
  };

  const serialized = JSON.stringify(state);
  const reloaded1 = migrateParsedSave(JSON.parse(serialized) as GameState);
  assert.ok(reloaded1);
  const reloaded2 = migrateParsedSave(JSON.parse(JSON.stringify(reloaded1)) as GameState);
  assert.ok(reloaded2);

  assert.equal((reloaded1!.behaviorSystem!.leaveRequests || []).length, 1);
  assert.equal((reloaded2!.behaviorSystem!.leaveRequests || []).length, 1);
  assert.equal(
    reloaded1!.behaviorSystem!.pendingSituations.length,
    reloaded2!.behaviorSystem!.pendingSituations.length,
  );
  assert.equal(
    reloaded1!.behaviorSystem!.agentOutreaches.length,
    reloaded2!.behaviorSystem!.agentOutreaches.length,
  );
  assert.equal(reloaded1!.newsFeed!.length, reloaded2!.newsFeed!.length);
});

test('5. Simultaneous injuries, leave, and disciplinary absences preserve lineup integrity and release guards', () => {
  const base = freshState();
  const userSeniors = Object.values(base.players)
    .filter((p) => p.clubId === base.userClubId && isSeniorSquadPlayer(p) && isPlayerActive(p))
    .sort((a, b) => a.id.localeCompare(b.id));

  const work = structuredClone(base);
  const unavailableIds = new Set<string>();
  // Leave at most 11 eligible seniors (12 total unavailable if squad is 23, etc.)
  const toDisable = userSeniors.slice(0, Math.max(0, userSeniors.length - 11));
  toDisable.forEach((p, idx) => {
    unavailableIds.add(p.id);
    if (idx % 3 === 0) {
      work.players[p.id] = {
        ...work.players[p.id],
        activeInjury: makeIncapacitatingInjury(`inj_s8_${p.id}`, work.season, work.currentRound, 3),
      };
    } else if (idx % 3 === 1) {
      work.players[p.id] = {
        ...work.players[p.id],
        behavior: {
          ...work.players[p.id].behavior!,
          personalLife: {
            ...work.players[p.id].behavior!.personalLife,
            activeLeave: {
              requestId: `lv_${p.id}`,
              reason: 'saude_familiar',
              label: 'Licença pessoal',
              startedSeason: work.season,
              startedRound: work.currentRound,
              totalMatchesApproved: 2,
              matchesRemaining: 2,
              trainingDaysRemaining: 4,
              privacy: 'clube',
            },
          },
        },
      };
    } else {
      work.players[p.id] = {
        ...work.players[p.id],
        behavior: {
          ...work.players[p.id].behavior!,
          personalLife: {
            ...work.players[p.id].behavior!.personalLife,
            activeEffect: {
              kind: 'problema_alcool_indisciplina',
              label: 'Afastamento disciplinar',
              summary: 'Suspenso preventivamente.',
              sentiment: 'negativo',
              focusModifier: -0.04,
              moraleModifier: -3,
              roundsRemaining: 2,
              unavailableRoundsRemaining: 2,
              startedSeason: work.season,
              startedRound: work.currentRound,
              category: 'disciplinar',
            },
          },
        },
      };
    }
  });

  const club = work.clubs[work.userClubId];
  const squad = Object.values(work.players).filter(
    (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
  );
  const picked = autoPickBestLineup(
    squad,
    club.tactics.formation,
    work.currentRound,
    work.season,
  );
  for (const sid of picked.starterIds) {
    assert.equal(unavailableIds.has(sid), false, `Unavailable player ${sid} was fielded`);
    assert.equal(isPlayerUnavailableDueToInjury(work.players[sid]), false);
  }

  // With exactly 11 eligible, releasing any eligible player must be blocked
  const eligiblePlayer = squad.find((p) => !unavailableIds.has(p.id));
  if (eligiblePlayer) {
    const check = canClubReleaseSeniorPlayer(squad, eligiblePlayer, work.currentRound, work.season);
    assert.equal(check.allowed, false);
  }
});

test('6. Three consecutive full seasons preserve governance, squad uniqueness, loan returns, and bounded histories', () => {
  let state = freshState();

  for (let s = 1; s <= 3; s++) {
    assert.equal(state.season, s);
    while (state.currentRound <= state.totalRounds) {
      state = advanceRoundAndSimulateOthers(state);
    }

    const userClub = state.clubs[state.userClubId];
    const seenIds = new Set<string>();
    for (const p of Object.values(state.players)) {
      assert.equal(seenIds.has(p.id), false, `Duplicate player ID ${p.id}`);
      seenIds.add(p.id);
    }
    const seniorSquad = Object.values(state.players).filter(
      (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p) && isPlayerActive(p),
    );
    assert.ok(seniorSquad.length >= 11, `Season ${s} ended with < 11 seniors (${seniorSquad.length})`);

    // Bounded behavioral queues
    const sys = state.behaviorSystem!;
    assert.ok(sys.pendingSituations.length <= 8);
    assert.ok(sys.agentOutreaches.length <= 10);
    assert.ok((sys.ignoredOutreachIds || []).length <= 60);
    assert.ok((sys.ignoredSituationIds || []).length <= 60);
    assert.ok(sys.recentDialogueSummaries.length <= 20);

    // Ensure loan processor handles end-of-season cleanly (no lingering expired loans)
    if (s < 3) {
      state = startNextSeason(state);
      const lingeringExpired = Object.values(state.players).filter(
        (p) => p.activeLoan && p.activeLoan.endSeason <= s,
      );
      assert.equal(lingeringExpired.length, 0);
      // Verify idempotency of processSeasonEndLoans on the new season
      const afterIdemLoan = processSeasonEndLoans(state, {
        finishedSeason: s,
        nextSeason: s + 1,
        relegatedClubIds: new Set(),
      });
      assert.equal(
        Object.values(afterIdemLoan.players).filter((p) => p.activeLoan).length,
        Object.values(state.players).filter((p) => p.activeLoan).length,
      );
    }
  }
});

test('7. advanceBehavioralRound preserves active legal/disciplinary cases, archives expired suspicion/investigation, preserves acusacao/condenacao, and settles plain disciplinary', () => {
  const base = freshState();
  const seniors = Object.values(base.players)
    .filter((p) => p.clubId === base.userClubId && isSeniorSquadPlayer(p) && isPlayerActive(p))
    .sort((a, b) => a.id.localeCompare(b.id));
  const [
    pInvestActive,
    pSuspActive,
    pInvestExp,
    pSuspExp,
    pAcusActive,
    pAcusExp,
    pConvActive,
    pConvExp,
    pDiscActive,
    pDiscExp,
  ] = seniors;
  assert.ok(
    pInvestActive &&
      pSuspActive &&
      pInvestExp &&
      pSuspExp &&
      pAcusActive &&
      pAcusExp &&
      pConvActive &&
      pConvExp &&
      pDiscActive &&
      pDiscExp,
  );

  const mkEffect = (
    overrides: Partial<ActivePersonalLifeEffect>,
  ): ActivePersonalLifeEffect => ({
    kind: 'ocorrencia_criminal',
    label: 'Ocorrência de rodada',
    summary: 'Registro de rodada.',
    sentiment: 'negativo',
    focusModifier: -0.02,
    moraleModifier: -2,
    roundsRemaining: 1,
    startedSeason: base.season,
    startedRound: base.currentRound,
    category: 'disciplinar',
    ...overrides,
  });

  // roundsRemaining: 2 stays active after 1 round tick; roundsRemaining: 1 expires on this tick.
  let state: GameState = { ...base, fixtures: [] };
  state = withPersonalLifeEffect(state, pInvestActive.id, 'investigacao', mkEffect({ legalStatus: 'investigacao', roundsRemaining: 2 }));
  state = withPersonalLifeEffect(state, pSuspActive.id, 'suspeita', mkEffect({ legalStatus: 'suspeita', roundsRemaining: 2 }));
  state = withPersonalLifeEffect(state, pInvestExp.id, 'investigacao', mkEffect({ legalStatus: 'investigacao', roundsRemaining: 1 }));
  state = withPersonalLifeEffect(state, pSuspExp.id, 'suspeita', mkEffect({ legalStatus: 'suspeita', roundsRemaining: 1 }));
  state = withPersonalLifeEffect(state, pAcusActive.id, 'acusacao', mkEffect({ legalStatus: 'acusacao', roundsRemaining: 2 }));
  state = withPersonalLifeEffect(state, pAcusExp.id, 'acusacao', mkEffect({ legalStatus: 'acusacao', roundsRemaining: 1 }));
  state = withPersonalLifeEffect(state, pConvActive.id, 'condenacao', mkEffect({ legalStatus: 'condenacao', roundsRemaining: 2 }));
  state = withPersonalLifeEffect(state, pConvExp.id, 'condenacao', mkEffect({ legalStatus: 'condenacao', roundsRemaining: 1 }));
  state = withPersonalLifeEffect(state, pDiscActive.id, 'nenhum', mkEffect({ kind: 'problema_alcool_indisciplina', legalStatus: undefined, roundsRemaining: 2 }));
  state = withPersonalLifeEffect(state, pDiscExp.id, 'nenhum', mkEffect({ kind: 'problema_alcool_indisciplina', legalStatus: undefined, roundsRemaining: 1 }));

  const after = advanceBehavioralRound(state, state.currentRound);

  // Active cases stay intact with decremented roundsRemaining
  assert.equal(after.players[pInvestActive.id].behavior!.personalLife.activeLegalStatus, 'investigacao');
  assert.equal(after.players[pInvestActive.id].behavior!.personalLife.activeEffect?.roundsRemaining, 1);
  assert.equal(after.players[pSuspActive.id].behavior!.personalLife.activeLegalStatus, 'suspeita');
  assert.equal(after.players[pSuspActive.id].behavior!.personalLife.activeEffect?.roundsRemaining, 1);
  assert.equal(after.players[pAcusActive.id].behavior!.personalLife.activeLegalStatus, 'acusacao');
  assert.equal(after.players[pAcusActive.id].behavior!.personalLife.activeEffect?.roundsRemaining, 1);
  assert.equal(after.players[pConvActive.id].behavior!.personalLife.activeLegalStatus, 'condenacao');
  assert.equal(after.players[pConvActive.id].behavior!.personalLife.activeEffect?.roundsRemaining, 1);
  assert.equal(after.players[pDiscActive.id].behavior!.personalLife.activeLegalStatus, 'nenhum');
  assert.equal(after.players[pDiscActive.id].behavior!.personalLife.activeEffect?.roundsRemaining, 1);

  // Expired suspicion/investigation archive neutrally and clear activeEffect
  assert.equal(after.players[pInvestExp.id].behavior!.personalLife.activeLegalStatus, 'arquivado');
  assert.equal(after.players[pInvestExp.id].behavior!.personalLife.activeEffect, null);
  assert.equal(after.players[pSuspExp.id].behavior!.personalLife.activeLegalStatus, 'arquivado');
  assert.equal(after.players[pSuspExp.id].behavior!.personalLife.activeEffect, null);

  // Expired formal charges ('acusacao', 'condenacao') clear activeEffect but NEVER downgrade status
  assert.equal(after.players[pAcusExp.id].behavior!.personalLife.activeLegalStatus, 'acusacao');
  assert.equal(after.players[pAcusExp.id].behavior!.personalLife.activeEffect, null);
  assert.equal(after.players[pConvExp.id].behavior!.personalLife.activeLegalStatus, 'condenacao');
  assert.equal(after.players[pConvExp.id].behavior!.personalLife.activeEffect, null);

  // Expired plain disciplinary clears activeEffect and keeps 'nenhum'
  assert.equal(after.players[pDiscExp.id].behavior!.personalLife.activeLegalStatus, 'nenhum');
  assert.equal(after.players[pDiscExp.id].behavior!.personalLife.activeEffect, null);
});
