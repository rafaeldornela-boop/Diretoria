import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_SCOUTING_POSITIONS,
  evaluatePlayerCharacteristicTrueScore,
  getCharacteristicsForPosition,
  getTacticalProfilesForPosition,
  POSITION_CHARACTERISTICS_CATALOG,
  sanitizeMissionCriteriaForPosition,
} from './scoutingCatalog';
import {
  advanceScoutingMissionsRound,
  buildScoutReport,
  calculateMissionDuration,
  cancelScoutingMission,
  createOrAdvanceObserverReport,
  createScoutingMission,
  evaluatePlayerBySportingDirector,
  evaluateWorldCandidatesForMission,
  getPlayerVisibilityAssessment,
  migrateScoutingState,
  updateScoutingMission,
} from './scoutingEngine';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  deepenMissionCandidateObservation,
  toggleObservePlayer,
} from './seasonEngine';
import { ensurePlayerIdentity, migrateGameStateIdentity } from './playerIdentityEngine';
import {
  ObserverReport,
  Player,
  PlayerAttributes,
  Scout,
  ScoutingMissionCriteria,
  ScoutReport,
} from '../types/game';

const REAL_ATTRIBUTE_KEYS = new Set<keyof PlayerAttributes>([
  'finishing',
  'passing',
  'vision',
  'dribbling',
  'tackling',
  'marking',
  'pace',
  'stamina',
  'strength',
  'goalkeeping',
]);

function makePlayer(
  overrides: Omit<Partial<Player>, 'attributes'> & {
    id: string;
    attributes?: Partial<PlayerAttributes>;
  },
): Player {
  const attrs: PlayerAttributes = {
    finishing: 55,
    passing: 60,
    vision: 60,
    dribbling: 60,
    tackling: 60,
    marking: 60,
    pace: 60,
    stamina: 60,
    strength: 60,
    goalkeeping: 14,
    ...(overrides.attributes ?? {}),
  };
  return ensurePlayerIdentity({
    id: overrides.id,
    name: overrides.name ?? `Jogador ${overrides.id}`,
    nationality: overrides.nationality ?? 'Brasil',
    region: overrides.region ?? 'América do Sul',
    age: overrides.age ?? 21,
    position: overrides.position ?? 'LD',
    overall: overrides.overall ?? 74,
    potential: overrides.potential ?? 84,
    marketValue: overrides.marketValue ?? 5_000_000,
    wage: overrides.wage ?? 35_000,
    contractYears: overrides.contractYears ?? 3,
    morale: 75,
    fitness: 92,
    form: [7.0, 7.1],
    attributes: attrs,
    clubId: overrides.clubId !== undefined ? overrides.clubId : 'palmeiras',
    isTransferListed: false,
    careerStatus: 'active',
    squadLevel: overrides.squadLevel ?? 'senior',
    playingProfile: overrides.playingProfile,
    specialTraits: overrides.specialTraits,
    ambition: overrides.ambition,
    seasonStats: {
      matches: 10,
      minutes: 850,
      goals: 1,
      assists: 3,
      xg: 0.9,
      xa: 2.1,
      shots: 8,
      shotsOnTarget: 4,
      passesAttempted: 300,
      passesCompleted: 255,
      tackles: 20,
      interceptions: 15,
      saves: 0,
      yellowCards: 1,
      redCards: 0,
      ratingSum: 71,
      ratingCount: 10,
      ovrDelta: 0,
    },
    careerHistory: [],
  });
}

test('1. Filtro contextual de características por posição: catálogo real, sem atributos fictícios e LD/LE compatíveis', () => {
  const ldChars = getCharacteristicsForPosition('LD').map((c) => c.id);
  const leChars = getCharacteristicsForPosition('LE').map((c) => c.id);
  assert.deepEqual(ldChars, leChars, 'LD e LE devem compartilhar exatamente o mesmo catálogo compatível');

  // Verify fullback specifics requested
  for (const required of [
    'velocidade',
    'cruzamento',
    'resistencia',
    'recomposicao',
    'apoio_ofensivo',
    'marcacao',
    'desarme',
    'apoio_por_dentro',
  ]) {
    assert.ok(ldChars.includes(required), `Lateral deve incluir ${required}`);
  }
  assert.ok(!ldChars.includes('reflexos'), 'Lateral não deve exibir características de goleiro');
  assert.ok(!ldChars.includes('finalizacao'), 'Lateral não deve exibir finalização de atacante');

  // Verify goalkeeper specifics
  const golChars = getCharacteristicsForPosition('GOL').map((c) => c.id);
  for (const required of ['reflexos', 'posicionamento_gol', 'saida_do_gol', 'jogo_aereo_gol', 'distribuicao']) {
    assert.ok(golChars.includes(required), `Goleiro deve incluir ${required}`);
  }
  assert.ok(!golChars.includes('cruzamento'), 'Goleiro não deve exibir cruzamento');
  assert.ok(!golChars.includes('drible'), 'Goleiro não deve exibir drible');

  // Verify all 10 positions have characteristics strictly mapped to real PlayerAttributes (no fictional attributes)
  for (const pos of ALL_SCOUTING_POSITIONS) {
    const specs = POSITION_CHARACTERISTICS_CATALOG[pos];
    assert.ok(specs.length >= 5, `${pos} deve possuir catálogo contextual populado`);
    assert.ok(getTacticalProfilesForPosition(pos).length >= 2, `${pos} deve possuir perfis táticos reais`);

    for (const spec of specs) {
      const weightEntries = Object.entries(spec.attributeWeights);
      assert.ok(weightEntries.length >= 1, `${pos}.${spec.id} deve mapear atributos reais`);
      let sum = 0;
      for (const [k, w] of weightEntries) {
        assert.ok(
          REAL_ATTRIBUTE_KEYS.has(k as keyof PlayerAttributes),
          `Atributo fictício detectado em ${pos}.${spec.id}: ${k}`,
        );
        sum += w ?? 0;
      }
      assert.ok(Math.abs(sum - 1) < 0.02, `Pesos de ${pos}.${spec.id} devem somar 1.0 (atual: ${sum})`);
    }
  }
});

test('2. Limpeza automática de características e perfil tático incompatíveis ao mudar de posição', () => {
  const initial: ScoutingMissionCriteria = {
    position: 'LD',
    technicalCharacteristics: ['cruzamento', 'desarme', 'apoio_ofensivo'],
    physicalCharacteristics: ['velocidade', 'resistencia', 'recomposicao'],
    tacticalProfile: 'Lateral Ofensivo',
    minAge: 18,
    maxAge: 23,
    region: 'América do Sul',
    depth: 'padrao',
  };

  // LD -> LE preserves all compatible fullback criteria & tactical profile
  const toLE = sanitizeMissionCriteriaForPosition('LE', initial);
  assert.deepEqual(toLE.technicalCharacteristics, initial.technicalCharacteristics);
  assert.deepEqual(toLE.physicalCharacteristics, initial.physicalCharacteristics);
  assert.equal(toLE.tacticalProfile, 'Lateral Ofensivo');

  // LD -> ZAG clears cruzamento, apoio_ofensivo, velocidade, resistencia, recomposicao, and Lateral Ofensivo; keeps shared desarme
  const toZAG = sanitizeMissionCriteriaForPosition('ZAG', initial);
  assert.deepEqual(toZAG.technicalCharacteristics, ['desarme']);
  assert.deepEqual(toZAG.physicalCharacteristics, []);
  assert.equal(toZAG.tacticalProfile, null);

  // LD -> GOL clears all outfield characteristics and tactical profile
  const toGOL = sanitizeMissionCriteriaForPosition('GOL', initial);
  assert.deepEqual(toGOL.technicalCharacteristics, []);
  assert.deepEqual(toGOL.physicalCharacteristics, []);
  assert.equal(toGOL.tacticalProfile, null);
});

test('3. Correspondência real entre critérios e jogadores encontrados, influência da qualidade do olheiro e escassez realista', () => {
  const state = createNewGameState('flamengo');

  // Inject deterministic test players across other club, free agent, and youth academy prospect
  const fastCrossFB = makePlayer({
    id: 'test_ld_ideal_club',
    name: 'Lucas Veloz',
    position: 'LD',
    age: 20,
    region: 'América do Sul',
    clubId: 'palmeiras',
    overall: 80,
    potential: 89,
    playingProfile: 'Lateral Ofensivo',
    attributes: { pace: 91, stamina: 88, passing: 84, vision: 78, dribbling: 80, marking: 70, tackling: 72 },
  });
  const freeAgentFB = makePlayer({
    id: 'test_ld_free_agent',
    name: 'Mateus Livre',
    position: 'LD',
    age: 22,
    region: 'América do Sul',
    clubId: null,
    overall: 74,
    potential: 79,
    playingProfile: 'Lateral Ofensivo',
    attributes: { pace: 84, stamina: 82, passing: 79, vision: 74, dribbling: 75, marking: 68, tackling: 68 },
  });
  const youthProspectFB = makePlayer({
    id: 'test_ld_youth_gem',
    name: 'Cauã Promessa',
    position: 'LD',
    age: 18,
    region: 'América do Sul',
    clubId: 'santos',
    squadLevel: 'youth',
    overall: 68,
    potential: 87,
    playingProfile: 'Lateral Ofensivo',
    attributes: { pace: 86, stamina: 84, passing: 77, vision: 73, dribbling: 76, marking: 65, tackling: 65 },
  });
  const slowBadFB = makePlayer({
    id: 'test_ld_mismatch',
    name: 'Pedro Lento',
    position: 'LD',
    age: 21,
    region: 'América do Sul',
    clubId: 'corinthians',
    overall: 58,
    potential: 62,
    playingProfile: 'Lateral Defensivo',
    attributes: { pace: 42, stamina: 45, passing: 40, vision: 44, dribbling: 40, marking: 65, tackling: 64 },
  });
  const oldFB = makePlayer({
    id: 'test_ld_too_old',
    name: 'Veterano 31',
    position: 'LD',
    age: 31,
    region: 'América do Sul',
    clubId: 'gremio',
    overall: 81,
    potential: 81,
    playingProfile: 'Lateral Ofensivo',
    attributes: { pace: 88, stamina: 86, passing: 85, vision: 80, dribbling: 78 },
  });

  const testState = {
    ...state,
    players: {
      ...state.players,
      [fastCrossFB.id]: fastCrossFB,
      [freeAgentFB.id]: freeAgentFB,
      [youthProspectFB.id]: youthProspectFB,
      [slowBadFB.id]: slowBadFB,
      [oldFB.id]: oldFB,
    },
  };

  const eliteScout: Scout = {
    id: 'scout_elite_test',
    name: 'Elite Scout',
    nationality: 'Brasil',
    specialtyRegion: 'América do Sul',
    judgingAbility: 19,
    judgingPotential: 19,
    adaptability: 19,
    weeklyWage: 20_000,
    hired: true,
    assignedRegion: 'América do Sul',
    missionFocus: 'wonderkids',
    missionProgress: 0,
  };
  const weakScout: Scout = {
    ...eliteScout,
    id: 'scout_weak_test',
    name: 'Weak Scout',
    specialtyRegion: 'Ásia & Oceania',
    judgingAbility: 7,
    judgingPotential: 7,
    adaptability: 7,
  };

  const criteria: ScoutingMissionCriteria = {
    position: 'LD',
    technicalCharacteristics: ['cruzamento'],
    physicalCharacteristics: ['velocidade', 'resistencia'],
    tacticalProfile: 'Lateral Ofensivo',
    minAge: 18,
    maxAge: 23,
    region: 'América do Sul',
    depth: 'aprofundada',
  };

  const evalElite = evaluateWorldCandidatesForMission({
    state: testState,
    criteria,
    scout: eliteScout,
    missionSeed: 'match_test_seed',
  });

  // Every returned candidate MUST obey strict position, age, region, and minimum characteristic quality
  assert.ok(evalElite.rankedCandidates.length >= 2, 'Deve encontrar laterais compatíveis');
  for (const c of evalElite.rankedCandidates) {
    assert.equal(c.player.position, 'LD');
    assert.ok(c.player.age >= 18 && c.player.age <= 23);
    assert.equal(c.player.region, 'América do Sul');
    assert.notEqual(c.player.clubId, testState.userClubId);
    assert.notEqual(c.player.id, slowBadFB.id, 'Jogador incompatível com características não deve passar');
    assert.notEqual(c.player.id, oldFB.id, 'Jogador fora da faixa etária não deve passar');

    const paceSpec = getCharacteristicsForPosition('LD').find((x) => x.id === 'velocidade')!;
    assert.ok(
      evaluatePlayerCharacteristicTrueScore(c.player, paceSpec) >= 52,
      'Candidato encontrado deve atender de verdade às características solicitadas',
    );
  }

  // Exceptional talent is spotted by elite scout
  assert.equal(evalElite.outcomeType, 'talento_excepcional');
  assert.ok(
    evalElite.rankedCandidates.some((c) => c.player.id === fastCrossFB.id),
    'Olheiro elite deve identificar o lateral ideal',
  );
  // Check that world pool supports free agents and youth prospects
  const foundOriginTags = new Set(evalElite.rankedCandidates.map((c) => c.originTag));
  assert.ok(
    foundOriginTags.has('clube') && (foundOriginTags.has('livre') || foundOriginTags.has('promessa')),
    'Busca deve contemplar clubes, agentes livres e jovens promessas reais',
  );

  // Weak scout covers fewer players / smaller shortlist than elite scout
  const evalWeak = evaluateWorldCandidatesForMission({
    state: testState,
    criteria,
    scout: weakScout,
    missionSeed: 'match_test_seed_weak',
  });
  assert.ok(
    evalElite.screenedCount >= evalWeak.screenedCount,
    `Olheiro elite (${evalElite.screenedCount}) deve cobrir tanto ou mais atletas que olheiro fraco (${evalWeak.screenedCount})`,
  );

  // Impossible/empty criteria returns 0 candidates realistically (never fabricates random players!)
  // Uses an impossible age band (50-55) so real youth academy players matching GOL/16/Ásia cannot collide
  const impossibleEval = evaluateWorldCandidatesForMission({
    state: testState,
    criteria: {
      position: 'GOL',
      technicalCharacteristics: ['distribuicao', 'saida_do_gol'],
      physicalCharacteristics: ['reflexos'],
      tacticalProfile: 'Goleiro Líbero',
      minAge: 50,
      maxAge: 55,
      region: 'Ásia & Oceania',
      depth: 'padrao',
    },
    scout: eliteScout,
    missionSeed: 'empty_test_seed',
  });
  assert.equal(impossibleEval.poolSize, 0);
  assert.equal(impossibleEval.rankedCandidates.length, 0);
  assert.equal(impossibleEval.outcomeType, 'nenhum');
});

test('4, 5 e 6. Duração dinâmica no calendário, avanço por rodadas, relatórios parciais e progressão da confiabilidade', () => {
  let state = createNewGameState('flamengo');
  const scout = state.scouts.find((s) => s.hired)!;
  const weakScout: Scout = {
    ...scout,
    id: 'scout_slow',
    judgingAbility: 8,
    judgingPotential: 8,
    adaptability: 8,
  };

  const superficialCriteria: ScoutingMissionCriteria = {
    position: 'LD',
    technicalCharacteristics: ['cruzamento'],
    physicalCharacteristics: ['velocidade'],
    tacticalProfile: null,
    minAge: 18,
    maxAge: 24,
    region: 'América do Sul',
    depth: 'superficial',
  };
  const deepCriteria: ScoutingMissionCriteria = {
    ...superficialCriteria,
    technicalCharacteristics: ['cruzamento', 'apoio_ofensivo', 'desarme'],
    physicalCharacteristics: ['velocidade', 'resistencia', 'recomposicao'],
    tacticalProfile: 'Lateral Ofensivo',
    region: 'Ásia & Oceania',
    depth: 'aprofundada',
  };

  const durFast = calculateMissionDuration({ criteria: superficialCriteria, scout, poolSize: 12 });
  const durDeep = calculateMissionDuration({ criteria: deepCriteria, scout, poolSize: 65 });
  const durWeak = calculateMissionDuration({ criteria: deepCriteria, scout: weakScout, poolSize: 65 });

  assert.ok(durFast.estimatedTotalRounds >= 2, 'Missão nunca deve ser instantânea');
  assert.ok(
    durDeep.estimatedTotalRounds > durFast.estimatedTotalRounds,
    `Missão aprofundada distante (${durDeep.estimatedTotalRounds}r) deve levar mais rodadas que superficial local (${durFast.estimatedTotalRounds}r)`,
  );
  assert.ok(
    durWeak.estimatedTotalRounds >= durDeep.estimatedTotalRounds,
    'Observador menos experiente deve levar igual ou mais rodadas',
  );
  assert.ok(durDeep.totalSteps > durFast.totalSteps, 'Missão aprofundada deve ter mais etapas parciais');

  // Create mission with real depth = aprofundada in South America so candidates exist
  const createRes = createScoutingMission(state, {
    scoutId: scout.id,
    criteria: {
      position: 'ATA',
      technicalCharacteristics: ['finalizacao'],
      physicalCharacteristics: ['velocidade'],
      tacticalProfile: null,
      minAge: 18,
      maxAge: 28,
      region: 'TODAS',
      depth: 'aprofundada',
    },
  });
  assert.equal(createRes.ok, true);
  assert.ok(createRes.mission);
  state = createRes.state;

  // Immediately after creation: 0% progress, 0 partial reports, 0 results (never instant!)
  const created = state.scoutingMissions![0];
  assert.equal(created.progress, 0);
  assert.equal(created.results.length, 0);
  assert.equal(created.partialReports.length, 0);
  assert.equal(created.status, 'ativa');

  // Advance calendar rounds using advanceRoundAndSimulateOthers
  const observedReliabilities: number[] = [];
  const totalNeeded = created.estimatedTotalRounds;
  for (let i = 0; i < totalNeeded; i++) {
    state = advanceRoundAndSimulateOthers(state);
    const m = state.scoutingMissions!.find((x) => x.id === created.id)!;
    if (m.partialReports.length > 0) {
      observedReliabilities.push(m.partialReports[m.partialReports.length - 1].reliability);
    }
  }

  const finished = state.scoutingMissions!.find((x) => x.id === created.id)!;
  assert.equal(finished.status, 'concluida');
  assert.equal(finished.progress, 100);
  assert.ok(finished.partialReports.length >= 2, 'Deve gerar múltiplos relatórios parciais ao longo das rodadas');
  assert.ok(
    observedReliabilities[observedReliabilities.length - 1] > observedReliabilities[0],
    `Confiabilidade deve evoluir progressivamente (${observedReliabilities[0]}% -> ${observedReliabilities[observedReliabilities.length - 1]}%)`,
  );
  assert.ok(finished.results.length >= 1, 'Busca global ampla por atacantes deve encontrar candidatos reais');
});

test('7. Ocultação rigorosa de informações ainda não descobertas em ObserverReport, Missões e Diretor', () => {
  let state = createNewGameState('flamengo');
  const target = makePlayer({
    id: 'test_hidden_target',
    name: 'Segredo Total',
    position: 'MEI',
    age: 22,
    region: 'América do Sul',
    clubId: 'palmeiras',
    overall: 79,
    potential: 88,
    playingProfile: 'Armador',
    specialTraits: ['Temperamental', 'Decisivo'],
    ambition: 'Quer ser a estrela do time',
    attributes: { vision: 86, passing: 85, dribbling: 84, finishing: 75, pace: 72, stamina: 76 },
  });
  state = { ...state, players: { ...state.players, [target.id]: target } };

  // Stage 1: inicial — hides personality, ambition, special traits, profile, potentialBand, and most attributes
  const r1 = createOrAdvanceObserverReport({ player: target, round: 1, observerQuality: 14 });
  assert.equal(r1.stage, 'inicial');
  assert.equal(r1.discoveredPersonality, undefined, 'Inicial não pode revelar personalidade');
  assert.equal(r1.discoveredAmbition, undefined, 'Inicial não pode revelar ambição');
  assert.deepEqual(r1.discoveredTraits, [], 'Inicial não pode revelar traços especiais');
  assert.equal(r1.observedProfile, undefined, 'Inicial não pode revelar perfil tático confirmado');
  assert.equal(r1.potentialBand, undefined, 'Inicial não pode revelar faixa de potencial');
  assert.ok(
    Object.keys(r1.refinedAttributes).length <= 3,
    'Inicial deve expor apenas primeiras impressões limitadas (<=3 atributos)',
  );
  for (const range of Object.values(r1.refinedAttributes)) {
    assert.ok(range && range.max - range.min >= 4, 'Atributos devem ser faixas incertas, nunca valor exato');
  }

  // Visibility layer with only inicial observer report must keep undiscovered attributes as unknown '?'
  const stateWithR1 = {
    ...state,
    observerReports: { ...state.observerReports, [target.id]: r1 },
  };
  const vis1 = getPlayerVisibilityAssessment(stateWithR1, target);
  assert.equal(vis1.knownPersonality, null);
  assert.equal(vis1.knownAmbition, null);
  assert.deepEqual(vis1.knownTraits, []);
  assert.equal(vis1.observedProfile, null);
  assert.equal(vis1.potentialBand, null);
  const unknownCount = Object.values(vis1.attributes).filter((a) => a.kind === 'unknown').length;
  assert.ok(unknownCount >= 7, `Atributos não descobertos devem permanecer ocultos '?' (atual: ${unknownCount})`);

  // Sporting Director must NOT leak undiscovered personality/ambition in text
  const dir1 = evaluatePlayerBySportingDirector(stateWithR1, target);
  assert.ok(
    !dir1.personalityNote.includes(target.ambition),
    'Diretor não deve vazar ambição ainda não descoberta',
  );
  assert.ok(
    !dir1.personalityNote.includes('Temperamental'),
    'Diretor não deve vazar traço comportamental ainda não descoberto',
  );

  // Stage 2: acompanhamento — reveals estimated attributes & characteristics, STILL hides personality, ambition, special traits
  const r2 = createOrAdvanceObserverReport({ player: target, existing: r1, round: 2, observerQuality: 14 });
  assert.equal(r2.stage, 'acompanhamento');
  assert.ok(r2.reliability > r1.reliability, 'Confiabilidade deve subir em acompanhamento');
  assert.ok(
    (r2.uncertaintyTenScale ?? 9) <= (r1.uncertaintyTenScale ?? 9),
    'Incerteza deve diminuir com novas rodadas',
  );
  assert.ok(Object.keys(r2.refinedAttributes).length === 10, 'Acompanhamento estima os atributos com incerteza');
  assert.ok((r2.observedCharacteristics?.length ?? 0) > 0, 'Acompanhamento revela características contextuais estimadas');
  assert.equal(r2.discoveredPersonality, undefined, 'Acompanhamento não deve revelar personalidade antes do completo');
  assert.equal(r2.discoveredAmbition, undefined, 'Acompanhamento não deve revelar ambição antes do completo');
  assert.deepEqual(r2.discoveredTraits, [], 'Acompanhamento não deve revelar traços especiais antes do completo');

  // Stage 3: completo — reveals personality, ambition, traits, tighter ranges (still never single-value exact)
  const r3 = createOrAdvanceObserverReport({ player: target, existing: r2, round: 3, observerQuality: 14 });
  const r4 = createOrAdvanceObserverReport({ player: target, existing: r3, round: 4, observerQuality: 14 });
  assert.equal(r4.stage, 'completo');
  assert.ok(r4.reliability > r2.reliability, 'Confiabilidade final deve superar acompanhamento');
  assert.ok(
    (r4.uncertaintyTenScale ?? 9) < (r1.uncertaintyTenScale ?? 0),
    'Incerteza no dossiê completo deve ser menor que na observação inicial',
  );
  assert.equal(r4.discoveredPersonality, target.personality.archetype);
  assert.equal(r4.discoveredAmbition, target.ambition);
  assert.deepEqual(r4.discoveredTraits, target.specialTraits);
  for (const range of Object.values(r4.refinedAttributes)) {
    assert.ok(range && range.max - range.min >= 4, 'Mesmo completo, relatório mantém margem de incerteza');
  }
});

test('8. Persistência das missões nos saves e migração segura de saves antigos', () => {
  let state = createNewGameState('flamengo');
  const scout = state.scouts.find((s) => s.hired)!;

  const created = createScoutingMission(state, {
    scoutId: scout.id,
    criteria: {
      position: 'VOL',
      technicalCharacteristics: ['desarme', 'passe'],
      physicalCharacteristics: ['resistencia'],
      tacticalProfile: 'Volante Construtor',
      minAge: 19,
      maxAge: 26,
      region: 'América do Sul',
      depth: 'padrao',
    },
  });
  state = advanceScoutingMissionsRound(created.state);

  // Round-trip JSON serialization like IndexedDB/localStorage save
  const serialized = JSON.stringify(state);
  const reloaded = migrateScoutingState(migrateGameStateIdentity(JSON.parse(serialized)));

  assert.equal(reloaded.scoutingMissions?.length, 1);
  assert.equal(reloaded.scoutingMissions![0].criteria.position, 'VOL');
  assert.deepEqual(reloaded.scoutingMissions![0].criteria.technicalCharacteristics, ['desarme', 'passe']);
  assert.equal(reloaded.scoutingMissions![0].roundsElapsed, 1);
  assert.ok(reloaded.scoutingMissions![0].progress > 0);

  // Legacy save without scoutingMissions property migrates cleanly
  const legacySave = JSON.parse(serialized);
  delete legacySave.scoutingMissions;
  const migratedLegacy = migrateScoutingState(migrateGameStateIdentity(legacySave));
  assert.ok(Array.isArray(migratedLegacy.scoutingMissions));
  assert.equal(migratedLegacy.scoutingMissions!.length, 0);
});

test('9. Cancelamento e alteração de missões (recalcula prazo, libera olheiro e limpa critérios incompatíveis)', () => {
  let state = createNewGameState('flamengo');
  const scout = state.scouts.find((s) => s.hired)!;

  const res = createScoutingMission(state, {
    scoutId: scout.id,
    criteria: {
      position: 'LD',
      technicalCharacteristics: ['cruzamento', 'desarme'],
      physicalCharacteristics: ['velocidade'],
      tacticalProfile: 'Lateral Ofensivo',
      minAge: 18,
      maxAge: 23,
      region: 'América do Sul',
      depth: 'superficial',
    },
  });
  assert.equal(res.ok, true);
  const missionId = res.mission!.id;
  state = advanceScoutingMissionsRound(res.state);

  // Same scout cannot take a second active mission while busy
  const blocked = createScoutingMission(state, {
    scoutId: scout.id,
    criteria: {
      position: 'ATA',
      technicalCharacteristics: ['finalizacao'],
      physicalCharacteristics: ['velocidade'],
      tacticalProfile: null,
      minAge: 18,
      maxAge: 25,
      region: 'América do Sul',
      depth: 'padrao',
    },
  });
  assert.equal(blocked.ok, false);

  // Alter mission: change position to GOL (must auto-clean fullback characteristics & recalibrate duration)
  const upd = updateScoutingMission(state, missionId, {
    criteria: {
      position: 'GOL',
      technicalCharacteristics: ['cruzamento', 'distribuicao'], // cruzamento is invalid for GOL!
      physicalCharacteristics: ['velocidade', 'reflexos'], // velocidade is invalid for GOL!
      tacticalProfile: 'Lateral Ofensivo', // invalid for GOL!
      minAge: 19,
      maxAge: 27,
      region: 'Europa Ocidental',
      depth: 'aprofundada',
    },
  });
  assert.equal(upd.ok, true);
  assert.deepEqual(upd.mission!.criteria.technicalCharacteristics, ['distribuicao']);
  assert.deepEqual(upd.mission!.criteria.physicalCharacteristics, ['reflexos']);
  assert.equal(upd.mission!.criteria.tacticalProfile, null);
  assert.equal(upd.mission!.progress, 0, 'Alteração de posição/região deve reiniciar varredura');
  assert.ok(upd.mission!.version >= 2);
  state = upd.state;

  // Cancel mission -> marks cancelada and frees scout for a brand new mission
  const canceled = cancelScoutingMission(state, missionId);
  assert.equal(canceled.ok, true);
  state = canceled.state;
  const canceledMission = state.scoutingMissions!.find((m) => m.id === missionId)!;
  assert.equal(canceledMission.status, 'cancelada');

  const newMission = createScoutingMission(state, {
    scoutId: scout.id,
    criteria: {
      position: 'ZAG',
      technicalCharacteristics: ['marcacao'],
      physicalCharacteristics: ['jogo_aereo'],
      tacticalProfile: null,
      minAge: 20,
      maxAge: 28,
      region: 'América do Sul',
      depth: 'padrao',
    },
  });
  assert.equal(newMission.ok, true, 'Olheiro liberado após cancelamento deve poder assumir nova missão');
});

test('10. Compatibilidade total com observações individuais, aprofundamento de candidato e relatórios legados', () => {
  let state = createNewGameState('flamengo');
  const external = Object.values(state.players).find(
    (p) => p.clubId !== 'flamengo' && p.clubId !== null && p.careerStatus !== 'retired' && p.position === 'ZAG',
  )!;

  // Legacy ScoutReport (without newer optional fields like estimatedAttributes, observedProfile, uncertainty)
  const legacyScoutReport: ScoutReport = {
    id: 'legacy_rep_1',
    playerId: external.id,
    scoutId: 'scout_1',
    region: external.region,
    knowledge: 55,
    grade: 'B+',
    estimatedMinOvr: 68,
    estimatedMaxOvr: 76,
    estimatedMinPot: 72,
    estimatedMaxPot: 82,
    summary: 'Relatório legado de save antigo',
    recommendedFee: 4_000_000,
    shortlisted: false,
    discoveredRound: 1,
  };

  // Legacy ObserverReport (old shape)
  const legacyObserverReport: ObserverReport = {
    playerId: external.id,
    observerName: 'Observador Antigo',
    stage: 'acompanhamento',
    roundsWatched: 2,
    startedRound: 1,
    lastUpdatedRound: 2,
    discoveredTraits: [],
    observedProfile: external.playingProfile,
    fieldStrengths: ['Marcação (7,0–8,0)'],
    fieldLimitations: ['Finalização (4,0–5,0)'],
    behavioralNotes: 'Nota legada',
    reliability: 62,
    refinedAttributes: {
      marking: { min: 70, max: 80 },
      tackling: { min: 68, max: 78 },
    },
    potentialBand: 'Promissor',
  };

  const legacyState = migrateScoutingState({
    ...state,
    scoutReports: [legacyScoutReport],
    observerReports: { [external.id]: legacyObserverReport },
    observedPlayerIds: [external.id],
  });

  const vis = getPlayerVisibilityAssessment(legacyState, external);
  assert.equal(vis.hasAnyIntel, true);
  assert.equal(vis.attributes.marking.kind, 'range');
  assert.equal(vis.observedProfile, external.playingProfile);
  assert.equal(vis.potentialBand, 'Promissor');

  // Deepen a candidate from a mission into individual observation without mixing structures
  const scout = state.scouts.find((s) => s.hired)!;
  const freshReport = buildScoutReport({ player: external, scout, round: 1, knowledge: 60 });
  assert.ok(freshReport.estimatedAttributes);

  const deepRes = deepenMissionCandidateObservation(state, external.id, 'mis_test_ref');
  assert.equal(deepRes.ok, true);
  assert.ok(deepRes.state.observedPlayerIds.includes(external.id));
  assert.equal(deepRes.state.observerReports[external.id].sourceMissionId, 'mis_test_ref');
  assert.equal(deepRes.state.observerReports[external.id].stage, 'inicial');

  // Existing toggleObservePlayer still works cleanly
  const toggledOff = toggleObservePlayer(deepRes.state, external.id);
  assert.equal(toggledOff.active, false);
  assert.ok(!toggledOff.state.observedPlayerIds.includes(external.id));
});
