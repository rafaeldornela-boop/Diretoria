import test from 'node:test';
import assert from 'node:assert/strict';
import type { GameState, Player } from '../types/game';
import { createNewGameState, startNextSeason } from './seasonEngine';
import {
  countClubProfessionalPlayers,
  evaluateGoalkeeperProtectionAfterMove,
  getClubProfessionalSquad,
  MIN_OPERATIONAL_GOALKEEPERS,
  MIN_PROFESSIONAL_SQUAD_SIZE,
  PREFERRED_MIN_GOALKEEPERS,
} from './squadMinimumRule';
import { getEligibleSwapPlayers } from './negotiationEngine';
import { isSeniorSquadPlayer, isYouthAcademyPlayer } from './playerEligibility';
import { migrateParsedSave } from './saveMigration';
import { computeClubEffectiveWeeklyWages } from './footballEcosystemEngine';
import { autoPickBestLineup } from './tacticsEngine';

test('Etapa 2.2/2.4 - 1. Proteção padronizada de goleiros: mínimo operacional 1 apto, profundidade preferencial 2 e exceção por reposição planejada', () => {
  const base = createNewGameState('flamengo', undefined, { worldSeed: 4040 });
  base.currentRound = 2;
  const userId = base.userClubId;
  const otherId = 'palmeiras';

  const userGks = getClubProfessionalSquad(base.players, userId).filter((p) => p.position === 'GOL');
  const otherGks = getClubProfessionalSquad(base.players, otherId).filter((p) => p.position === 'GOL');
  assert.ok(userGks.length >= 3, 'Clube inicial deve ter ao menos 3 goleiros');
  assert.ok(otherGks.length >= 2, 'Clube parceiro deve ter ao menos 2 goleiros');

  // Reduzir para exatamente 2 goleiros aptos no elenco de teste
  const squadAtTwoGks = getClubProfessionalSquad(base.players, userId).filter(
    (p) => p.position !== 'GOL' || p.id === userGks[0].id || p.id === userGks[1].id,
  );
  const gkA = userGks[0];
  const incomingGk: Player = { ...otherGks[0], activeInjury: null, activeLoan: null };

  // Sem reposição + profundidade preferencial exigida -> bloqueia queda de 2 -> 1
  const blockedPreferred = evaluateGoalkeeperProtectionAfterMove({
    currentSquad: squadAtTwoGks,
    outgoingPlayer: gkA,
    currentRound: 2,
    currentSeason: 1,
    requirePreferredDepth: true,
  });
  assert.equal(blockedPreferred.allowed, false);
  assert.equal(blockedPreferred.reason, 'below_preferred_depth');
  assert.equal(blockedPreferred.gksAfter, 1);

  // Sem reposição + apenas mínimo operacional (venda direta permitida se resta 1 apto)
  const allowedOperational = evaluateGoalkeeperProtectionAfterMove({
    currentSquad: squadAtTwoGks,
    outgoingPlayer: gkA,
    currentRound: 2,
    currentSeason: 1,
    requirePreferredDepth: false,
  });
  assert.equal(allowedOperational.allowed, true);
  assert.equal(allowedOperational.belowPreferredDepth, true);
  assert.equal(allowedOperational.fitGksAfter, 1);
  assert.ok(allowedOperational.fitGksAfter >= MIN_OPERATIONAL_GOALKEEPERS);

  // Com reposição planejada (troca GOL x GOL) -> permite mesmo exigindo profundidade preferencial
  const allowedPlannedSwap = evaluateGoalkeeperProtectionAfterMove({
    currentSquad: squadAtTwoGks,
    outgoingPlayer: gkA,
    incomingPlayers: [incomingGk],
    currentRound: 2,
    currentSeason: 1,
    requirePreferredDepth: true,
  });
  assert.equal(allowedPlannedSwap.allowed, true);
  assert.equal(allowedPlannedSwap.gksAfter, PREFERRED_MIN_GOALKEEPERS);
  assert.equal(allowedPlannedSwap.belowPreferredDepth, false);

  // Verificar integração com getEligibleSwapPlayers: bloqueia GOL sem reposição, libera com alvo GOL
  const stateTwoGks = structuredClone(base);
  for (let i = 2; i < userGks.length; i++) {
    stateTwoGks.players[userGks[i].id] = { ...stateTwoGks.players[userGks[i].id], clubId: null };
  }
  const swapsForOutfield = getEligibleSwapPlayers(stateTwoGks, stateTwoGks.clubs[otherId], {
    ...otherGks[0],
    position: 'ATA',
  });
  assert.ok(!swapsForOutfield.some((p) => p.position === 'GOL'), 'Sem reposição GOL não deve liberar 2º goleiro');

  const swapsForGk = getEligibleSwapPlayers(stateTwoGks, stateTwoGks.clubs[otherId], incomingGk);
  assert.ok(swapsForGk.some((p) => p.position === 'GOL'), 'Troca GOL x GOL planejada deve liberar goleiro elegível');

  // Se o outro goleiro estiver lesionado, bloquear mesmo em modo operacional sem reposição
  const squadOneFit: Player[] = squadAtTwoGks.map((p) =>
    p.id === userGks[1].id
      ? {
          ...p,
          activeInjury: {
            id: 'inj_gk_test',
            family: 'muscular',
            severity: 'incapacitating',
            bodyArea: 'coxa',
            label: 'Lesão muscular',
            origin: 'match',
            startedSeason: 1,
            startedRound: 1,
            initialRounds: 4,
            roundsRemaining: 4,
            unavailableForMatch: true,
            aggravationRisk: 0.25,
          },
        }
      : p,
  );
  const blockedLastFit = evaluateGoalkeeperProtectionAfterMove({
    currentSquad: squadOneFit,
    outgoingPlayer: gkA,
    currentRound: 2,
    currentSeason: 1,
    requirePreferredDepth: false,
  });
  assert.equal(blockedLastFit.allowed, false);
  assert.equal(blockedLastFit.reason, 'no_fit_gk');
});

test('Etapa 2.4 - 2. Integridade inicial e esportiva dos 92 clubes em todas as divisões', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 202624 });
  const clubIds = Object.keys(state.clubs);
  assert.equal(clubIds.length, 92, 'Universo deve conter exatamente 92 clubes');

  const seenIds = new Set<string>();
  for (const p of Object.values(state.players)) {
    assert.ok(!seenIds.has(p.id), `ID duplicado detectado: ${p.id}`);
    seenIds.add(p.id);
  }

  for (const cid of clubIds) {
    const club = state.clubs[cid];
    const pros = getClubProfessionalSquad(state.players, cid);
    const gks = pros.filter((p) => p.position === 'GOL');
    const youth = Object.values(state.players).filter((p) => p.clubId === cid && isYouthAcademyPlayer(p));

    assert.ok(pros.length >= MIN_PROFESSIONAL_SQUAD_SIZE, `${cid}: mínimo 32 profissionais (atual: ${pros.length})`);
    assert.ok(gks.length >= PREFERRED_MIN_GOALKEEPERS, `${cid}: mínimo preferencial 2 GOL (atual: ${gks.length})`);
    for (const yp of youth) {
      assert.equal(pros.some((p) => p.id === yp.id), false, `${cid}: jogador da base não pode contar no elenco profissional`);
    }

    const lineup = autoPickBestLineup(pros, club.tactics.formation);
    assert.equal(lineup.starterIds.length, 11, `${cid}: deve conseguir escalar 11 titulares`);
    assert.ok(
      lineup.starterIds.some((id) => state.players[id]?.position === 'GOL'),
      `${cid}: escalação titular deve incluir goleiro`,
    );

    const wageBreakdown = computeClubEffectiveWeeklyWages(cid, state.players);
    assert.ok(wageBreakdown.totalWeeklyWages > 0, `${cid}: folha salarial válida`);
  }
});

test('Etapa 2.4 - 3. Indisponibilidades combinadas (lesão, suspensão, afastamento) contam no total de 32 mas saem da escalação', () => {
  const state = createNewGameState('palmeiras', undefined, { worldSeed: 202625 });
  const clubId = state.userClubId;
  const club = state.clubs[clubId];
  const squad = getClubProfessionalSquad(state.players, clubId);
  const beforeCount = countClubProfessionalPlayers(state.players, clubId);
  assert.ok(beforeCount >= MIN_PROFESSIONAL_SQUAD_SIZE);

  // Marcar 1 lesionado, 1 com licença pessoal aprovada e 1 com afastamento comportamental/indisciplina
  const [pInj, pLeave, pAway] = squad.filter((p) => p.position !== 'GOL');
  state.players[pInj.id] = {
    ...pInj,
    activeInjury: {
      id: 'inj_comb_1',
      family: 'muscular',
      severity: 'incapacitating',
      bodyArea: 'coxa',
      label: 'Estiramento',
      origin: 'training',
      startedSeason: 1,
      startedRound: 1,
      initialRounds: 3,
      roundsRemaining: 3,
      unavailableForMatch: true,
      aggravationRisk: 0.2,
    },
  };
  if (pLeave.behavior) {
    state.players[pLeave.id] = {
      ...pLeave,
      behavior: {
        ...pLeave.behavior,
        personalLife: {
          ...pLeave.behavior.personalLife,
          activeLeave: {
            requestId: 'leave_comb_1',
            reason: 'saude_familiar',
            label: 'Licença familiar',
            privacy: 'privado',
            startedSeason: 1,
            startedRound: 1,
            matchesRemaining: 2,
            trainingDaysRemaining: 5,
            totalMatchesApproved: 2,
          },
        },
      },
    };
  }
  if (pAway.behavior) {
    state.players[pAway.id] = {
      ...pAway,
      behavior: {
        ...pAway.behavior,
        personalLife: {
          ...pAway.behavior.personalLife,
          activeEffect: {
            kind: 'problema_alcool_indisciplina',
            label: 'Indisciplina / afastamento',
            summary: 'Afastamento disciplinar de teste',
            sentiment: 'negativo',
            focusModifier: -0.04,
            moraleModifier: -3,
            roundsRemaining: 2,
            startedSeason: 1,
            startedRound: 1,
            unavailableRoundsRemaining: 2,
          },
        },
      },
    };
  }

  assert.equal(
    countClubProfessionalPlayers(state.players, clubId),
    beforeCount,
    'Lesionados, licenciados e afastados devem continuar contando no elenco profissional',
  );

  const lineup = autoPickBestLineup(getClubProfessionalSquad(state.players, clubId), club.tactics.formation);
  assert.equal(lineup.starterIds.length, 11);
  assert.ok(!lineup.starterIds.includes(pInj.id));
  assert.ok(!lineup.starterIds.includes(pLeave.id));
  assert.ok(!lineup.starterIds.includes(pAway.id));
});

test('Etapa 2.4 - 4. Compatibilidade de save legado pré-32, empréstimos ativos, lesionados e viradas sucessivas', () => {
  const fresh = createNewGameState('flamengo', undefined, { worldSeed: 202626 });
  const legacy: GameState = structuredClone(fresh);

  // Simular save legado reduzindo flamengo para 19 profissionais + 1 empréstimo ativo + 1 lesionado
  const userPros = getClubProfessionalSquad(legacy.players, 'flamengo');
  const otherPros = getClubProfessionalSquad(legacy.players, 'palmeiras');
  const loanedIn = otherPros.find((p) => p.position !== 'GOL')!;
  legacy.players[loanedIn.id] = {
    ...loanedIn,
    clubId: 'flamengo',
    activeLoan: {
      originClubId: 'palmeiras',
      originClubName: 'Palmeiras',
      loanClubId: 'flamengo',
      loanClubName: 'Flamengo',
      startSeason: 1,
      endSeason: 1,
      wageSharePct: 0.7,
    },
  };
  let kept = 0;
  for (const p of userPros) {
    if (p.position === 'GOL' || kept < 16) {
      kept++;
      continue;
    }
    legacy.players[p.id] = { ...p, clubId: null };
  }
  const injuredTarget = getClubProfessionalSquad(legacy.players, 'flamengo').find((p) => p.position !== 'GOL')!;
  legacy.players[injuredTarget.id] = {
    ...injuredTarget,
    activeInjury: {
      id: 'inj_leg_1',
      family: 'ligament_joint',
      severity: 'incapacitating',
      bodyArea: 'tornozelo',
      label: 'Entorse',
      origin: 'match',
      startedSeason: 1,
      startedRound: 1,
      initialRounds: 4,
      roundsRemaining: 4,
      unavailableForMatch: true,
      aggravationRisk: 0.2,
    },
  };

  // Round-trip JSON + migração
  const parsed = JSON.parse(JSON.stringify(legacy));
  const migrated = migrateParsedSave(parsed);
  assert.ok(migrated, 'Migração de save legado deve retornar GameState válido');

  // Todos os 92 clubes devem ficar >= 32, sem perder lesão ou empréstimo ativo
  for (const cid of Object.keys(migrated.clubs)) {
    const cnt = countClubProfessionalPlayers(migrated.players, cid);
    assert.ok(cnt >= MIN_PROFESSIONAL_SQUAD_SIZE, `Pós-migração ${cid}: ${cnt} < 32`);
  }
  assert.equal(migrated.players[loanedIn.id].clubId, 'flamengo', 'Empréstimo ativo deve contar no clube atual (clubId)');
  assert.ok(migrated.players[loanedIn.id].activeLoan, 'Vínculo de empréstimo preservado na migração');
  assert.ok(migrated.players[injuredTarget.id].activeInjury, 'Lesão ativa preservada na migração');

  // 3 viradas sucessivas de temporada (incluindo retorno de empréstimo e reposição)
  let rolled = migrated;
  for (let i = 0; i < 3; i++) {
    rolled = startNextSeason(rolled);
  }
  assert.equal(rolled.season, 4);
  for (const cid of Object.keys(rolled.clubs)) {
    const cnt = countClubProfessionalPlayers(rolled.players, cid);
    assert.ok(cnt >= MIN_PROFESSIONAL_SQUAD_SIZE, `Temporada 4 ${cid}: ${cnt} < 32`);
    assert.ok(rolled.clubs[cid].balance >= -5_000_000, `Temporada 4 ${cid}: saldo crítico ${rolled.clubs[cid].balance}`);
  }
  // Verificar ausência de IDs duplicados e integridade de serialização
  const all = Object.values(rolled.players);
  assert.equal(new Set(all.map((p) => p.id)).size, all.length, 'Zero IDs duplicados após 3 viradas');
  assert.ok(JSON.parse(JSON.stringify(rolled)).season === 4);
  assert.ok(all.every((p) => !isSeniorSquadPlayer(p) || typeof p.wage === 'number'));
});
