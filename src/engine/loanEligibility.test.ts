import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createNewGameState } from './seasonEngine';
import {
  getEligibleLoanDestinations as getEligibleFromModule,
  type EligibleLoanDestination as EligibleDestFromModule,
} from './loanEligibility';
import {
  evaluateManualLoanOffer,
  getEligibleLoanDestinations as getEligibleFromFacade,
  loanPlayerToClub,
  type EligibleLoanDestination as EligibleDestFromFacade,
} from './footballEcosystemEngine';
import {
  evaluateLoanProposal,
  getDefaultLoanOfferTerms,
} from './loanEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';

const PRE_EXTRACTION_BASELINE_SHA256 =
  'b3bf271a2cd406880a2a83f6d3ffdadaecdde33fdd4b6a509bf070cc4e5e6074';
const PRE_EXTRACTION_BASELINE_BYTES = 1_113_911;

function parseLocalImports(filePath: string): string[] {
  const source = fs.readFileSync(filePath, 'utf8');
  const dir = path.dirname(filePath);
  const resolved: string[] = [];
  const regex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(source)) !== null) {
    const spec = match[1];
    const base = path.resolve(dir, spec);
    const candidates = [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      path.join(base, 'index.ts'),
      path.join(base, 'index.tsx'),
    ];
    const found = candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
    if (found) resolved.push(path.normalize(found));
  }
  return Array.from(new Set(resolved));
}

test('1. Fachada pública em footballEcosystemEngine preserva referência e compatibilidade', () => {
  assert.equal(getEligibleFromFacade, getEligibleFromModule);
  assert.equal(typeof evaluateManualLoanOffer, 'function');
  assert.equal(typeof loanPlayerToClub, 'function');

  // Compatibilidade estática de tipos entre módulo extraído e fachada
  const checkType: EligibleDestFromFacade | null = null;
  const _same: EligibleDestFromModule | null = checkType;
  assert.equal(_same, null);
});

test('2. Equivalência exata pré vs pós extração (SHA-256) e casos de borda', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 1234 });
  const userClubId = state.userClubId;
  const squad = Object.values(state.players)
    .filter((p) => p.clubId === userClubId && isSeniorSquadPlayer(p))
    .sort((a, b) => a.id.localeCompare(b.id));
  const gk = squad.find((p) => p.position === 'GOL');
  const outfield = squad.filter((p) => p.position !== 'GOL').slice(0, 6);
  const samplePlayers = [...(gk ? [gk] : []), ...outfield];

  const results = samplePlayers.map((p) => ({
    playerId: p.id,
    position: p.position,
    destinations: getEligibleFromModule(state, p.id),
  }));

  const missing = getEligibleFromModule(state, 'nonexistent-player-id');
  assert.equal(missing.length, 0);

  // Caso de borda: jogador já emprestado
  const loanedState = structuredClone(state);
  const loanedTarget = outfield[0];
  const destClubId = Object.keys(state.clubs).find((id) => id !== userClubId)!;
  loanedState.players[loanedTarget.id].activeLoan = {
    id: 'loan_test_1',
    originClubId: userClubId,
    originClubName: state.clubs[userClubId].name,
    loanClubId: destClubId,
    loanClubName: state.clubs[destClubId].name,
    type: 'simples',
    startSeason: state.season,
    startRound: state.currentRound,
    endSeason: state.season,
    endRound: 38,
    wageSharePct: 0.5,
    loanFee: 0,
    status: 'ativo',
  };
  const loanedRes = getEligibleFromModule(loanedState, loanedTarget.id);
  assert.equal(loanedRes.length, 0);

  // Caso de borda: limite de elenco do destino >= 26 preservado
  const capState = structuredClone(state);
  const targetPlayer = outfield[1];
  const baseDests = getEligibleFromModule(capState, targetPlayer.id);
  const firstDestId = baseDests[0]?.club.id;
  assert.ok(firstDestId, 'Expected at least one eligible destination club');
  let i = 0;
  while (
    Object.values(capState.players).filter(
      (p) => p.clubId === firstDestId && isSeniorSquadPlayer(p),
    ).length < 26
  ) {
    const id = 'dummy_cap_' + i++;
    capState.players[id] = { ...targetPlayer, id, clubId: firstDestId };
    if (i > 50) break;
  }
  const afterCap = getEligibleFromModule(capState, targetPlayer.id);
  const capCheck = {
    firstDestId,
    beforeIncluded: baseDests.some((d) => d.club.id === firstDestId),
    afterIncluded: afterCap.some((d) => d.club.id === firstDestId),
    beforeCount: baseDests.length,
    afterCount: afterCap.length,
    capSquadCount: Object.values(capState.players).filter(
      (p) => p.clubId === firstDestId && isSeniorSquadPlayer(p),
    ).length,
  };
  assert.equal(capCheck.beforeIncluded, true);
  assert.equal(capCheck.afterIncluded, false);
  assert.equal(capCheck.capSquadCount, 26);

  // Caso de borda: elenco de origem <= 14
  const reducedState = structuredClone(state);
  const reducedKeep = squad.slice(0, 14);
  const reducedKeepIds = new Set(reducedKeep.map((p) => p.id));
  for (const p of squad) {
    if (!reducedKeepIds.has(p.id)) {
      reducedState.players[p.id].clubId = null;
    }
  }
  const reducedRes = getEligibleFromModule(reducedState, reducedKeep[0].id);
  assert.equal(reducedRes.length, 0);

  const payload = JSON.stringify({ results, missing, loanedRes, capCheck, reducedRes });
  const hash = crypto.createHash('sha256').update(payload).digest('hex');
  assert.equal(Buffer.byteLength(payload, 'utf8'), PRE_EXTRACTION_BASELINE_BYTES);
  assert.equal(hash, PRE_EXTRACTION_BASELINE_SHA256);
});

test('3. Determinismo estrito sem uso de Math.random', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 1234 });
  const candidate = Object.values(state.players)
    .filter((p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p) && p.position !== 'GOL')
    .sort((a, b) => a.id.localeCompare(b.id))[0];
  assert.ok(candidate);

  const originalRandom = Math.random;
  let randomCalls = 0;
  Math.random = () => {
    randomCalls += 1;
    throw new Error('getEligibleLoanDestinations must not call Math.random');
  };
  try {
    const first = getEligibleFromModule(state, candidate.id);
    const second = getEligibleFromFacade(state, candidate.id);
    assert.deepEqual(second, first);
    assert.equal(randomCalls, 0);
  } finally {
    Math.random = originalRandom;
  }
});

test('4. Integração com consumidores de loanEngine.ts', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 1234 });
  const candidate = Object.values(state.players)
    .filter((p) => p.clubId === state.userClubId && isSeniorSquadPlayer(p) && p.position !== 'GOL')
    .sort((a, b) => a.id.localeCompare(b.id))[0];
  assert.ok(candidate);

  const destinations = getEligibleFromModule(state, candidate.id);
  assert.ok(destinations.length > 0);
  const topDest = destinations[0];

  const terms = getDefaultLoanOfferTerms(state, candidate, 'out', 'simples', topDest.club.id);
  assert.equal(terms.wageSharePct, topDest.suggestedWageSharePct);

  const evaluation = evaluateLoanProposal({
    state,
    playerId: candidate.id,
    targetClubId: topDest.club.id,
    direction: 'out',
    terms,
  });
  assert.ok(typeof evaluation.accepted === 'boolean');
  assert.ok(typeof evaluation.reason === 'string' && evaluation.reason.length > 0);
  assert.ok(typeof evaluation.relationshipLabel === 'string' && evaluation.relationshipLabel.length > 0);
});

test('5. Ausência de ciclos de importação envolvendo loanEligibility.ts', () => {
  const root = path.resolve(process.cwd(), 'src/engine');
  const entry = path.normalize(path.join(root, 'loanEligibility.ts'));
  const ecosystem = path.normalize(path.join(root, 'footballEcosystemEngine.ts'));
  const loan = path.normalize(path.join(root, 'loanEngine.ts'));

  // Verifica que loanEligibility não alcança footballEcosystemEngine nem loanEngine nem a si mesma
  const visited = new Set<string>();
  const stack: string[] = [...parseLocalImports(entry)];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (visited.has(current)) continue;
    assert.notEqual(current, entry, 'Cycle detected back to loanEligibility.ts');
    assert.notEqual(current, ecosystem, 'loanEligibility.ts must not depend on footballEcosystemEngine.ts');
    assert.notEqual(current, loan, 'loanEligibility.ts must not depend on loanEngine.ts');
    visited.add(current);
    if (current.endsWith('.ts') || current.endsWith('.tsx')) {
      for (const next of parseLocalImports(current)) {
        if (!visited.has(next)) stack.push(next);
      }
    }
  }

  // Confirma que loanEngine importa loanEligibility diretamente e não via footballEcosystemEngine
  const loanSource = fs.readFileSync(loan, 'utf8');
  assert.match(loanSource, /from\s+['"]\.\/loanEligibility['"]/);
  assert.doesNotMatch(
    loanSource,
    /import\s+\{[^}]*getEligibleLoanDestinations[^}]*\}\s+from\s+['"]\.\/footballEcosystemEngine['"]/,
  );

  // Confirma que footballEcosystemEngine reexporta da fachada
  const ecoSource = fs.readFileSync(ecosystem, 'utf8');
  assert.match(ecoSource, /from\s+['"]\.\/loanEligibility['"]/);
  assert.match(ecoSource, /export\s+\{[^}]*getEligibleLoanDestinations[^}]*\}/);
});
