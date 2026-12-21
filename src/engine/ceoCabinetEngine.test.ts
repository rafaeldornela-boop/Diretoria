import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState, advanceRoundAndSimulateOthers } from './seasonEngine';
import { buildCEOCabinetData, getBlockingUrgentCEODecisions } from './ceoCabinetEngine';
import { resolveExecutiveProposal } from './hometownEngine';
import {
  approveAndStartStrategicProject,
  ensureFinancialGovernanceFields,
  proposeStrategicProject,
  requestGovernanceAdjustment,
  updateFinancialPolicy,
} from './financialGovernanceEngine';
import { COACH_CONTACT_ID } from './presidentConversationEngine';
import { migrateGovernanceState } from './governanceEngine';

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

  it('5. Coach report uses canonical COACH_CONTACT_ID (head_coach) for conversation lookup and UI contactId', () => {
    let state = createNewGameState('flamengo', undefined, { worldSeed: 8005 });
    const existingConv = state.staffAI!.conversations[COACH_CONTACT_ID];
    state = {
      ...state,
      staffAI: {
        ...state.staffAI!,
        conversations: {
          ...state.staffAI!.conversations,
          [COACH_CONTACT_ID]: {
            ...(existingConv || {
              version: 1,
              staffId: COACH_CONTACT_ID,
              personName: state.owner.coach.name,
              staffRole: 'Treinador Principal',
              compactedArchiveSummary: '',
              totalCompactedCount: 0,
              memories: [],
              lastInteractionSeason: state.season,
              lastInteractionRound: state.currentRound,
            }),
            recentTranscript: [
              {
                id: 'msg_coach_1',
                sender: 'staff',
                senderName: state.owner.coach.name,
                text: 'Elenco precisa de intensidade na marcação alta.',
                round: state.currentRound,
                season: state.season,
              },
            ],
          },
        },
      },
    };

    const cabinet = buildCEOCabinetData(state);
    const coachReport = cabinet.staffReports.find((r) => r.specialty === 'esportivo');
    assert.ok(coachReport);
    assert.equal(coachReport.conversationContactId, COACH_CONTACT_ID);
    assert.equal(COACH_CONTACT_ID, 'head_coach');
    assert.ok(coachReport.reportSummary.includes('marcação alta'));
  });

  it('6. Market decisions include multiple incoming offers, counter-offers, open negotiations, and loan options when CEO-gated, while excluding delegated operations', () => {
    let state = createNewGameState('flamengo', undefined, { worldSeed: 8006 });
    state = migrateGovernanceState(state);
    const userPlayers = Object.values(state.players).filter((p) => p.clubId === state.userClubId);
    const sellPlayer1 = userPlayers[0];
    const sellPlayer2 = userPlayers[1];
    const otherPlayerId = Object.keys(state.players).find(
      (id) => state.players[id].clubId !== state.userClubId,
    )!;
    const otherClubId = Object.keys(state.clubs).find((id) => id !== state.userClubId)!;
    const otherClub = state.clubs[otherClubId];

    // 1. CEO-gated signing & sale policies
    state = {
      ...state,
      governance: {
        ...state.governance!,
        policies: {
          ...state.governance!.policies,
          player_sale: {
            ...state.governance!.policies.player_sale,
            mode: 'approval_required',
          },
          player_signing: {
            ...state.governance!.policies.player_signing,
            mode: 'approval_required',
          },
        },
      },
      autonomousMarket: {
        ...state.autonomousMarket!,
        incomingOffers: [
          {
            id: 'inc_1',
            kind: 'transferencia',
            playerId: sellPlayer1.id,
            playerName: sellPlayer1.name,
            playerPosition: sellPlayer1.position,
            buyingClubId: otherClubId,
            buyingClubName: otherClub.name,
            buyingClubShortName: otherClub.shortName,
            season: state.season,
            round: state.currentRound,
            expiresRound: state.currentRound + 2,
            status: 'pendente',
            rationale: 'Proposta oficial pelo titular.',
            upfrontFee: 5_000_000,
            installmentsTotal: 0,
            installmentSeasons: 1,
            performanceAddOns: 0,
            sellOnPct: 10,
            offeredWage: 70_000,
            contractYears: 3,
            counterCount: 0,
            maxTotalValue: 6_000_000,
          },
          {
            id: 'inc_2',
            kind: 'transferencia',
            playerId: sellPlayer2.id,
            playerName: sellPlayer2.name,
            playerPosition: sellPlayer2.position,
            buyingClubId: otherClubId,
            buyingClubName: otherClub.name,
            buyingClubShortName: otherClub.shortName,
            season: state.season,
            round: state.currentRound,
            expiresRound: state.currentRound + 2,
            status: 'contraproposta',
            rationale: 'Contraproposta em aberto.',
            upfrontFee: 3_500_000,
            installmentsTotal: 0,
            installmentSeasons: 1,
            performanceAddOns: 0,
            sellOnPct: 0,
            offeredWage: 50_000,
            contractYears: 2,
            counterCount: 1,
            maxTotalValue: 4_500_000,
          },
        ],
      },
      negotiations: {
        ...state.negotiations!,
        sessions: {
          ...state.negotiations!.sessions,
          neg_1: {
            id: 'neg_1',
            playerId: otherPlayerId,
            sellingClubId: otherClubId,
            agentId: 'agent_1',
            isFreeAgent: false,
            stage: 'clube',
            startedSeason: state.season,
            startedRound: state.currentRound,
            lastUpdatedSeason: state.season,
            lastUpdatedRound: state.currentRound,
            clubAttempts: 1,
            personalAttempts: 0,
            clubSignal: 'proximo_acordo',
            personalSignal: 'considerando',
            clubReaction: 'Analisando termos.',
            playerReaction: '',
            agentReaction: '',
            lastClubOffer: {
              upfrontFee: 4_000_000,
              installmentsTotal: 0,
              installmentSeasons: 1,
              performanceAddOns: 0,
              sellOnPct: 0,
              includedPlayerId: null,
            },
            clubCounterOffer: null,
            agreedClubOffer: null,
            lastPersonalOffer: null,
            personalCounterOffer: null,
            agreedPersonalOffer: null,
            history: [],
            hiddenLimits: {
              sellerMinNetValue: 3_500_000,
              sellerTargetValue: 4_500_000,
              sellerMaxInstallmentShare: 0.4,
              sellerPrefersCash: true,
              sellerPatienceLeft: 4,
              sellerMaxPatience: 5,
              playerMinWage: 60_000,
              playerTargetWage: 80_000,
              playerMinSigningBonus: 100_000,
              playerMinRoleRank: 3,
              playerSportingInterest: 75,
              playerPatienceLeft: 4,
              playerMaxPatience: 5,
              agentMinCommission: 100_000,
              agentTargetCommission: 200_000,
              agentMinPackageValue: 3_500_000,
              agentPatienceLeft: 4,
            },
          },
        },
      },
    };

    const gatedCabinet = buildCEOCabinetData(state);
    const marketKeys = gatedCabinet.pendingDecisions.map((d) => d.dedupeKey);
    assert.ok(marketKeys.includes(`market_player:${sellPlayer1.id}:offer_inc_1`));
    assert.ok(marketKeys.includes(`market_player:${sellPlayer2.id}:offer_inc_2`));
    assert.ok(marketKeys.includes(`negotiation_player:${otherPlayerId}`));

    // 2. When delegated autonomously with high limits, those same operations stay OUT of CEO queue
    const delegatedState = {
      ...state,
      governance: {
        ...state.governance!,
        policies: {
          ...state.governance!.policies,
          player_sale: {
            ...state.governance!.policies.player_sale,
            mode: 'delegated_autonomous' as const,
            limits: { maxFinancialValue: 20_000_000 },
          },
          player_signing: {
            ...state.governance!.policies.player_signing,
            mode: 'delegated_autonomous' as const,
            limits: { maxFinancialValue: 20_000_000 },
          },
        },
      },
    };
    const delegatedCabinet = buildCEOCabinetData(delegatedState);
    const delegatedKeys = delegatedCabinet.pendingDecisions.map((d) => d.dedupeKey);
    assert.ok(!delegatedKeys.includes(`market_player:${sellPlayer1.id}:offer_inc_1`));
    assert.ok(!delegatedKeys.includes(`market_player:${sellPlayer2.id}:offer_inc_2`));
    assert.ok(!delegatedKeys.includes(`negotiation_player:${otherPlayerId}`));
  });

  it('7. requestGovernanceAdjustment records CEO adjustment in domain and returns awaiting project to proposto without approving/rejecting', () => {
    let state = createNewGameState('flamengo', undefined, { worldSeed: 8007 });
    state = proposeStrategicProject(state, {
      id: 'proj_adj_1',
      name: 'Centro de Recuperação',
      description: 'Fisioterapia avançada.',
      proposerName: 'CFO',
      proposerRole: 'Diretoria Financeira',
      area: 'infraestrutura',
      estimatedCost: 600_000,
      durationRounds: 2,
      expectedBenefits: 'Recuperação mais rápida.',
      targetEffect: { kind: 'facility_upgrade', facilityKey: 'training' },
      submitImmediately: true,
    });
    const balanceBefore = state.clubs[state.userClubId].balance;
    const decisionsBefore = state.governance?.recentCEODecisions.length ?? 0;

    state = requestGovernanceAdjustment(state, {
      title: 'Centro de Recuperação',
      category: 'infrastructure_investment',
      projectId: 'proj_adj_1',
      requestedBy: 'CFO',
      financialImpact: 600_000,
      note: 'Reduzir custo inicial em 20%.',
    });

    const project = state.governance?.projects?.find((p) => p.id === 'proj_adj_1');
    assert.ok(project);
    assert.equal(project.status, 'proposto');
    assert.ok(project.cfoViabilityNote?.includes('[Ajuste CEO]'));
    assert.equal(state.clubs[state.userClubId].balance, balanceBefore);
    assert.equal((state.governance?.recentCEODecisions.length ?? 0), decisionsBefore + 1);
  });

  it('8. resolveExecutiveProposal keeps proposal pending and preserves balance when club balance is insufficient', () => {
    let state = createNewGameState('flamengo', undefined, { worldSeed: 8008 });
    const clubId = state.userClubId;
    state = {
      ...state,
      clubs: {
        ...state.clubs,
        [clubId]: { ...state.clubs[clubId], balance: 50_000 },
      },
      proposals: [
        {
          id: 'prop_expensive',
          round: state.currentRound,
          type: 'city_event',
          title: 'Ampliação do Estádio',
          description: 'Nova arquibancada.',
          senderName: 'Engenharia',
          senderRole: 'Infraestrutura',
          cost: 2_000_000,
          status: 'pendente',
        },
      ],
    };

    const next = resolveExecutiveProposal(state, 'prop_expensive', true);
    assert.equal(next.clubs[clubId].balance, 50_000);
    assert.equal(next.proposals.find((p) => p.id === 'prop_expensive')?.status, 'pendente');
  });

  it('9. Reports use physical wear wording for low fitness, relative club criteria for expiring contracts, and include upcoming weeks in agenda', () => {
    let state = createNewGameState('flamengo', undefined, { worldSeed: 8009 });
    const userClub = state.clubs[state.userClubId];
    const starterIds = userClub.tactics.starterIds.slice(0, 3);
    const updatedPlayers = { ...state.players };
    for (const id of starterIds) {
      if (updatedPlayers[id]) {
        updatedPlayers[id] = {
          ...updatedPlayers[id],
          overall: 68, // below old hardcoded 72 threshold, but is a starter
          contractYears: 1,
          fitness: 55,
        };
      }
    }

    state = {
      ...state,
      players: updatedPlayers,
    };

    const cabinet = buildCEOCabinetData(state);
    assert.ok(cabinet.snapshot.squad.lowFitnessCount >= 3);
    assert.ok(!cabinet.snapshot.squad.summary.toLowerCase().includes('departamento médico'));
    assert.ok(cabinet.snapshot.squad.summary.toLowerCase().includes('desgaste físico'));
    assert.ok(cabinet.agendaItems.some((item) => item.id === 'exp_contracts'));
    assert.ok(cabinet.agendaItems.some((item) => item.id.startsWith('fx_upc_')));
  });

  it('10. Etapa 5 end-to-end integration: legacy save migration, CEO adjustment persistence across refreshes, round progression without double charge, and season rollover objectives', () => {
    const fresh = createNewGameState('flamengo', undefined, { worldSeed: 8010 });
    const clubId = fresh.userClubId;
    const personalWealthBefore = fresh.owner.personalWealth;

    // 1. Legacy save without governance migrates cleanly and preserves personalWealth
    let state = ensureFinancialGovernanceFields(migrateGovernanceState({ ...fresh, governance: undefined }));
    assert.equal(state.owner.personalWealth, personalWealthBefore);

    // 2. Propose project, request CEO adjustment, verify note survives ensureFinancialGovernanceFields & buildCEOCabinetData
    state = proposeStrategicProject(state, {
      id: 'proj_int_5',
      name: 'Centro de Fisiologia',
      description: 'Prevenção de lesões e desgaste.',
      proposerName: 'CFO',
      proposerRole: 'Diretoria Financeira',
      area: 'infraestrutura',
      estimatedCost: 500_000,
      durationRounds: 2,
      expectedBenefits: '+1 Nível CT',
      targetEffect: { kind: 'facility_upgrade', facilityKey: 'training' },
      submitImmediately: true,
    });
    state = requestGovernanceAdjustment(state, {
      title: 'Centro de Fisiologia',
      category: 'infrastructure_investment',
      projectId: 'proj_int_5',
      requestedBy: 'CFO',
      financialImpact: 500_000,
      note: 'Priorizar entrega em 2 semanas.',
    });
    state = ensureFinancialGovernanceFields(state);
    const cabAfterAdj = buildCEOCabinetData(state);
    const adjProject = cabAfterAdj.activeProjects.find((p) => p.id === 'proj_int_5');
    assert.ok(adjProject);
    assert.equal(adjProject.status, 'proposto');
    assert.ok(adjProject.cfoViabilityNote?.includes('[Ajuste CEO]: Priorizar entrega em 2 semanas.'));

    // 3. Approve project once, advance 2 rounds, verify completion without double-charging
    const balanceBeforeApprove = state.clubs[clubId].balance;
    const approved = approveAndStartStrategicProject(state, 'proj_int_5', true);
    assert.equal(approved.ok, true);
    state = approved.state;
    assert.equal(state.clubs[clubId].balance, balanceBeforeApprove - 500_000);

    state = advanceRoundAndSimulateOthers(state);
    state = advanceRoundAndSimulateOthers(state);
    const completedProj = state.governance?.projects?.find((p) => p.id === 'proj_int_5');
    assert.ok(completedProj);
    assert.equal(completedProj.status, 'concluido');
    assert.equal(completedProj.chargedCost, 500_000);
    assert.ok((state.governance?.infrastructureBudgetSpentSeason ?? 0) >= 500_000);

    // 4. Season rollover generates next-season objectives, freezes previous-season objectives, and resets season spending counters
    const nextSeasonState = ensureFinancialGovernanceFields({
      ...state,
      season: state.season + 1,
      currentRound: 1,
    });
    assert.equal(nextSeasonState.governance?.infrastructureBudgetSpentSeason, 0);
    assert.equal(nextSeasonState.governance?.youthBudgetSpentSeason, 0);
    assert.ok(
      nextSeasonState.governance?.objectives?.some((o) => o.season === state.season + 1),
      'New season objectives should be generated on rollover',
    );
    const nextCab = buildCEOCabinetData(nextSeasonState);
    assert.ok(nextCab.objectives.every((o) => o.season === state.season + 1));
  });

  it('11. pending decisions are urgent and blocking only during their last week to choose', () => {
    let state = createNewGameState('flamengo', undefined, { worldSeed: 8011 });
    state = ensureFinancialGovernanceFields(state);
    const clubId = state.userClubId;

    // Pick a squad player for loan buy option check
    const loanedPlayer = Object.values(state.players).find(
      (p) => p.clubId === clubId && p.squadLevel !== 'youth',
    )!;

    const originClubId = Object.keys(state.clubs).find((id) => id !== clubId)!;
    const originClubName = state.clubs[originClubId].name;
    const loanClubName = state.clubs[clubId].name;
    state = {
      ...state,
      proposals: [],
      autonomousMarket: state.autonomousMarket
        ? { ...state.autonomousMarket, incomingOffers: [], agentPitches: [] }
        : state.autonomousMarket,
      behaviorSystem: state.behaviorSystem
        ? { ...state.behaviorSystem, pendingSituations: [] }
        : state.behaviorSystem,
      clubs: {
        ...state.clubs,
        [clubId]: {
          ...state.clubs[clubId],
          balance: 100_000, // triggers passive CFO alert_cash_reserve
        },
      },
      players: {
        ...state.players,
        [loanedPlayer.id]: {
          ...loanedPlayer,
          activeLoan: {
            id: 'loan_test_opt',
            originClubId,
            originClubName,
            loanClubId: clubId,
            loanClubName,
            type: 'opcao_compra',
            status: 'opcao_pendente',
            startSeason: state.season,
            startRound: 1,
            endSeason: state.season,
            endRound: state.totalRounds,
            wageSharePct: 1,
            loanFee: 0,
            buyFee: 500_000,
            optionDecision: 'pendente',
            optionDeadlineSeason: state.season,
            optionDeadlineRound: state.currentRound + 2,
          },
        },
      },
    };

    // Passive CFO critical alert and non-expiring loan option should NOT be urgent or block
    let cab = buildCEOCabinetData(state);
    assert.ok(cab.pendingDecisions.every((d) => d.priority !== 'urgente'));
    assert.equal(getBlockingUrgentCEODecisions(state).length, 0);

    // Add a proposal expiring next week (currentRound + 1) and a high-urgency situation expiring in +2 weeks
    state = {
      ...state,
      proposals: [
        {
          id: 'prop_next_week',
          npcId: 'npc_director',
          senderName: 'Diretor',
          senderRole: 'Diretor de Futebol',
          type: 'transfer_recommendation',
          title: 'Indicação ainda com prazo',
          description: 'Ainda há mais uma semana para responder.',
          cost: 500_000, // > 25% of balance
          round: state.currentRound,
          expiresRound: state.currentRound + 1,
          status: 'pendente',
        },
      ],
      behaviorSystem: state.behaviorSystem
        ? {
            ...state.behaviorSystem,
            pendingSituations: [
              {
                id: 'sit_not_last_week',
                targetType: 'player',
                entityId: loanedPlayer.id,
                entityName: loanedPlayer.name,
                entitySubtitle: 'Atleta',
                kind: 'reserva_insatisfeito',
                headline: 'Insatisfação mas ainda com prazo',
                summary: 'Atleta quer conversar mas ainda tem prazo.',
                urgency: 'alta',
                createdSeason: state.season,
                createdRound: state.currentRound,
                expiresRound: state.currentRound + 2,
                resolved: false,
              },
            ],
          }
        : state.behaviorSystem,
    };

    cab = buildCEOCabinetData(state);
    assert.equal(
      cab.pendingDecisions.find((d) => d.proposalId === 'prop_next_week')?.priority,
      'importante',
    );
    assert.equal(
      cab.pendingDecisions.find((d) => d.id === 'sit_sit_not_last_week')?.priority,
      'importante',
    );
    assert.equal(getBlockingUrgentCEODecisions(state).length, 0);

    // Add a proposal AND a situation whose deadline IS the current round (last week!)
    state = {
      ...state,
      proposals: [
        ...state.proposals,
        {
          id: 'prop_last_week',
          npcId: 'npc_director',
          senderName: 'Diretor',
          senderRole: 'Diretor de Futebol',
          type: 'coach_request',
          title: 'Renovação de convênio médico',
          description: 'Última semana para decidir.',
          cost: 1_000,
          round: state.currentRound,
          expiresRound: state.currentRound,
          status: 'pendente',
        },
      ],
      behaviorSystem: state.behaviorSystem
        ? {
            ...state.behaviorSystem,
            pendingSituations: [
              ...state.behaviorSystem.pendingSituations,
              {
                id: 'sit_last_week',
                targetType: 'player',
                entityId: loanedPlayer.id,
                entityName: loanedPlayer.name,
                entitySubtitle: 'Atleta',
                kind: 'reserva_insatisfeito',
                headline: 'Conversa no último prazo',
                summary: 'Última semana para responder ao atleta.',
                urgency: 'media',
                createdSeason: state.season,
                createdRound: state.currentRound - 2,
                expiresRound: state.currentRound,
                resolved: false,
              },
            ],
          }
        : state.behaviorSystem,
    };

    const blocking = getBlockingUrgentCEODecisions(state);
    assert.equal(blocking.length, 2);
    assert.ok(blocking.every((d) => d.priority === 'urgente' && d.isDeadlineExpiring === true));
    assert.ok(blocking.some((d) => d.proposalId === 'prop_last_week'));
    assert.ok(blocking.some((d) => d.id === 'sit_sit_last_week'));

    // Also verify opcao_pendente loan buy option becomes urgent & blocking in its last week
    state = {
      ...state,
      players: {
        ...state.players,
        [loanedPlayer.id]: {
          ...state.players[loanedPlayer.id],
          activeLoan: {
            ...state.players[loanedPlayer.id].activeLoan!,
            optionDeadlineRound: state.currentRound,
          },
        },
      },
    };
    assert.ok(
      getBlockingUrgentCEODecisions(state).some((d) => d.loanPlayerId === loanedPlayer.id),
    );

    // Resolving the last-week proposal removes it from blocking
    const resolvedState = resolveExecutiveProposal(state, 'prop_last_week', false);
    assert.ok(
      !getBlockingUrgentCEODecisions(resolvedState).some((d) => d.proposalId === 'prop_last_week'),
    );
  });

  it('12. Etapa 7.3B: CEO cabinet surfaces qualitative medical attention items, concern types, confidence, divergences, and non-leaking advisory recommendations', () => {
    const base = createNewGameState('flamengo', undefined, { worldSeed: 8012 });
    const club = base.clubs[base.userClubId];
    const starters = club.tactics.starterIds
      .map((id) => base.players[id])
      .filter(Boolean);
    assert.ok(starters.length >= 2);

    const injuredStarter = starters[0];
    const vulnerableStarter = starters[1];

    const state = {
      ...base,
      players: {
        ...base.players,
        [injuredStarter.id]: {
          ...injuredStarter,
          fitness: 66,
          activeInjury: {
            id: 'inj_cab_1',
            family: 'ligament_joint' as const,
            severity: 'incapacitating' as const,
            bodyArea: 'joelho',
            label: 'Entorse no joelho',
            origin: 'match' as const,
            startedSeason: base.season,
            startedRound: base.currentRound,
            initialRounds: 5,
            roundsRemaining: 4,
            recoveryProgress: 0.25,
            unavailableForMatch: true,
            aggravationRisk: 0.5,
          },
        },
        [vulnerableStarter.id]: {
          ...vulnerableStarter,
          fitness: 60,
          physicalProfile: {
            injuryProneness: 82,
            muscleRecovery: 28,
            impactResistance: 46,
            jointStability: 29,
          },
          injuryHistory: [
            {
              id: 'hist_cab_1',
              family: 'muscular' as const,
              severity: 'incapacitating' as const,
              bodyArea: 'posterior_coxa',
              label: 'Estiramento muscular',
              origin: 'training' as const,
              season: base.season,
              round: Math.max(1, base.currentRound - 2),
              roundsMissed: 2,
              clearedSeason: base.season,
              clearedRound: Math.max(1, base.currentRound - 1),
            },
          ],
        },
      },
      owner: {
        ...base.owner,
        coach: {
          ...base.owner.coach,
          competencies: { perception: 44, judgment: 45, execution: 62 },
          personalityTraits: { riskAppetite: 85, patience: 35, adaptability: 45, demandingness: 84 },
        },
      },
    };

    const beforeState = JSON.stringify({
      tactics: state.clubs[state.userClubId].tactics,
      inj: state.players[injuredStarter.id].activeInjury,
      fit: state.players[vulnerableStarter.id].fitness,
    });

    const cabinet = buildCEOCabinetData(state);
    const overview = cabinet.snapshot.squad.medicalOverview;
    const coachReport = cabinet.staffReports.find((r) => r.id === 'rep_coach')!;

    assert.equal(overview.advisoryOnly, true);
    assert.ok(overview.confirmedInjuriesCount >= 1);
    assert.ok(overview.attentionPlayers.length >= 1);

    const injItem = overview.attentionPlayers.find((i) => i.playerId === injuredStarter.id);
    assert.ok(injItem, 'Confirmed injured starter must appear in CEO medicalOverview');
    assert.equal(injItem.concernType, 'lesao_confirmada');
    assert.equal(injItem.isConfirmedFact, true);
    assert.ok(injItem.estimatedReturnLabel && /Retorno estimado/i.test(injItem.estimatedReturnLabel));
    assert.ok(['baixa', 'media', 'alta'].includes(injItem.medicalConfidence));
    assert.equal(injItem.advisoryOnly, true);

    assert.ok(coachReport);
    assert.ok(coachReport.headline.includes('lesão'));
    assert.ok(
      coachReport.recommendation.includes(injuredStarter.name) ||
        coachReport.recommendation.includes(vulnerableStarter.name),
      `Coach recommendation should name priority players instead of generic lowFitnessCount advice: ${coachReport.recommendation}`,
    );

    // Zero leakage of hidden physicalProfile attributes
    const serialized = JSON.stringify({ overview, coachReport });
    for (const forbidden of [
      'physicalProfile',
      'injuryProneness',
      'muscleRecovery',
      'impactResistance',
      'jointStability',
    ]) {
      assert.equal(serialized.includes(forbidden), false, `Must not leak ${forbidden}`);
    }

    // Zero automatic state mutation
    assert.equal(
      JSON.stringify({
        tactics: state.clubs[state.userClubId].tactics,
        inj: state.players[injuredStarter.id].activeInjury,
        fit: state.players[vulnerableStarter.id].fitness,
      }),
      beforeState,
    );

    // Legacy save compatibility (without Preparador Físico, physicalProfile, or coach competencies)
    const legacyState = {
      ...base,
      owner: {
        ...base.owner,
        staff: base.owner.staff.filter((e) => e.role !== 'Preparador Físico' && e.id !== 'staff_fitness'),
        coach: {
          ...base.owner.coach,
          competencies: undefined,
          personalityTraits: undefined,
        },
      },
      players: Object.fromEntries(
        Object.entries(base.players).map(([id, p]) => [
          id,
          p.clubId === base.userClubId
            ? { ...p, physicalProfile: undefined, activeInjury: undefined, injuryHistory: undefined }
            : p,
        ]),
      ),
    };
    const legacyCabinet = buildCEOCabinetData(legacyState);
    assert.equal(legacyCabinet.snapshot.squad.medicalOverview.advisoryOnly, true);
  });
});
