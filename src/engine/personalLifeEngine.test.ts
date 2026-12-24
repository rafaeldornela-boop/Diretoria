import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
} from './seasonEngine';
import {
  advanceBehavioralRound,
  applyPersonalLifeEvent,
  evaluatePersonalDisclosureReadiness,
  getPlayerBehavioralOverview,
  isPlayerUnavailableBehaviorally,
  migrateBehavioralSystemState,
  startChainedDialogue,
  advanceChainedDialogueTurn,
} from './playerBehaviorEngine';
import { isPlayerUnavailableDueToInjury } from './injuryEngine';
import { autoPickBestLineup } from './tacticsEngine';
import { selectDelegatedCoachLineup } from './coachLineupEngine';
import { simulateMatch } from './matchSimulationEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';

function getFirstSenior(state: ReturnType<typeof createNewGameState>) {
  const player = Object.values(state.players).find(
    (p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p),
  );
  assert.ok(player, 'Expected at least one senior player');
  return player;
}

test('1 & 2. Marital transitions differentiate separacao from divorcio and block contradictions', () => {
  const base = createNewGameState('flamengo');
  const p = getFirstSenior(base);

  // Force solteiro -> casamento
  const s0 = structuredClone(base);
  s0.players[p.id].behavior!.personalLife.maritalStatus = 'solteiro';
  s0.players[p.id].behavior!.personalLife.marriageCount = 0;

  // Solteiro cannot divorce or separate
  const invalidDiv = applyPersonalLifeEvent(s0, p.id, 'divorcio');
  assert.equal(invalidDiv.applied, false, 'Solteiro must not be able to divorce');
  const invalidSep = applyPersonalLifeEvent(s0, p.id, 'separacao');
  assert.equal(invalidSep.applied, false, 'Solteiro must not be able to separate');

  // Solteiro -> casado
  const married = applyPersonalLifeEvent(s0, p.id, 'casamento');
  assert.equal(married.applied, true);
  assert.equal(married.state.players[p.id].behavior!.personalLife.maritalStatus, 'casado');
  assert.equal(married.state.players[p.id].behavior!.personalLife.marriageCount, 1);

  // Cannot marry again while already casado
  const repeatMarriage = applyPersonalLifeEvent(married.state, p.id, 'casamento');
  assert.equal(repeatMarriage.applied, false, 'Already-married player must not marry again');

  // casado -> separado (distinct from divorcio)
  const separated = applyPersonalLifeEvent(married.state, p.id, 'separacao');
  assert.equal(separated.applied, true);
  assert.equal(separated.state.players[p.id].behavior!.personalLife.maritalStatus, 'separado');

  // separado -> divorciado
  const divorced = applyPersonalLifeEvent(separated.state, p.id, 'divorcio');
  assert.equal(divorced.applied, true);
  assert.equal(divorced.state.players[p.id].behavior!.personalLife.maritalStatus, 'divorciado');

  // Overview shows Divorciado
  const overview = getPlayerBehavioralOverview(divorced.state, divorced.state.players[p.id]);
  assert.ok(overview.personalLifeSummary.includes('Divorciado'));

  // divorciado cannot separate again
  const sepAfterDiv = applyPersonalLifeEvent(divorced.state, p.id, 'separacao');
  assert.equal(sepAfterDiv.applied, false);
});

test('3. Birth event evolves hasChildren and childrenCount properly', () => {
  const base = createNewGameState('palmeiras');
  const p = getFirstSenior(base);
  const s = structuredClone(base);
  s.players[p.id].behavior!.personalLife.hasChildren = false;
  s.players[p.id].behavior!.personalLife.childrenCount = 0;

  const first = applyPersonalLifeEvent(s, p.id, 'nascimento_filho', { round: 2 });
  assert.equal(first.applied, true);
  assert.equal(first.state.players[p.id].behavior!.personalLife.hasChildren, true);
  assert.equal(first.state.players[p.id].behavior!.personalLife.childrenCount, 1);

  const second = applyPersonalLifeEvent(first.state, p.id, 'nascimento_filho', { round: 20 });
  assert.equal(second.applied, true);
  assert.equal(second.state.players[p.id].behavior!.personalLife.childrenCount, 2);
});

test('4. Property purchase persists ownership and prevents repeating first home purchase', () => {
  const base = createNewGameState('corinthians');
  const p = getFirstSenior(base);
  const s = structuredClone(base);
  s.players[p.id].behavior!.personalLife.ownsProperty = false;
  s.players[p.id].behavior!.personalLife.propertyCount = 0;
  const prevAdapt = s.players[p.id].behavior!.personalLife.cityAdaptation;

  const bought = applyPersonalLifeEvent(s, p.id, 'compra_imovel', { round: 4 });
  assert.equal(bought.applied, true);
  const life = bought.state.players[p.id].behavior!.personalLife;
  assert.equal(life.ownsProperty, true);
  assert.equal(life.propertyCount, 1);
  assert.ok(life.cityAdaptation >= prevAdapt, 'Buying property should improve or maintain city adaptation');
  assert.equal(bought.newsArticle, undefined, 'First home purchase is private by default');

  const overview = getPlayerBehavioralOverview(bought.state, bought.state.players[p.id]);
  assert.ok(overview.personalLifeSummary.includes('Imóvel próprio'));

  // Repeat purchase blocked
  const repeat = applyPersonalLifeEvent(bought.state, p.id, 'compra_imovel', { round: 10 });
  assert.equal(repeat.applied, false, 'Must not repeat first property purchase');
});

test('5. Individual effects vary on morale, focus, familyStability, and behavior', () => {
  const base = createNewGameState('flamengo');
  const p = getFirstSenior(base);
  const s = structuredClone(base);
  s.players[p.id].morale = 70;
  s.players[p.id].behavior!.personalLife.familyStability = 70;

  const conquista = applyPersonalLifeEvent(s, p.id, 'conquista_pessoal');
  const cLife = conquista.state.players[p.id].behavior!.personalLife;
  assert.ok(cLife.familyStability > 70);
  assert.ok(conquista.state.players[p.id].morale > 70);
  assert.ok((cLife.activeEffect?.focusModifier ?? 0) > 0);

  const luto = applyPersonalLifeEvent(s, p.id, 'falecimento_familiar');
  const lLife = luto.state.players[p.id].behavior!.personalLife;
  assert.ok(lLife.familyStability < 70);
  assert.ok(luto.state.players[p.id].morale < 70);
  assert.ok((lLife.activeEffect?.focusModifier ?? 0) < 0);
});

test('6. Multi-season frequency stays natural, sparse, and avoids concentrating events', () => {
  let state = createNewGameState('sao-paulo');
  const eventsPerPlayer = new Map<string, number>();
  let totalEvents = 0;

  for (let seasonIdx = 0; seasonIdx < 2; seasonIdx++) {
    for (let r = 0; r < 14; r++) {
      state = advanceRoundAndSimulateOthers(state);
    }
    if (seasonIdx === 0) {
      state = startNextSeason(state);
    }
  }

  for (const p of Object.values(state.players)) {
    if (p.clubId !== state.userClubId) continue;
    const count = p.behavior?.personalLife.eventHistory?.length ?? 0;
    if (count > 0) {
      eventsPerPlayer.set(p.id, count);
      totalEvents += count;
    }
  }

  const maxPerPlayer = Math.max(0, ...eventsPerPlayer.values());
  assert.ok(totalEvents <= 16, `Expected natural sparse frequency over 28 rounds, got ${totalEvents}`);
  assert.ok(maxPerPlayer <= 3, `Expected no excessive concentration on one player, max=${maxPerPlayer}`);
});

test('7 & 8. Distinct personalities react differently and reserved/distrustful player can refuse talk', () => {
  const base = createNewGameState('flamengo');
  const seniors = Object.values(base.players).filter(
    (p) => p.clubId === base.userClubId && isSeniorSquadPlayer(p),
  );
  const openP = seniors[0];
  const reservedP = seniors[1];

  let s = structuredClone(base);
  s.players[openP.id].personality = {
    ...s.players[openP.id].personality,
    sociability: 86,
    loyalty: 82,
    composure: 76,
    vanity: 28,
    temperament: 78,
    professionalism: 80,
  };
  s.players[openP.id].behavior!.coachRelation.trust = 80;

  s.players[reservedP.id].personality = {
    ...s.players[reservedP.id].personality,
    sociability: 24,
    loyalty: 36,
    composure: 45,
    vanity: 72,
    temperament: 38,
    professionalism: 55,
  };
  s.players[reservedP.id].behavior!.coachRelation.trust = 34;

  // Apply private financial difficulty to both
  s = applyPersonalLifeEvent(s, openP.id, 'dificuldade_financeira').state;
  s = applyPersonalLifeEvent(s, reservedP.id, 'dificuldade_financeira').state;

  const readyOpen = evaluatePersonalDisclosureReadiness(s.players[openP.id], 'dificuldade_financeira');
  const readyReserved = evaluatePersonalDisclosureReadiness(s.players[reservedP.id], 'dificuldade_financeira');

  assert.equal(readyOpen.acceptsConversation, true);
  assert.equal(readyOpen.opennessLevel, 'aberto');
  assert.equal(readyReserved.acceptsConversation, false);
  assert.equal(readyReserved.opennessLevel, 'recusa');

  // Manager initiates dialogue: open accepts, reserved refuses
  const dlgOpen = startChainedDialogue(s, {
    targetType: 'player',
    entityId: openP.id,
    situationKind: 'vida_pessoal',
  });
  assert.ok(dlgOpen.session, 'Open high-trust player should accept conversation');

  // Remove any pending situation on reserved player so it represents manager-initiated approach
  const sNoPending = {
    ...s,
    behaviorSystem: {
      ...s.behaviorSystem!,
      pendingSituations: s.behaviorSystem!.pendingSituations.filter(
        (sit) => sit.entityId !== reservedP.id,
      ),
    },
  };
  const dlgReserved = startChainedDialogue(sNoPending, {
    targetType: 'player',
    entityId: reservedP.id,
    situationKind: 'vida_pessoal',
  });
  assert.equal(dlgReserved.session, null, 'Reserved low-trust player should refuse private conversation');
  assert.ok(dlgReserved.error && dlgReserved.error.length > 10);

  // Verify dialogue turn reaction differs by professionalism/temperament
  const turnOpen = advanceChainedDialogueTurn(dlgOpen.state, openP.id, 'c_compreensao');
  assert.ok(turnOpen.session?.messages.some((m) => m.sender === 'character' && m.toneTag === 'Acolhedor'));
});

test('9. Privacy rules prevent private/club events from leaking automatically into news', () => {
  const base = createNewGameState('palmeiras');
  const p = getFirstSenior(base);

  const finRes = applyPersonalLifeEvent(base, p.id, 'dificuldade_financeira', { round: 3 });
  assert.equal(finRes.applied, true);
  assert.equal(finRes.newsArticle, undefined, 'Financial difficulty must NOT become news automatically');

  const famRes = applyPersonalLifeEvent(base, p.id, 'problema_familiar', { round: 3 });
  assert.equal(famRes.applied, true);
  assert.equal(famRes.newsArticle, undefined, 'Family problem must NOT become news automatically');

  const deathClub = applyPersonalLifeEvent(base, p.id, 'falecimento_familiar', { round: 3 });
  assert.equal(deathClub.applied, true);
  assert.equal(deathClub.newsArticle, undefined, 'Club-only privacy must NOT generate public news');

  const birthPublic = applyPersonalLifeEvent(base, p.id, 'nascimento_filho', { round: 3 });
  assert.equal(birthPublic.applied, true);
  assert.ok(birthPublic.newsArticle, 'Public birth event can generate news');
  assert.equal(birthPublic.newsArticle!.relatedPlayerId, p.id);
  assert.equal(birthPublic.newsArticle!.privacy, 'publico');
});

test('10. Rare disciplinary/legal events differentiate legal status and never treat accusation as guilt', () => {
  const base = createNewGameState('corinthians');
  const p = getFirstSenior(base);

  const baseTrust = base.players[p.id].behavior!.coachRelation.trust;
  const baseImg = base.players[p.id].behavior!.personalLife.publicImage ?? 75;
  const baseDiscCount = base.players[p.id].behavior!.personalLife.disciplinaryIncidentsCount ?? 0;

  // Suspeita: NO premature sporting ban, reputational loss, trust loss, or disciplinary record increment
  const underSuspicion = applyPersonalLifeEvent(base, p.id, 'ocorrencia_criminal', {
    round: 6,
    legalStatus: 'suspeita',
    privacy: 'imprensa',
  });
  assert.equal(underSuspicion.applied, true);
  const susLife = underSuspicion.state.players[p.id].behavior!.personalLife;
  assert.equal(susLife.activeLegalStatus, 'suspeita');
  assert.equal(susLife.activeEffect?.unavailableRoundsRemaining, undefined);
  assert.equal(susLife.publicImage ?? 75, baseImg);
  assert.equal(underSuspicion.state.players[p.id].behavior!.coachRelation.trust, baseTrust);
  assert.equal(susLife.disciplinaryIncidentsCount ?? 0, baseDiscCount);
  assert.equal(underSuspicion.newsArticle?.verificationStatus, 'especulacao');

  // Investigacao: still NO automatic sporting ban before formal accusation/conviction
  const underInvestigation = applyPersonalLifeEvent(base, p.id, 'ocorrencia_criminal', {
    round: 6,
    legalStatus: 'investigacao',
    privacy: 'publico',
  });
  assert.equal(underInvestigation.applied, true);
  const invLife = underInvestigation.state.players[p.id].behavior!.personalLife;
  assert.equal(invLife.activeLegalStatus, 'investigacao');
  assert.equal(invLife.activeEffect?.unavailableRoundsRemaining, undefined);
  assert.equal(invLife.disciplinaryIncidentsCount ?? 0, baseDiscCount);
  assert.equal(underInvestigation.newsArticle?.verificationStatus, 'especulacao');
  assert.ok(
    underInvestigation.newsArticle?.summary.toLowerCase().includes('investigação'),
    'News must state investigation status carefully',
  );
  assert.ok(
    !underInvestigation.newsArticle?.summary.toLowerCase().includes('culpado'),
    'News must never presume guilt',
  );

  // Acusacao: brief provisional precautionary leave (1 round), partial provisional impact, still not guilt
  const accused = applyPersonalLifeEvent(base, p.id, 'ocorrencia_criminal', {
    round: 6,
    legalStatus: 'acusacao',
    privacy: 'publico',
  });
  assert.equal(accused.state.players[p.id].behavior!.personalLife.activeEffect?.unavailableRoundsRemaining, 1);
  assert.equal(accused.state.players[p.id].behavior!.personalLife.disciplinaryIncidentsCount ?? 0, baseDiscCount);
  assert.equal(accused.newsArticle?.verificationStatus, 'especulacao');

  // Condenacao: full sporting, reputational, and disciplinary consequences
  const convicted = applyPersonalLifeEvent(base, p.id, 'ocorrencia_criminal', {
    round: 6,
    legalStatus: 'condenacao',
    privacy: 'publico',
  });
  assert.equal(convicted.state.players[p.id].behavior!.personalLife.activeEffect?.unavailableRoundsRemaining, 8);
  assert.equal(convicted.state.players[p.id].behavior!.personalLife.disciplinaryIncidentsCount ?? 0, baseDiscCount + 1);
  assert.equal(convicted.newsArticle?.verificationStatus, 'fato_confirmado');
});

test('11. News deduplication, determinism, and legacy save migration safety', () => {
  const base = createNewGameState('flamengo');
  const p = getFirstSenior(base);

  // Deduplication when same event is applied twice on the same round
  const once = applyPersonalLifeEvent(base, p.id, 'conquista_pessoal', { round: 5 });
  const twice = applyPersonalLifeEvent(once.state, p.id, 'conquista_pessoal', { round: 5 });
  const ids = twice.state.newsFeed.map((n) => n.id);
  assert.equal(new Set(ids).size, ids.length, 'News feed must contain no duplicate IDs');

  // Legacy save missing all new optional personalLife fields
  const legacy = structuredClone(base);
  for (const pl of Object.values(legacy.players)) {
    if (pl.behavior?.personalLife) {
      delete pl.behavior.personalLife.ownsProperty;
      delete pl.behavior.personalLife.propertyCount;
      delete pl.behavior.personalLife.marriageCount;
      delete pl.behavior.personalLife.publicImage;
      delete pl.behavior.personalLife.eventHistory;
      delete pl.behavior.personalLife.disciplinaryIncidentsCount;
      delete pl.behavior.personalLife.activeLegalStatus;
    }
  }
  const migrated = migrateBehavioralSystemState(legacy);
  const migratedLife = migrated.players[p.id].behavior!.personalLife;
  assert.equal(typeof migratedLife.ownsProperty, 'boolean');
  assert.equal(typeof migratedLife.propertyCount, 'number');
  assert.equal(typeof migratedLife.publicImage, 'number');
  assert.ok(Array.isArray(migratedLife.eventHistory));
  assert.equal(migratedLife.activeLegalStatus, 'nenhum');
});

test('12. Behaviorally unavailable player is excluded from lineup, bench, and match simulation without being marked injured', () => {
  const base = createNewGameState('flamengo');
  const club = base.clubs[base.userClubId];
  const starterId = club.tactics.starterIds[0];
  assert.ok(starterId, 'Expected a starter ID');

  // Apply 2-round behavioral unavailability
  const withEvent = applyPersonalLifeEvent(base, starterId, 'problema_alcool_indisciplina', {
    round: base.currentRound,
  });
  assert.equal(withEvent.applied, true);
  const s = withEvent.state;
  const affected = s.players[starterId];

  // Adjust to 2 rounds explicitly to test multi-round countdown
  affected.behavior!.personalLife.activeEffect!.unavailableRoundsRemaining = 2;
  assert.equal(isPlayerUnavailableBehaviorally(affected), true);
  assert.equal(isPlayerUnavailableDueToInjury(affected), false, 'Behavioral unavailability must NOT be treated as medical injury');

  const squadPlayers = Object.values(s.players).filter((p) => p.clubId === club.id);

  // autoPickBestLineup excludes player from starters and bench
  const auto = autoPickBestLineup(squadPlayers, club.tactics.formation);
  assert.ok(!auto.starterIds.includes(starterId), 'Unavailable player must not be auto-picked as starter');
  assert.ok(!auto.benchIds.includes(starterId), 'Unavailable player must not be auto-picked for bench');

  // selectDelegatedCoachLineup excludes player from starters and bench
  const delegated = selectDelegatedCoachLineup({
    clubId: club.id,
    squadPlayers,
    formation: club.tactics.formation,
    coach: s.owner.coach,
    season: s.season,
    round: s.currentRound,
    worldSeed: s.worldSeed,
  });
  assert.ok(!delegated.starterIds.includes(starterId), 'Unavailable player must not be picked by coach');
  assert.ok(!delegated.benchIds.includes(starterId), 'Unavailable player must not be on coach bench');

  // simulateMatch excludes player even if tactics still contain starterId
  const fx = s.fixtures.find(
    (f) => f.round === s.currentRound && (f.homeClubId === club.id || f.awayClubId === club.id),
  );
  if (fx) {
    const sim = simulateMatch(fx, s.clubs, s.players, {
      season: s.season,
      worldSeed: s.worldSeed,
      includeFullReport: true,
    });
    const simPlayer = sim.report?.players[starterId];
    assert.ok(!simPlayer || simPlayer.minutes === 0, 'Unavailable player must not play minutes in simulateMatch');
  }
});

test('13. unavailableRoundsRemaining decrements strictly after played match rounds and restores eligibility at 0', () => {
  const base = createNewGameState('palmeiras');
  const club = base.clubs[base.userClubId];
  const starterId = club.tactics.starterIds[0];

  const withEvent = applyPersonalLifeEvent(base, starterId, 'problema_alcool_indisciplina', {
    round: base.currentRound,
  });
  let state = withEvent.state;
  state.players[starterId].behavior!.personalLife.activeEffect!.unavailableRoundsRemaining = 2;

  // Round 1: player misses match, counter decrements from 2 -> 1
  state = advanceRoundAndSimulateOthers(state);
  assert.equal(
    state.players[starterId].behavior?.personalLife.activeEffect?.unavailableRoundsRemaining,
    1,
    'After 1st missed match round, counter must decrement from 2 to 1',
  );
  assert.equal(isPlayerUnavailableBehaviorally(state.players[starterId]), true);

  // Advance until the club actually plays its 2nd match (skipping idle/bye rounds after knockout elimination)
  let safety = 0;
  while (safety < 6 && isPlayerUnavailableBehaviorally(state.players[starterId])) {
    const prevRound = state.currentRound;
    const hadMatch = state.fixtures.some(
      (f) => f.round === prevRound && (f.homeClubId === club.id || f.awayClubId === club.id),
    );
    state = advanceRoundAndSimulateOthers(state);
    if (!hadMatch) {
      assert.equal(
        state.players[starterId].behavior?.personalLife.activeEffect?.unavailableRoundsRemaining,
        1,
        `Idle round ${prevRound} without a fixture must NOT decrement unavailableRoundsRemaining`,
      );
    }
    safety++;
  }
  assert.equal(isPlayerUnavailableBehaviorally(state.players[starterId]), false);
});

test('14. Short-handed squad (< 11 eligible) NEVER falls back to behaviorally unavailable players on pitch or bench', () => {
  const base = createNewGameState('flamengo');
  const club = base.clubs[base.userClubId];
  const seniors = Object.values(base.players).filter(
    (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
  );
  assert.ok(seniors.length > 10);

  // Leave only 9 eligible seniors by making the rest behaviorally unavailable
  let s = structuredClone(base);
  const eligibleIds = new Set(seniors.slice(0, 9).map((p) => p.id));
  const unavailableIds = new Set<string>();
  for (const p of seniors.slice(9)) {
    const res = applyPersonalLifeEvent(s, p.id, 'problema_alcool_indisciplina', { round: s.currentRound });
    s = res.state;
    s.players[p.id].behavior!.personalLife.activeEffect!.unavailableRoundsRemaining = 2;
    unavailableIds.add(p.id);
  }

  const clubSquad = Object.values(s.players).filter((p) => p.clubId === club.id);
  const auto = autoPickBestLineup(clubSquad, club.tactics.formation);
  assert.equal(auto.starterIds.length, 9, 'Must play short-handed with only 9 eligible players');
  assert.equal(auto.benchIds.length, 0, 'Bench must not include unavailable players');
  for (const id of [...auto.starterIds, ...auto.benchIds]) {
    assert.ok(!unavailableIds.has(id), `Unavailable player ${id} must never be selected in autoPickBestLineup`);
    assert.ok(eligibleIds.has(id));
  }

  const delegated = selectDelegatedCoachLineup({
    clubId: club.id,
    squadPlayers: clubSquad,
    formation: club.tactics.formation,
    coach: s.owner.coach,
    season: s.season,
    round: s.currentRound,
    worldSeed: s.worldSeed,
  });
  for (const id of [...delegated.starterIds, ...delegated.benchIds]) {
    assert.ok(!unavailableIds.has(id), `Unavailable player ${id} must never be selected in selectDelegatedCoachLineup`);
  }

  const fx = s.fixtures.find(
    (f) => f.round === s.currentRound && (f.homeClubId === club.id || f.awayClubId === club.id),
  );
  if (fx) {
    const sim = simulateMatch(fx, s.clubs, s.players, {
      season: s.season,
      worldSeed: s.worldSeed,
      includeFullReport: true,
    });
    for (const badId of unavailableIds) {
      const rp = sim.report?.players[badId];
      assert.ok(!rp || rp.minutes === 0, `Unavailable player ${badId} must not play in simulateMatch`);
    }
  }
});

test('15. Irregular calendar: 0 matches played does not decrement, 2 matches in same round decrements by 2', () => {
  const base = createNewGameState('corinthians');
  const club = base.clubs[base.userClubId];
  const starterId = club.tactics.starterIds[0];

  const withEvent = applyPersonalLifeEvent(base, starterId, 'problema_alcool_indisciplina', { round: 1 });
  let s = withEvent.state;
  s.players[starterId].behavior!.personalLife.activeEffect!.unavailableRoundsRemaining = 3;

  // Bye round (no played fixtures for user club on round 99) -> counter stays 3
  s = advanceBehavioralRound(s, 99);
  assert.equal(
    s.players[starterId].behavior!.personalLife.activeEffect!.unavailableRoundsRemaining,
    3,
    'Round with 0 matches played must not decrement unavailability',
  );

  // Doubleheader: 2 played fixtures for user club on round 1 -> decrements 3 -> 1
  const existingFx = s.fixtures.find(
    (f) => f.homeClubId === club.id || f.awayClubId === club.id,
  )!;
  const fx1 = { ...existingFx, id: 'fx_dh_1', round: 1, played: true, homeGoals: 1, awayGoals: 0 };
  const fx2 = { ...existingFx, id: 'fx_dh_2', round: 1, played: true, homeGoals: 2, awayGoals: 1 };
  s = { ...s, fixtures: [fx1, fx2] };
  s = advanceBehavioralRound(s, 1);
  assert.equal(
    s.players[starterId].behavior!.personalLife.activeEffect!.unavailableRoundsRemaining,
    1,
    'Round with 2 played matches must decrement unavailability by 2',
  );
});

test('16. Expired suspeita/investigacao archives cleanly without auto-escalating to condenacao', () => {
  const base = createNewGameState('sao-paulo');
  const p = getFirstSenior(base);

  const baseFamily = base.players[p.id].behavior!.personalLife.familyStability;
  const baseTrust = base.players[p.id].behavior!.coachRelation.trust;
  const baseImg = base.players[p.id].behavior!.personalLife.publicImage ?? 75;

  const sus = applyPersonalLifeEvent(base, p.id, 'ocorrencia_criminal', {
    round: 2,
    legalStatus: 'suspeita',
    privacy: 'imprensa',
  });
  let s = sus.state;
  const susLife = s.players[p.id].behavior!.personalLife;
  assert.equal(susLife.familyStability, baseFamily, 'Suspeita must not reduce familyStability');
  assert.equal(susLife.publicImage ?? 75, baseImg, 'Suspeita must not reduce publicImage');
  assert.equal(s.players[p.id].behavior!.coachRelation.trust, baseTrust, 'Suspeita must not reduce trust');
  assert.equal(susLife.activeEffect!.focusModifier, -0.0045, 'Suspeita focus impact must be minimal (10%)');

  // Force remaining to 1 and advance round -> should resolve to 'arquivado', NEVER 'condenacao'
  s.players[p.id].behavior!.personalLife.activeEffect!.roundsRemaining = 1;
  s = advanceBehavioralRound(s, 99);
  assert.equal(s.players[p.id].behavior!.personalLife.activeEffect, null);
  assert.equal(s.players[p.id].behavior!.personalLife.activeLegalStatus, 'arquivado');
  assert.notEqual(s.players[p.id].behavior!.personalLife.activeLegalStatus, 'condenacao');
});
