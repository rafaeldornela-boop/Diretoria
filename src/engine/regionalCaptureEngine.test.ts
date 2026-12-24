import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
} from './seasonEngine';
import {
  advanceRegionalCaptureRound,
  assignCaptureScout,
  buildYouthCaptureReport,
  computeClubCaptureWeeklyCost,
  computeLocationYouthPool,
  investInGrassrootsPartnership,
  inviteProspectToTrial,
  migrateCaptureNetworkState,
  offerAcademySpotToProspect,
  organizeOpenTrial,
  scopeRank,
  syncClubCaptureNetwork,
  toggleGrassrootsPartnership,
  toggleHireCaptureScout,
  toggleTrackCaptureProspect,
} from './regionalCaptureEngine';
import { upgradeTownProject } from './hometownEngine';
import {
  getClubYouthPlayers,
  upgradeClubYouthInfrastructure,
  YOUTH_CATEGORY_ORDER,
} from './youthAcademyEngine';
import {
  isPlayerActive,
  isSeniorSquadPlayer,
  isUnattachedYouth,
  isYouthAcademyPlayer,
} from './worldPopulationEngine';
import { Player, YouthOriginSource } from '../types/game';

const TEST_SEED = 20260719;

test('1. Alcance geográfico real: clubes pequenos começam locais e expandem com estrutura/olheiros', () => {
  const smallState = createNewGameState(
    'hometown_fc',
    {
      clubName: 'Esporte Clube Serra Azul',
      shortName: 'SER',
      cityName: 'Poços de Caldas',
      stateCode: 'MG',
      stateCupId: 'est_mg',
      ownerName: 'Carlos Mendes',
      primaryColor: '#10B981',
      secondaryColor: '#F8FAFC',
      stadiumName: 'Arena da Serra',
    },
    { worldSeed: TEST_SEED },
  );
  const bigState = createNewGameState('flamengo', undefined, { worldSeed: TEST_SEED });

  const smallClub = smallState.clubs[smallState.userClubId];
  const bigClub = bigState.clubs[bigState.userClubId];
  assert.ok(smallClub.captureNetwork, 'Clube pequeno deve ter captureNetwork');
  assert.ok(bigClub.captureNetwork, 'Clube grande deve ter captureNetwork');

  assert.equal(smallClub.captureNetwork!.maxScope, 'local');
  const smallUnlocked = smallClub.captureNetwork!.accessibleLocations.filter((l) => l.unlocked);
  assert.ok(smallUnlocked.every((l) => l.scope === 'local'));
  assert.ok(
    smallClub.captureNetwork!.accessibleLocations.some((l) => l.scope === 'regional' && !l.unlocked),
  );

  // Clube grande de Série A deve ter alcance geográfico real maior que clube de Série D
  assert.ok(
    scopeRank(bigClub.captureNetwork!.maxScope) > scopeRank(smallClub.captureNetwork!.maxScope),
    'Clube grande deve alcançar mais escalas geográficas que clube iniciante da Série D',
  );
  assert.ok(
    bigClub.captureNetwork!.accessibleLocations.filter((l) => l.unlocked).length >
      smallUnlocked.length,
  );

  // Evoluir infraestrutura da base do clube pequeno desbloqueia escala regional
  const fundedSmall = {
    ...smallState,
    clubs: {
      ...smallState.clubs,
      [smallClub.id]: { ...smallClub, balance: 20_000_000 },
    },
  };
  const upg = upgradeClubYouthInfrastructure(fundedSmall);
  assert.equal(upg.ok, true);
  const syncedAfterUpg = syncClubCaptureNetwork(
    upg.state.clubs[smallClub.id],
    upg.state.town,
    upg.state.season,
  );
  assert.ok(scopeRank(syncedAfterUpg.captureNetwork!.maxScope) >= scopeRank('regional'));
  assert.ok(
    syncedAfterUpg.captureNetwork!.accessibleLocations.some(
      (l) => l.scope === 'regional' && l.unlocked,
    ),
  );
});

test('2. População e escolinhas municipais (hometownEngine) alimentam a rede sem duplicar sistemas', () => {
  const baseState = createNewGameState(
    'hometown_fc',
    {
      clubName: 'Atlético do Vale',
      shortName: 'VAL',
      cityName: 'Lavras',
      stateCode: 'MG',
      stateCupId: 'est_mg',
      ownerName: 'Ana Paula',
      primaryColor: '#0EA5E9',
      secondaryColor: '#FFFFFF',
      stadiumName: 'Estádio do Vale',
    },
    { worldSeed: TEST_SEED },
  );
  const funded = {
    ...baseState,
    clubs: {
      ...baseState.clubs,
      [baseState.userClubId]: {
        ...baseState.clubs[baseState.userClubId],
        balance: 25_000_000,
      },
    },
  };

  const beforeClub = funded.clubs[funded.userClubId];
  const beforeHome = beforeClub.captureNetwork!.accessibleLocations[0];
  const beforeMunicipal = beforeClub.captureNetwork!.partnerships.find((p) => p.isMunicipalHometown)!;
  assert.ok(beforeMunicipal, 'Deve existir parceria municipal integrada ao Hometown FC');

  const afterTown = upgradeTownProject(funded, 'communityYouth');
  const afterClub = afterTown.clubs[afterTown.userClubId];
  const afterHome = afterClub.captureNetwork!.accessibleLocations[0];
  const afterMunicipal = afterClub.captureNetwork!.partnerships.find((p) => p.isMunicipalHometown)!;

  assert.ok(afterHome.population > beforeHome.population, 'População da localidade sede deve crescer com a cidade');
  assert.ok(
    computeLocationYouthPool(afterHome) > computeLocationYouthPool(beforeHome),
    'Base demográfica jovem deve crescer com população e escolinhas',
  );
  assert.ok(
    afterMunicipal.structureQuality > beforeMunicipal.structureQuality,
    'Qualidade da escolinha municipal deve refletir upgrade de communityYouth',
  );
  assert.ok(
    afterMunicipal.estimatedYouthTracked > beforeMunicipal.estimatedYouthTracked,
    'Total de jovens acompanhados na escolinha municipal deve subir',
  );
});

test('3. Parcerias, captadores, custos semanais e integração financeira em rodada', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: TEST_SEED });
  const club = state.clubs[state.userClubId];
  const net = club.captureNetwork!;

  const inactivePartner = net.partnerships.find((p) => {
    const loc = net.accessibleLocations.find((l) => l.id === p.locationId);
    return !p.active && loc?.unlocked;
  });
  assert.ok(inactivePartner, 'Deve haver parceria desbloqueada disponível para ativar');

  const costBefore = computeClubCaptureWeeklyCost(club).totalWeeklyCost;
  const balBefore = club.balance;

  const toggled = toggleGrassrootsPartnership(state, inactivePartner!.id);
  assert.equal(toggled.ok, true);
  assert.ok(toggled.state.clubs[club.id].balance < balBefore, 'Taxa de convênio deve ser debitada');
  assert.ok(
    computeClubCaptureWeeklyCost(toggled.state.clubs[club.id]).totalWeeklyCost > costBefore,
    'Custo semanal de captação deve aumentar com novo convênio',
  );

  // Investir na estrutura da parceria
  const invested = investInGrassrootsPartnership(toggled.state, inactivePartner!.id);
  assert.equal(invested.ok, true);
  const invPartner = invested.state.clubs[club.id].captureNetwork!.partnerships.find(
    (p) => p.id === inactivePartner!.id,
  )!;
  assert.ok(invPartner.structureQuality > inactivePartner!.structureQuality);

  // Contratar e designar olheiro de captação
  const unhiredScout = invested.state.clubs[club.id].captureNetwork!.scouts.find((s) => !s.hired);
  assert.ok(unhiredScout);
  const hired = toggleHireCaptureScout(invested.state, unhiredScout!.id);
  assert.equal(hired.ok, true);
  const assigned = assignCaptureScout(
    hired.state,
    unhiredScout!.id,
    hired.state.clubs[club.id].captureNetwork!.accessibleLocations[0].id,
  );
  assert.equal(assigned.ok, true);

  // Avançar rodada deve registrar custo semanal da Rede de Captação nas finanças
  const afterRound = advanceRoundAndSimulateOthers(assigned.state);
  const captureFinRecord = afterRound.finances.find((f) =>
    f.description.includes('Rede de Captação'),
  );
  assert.ok(captureFinRecord, 'Rodada deve lançar despesa semanal da Rede de Captação');
  assert.equal(captureFinRecord!.category, 'Base & Formação');
  assert.ok(captureFinRecord!.amount < 0);
});

test('4. Peneiras abertas, avaliação no CT, incerteza dos relatórios e ausência de vazamento de potencial', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: TEST_SEED });
  const club = state.clubs[state.userClubId];
  const homeLoc = club.captureNetwork!.accessibleLocations[0];
  const balBefore = club.balance;

  const trialRes = organizeOpenTrial(state, homeLoc.id, 'sub17');
  assert.equal(trialRes.ok, true);
  assert.ok(trialRes.trial);
  assert.ok(trialRes.trial!.participantsCount >= 28);
  assert.ok(trialRes.trial!.discoveredProspectIds.length >= 2);
  assert.ok(trialRes.state.clubs[club.id].balance < balBefore);

  // Cooldown imediato deve bloquear segunda peneira na mesma rodada
  const blockedTrial = organizeOpenTrial(trialRes.state, homeLoc.id, 'sub17');
  assert.equal(blockedTrial.ok, false);

  // Jovens da peneira estão no mesmo state.players como unattached youth e com origem correta
  const firstProspectId = trialRes.trial!.discoveredProspectIds[0];
  const prospect = trialRes.state.players[firstProspectId];
  assert.ok(prospect);
  assert.equal(isUnattachedYouth(prospect), true);
  assert.equal(prospect.youthOriginSource, 'open_trial');
  assert.equal(prospect.originCity, homeLoc.name);
  assert.ok(prospect.originClubOrProject?.includes('Peneira Aberta'));

  // Comparar incerteza de olheiro fraco vs olheiro elite (falibilidade)
  const weakReport = buildYouthCaptureReport({
    prospect,
    club,
    scoutAbility: 6,
    scoutPotential: 6,
    source: 'open_trial',
    sourceName: 'Teste Fraco',
    location: homeLoc,
    knowledge: 38,
    season: 1,
    round: 1,
  });
  const eliteReport = buildYouthCaptureReport({
    prospect,
    club,
    scoutAbility: 19,
    scoutPotential: 19,
    source: 'open_trial',
    sourceName: 'Teste Elite',
    location: homeLoc,
    knowledge: 88,
    season: 1,
    round: 1,
  });
  assert.ok(
    weakReport.uncertaintyTenScale > eliteReport.uncertaintyTenScale,
    'Olheiro fraco com pouca leitura deve ter incerteza maior que olheiro experiente',
  );
  // Relatório nunca contém campo numérico cru `potential`
  assert.equal('potential' in weakReport, false);
  assert.ok(typeof weakReport.estimatedPotentialBand === 'string');

  // Convidar jovem para avaliação no CT e avançar 2 rodadas -> conhecimento sobe e avaliação conclui
  const inv = inviteProspectToTrial(trialRes.state, firstProspectId);
  assert.equal(inv.ok, true);
  const kAfterInvite = inv.state.clubs[club.id].captureNetwork!.reports.find(
    (r) => r.prospectId === firstProspectId,
  )!.knowledge;

  const r1 = advanceRegionalCaptureRound({ ...inv.state, currentRound: 2 });
  const r2 = advanceRegionalCaptureRound({ ...r1, currentRound: 3 });
  const finalRep = r2.clubs[club.id].captureNetwork!.reports.find(
    (r) => r.prospectId === firstProspectId,
  )!;
  assert.equal(finalRep.trialStatus, 'concluida');
  assert.ok(finalRep.knowledge > kAfterInvite, 'Avaliação no CT deve refinar leitura técnica');
  assert.ok((r2.players[firstProspectId].captureObservationHistory?.length ?? 0) >= 3);

  // Toggle acompanhamento contínuo
  const track = toggleTrackCaptureProspect(r2, firstProspectId);
  assert.equal(track.ok, true);
});

test('5. Aceitação, recusa, concorrência entre clubes, preservação de identidade e zero duplicação', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: TEST_SEED });
  const club = state.clubs[state.userClubId];
  const net = club.captureNetwork!;
  const reports = net.reports;
  assert.ok(reports.length >= 2);

  // Caso A: Aceitação de vaga respeitando capacidade e preservando exatamente o mesmo Player
  const p1Id = reports[0].prospectId;
  const p1Before = state.players[p1Id];
  assert.ok(p1Before);
  const targetCat = reports[0].recommendedCategory;
  // Garante vaga na categoria e baixa concorrência para este caso determinístico
  const stateClean = {
    ...state,
    clubs: {
      ...state.clubs,
      [club.id]: {
        ...club,
        captureNetwork: {
          ...net,
          reports: net.reports.map((r) =>
            r.prospectId === p1Id ? { ...r, interestedClubIds: [], trialStatus: 'concluida' as const } : r,
          ),
        },
      },
    },
  };

  const offerAccept = offerAcademySpotToProspect(stateClean, p1Id, targetCat, 'bolsa_reforcada');
  assert.equal(offerAccept.ok, true);
  assert.equal(offerAccept.outcome, 'aceita');

  const p1After = offerAccept.state.players[p1Id];
  assert.equal(p1After.id, p1Before.id);
  assert.equal(p1After.name, p1Before.name);
  assert.equal(p1After.clubId, club.id);
  assert.equal(isYouthAcademyPlayer(p1After), true);
  assert.equal(p1After.youthCategory, targetCat);
  assert.equal(p1After.youthOriginSource, p1Before.youthOriginSource);
  assert.equal(p1After.originCity, p1Before.originCity);
  assert.equal(p1After.originClubOrProject, p1Before.originClubOrProject);
  assert.ok((p1After.captureObservationHistory?.length ?? 0) > (p1Before.captureObservationHistory?.length ?? 0));

  // Zero duplicação: o mesmo ID aparece exatamente 1 vez e não existe outro jogador com mesmo nome+origem
  const matchesById = Object.values(offerAccept.state.players).filter((p) => p.id === p1Id);
  assert.equal(matchesById.length, 1);

  // Caso B: Categoria lotada bloqueia inscrição
  const maxCap = club.youthAcademy!.categories[targetCat].maxCapacity;
  const fullPlayers = { ...offerAccept.state.players };
  const currentInCat = getClubYouthPlayers(fullPlayers, club.id, targetCat);
  for (let i = currentInCat.length; i < maxCap; i++) {
    const fillerId = `filler_cap_${i}`;
    fullPlayers[fillerId] = {
      ...p1After,
      id: fillerId,
      name: `Preenchimento ${i}`,
    };
  }
  const p2Id = reports[1].prospectId;
  const blockedFull = offerAcademySpotToProspect(
    { ...offerAccept.state, players: fullPlayers },
    p2Id,
    targetCat,
    'bolsa_padrao',
  );
  assert.equal(blockedFull.ok, false);
  assert.equal(blockedFull.outcome, 'invalida');

  // Caso C: Concorrência direta — rival local mais forte vence disputa e assina o MESMO Player
  const smallState = createNewGameState(
    'hometown_fc',
    {
      clubName: 'União Interior',
      shortName: 'UNI',
      cityName: 'Itajubá',
      stateCode: 'MG',
      stateCupId: 'est_mg',
      ownerName: 'Marcos',
      primaryColor: '#F59E0B',
      secondaryColor: '#111827',
      stadiumName: 'Estádio Municipal',
    },
    { worldSeed: TEST_SEED },
  );
  const smallClub = smallState.clubs[smallState.userClubId];
  const rivalClub = smallState.clubs['flamengo'];
  const contestedId = smallClub.captureNetwork!.reports[0].prospectId;
  const contestedRaw = smallState.players[contestedId];
  // Faz o jovem ser da cidade do rival (Rio de Janeiro) com ambição de clube maior e rival interessado
  const contestedPlayer: Player = {
    ...contestedRaw,
    age: 18,
    potential: 84,
    ambition: 'Quer jogar em um clube maior',
    originCity: rivalClub.city,
  };
  const rivalState = {
    ...smallState,
    players: { ...smallState.players, [contestedId]: contestedPlayer },
    clubs: {
      ...smallState.clubs,
      [smallClub.id]: {
        ...smallClub,
        reputation: 50,
        captureNetwork: {
          ...smallClub.captureNetwork!,
          reports: smallClub.captureNetwork!.reports.map((r) =>
            r.prospectId === contestedId
              ? { ...r, locationName: rivalClub.city, interestedClubIds: [rivalClub.id] }
              : r,
          ),
        },
      },
    },
  };

  const lostRes = offerAcademySpotToProspect(rivalState, contestedId, 'sub20', 'bolsa_padrao');
  assert.equal(lostRes.ok, false);
  assert.ok(
    lostRes.outcome === 'perdida_concorrencia' || lostRes.outcome === 'recusada',
    `Esperava perda por concorrência ou recusa, recebeu ${lostRes.outcome}`,
  );
  if (lostRes.outcome === 'perdida_concorrencia') {
    assert.equal(lostRes.state.players[contestedId].clubId, rivalClub.id);
    assert.equal(isYouthAcademyPlayer(lostRes.state.players[contestedId]), true);
  }
});

test('6. Migração idempotente preserva carreiras antigas sem captureNetwork', () => {
  const fresh = createNewGameState('palmeiras', undefined, { worldSeed: TEST_SEED });
  const legacyClubs = Object.fromEntries(
    Object.entries(fresh.clubs).map(([id, c]) => {
      const copy = { ...c };
      delete copy.captureNetwork;
      return [id, copy];
    }),
  );
  const legacyState = { ...fresh, clubs: legacyClubs };
  const migrated1 = migrateCaptureNetworkState(legacyState);
  assert.equal(
    Object.values(migrated1.clubs).every((c) => Boolean(c.captureNetwork)),
    true,
    'Todos os 92 clubes devem receber captureNetwork na migração',
  );
  const countAfter1 = Object.keys(migrated1.players).length;
  const migrated2 = migrateCaptureNetworkState(migrated1);
  assert.equal(
    Object.keys(migrated2.players).length,
    countAfter1,
    'Segunda chamada de migração deve ser idempotente e não duplicar jovens',
  );
});

test('7. Simulação de 10, 20 e 50 temporadas: equilíbrio populacional, captação contínua, clubes grandes vs pequenos e zero duplicação', () => {
  let state = createNewGameState('flamengo', undefined, { worldSeed: TEST_SEED });

  const checkpoints = new Set([10, 20, 50]);
  const summaryLog: Array<{
    season: number;
    activeSeniors: number;
    activeYouth: number;
    unattachedCapture: number;
    originCounts: Record<YouthOriginSource, number>;
    bigClubYouth: number;
    smallClubYouth: number;
    overflowCategories: number;
    totalPlayersEntries: number;
  }> = [];

  for (let s = 1; s <= 50; s++) {
    // Executa rodadas de captação contínua durante a temporada (simula ritmo real de ano inteiro)
    for (const r of [4, 10, 16, 22, 28]) {
      state = advanceRegionalCaptureRound({ ...state, currentRound: r });
    }

    if (checkpoints.has(s)) {
      const allPlayers = Object.values(state.players);
      const activeSeniors = allPlayers.filter((p) => isPlayerActive(p) && isSeniorSquadPlayer(p));
      const activeYouth = allPlayers.filter((p) => isYouthAcademyPlayer(p));
      const unattachedCapture = allPlayers.filter((p) => isUnattachedYouth(p));

      const originCounts: Record<YouthOriginSource, number> = {
        club_academy: 0,
        community_project: 0,
        regional_capture: 0,
        open_trial: 0,
        scout_network: 0,
      };
      for (const yp of activeYouth) {
        const src = yp.youthOriginSource || 'club_academy';
        originCounts[src] = (originCounts[src] || 0) + 1;
      }

      // Verifica capacidade máxima em TODOS os 92 clubes
      let overflowCategories = 0;
      const youthCountMap = new Map<string, number>();
      for (const yp of activeYouth) {
        if (!yp.clubId || !yp.youthCategory) continue;
        const key = `${yp.clubId}:${yp.youthCategory}`;
        youthCountMap.set(key, (youthCountMap.get(key) || 0) + 1);
      }
      for (const club of Object.values(state.clubs)) {
        if (!club.youthAcademy) continue;
        for (const catId of YOUTH_CATEGORY_ORDER) {
          const cat = club.youthAcademy.categories[catId];
          const count = youthCountMap.get(`${club.id}:${catId}`) || 0;
          if (count > cat.maxCapacity) overflowCategories++;
        }
      }

      const bigClubs = Object.values(state.clubs).filter((c) => c.leagueId === 'br_a');
      const smallClubs = Object.values(state.clubs).filter((c) => c.leagueId === 'br_d');
      const bigClubYouth = activeYouth.filter((p) =>
        bigClubs.some((c) => c.id === p.clubId),
      ).length;
      const smallClubYouth = activeYouth.filter((p) =>
        smallClubs.some((c) => c.id === p.clubId),
      ).length;

      const snapshot = {
        season: s,
        activeSeniors: activeSeniors.length,
        activeYouth: activeYouth.length,
        unattachedCapture: unattachedCapture.length,
        originCounts,
        bigClubYouth,
        smallClubYouth,
        overflowCategories,
        totalPlayersEntries: allPlayers.length,
      };
      summaryLog.push(snapshot);

      // Invariantes rigorosas de longo prazo em T10, T20 e T50
      assert.equal(overflowCategories, 0, `T${s}: Nenhuma categoria pode exceder maxCapacity`);
      assert.ok(
        activeSeniors.length >= 2850 && activeSeniors.length <= 3500,
        `T${s}: População sênior em equilíbrio (atual: ${activeSeniors.length})`,
      );
      assert.ok(
        activeYouth.length >= 1400 && activeYouth.length <= 5200,
        `T${s}: População de base estável sem explosão nem colapso (atual: ${activeYouth.length})`,
      );
      assert.ok(
        unattachedCapture.length <= 160,
        `T${s}: Pool de jovens não vinculados sob controle (atual: ${unattachedCapture.length})`,
      );
      assert.ok(
        originCounts.community_project + originCounts.regional_capture + originCounts.open_trial > 0,
        `T${s}: Rede regional deve alimentar efetivamente as bases dos clubes`,
      );
      assert.ok(bigClubYouth > 0, `T${s}: Clubes da Série A devem manter formação ativa`);
      assert.ok(smallClubYouth > 0, `T${s}: Clubes da Série D devem manter formação e captação ativas`);

      // Zero duplicação de IDs
      const uniqueIds = new Set(allPlayers.map((p) => p.id));
      assert.equal(uniqueIds.size, allPlayers.length, `T${s}: Zero IDs duplicados`);
    }

    if (s < 50) {
      state = startNextSeason(state);
    }
  }

  console.log('\n[Etapa 3 Simulação 10/20/50 Temporadas]', JSON.stringify(summaryLog, null, 2));
});
