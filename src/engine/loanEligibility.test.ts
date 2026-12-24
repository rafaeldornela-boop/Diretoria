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
import {
  MAX_PROFESSIONAL_SQUAD_FOR_LOAN,
  MIN_PROFESSIONAL_SQUAD_SIZE,
} from './squadMinimumRule';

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

test('2. Determinismo e casos de borda alinhados à regra de elenco mínimo (32) e teto de empréstimo (38)', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 1234 });
  const userClubId = state.userClubId;
  const squad = Object.values(state.players)
    .filter((p) => p.clubId === userClubId && isSeniorSquadPlayer(p))
    .sort((a, b) => a.id.localeCompare(b.id));
  const outfield = squad.filter((p) => p.position !== 'GOL').slice(0, 6);
  const targetPlayer = outfield[1];

  // Clube com exatamente 32 profissionais NÃO pode emprestar para fora
  assert.equal(squad.length, MIN_PROFESSIONAL_SQUAD_SIZE);
  assert.equal(getEligibleFromModule(state, targetPlayer.id).length, 0);

  // Com 33 profissionais, múltiplos destinos tornam-se elegíveis de forma determinística
  const surplusState = structuredClone(state);
  surplusState.players['depth_extra_elig_1'] = {
    ...outfield[2],
    id: 'depth_extra_elig_1',
    clubId: userClubId,
    activeLoan: null,
    activeInjury: null,
  };
  const firstRun = getEligibleFromModule(surplusState, targetPlayer.id);
  const secondRun = getEligibleFromModule(surplusState, targetPlayer.id);
  assert.ok(firstRun.length > 0, 'Expected at least one eligible destination club');
  const firstHash = crypto.createHash('sha256').update(JSON.stringify(firstRun)).digest('hex');
  const secondHash = crypto.createHash('sha256').update(JSON.stringify(secondRun)).digest('hex');
  assert.equal(firstHash, secondHash);

  const missing = getEligibleFromModule(surplusState, 'nonexistent-player-id');
  assert.equal(missing.length, 0);

  // Caso de borda: jogador já emprestado
  const loanedState = structuredClone(surplusState);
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
  assert.equal(getEligibleFromModule(loanedState, loanedTarget.id).length, 0);

  // Caso de borda: limite de elenco do destino >= MAX_PROFESSIONAL_SQUAD_FOR_LOAN (38)
  const capState = structuredClone(surplusState);
  const firstDestId = firstRun[0].club.id;
  let i = 0;
  while (
    Object.values(capState.players).filter(
      (p) => p.clubId === firstDestId && isSeniorSquadPlayer(p),
    ).length < MAX_PROFESSIONAL_SQUAD_FOR_LOAN
  ) {
    const id = 'dummy_cap_' + i++;
    capState.players[id] = { ...targetPlayer, id, clubId: firstDestId };
    if (i > 50) break;
  }
  const afterCap = getEligibleFromModule(capState, targetPlayer.id);
  assert.equal(firstRun.some((d) => d.club.id === firstDestId), true);
  assert.equal(afterCap.some((d) => d.club.id === firstDestId), false);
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
  const base = createNewGameState('flamengo', undefined, { worldSeed: 1234 });
  const outfield = Object.values(base.players)
    .filter((p) => p.clubId === base.userClubId && isSeniorSquadPlayer(p) && p.position !== 'GOL')
    .sort((a, b) => a.id.localeCompare(b.id));
  const candidate = outfield[0];
  assert.ok(candidate);

  // Com elenco no mínimo (32), não há destinos de saída; com 33, integração flui normalmente
  assert.equal(getEligibleFromModule(base, candidate.id).length, 0);

  const state = structuredClone(base);
  state.players['depth_extra_elig_t4'] = {
    ...outfield[1],
    id: 'depth_extra_elig_t4',
    clubId: base.userClubId,
    activeLoan: null,
    activeInjury: null,
  };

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
