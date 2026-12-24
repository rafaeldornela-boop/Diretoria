import assert from 'node:assert/strict';
import test from 'node:test';
import {
  generatePersonNameForNationality,
  isNameCoherentWithNationality,
  NAME_POOLS_BY_NATIONALITY,
} from './nameDatabase';
import { NATIONALITIES_BY_REGION } from '../data/worldDatabase';
import { BRAZILIAN_CLUB_SEEDS } from '../data/brazilianClubsData';
import { createSeededRng } from '../engine/playerIdentityEngine';
import { generateProceduralPlayer } from '../engine/worldPopulationEngine';
import { createNewGameState } from '../engine/seasonEngine';
import { generateRoundProposals, resolveExecutiveProposal } from '../engine/hometownEngine';
import { ExecutiveProposal } from '../types/game';

test('1. All 33 nationalities in NATIONALITIES_BY_REGION have dedicated name pools', () => {
  let count = 0;
  for (const [region, nats] of Object.entries(NATIONALITIES_BY_REGION)) {
    for (const nat of nats) {
      count++;
      const pool = NAME_POOLS_BY_NATIONALITY[nat];
      assert.ok(pool, `Missing name pool for nationality "${nat}" (${region})`);
      assert.ok(pool.firstNames.length >= 10, `Too few firstNames for "${nat}"`);
      assert.ok(pool.lastNames.length >= 10, `Too few lastNames for "${nat}"`);
    }
  }
  assert.equal(count, 33, `Expected 33 nationalities, got ${count}`);
});

test('2. Invalid or missing nationality throws explicitly instead of silently falling back to Brasil', () => {
  const rng = createSeededRng('invalid_nat_test');
  assert.throws(
    () => generatePersonNameForNationality('', rng),
    /Unsupported or missing nationality/,
  );
  assert.throws(
    () => generatePersonNameForNationality('   ', rng),
    /Unsupported or missing nationality/,
  );
  assert.throws(
    () => generatePersonNameForNationality('Nárnia', rng),
    /Unsupported or missing nationality/,
  );
  assert.equal(isNameCoherentWithNationality('Lucas Silva', 'Nárnia'), false);
  assert.equal(isNameCoherentWithNationality('', 'Brasil'), false);
});

test('3. Brazilian players never receive Argentine/Spanish-only names', () => {
  const rng = createSeededRng('br_name_coherence_check_v1');
  const forbiddenForBrazil = ['Julián', 'Santiago', 'Lautaro', 'Fernández', 'González', 'Gómez', 'Ríos', 'Díaz'];

  for (let i = 0; i < 600; i++) {
    const p = generateProceduralPlayer({
      id: `br_test_${i}`,
      season: 2026,
      region: 'América do Sul',
      position: 'MC',
      clubId: 'flamengo',
      clubCountry: 'Brasil',
      originType: 'club_youth_intake',
      rng,
    });

    assert.ok(
      isNameCoherentWithNationality(p.name, p.nationality),
      `Name "${p.name}" not coherent with nationality "${p.nationality}"`,
    );

    if (p.nationality === 'Brasil') {
      for (const token of forbiddenForBrazil) {
        assert.ok(
          !p.name.includes(token),
          `Brazilian player received Spanish/Argentine token "${token}" in "${p.name}"`,
        );
      }
    }
  }
});

test('4. Brazilian nicknames appear naturally without excess, and compound names exist', () => {
  const rng = createSeededRng('br_nickname_rate_v1');
  const brPool = NAME_POOLS_BY_NATIONALITY['Brasil'];
  const nicknamesSet = new Set(brPool.nicknames ?? []);
  const sampleSize = 1000;
  let nicknameCount = 0;
  let compoundCount = 0;
  const uniqueNames = new Set<string>();

  for (let i = 0; i < sampleSize; i++) {
    const name = generatePersonNameForNationality('Brasil', rng, { allowNickname: true });
    assert.ok(isNameCoherentWithNationality(name, 'Brasil'), `Incoherent BR name: ${name}`);
    uniqueNames.add(name);
    if (nicknamesSet.has(name)) {
      nicknameCount++;
    }
    if (brPool.compoundFirstNames?.some((c) => name.startsWith(`${c} `))) {
      compoundCount++;
    }
  }

  const nicknameRate = nicknameCount / sampleSize;
  assert.ok(
    nicknameRate >= 0.03 && nicknameRate <= 0.15,
    `Unexpected Brazilian nickname rate: ${(nicknameRate * 100).toFixed(1)}%`,
  );
  assert.ok(compoundCount > 50, `Expected natural Brazilian compound names, got ${compoundCount}`);
  assert.ok(uniqueNames.size >= 800, `Low name diversity: only ${uniqueNames.size} unique out of ${sampleSize}`);
});

test('5. All 33 nationalities produce strictly coherent names', () => {
  const rng = createSeededRng('all_33_nat_coherence_v1');
  const allNationalities = Object.values(NATIONALITIES_BY_REGION).flat();

  for (const nat of allNationalities) {
    const pool = NAME_POOLS_BY_NATIONALITY[nat];
    for (let i = 0; i < 30; i++) {
      const name = generatePersonNameForNationality(nat, rng, { allowNickname: true });
      assert.ok(
        isNameCoherentWithNationality(name, nat),
        `Name "${name}" is not coherent with nationality "${nat}"`,
      );
      // Independent check against pool tokens
      const matchesFirst = pool.firstNames.some((f) => name.startsWith(`${f} `));
      const matchesCompound = (pool.compoundFirstNames ?? []).some((c) => name.startsWith(`${c} `));
      const matchesNick = (pool.nicknames ?? []).includes(name);
      assert.ok(
        matchesFirst || matchesCompound || matchesNick,
        `Independent check failed for "${name}" (${nat})`,
      );
    }
  }
});

test('6. Determinism: identical seeds produce identical names', () => {
  const rngA = createSeededRng('name_determinism_seed_42');
  const rngB = createSeededRng('name_determinism_seed_42');

  for (let i = 0; i < 100; i++) {
    const a = generatePersonNameForNationality('Brasil', rngA, { allowNickname: true });
    const b = generatePersonNameForNationality('Brasil', rngB, { allowNickname: true });
    assert.equal(a, b);
  }
});

test('7. Every registered real player in BRAZILIAN_CLUB_SEEDS preserves exact name, club, and nationality', () => {
  const world = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const playersByClub = new Map<string, Array<{ name: string; nationality: string }>>();
  for (const p of Object.values(world.players)) {
    if (!p.clubId) continue;
    const list = playersByClub.get(p.clubId) ?? [];
    list.push({ name: p.name, nationality: p.nationality });
    playersByClub.set(p.clubId, list);
  }

  let verifiedCount = 0;
  for (const clubSeed of BRAZILIAN_CLUB_SEEDS) {
    const roster = playersByClub.get(clubSeed.id) ?? [];
    for (const star of clubSeed.stars) {
      const expectedNat = star.nat ?? clubSeed.country;
      const found = roster.find(
        (p) => p.name === star.name && p.nationality === expectedNat,
      );
      assert.ok(
        found,
        `Registered player "${star.name}" (${expectedNat}) missing or altered in club "${clubSeed.id}"`,
      );
      verifiedCount++;
    }
  }
  assert.ok(verifiedCount > 0, 'Expected at least one registered player to verify');
});

test('8. Repetition control avoids duplicate names within generated Brazilian club squads', () => {
  const world = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const byClub = new Map<string, string[]>();
  for (const p of Object.values(world.players)) {
    if (!p.clubId) continue;
    const list = byClub.get(p.clubId) ?? [];
    list.push(p.name);
    byClub.set(p.clubId, list);
  }

  for (const clubSeed of BRAZILIAN_CLUB_SEEDS) {
    const names = byClub.get(clubSeed.id) ?? [];
    const unique = new Set(names);
    const duplicates = names.length - unique.size;
    assert.ok(
      duplicates <= 1,
      `Club "${clubSeed.id}" has too many duplicate names: ${duplicates} out of ${names.length}`,
    );
  }
});

test('9. Legacy youth_promotion proposal without nationality falls back to Brasil cleanly', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const legacyProposal: ExecutiveProposal = {
    id: 'prop_legacy_youth_test',
    round: state.currentRound,
    type: 'youth_promotion',
    senderName: state.owner.coach.name,
    senderRole: 'Treinador Principal',
    title: 'Promover legado',
    description: 'Teste de compatibilidade com proposta antiga sem nacionalidade.',
    cost: 0,
    youthCandidate: {
      name: 'Gabriel Silva',
      position: 'MC',
      age: 17,
      overall: 60,
      potential: 78,
    },
  };

  const stateWithProposal = {
    ...state,
    proposals: [...state.proposals, legacyProposal],
  };

  const nextState = resolveExecutiveProposal(stateWithProposal, legacyProposal.id, true);
  const promoted = Object.values(nextState.players).find(
    (p) => p.name === 'Gabriel Silva' && p.clubId === state.userClubId && p.age === 17,
  );
  assert.ok(promoted, 'Legacy youth proposal should still promote the player');
  assert.equal(promoted.nationality, 'Brasil', 'Legacy youth proposal should default to Brasil');
});

test('10. Real hometown youth proposal generation uses central name database, stores nationality, is deterministic, and preserves nationality on promotion', () => {
  const baseState = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  // Find a round that triggers the community youth proposal (when no standout youth exists in academy)
  const strippedPlayers = { ...baseState.players };
  for (const [id, p] of Object.entries(strippedPlayers)) {
    if (p.clubId === baseState.userClubId && p.squadLevel === 'youth') {
      delete strippedPlayers[id];
    }
  }
  const cleanState = { ...baseState, players: strippedPlayers };

  let youthProposal: ExecutiveProposal | undefined;
  let proposalState = cleanState;
  for (let round = 1; round <= 40; round++) {
    const candidateState = { ...cleanState, currentRound: round };
    const generated = generateRoundProposals(candidateState);
    const found = generated.find((p) => p.type === 'youth_promotion' && p.youthCandidate);
    if (found) {
      youthProposal = found;
      proposalState = candidateState;
      break;
    }
  }

  assert.ok(youthProposal && youthProposal.youthCandidate, 'Expected generateRoundProposals to emit a youthCandidate proposal');
  assert.equal(youthProposal.youthCandidate.nationality, 'Brasil');
  assert.ok(
    isNameCoherentWithNationality(youthProposal.youthCandidate.name, youthProposal.youthCandidate.nationality),
    `Generated youth name "${youthProposal.youthCandidate.name}" not coherent with "${youthProposal.youthCandidate.nationality}"`,
  );

  // Determinism check: running again on the exact same state produces identical name & nationality
  const repeated = generateRoundProposals(proposalState).find(
    (p) => p.type === 'youth_promotion' && p.youthCandidate,
  );
  assert.ok(repeated && repeated.youthCandidate);
  assert.equal(repeated.youthCandidate.name, youthProposal.youthCandidate.name);
  assert.equal(repeated.youthCandidate.nationality, youthProposal.youthCandidate.nationality);

  // Promotion preserves exact name and nationality
  const stateWithProposal = {
    ...proposalState,
    proposals: [...proposalState.proposals, youthProposal],
  };
  const nextState = resolveExecutiveProposal(stateWithProposal, youthProposal.id, true);
  const promoted = Object.values(nextState.players).find(
    (p) => p.name === youthProposal!.youthCandidate!.name && p.clubId === proposalState.userClubId && p.age === 17,
  );
  assert.ok(promoted, 'Generated youth proposal should be promoted cleanly');
  assert.equal(promoted.nationality, 'Brasil');
});
