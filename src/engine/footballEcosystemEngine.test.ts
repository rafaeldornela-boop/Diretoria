import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyPermanentTransferWithEcosystem,
  computeClubEffectiveWeeklyWages,
  computeEcosystemMarketValue,
  DEFAULT_ECOSYSTEM_RULES,
  evaluateManualLoanOffer,
  getClubFormationReputationBonus,
  getEligibleLoanDestinations,
  getRegionCaptureQualityBonus,
  loanPlayerToClub,
  makeCityMemoryKey,
  migrateFootballEcosystemState,
  previewSolidarityDistribution,
  recordFormativeSeasonForPlayer,
  recomputeFormativeWeights,
  runAnnualFootballEcosystemCycle,
} from './footballEcosystemEngine';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  evaluateTransferOffer,
  executeTransfer,
  sellUserPlayer,
  startNextSeason,
} from './seasonEngine';
import {
  isPlayerActive,
  isPlayerRetired,
  isSeniorSquadPlayer,
  isYouthAcademyPlayer,
} from './worldPopulationEngine';
import {
  promoteYouthPlayerToSenior,
  upgradeClubYouthInfrastructure,
  YOUTH_CATEGORY_SPECS,
} from './youthAcademyEngine';
import { offerAcademySpotToProspect } from './regionalCaptureEngine';
import { Club, Player } from '../types/game';

test('1. Preservação de identidade, histórico completo e zero duplicação em todo o ciclo de vida', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 5001 });
  const club = state.clubs['flamengo'];
  assert.ok(state.ecosystem, 'Ecossistema inicializado no novo jogo');

  // Encontra prospecto não vinculado na rede de captação para percorrer todo o ciclo
  const captureReport = club.captureNetwork?.reports.find((r) => {
    const p = state.players[r.prospectId];
    return Boolean(p && p.clubId === null && p.age >= 15);
  });
  assert.ok(captureReport, 'Deve existir jovem na rede de captação inicial');

  const prospectId = captureReport.prospectId;
  const offerRes = offerAcademySpotToProspect(
    state,
    prospectId,
    captureReport.recommendedCategory,
    'contrato_profissional',
  );
  if (offerRes.ok) {
    state = offerRes.state;
  } else {
    // Mesmo que prospecto vá para rival ou recuse, selecionamos um atleta real da base do Flamengo
    const ownYouth = Object.values(state.players).find(
      (p) => p.clubId === 'flamengo' && isYouthAcademyPlayer(p) && p.age >= 15,
    )!;
    assert.ok(ownYouth);
    const promoDirect = promoteYouthPlayerToSenior(state, ownYouth.id);
    assert.equal(promoDirect.ok, true);
    state = promoDirect.state;
  }

  const trackedId =
    offerRes.ok
      ? prospectId
      : Object.values(state.players).find((p) => p.clubId === 'flamengo' && p.promotedSeason === state.season)!.id;

  // Promover ao profissional se ainda estiver na base
  if (isYouthAcademyPlayer(state.players[trackedId])) {
    const promo = promoteYouthPlayerToSenior(state, trackedId);
    assert.equal(promo.ok, true);
    state = promo.state;
  }

  // Verificar promoção preservando exato ID e histórico formativo
  assert.equal(state.players[trackedId].id, trackedId);
  assert.ok(state.players[trackedId].formationRecord);
  assert.ok(state.players[trackedId].transferHistory?.some((e) => e.type === 'promocao'));
  assert.ok(state.players[trackedId].careerMilestones?.some((m) => m.kind === 'promocao'));

  // Empréstimo com retorno automático ao fim da temporada
  const loanTarget = Object.values(state.clubs).find((c) => c.id !== 'flamengo' && c.leagueId === 'br_c')!;
  const loanRes = loanPlayerToClub({
    state,
    playerId: trackedId,
    targetClubId: loanTarget.id,
    endSeason: state.season,
  });
  assert.equal(loanRes.ok, true);
  state = loanRes.state;
  assert.equal(state.players[trackedId].clubId, loanTarget.id);
  assert.equal(state.players[trackedId].activeLoan?.originClubId, 'flamengo');

  // Virada de temporada retorna o MESMO ID ao clube de origem e registra retorno_emprestimo
  state = startNextSeason(state);
  const returnedPlayer = state.players[trackedId];
  assert.ok(returnedPlayer);
  assert.equal(returnedPlayer.id, trackedId);
  assert.equal(returnedPlayer.activeLoan, null);
  assert.ok(returnedPlayer.transferHistory?.some((e) => e.type === 'retorno_emprestimo'));

  // Transferência definitiva preserva exato ID e zero duplicados em toda a base de jogadores
  const palmeiras = state.clubs['palmeiras'];
  const fee = 2_000_000;
  state = applyPermanentTransferWithEcosystem({
    state,
    playerId: trackedId,
    buyingClubId: palmeiras.id,
    fee,
    contractYears: 4,
  }).state;
  assert.equal(state.players[trackedId].clubId, palmeiras.id);
  assert.ok(state.players[trackedId].transferHistory?.some((e) => e.type === 'transferencia'));

  const allIds = Object.values(state.players).map((p) => p.id);
  assert.equal(new Set(allIds).size, allIds.length, 'Zero IDs duplicados após todo o ciclo');
});

test('2. Reconhecimento proporcional de múltiplos clubes formadores valoriza formação prolongada em clube pequeno', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 5002 });
  const smallClub = Object.values(state.clubs).find((c) => c.leagueId === 'br_d')!;
  const bigClub = state.clubs['flamengo'];

  // Simular jogador passando 4 anos (14-17 anos, +11 OVR) no clube pequeno e 1 ano (18 anos, +2 OVR) no grande
  let player = Object.values(state.players).find((p) => isYouthAcademyPlayer(p))!;
  player = {
    ...player,
    clubId: smallClub.id,
    age: 14,
    overall: 50,
    youthDevelopmentHistory: [],
    formationRecord: undefined,
  };

  for (let s = 1; s <= 4; s++) {
    player = { ...player, age: 13 + s, overall: player.overall + 3 };
    player = {
      ...player,
      formationRecord: recordFormativeSeasonForPlayer(player, smallClub, 'sub17', s, 3, state.clubs),
    };
  }
  player = { ...player, age: 18, overall: player.overall + 2 };
  player = {
    ...player,
    formationRecord: recordFormativeSeasonForPlayer(player, bigClub, 'sub20', 5, 2, state.clubs),
  };

  const stints = recomputeFormativeWeights(player.formationRecord!.formativeStints);
  assert.equal(stints.length, 2);
  const weightSum = stints.reduce((s, st) => s + st.contributionWeight, 0);
  assert.ok(Math.abs(weightSum - 1) <= 0.002, `Soma dos pesos deve ser ~1 (atual: ${weightSum})`);

  const smallStint = stints.find((s) => s.clubId === smallClub.id)!;
  const bigStint = stints.find((s) => s.clubId === bigClub.id)!;
  assert.ok(
    smallStint.contributionWeight > bigStint.contributionWeight && smallStint.contributionWeight >= 0.65,
    `Clube pequeno com 4 anos e +12 OVR deve receber parcela majoritária (${(smallStint.contributionWeight * 100).toFixed(1)}% vs ${(bigStint.contributionWeight * 100).toFixed(1)}%)`,
  );
});

test('3. Compensações financeiras (nacional vs internacional), soma-zero rigorosa, extrato e orçamento', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 5003 });
  const smallBr = Object.values(state.clubs).find((c) => c.leagueId === 'br_d')!;
  const mediumBr = Object.values(state.clubs).find((c) => c.leagueId === 'br_b')!;
  const sellerBr = state.clubs['palmeiras'];
  const buyerBr = state.clubs['corinthians'];
  const buyerForeign = state.clubs['real_madrid'];

  // Atleta formado no smallBr (3a) e mediumBr (2a), atualmente no sellerBr (sem vínculo formativo no sellerBr/buyers)
  let star = Object.values(state.players).find(
    (p) => p.clubId === sellerBr.id && isSeniorSquadPlayer(p),
  )!;
  star = {
    ...star,
    age: 22,
    overall: 79,
    formationRecord: {
      originCity: smallBr.city,
      originRegion: 'América do Sul',
      originProjectOrClub: `Base do ${smallBr.name}`,
      originSource: 'club_academy',
      originTier: 'clube_pequeno',
      formativeStints: recomputeFormativeWeights([
        {
          clubId: smallBr.id,
          clubName: smallBr.name,
          categories: ['sub15', 'sub17'],
          startSeason: 1,
          endSeason: 3,
          startAge: 14,
          endAge: 16,
          seasonsCount: 3,
          ovrGain: 9,
          trainingQuality: 58,
          contributionWeight: 0.6,
        },
        {
          clubId: mediumBr.id,
          clubName: mediumBr.name,
          categories: ['sub20'],
          startSeason: 4,
          endSeason: 5,
          startAge: 17,
          endAge: 18,
          seasonsCount: 2,
          ovrGain: 5,
          trainingQuality: 68,
          contributionWeight: 0.4,
        },
      ]),
      promotedFromClubId: mediumBr.id,
      promotedFromClubName: mediumBr.name,
    },
  };
  state.players[star.id] = star;

  // Transferência nacional vs internacional: internacional paga fator maior
  const fee = 20_000_000;
  const domesticPrev = previewSolidarityDistribution(star, sellerBr, buyerBr, fee, DEFAULT_ECOSYSTEM_RULES, state.clubs);
  const intlPrev = previewSolidarityDistribution(star, sellerBr, buyerForeign, fee, DEFAULT_ECOSYSTEM_RULES, state.clubs);
  assert.equal(domesticPrev.isInternational, false);
  assert.equal(intlPrev.isInternational, true);
  assert.ok(intlPrev.totalCompensation > domesticPrev.totalCompensation, 'Transferência internacional distribui solidariedade maior');
  assert.equal(intlPrev.shares.length, 2);

  // Executar transferência real envolvendo o clube do usuário (Flamengo) como formador recebendo de terceiros
  const userFormStar = Object.values(state.players).find(
    (p) => p.clubId === sellerBr.id && isSeniorSquadPlayer(p) && p.id !== star.id,
  )!;
  state.players[userFormStar.id] = {
    ...userFormStar,
    formationRecord: {
      originCity: 'Rio de Janeiro',
      originRegion: 'América do Sul',
      originProjectOrClub: 'Base do Flamengo',
      originSource: 'club_academy',
      originTier: 'clube_grande',
      formativeStints: [
        {
          clubId: 'flamengo',
          clubName: state.clubs['flamengo'].name,
          categories: ['sub17', 'sub20'],
          startSeason: 1,
          endSeason: 3,
          startAge: 15,
          endAge: 18,
          seasonsCount: 3,
          ovrGain: 8,
          trainingQuality: 84,
          contributionWeight: 1,
        },
      ],
    },
  };

  const beforeBuyerBal = state.clubs[buyerForeign.id].balance;
  const beforeSellerBal = state.clubs[sellerBr.id].balance;
  const beforeUserBal = state.clubs['flamengo'].balance;
  const finCountBefore = state.finances.length;

  const trRes = applyPermanentTransferWithEcosystem({
    state,
    playerId: userFormStar.id,
    buyingClubId: buyerForeign.id,
    fee: 10_000_000,
  });
  state = trRes.state;

  const deltaBuyer = state.clubs[buyerForeign.id].balance - beforeBuyerBal;
  const deltaSeller = state.clubs[sellerBr.id].balance - beforeSellerBal;
  const deltaUser = state.clubs['flamengo'].balance - beforeUserBal;

  // Conservação estrita soma-zero: zero dinheiro artificial criado
  assert.equal(deltaBuyer + deltaSeller + deltaUser, 0, 'Saldo mundial deve conservar soma-zero exata');
  assert.ok(deltaUser > 0, 'Clube formador do usuário deve receber compensação');
  assert.ok(state.finances.length > finCountBefore);
  assert.equal(state.finances[0].category, 'Compensação de Formação');
  assert.ok(state.finances[0].description.includes(userFormStar.name));

  // Compatibilidade com executeTransfer e sellUserPlayer
  const target = Object.values(state.players).find((p) => p.clubId === null && isSeniorSquadPlayer(p))!;
  const prevBudget = state.clubs['flamengo'].transferBudget;
  state = executeTransfer(state, target.id, 1_500_000, target.wage, 3);
  assert.equal(state.clubs['flamengo'].transferBudget, prevBudget - 1_500_000);
  state = sellUserPlayer(state, target.id);
  assert.notEqual(state.players[target.id].clubId, 'flamengo');
});

test('4. Mercado e valorização multifatorial com incerteza (origem pequena em alta vs promessa grande estagnada)', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 5004 });
  const brAClub = state.clubs['flamengo'];
  const brDClub = Object.values(state.clubs).find((c) => c.leagueId === 'br_d')!;

  const basePlayer = Object.values(state.players).find((p) => isSeniorSquadPlayer(p))!;

  // Craque surgido de clube pequeno jogando bem em Série A com contrato longo e vários interessados
  const smallOriginStar: Player = {
    ...basePlayer,
    id: 'test_small_star',
    age: 21,
    position: 'ATA',
    overall: 82,
    potential: 86,
    contractYears: 5,
    marketInterestClubIds: ['real_madrid', 'man_city', 'bayern'],
    seasonStats: {
      ...basePlayer.seasonStats,
      matches: 28,
      goals: 18,
      ratingSum: 210,
      ratingCount: 28,
    },
    formationRecord: {
      originCity: brDClub.city,
      originRegion: 'América do Sul',
      originProjectOrClub: `Base do ${brDClub.name}`,
      originSource: 'club_academy',
      originTier: 'clube_pequeno',
      formativeStints: [],
    },
  };

  // Promessa de clube grande estagnada aos 23 anos com contrato no fim e notas baixas
  const bigAcademyBust: Player = {
    ...basePlayer,
    id: 'test_big_bust',
    age: 23,
    position: 'ATA',
    overall: 62,
    potential: 78, // potencial oculto NÃO garante preço alto!
    contractYears: 1,
    marketInterestClubIds: [],
    seasonStats: {
      ...basePlayer.seasonStats,
      matches: 8,
      goals: 0,
      ratingSum: 47,
      ratingCount: 8,
    },
    formationRecord: {
      originCity: brAClub.city,
      originRegion: 'América do Sul',
      originProjectOrClub: `Base do ${brAClub.name}`,
      originSource: 'club_academy',
      originTier: 'clube_grande',
      formativeStints: [],
    },
  };

  const starValue = computeEcosystemMarketValue({
    player: smallOriginStar,
    club: brAClub,
    leagueTier: 1,
    season: 4,
    worldSeed: 5004,
    clubFormationReputation: 55,
  });
  const bustValue = computeEcosystemMarketValue({
    player: bigAcademyBust,
    club: brAClub,
    leagueTier: 1,
    season: 4,
    worldSeed: 5004,
    clubFormationReputation: 92,
  });

  assert.ok(
    starValue > bustValue * 5,
    `Atleta de clube pequeno consolidado em alto nível (${starValue}) deve valer muito mais que promessa de academia grande estagnada (${bustValue})`,
  );

  // Contrato longo + interesse valorizam vs contrato expirando sem interesse
  const shortContractStar = { ...smallOriginStar, contractYears: 1, marketInterestClubIds: [] };
  const shortContractVal = computeEcosystemMarketValue({
    player: shortContractStar,
    club: brAClub,
    leagueTier: 1,
    season: 4,
    worldSeed: 5004,
  });
  assert.ok(starValue > shortContractVal * 1.35, 'Contrato longo e interesse múltiplo devem valorizar jogador');
});

test('5. Carreira profissional, aposentadoria, Hall da Fama, ídolos e notícias seletivas', () => {
  let state = createNewGameState('palmeiras', undefined, { worldSeed: 5005 });
  for (let s = 1; s <= 12; s++) {
    // Rodadas mínimas para acumular partidas, notas e estatísticas reais
    state = advanceRoundAndSimulateOthers(state);
    state = startNextSeason(state);
  }

  const eco = state.ecosystem!;
  assert.ok(eco.history.seasonChronicles.length >= 10, 'Crônicas históricas acumuladas por temporada');
  assert.ok(eco.history.hallOfFame.length > 0, 'Hall da Fama deve registrar lendas e ídolos aposentados');
  assert.ok(eco.history.transferRecords.length > 0, 'Recordes de transferências registrados');

  const retiredInHof = eco.history.hallOfFame.find((h) => Boolean(h.retiredSeason));
  assert.ok(retiredInHof, 'Hall da Fama contém atletas aposentados preservados');
  const retiredObj = state.players[retiredInHof.playerId];
  assert.ok(retiredObj && isPlayerRetired(retiredObj));
  assert.ok(retiredObj.careerMilestones?.some((m) => m.kind === 'aposentadoria'));

  // Notícias devem permanecer concisas (sem flood absurdo)
  assert.ok(state.newsFeed.length <= 60);
});

test('6. Integração com cidade, geografia do futebol e influência da reputação na captação', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 5006 });
  const brDClub = Object.values(state.clubs).find((c) => c.leagueId === 'br_d')!;
  const eco = state.ecosystem!;
  const cityKey = makeCityMemoryKey(brDClub.city, brDClub.country);
  assert.ok(eco.regionalMemory[cityKey], 'Memória territorial inicializada para cidades dos clubes');

  // Simular alguns anos e conferir reputação formadora & bônus territorial
  for (let s = 1; s <= 5; s++) {
    state = startNextSeason(state);
  }
  const repBonusBig = getClubFormationReputationBonus(state, 'flamengo');
  assert.ok(repBonusBig >= 0, 'Clube formador com tradição ganha bônus positivo de captação');
  const regionBonusRio = getRegionCaptureQualityBonus(state, 'Rio de Janeiro', 'Brasil');
  assert.ok(regionBonusRio >= 0);

  // Cidade custom Hometown FC também integrada no regionalMemory
  let customState = createNewGameState('hometown_fc', {
    clubName: 'Valença Atlético',
    shortName: 'VAL',
    cityName: 'Valença',
    stateCode: 'RJ',
    stateCupId: 'est_rj',
    ownerName: 'Carlos Silva',
    primaryColor: '#10B981',
    secondaryColor: '#FFFFFF',
    stadiumName: 'Estádio Serra Azul',
  });
  const customKey = makeCityMemoryKey('Valença', 'Brasil');
  assert.ok(customState.ecosystem?.regionalMemory[customKey]);
});

test('7. IA completa: vendas, compras, empréstimos e investimento orgânico de clubes pequenos', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 5007 });
  // Dar um impulso realista de solidariedade/venda a um clube da Série D para validar reinvestimento orgânico
  const smallClub = Object.values(state.clubs).find((c) => c.leagueId === 'br_d')!;
  const beforeTraining = smallClub.facilities.training;
  state.clubs[smallClub.id] = {
    ...smallClub,
    balance: 10_000_000,
  };

  const initialLowRepTraining = Object.fromEntries(
    Object.values(state.clubs)
      .filter((c) => c.reputation < 73)
      .map((c) => [c.id, c.facilities.training]),
  );

  let upgradesOrGrowthObserved = false;
  let totalAiTransfers = 0;
  let totalAiLoans = 0;

  for (let s = 1; s <= 6; s++) {
    state = startNextSeason(state);
    const ch = state.ecosystem!.history.seasonChronicles.find((c) => c.season === s);
    if (ch) {
      totalAiTransfers += ch.transfersCount;
      totalAiLoans += ch.loansCount;
    }
    if (
      state.clubs[smallClub.id].facilities.training > beforeTraining ||
      Object.entries(initialLowRepTraining).some(
        ([cid, prev]) => state.clubs[cid].facilities.training > prev,
      )
    ) {
      upgradesOrGrowthObserved = true;
    }
  }

  assert.ok(totalAiTransfers >= 60, `IA deve movimentar mercado ativamente (6 temps: ${totalAiTransfers})`);
  assert.ok(totalAiLoans >= 15, `IA deve utilizar empréstimos (6 temps: ${totalAiLoans})`);
  assert.ok(upgradesOrGrowthObserved, 'Clube pequeno com superávit reinveste organicamente em infraestrutura');

  // Todos os 92 clubes continuam com elencos mínimos saudáveis (>= 32 e >= 2 GK)
  for (const club of Object.values(state.clubs)) {
    const seniors = Object.values(state.players).filter(
      (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
    );
    const gks = seniors.filter((p) => p.position === 'GOL').length;
    assert.ok(seniors.length >= 32, `${club.name} caiu para ${seniors.length} jogadores`);
    assert.ok(gks >= 2, `${club.name} ficou com apenas ${gks} goleiro(s)`);
  }
});

test('8. Persistência JSON e migração estritamente idempotente de saves antigos', () => {
  const fresh = createNewGameState('palmeiras', undefined, { worldSeed: 5008 });
  const legacy = structuredClone(fresh);
  delete legacy.ecosystem;
  for (const p of Object.values(legacy.players)) {
    delete p.formationRecord;
    delete p.transferHistory;
    delete p.activeLoan;
    delete p.careerMilestones;
    delete p.careerTrajectoryState;
    delete p.peakOverall;
  }

  const migratedOnce = migrateFootballEcosystemState(legacy);
  const migratedTwice = migrateFootballEcosystemState(migratedOnce);

  assert.ok(migratedOnce.ecosystem);
  assert.equal(Object.keys(migratedOnce.ecosystem!.clubFormationStats).length, Object.keys(fresh.clubs).length);
  assert.deepEqual(migratedOnce, migratedTwice, 'Migração deve ser estritamente idempotente');

  // Round-trip JSON
  const roundTripped = JSON.parse(JSON.stringify(migratedOnce));
  assert.equal(roundTripped.ecosystem.version, migratedOnce.ecosystem!.version);
});

test('9. Determinismo absoluto para mesma worldSeed em múltiplas temporadas', () => {
  let runA = createNewGameState('corinthians', undefined, { worldSeed: 9090 });
  let runB = createNewGameState('corinthians', undefined, { worldSeed: 9090 });

  for (let s = 1; s <= 5; s++) {
    runA = startNextSeason(runA);
    runB = startNextSeason(runB);
  }

  assert.deepEqual(runA.ecosystem, runB.ecosystem, 'Ecossistema deve ser bit-for-bit determinístico');
  assert.deepEqual(
    Object.keys(runA.players).sort().map((id) => runA.players[id].marketValue),
    Object.keys(runB.players).sort().map((id) => runB.players[id].marketValue),
    'Valores de mercado devem ser determinísticos',
  );
});

test('10. Simulações globais de longo prazo (10, 20 e 50 temporadas): equilíbrio, não-inflação e memória', () => {
  const start = Date.now();
  let state = createNewGameState('flamengo', undefined, { worldSeed: 202650 });

  // Exercitar upgrades de base de clubes médios/pequenos e fluxo contínuo realista
  const smallBrClub = Object.values(state.clubs).find((c) => c.leagueId === 'br_d')!;
  if (state.clubs[smallBrClub.id].balance < 5_000_000) {
    state.clubs[smallBrClub.id].balance = 5_000_000;
  }
  state = upgradeClubYouthInfrastructure(state, smallBrClub.id).state;
  // Snapshot initial club tier/porte at T1 so T50 does not shrink the denominator as clubs grow organically
  const initialMidSmallClubIds = new Set(
    Object.values(state.clubs)
      .filter((c) => c.reputation < 80)
      .map((c) => c.id),
  );

  const checkpoints = new Set([10, 20, 50]);
  const report: Record<
    number,
    {
      season: number;
      activeSeniors: number;
      activeYouth: number;
      retiredTotal: number;
      avgMarketValue: number;
      medianSquadSizeBig: number;
      medianSquadSizeSmall: number;
      midSmallFormativeSharePct: number;
      lowerDivisionsSharePct: number;
      lowerDivisionsRevenue: number;
      cumulativeTransfers: number;
      cumulativeLoans: number;
      cumulativeSolidarityPaid: number;
      hallOfFameCount: number;
      activeRegionsWithPros: number;
      negativeBalanceClubs: number;
      duplicateIds: number;
    }
  > = {};

  let cumTransfers = 0;
  let cumLoans = 0;
  let cumSolidarity = 0;

  for (let s = 1; s <= 50; s++) {
    // 2 rodadas representativas a cada 5 temporadas para alimentar estatísticas, propostas e captação
    if (s % 5 === 1) {
      state = advanceRoundAndSimulateOthers(state);
      state = advanceRoundAndSimulateOthers(state);
    }
    state = startNextSeason(state);

    const chronicle = state.ecosystem!.history.seasonChronicles.find((c) => c.season === s);
    if (chronicle) {
      cumTransfers += chronicle.transfersCount;
      cumLoans += chronicle.loansCount;
      cumSolidarity += chronicle.totalSolidarityPaid;
    }

    if (checkpoints.has(s)) {
      const allPlayers = Object.values(state.players);
      const uniqueIdSet = new Set(allPlayers.map((p) => p.id));
      const activeSeniors = allPlayers.filter((p) => isSeniorSquadPlayer(p));
      const activeYouth = allPlayers.filter((p) => isYouthAcademyPlayer(p));
      const retiredTotal = allPlayers.filter((p) => isPlayerRetired(p)).length;

      const avgMarketValue = Math.round(
        activeSeniors.reduce((sum, p) => sum + p.marketValue, 0) / Math.max(1, activeSeniors.length),
      );

      const bigClubSquads: number[] = [];
      const smallClubSquads: number[] = [];
      const squadCount = new Map<string, number>();
      for (const sp of activeSeniors) {
        if (sp.clubId) squadCount.set(sp.clubId, (squadCount.get(sp.clubId) || 0) + 1);
      }

      let midSmallPromotedOrSold = 0;
      let lowerDivPromotedOrSold = 0;
      let lowerDivisionsRevenue = 0;
      let totalPromotedOrSold = 0;
      let negativeBalanceClubs = 0;

      for (const c of Object.values(state.clubs)) {
        const len = squadCount.get(c.id) || 0;
        if (c.reputation >= 80) bigClubSquads.push(len);
        else if (c.reputation < 75) smallClubSquads.push(len);

        if (c.balance < -5_000_000) negativeBalanceClubs += 1;

        const st = state.ecosystem!.clubFormationStats[c.id];
        if (st) {
          const val = st.graduatesPromoted + st.graduatesSold;
          totalPromotedOrSold += val;
          if (initialMidSmallClubIds.has(c.id)) midSmallPromotedOrSold += val;
          if (c.leagueId === 'br_c' || c.leagueId === 'br_d') {
            lowerDivPromotedOrSold += val;
            lowerDivisionsRevenue += st.totalAcademySalesRevenue + st.totalSolidarityEarned + st.totalTrainingCompEarned;
          }
        }
      }

      const median = (arr: number[]) => {
        if (arr.length === 0) return 0;
        const sorted = [...arr].sort((a, b) => a - b);
        return sorted[Math.floor(sorted.length / 2)];
      };

      const activeRegionsWithPros = Object.values(state.ecosystem!.regionalMemory).filter(
        (r) => r.revealedProCount > 0,
      ).length;

      report[s] = {
        season: s,
        activeSeniors: activeSeniors.length,
        activeYouth: activeYouth.length,
        retiredTotal,
        avgMarketValue,
        medianSquadSizeBig: median(bigClubSquads),
        medianSquadSizeSmall: median(smallClubSquads),
        midSmallFormativeSharePct:
          totalPromotedOrSold > 0
            ? Number(((midSmallPromotedOrSold / totalPromotedOrSold) * 100).toFixed(1))
            : 0,
        lowerDivisionsSharePct:
          totalPromotedOrSold > 0
            ? Number(((lowerDivPromotedOrSold / totalPromotedOrSold) * 100).toFixed(1))
            : 0,
        lowerDivisionsRevenue,
        cumulativeTransfers: cumTransfers,
        cumulativeLoans: cumLoans,
        cumulativeSolidarityPaid: cumSolidarity,
        hallOfFameCount: state.ecosystem!.history.hallOfFame.length,
        activeRegionsWithPros,
        negativeBalanceClubs,
        duplicateIds: allPlayers.length - uniqueIdSet.size,
      };
    }
  }

  const elapsedMs = Date.now() - start;
  console.log('\n[ETAPA 5 SIMULAÇÕES 10 / 20 / 50 TEMPORADAS]', JSON.stringify({ elapsedMs, report }, null, 2));

  // Asserções rigorosas em T10, T20 e T50
  for (const mark of [10, 20, 50]) {
    const r = report[mark];
    assert.equal(r.duplicateIds, 0, `T${mark}: zero IDs duplicados`);
    assert.ok(r.activeSeniors >= 2850 && r.activeSeniors <= 3500, `T${mark}: população sênior equilibrada (${r.activeSeniors})`);
    assert.ok(r.activeYouth >= 1400 && r.activeYouth <= 5200, `T${mark}: população base equilibrada (${r.activeYouth})`);
    assert.ok(r.retiredTotal >= mark * 45, `T${mark}: aposentadorias progressivas saudáveis (${r.retiredTotal})`);
    assert.ok(r.avgMarketValue >= 1_000_000 && r.avgMarketValue <= 32_000_000, `T${mark}: valor médio sem hiperinflação (${r.avgMarketValue})`);
    assert.ok(r.midSmallFormativeSharePct >= 35, `T${mark}: participação expressiva de clubes médios/pequenos na formação (${r.midSmallFormativeSharePct}%)`);
    assert.ok(r.lowerDivisionsSharePct >= 14, `T${mark}: participação constante das Séries C/D na formação (${r.lowerDivisionsSharePct}%)`);
    assert.ok(r.lowerDivisionsRevenue > 0, `T${mark}: receitas reais de formação chegando às Séries C/D (${r.lowerDivisionsRevenue})`);
    assert.ok(r.cumulativeTransfers >= mark * 8, `T${mark}: mercado vivo (${r.cumulativeTransfers})`);
    assert.ok(r.cumulativeSolidarityPaid > 0, `T${mark}: compensações de solidariedade circulando (${r.cumulativeSolidarityPaid})`);
    assert.ok(r.hallOfFameCount >= Math.min(12, mark), `T${mark}: memória histórica povoada (${r.hallOfFameCount})`);
    assert.ok(r.activeRegionsWithPros >= 15, `T${mark}: geografia diversificada de cidades reveladoras (${r.activeRegionsWithPros})`);
    assert.ok(r.negativeBalanceClubs <= 6, `T${mark}: sustentabilidade financeira dos 92 clubes (${r.negativeBalanceClubs} deficitários graves)`);
  }

  // Verificar estabilidade anti-inflação entre T10 e T50
  assert.ok(
    report[50].avgMarketValue <= report[10].avgMarketValue * 1.9,
    `Inflação de mercado controlada entre T10 (${report[10].avgMarketValue}) e T50 (${report[50].avgMarketValue})`,
  );

  // Verificar integridade histórica em amostra de aposentados
  const sampleRetired = Object.values(state.players).filter((p) => isPlayerRetired(p)).slice(0, 20);
  for (const rp of sampleRetired) {
    assert.ok(rp.formationRecord, `Aposentado ${rp.id} preserva formationRecord`);
    assert.ok(Array.isArray(rp.transferHistory), `Aposentado ${rp.id} preserva transferHistory`);
    assert.ok(Array.isArray(rp.careerMilestones), `Aposentado ${rp.id} preserva careerMilestones`);
  }

  // Preservar Club import usado em checagem de tipos
  const _clubCheck: Club | undefined = state.clubs['flamengo'];
  assert.ok(_clubCheck);
});

test('11. Empréstimos manuais completos: elegibilidade, rateio salarial, bloqueio de venda e retorno automático', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 8801 });

  // 1) Seleciona jogador sênior de linha do usuário com ao menos 2 anos de contrato
  const outPlayer = Object.values(state.players).find(
    (p) =>
      p.clubId === 'flamengo' &&
      isSeniorSquadPlayer(p) &&
      p.position !== 'GOL' &&
      !state.clubs['flamengo'].tactics.starterIds.includes(p.id),
  )!;
  assert.ok(outPlayer);
  state.players[outPlayer.id] = { ...outPlayer, contractYears: Math.max(2, outPlayer.contractYears) };
  // Clube com exatamente 32 profissionais não pode emprestar; com 33, libera destinos elegíveis
  assert.equal(getEligibleLoanDestinations(state, outPlayer.id).length, 0);
  state.players['eco_loan_out_depth_33'] = {
    ...outPlayer,
    id: 'eco_loan_out_depth_33',
    name: 'Reserva Empréstimo',
    contractYears: 2,
    activeLoan: null,
    activeInjury: null,
  };

  const destinations = getEligibleLoanDestinations(state, outPlayer.id);
  assert.ok(destinations.length >= 3, 'Deve sugerir múltiplos clubes elegíveis para empréstimo de saída');
  const pickedDest = destinations[0];

  // Rejeita se usuário pedir 100% acima do limite aceito pelo destino
  if (pickedDest.maxWageSharePct < 1.0) {
    const tooExpensive = evaluateManualLoanOffer({
      state,
      playerId: outPlayer.id,
      targetClubId: pickedDest.club.id,
      durationSeasons: 2,
      wageSharePct: 1.0,
      direction: 'out',
    });
    assert.equal(tooExpensive.accepted, false);
    assert.ok(tooExpensive.suggestedWageSharePct !== undefined);
  }

  const outAccepted = evaluateManualLoanOffer({
    state,
    playerId: outPlayer.id,
    targetClubId: pickedDest.club.id,
    durationSeasons: 2,
    wageSharePct: pickedDest.suggestedWageSharePct,
    direction: 'out',
  });
  assert.equal(outAccepted.accepted, true, outAccepted.reason);

  const wageBeforeOut = computeClubEffectiveWeeklyWages('flamengo', state.players);
  const loanOutRes = loanPlayerToClub({
    state,
    playerId: outPlayer.id,
    targetClubId: pickedDest.club.id,
    endSeason: state.season + 1, // 2 temporadas (T1 e T2)
    wageSharePct: pickedDest.suggestedWageSharePct,
  });
  assert.equal(loanOutRes.ok, true, loanOutRes.message);
  state = loanOutRes.state;

  const loanedOutP = state.players[outPlayer.id];
  assert.equal(loanedOutP.id, outPlayer.id, 'Empréstimo preserva exatamente o mesmo Player ID');
  assert.equal(loanedOutP.clubId, pickedDest.club.id);
  assert.equal(loanedOutP.activeLoan?.originClubId, 'flamengo');
  assert.equal(loanedOutP.activeLoan?.endSeason, 2);
  assert.ok(loanedOutP.transferHistory?.some((t) => t.type === 'emprestimo'));

  // Rateio salarial reduz custo semanal do clube de origem e cobra apenas a cota do destino
  const wageAfterOut = computeClubEffectiveWeeklyWages('flamengo', state.players);
  const expectedSaved = Math.round(outPlayer.wage * pickedDest.suggestedWageSharePct);
  assert.equal(wageAfterOut.loanedOutCount, 1);
  assert.equal(
    wageAfterOut.totalWeeklyWages,
    wageBeforeOut.totalWeeklyWages - expectedSaved,
    'Folha efetiva do clube de origem desconta cota salarial paga pelo clube destino',
  );

  const destWages = computeClubEffectiveWeeklyWages(pickedDest.club.id, state.players);
  assert.equal(destWages.loanedInCount, 1);
  assert.equal(destWages.loanedInWages, expectedSaved);

  // Avança 1 rodada e verifica lançamento financeiro coerente com rateio
  state = advanceRoundAndSimulateOthers(state);
  const wageRecord = state.finances.find((f) => f.category === 'Salários');
  assert.ok(wageRecord?.description.includes('emp. ced.'), 'Extrato financeiro registra rateio de empréstimo');

  // Venda e proposta permanente devem ser bloqueadas enquanto o jogador estiver emprestado
  const blockedSell = sellUserPlayer(state, outPlayer.id);
  assert.equal(blockedSell.players[outPlayer.id].clubId, pickedDest.club.id, 'Não permite vender atleta emprestado');
  const blockedBuy = evaluateTransferOffer(
    state.players[outPlayer.id],
    state.clubs[pickedDest.club.id],
    state.clubs['palmeiras'],
    state.players[outPlayer.id].marketValue,
    state.players[outPlayer.id].wage,
  );
  assert.equal(blockedBuy.accepted, false, 'Transferência definitiva bloqueada enquanto houver empréstimo ativo');

  // 2) Empréstimo de entrada (usuário traz reforço emprestado por 1 temporada)
  const inCandidate = Object.values(state.players).find((p) => {
    if (!isSeniorSquadPlayer(p) || !p.clubId || p.clubId === 'flamengo' || p.activeLoan) return false;
    const orig = state.clubs[p.clubId];
    if (!orig) return false;
    const sqLen = Object.values(state.players).filter((x) => x.clubId === orig.id && isSeniorSquadPlayer(x)).length;
    const isCore = p.overall >= orig.reputation + 4 && !p.isTransferListed && p.age >= 24;
    return sqLen >= 32 && p.position !== 'GOL' && !isCore && p.contractYears >= 2;
  })!;
  assert.ok(inCandidate, 'Deve existir atleta elegível para empréstimo de entrada');
  const inOriginClubId = inCandidate.clubId!;
  const inOriginCount = Object.values(state.players).filter(
    (x) => x.clubId === inOriginClubId && isSeniorSquadPlayer(x),
  ).length;
  if (inOriginCount <= 32) {
    state.players['eco_loan_in_depth_33'] = {
      ...inCandidate,
      id: 'eco_loan_in_depth_33',
      name: 'Reserva Origem',
      clubId: inOriginClubId,
      activeLoan: null,
      activeInjury: null,
    };
  }

  // Cota muito baixa recusa com contraproposta; aceita na cota sugerida
  const lowInEval = evaluateManualLoanOffer({
    state,
    playerId: inCandidate.id,
    targetClubId: 'flamengo',
    durationSeasons: 1,
    wageSharePct: 0.3,
    direction: 'in',
  });
  const acceptedShareIn = lowInEval.accepted ? 0.65 : lowInEval.suggestedWageSharePct ?? 0.75;
  const inEval = evaluateManualLoanOffer({
    state,
    playerId: inCandidate.id,
    targetClubId: 'flamengo',
    durationSeasons: 1,
    wageSharePct: acceptedShareIn,
    direction: 'in',
  });
  assert.equal(inEval.accepted, true, inEval.reason);

  const loanInRes = loanPlayerToClub({
    state,
    playerId: inCandidate.id,
    targetClubId: 'flamengo',
    endSeason: state.season, // 1 temporada
    wageSharePct: acceptedShareIn,
  });
  assert.equal(loanInRes.ok, true);
  state = loanInRes.state;
  assert.equal(state.players[inCandidate.id].clubId, 'flamengo');
  assert.equal(state.players[inCandidate.id].activeLoan?.originClubId, inOriginClubId);

  // Contrato com 1 ano não pode ser emprestado por 2 temporadas
  state.players[inCandidate.id] = { ...state.players[inCandidate.id], contractYears: 1 };
  const dummyActive = Object.values(state.players).find(
    (p) => p.clubId === 'palmeiras' && isSeniorSquadPlayer(p) && !p.activeLoan && p.position !== 'GOL',
  )!;
  const oneYearCheck = evaluateManualLoanOffer({
    state: {
      ...state,
      players: { ...state.players, [dummyActive.id]: { ...dummyActive, contractYears: 1 } },
    },
    playerId: dummyActive.id,
    targetClubId: 'flamengo',
    durationSeasons: 2,
    wageSharePct: 0.8,
    direction: 'in',
  });
  assert.equal(oneYearCheck.accepted, false, 'Contrato de 1 ano bloqueia empréstimo de 2 temporadas');

  // 3) Virada T1 -> T2: empréstimo de entrada (1 ano) retorna ao clube original; de saída (2 anos) permanece
  state = startNextSeason(state);
  assert.equal(state.season, 2);
  const inAfterT1 = state.players[inCandidate.id];
  if (!isPlayerRetired(inAfterT1)) {
    assert.equal(inAfterT1.clubId, inOriginClubId, 'Empréstimo de 1 temporada retorna automaticamente após T1');
    assert.equal(inAfterT1.activeLoan, null);
    assert.ok(inAfterT1.transferHistory?.some((t) => t.type === 'retorno_emprestimo'));
  }

  const outAfterT1 = state.players[outPlayer.id];
  assert.equal(outAfterT1.clubId, pickedDest.club.id, 'Empréstimo de 2 temporadas continua ativo em T2');
  assert.equal(outAfterT1.activeLoan?.endSeason, 2);

  // 4) Virada T2 -> T3: empréstimo de saída (2 anos) retorna automaticamente ao Flamengo com mesmo ID
  state = startNextSeason(state);
  assert.equal(state.season, 3);
  const outAfterT2 = state.players[outPlayer.id];
  if (!isPlayerRetired(outAfterT2)) {
    assert.equal(outAfterT2.clubId, 'flamengo', 'Empréstimo de 2 temporadas retorna ao Flamengo após T2');
    assert.equal(outAfterT2.activeLoan, null);
    assert.ok(outAfterT2.transferHistory?.some((t) => t.type === 'retorno_emprestimo'));
  }
});

test('12. Auditoria de integridade global: elencos, idades da base, aposentados, finanças e save JSON', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: 9102 });

  // Promove um jovem e realiza um empréstimo na T1 para exercitar todos os subsistemas juntos
  const ownYouth = Object.values(state.players).find(
    (p) => p.clubId === 'flamengo' && isYouthAcademyPlayer(p) && p.age >= 15,
  )!;
  const promoRes = promoteYouthPlayerToSenior(state, ownYouth.id);
  if (promoRes.ok) state = promoRes.state;

  const outReserve = Object.values(state.players).find(
    (p) =>
      p.clubId === 'flamengo' &&
      isSeniorSquadPlayer(p) &&
      p.position !== 'GOL' &&
      p.id !== ownYouth.id,
  )!;
  const dests = getEligibleLoanDestinations(state, outReserve.id);
  if (dests.length > 0) {
    const lRes = loanPlayerToClub({
      state,
      playerId: outReserve.id,
      targetClubId: dests[0].club.id,
      endSeason: state.season,
      wageSharePct: dests[0].suggestedWageSharePct,
    });
    if (lRes.ok) state = lRes.state;
  }

  for (let s = 1; s <= 15; s++) {
    state = startNextSeason(state);
    if (s === 5 || s === 10 || s === 15) {
      const seenIds = new Set<string>();
      for (const p of Object.values(state.players)) {
        assert.equal(seenIds.has(p.id), false, `T${s}: zero ID duplicado (${p.id})`);
        seenIds.add(p.id);

        if (isPlayerRetired(p)) {
          assert.equal(p.clubId, null, `T${s}: aposentado ${p.id} sem clube ativo`);
          assert.equal(p.activeLoan ?? null, null, `T${s}: aposentado ${p.id} sem empréstimo ativo`);
          assert.equal(p.wage, 0, `T${s}: aposentado ${p.id} com salário zerado`);
          assert.equal(p.marketValue, 0, `T${s}: aposentado ${p.id} com valor de mercado zerado`);
          assert.ok(p.formationRecord, `T${s}: aposentado ${p.id} preserva formação`);
          assert.ok(Array.isArray(p.careerMilestones), `T${s}: aposentado ${p.id} preserva marcos`);
        }

        if (isYouthAcademyPlayer(p) && p.clubId !== state.userClubId && p.youthCategory) {
          const maxAge = YOUTH_CATEGORY_SPECS[p.youthCategory].maxAge;
          assert.ok(
            p.age <= maxAge,
            `T${s}: jovem de IA ${p.id} (${p.youthCategory} @ ${p.age}a) não ultrapassa limite ${maxAge}`,
          );
        }

        if (p.activeLoan) {
          assert.ok(state.clubs[p.activeLoan.originClubId], `T${s}: clube de origem do empréstimo válido`);
          assert.ok(state.clubs[p.activeLoan.loanClubId], `T${s}: clube de destino do empréstimo válido`);
          assert.notEqual(
            p.activeLoan.originClubId,
            p.activeLoan.loanClubId,
            `T${s}: empréstimo com origem e destino distintos`,
          );
        }
      }

      for (const c of Object.values(state.clubs)) {
        const lineups = [...c.tactics.starterIds, ...c.tactics.benchIds];
        assert.equal(c.tactics.starterIds.length, 11, `T${s}: ${c.id} mantém 11 titulares`);
        for (const pid of lineups) {
          const lp = state.players[pid];
          assert.ok(
            lp && isSeniorSquadPlayer(lp) && lp.clubId === c.id,
            `T${s}: escalação de ${c.id} contém apenas sêniores ativos pertencentes ao clube (${pid})`,
          );
        }
      }

      const compKeys = new Set<string>();
      for (const comp of state.ecosystem!.compensationLedger) {
        const key = `${comp.season}_${comp.round}_${comp.mechanism}_${comp.playerId}_${comp.toClubId}_${comp.recipientClubId}`;
        assert.equal(compKeys.has(key), false, `T${s}: zero duplicidade de compensação (${key})`);
        compKeys.add(key);
      }
    }
  }

  // Round-trip de persistência JSON preserva ecossistema, memória e históricos integralmente
  const serialized = JSON.stringify(state);
  const rehydrated = migrateFootballEcosystemState(JSON.parse(serialized));
  assert.equal(rehydrated.season, state.season);
  assert.equal(
    rehydrated.ecosystem!.history.hallOfFame.length,
    state.ecosystem!.history.hallOfFame.length,
  );
  assert.equal(
    rehydrated.ecosystem!.compensationLedger.length,
    state.ecosystem!.compensationLedger.length,
  );
  assert.equal(
    Object.keys(rehydrated.ecosystem!.regionalMemory).length,
    Object.keys(state.ecosystem!.regionalMemory).length,
  );
  assert.deepEqual(rehydrated.players[ownYouth.id].formationRecord, state.players[ownYouth.id].formationRecord);
});
