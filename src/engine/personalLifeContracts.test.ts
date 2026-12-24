import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState } from './seasonEngine';
import {
  applyPersonalLifeEvent,
  computePersonalLifeContractModifiers,
  ensurePlayerBehaviorProfile,
  getBehavioralRenewalModifiers,
  migrateBehavioralSystemState,
} from './playerBehaviorEngine';
import {
  getDefaultPersonalOffer,
  isPlayerRefusingRenewalDueToPromise,
  openOrResumeNegotiation,
} from './negotiationEngine';
import { evaluatePlayerTransferWillingness } from './autonomousMarketEngine';
import { executePresidentConversation } from './presidentConversationEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';
import type { GameState, Player, PlayerPersonalLife } from '../types/game';

function getNeutralPersonalLife(): PlayerPersonalLife {
  return {
    maritalStatus: 'solteiro',
    hasChildren: false,
    childrenCount: 0,
    cityAdaptation: 66,
    familyStability: 66,
    activeEffect: null,
    ownsProperty: false,
    propertyCount: 0,
    marriageCount: 0,
    publicImage: 75,
    eventHistory: [],
    disciplinaryIncidentsCount: 0,
    activeLegalStatus: 'nenhum',
  };
}

function getUserSenior(state: GameState): Player {
  const player = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  );
  assert.ok(player, 'Expected at least one senior player at user club');
  return player;
}

function getExternalTarget(state: GameState, sameCountry = true): Player {
  const userClub = state.clubs[state.userClubId];
  const target = Object.values(state.players).find((p) => {
    if (!p.clubId || p.clubId === userClub.id || !isSeniorSquadPlayer(p)) return false;
    const club = state.clubs[p.clubId];
    if (!club) return false;
    return sameCountry ? club.country === userClub.country : club.country !== userClub.country;
  });
  assert.ok(target, `Expected external senior target (sameCountry=${sameCountry})`);
  return target;
}

test('1. Player with neutral/no personal events keeps exact previous contractual behavior', () => {
  const state = createNewGameState('flamengo');
  const p = getUserSenior(state);
  const s = structuredClone(state);
  s.players[p.id].behavior!.personalLife = getNeutralPersonalLife();

  const mods = computePersonalLifeContractModifiers(s, s.players[p.id]);
  assert.equal(mods.hasPersonalLifeData, false);
  assert.equal(mods.wageExpectationMultiplier, 1.0);
  assert.equal(mods.preferredYearsDelta, 0);
  assert.equal(mods.longContractPreferenceAdj, 0);
  assert.equal(mods.sportingInterestDelta, 0);
  assert.equal(mods.transferOutWillingnessDelta, 0);
  assert.equal(mods.abroadRelocationPenalty, 0);
  assert.equal(mods.renewalTrustDelta, 0);
  assert.equal(mods.renewalWageToleranceDelta, 0);
  assert.equal(mods.signals.length, 0);

  const renewal = getBehavioralRenewalModifiers(s, p.id);
  assert.equal(renewal.refusingRenewal, false);
  assert.equal(renewal.personalLife?.hasPersonalLifeData, false);

  const defaultOffer = getDefaultPersonalOffer(s, s.players[p.id]);
  assert.equal(defaultOffer.contractYears, s.players[p.id].age >= 32 ? 2 : 3);
});

test('2. Family stability, marriage, and children lead player to value longer contracts and resist relocation', () => {
  const state = createNewGameState('flamengo');
  const target = getExternalTarget(state, true);
  const destClub = state.clubs[state.userClubId];

  // Neutral baseline
  const sNeutral = structuredClone(state);
  const extPlayer = sNeutral.players[target.id];
  extPlayer.age = 27;
  const initializedNeutral = ensurePlayerBehaviorProfile(
    extPlayer,
    extPlayer.clubId ? sNeutral.clubs[extPlayer.clubId] : undefined,
    sNeutral.season,
    sNeutral.currentRound,
    undefined,
    false,
  );
  initializedNeutral.behavior!.personalLife = getNeutralPersonalLife();
  sNeutral.players[target.id] = initializedNeutral;
  const baseOffer = getDefaultPersonalOffer(sNeutral, sNeutral.players[target.id]);
  const baseWill = evaluatePlayerTransferWillingness({
    state: sNeutral,
    player: sNeutral.players[target.id],
    destinationClub: destClub,
    offeredWage: Math.round(target.wage * 1.1),
    contractYears: 3,
    expectedStarter: true,
  });

  // Strong family stability: married, 2 kids, owns property, high family stability & city adaptation
  const sStable = structuredClone(sNeutral);
  sStable.players[target.id].behavior!.personalLife = {
    ...getNeutralPersonalLife(),
    maritalStatus: 'casado',
    hasChildren: true,
    childrenCount: 2,
    ownsProperty: true,
    propertyCount: 1,
    familyStability: 90,
    cityAdaptation: 86,
  };
  const stableMods = computePersonalLifeContractModifiers(sStable, sStable.players[target.id]);
  assert.equal(stableMods.hasPersonalLifeData, true);
  assert.equal(stableMods.preferredYearsDelta, 1);
  assert.ok(stableMods.longContractPreferenceAdj > 0.03);
  assert.ok(stableMods.transferOutWillingnessDelta < 0);
  assert.ok(stableMods.abroadRelocationPenalty < 0);

  const stableOffer = getDefaultPersonalOffer(sStable, sStable.players[target.id]);
  assert.ok(
    stableOffer.contractYears > baseOffer.contractYears,
    `Expected longer suggested contract (${stableOffer.contractYears} vs ${baseOffer.contractYears})`,
  );

  const stableWill = evaluatePlayerTransferWillingness({
    state: sStable,
    player: sStable.players[target.id],
    destinationClub: destClub,
    offeredWage: Math.round(target.wage * 1.1),
    contractYears: 3,
    expectedStarter: true,
  });
  assert.ok(
    stableWill.score < baseWill.score,
    `Expected rooted family player to be less eager to leave (${stableWill.score} vs ${baseWill.score})`,
  );
});

test('3. Personal events influence wage expectations modestly without absurd distortion', () => {
  const state = createNewGameState('flamengo');
  const p = getUserSenior(state);

  const sBase = structuredClone(state);
  sBase.players[p.id].behavior!.personalLife = getNeutralPersonalLife();
  const baseRenewal = getBehavioralRenewalModifiers(sBase, p.id);

  const sFin = applyPersonalLifeEvent(sBase, p.id, 'dificuldade_financeira', {
    privacy: 'privado',
  });
  assert.equal(sFin.applied, true);
  const finMods = computePersonalLifeContractModifiers(sFin.state, sFin.state.players[p.id]);
  assert.ok(finMods.wageExpectationMultiplier > 1.0);
  assert.ok(finMods.wageExpectationMultiplier <= 1.08);
  assert.ok(finMods.renewalWageToleranceDelta > 0);
  const finRenewal = getBehavioralRenewalModifiers(sFin.state, p.id);
  assert.ok(finRenewal.wageToleranceMultiplier >= baseRenewal.wageToleranceMultiplier);

  // Confirm hidden negotiation limits reflect modest shift and remain bounded
  const ext = getExternalTarget(state, true);
  const sExtBase = structuredClone(state);
  const extTarget = sExtBase.players[ext.id];
  const initializedExt = ensurePlayerBehaviorProfile(
    extTarget,
    extTarget.clubId ? sExtBase.clubs[extTarget.clubId] : undefined,
    sExtBase.season,
    sExtBase.currentRound,
    undefined,
    false,
  );
  initializedExt.behavior!.personalLife = getNeutralPersonalLife();
  initializedExt.isTransferListed = true;
  sExtBase.players[ext.id] = initializedExt;
  const openBase = openOrResumeNegotiation(sExtBase, ext.id);
  assert.ok(openBase.session);

  const sExtEvent = applyPersonalLifeEvent(sExtBase, ext.id, 'dificuldade_financeira', {
    privacy: 'privado',
  });
  const openEvent = openOrResumeNegotiation(sExtEvent.state, ext.id);
  assert.ok(openEvent.session);
  const ratio =
    openEvent.session.hiddenLimits.playerMinWage / openBase.session.hiddenLimits.playerMinWage;
  assert.ok(ratio >= 1.0 && ratio <= 1.12, `Unexpected wage shift ratio: ${ratio}`);
});

test('4. Broken promises continue influencing trust and blocking renewal', () => {
  const state = createNewGameState('flamengo');
  const p = getUserSenior(state);
  const s = structuredClone(state);

  // Scenario A: behavioral promise broken with low trust
  s.players[p.id].behavior!.personalLife = {
    ...getNeutralPersonalLife(),
    familyStability: 88,
    cityAdaptation: 88,
    maritalStatus: 'casado',
    hasChildren: true,
    childrenCount: 1,
  };
  s.players[p.id].behavior!.coachRelation.trust = 32;
  s.players[p.id].behavior!.activePromises = [
    {
      id: 'prom_broken_test',
      kind: 'mais_minutos',
      description: 'Garantir sequência como titular.',
      madeSeason: s.season,
      madeRound: 1,
      deadlineSeason: s.season,
      deadlineRound: 5,
      status: 'quebrada',
    },
  ];
  const behRenewal = getBehavioralRenewalModifiers(s, p.id);
  assert.equal(behRenewal.refusingRenewal, true);

  // Scenario B: contract role promise tracker broken + transfer requested
  s.players[p.id].contract = {
    signedSeason: s.season,
    signedRound: 1,
    weeklyWage: p.wage,
    contractYears: 2,
    signingBonus: 0,
    agentCommission: 0,
    appearanceBonus: 0,
    goalAssistBonus: 0,
    titleBonus: 0,
    performanceBonus: 0,
    promisedRole: 'titular_importante',
    squadImportance: 'Pilar do Elenco',
    releaseClause: 0,
    promotionWageRisePct: 0,
    sellOnClubId: null,
    sellOnPct: 0,
    promiseTracker: {
      promisedRole: 'titular_importante',
      squadImportance: 'Pilar do Elenco',
      assignedSeason: s.season,
      assignedRound: 1,
      status: 'descumprida',
      eligibleTeamMatches: 6,
      matchesStarted: 1,
      matchesPlayed: 2,
      consecutiveSnubs: 3,
      breachCount: 1,
      transferRequested: true,
      lastEvaluatedRound: s.currentRound,
      lastEvaluatedSeason: s.season,
      note: 'Promessa descumprida em campo.',
    },
  };
  const promiseCheck = isPlayerRefusingRenewalDueToPromise(s, p.id);
  assert.equal(promiseCheck.refusing, true);
});

test('5. Satisfaction and dissatisfaction with city/club influence renewal and willingness to leave', () => {
  const state = createNewGameState('flamengo');
  const p = getUserSenior(state);
  const otherClub = Object.values(state.clubs).find((c) => c.id !== state.userClubId)!;

  // Satisfied player
  const sHappy = structuredClone(state);
  sHappy.players[p.id].behavior!.personalLife = {
    ...getNeutralPersonalLife(),
    maritalStatus: 'casado',
    hasChildren: true,
    childrenCount: 1,
    cityAdaptation: 90,
    familyStability: 88,
    ownsProperty: true,
    propertyCount: 1,
  };
  sHappy.players[p.id].behavior!.coachRelation.trust = 78;
  const happyRenew = getBehavioralRenewalModifiers(sHappy, p.id);
  assert.equal(happyRenew.refusingRenewal, false);

  // Dissatisfied player (low city adaptation)
  const sUnhappy = structuredClone(state);
  sUnhappy.players[p.id].behavior!.personalLife = {
    ...getNeutralPersonalLife(),
    cityAdaptation: 28,
    familyStability: 42,
  };
  sUnhappy.players[p.id].behavior!.coachRelation.trust = 44;
  const unhappyRenew = getBehavioralRenewalModifiers(sUnhappy, p.id);
  assert.equal(unhappyRenew.refusingRenewal, true);
  assert.ok(unhappyRenew.wageToleranceMultiplier > happyRenew.wageToleranceMultiplier);

  // Dissatisfied player is more willing to consider transferring out
  const happyWill = evaluatePlayerTransferWillingness({
    state: sHappy,
    player: sHappy.players[p.id],
    destinationClub: otherClub,
    offeredWage: p.wage,
    contractYears: 3,
    expectedStarter: true,
  });
  const unhappyWill = evaluatePlayerTransferWillingness({
    state: sUnhappy,
    player: sUnhappy.players[p.id],
    destinationClub: otherClub,
    offeredWage: p.wage,
    contractYears: 3,
    expectedStarter: true,
  });
  assert.ok(
    unhappyWill.score > happyWill.score,
    `Expected unhappy player to be more open to leaving (${unhappyWill.score} vs ${happyWill.score})`,
  );

  // Execute president renewal conversation for happy player with strong stability
  sHappy.players[p.id].age = 26;
  sHappy.players[p.id].contractYears = 1;
  sHappy.players[p.id].specialTraits = [];
  const convRes = executePresidentConversation(sHappy, 'players', p.id, 'player_renew');
  assert.ok(convRes.state.players[p.id].contractYears >= 4);
});

test('6. Personal events decay temporally and are NOT re-applied repeatedly each round', () => {
  const state = createNewGameState('flamengo');
  const p = getUserSenior(state);
  const sFresh = structuredClone(state);
  sFresh.season = 1;
  sFresh.currentRound = 4;
  sFresh.players[p.id].behavior!.personalLife = {
    ...getNeutralPersonalLife(),
    eventHistory: [
      {
        id: `ple_1_4_${p.id}_dificuldade_financeira`,
        kind: 'dificuldade_financeira',
        category: 'financeiro',
        season: 1,
        round: 4,
        summary: 'Ajuste financeiro temporário.',
        privacy: 'privado',
      },
      // Duplicate record with identical ID must not stack
      {
        id: `ple_1_4_${p.id}_dificuldade_financeira`,
        kind: 'dificuldade_financeira',
        category: 'financeiro',
        season: 1,
        round: 4,
        summary: 'Ajuste financeiro temporário.',
        privacy: 'privado',
      },
    ],
  };
  const freshMods = computePersonalLifeContractModifiers(sFresh, sFresh.players[p.id]);
  assert.equal(freshMods.wageExpectationMultiplier, 1.04);

  // Repeated evaluation on the same round is completely idempotent
  const repeatMods = computePersonalLifeContractModifiers(sFresh, sFresh.players[p.id]);
  assert.deepEqual(repeatMods, freshMods);

  // Half a season later (20 rounds elapsed) -> decayed weight (0.35)
  const sMid = structuredClone(sFresh);
  sMid.currentRound = 24;
  const midMods = computePersonalLifeContractModifiers(sMid, sMid.players[p.id]);
  assert.ok(midMods.wageExpectationMultiplier < freshMods.wageExpectationMultiplier);
  assert.ok(midMods.wageExpectationMultiplier > 1.0);

  // Over 2 seasons later -> fully faded (1.0)
  const sOld = structuredClone(sFresh);
  sOld.season = 4;
  sOld.currentRound = 10;
  const oldMods = computePersonalLifeContractModifiers(sOld, sOld.players[p.id]);
  assert.equal(oldMods.wageExpectationMultiplier, 1.0);
});

test('7. Personal life news reflects real recorded events, respects privacy, and is not duplicated', () => {
  const state = createNewGameState('flamengo');
  const p = getUserSenior(state);
  const s = structuredClone(state);
  s.players[p.id].behavior!.personalLife = getNeutralPersonalLife();

  // Public event -> creates exactly 1 news article
  const pubRes = applyPersonalLifeEvent(s, p.id, 'casamento', { privacy: 'publico' });
  assert.equal(pubRes.applied, true);
  assert.ok(pubRes.newsArticle, 'Expected news article for public wedding event');
  const weddingNewsCount = pubRes.state.newsFeed.filter(
    (n) => n.id === pubRes.newsArticle!.id,
  ).length;
  assert.equal(weddingNewsCount, 1);

  // Re-applying identical event on same round must NOT duplicate news
  const pubResAgain = applyPersonalLifeEvent(pubRes.state, p.id, 'casamento', {
    privacy: 'publico',
  });
  const afterCount = pubResAgain.state.newsFeed.filter(
    (n) => n.id === pubRes.newsArticle!.id,
  ).length;
  assert.equal(afterCount, 1);

  // Private event -> MUST NOT leak into newsFeed
  const privRes = applyPersonalLifeEvent(s, p.id, 'dificuldade_financeira', {
    privacy: 'privado',
  });
  assert.equal(privRes.applied, true);
  assert.equal(privRes.newsArticle, undefined);
  assert.equal(privRes.state.newsFeed.length, s.newsFeed.length);
});

test('8. Modifiers stay strictly bounded even under extreme stacked inputs', () => {
  const state = createNewGameState('flamengo');
  const p = getUserSenior(state);
  const s = structuredClone(state);
  s.season = 2;
  s.currentRound = 10;
  s.players[p.id].behavior!.personalLife = {
    maritalStatus: 'divorciado',
    hasChildren: true,
    childrenCount: 6,
    ownsProperty: true,
    propertyCount: 5,
    cityAdaptation: 0,
    familyStability: 0,
    activeLegalStatus: 'condenacao',
    eventHistory: [
      { id: 'e1', kind: 'dificuldade_financeira', category: 'financeiro', season: 2, round: 10, summary: '', privacy: 'privado' },
      { id: 'e2', kind: 'separacao', category: 'familia', season: 2, round: 10, summary: '', privacy: 'privado' },
      { id: 'e3', kind: 'divorcio', category: 'familia', season: 2, round: 10, summary: '', privacy: 'privado' },
      { id: 'e4', kind: 'troca_empresario', category: 'carreira', season: 2, round: 10, summary: '', privacy: 'publico' },
      { id: 'e5', kind: 'nascimento_filho', category: 'familia', season: 2, round: 10, summary: '', privacy: 'publico' },
      { id: 'e6', kind: 'compra_imovel', category: 'moradia', season: 2, round: 10, summary: '', privacy: 'privado' },
    ],
  };

  const mods = computePersonalLifeContractModifiers(s, s.players[p.id]);
  assert.ok(mods.wageExpectationMultiplier >= 0.94 && mods.wageExpectationMultiplier <= 1.08);
  assert.ok(mods.preferredYearsDelta >= -1 && mods.preferredYearsDelta <= 1);
  assert.ok(mods.longContractPreferenceAdj >= -0.04 && mods.longContractPreferenceAdj <= 0.06);
  assert.ok(mods.sportingInterestDelta >= -14 && mods.sportingInterestDelta <= 14);
  assert.ok(mods.transferOutWillingnessDelta >= -18 && mods.transferOutWillingnessDelta <= 18);
  assert.ok(mods.abroadRelocationPenalty >= -12 && mods.abroadRelocationPenalty <= 0);
  assert.ok(mods.renewalTrustDelta >= -10 && mods.renewalTrustDelta <= 10);
  assert.ok(mods.renewalWageToleranceDelta >= -0.06 && mods.renewalWageToleranceDelta <= 0.07);

  const renewal = getBehavioralRenewalModifiers(s, p.id);
  assert.ok(renewal.wageToleranceMultiplier >= 0.84 && renewal.wageToleranceMultiplier <= 1.25);
});

test('9. Negotiations work cleanly for players without behavior or personalLife data', () => {
  const state = createNewGameState('flamengo');
  const ext = getExternalTarget(state, true);
  const s = structuredClone(state);
  delete s.players[ext.id].behavior;
  s.players[ext.id].isTransferListed = true;

  const mods = computePersonalLifeContractModifiers(s, s.players[ext.id]);
  assert.equal(mods.hasPersonalLifeData, false);
  assert.equal(mods.wageExpectationMultiplier, 1.0);

  const defaultOffer = getDefaultPersonalOffer(s, s.players[ext.id]);
  assert.ok(defaultOffer.weeklyWage > 0 && defaultOffer.contractYears >= 1);

  const opened = openOrResumeNegotiation(s, ext.id);
  assert.ok(opened.session, 'Negotiation should open normally without behavior data');
  assert.ok(opened.session.hiddenLimits.playerMinWage > 0);
});

test('10. Legacy saves without new personalLife fields migrate and operate cleanly', () => {
  const state = createNewGameState('flamengo');
  const p = getUserSenior(state);
  const legacy = structuredClone(state);

  // Strip optional modern fields to simulate an older save snapshot
  delete legacy.players[p.id].behavior!.personalLife.ownsProperty;
  delete legacy.players[p.id].behavior!.personalLife.propertyCount;
  delete legacy.players[p.id].behavior!.personalLife.marriageCount;
  delete legacy.players[p.id].behavior!.personalLife.eventHistory;
  delete legacy.players[p.id].behavior!.personalLife.publicImage;
  delete legacy.players[p.id].behavior!.personalLife.activeLegalStatus;
  delete legacy.players[p.id].behavior!.personalLife.activeLeave;

  const migrated = migrateBehavioralSystemState(legacy);
  const migratedLife = migrated.players[p.id].behavior!.personalLife;
  assert.equal(Array.isArray(migratedLife.eventHistory), true);

  const mods = computePersonalLifeContractModifiers(migrated, migrated.players[p.id]);
  assert.ok(Number.isFinite(mods.wageExpectationMultiplier));
  const renewal = getBehavioralRenewalModifiers(migrated, p.id);
  assert.ok(Number.isFinite(renewal.wageToleranceMultiplier));
});
