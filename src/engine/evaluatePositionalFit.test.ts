import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Position } from '../types/game';
import type { CoachPlayerSnapshot } from '../types/coachDecision';
import { getPlayerFitForPosition } from './coachDecisionEngine';
import {
  computePositionFitFactorFast,
  evaluatePositionalFit,
  type PositionalFitProfile,
  type PositionalFitResult,
} from './tacticsEngine';

function stripNonFiniteFromProfile(profile: PositionalFitProfile): PositionalFitProfile {
  if (!profile.positionFamiliarity) return profile;
  const clean: Partial<Record<Position, number>> = {};
  for (const [pos, val] of Object.entries(profile.positionFamiliarity) as Array<[Position, number | undefined]>) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      clean[pos] = val;
    }
  }
  return {
    ...profile,
    positionFamiliarity: Object.keys(clean).length > 0 ? clean : undefined,
  };
}

function assertMatchesAbsentFamiliarity(
  profile: PositionalFitProfile,
  slotPos: Position,
  label: string,
): PositionalFitResult {
  const actual = evaluatePositionalFit(profile, slotPos);
  const withoutNonFinite = stripNonFiniteFromProfile(profile);
  const expected = evaluatePositionalFit(withoutNonFinite, slotPos);

  assert.ok(Number.isFinite(actual.fitFactor), `${label}: fitFactor must be finite, got ${actual.fitFactor}`);
  assert.deepEqual(actual, expected, `${label}: result must match absent-familiarity fallback`);
  assert.equal(
    actual.fitFactor,
    computePositionFitFactorFast(profile, slotPos),
    `${label}: evaluatePositionalFit and computePositionFitFactorFast must agree`,
  );
  return actual;
}

const ALL_POSITIONS: readonly Position[] = [
  'GOL',
  'ZAG',
  'LD',
  'LE',
  'VOL',
  'MC',
  'MEI',
  'PD',
  'PE',
  'ATA',
];

const NON_FINITE_VALUES: ReadonlyArray<{ name: string; value: number }> = [
  { name: 'NaN', value: Number.NaN },
  { name: 'Infinity', value: Number.POSITIVE_INFINITY },
  { name: '-Infinity', value: Number.NEGATIVE_INFINITY },
];

describe('Etapa 4.2.2 — Proteção de evaluatePositionalFit contra valores não finitos', () => {
  it('1. NaN, Infinity e -Infinity sem posições secundárias seguem exatamente o fallback (adjacente ou improvisado)', () => {
    const cases: Array<{ playerPos: Position; slotPos: Position; expectedTier: PositionalFitResult['tier']; expectedFit: number; expectedVoluntary: boolean }> = [
      // ATA vs ZAG -> improvisado (0.72)
      { playerPos: 'ATA', slotPos: 'ZAG', expectedTier: 'improvised', expectedFit: 0.72, expectedVoluntary: false },
      // MC vs VOL -> adjacente idx === 1 (0.92)
      { playerPos: 'MC', slotPos: 'VOL', expectedTier: 'adjacent', expectedFit: 0.92, expectedVoluntary: true },
      // MEI vs VOL -> adjacente idx > 1 (0.84)
      { playerPos: 'MEI', slotPos: 'VOL', expectedTier: 'adjacent', expectedFit: 0.84, expectedVoluntary: true },
      // LD vs LE -> adjacente idx === 1 (0.92)
      { playerPos: 'LD', slotPos: 'LE', expectedTier: 'adjacent', expectedFit: 0.92, expectedVoluntary: true },
      // PD vs ZAG -> improvisado (0.72)
      { playerPos: 'PD', slotPos: 'ZAG', expectedTier: 'improvised', expectedFit: 0.72, expectedVoluntary: false },
    ];

    for (const nf of NON_FINITE_VALUES) {
      for (const c of cases) {
        const profile: PositionalFitProfile = {
          position: c.playerPos,
          positionFamiliarity: { [c.slotPos]: nf.value },
        };
        const res = assertMatchesAbsentFamiliarity(profile, c.slotPos, `${nf.name} ${c.playerPos}->${c.slotPos} (no secondary)`);
        assert.equal(res.tier, c.expectedTier);
        assert.equal(res.fitFactor, c.expectedFit);
        assert.equal(res.allowedForVoluntarySub, c.expectedVoluntary);
        assert.equal(res.allowedForForcedSub, true);

        // Sem clamp artificial de Infinity (0.98) ou -Infinity (0.75)
        assert.notEqual(res.fitFactor, 0.98);
        assert.notEqual(res.fitFactor, 0.75);
      }
    }
  });

  it('2. NaN, Infinity e -Infinity com posições secundárias caem em secondary (0.92) quando aplicável', () => {
    for (const nf of NON_FINITE_VALUES) {
      // Caso em que slotPos está em secondaryPositions -> deve retornar secondary (0.92)
      const withMatchingSecondary: PositionalFitProfile = {
        position: 'ATA',
        secondaryPositions: ['ZAG'],
        positionFamiliarity: { ZAG: nf.value },
      };
      const resMatch = assertMatchesAbsentFamiliarity(
        withMatchingSecondary,
        'ZAG',
        `${nf.name} ATA->ZAG (matching secondary)`,
      );
      assert.deepEqual(resMatch, {
        fitFactor: 0.92,
        tier: 'secondary',
        allowedForVoluntarySub: true,
        allowedForForcedSub: true,
      });

      // Caso em que slotPos NÃO está em secondaryPositions -> deve ignorar familiaridade não finita e ir para compatibilidade/improvisado
      const withOtherSecondary: PositionalFitProfile = {
        position: 'ATA',
        secondaryPositions: ['PD'],
        positionFamiliarity: { ZAG: nf.value },
      };
      const resOther = assertMatchesAbsentFamiliarity(
        withOtherSecondary,
        'ZAG',
        `${nf.name} ATA->ZAG (non-matching secondary)`,
      );
      assert.deepEqual(resOther, {
        fitFactor: 0.72,
        tier: 'improvised',
        allowedForVoluntarySub: false,
        allowedForForcedSub: true,
      });
    }
  });

  it('3. Matriz completa: todos os pares (playerPos, slotPos) com NaN, Infinity e -Infinity coincidem com familiaridade ausente', () => {
    for (const nf of NON_FINITE_VALUES) {
      for (const playerPos of ALL_POSITIONS) {
        for (const slotPos of ALL_POSITIONS) {
          const withoutSec: PositionalFitProfile = {
            position: playerPos,
            positionFamiliarity: { [slotPos]: nf.value },
          };
          assertMatchesAbsentFamiliarity(withoutSec, slotPos, `matrix ${nf.name} ${playerPos}->${slotPos}`);

          if (playerPos !== 'GOL' && slotPos !== 'GOL' && playerPos !== slotPos) {
            const withSec: PositionalFitProfile = {
              position: playerPos,
              secondaryPositions: [slotPos],
              positionFamiliarity: { [slotPos]: nf.value },
            };
            const res = assertMatchesAbsentFamiliarity(withSec, slotPos, `matrix-sec ${nf.name} ${playerPos}->${slotPos}`);
            assert.equal(res.tier, 'secondary');
            assert.equal(res.fitFactor, 0.92);
          }
        }
      }
    }
  });

  it('4. Familiaridades finitas (0, intermediários, fronteiras de tier e 100) preservam exatamente a fórmula anterior', () => {
    const finiteSamples = [0, 1, 25, 40, 59, 59.99, 60, 65, 75, 85, 92, 99, 100];
    for (const fam of finiteSamples) {
      const expectedFit = Math.max(0.75, Math.min(0.98, 0.62 + (fam / 100) * 0.37));
      const expectedTier: PositionalFitResult['tier'] = fam >= 60 ? 'familiar' : 'improvised';
      const expectedVoluntary = expectedFit >= 0.84;

      const profile: PositionalFitProfile = {
        position: 'ATA',
        secondaryPositions: ['ZAG'], // Familiaridade explícita finita deve continuar tendo precedência
        positionFamiliarity: { ZAG: fam },
      };

      const res = evaluatePositionalFit(profile, 'ZAG');
      assert.ok(Number.isFinite(res.fitFactor));
      assert.equal(res.fitFactor, expectedFit, `fam=${fam}: unexpected fitFactor`);
      assert.equal(res.tier, expectedTier, `fam=${fam}: unexpected tier`);
      assert.equal(res.allowedForVoluntarySub, expectedVoluntary, `fam=${fam}: unexpected allowedForVoluntarySub`);
      assert.equal(res.allowedForForcedSub, true, `fam=${fam}: unexpected allowedForForcedSub`);
      assert.equal(res.fitFactor, computePositionFitFactorFast(profile, 'ZAG'));
    }

    // Valores finitos fora de 0..100 também continuam preservando o clamp original
    const lowFinite = evaluatePositionalFit({ position: 'ATA', positionFamiliarity: { ZAG: -15 } }, 'ZAG');
    assert.deepEqual(lowFinite, {
      fitFactor: 0.75,
      tier: 'improvised',
      allowedForVoluntarySub: false,
      allowedForForcedSub: true,
    });
    const highFinite = evaluatePositionalFit({ position: 'ATA', positionFamiliarity: { ZAG: 150 } }, 'ZAG');
    assert.deepEqual(highFinite, {
      fitFactor: 0.98,
      tier: 'familiar',
      allowedForVoluntarySub: true,
      allowedForForcedSub: true,
    });
  });

  it('5. Entradas string, posição natural e incompatibilidade de goleiro permanecem inalteradas', () => {
    assert.deepEqual(evaluatePositionalFit('MC', 'MC'), {
      fitFactor: 1.0,
      tier: 'natural',
      allowedForVoluntarySub: true,
      allowedForForcedSub: true,
    });
    assert.deepEqual(evaluatePositionalFit('GOL', 'ATA'), {
      fitFactor: 0.45,
      tier: 'incompatible_gk',
      allowedForVoluntarySub: false,
      allowedForForcedSub: true,
    });
    assert.deepEqual(
      evaluatePositionalFit({ position: 'ATA', positionFamiliarity: { ATA: Number.NaN, GOL: Number.POSITIVE_INFINITY } }, 'ATA'),
      {
        fitFactor: 1.0,
        tier: 'natural',
        allowedForVoluntarySub: true,
        allowedForForcedSub: true,
      },
    );
    assert.deepEqual(
      evaluatePositionalFit({ position: 'ATA', positionFamiliarity: { GOL: Number.NaN } }, 'GOL'),
      {
        fitFactor: 0.45,
        tier: 'incompatible_gk',
        allowedForVoluntarySub: false,
        allowedForForcedSub: true,
      },
    );
  });

  it('6. Determinismo sob repetições idênticas com valores finitos e não finitos', () => {
    const profiles: Array<{ profile: PositionalFitProfile; slot: Position }> = [
      { profile: { position: 'ATA', positionFamiliarity: { ZAG: Number.NaN } }, slot: 'ZAG' },
      { profile: { position: 'MC', secondaryPositions: ['LD'], positionFamiliarity: { LD: Number.POSITIVE_INFINITY } }, slot: 'LD' },
      { profile: { position: 'VOL', positionFamiliarity: { MC: Number.NEGATIVE_INFINITY } }, slot: 'MC' },
      { profile: { position: 'PE', positionFamiliarity: { PD: 82 } }, slot: 'PD' },
      { profile: { position: 'ZAG', positionFamiliarity: { LE: 0 } }, slot: 'LE' },
      { profile: { position: 'ZAG', positionFamiliarity: { LE: 100 } }, slot: 'LE' },
    ];

    for (const item of profiles) {
      const first = evaluatePositionalFit(item.profile, item.slot);
      for (let i = 0; i < 10; i++) {
        assert.deepEqual(evaluatePositionalFit(item.profile, item.slot), first);
      }
    }
  });

  it('7. Integração com consumidor real coachDecisionEngine.getPlayerFitForPosition', () => {
    const makeSnapshot = (fam?: Partial<Record<Position, number>>, secondary?: Position[]): CoachPlayerSnapshot =>
      ({
        naturalPosition: 'ATA',
        secondaryPositions: secondary ?? [],
        positionFamiliarity: fam,
      }) as unknown as CoachPlayerSnapshot;

    for (const nf of NON_FINITE_VALUES) {
      // Sem secundária -> improvisado (allowedForVoluntarySub = false -> getPlayerFitForPosition retorna 0)
      const impActual = getPlayerFitForPosition(makeSnapshot({ ZAG: nf.value }), 'ZAG');
      const impExpected = getPlayerFitForPosition(makeSnapshot(undefined), 'ZAG');
      assert.ok(Number.isFinite(impActual));
      assert.equal(impActual, impExpected);
      assert.equal(impActual, 0);

      // Com secundária -> secondary (0.92, allowedForVoluntarySub = true -> retorna 0.92)
      const secActual = getPlayerFitForPosition(makeSnapshot({ ZAG: nf.value }, ['ZAG']), 'ZAG');
      const secExpected = getPlayerFitForPosition(makeSnapshot(undefined, ['ZAG']), 'ZAG');
      assert.ok(Number.isFinite(secActual));
      assert.equal(secActual, secExpected);
      assert.equal(secActual, 0.92);
    }

    // Valor finito válido (85) continua retornando exatamente o cálculo original
    const validFit = getPlayerFitForPosition(makeSnapshot({ ZAG: 85 }), 'ZAG');
    const expectedValid = Math.max(0.75, Math.min(0.98, 0.62 + (85 / 100) * 0.37));
    assert.equal(validFit, expectedValid);
  });
});
