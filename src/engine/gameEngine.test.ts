import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceRoundAndSimulateOthers,
  computeSeasonAwards,
  createNewGameState,
  evaluateTransferOffer,
  executeTransfer,
  sellUserPlayer,
  simulateMatchInstant,
  sortLeagueStandings,
  startNextSeason,
  TOTAL_SEASON_ROUNDS,
} from './seasonEngine';
import {
  AVAILABLE_COACHES,
  buyOwnerAsset,
  hireClubCoach,
  injectOwnerCapital,
  passTorchToHeir,
  promoteHeirToSquad,
  resolveExecutiveProposal,
  upgradeTownProject,
} from './hometownEngine';
import { computeTacticalMetrics } from './tacticsEngine';
import {
  COACH_CONTACT_ID,
  executePresidentConversation,
  hasTalkedThisRound,
} from './presidentConversationEngine';
import {
  hasPublishedStatementThisRound,
  publishBoardStatement,
} from './newsEngine';

test('world database initializes 9 leagues (including Brasil Série A-D), 92 clubs, realistic BR stars, and 9 cups', () => {
  const state = createNewGameState('flamengo');
  assert.equal(state.leagues.length, 9);
  assert.equal(Object.keys(state.clubs).length, 92); // 48 BR + 4 Conmebol + 40 EU
  assert.ok(Object.keys(state.players).length > 1500);
  assert.equal(state.cups.length, 9); // 6 Estaduais + Copa do Brasil + Libertadores + Sul-Americana

  for (const div of ['br_a', 'br_b', 'br_c', 'br_d']) {
    const count = Object.values(state.clubs).filter((c) => c.leagueId === div).length;
    assert.equal(count, 12, `Expected 12 clubs in ${div}`);
  }

  // Verify realistic Brazilian players exist
  const allNames = new Set(Object.values(state.players).map((p) => p.name));
  assert.ok(allNames.has('Giorgian de Arrascaeta'));
  assert.ok(allNames.has('Vitor Roque'));
  assert.ok(allNames.has('Pedro Guilherme'));
  assert.ok(allNames.has('Memphis Depay'));

  const flamengo = state.clubs['flamengo'];
  assert.equal(flamengo.tactics.starterIds.length, 11);
});

test('custom Hometown FC founding places club in Série D with town, owner, and proposals', () => {
  const state = createNewGameState('hometown_fc', {
    clubName: 'São José Atlético',
    shortName: 'SJA',
    cityName: 'São José dos Campos',
    stateCode: 'SP',
    stateCupId: 'est_sp',
    stadiumName: 'Estádio Martins Pereira',
    primaryColor: '#10B981',
    secondaryColor: '#F8FAFC',
    ownerName: 'Eduardo Ferreira',
  });

  assert.equal(state.userClubId, 'hometown_fc');
  const club = state.clubs['hometown_fc'];
  assert.equal(club.leagueId, 'br_d');
  assert.equal(club.name, 'São José Atlético');
  assert.equal(club.isCustomHometown, true);
  assert.equal(state.town.cityName, 'São José dos Campos');
  assert.equal(state.owner.name, 'Eduardo Ferreira');
  assert.ok(state.proposals.length >= 1);

  // Upgrade stadium project
  const prevCap = club.stadiumCapacity;
  const afterTown = upgradeTownProject(state, 'stadium');
  assert.ok(afterTown.clubs['hometown_fc'].stadiumCapacity > prevCap);
  assert.equal(afterTown.town.projects.stadium, 2);

  // Approve an affordable executive proposal
  const affordableProposal =
    afterTown.proposals.find(
      (p) =>
        p.cost <= afterTown.clubs['hometown_fc'].balance &&
        p.cost <= afterTown.clubs['hometown_fc'].transferBudget,
    ) ?? afterTown.proposals[0];
  const propId = affordableProposal.id;
  const afterProp = resolveExecutiveProposal(afterTown, propId, true);
  assert.ok(!afterProp.proposals.some((p) => p.id === propId));

  // Buy personal asset & inject personal capital
  const affordableAsset = afterProp.owner.assets.find((a) => !a.owned && a.cost <= afterProp.owner.personalWealth)!;
  const afterAsset = buyOwnerAsset(afterProp, affordableAsset.id);
  assert.ok(afterAsset.owner.assets.find((a) => a.id === affordableAsset.id)?.owned);

  const prevClubBal = afterAsset.clubs['hometown_fc'].balance;
  const afterInject = injectOwnerCapital(afterAsset, 500_000);
  assert.equal(afterInject.clubs['hometown_fc'].balance, prevClubBal + 500_000);

  // Hire coach & test heir promotion + succession
  const afterCoach = hireClubCoach(afterInject, AVAILABLE_COACHES[0]);
  assert.equal(afterCoach.owner.coach.name, AVAILABLE_COACHES[0].name);

  // Force heir age to 18 and ambition to Promessa da Base, then test promotion + succession
  const agedState = {
    ...afterCoach,
    owner: {
      ...afterCoach.owner,
      heirs: afterCoach.owner.heirs.map((h) => ({ ...h, age: 18, ambition: 'Promessa da Base' as const })),
    },
  };
  const heirId = agedState.owner.heirs[0].id;
  const afterPromote = promoteHeirToSquad(agedState, heirId);
  assert.ok(afterPromote.owner.heirs[0].promotedToSquad);
  assert.ok(Object.values(afterPromote.players).some((p) => p.name.startsWith(agedState.owner.heirs[0].name)));

  const afterTorch = passTorchToHeir(afterPromote, heirId);
  assert.equal(afterTorch.owner.generation, 2);
  assert.equal(afterTorch.owner.name, agedState.owner.heirs[0].name);
});

test('tactical engine updates metrics when mentality and defensive line change', () => {
  const state = createNewGameState('arsenal');
  const club = state.clubs['arsenal'];

  const defMetrics = computeTacticalMetrics(
    { ...club.tactics, mentality: 'defensiva', defensiveLine: 'baixa' },
    state.players,
  );
  const atkMetrics = computeTacticalMetrics(
    { ...club.tactics, mentality: 'pressao_total', defensiveLine: 'alta' },
    state.players,
  );

  assert.ok(atkMetrics.attackPower > defMetrics.attackPower);
  assert.ok(atkMetrics.pressingIntensity > defMetrics.pressingIntensity);
  assert.ok(atkMetrics.zoneControl.attackingThird > defMetrics.zoneControl.attackingThird);
  assert.equal(
    atkMetrics.zoneControl.defensiveThird +
      atkMetrics.zoneControl.middleThird +
      atkMetrics.zoneControl.attackingThird,
    100,
  );
});

test('round simulation handles knockout Estadual in Round 1 and Brasileirão in Round 4', () => {
  let state = createNewGameState('flamengo');
  const round1Fixture = state.fixtures.find(
    (f) => f.round === 1 && (f.homeClubId === 'flamengo' || f.awayClubId === 'flamengo'),
  )!;
  assert.equal(round1Fixture.isKnockout, true);
  const result = simulateMatchInstant(round1Fixture, state.clubs, state.players);
  assert.ok(result.winnerClubId);
  state = advanceRoundAndSimulateOthers(state, round1Fixture.id, result);
  assert.equal(state.currentRound, 2);

  // Advance to Round 4 (first Brasileirão round)
  state = advanceRoundAndSimulateOthers(state); // R2
  state = advanceRoundAndSimulateOthers(state); // R3 (Estadual Finals)
  const carioca = state.cups.find((c) => c.id === 'est_rj')!;
  assert.ok(carioca.championClubId, 'Campeonato Carioca should have a champion after Round 3');

  state = advanceRoundAndSimulateOthers(state); // R4 (Brasileirão Round 1)
  const brStandings = sortLeagueStandings(state.standings['br_a']);
  assert.equal(brStandings[0].played, 1);
  assert.ok(state.finances.length > 4);
});

test('transfer negotiation and execution move player and deduct budget', () => {
  let state = createNewGameState('real_madrid');
  const target = Object.values(state.players).find((p) => p.clubId === null)!;
  const buyingClub = state.clubs['real_madrid'];

  const badOffer = evaluateTransferOffer(
    target,
    null,
    buyingClub,
    Math.round(target.marketValue * 0.2),
    target.wage,
  );
  assert.equal(badOffer.accepted, false);

  const goodFee = Math.round(target.marketValue * 1.15);
  const goodOffer = evaluateTransferOffer(
    target,
    null,
    buyingClub,
    goodFee,
    Math.round(target.wage * 1.1),
  );
  assert.equal(goodOffer.accepted, true);

  const prevBudget = buyingClub.transferBudget;
  state = executeTransfer(state, target.id, goodFee, Math.round(target.wage * 1.1), 4);
  assert.equal(state.players[target.id].clubId, 'real_madrid');
  assert.equal(state.clubs['real_madrid'].transferBudget, prevBudget - goodFee);
});

test('full 32-round season simulation crowns all cups and applies Série A-D promotion & relegation', () => {
  let state = createNewGameState('palmeiras');
  for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
    state = advanceRoundAndSimulateOthers(state);
  }
  assert.equal(state.currentRound, TOTAL_SEASON_ROUNDS + 1);

  // Every cup must have a champion
  for (const cup of state.cups) {
    assert.ok(cup.championClubId, `Cup ${cup.name} must have a champion at end of season`);
  }

  // Every Série A club must have played 22 league matches
  const brAStandings = sortLeagueStandings(state.standings['br_a']);
  assert.equal(brAStandings.length, 12);
  assert.equal(brAStandings[0].played, 22);

  const brDBefore = sortLeagueStandings(state.standings['br_d']);
  const promotedFromD = brDBefore.slice(0, 3).map((s) => s.clubId);
  const relegatedFromA = brAStandings.slice(-3).map((s) => s.clubId);

  const award = computeSeasonAwards(state, 'br_a');
  assert.equal(award.season, 1);
  assert.ok(award.cupChampions && award.cupChampions.length === 9);
  assert.ok(award.promotions && award.promotions.length === 9);

  const next = startNextSeason(state);
  assert.equal(next.season, 2);
  assert.equal(next.currentRound, 1);
  assert.equal(next.awardsHistory.length, 1);
  assert.equal(next.owner.age, state.owner.age + 1);

  // Verify Promotion & Relegation moved the exact clubs and preserved 12 clubs per division
  for (const id of promotedFromD) {
    assert.equal(next.clubs[id].leagueId, 'br_c', `Club ${id} should be promoted from Série D to Série C`);
  }
  for (const id of relegatedFromA) {
    assert.equal(next.clubs[id].leagueId, 'br_b', `Club ${id} should be relegated from Série A to Série B`);
  }
  for (const div of ['br_a', 'br_b', 'br_c', 'br_d']) {
    const count = Object.values(next.clubs).filter((c) => c.leagueId === div).length;
    assert.equal(count, 12, `Expected 12 clubs in ${div} after promotion/relegation`);
  }
});

test('President mode initializes coach autonomy, 8 staff roles (including CFO, Médico and Fisioterapeuta), and conversations with coach, players, and staff', () => {
  let state = createNewGameState('flamengo');
  assert.equal(state.owner.delegateLineupToCoach, true);
  assert.equal(state.owner.staff.length, 8);
  assert.ok(state.conversations[COACH_CONTACT_ID].messages.length >= 1);

  // 1. Talk to Head Coach: request attacking football
  const coachRes = executePresidentConversation(
    state,
    'coach',
    COACH_CONTACT_ID,
    'coach_request_attacking',
  );
  assert.equal(coachRes.error, undefined);
  state = coachRes.state;
  assert.equal(state.clubs['flamengo'].tactics.mentality, 'ofensiva');
  assert.equal(hasTalkedThisRound(state, COACH_CONTACT_ID), true);

  // Cooldown prevents repeating meeting in the same round
  const repeatCoach = executePresidentConversation(
    state,
    'coach',
    COACH_CONTACT_ID,
    'coach_back_publicly',
  );
  assert.ok(repeatCoach.error);

  // 2. Talk to Squad Player: renew contract (+2 years, +10% wage)
  const squadPlayer = Object.values(state.players).find((p) => p.clubId === 'flamengo')!;
  const prevYears = squadPlayer.contractYears;
  const prevWage = squadPlayer.wage;
  const playerRes = executePresidentConversation(
    state,
    'players',
    squadPlayer.id,
    'player_renew',
  );
  assert.equal(playerRes.error, undefined);
  state = playerRes.state;
  assert.equal(state.players[squadPlayer.id].contractYears, Math.min(5, prevYears + 2));
  assert.ok(state.players[squadPlayer.id].wage >= prevWage);
  assert.equal(state.conversations[squadPlayer.id].messages.length, 2);

  // 3. Talk to Staff: CFO Sócio-Torcedor campaign + Chief Scout local tryout
  const prevSponsor = state.clubs['flamengo'].sponsorWeekly;
  const cfoRes = executePresidentConversation(state, 'staff', 'staff_cfo', 'staff_cfo_members');
  assert.equal(cfoRes.error, undefined);
  state = cfoRes.state;
  assert.ok(state.clubs['flamengo'].sponsorWeekly > prevSponsor);

  const prevSquadCount = Object.values(state.players).filter((p) => p.clubId === 'flamengo').length;
  const scoutRes = executePresidentConversation(state, 'staff', 'staff_scout', 'staff_scout_tryout');
  assert.equal(scoutRes.error, undefined);
  state = scoutRes.state;
  const nextSquadCount = Object.values(state.players).filter((p) => p.clubId === 'flamengo').length;
  assert.equal(nextSquadCount, prevSquadCount + 1);

  // Advancing to Round 2 resets meeting cooldown with Coach
  state = advanceRoundAndSimulateOthers(state);
  assert.equal(hasTalkedThisRound(state, COACH_CONTACT_ID), false);
});

test('Daily sports news engine generates initial headlines, match reports, transfer news, and board statements with cooldown', () => {
  let state = createNewGameState('flamengo');
  assert.ok(state.newsFeed.length >= 4);
  const categories = new Set(state.newsFeed.map((n) => n.category));
  assert.ok(categories.has('desempenho'));
  assert.ok(categories.has('mercado'));
  assert.ok(categories.has('diretoria'));

  // 1. Official Board Statement
  const prevTrust = state.owner.coach.trust ?? 76;
  const stmtRes = publishBoardStatement(state, 'back_squad');
  assert.equal(stmtRes.error, undefined);
  state = stmtRes.state;
  assert.equal(hasPublishedStatementThisRound(state), true);
  assert.ok((state.owner.coach.trust ?? 0) > prevTrust);
  assert.equal(state.newsFeed[0].category, 'diretoria');
  assert.equal(state.newsFeed[0].isBreaking, true);

  // Cooldown blocks second statement in the same round
  const repeatStmt = publishBoardStatement(state, 'rally_fans');
  assert.ok(repeatStmt.error);

  // 2. Transfer buy & sell generate breaking market news
  const target = Object.values(state.players).find((p) => p.clubId === null)!;
  state = executeTransfer(state, target.id, target.marketValue, target.wage, 3);
  assert.equal(state.newsFeed[0].category, 'mercado');
  assert.ok(state.newsFeed[0].headline.includes(target.name));

  const squadPlayer = Object.values(state.players).find(
    (p) => p.clubId === 'flamengo' && p.id !== target.id,
  )!;
  state = sellUserPlayer(state, squadPlayer.id);
  assert.equal(state.newsFeed[0].category, 'mercado');
  assert.ok(state.newsFeed[0].headline.includes(squadPlayer.name));

  // 3. Round simulation generates fresh performance headline and resets statement cooldown
  const countBeforeRound = state.newsFeed.length;
  state = advanceRoundAndSimulateOthers(state);
  assert.ok(state.newsFeed.length > countBeforeRound);
  assert.equal(hasPublishedStatementThisRound(state), false);
  assert.ok(state.newsFeed.some((n) => n.category === 'desempenho' && n.round === 1 && n.id.startsWith('news_match_')));
});


