import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createNewGameState,
  advanceRoundAndSimulateOthers,
  startNextSeason,
} from './seasonEngine';
import { authorizeExecutiveAction, migrateGovernanceState, ORG_MEMBER_IDS } from './governanceEngine';
import {
  applyCEOSeasonPlan,
  approveAndStartStrategicProject,
  cancelStrategicProject,
  computeFinancialProjections,
  ensureFinancialGovernanceFields,
  evaluateInstitutionalObjectives,
  executeAuthorizedBudgetReallocation,
  executeAuthorizedYouthInvestment,
  executeRoutineMaintenance,
  getCEOSeasonPlanDefaults,
  proposeStrategicProject,
  submitProjectForApproval,
  updateFinancialPolicy,
  upsertInstitutionalObjective,
} from './financialGovernanceEngine';

describe('Etapa 3 — Finanças, Governança Institucional, Projetos e Objetivos', () => {
  it('1. Legacy save migration initializes financialPolicy and objectives without mutating club balances or owner personalWealth', () => {
    const fresh = createNewGameState('flamengo', undefined, { worldSeed: 7001 });
    const legacy = { ...fresh, governance: undefined };
    const clubBefore = legacy.clubs[legacy.userClubId];
    const personalBefore = legacy.owner.personalWealth;

    const migrated = ensureFinancialGovernanceFields(migrateGovernanceState(legacy));
    assert.ok(migrated.governance?.financialPolicy);
    assert.ok((migrated.governance?.objectives?.length ?? 0) >= 5);
    assert.equal(migrated.clubs[migrated.userClubId].balance, clubBefore.balance);
    assert.equal(migrated.clubs[migrated.userClubId].transferBudget, clubBefore.transferBudget);
    assert.equal(migrated.clubs[migrated.userClubId].wageBudget, clubBefore.wageBudget);
    assert.equal(migrated.owner.personalWealth, personalBefore);

    const migratedAgain = ensureFinancialGovernanceFields(migrateGovernanceState(migrated));
    assert.deepEqual(
      migratedAgain.governance?.financialPolicy,
      migrated.governance?.financialPolicy,
    );
  });

  it('2. Budget reallocation respects CEO limits & authorizeExecutiveAction, blocking without altering budgets', () => {
    const state = createNewGameState('flamengo', undefined, { worldSeed: 7002 });
    const club = state.clubs[state.userClubId];
    const limit = state.governance!.financialPolicy!.transferBudgetLimit;

    // Exceeds CEO limit without ceoApproved -> blocked, budgets untouched
    const blocked = executeAuthorizedBudgetReallocation(
      state,
      limit + 5_000_000,
      club.wageBudget,
      false,
    );
    assert.equal(blocked.ok, false);
    assert.equal(blocked.requiresCEOApproval, true);
    assert.equal(blocked.state.clubs[club.id].transferBudget, club.transferBudget);
    assert.equal(blocked.state.clubs[club.id].balance, club.balance);

    // With CEO approval -> authorized and policy updated
    const approved = executeAuthorizedBudgetReallocation(
      state,
      limit + 5_000_000,
      club.wageBudget,
      true,
    );
    assert.equal(approved.ok, true);
    assert.equal(approved.state.clubs[club.id].transferBudget, limit + 5_000_000);
  });

  it('3. Financial projections differentiate realized vs projected values from real GameState data', () => {
    const state = createNewGameState('flamengo', undefined, { worldSeed: 7003 });
    const report = computeFinancialProjections(state);
    const club = state.clubs[state.userClubId];

    assert.equal(report.currentBalance, club.balance);
    assert.ok(report.weeklyRecurringRevenue > 0);
    assert.ok(report.weeklyWageBill > 0);
    assert.ok(report.weeklyOperationalCosts > 0);
    assert.equal(
      report.weeklyProjectedNet,
      report.weeklyRecurringRevenue - report.weeklyWageBill - report.weeklyOperationalCosts,
    );
    assert.ok(Array.isArray(report.cfoAlerts));
  });

  it('4. Strategic project lifecycle charges ONCE on CEO approval, completes on schedule without double-charging, and routine maintenance skips CEO approval', () => {
    let state = createNewGameState('flamengo', undefined, { worldSeed: 7004 });
    const clubId = state.userClubId;
    const initialFacility = state.clubs[clubId].facilities.training;
    const initialBalance = state.clubs[clubId].balance;
    const projectCost = 600_000;

    // 1. Propose (no debit!)
    state = proposeStrategicProject(state, {
      id: 'proj_test_ct',
      name: 'Ampliação do CT',
      description: 'Expansão dos campos.',
      proposerName: state.owner.coach.name,
      proposerRole: 'Comissão Técnica',
      area: 'infraestrutura',
      estimatedCost: projectCost,
      durationRounds: 2,
      expectedBenefits: '+1 Nível CT',
      targetEffect: { kind: 'facility_upgrade', facilityKey: 'training' },
    });
    assert.equal(state.clubs[clubId].balance, initialBalance);
    assert.equal(state.governance?.projects?.[0].status, 'proposto');

    // 2. Submit for approval (no debit!)
    state = submitProjectForApproval(state, 'proj_test_ct');
    assert.equal(state.clubs[clubId].balance, initialBalance);
    assert.equal(state.governance?.projects?.[0].status, 'aguardando_aprovacao');

    // 3. Approve without ceoApproved -> blocked, no debit!
    const blockedAuth = approveAndStartStrategicProject(state, 'proj_test_ct', false);
    assert.equal(blockedAuth.ok, false);
    assert.equal(blockedAuth.requiresCEOApproval, true);
    assert.equal(blockedAuth.state.clubs[clubId].balance, initialBalance);

    // 4. CEO approves & starts execution -> debited ONCE
    const started = approveAndStartStrategicProject(state, 'proj_test_ct', true);
    assert.equal(started.ok, true);
    state = started.state;
    assert.equal(state.clubs[clubId].balance, initialBalance - projectCost);
    const activeProj = state.governance!.projects!.find((p) => p.id === 'proj_test_ct')!;
    assert.equal(activeProj.status, 'em_execucao');
    assert.equal(activeProj.chargedCost, projectCost);

    // Cannot approve twice
    const doubleApprove = approveAndStartStrategicProject(state, 'proj_test_ct', true);
    assert.equal(doubleApprove.ok, false);

    // Advance 2 rounds -> completes and upgrades facility without double-charging projectCost
    state = advanceRoundAndSimulateOthers(state);
    state = advanceRoundAndSimulateOthers(state);
    const completedProj = state.governance!.projects!.find((p) => p.id === 'proj_test_ct')!;
    assert.equal(completedProj.status, 'concluido');
    assert.equal(state.clubs[clubId].facilities.training, Math.min(5, initialFacility + 1));

    // Routine maintenance executes directly under CFO without CEO approval
    const maint = executeRoutineMaintenance(state, 'training');
    assert.equal(maint.ok, true);
    assert.equal(maint.requiresCEOApproval, false);

    // Cancel proposed project never debits
    let withCancel = proposeStrategicProject(maint.state, {
      id: 'proj_cancel_test',
      name: 'Projeto Cancelável',
      description: 'Teste.',
      proposerName: 'CFO',
      proposerRole: 'Finanças',
      area: 'comercial',
      estimatedCost: 500_000,
      durationRounds: 2,
      expectedBenefits: 'Receita',
      targetEffect: { kind: 'commercial_boost', sponsorWeeklyDelta: 10_000 },
    });
    const balBeforeCancel = withCancel.clubs[clubId].balance;
    withCancel = cancelStrategicProject(withCancel, 'proj_cancel_test');
    assert.equal(
      withCancel.governance?.projects?.find((p) => p.id === 'proj_cancel_test')?.status,
      'cancelado',
    );
    assert.equal(withCancel.clubs[clubId].balance, balBeforeCancel);
  });

  it('5. Youth extraordinary investment respects CEO youthBudgetCap & authorizeExecutiveAction, and CEO objectives track real metrics', () => {
    let state = createNewGameState('flamengo', undefined, { worldSeed: 7005 });
    state = updateFinancialPolicy(state, { youthBudgetCap: 300_000 }).state;

    // Extraordinary youth investment > youthBudgetCap without ceoApproved -> blocked
    const blockedYouth = executeAuthorizedYouthInvestment(
      state,
      'Expansão da Base',
      800_000,
      false,
    );
    assert.equal(blockedYouth.ok, false);
    assert.equal(blockedYouth.requiresCEOApproval, true);

    // Board advisor cannot approve infrastructure_investment directly
    const advisorCheck = authorizeExecutiveAction(state, {
      requesterMemberId: ORG_MEMBER_IDS.boardAdvisor,
      actionCategory: 'infrastructure_investment',
      financialValue: 100_000,
      description: 'Tentativa consultiva',
      source: 'domain',
    });
    assert.equal(advisorCheck.allowed, false);

    // CEO institutional objective with real balance metric
    const club = state.clubs[state.userClubId];
    state = upsertInstitutionalObjective(state, {
      id: 'obj_custom_cash',
      category: 'financeiro',
      title: 'Manter caixa acima de R$ 1M',
      description: 'Meta real de liquidez.',
      metricKey: 'club_balance',
      targetValue: 1_000_000,
      unit: 'dinheiro',
      lowerIsBetter: false,
    });
    const obj = state.governance!.objectives!.find((o) => o.id === 'obj_custom_cash')!;
    assert.equal(obj.currentValue, club.balance);
    assert.equal(obj.status, club.balance >= 1_000_000 ? 'atingido' : 'em_andamento');
    assert.ok((obj.counselorNote || '').length > 0);
  });

  it('6. CEO season planning sets budgets and goals, emits milestone news on hit/miss, and resets requirement each new season', () => {
    let state = createNewGameState('flamengo', undefined, {
      worldSeed: 7006,
      ownerName: 'Rafael Dornela',
    });
    assert.equal(state.governance?.seasonPlanCompletedSeason, undefined);

    const defaults = getCEOSeasonPlanDefaults(state);
    assert.ok(defaults.totalBudgetPool > 0);
    assert.ok(defaults.objectives.length >= 4);

    const chosenTransfer = 12_500_000;
    const chosenWage = 950_000;
    const chosenReserve = 3_000_000;
    const startBalance = state.clubs[state.userClubId].balance;

    state = applyCEOSeasonPlan(state, {
      transferBudget: chosenTransfer,
      wageBudget: chosenWage,
      minCashReserve: chosenReserve,
      objectives: [
        {
          id: 'obj_esp_s1',
          category: 'esportivo',
          title: 'Conquistar o título da Série A',
          description: 'Meta escolhida pelo CEO.',
          metricKey: 'league_position',
          targetValue: 1,
          unit: 'posicao',
          lowerIsBetter: true,
        },
        {
          id: 'obj_fin_s1',
          category: 'financeiro',
          title: 'Fechar com caixa forte',
          description: 'Meta de caixa.',
          metricKey: 'club_balance',
          targetValue: startBalance + 5_000_000,
          unit: 'dinheiro',
          lowerIsBetter: false,
        },
      ],
    });

    assert.equal(state.clubs[state.userClubId].transferBudget, chosenTransfer);
    assert.equal(state.clubs[state.userClubId].wageBudget, chosenWage);
    assert.equal(state.governance?.financialPolicy?.minCashReserve, chosenReserve);
    assert.equal(state.governance?.seasonPlanCompletedSeason, 1);
    assert.equal(
      state.governance?.objectives?.filter((o) => o.season === 1).length,
      2,
    );
    assert.ok(state.newsFeed.some((n) => n.id === 'news_ceo_plan_s1'));

    // Simulate reaching the financial target on round 5 -> milestone news emitted once
    const reachedState = {
      ...state,
      currentRound: 5,
      clubs: {
        ...state.clubs,
        [state.userClubId]: {
          ...state.clubs[state.userClubId],
          balance: startBalance + 6_000_000,
        },
      },
    };
    const afterHit = evaluateInstitutionalObjectives(reachedState, { emitMilestoneNews: true });
    assert.ok(afterHit.newsFeed.some((n) => n.id === 'news_obj_hit_obj_fin_s1_s1'));

    // Next season keeps seasonPlanCompletedSeason at 1 (< 2) so CEO must set Season 2 goals & budgets
    const nextSeason = startNextSeason(afterHit);
    assert.equal(nextSeason.season, 2);
    assert.ok((nextSeason.governance?.seasonPlanCompletedSeason ?? 0) < nextSeason.season);
  });
});
