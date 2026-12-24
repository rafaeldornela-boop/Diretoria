import assert from 'node:assert/strict';
import test from 'node:test';
import {
  generatePersonNameForNationality,
  isNameCoherentWithNationality,
  NAME_POOLS_BY_NATIONALITY,
} from './nameDatabase';
import { NATIONALITIES_BY_REGION } from '../data/worldDatabase';
import { createSeededRng } from '../engine/playerIdentityEngine';
import { generateProceduralPlayer } from '../engine/worldPopulationEngine';
import { createNewGameState } from '../engine/seasonEngine';

test('1. Every nationality in NATIONALITIES_BY_REGION has a dedicated name pool', () => {
  for (const [region, nats] of Object.entries(NATIONALITIES_BY_REGION)) {
    for (const nat of nats) {
      const pool = NAME_POOLS_BY_NATIONALITY[nat];
      assert.ok(pool, `Missing name pool for nationality "${nat}" (${region})`);
      assert.ok(pool.firstNames.length >= 10, `Too few firstNames for "${nat}"`);
      assert.ok(pool.lastNames.length >= 10, `Too few lastNames for "${nat}"`);
    }
  }
});

test('2. Brazilian players never receive Argentine/Spanish-only names', () => {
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

test('3. Brazilian nicknames appear naturally without excess, and compound names exist', () => {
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

  // Expect roughly 8% nicknames (allow natural variance between 3% and 15%)
  const nicknameRate = nicknameCount / sampleSize;
  assert.ok(
    nicknameRate >= 0.03 && nicknameRate <= 0.15,
    `Unexpected Brazilian nickname rate: ${(nicknameRate * 100).toFixed(1)}%`,
  );

  // Expect compound names to appear naturally
  assert.ok(compoundCount > 50, `Expected natural Brazilian compound names, got ${compoundCount}`);

  // High diversity
  assert.ok(uniqueNames.size >= 800, `Low name diversity: only ${uniqueNames.size} unique out of ${sampleSize}`);
});

test('4. Foreign players receive names strictly compatible with their own nationality', () => {
  const rng = createSeededRng('foreign_name_coherence_v1');
  const sampleNationalities = [
    'Argentina',
    'Uruguai',
    'Colômbia',
    'Portugal',
    'Espanha',
    'França',
    'Inglaterra',
    'Itália',
    'Alemanha',
    'Holanda',
    'Croácia',
    'Sérvia',
    'Japão',
    'Coreia do Sul',
    'Senegal',
    'Nigéria',
    'Estados Unidos',
    'México',
  ];

  for (const nat of sampleNationalities) {
    for (let i = 0; i < 40; i++) {
      const name = generatePersonNameForNationality(nat, rng, { allowNickname: true });
      assert.ok(
        isNameCoherentWithNationality(name, nat),
        `Foreign name "${name}" is not coherent with nationality "${nat}"`,
      );
    }
  }
});

test('5. Determinism: identical seeds produce identical names', () => {
  const rngA = createSeededRng('name_determinism_seed_42');
  const rngB = createSeededRng('name_determinism_seed_42');

  for (let i = 0; i < 100; i++) {
    const a = generatePersonNameForNationality('Brasil', rngA, { allowNickname: true });
    const b = generatePersonNameForNationality('Brasil', rngB, { allowNickname: true });
    assert.equal(a, b);
  }
});

test('6. Real players in Brazilian clubs preserve their exact names in createNewGameState', () => {
  const world = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const realNamesToVerify = [
    'Giorgian De Arrascaeta',
    'Pedro',
    'Estêvão',
    'Hulk',
    'Rodrigo Garro',
  ];
  const allNames = new Set(Object.values(world.players).map((p) => p.name));
  // Verify Flamengo's squad exists and contains real players intact
  const flamengoPlayers = Object.values(world.players).filter((p) => p.clubId === 'flamengo');
  assert.ok(flamengoPlayers.length >= 20, 'Flamengo squad should be populated');
  assert.ok(
    realNamesToVerify.some((n) => allNames.has(n)),
    'Expected real Brazilian club star names to be preserved in createNewGameState',
  );
});
