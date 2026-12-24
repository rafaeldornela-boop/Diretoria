import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createNewGameState,
  evaluateTransferOffer,
  executeTransfer,
  sellUserPlayer,
} from './seasonEngine';
import {
  adjustNegotiationRelationship,
  computeFinancialCommitmentSummary,
  getAgentForPlayer,
  getAgentRelationship,
  getClubRelationship,
  getClubRivalryLevel,
  getDefaultClubOffer,
  getDefaultPersonalOffer,
  getEligibleSwapPlayers,
  getPlayerRelationship,
  getRelationshipQualitativeStatus,
  isPlayerRefusingRenewalDueToPromise,
  migrateNegotiationState,
  openOrResumeNegotiation,
  processAnnualNegotiationCommitments,
  processRoundNegotiationConsequences,
  submitClubOffer,
  submitPersonalOffer,
} from './negotiationEngine';
import { computeClubEffectiveWeeklyWages } from './footballEcosystemEngine';
import { executePresidentConversation } from './presidentConversationEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';
import { MIN_PROFESSIONAL_SQUAD_SIZE } from './squadMinimumRule';
import { ClubTransferOffer, GameState, PersonalContractOffer, Player } from '../types/game';

function ensureClubHasSurplus(state: GameState, clubId: string, tag: string): GameState {
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === clubId && isSeniorSquadPlayer(p),
  );
  if (squad.length > MIN_PROFESSIONAL_SQUAD_SIZE) return state;
  const template = squad.find((p) => p.position !== 'GOL') || squad[0];
  return {
    ...state,
    players: {
      ...state.players,
      [`neg_depth_${tag}_${clubId}`]: {
        ...template,
        id: `neg_depth_${tag}_${clubId}`,
        name: 'Reserva Negociação',
        clubId,
        activeLoan: null,
        activeInjury: null,
        overall: Math.max(50, template.overall - 8),
      },
    },
  };
}

function createRichState(clubId = 'flamengo', seed = 202604): GameState {
  const base = createNewGameState(clubId, undefined, { worldSeed: seed });
  const user = base.clubs[base.userClubId];
  return {
    ...base,
    clubs: {
      ...base.clubs,
      [user.id]: {
        ...user,
        balance: 250_000_000,
        transferBudget: 180_000_000,
        wageBudget: 12_000_000,
      },
    },
  };
}

function findContractedTarget(
  state: GameState,
  predicate?: (p: Player) => boolean,
): Player {
  const target = Object.values(state.players).find(
    (p) =>
      p.clubId !== null &&
      p.clubId !== state.userClubId &&
      isSeniorSquadPlayer(p) &&
      !p.activeLoan &&
      p.marketValue >= 2_000_000 &&
      p.marketValue <= 35_000_000 &&
      (!predicate || predicate(p)),
  );
  assert.ok(target, 'Deve existir um jogador com contrato elegível no universo');
  return target;
}

function findFreeAgentTarget(state: GameState): Player {
  const target = Object.values(state.players).find(
    (p) =>
      p.clubId === null &&
      isSeniorSquadPlayer(p) &&
      !p.activeLoan &&
      p.careerStatus !== 'retired',
  );
  assert.ok(target, 'Deve existir um jogador livre elegível no universo');
  return target;
}

function markUserFixturePlayed(state: GameState, round: number): GameState {
  let matched = false;
  const fixtures = state.fixtures.map((f) => {
    if (
      !matched &&
      f.round === round &&
      (f.homeClubId === state.userClubId || f.awayClubId === state.userClubId)
    ) {
      matched = true;
      return { ...f, played: true, homeGoals: 2, awayGoals: 1 };
    }
    return f;
  });
  if (!matched) {
    const oppId = Object.keys(state.clubs).find((id) => id !== state.userClubId)!;
    fixtures.push({
      id: `test_fx_r${round}`,
      leagueId: state.clubs[state.userClubId].leagueId,
      round,
      homeClubId: state.userClubId,
      awayClubId: oppId,
      played: true,
      homeGoals: 2,
      awayGoals: 1,
      homeXg: 1.8,
      awayXg: 0.9,
    });
  }
  return { ...state, fixtures };
}

describe('Etapa 2: Motor Profissional de Negociações', () => {
  it('1. Influência dos três relacionamentos independentes (clube, jogador, agente) e rivalidade', () => {
    const state = createRichState('flamengo', 101);
    const fluminensePlayer = findContractedTarget(state, (p) => p.clubId === 'fluminense');
    const nonRivalPlayer = findContractedTarget(
      state,
      (p) => p.clubId !== 'fluminense' && p.clubId !== 'vasco' && p.clubId !== 'botafogo',
    );

    // Classic derby rivalry detected
    const rivalryScore = getClubRivalryLevel(
      state.clubs['flamengo'],
      state.clubs['fluminense'],
    );
    assert.ok(rivalryScore >= 2, 'Clássico Flamengo x Fluminense deve possuir alta rivalidade');

    // Qualitative labels map properly without exposing raw numeric values
    assert.equal(getRelationshipQualitativeStatus(85).label, 'Excelente');
    assert.equal(getRelationshipQualitativeStatus(65).label, 'Boa');
    assert.equal(getRelationshipQualitativeStatus(50).label, 'Neutra');
    assert.equal(getRelationshipQualitativeStatus(30).label, 'Desgastada');
    assert.equal(getRelationshipQualitativeStatus(10).label, 'Ruim');

    // Compare bad vs excellent 3-way relationships on the exact same player
    const agent = getAgentForPlayer(state, nonRivalPlayer);
    const badState = adjustNegotiationRelationship(
      adjustNegotiationRelationship(
        adjustNegotiationRelationship(state, 'club', nonRivalPlayer.clubId!, -40, { recentNote: 'Atrito anterior' }),
        'player',
        nonRivalPlayer.id,
        -35,
        { recentNote: 'Promessa anterior quebrada' },
      ),
      'agent',
      agent.id,
      -35,
      { recentNote: 'Conflito de comissão' },
    );
    const goodState = adjustNegotiationRelationship(
      adjustNegotiationRelationship(
        adjustNegotiationRelationship(state, 'club', nonRivalPlayer.clubId!, +40, { recentNote: 'Histórico positivo' }),
        'player',
        nonRivalPlayer.id,
        +35,
        { recentNote: 'Ótimo relacionamento' },
      ),
      'agent',
      agent.id,
      +35,
      { recentNote: 'Parceria sólida' },
    );

    const badOpen = openOrResumeNegotiation(badState, nonRivalPlayer.id);
    const goodOpen = openOrResumeNegotiation(goodState, nonRivalPlayer.id);
    assert.ok(badOpen.session && goodOpen.session);

    // Excellent relationship lowers seller floor, player wage floor, and agent expectations
    assert.ok(
      goodOpen.session.hiddenLimits.sellerMinNetValue <
        badOpen.session.hiddenLimits.sellerMinNetValue,
      'Relação excelente com clube vendedor deve reduzir o piso exigido',
    );
    assert.ok(
      goodOpen.session.hiddenLimits.playerMinWage <
        badOpen.session.hiddenLimits.playerMinWage,
      'Relação excelente com jogador deve melhorar a disposição salarial',
    );
    assert.ok(
      goodOpen.session.hiddenLimits.agentMinCommission <=
        badOpen.session.hiddenLimits.agentMinCommission,
      'Relação excelente com agente deve moderar exigência de comissão',
    );

    // Relationships do NOT alone guarantee acceptance of an absurdly low offer
    const absurdOffer: ClubTransferOffer = {
      upfrontFee: Math.round(nonRivalPlayer.marketValue * 0.25),
      installmentsTotal: 0,
      installmentSeasons: 1,
      performanceAddOns: 0,
      sellOnPct: 0,
      includedPlayerId: null,
    };
    const absurdRes = submitClubOffer(goodOpen.state, nonRivalPlayer.id, absurdOffer);
    assert.equal(
      absurdRes.accepted,
      false,
      'Relação excelente não deve aceitar proposta absurdamente abaixo do valor',
    );

    // Verify rivalry affects club relationship baseline
    const rivalRel = getClubRelationship(state, fluminensePlayer.clubId!);
    const neutralRel = getClubRelationship(state, nonRivalPlayer.clubId!);
    assert.ok(
      rivalRel.score < neutralRel.score,
      'Clube rival clássico deve iniciar com relacionamento mais frio',
    );
  });

  it('2. Negociação salarial: expectativas de jogador/agente e dinheiro alto sem função não garante aceite', () => {
    const baseState = createRichState('flamengo', 102);
    // Pick a high-overall external player who expects a major role
    const star = findContractedTarget(baseState, (p) => p.overall >= 76 && p.age <= 29);
    const state = ensureClubHasSurplus(baseState, star.clubId!, 't2');
    const opened = openOrResumeNegotiation(state, star.id);
    assert.ok(opened.session);

    // First close club stage
    const generousClubOffer: ClubTransferOffer = {
      upfrontFee: Math.round(opened.session.hiddenLimits.sellerTargetValue * 1.15),
      installmentsTotal: 0,
      installmentSeasons: 1,
      performanceAddOns: 0,
      sellOnPct: 0,
      includedPlayerId: null,
    };
    const clubRes = submitClubOffer(opened.state, star.id, generousClubOffer);
    assert.equal(clubRes.accepted, true);
    assert.equal(clubRes.session?.stage, 'pessoal');

    // Offer HUGE wage & luvas, but downgrade promised role to 'reserva' (violates player non-negotiable role)
    const limits = clubRes.session!.hiddenLimits;
    assert.ok(limits.playerMinRoleRank >= 3, 'Atleta relevante deve exigir função mínima acima de reserva');

    const moneyOnlyOffer: PersonalContractOffer = {
      ...getDefaultPersonalOffer(clubRes.state, star),
      weeklyWage: Math.round(limits.playerTargetWage * 1.9),
      signingBonus: Math.max(2_000_000, Math.round(limits.playerMinSigningBonus * 2.5)),
      agentCommission: Math.max(500_000, Math.round(limits.agentTargetCommission * 2)),
      promisedRole: 'reserva',
      squadImportance: 'Composição de Elenco',
      contractYears: 3,
    };
    const rejectedByRole = submitPersonalOffer(clubRes.state, star.id, moneyOnlyOffer);
    assert.equal(
      rejectedByRole.accepted,
      false,
      'Proposta financeiramente alta não deve garantir aceitação quando a função prometida viola expectativa esportiva',
    );
    assert.ok(
      rejectedByRole.session?.playerReaction.length! > 10,
      'Jogador deve reagir explicando a questão esportiva/função',
    );

    // Now offer proper role + fair wage + agent commission → accepted
    const fairOffer: PersonalContractOffer = {
      ...moneyOnlyOffer,
      weeklyWage: Math.round(limits.playerTargetWage * 1.08),
      promisedRole: 'titular_importante',
      squadImportance: 'Pilar do Elenco',
    };
    const acceptedRes = submitPersonalOffer(rejectedByRole.state, star.id, fairOffer);
    assert.equal(acceptedRes.accepted, true);
    assert.equal(acceptedRes.state.players[star.id].clubId, state.userClubId);
    assert.equal(acceptedRes.state.players[star.id].wage, fairOffer.weeklyWage);
  });

  it('3. Jogador livre: sem taxa de transferência, com luvas que NUNCA viram salário recorrente', () => {
    const state = createRichState('flamengo', 103);
    const freeAgent = findFreeAgentTarget(state);
    const balanceBefore = state.clubs[state.userClubId].balance;
    const weeklyPayrollBefore = computeClubEffectiveWeeklyWages(
      state.userClubId,
      state.players,
    ).totalWeeklyWages;

    const opened = openOrResumeNegotiation(state, freeAgent.id);
    assert.ok(opened.session);
    assert.equal(opened.session.isFreeAgent, true);
    assert.equal(opened.session.stage, 'pessoal', 'Jogador livre deve ir direto para negociação pessoal');
    assert.equal(opened.session.agreedClubOffer?.upfrontFee, 0);

    const limits = opened.session.hiddenLimits;
    const luvas = Math.max(800_000, Math.round(limits.playerMinSigningBonus * 1.4));
    const commission = Math.max(120_000, Math.round(limits.agentTargetCommission * 1.25));
    const weeklyWage = Math.round(limits.playerTargetWage * 1.12);

    const offer: PersonalContractOffer = {
      ...getDefaultPersonalOffer(opened.state, freeAgent),
      weeklyWage,
      signingBonus: luvas,
      agentCommission: commission,
      contractYears: 3,
      promisedRole: 'titular_regular',
      squadImportance: 'Peça Central',
    };

    const res = submitPersonalOffer(opened.state, freeAgent.id, offer);
    assert.equal(res.accepted, true, `Jogador livre deveria aceitar proposta compatível: ${res.error || res.session?.playerReaction}`);

    const signed = res.state.players[freeAgent.id];
    assert.equal(signed.clubId, state.userClubId);
    assert.equal(signed.wage, weeklyWage, 'Salário recorrente deve ser exatamente o weeklyWage (sem somar luvas)');
    assert.equal(signed.contract?.signingBonus, luvas);

    const weeklyPayrollAfter = computeClubEffectiveWeeklyWages(
      state.userClubId,
      res.state.players,
    ).totalWeeklyWages;
    assert.equal(
      weeklyPayrollAfter - weeklyPayrollBefore,
      weeklyWage,
      'Folha semanal deve crescer apenas pelo salário semanal, nunca pelas luvas',
    );

    const balanceAfter = res.state.clubs[state.userClubId].balance;
    assert.equal(
      balanceBefore - balanceAfter,
      luvas + commission,
      'Débito imediato de jogador livre deve ser apenas luvas + comissão (taxa de transferência = 0)',
    );

    const luvasRecords = res.state.finances.filter((r) => r.category === 'Luvas & Comissões');
    assert.ok(luvasRecords.length >= 1, 'Extrato financeiro deve registrar luvas e comissão em categoria dedicada');
    const luvasTotal = luvasRecords.reduce((sum, r) => sum + r.amount, 0);
    assert.equal(luvasTotal, -(luvas + commission));
  });

  it('4. Bônus por metas condicionais (jogos, gols/assistências, nota e títulos)', () => {
    const state = createRichState('flamengo', 104);
    const freeAgent = findFreeAgentTarget(state);
    const opened = openOrResumeNegotiation(state, freeAgent.id);
    assert.ok(opened.session);
    const limits = opened.session.hiddenLimits;

    const appBonus = 250_000;
    const gaBonus = 300_000;
    const perfBonus = 200_000;
    const titleBonus = 400_000;

    const offer: PersonalContractOffer = {
      ...getDefaultPersonalOffer(opened.state, freeAgent),
      weeklyWage: Math.round(limits.playerTargetWage * 1.15),
      signingBonus: Math.max(300_000, Math.round(limits.playerMinSigningBonus * 1.2)),
      agentCommission: Math.max(80_000, Math.round(limits.agentTargetCommission * 1.2)),
      appearanceBonus: appBonus,
      goalAssistBonus: gaBonus,
      performanceBonus: perfBonus,
      titleBonus,
      promisedRole: 'titular_regular',
      squadImportance: 'Peça Central',
    };
    const signedRes = submitPersonalOffer(opened.state, freeAgent.id, offer);
    assert.equal(signedRes.accepted, true);

    const createdBonuses = signedRes.state.negotiations!.activeBonuses.filter(
      (b) => b.playerId === freeAgent.id,
    );
    assert.equal(createdBonuses.length, 4, 'Todos os 4 bônus condicionais devem ser registrados');

    // Simulate player hitting appearance, G+A, and rating thresholds
    const p = signedRes.state.players[freeAgent.id];
    const withStats: GameState = {
      ...signedRes.state,
      players: {
        ...signedRes.state.players,
        [freeAgent.id]: {
          ...p,
          seasonStats: {
            ...p.seasonStats,
            matches: 20,
            goals: 12,
            assists: 6,
            ratingCount: 12,
            ratingSum: 12 * 7.5,
          },
        },
      },
    };

    const balanceBeforeBonuses = withStats.clubs[withStats.userClubId].balance;
    const afterRound = processRoundNegotiationConsequences(withStats, withStats.currentRound);
    const balanceAfterRoundBonuses = afterRound.clubs[afterRound.userClubId].balance;

    assert.equal(
      balanceBeforeBonuses - balanceAfterRoundBonuses,
      appBonus + gaBonus + perfBonus,
      'Bônus de jogos, gols/assistências e desempenho devem ser pagos ao atingir as metas',
    );
    const bonusRecords = afterRound.finances.filter((r) => r.category === 'Bônus Contratuais');
    assert.ok(bonusRecords.length >= 3, 'Extrato deve registrar os pagamentos em Bônus Contratuais');

    // League title bonus triggers at season transition
    const balanceBeforeTitle = afterRound.clubs[afterRound.userClubId].balance;
    const afterTitle = processAnnualNegotiationCommitments(afterRound, {
      finishedSeason: afterRound.season,
      nextSeason: afterRound.season + 1,
      userWonLeague: true,
      userPromoted: false,
    });
    assert.equal(
      balanceBeforeTitle - afterTitle.clubs[afterTitle.userClubId].balance,
      titleBonus,
      'Bônus por título coletivo deve ser pago ao conquistar a liga',
    );
  });

  it('5. Contrapropostas coerentes em ambas as etapas (clube e pessoal)', () => {
    const baseState = createRichState('flamengo', 105);
    const target = findContractedTarget(baseState, (p) => p.overall >= 72 && p.overall <= 80);
    const state = ensureClubHasSurplus(baseState, target.clubId!, 't5');
    const opened = openOrResumeNegotiation(state, target.id);
    assert.ok(opened.session);

    // Stage 1: send an offer moderately below seller minimum (~82% of min)
    const minNet = opened.session.hiddenLimits.sellerMinNetValue;
    const lowClubOffer: ClubTransferOffer = {
      upfrontFee: Math.round(minNet * 0.8),
      installmentsTotal: 0,
      installmentSeasons: 1,
      performanceAddOns: 0,
      sellOnPct: 0,
      includedPlayerId: null,
    };
    const clubTurn1 = submitClubOffer(opened.state, target.id, lowClubOffer);
    assert.equal(clubTurn1.accepted, false);
    assert.ok(clubTurn1.session?.clubCounterOffer, 'Clube vendedor deve enviar contraproposta coerente');
    assert.ok(
      clubTurn1.session!.clubCounterOffer!.upfrontFee +
        clubTurn1.session!.clubCounterOffer!.installmentsTotal >
        lowClubOffer.upfrontFee,
      'Contraproposta do clube deve ser superior à oferta insuficiente',
    );

    // Apply club counteroffer → should close club stage cleanly
    const clubTurn2 = submitClubOffer(
      clubTurn1.state,
      target.id,
      clubTurn1.session!.clubCounterOffer!,
    );
    assert.equal(clubTurn2.accepted, true, 'Aplicar a contraproposta do clube deve fechar o acordo entre clubes');
    assert.equal(clubTurn2.session?.stage, 'pessoal');

    // Stage 2: send a moderately low personal offer (~82% of player min wage)
    const pLimits = clubTurn2.session!.hiddenLimits;
    const lowPersonalOffer: PersonalContractOffer = {
      ...getDefaultPersonalOffer(clubTurn2.state, target),
      weeklyWage: Math.round(pLimits.playerMinWage * 0.82),
      signingBonus: Math.round(pLimits.playerMinSigningBonus * 0.5),
      agentCommission: Math.round(pLimits.agentMinCommission * 0.6),
      promisedRole: 'titular_importante',
      squadImportance: 'Pilar do Elenco',
    };
    const persTurn1 = submitPersonalOffer(clubTurn2.state, target.id, lowPersonalOffer);
    assert.equal(persTurn1.accepted, false);
    assert.ok(
      persTurn1.session?.personalCounterOffer,
      'Jogador e agente devem apresentar contraproposta coerente',
    );
    assert.ok(
      persTurn1.session!.personalCounterOffer!.weeklyWage > lowPersonalOffer.weeklyWage,
      'Contraproposta pessoal deve elevar o salário acima da oferta recusada',
    );

    // Apply personal counteroffer → should finalize signing
    const persTurn2 = submitPersonalOffer(
      persTurn1.state,
      target.id,
      persTurn1.session!.personalCounterOffer!,
    );
    assert.equal(persTurn2.accepted, true, 'Aplicar contraproposta pessoal deve concluir a contratação');
    assert.equal(persTurn2.state.players[target.id].clubId, state.userClubId);
  });

  it('6. Limites internos, tensão progressiva, desistência e cooldown', () => {
    const baseState = createRichState('flamengo', 106);
    const target = findContractedTarget(baseState);
    const state = ensureClubHasSurplus(baseState, target.clubId!, 't6');
    const clubRelBefore = getClubRelationship(state, target.clubId!).score;

    let current = state;
    const signalsSeen: string[] = [];
    const insultingOffer: ClubTransferOffer = {
      upfrontFee: Math.max(50_000, Math.round(target.marketValue * 0.2)),
      installmentsTotal: 0,
      installmentSeasons: 1,
      performanceAddOns: 0,
      sellOnPct: 0,
      includedPlayerId: null,
    };

    for (let i = 0; i < 6; i++) {
      const res = submitClubOffer(current, target.id, insultingOffer);
      current = res.state;
      if (res.session) {
        signalsSeen.push(res.session.clubSignal);
        if (res.session.stage === 'encerrada') break;
      } else {
        break;
      }
    }

    const finalSession = current.negotiations!.sessions[target.id];
    assert.equal(
      finalSession.stage,
      'encerrada',
      'Insistir em propostas ruins deve provocar desistência da outra parte',
    );
    assert.equal(finalSession.clubSignal, 'encerrada');
    assert.ok(
      signalsSeen.includes('muito_distante') || signalsSeen.includes('ultima_oportunidade'),
      'Sinais progressivos de tensão devem aparecer antes do encerramento',
    );

    const clubRelAfter = getClubRelationship(current, target.clubId!).score;
    assert.ok(
      clubRelAfter < clubRelBefore,
      'Insistir em propostas ofensivas deve deteriorar o relacionamento',
    );

    // Immediate reopen must be blocked by cooldown
    const blocked = openOrResumeNegotiation(current, target.id);
    assert.equal(blocked.session, null, 'Reabertura imediata após desistência deve respeitar cooldown');
    assert.ok(blocked.error && blocked.error.length > 5);
  });

  it('7. Negociação entre clubes separada: parcelamento, bônus, revenda, troca e não contratação automática', () => {
    const state = createRichState('flamengo', 107);
    const target = findContractedTarget(state, (p) => p.marketValue >= 5_000_000 && p.marketValue <= 25_000_000);
    const sellerClub = state.clubs[target.clubId!];
    const swapCandidates = getEligibleSwapPlayers(state, sellerClub);
    assert.ok(swapCandidates.length > 0, 'Clube do usuário deve ter atleta elegível para troca');
    const swapPlayer = swapCandidates[0];

    const opened = openOrResumeNegotiation(state, target.id);
    assert.ok(opened.session);
    const targetVal = opened.session.hiddenLimits.sellerTargetValue;

    const structuredOffer: ClubTransferOffer = {
      upfrontFee: Math.round(targetVal * 0.72),
      installmentsTotal: Math.round(targetVal * 0.45),
      installmentSeasons: 2,
      performanceAddOns: Math.round(targetVal * 0.12),
      sellOnPct: 15,
      includedPlayerId: swapPlayer.id,
    };

    const clubRes = submitClubOffer(opened.state, target.id, structuredOffer);
    assert.equal(clubRes.accepted, true, 'Proposta estruturada acima do piso deve ser aceita pelo clube');
    assert.equal(clubRes.session?.stage, 'pessoal');

    // CRITICAL: Club agreement does NOT automatically transfer the player!
    assert.equal(
      clubRes.state.players[target.id].clubId,
      sellerClub.id,
      'Acordo entre clubes NÃO pode transferir o jogador automaticamente antes dos termos pessoais',
    );
    assert.equal(
      clubRes.state.players[swapPlayer.id].clubId,
      state.userClubId,
      'Jogador envolvido na troca só se transfere após o acordo final com o alvo',
    );

    // Complete Stage 2
    const pLimits = clubRes.session!.hiddenLimits;
    const personalOffer: PersonalContractOffer = {
      ...getDefaultPersonalOffer(clubRes.state, target),
      weeklyWage: Math.round(pLimits.playerTargetWage * 1.15),
      signingBonus: Math.max(400_000, Math.round(pLimits.playerMinSigningBonus * 1.3)),
      agentCommission: Math.max(100_000, Math.round(pLimits.agentTargetCommission * 1.2)),
      promisedRole: 'titular_importante',
      squadImportance: 'Pilar do Elenco',
    };
    const finalRes = submitPersonalOffer(clubRes.state, target.id, personalOffer);
    assert.equal(finalRes.accepted, true);
    assert.equal(finalRes.state.players[target.id].clubId, state.userClubId);
    assert.equal(finalRes.state.players[swapPlayer.id].clubId, sellerClub.id, 'Troca de jogador deve ser efetivada');

    // Verify installments, sell-on clause, and club add-on recorded
    const inst = finalRes.state.negotiations!.installments.find((i) => i.playerId === target.id);
    assert.ok(inst && inst.seasonsRemaining === 2 && inst.remainingAmount === structuredOffer.installmentsTotal);
    const sellOn = finalRes.state.negotiations!.sellOnClauses.find((s) => s.playerId === target.id && s.active);
    assert.ok(sellOn && sellOn.percentage === 15 && sellOn.beneficiaryClubId === sellerClub.id);
    const clubAddOn = finalRes.state.negotiations!.activeBonuses.find(
      (b) => b.playerId === target.id && b.kind === 'club_appearances',
    );
    assert.ok(clubAddOn && clubAddOn.recipientClubId === sellerClub.id);
  });

  it('8. Promessas de função no elenco: registro e cumprimento positivo com sequência como titular', () => {
    const state = createRichState('flamengo', 108);
    const freeAgent = findFreeAgentTarget(state);
    const opened = openOrResumeNegotiation(state, freeAgent.id);
    const pLimits = opened.session!.hiddenLimits;

    const res = submitPersonalOffer(opened.state, freeAgent.id, {
      ...getDefaultPersonalOffer(opened.state, freeAgent),
      weeklyWage: Math.round(pLimits.playerTargetWage * 1.15),
      signingBonus: Math.max(250_000, Math.round(pLimits.playerMinSigningBonus * 1.2)),
      agentCommission: Math.max(60_000, Math.round(pLimits.agentTargetCommission * 1.2)),
      promisedRole: 'titular_regular',
      squadImportance: 'Peça Central',
    });
    assert.equal(res.accepted, true);

    let working = res.state;
    assert.equal(working.players[freeAgent.id].contract?.promisedRole, 'titular_regular');
    assert.equal(working.players[freeAgent.id].contract?.promiseTracker.status, 'em_avaliacao');

    // Put player into starting XI and simulate 3 played rounds
    const userClub = working.clubs[working.userClubId];
    const nextStarters = [
      freeAgent.id,
      ...userClub.tactics.starterIds.filter((id) => id !== freeAgent.id).slice(0, 10),
    ];
    working = {
      ...working,
      clubs: {
        ...working.clubs,
        [userClub.id]: {
          ...userClub,
          tactics: { ...userClub.tactics, starterIds: nextStarters },
        },
      },
      players: {
        ...working.players,
        [freeAgent.id]: { ...working.players[freeAgent.id], fitness: 95 },
      },
    };

    const relBefore = getPlayerRelationship(working, freeAgent.id).score;
    for (let r = 2; r <= 4; r++) {
      working = markUserFixturePlayed(working, r);
      working = processRoundNegotiationConsequences(working, r);
    }

    const updated = working.players[freeAgent.id];
    assert.equal(updated.contract?.promiseTracker.status, 'cumprida');
    assert.equal(updated.contract?.promiseTracker.matchesStarted, 3);
    assert.ok(
      getPlayerRelationship(working, freeAgent.id).score > relBefore,
      'Cumprir a promessa de titularidade deve melhorar o relacionamento com o jogador',
    );
  });

  it('9. Consequências de quebra de promessa com proteção de contexto (lesão/físico e má fase)', () => {
    const state = createRichState('flamengo', 109);
    const freeAgent = findFreeAgentTarget(state);
    const opened = openOrResumeNegotiation(state, freeAgent.id);
    const pLimits = opened.session!.hiddenLimits;

    const res = submitPersonalOffer(opened.state, freeAgent.id, {
      ...getDefaultPersonalOffer(opened.state, freeAgent),
      weeklyWage: Math.round(pLimits.playerTargetWage * 1.15),
      signingBonus: Math.max(250_000, Math.round(pLimits.playerMinSigningBonus * 1.2)),
      agentCommission: Math.max(60_000, Math.round(pLimits.agentTargetCommission * 1.2)),
      promisedRole: 'titular_importante',
      squadImportance: 'Pilar do Elenco',
    });
    assert.equal(res.accepted, true);

    let working = res.state;
    const userClub = working.clubs[working.userClubId];
    // Ensure player is NOT in starterIds
    working = {
      ...working,
      clubs: {
        ...working.clubs,
        [userClub.id]: {
          ...userClub,
          tactics: {
            ...userClub.tactics,
            starterIds: userClub.tactics.starterIds.filter((id) => id !== freeAgent.id),
          },
        },
      },
    };

    // Context check A: injured / low fitness (< 72) must NOT punish player
    working = {
      ...working,
      players: {
        ...working.players,
        [freeAgent.id]: { ...working.players[freeAgent.id], fitness: 55 },
      },
    };
    working = markUserFixturePlayed(working, 1);
    working = processRoundNegotiationConsequences(working, 1);
    assert.equal(working.players[freeAgent.id].contract?.promiseTracker.consecutiveSnubs, 0);
    assert.equal(working.players[freeAgent.id].contract?.promiseTracker.eligibleTeamMatches, 0);

    // Context check B: poor sporting form (avgRating < 6.0) excuses benching
    working = {
      ...working,
      players: {
        ...working.players,
        [freeAgent.id]: {
          ...working.players[freeAgent.id],
          fitness: 95,
          seasonStats: {
            ...working.players[freeAgent.id].seasonStats,
            ratingCount: 4,
            ratingSum: 4 * 5.6,
          },
        },
      },
    };
    working = markUserFixturePlayed(working, 2);
    working = processRoundNegotiationConsequences(working, 2);
    assert.equal(
      working.players[freeAgent.id].contract?.promiseTracker.consecutiveSnubs,
      0,
      'Banco por baixo rendimento recente não deve contar como quebra injusta de promessa',
    );

    // Now restore good form and healthy fitness, and bench for 5 consecutive rounds
    working = {
      ...working,
      players: {
        ...working.players,
        [freeAgent.id]: {
          ...working.players[freeAgent.id],
          fitness: 95,
          morale: 80,
          seasonStats: {
            ...working.players[freeAgent.id].seasonStats,
            ratingCount: 4,
            ratingSum: 4 * 7.3,
          },
        },
      },
    };
    const relBefore = getPlayerRelationship(working, freeAgent.id).score;
    const agent = getAgentForPlayer(working, working.players[freeAgent.id]);
    const agentRelBefore = getAgentRelationship(working, agent.id).score;

    for (let r = 3; r <= 7; r++) {
      working = markUserFixturePlayed(working, r);
      working = processRoundNegotiationConsequences(working, r);
    }

    const brokenPlayer = working.players[freeAgent.id];
    assert.equal(brokenPlayer.contract?.promiseTracker.status, 'descumprida');
    assert.equal(brokenPlayer.contract?.promiseTracker.transferRequested, true);
    assert.equal(brokenPlayer.isTransferListed, true);
    assert.ok(brokenPlayer.morale < 80, 'Quebra de promessa deve reduzir moral');
    assert.ok(getPlayerRelationship(working, freeAgent.id).score < relBefore);
    assert.ok(getAgentRelationship(working, agent.id).score < agentRelBefore);

    // Must refuse automatic renewal in president conversations
    const refusalCheck = isPlayerRefusingRenewalDueToPromise(working, freeAgent.id);
    assert.equal(refusalCheck.refusing, true);
    const yearsBeforeRenew = working.players[freeAgent.id].contractYears;
    const wageBeforeRenew = working.players[freeAgent.id].wage;
    const renewAttempt = executePresidentConversation(
      working,
      'players',
      freeAgent.id,
      'player_renew',
    );
    assert.ok(
      renewAttempt.impactSummary?.includes('recusou renovar'),
      'Jogador com promessa quebrada deve recusar renovação automática no gabinete',
    );
    assert.equal(
      renewAttempt.state.players[freeAgent.id].contractYears,
      yearsBeforeRenew,
      'Recusa de renovação não deve estender o contrato',
    );
    assert.equal(
      renewAttempt.state.players[freeAgent.id].wage,
      wageBeforeRenew,
      'Recusa de renovação não deve alterar o salário',
    );
  });

  it('10. Consistência financeira: caixa, parcelas futuras, revenda, orçamento e bloqueio de duplicidade', () => {
    const baseState = createRichState('flamengo', 110);
    const target = findContractedTarget(baseState, (p) => p.marketValue >= 4_000_000 && p.marketValue <= 20_000_000);
    const state = ensureClubHasSurplus(baseState, target.clubId!, 't10');
    const sellerId = target.clubId!;
    const opened = openOrResumeNegotiation(state, target.id);
    const targetVal = opened.session!.hiddenLimits.sellerTargetValue;

    const clubOffer: ClubTransferOffer = {
      upfrontFee: Math.round(targetVal * 0.75),
      installmentsTotal: Math.round(targetVal * 0.45),
      installmentSeasons: 2,
      performanceAddOns: 0,
      sellOnPct: 20,
      includedPlayerId: null,
    };
    const clubRes = submitClubOffer(opened.state, target.id, clubOffer);
    assert.equal(clubRes.accepted, true);

    const pLimits = clubRes.session!.hiddenLimits;
    const personalOffer: PersonalContractOffer = {
      ...getDefaultPersonalOffer(clubRes.state, target),
      weeklyWage: Math.round(pLimits.playerTargetWage * 1.15),
      signingBonus: 1_000_000,
      agentCommission: Math.max(200_000, Math.round(pLimits.agentTargetCommission * 1.2)),
      contractYears: 3,
      promisedRole: 'titular_importante',
      squadImportance: 'Pilar do Elenco',
    };

    const summary = computeFinancialCommitmentSummary(clubRes.state, clubOffer, personalOffer);
    assert.equal(
      summary.totalImmediateCashOut,
      clubOffer.upfrontFee + personalOffer.signingBonus + personalOffer.agentCommission,
    );
    assert.equal(summary.futureInstallmentsTotal, clubOffer.installmentsTotal);

    const userBalBefore = clubRes.state.clubs[state.userClubId].balance;
    const signedRes = submitPersonalOffer(clubRes.state, target.id, personalOffer);
    assert.equal(signedRes.accepted, true);

    // Exact upfront cash deduction
    const userBalAfter = signedRes.state.clubs[state.userClubId].balance;
    assert.equal(userBalBefore - userBalAfter, summary.totalImmediateCashOut);

    // Duplicate contract prevention: cannot re-open negotiation for already-owned player
    const dupCheck = openOrResumeNegotiation(signedRes.state, target.id);
    assert.equal(dupCheck.session, null, 'Não deve permitir abrir negociação duplicada para jogador já no elenco');

    // Annual installment debit on season transition
    const inst = signedRes.state.negotiations!.installments.find((i) => i.playerId === target.id)!;
    const balBeforeInst = signedRes.state.clubs[state.userClubId].balance;
    const sellerBalBeforeInst = signedRes.state.clubs[sellerId].balance;
    const afterSeason = processAnnualNegotiationCommitments(signedRes.state, {
      finishedSeason: signedRes.state.season,
      nextSeason: signedRes.state.season + 1,
      userWonLeague: false,
      userPromoted: false,
    });
    assert.equal(
      balBeforeInst - afterSeason.clubs[state.userClubId].balance,
      inst.perSeasonAmount,
      'Parcela anual deve debitar exatamente o valor da parcela do comprador',
    );
    assert.equal(
      afterSeason.clubs[sellerId].balance - sellerBalBeforeInst,
      inst.perSeasonAmount,
      'Parcela anual deve creditar o clube vendedor',
    );

    // Sell-on clause settlement on future sale
    const sellerBalBeforeSellOn = afterSeason.clubs[sellerId].balance;
    const afterResale = sellUserPlayer(afterSeason, target.id);
    assert.ok(
      afterResale.clubs[sellerId].balance > sellerBalBeforeSellOn,
      'Cláusula de futura venda deve creditar percentual ao clube beneficiário na revenda',
    );
    const settledClause = afterResale.negotiations!.sellOnClauses.find((c) => c.playerId === target.id);
    assert.equal(settledClause?.active, false, 'Cláusula de revenda deve ser encerrada após liquidação');

    // Unaffordable offer blocked without mutating balance
    const brokeState: GameState = {
      ...state,
      clubs: {
        ...state.clubs,
        [state.userClubId]: {
          ...state.clubs[state.userClubId],
          balance: 100_000,
          transferBudget: 100_000,
        },
      },
    };
    const otherTarget = findContractedTarget(brokeState, (p) => p.id !== target.id && p.marketValue >= 5_000_000);
    const overBudget = submitClubOffer(brokeState, otherTarget.id, {
      ...getDefaultClubOffer(brokeState, otherTarget),
      upfrontFee: 10_000_000,
    });
    assert.equal(overBudget.accepted, false);
    assert.ok(overBudget.error);
    assert.equal(overBudget.state.clubs[state.userClubId].balance, 100_000);
  });

  it('11. Persistência no save e migração segura de saves antigos', () => {
    const state = createRichState('flamengo', 111);
    const target = findContractedTarget(state);
    const opened = openOrResumeNegotiation(state, target.id);
    assert.ok(opened.session);
    const clubTurn = submitClubOffer(opened.state, target.id, {
      upfrontFee: Math.round(target.marketValue * 0.75),
      installmentsTotal: 0,
      installmentSeasons: 1,
      performanceAddOns: 0,
      sellOnPct: 0,
      includedPlayerId: null,
    });

    // JSON serialization round-trip (as done by localStorage/IndexedDB)
    const serialized = JSON.parse(JSON.stringify(clubTurn.state)) as GameState;
    const restored = migrateNegotiationState(serialized);

    assert.ok(restored.negotiations);
    assert.equal(
      restored.negotiations.sessions[target.id]?.clubAttempts,
      clubTurn.state.negotiations!.sessions[target.id]?.clubAttempts,
    );
    assert.deepEqual(
      restored.negotiations.sessions[target.id]?.clubCounterOffer,
      clubTurn.state.negotiations!.sessions[target.id]?.clubCounterOffer,
    );
    assert.equal(
      restored.negotiations.clubRelations[target.clubId!]?.score,
      clubTurn.state.negotiations!.clubRelations[target.clubId!]?.score,
    );

    // Legacy save without `negotiations` field migrates cleanly without crashing
    const legacy = { ...serialized };
    delete (legacy as Partial<GameState>).negotiations;
    const migratedLegacy = migrateNegotiationState(legacy);
    assert.ok(migratedLegacy.negotiations);
    assert.ok(Object.keys(migratedLegacy.negotiations.agents).length >= 10);
  });

  it('12. Compatibilidade total com o motor de transferências existente (evaluateTransferOffer & executeTransfer)', () => {
    const baseState = createRichState('flamengo', 112);
    const target = findContractedTarget(baseState);
    const state = ensureClubHasSurplus(baseState, target.clubId!, 't12');
    const seller = state.clubs[target.clubId!];
    const buyer = state.clubs[state.userClubId];

    // Legacy evaluation function still operates cleanly
    const legacyEval = evaluateTransferOffer(
      target,
      seller,
      buyer,
      Math.round(target.marketValue * 1.4),
      Math.round(target.wage * 1.3),
    );
    assert.equal(legacyEval.accepted, true);

    // Legacy executeTransfer still transfers player and updates ecosystem
    const afterLegacy = executeTransfer(
      state,
      target.id,
      Math.round(target.marketValue * 1.1),
      Math.round(target.wage * 1.2),
      3,
    );
    assert.equal(afterLegacy.players[target.id].clubId, buyer.id);

    // Duplicate executeTransfer on an already-owned player is a safe no-op
    const balanceAfterFirst = afterLegacy.clubs[buyer.id].balance;
    const afterDuplicate = executeTransfer(
      afterLegacy,
      target.id,
      5_000_000,
      200_000,
      3,
    );
    assert.equal(
      afterDuplicate.clubs[buyer.id].balance,
      balanceAfterFirst,
      'executeTransfer não deve cobrar nem duplicar transferência de jogador já pertencente ao clube',
    );
  });
});
