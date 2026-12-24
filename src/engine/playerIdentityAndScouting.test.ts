import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeHiddenOverallFromAttributes,
  createSeededRng,
  derivePositionalIdentity,
  ensurePlayerIdentity,
  formatAttributeRange,
  formatTenScale,
  generateCoherentPersonalityAndTraits,
  generateSpecializedAttributes,
  inferPlayingProfile,
  migrateGameStateIdentity,
  potentialToBand,
  sampleProceduralPlayerLevel,
  toTenScale,
} from './playerIdentityEngine';
import {
  buildScoutReport,
  createOrAdvanceObserverReport,
  deepenExistingScoutReport,
  evaluatePlayerBySportingDirector,
  getPlayerVisibilityAssessment,
  getSportingDirectorSquadNeeds,
} from './scoutingEngine';
import { createMatchRng, simulateMatch } from './matchSimulationEngine';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  requestScoutReportForPlayer,
  startNextSeason,
  toggleObservePlayer,
  TOTAL_SEASON_ROUNDS,
} from './seasonEngine';
import { executePresidentConversation } from './presidentConversationEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';
import { Club, Player, PlayerAttributes, Scout } from '../types/game';

function makeAttrs(overrides: Partial<PlayerAttributes>): PlayerAttributes {
  return {
    finishing: 55,
    passing: 55,
    vision: 55,
    dribbling: 55,
    tackling: 55,
    marking: 55,
    pace: 55,
    stamina: 55,
    strength: 55,
    goalkeeping: 15,
    ...overrides,
  };
}

test('1. Escala 0-10 formatada corretamente e geração procedural equilibrada entre divisões com especialização real', () => {
  assert.equal(toTenScale(88), 8.8);
  assert.equal(formatTenScale(88), '8,8');
  assert.equal(formatAttributeRange(75, 85), '7,5–8,5');
  assert.equal(formatAttributeRange(80, 80), '8,0');

  const state = createNewGameState('flamengo');
  const seniorPlayers = Object.values(state.players).filter(isSeniorSquadPlayer);

  const avgByLeague = (leagueId: string) => {
    const clubIds = new Set(
      Object.values(state.clubs)
        .filter((c) => c.leagueId === leagueId)
        .map((c) => c.id),
    );
    const list = seniorPlayers.filter((p) => p.clubId && clubIds.has(p.clubId));
    return list.reduce((s, p) => s + p.overall, 0) / Math.max(1, list.length);
  };

  const avgA = avgByLeague('br_a');
  const avgB = avgByLeague('br_b');
  const avgC = avgByLeague('br_c');
  const avgD = avgByLeague('br_d');

  assert.ok(avgA > avgB + 3, `Série A (${avgA.toFixed(1)}) deve ser superior à Série B (${avgB.toFixed(1)})`);
  assert.ok(avgB > avgC + 3, `Série B (${avgB.toFixed(1)}) deve ser superior à Série C (${avgC.toFixed(1)})`);
  assert.ok(avgC > avgD + 2, `Série C (${avgC.toFixed(1)}) deve ser superior à Série D (${avgD.toFixed(1)})`);

  // Check real attribute specialization (non-uniform clones): outfield players should have clear spread between best & worst outfield attribute
  const outfield = seniorPlayers.filter((p) => p.position !== 'GOL');
  const spreads = outfield.map((p) => {
    const vals = [
      p.attributes.finishing,
      p.attributes.passing,
      p.attributes.vision,
      p.attributes.dribbling,
      p.attributes.tackling,
      p.attributes.marking,
      p.attributes.pace,
      p.attributes.stamina,
      p.attributes.strength,
    ];
    return Math.max(...vals) - Math.min(...vals);
  });
  const avgSpread = spreads.reduce((a, b) => a + b, 0) / spreads.length;
  assert.ok(avgSpread >= 18, `Jogadores devem ter especialização clara (spread médio ${avgSpread.toFixed(1)} >= 18)`);

  // Procedural level sampler: Série D sample must contain mostly modest players and very rare gems
  const rng = createSeededRng('dist_test_br_d');
  const samples = Array.from({ length: 200 }, () =>
    sampleProceduralPlayerLevel(4, 18, rng),
  );
  const eliteRare = samples.filter((s) => s.potential >= 82).length;
  const averageOrBelow = samples.filter((s) => s.level <= 62).length;
  assert.ok(averageOrBelow >= 120, 'A maioria na Série D deve nascer em nível condizente com a divisão');
  assert.ok(eliteRare < 35, `Não deve ser fábrica de craques (raros=${eliteRare}/200)`);
});

test('2. Perfil de jogo (PlayingProfile) é derivado deterministicamente dos atributos, nunca aleatório', () => {
  const zagConstrutor = inferPlayingProfile(
    'ZAG',
    makeAttrs({ passing: 84, vision: 80, tackling: 76, marking: 75, strength: 70, pace: 64 }),
  );
  assert.equal(zagConstrutor, 'Zagueiro Construtor');

  const zagDestruidor = inferPlayingProfile(
    'ZAG',
    makeAttrs({ strength: 88, tackling: 86, marking: 80, passing: 52, vision: 48, pace: 62 }),
  );
  assert.equal(zagDestruidor, 'Zagueiro Destruidor');

  const zagAntecipacao = inferPlayingProfile(
    'ZAG',
    makeAttrs({ marking: 86, pace: 82, vision: 78, tackling: 76, strength: 66, passing: 66 }),
  );
  assert.equal(zagAntecipacao, 'Zagueiro de Antecipação');

  const pontaDriblador = inferPlayingProfile(
    'PD',
    makeAttrs({ dribbling: 90, vision: 78, passing: 74, pace: 78, finishing: 70 }),
  );
  assert.equal(pontaDriblador, 'Ponta Driblador');

  const pontaVelocista = inferPlayingProfile(
    'PE',
    makeAttrs({ pace: 93, stamina: 82, dribbling: 74, passing: 62, finishing: 70 }),
  );
  assert.equal(pontaVelocista, 'Ponta Velocista');

  const volMarcador = inferPlayingProfile(
    'VOL',
    makeAttrs({ tackling: 87, marking: 85, strength: 84, passing: 64, vision: 60 }),
  );
  assert.equal(volMarcador, 'Volante Marcador');

  const volConstrutor = inferPlayingProfile(
    'VOL',
    makeAttrs({ passing: 86, vision: 84, tackling: 70, marking: 68, strength: 64 }),
  );
  assert.equal(volConstrutor, 'Volante Construtor');

  const centroavanteRef = inferPlayingProfile(
    'ATA',
    makeAttrs({ strength: 89, finishing: 82, pace: 64, dribbling: 62, passing: 60 }),
  );
  assert.equal(centroavanteRef, 'Centroavante de Referência');

  const atacanteMovel = inferPlayingProfile(
    'ATA',
    makeAttrs({ pace: 86, dribbling: 85, passing: 79, vision: 78, finishing: 75, strength: 64 }),
  );
  assert.equal(atacanteMovel, 'Atacante Móvel');

  const finalizador = inferPlayingProfile(
    'ATA',
    makeAttrs({ finishing: 91, pace: 75, dribbling: 74, strength: 74, passing: 62 }),
  );
  assert.equal(finalizador, 'Finalizador');

  const gkLibero = inferPlayingProfile(
    'GOL',
    makeAttrs({ goalkeeping: 82, passing: 79, vision: 76, pace: 65 }),
  );
  assert.equal(gkLibero, 'Goleiro Líbero');

  const gkClassico = inferPlayingProfile(
    'GOL',
    makeAttrs({ goalkeeping: 85, passing: 46, vision: 45, strength: 78 }),
  );
  assert.equal(gkClassico, 'Goleiro Clássico');

  // Positional familiarity includes natural 100 and coherent secondary positions
  const identity = derivePositionalIdentity(
    'MEI',
    makeAttrs({ passing: 84, vision: 85, dribbling: 82, pace: 78 }),
    createSeededRng('test_mei'),
  );
  assert.equal(identity.positionFamiliarity.MEI, 100);
  assert.ok(identity.secondaryPositions.length >= 1);
  for (const sec of identity.secondaryPositions) {
    assert.ok((identity.positionFamiliarity[sec] ?? 0) >= 65);
  }
});

test('3. Personalidade, características especiais e ambições são coerentes (zero contradições) e afetam conversas e moral', () => {
  const rng = createSeededRng('traits_coherence_check');
  const contradictions: Array<[string, string]> = [
    ['Decisivo', 'Treme em grandes jogos'],
    ['Bom em jogos decisivos', 'Treme em grandes jogos'],
    ['Profissional exemplar', 'Temperamental'],
    ['Profissional exemplar', 'Inconsistente'],
    ['Forte mentalmente', 'Propenso a perder a concentração'],
    ['Líder nato', 'Individualista'],
  ];

  for (let i = 0; i < 300; i++) {
    const attrs = generateSpecializedAttributes('MC', 60 + (i % 25), createSeededRng(`t_${i}`));
    const res = generateCoherentPersonalityAndTraits({
      position: 'MC',
      age: 17 + (i % 19),
      hiddenLevel: computeHiddenOverallFromAttributes('MC', attrs),
      potential: 78 + (i % 15),
      attributes: attrs,
      leagueTier: 1 + (i % 4),
      rng,
    });

    for (const [a, b] of contradictions) {
      assert.ok(
        !(res.specialTraits.includes(a as never) && res.specialTraits.includes(b as never)),
        `Contradição proibida encontrada: ${a} + ${b}`,
      );
    }

    if (res.specialTraits.includes('Leal ao clube')) {
      assert.notEqual(
        res.ambition,
        'Quer jogar em um clube maior',
        'Jogador leal ao clube não deve querer sair para clube maior',
      );
    }
  }

  // Verify Temperamental vs Profissional exemplar produce different morale reactions to criticism
  const baseState = createNewGameState('flamengo');
  const squad = Object.values(baseState.players).filter((p) => p.clubId === 'flamengo' && isSeniorSquadPlayer(p));
  const pA = squad[0];
  const pB = squad[1];

  const stateWithTraits = {
    ...baseState,
    players: {
      ...baseState.players,
      [pA.id]: { ...pA, morale: 70, specialTraits: ['Temperamental' as const] },
      [pB.id]: { ...pB, morale: 70, specialTraits: ['Profissional exemplar' as const, 'Líder nato' as const] },
    },
  };

  const resTemp = executePresidentConversation(stateWithTraits, 'players', pA.id, 'player_demand_more');
  const resPro = executePresidentConversation(stateWithTraits, 'players', pB.id, 'player_demand_more');

  assert.ok(
    resPro.state.players[pB.id].morale > resTemp.state.players[pA.id].morale,
    'Profissional exemplar / Líder nato deve absorver melhor cobrança firme do que jogador Temperamental',
  );
});

test('4. Scouting multi-fonte: Olheiros com incerteza real, Observador progressivo e Diretor que pode discordar', () => {
  let state = createNewGameState('flamengo');
  const externalTarget = Object.values(state.players).find(
    (p) => isSeniorSquadPlayer(p) && p.clubId !== 'flamengo' && p.clubId !== null && p.position === 'ATA',
  )!;

  // Before any scouting/observation, visibility hides exact attributes
  const hiddenVis = getPlayerVisibilityAssessment(state, externalTarget);
  assert.equal(hiddenVis.isOwnClub, false);
  assert.equal(hiddenVis.hasAnyIntel, false);
  assert.equal(hiddenVis.attributes.finishing.kind, 'unknown');
  assert.equal(hiddenVis.attributes.finishing.text, '?');

  const weakScout: Scout = {
    id: 'scout_weak',
    name: 'Olheiro Iniciante',
    nationality: 'Brasil',
    specialtyRegion: 'Ásia & Oceania',
    judgingAbility: 8,
    judgingPotential: 8,
    adaptability: 10,
    weeklyWage: 5000,
    hired: true,
    assignedRegion: externalTarget.region,
    missionFocus: 'first_team',
    missionProgress: 50,
  };
  const eliteScout: Scout = {
    ...weakScout,
    id: 'scout_elite',
    name: 'Olheiro Elite',
    specialtyRegion: externalTarget.region,
    judgingAbility: 19,
    judgingPotential: 19,
  };

  const weakRep = buildScoutReport({ player: externalTarget, scout: weakScout, round: 1, knowledge: 45 });
  const eliteRep = buildScoutReport({ player: externalTarget, scout: eliteScout, round: 1, knowledge: 80 });

  assert.ok(eliteRep.uncertainty !== undefined && weakRep.uncertainty !== undefined);
  assert.ok(eliteRep.estimatedAttributes && weakRep.estimatedAttributes);
  assert.ok(
    eliteRep.uncertainty < weakRep.uncertainty,
    `Olheiro elite (${eliteRep.uncertainty}) deve ter margem menor que iniciante (${weakRep.uncertainty})`,
  );
  assert.ok(
    eliteRep.estimatedAttributes.finishing.max - eliteRep.estimatedAttributes.finishing.min <
      weakRep.estimatedAttributes.finishing.max - weakRep.estimatedAttributes.finishing.min,
    'Intervalo de atributo deve estreitar com olheiro melhor e mais conhecimento',
  );

  // Deepening report tightens knowledge without exposing raw spreadsheet truth (capped <= 92)
  const deepened = deepenExistingScoutReport(weakRep, externalTarget, weakScout, 2);
  assert.ok(deepened.knowledge > weakRep.knowledge);
  assert.ok(deepened.knowledge <= 92);
  assert.ok(deepened.uncertainty !== undefined && deepened.uncertainty <= weakRep.uncertainty);

  // Progressive Observer: inicial -> acompanhamento -> completo uncovers personality, ambition & traits strictly at completo
  const obs1 = createOrAdvanceObserverReport({ player: externalTarget, round: 1 });
  assert.equal(obs1.stage, 'inicial');
  assert.equal(obs1.discoveredAmbition, undefined);
  assert.equal(obs1.discoveredPersonality, undefined);
  assert.equal(obs1.discoveredTraits.length, 0);

  const obs2 = createOrAdvanceObserverReport({ player: externalTarget, existing: obs1, round: 2 });
  assert.equal(obs2.stage, 'acompanhamento');
  assert.equal(obs2.discoveredPersonality, undefined);
  assert.equal(obs2.discoveredAmbition, undefined);
  assert.ok(obs2.reliability > obs1.reliability);

  const obs3 = createOrAdvanceObserverReport({ player: externalTarget, existing: obs2, round: 3 });
  const obs4 = createOrAdvanceObserverReport({ player: externalTarget, existing: obs3, round: 4 });
  assert.equal(obs4.stage, 'completo');
  assert.equal(obs4.discoveredPersonality, externalTarget.personality.archetype);
  assert.equal(obs4.discoveredAmbition, externalTarget.ambition);
  assert.equal(obs4.discoveredTraits.length, externalTarget.specialTraits.length);
  assert.ok(obs4.fieldStrengths.length >= 1);

  // Sporting Director can explicitly disagree with scouts when budget/age/personality/tactical fit clash
  const expensiveRiskyStar: Player = ensurePlayerIdentity({
    ...externalTarget,
    id: 'test_disagreement_star',
    name: 'Astro Caro Temperamental',
    age: 34,
    marketValue: state.clubs['flamengo'].transferBudget * 1.4,
    wage: state.clubs['flamengo'].wageBudget * 0.4,
    specialTraits: ['Temperamental', 'Treme em grandes jogos', 'Individualista'],
    playingProfile: 'Zagueiro Destruidor',
  });
  const glowingScoutReport = buildScoutReport({
    player: expensiveRiskyStar,
    scout: eliteScout,
    round: 1,
    knowledge: 82,
  });
  glowingScoutReport.grade = 'A+';

  const stateForDir = {
    ...state,
    players: { ...state.players, [expensiveRiskyStar.id]: expensiveRiskyStar },
    scoutReports: [glowingScoutReport, ...state.scoutReports],
  };

  const directorAssessment = evaluatePlayerBySportingDirector(stateForDir, expensiveRiskyStar);
  assert.equal(
    directorAssessment.agreesWithScouts,
    false,
    'Diretor de Futebol deve discordar do olheiro quando custo/idade/personalidade conflitam com o clube',
  );
  assert.ok(directorAssessment.disagreementReason && directorAssessment.disagreementReason.length > 10);

  const needs = getSportingDirectorSquadNeeds(state);
  assert.ok(needs.length >= 1);

  // State helpers toggleObservePlayer & requestScoutReportForPlayer work end-to-end
  const obsToggleRes = toggleObservePlayer(state, externalTarget.id);
  assert.equal(obsToggleRes.active, true);
  state = obsToggleRes.state;
  assert.ok(state.observedPlayerIds.includes(externalTarget.id));
  assert.ok(state.observerReports[externalTarget.id]);
  const scoutReqRes = requestScoutReportForPlayer(state, externalTarget.id);
  state = scoutReqRes.state;
  assert.ok(state.scoutReports.some((r) => r.playerId === externalTarget.id));
});

test('5. Motor de partida oficial (simulateMatch) responde de verdade a atributos, fadiga/resistência, perfis e traços mentais', () => {
  const baseState = createNewGameState('flamengo');
  const homeClub: Club = structuredClone(baseState.clubs['flamengo']);
  const awayClub: Club = structuredClone(baseState.clubs['palmeiras']);

  // Build two contrasting rosters:
  // Home: fast, high finishing/passing/vision/dribbling/stamina, Decisivo
  // Away: slow, weak finishing/passing/dribbling/low stamina, Treme em grandes jogos
  const customPlayers: Record<string, Player> = structuredClone(baseState.players);

  const applyProfileToTeam = (club: Club, isStrong: boolean) => {
    club.tactics.starterIds.forEach((pid) => {
      const p = customPlayers[pid];
      if (!p) return;
      const attrs: PlayerAttributes =
        p.position === 'GOL'
          ? makeAttrs({
              goalkeeping: isStrong ? 92 : 44,
              passing: isStrong ? 85 : 40,
              vision: isStrong ? 80 : 40,
              stamina: isStrong ? 88 : 40,
            })
          : makeAttrs({
              finishing: isStrong ? 90 : 42,
              passing: isStrong ? 90 : 42,
              vision: isStrong ? 90 : 42,
              dribbling: isStrong ? 90 : 42,
              tackling: isStrong ? 88 : 42,
              marking: isStrong ? 88 : 42,
              pace: isStrong ? 92 : 44,
              stamina: isStrong ? 92 : 36,
              strength: isStrong ? 88 : 42,
              goalkeeping: 12,
            });
      customPlayers[pid] = ensurePlayerIdentity({
        ...p,
        attributes: attrs,
        overall: computeHiddenOverallFromAttributes(p.position, attrs),
        playingProfile: inferPlayingProfile(p.position, attrs),
        specialTraits: isStrong
          ? ['Decisivo', 'Bom em jogos decisivos', 'Forte mentalmente']
          : ['Treme em grandes jogos', 'Propenso a perder a concentração'],
      });
    });
  };

  applyProfileToTeam(homeClub, true);
  applyProfileToTeam(awayClub, false);

  const clubsMap: Record<string, Club> = {
    ...baseState.clubs,
    [homeClub.id]: homeClub,
    [awayClub.id]: awayClub,
  };

  let homeTotalGoals = 0;
  let awayTotalGoals = 0;
  let homeTotalShots = 0;
  let awayTotalShots = 0;
  let homeEndFitnessSum = 0;
  let awayEndFitnessSum = 0;

  // Run 5 deterministic seeded full matches through simulateMatch()
  for (let m = 0; m < 5; m++) {
    const sim = simulateMatch(
      {
        id: `test_attr_fx_${m}`,
        round: 1,
        leagueId: homeClub.leagueId,
        homeClubId: homeClub.id,
        awayClubId: awayClub.id,
        played: false,
        homeGoals: null,
        awayGoals: null,
        homeXg: 0,
        awayXg: 0,
        isKnockout: true,
      },
      clubsMap,
      customPlayers,
      {
        season: 1,
        worldSeed: 3000 + m,
        rng: createMatchRng(3000 + m),
        includeFullReport: true,
      },
    );

    homeTotalGoals += sim.homeGoals;
    awayTotalGoals += sim.awayGoals;
    homeTotalShots += sim.report!.teamStats.home.shots;
    awayTotalShots += sim.report!.teamStats.away.shots;

    const homeOutfield = homeClub.tactics.starterIds.slice(1);
    const awayOutfield = awayClub.tactics.starterIds.slice(1);
    homeEndFitnessSum +=
      homeOutfield.reduce((s, pid) => s + (sim.playerMatchStats[pid]?.endFitness ?? 80), 0) /
      homeOutfield.length;
    awayEndFitnessSum +=
      awayOutfield.reduce((s, pid) => s + (sim.playerMatchStats[pid]?.endFitness ?? 80), 0) /
      awayOutfield.length;
  }

  assert.ok(
    homeTotalGoals > awayTotalGoals,
    `Time com atributos superiores deve marcar mais gols (${homeTotalGoals} vs ${awayTotalGoals})`,
  );
  assert.ok(
    homeTotalShots > awayTotalShots,
    `Time superior deve finalizar mais (${homeTotalShots} vs ${awayTotalShots})`,
  );
  assert.ok(
    homeEndFitnessSum > awayEndFitnessSum + 5,
    `Time com resistência 9,2 deve terminar com mais fôlego que resistência 3,6 (${(homeEndFitnessSum / 5).toFixed(1)} vs ${(awayEndFitnessSum / 5).toFixed(1)})`,
  );
});

test('6. Evolução de temporada atualiza atributos individuais, sincroniza perfil e mantém compatibilidade de saves antigos', () => {
  let state = createNewGameState('flamengo');

  // Pick a young senior player with room to grow and give him heavy minutes + Profissional exemplar
  const youngId = Object.values(state.players).find(
    (p) => isSeniorSquadPlayer(p) && p.clubId === 'flamengo' && p.age <= 22 && p.potential > p.overall + 4,
  )?.id;

  // Simulate full season & advance to Season 2
  for (let r = 1; r <= TOTAL_SEASON_ROUNDS; r++) {
    state = advanceRoundAndSimulateOthers(state);
  }
  const beforeYoung = youngId ? structuredClone(state.players[youngId]) : null;
  if (youngId && beforeYoung) {
    const youngStats = state.players[youngId].seasonStats;
    youngStats.minutes = 1900;
    // worldPopulationEngine evaluates regularity using matches >= 18 (not minutes alone).
    youngStats.matches = Math.max(youngStats.matches, 20);
    if (youngStats.ratingCount === 0) {
      youngStats.ratingCount = 20;
      youngStats.ratingSum = 20 * 6.8;
    }
    state.players[youngId].specialTraits = ['Profissional exemplar'];
  }

  const nextSeason = startNextSeason(state);
  assert.equal(nextSeason.season, 2);

  if (youngId && beforeYoung) {
    const afterYoung = nextSeason.players[youngId];
    const sumAttrs = (a: PlayerAttributes) =>
      a.finishing + a.passing + a.vision + a.dribbling + a.tackling + a.marking + a.pace + a.stamina + a.strength + a.goalkeeping;
    assert.ok(
      sumAttrs(afterYoung.attributes) > sumAttrs(beforeYoung.attributes),
      'Jovem com minutos e Profissional exemplar deve evoluir atributos individuais na virada de temporada',
    );
    assert.equal(afterYoung.playingProfile, inferPlayingProfile(afterYoung.position, afterYoung.attributes));
  }

  // Test legacy save migration: strip all new 4-layer fields from a save and migrate
  const legacySave = structuredClone(state);
  // @ts-expect-error simulating pre-migration v2 save
  delete legacySave.observerReports;
  // @ts-expect-error simulating pre-migration v2 save
  delete legacySave.observedPlayerIds;
  for (const p of Object.values(legacySave.players)) {
    // @ts-expect-error simulating pre-migration v2 save
    delete p.playingProfile;
    // @ts-expect-error simulating pre-migration v2 save
    delete p.secondaryPositions;
    // @ts-expect-error simulating pre-migration v2 save
    delete p.positionFamiliarity;
    // @ts-expect-error simulating pre-migration v2 save
    delete p.specialTraits;
    // @ts-expect-error simulating pre-migration v2 save
    delete p.personality;
    // @ts-expect-error simulating pre-migration v2 save
    delete p.ambition;
  }

  const migrated = migrateGameStateIdentity(legacySave);
  assert.ok(migrated.observerReports);
  assert.ok(Array.isArray(migrated.observedPlayerIds));
  const sampleMigrated = Object.values(migrated.players)[0];
  assert.ok(sampleMigrated.playingProfile);
  assert.ok(Array.isArray(sampleMigrated.secondaryPositions));
  assert.ok(sampleMigrated.positionFamiliarity[sampleMigrated.position] === 100);
  assert.ok(sampleMigrated.personality?.archetype);
  assert.ok(sampleMigrated.ambition);
  assert.ok(potentialToBand(sampleMigrated.potential, sampleMigrated.age).length > 3);
});
