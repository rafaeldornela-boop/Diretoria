import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState } from './seasonEngine';
import { buildCEOCabinetData } from './ceoCabinetEngine';
import { resolveExecutiveProposal } from './hometownEngine';
import {
  approveAndStartStrategicProject,
  proposeStrategicProject,
  updateFinancialPolicy,
} from './financialGovernanceEngine';

describe('Etapa 4 — Gabinete do CEO (Agregação, Priorização, Autonomia e Ações)', () => {
  it('1. Builds complete 5-area CEO cabinet from real GameState without inventing data or failing on legacy saves', () => {
    const fresh = createNewGameState('flamengo', undefined, { worldSeed: 8001 });
    const legacy = { ...fresh, governance: undefined };

    const cabinet = buildCEOCabinetData(legacy);
    assert.equal(cabinet.snapshot.financial.balance, legacy.clubs[legacy.userClubId].balance);
    assert.equal(cabinet.staffReports.length, 5);
    assert.ok(cabinet.objectives.length >= 5);
    assert.ok(cabinet.delegatedAutonomySummary.length >= 4);
  });

  it('2. Pending decisions include proposals and awaiting projects, deduplicate identical alerts, and exclude delegated routine ops', () => {
    let state = createNewGameState('flamengo', undefined, { worldSeed: 8002 });
    const club = state.clubs[state.userClubId];

    // Add a strategic project awaiting CEO approval
    state = proposeStrategicProject(state, {
      id: 'proj_cab_1',
      name: 'Expansão do CT Principal',
      description: 'Ampliação dos campos.',
      proposerName: state.owner.coach.name,
      proposerRole: 'Comissão Técnica',
      area: 'infraestrutura',
      estimatedCost: 500_000,
      durationRounds: 2,
      expectedBenefits: '+1 Nível CT',
      targetEffect: { kind: 'facility_upgrade', facilityKey: 'training' },
      submitImmediately: true,
    });

    // Trigger a critical CFO alert (minCashReserve > balance)
    state = updateFinancialPolicy(state, { minCashReserve: club.balance + 1_000_000 }).state;

    const cabinet = buildCEOCabinetData(state);
    const dedupeKeys = cabinet.pendingDecisions.map((d) => d.dedupeKey);
    assert.equal(new Set(dedupeKeys).size, dedupeKeys.length, 'No duplicate pending decisions');
    assert.ok(dedupeKeys.includes('project:proj_cab_1'));
    assert.ok(dedupeKeys.includes('cfo_alert:alert_cash_reserve'));

    // Delegated routine training/youth development should NOT appear as pending CEO decisions
    assert.ok(
      !cabinet.pendingDecisions.some((d) => d.title.toLowerCase().includes('manutenção rotineira')),
    );
  });

  it('3. Approving or rejecting proposals and projects in the cabinet produces real domain effects', () => {
    let state = createNewGameState('flamengo', undefined, { worldSeed: 8003 });
    const clubId = state.userClubId;
    const balanceBefore = state.clubs[clubId].balance;

    // Propose and approve a strategic project
    state = proposeStrategicProject(state, {
      id: 'proj_cab_exec',
      name: 'Modernização Análise Tática',
      description: 'Dados e vídeo.',
      proposerName: 'Diretor de Futebol',
      proposerRole: 'Diretoria de Futebol',
      area: 'infraestrutura',
      estimatedCost: 400_000,
      durationRounds: 2,
      expectedBenefits: '+1 Análise',
      targetEffect: { kind: 'facility_upgrade', facilityKey: 'analytics' },
      submitImmediately: true,
    });

    const approved = approveAndStartStrategicProject(state, 'proj_cab_exec', true);
    assert.equal(approved.ok, true);
    state = approved.state;
    assert.equal(state.clubs[clubId].balance, balanceBefore - 400_000);

    // Rejecting an existing executive proposal removes it from pending decisions
    if (state.proposals.length > 0) {
      const propId = state.proposals[0].id;
      const afterReject = resolveExecutiveProposal(state, propId, false);
      const cabAfter = buildCEOCabinetData(afterReject);
      assert.ok(!cabAfter.pendingDecisions.some((d) => d.proposalId === propId));
    }
  });

  it('4. Staff reports preserve distinct personalities, stances (alinhado/ressalva/divergente), and advisory-only counselor role', () => {
    let state = createNewGameState('flamengo', undefined, { worldSeed: 8004 });
    // Force critical financial policy breach so CFO reports divergent stance
    state = updateFinancialPolicy(state, {
      minCashReserve: state.clubs[state.userClubId].balance + 5_000_000,
    }).state;

    const cabinet = buildCEOCabinetData(state);
    const cfoReport = cabinet.staffReports.find((r) => r.specialty === 'financeiro');
    const advisorReport = cabinet.staffReports.find((r) => r.specialty === 'institucional');

    assert.ok(cfoReport);
    assert.equal(cfoReport.stance, 'divergente');
    assert.equal(cfoReport.priority, 'urgente');

    assert.ok(advisorReport);
    assert.ok(advisorReport.autonomyNote.toLowerCase().includes('consultivo'));
  });
});
