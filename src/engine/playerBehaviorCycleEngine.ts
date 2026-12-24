import type {
  ActivePersonalLifeEffect,
  CoachRelationshipState,
  DressingRoomState,
  GameState,
  LegalStatus,
  NewsArticle,
  PendingBehavioralSituation,
  PersonalLeaveReason,
  PersonalLeaveUrgency,
  PersonalLifeEventKind,
  Player,
  PlayerBehavioralProfile,
  PlayerBehavioralPromise,
  PlayerPersonalLife,
} from '../types/game';
import { clamp, createSeededRng } from './deterministicRng';
import {
  isPlayerActive,
  isSeniorSquadPlayer,
  isYouthAcademyPlayer,
} from './playerEligibility';
import { isPlayerUnavailableDueToInjury, resolveClubMedicalSupport } from './injuryEngine';
import { createBehavioralNewsArticle, prependNewsArticles } from './newsEngine';
import { evaluatePlayerMedicalBehaviorRound } from './playerMedicalBehaviorEngine';
import {
  MAX_PENDING_SITUATIONS,
  getPersonalityTraits,
  deriveCoachRelationStatus,
  derivePlayerSituationTag,
  deriveSquadStandingLabel,
  recordPlayerMemory,
  computeDressingRoomAtmosphere,
  buildInitialDressingRoom,
  migrateBehavioralSystemState,
} from './playerBehaviorCore';
import {
  pickEligiblePersonalEvent,
  pickEligibleDisciplinaryEvent,
  pickUltraRareLegalEvent,
  applyPersonalLifeEvent,
} from './playerPersonalLifeEngine';
import {
  createPersonalLeaveRequest,
  isPlayerOnLeaveRequestCooldown,
  processAutonomousDepartmentLeaveRequests,
} from './playerPersonalLeaveEngine';
import {
  computeIgnoredSituationOutcome,
  evaluatePlayerInitiativesForRound,
  INITIATIVE_COOLDOWN_ROUNDS,
  isInitiativeOnCooldown,
  isPendingSituationStillValid,
  makeInitiativeCooldownKey,
  MAX_IGNORED_SITUATION_IDS,
  processPendingCoachReferrals,
  pruneInitiativeCooldowns,
  recordInitiativeCooldown,
} from './playerInitiativeEngine';
import {
  computeIgnoredOutreachOutcome,
  evaluateAgentOutreachesForRound,
  isAgentOutreachStillValid,
  makeAgentOutreachCooldownKey,
  MAX_IGNORED_OUTREACH_IDS,
  MAX_RETAINED_OUTREACHES,
  pruneAgentOutreachCooldowns,
  recordAgentOutreachCooldown,
} from './agentRelationshipEngine';

/**
 * Round-by-round and season-rollover behavioral simulation processors.
 */

/**
 * Single source of truth for settling `activeLegalStatus` ONLY after an
 * effect's duration has genuinely expired:
 * - 'nenhum' / 'arquivado': preserved.
 * - 'suspeita' / 'investigacao': archived neutrally ('arquivado').
 * - 'acusacao' / 'condenacao': always preserved (never downgraded or cleared).
 * - disciplinary without formal legal status: cleared to 'nenhum'.
 */
function settleExpiredEffectLegalStatus(
  currentLegalStatus: LegalStatus | undefined,
  expiredEffect: ActivePersonalLifeEffect,
): LegalStatus | undefined {
  if (currentLegalStatus === 'condenacao' || expiredEffect.legalStatus === 'condenacao') {
    return 'condenacao';
  }
  if (currentLegalStatus === 'acusacao' || expiredEffect.legalStatus === 'acusacao') {
    return 'acusacao';
  }
  if (currentLegalStatus === 'arquivado' || expiredEffect.legalStatus === 'arquivado') {
    return 'arquivado';
  }
  if (expiredEffect.legalStatus === 'suspeita' || expiredEffect.legalStatus === 'investigacao') {
    return 'arquivado';
  }
  if (expiredEffect.category === 'disciplinar') {
    if (currentLegalStatus === 'suspeita' || currentLegalStatus === 'investigacao') {
      return currentLegalStatus;
    }
    return 'nenhum';
  }
  return currentLegalStatus;
}

/**
 * Weekly/Round behavioral processor called once per completed round in seasonEngine.ts.
 */
export function advanceBehavioralRound(state: GameState, completedRound: number): GameState {
  const migrated = migrateBehavioralSystemState(state);
  const userClub = migrated.clubs[migrated.userClubId];
  const system = migrated.behaviorSystem;
  if (!userClub || !system) return migrated;

  const rng = createSeededRng(
    `beh_round_${migrated.worldSeed || 1}_s${migrated.season}_r${completedRound}`,
  );
  const nextPlayers: Record<string, Player> = { ...migrated.players };
  const nextPlayerTrust: Record<string, number> = { ...(migrated.playerTrust || {}) };
  let nextNegotiations = migrated.negotiations ? { ...migrated.negotiations } : undefined;
  const generatedNews: NewsArticle[] = [];
  const processedIds = new Set(system.processedEventIds);

  const pushUniqueNews = (article: NewsArticle) => {
    if (!processedIds.has(article.id)) {
      processedIds.add(article.id);
      generatedNews.push(article);
    }
  };

  // Inspect user's match(es) from completedRound (supports irregular calendars & doubleheaders)
  const userFixtures = migrated.fixtures.filter(
    (f) =>
      f.round === completedRound &&
      f.played &&
      (f.homeClubId === userClub.id || f.awayClubId === userClub.id),
  );
  const userMatchesPlayed = userFixtures.length;
  const userFixture = userFixtures[userFixtures.length - 1];
  const userIsHome = userFixture ? userFixture.homeClubId === userClub.id : false;
  const userGoals = userFixture ? (userIsHome ? userFixture.homeGoals ?? 0 : userFixture.awayGoals ?? 0) : 0;
  const oppGoals = userFixture ? (userIsHome ? userFixture.awayGoals ?? 0 : userFixture.homeGoals ?? 0) : 0;
  const userOutcome: 'win' | 'draw' | 'loss' | 'none' = !userFixture
    ? 'none'
    : userGoals > oppGoals
      ? 'win'
      : userGoals < oppGoals
        ? 'loss'
        : 'draw';

  const reportPlayers = userFixture?.report?.players || {};
  const mvpId = userFixture?.report?.highlights.mvpPlayerId;
  const starterSet = new Set(userClub.tactics.starterIds);

  const dr = {
    ...system.dressingRooms[userClub.id],
    relations: [...(system.dressingRooms[userClub.id]?.relations || [])],
  };

  // Positive leadership presence buffers defeat fallout
  const leaderPlayers = dr.leaderIds
    .map((id) => nextPlayers[id])
    .filter((p): p is Player => Boolean(p && p.clubId === userClub.id));
  const hasPositiveLeaderBuffer = leaderPlayers.some(
    (l) => getPersonalityTraits(l).leadership >= 74 && (l.behavior?.coachRelation.trust ?? 65) >= 60,
  );

  let nextCooldowns: Record<string, { season: number; round: number }> = {
    ...(system.initiativeCooldowns || {}),
  };
  let ignoredIds = [...(system.ignoredSituationIds || [])];
  const ignoredIdSet = new Set(ignoredIds);

  const pendingSituations: PendingBehavioralSituation[] = [];
  for (const sit of system.pendingSituations) {
    if (sit.resolved) continue;

    // 1. Revalidate context FIRST against current player/club reality (ignoring deadline).
    // Mirror post-match bench-streak reset on a read-only copy when the athlete actually started this round.
    let validationPlayers = nextPlayers;
    if (sit.targetType === 'player') {
      const perfForSit = reportPlayers[sit.entityId];
      const rawP = nextPlayers[sit.entityId];
      if (perfForSit?.started && rawP?.behavior && rawP.behavior.coachRelation.consecutiveBenchRounds > 0) {
        validationPlayers = {
          ...nextPlayers,
          [sit.entityId]: {
            ...rawP,
            behavior: {
              ...rawP.behavior,
              coachRelation: {
                ...rawP.behavior.coachRelation,
                consecutiveBenchRounds: 0,
              },
            },
          },
        };
      }
    }
    const contextualValidity = isPendingSituationStillValid(
      { ...migrated, players: validationPlayers },
      sit,
      { ignoreExpiration: true },
    );
    if (!contextualValidity.valid) {
      // Situation lost validity (e.g. player won starting spot, renewed, transferred, promoted, injured).
      // Close/remove WITHOUT any ignored-demand penalty and WITHOUT adding to ignoredSituationIds.
      continue;
    }

    // 2. Only still-valid situations that exceeded their deadline incur calibrated ignored consequences.
    const isExpired =
      migrated.season > sit.createdSeason ||
      (migrated.season === sit.createdSeason && migrated.currentRound > sit.expiresRound);
    if (isExpired) {
      if (sit.targetType === 'player' && !ignoredIdSet.has(sit.id)) {
        const p = nextPlayers[sit.entityId];
        if (p && p.clubId === userClub.id && isPlayerActive(p) && p.behavior) {
          nextPlayers[sit.entityId] = computeIgnoredSituationOutcome(
            p,
            sit,
            migrated.season,
            completedRound,
          );
          const cdKey = sit.cooldownKey || makeInitiativeCooldownKey(sit.entityId, sit.kind);
          nextCooldowns = recordInitiativeCooldown(
            nextCooldowns,
            cdKey,
            migrated.season,
            completedRound,
          );
        }
        ignoredIdSet.add(sit.id);
        ignoredIds.push(sit.id);
      }
      continue;
    }

    // 3. Keep valid, unexpired open situations within bounded cap.
    if (pendingSituations.length < MAX_PENDING_SITUATIONS) {
      pendingSituations.push(sit);
    }
  }
  if (ignoredIds.length > MAX_IGNORED_SITUATION_IDS) {
    ignoredIds = ignoredIds.slice(ignoredIds.length - MAX_IGNORED_SITUATION_IDS);
  }

  const addSituation = (sit: Omit<PendingBehavioralSituation, 'resolved'>) => {
    if (
      pendingSituations.some(
        (s) => s.entityId === sit.entityId && s.kind === sit.kind && !s.resolved,
      )
    ) {
      return;
    }
    const cdKey = sit.cooldownKey || makeInitiativeCooldownKey(sit.entityId, sit.kind);
    const minCd = INITIATIVE_COOLDOWN_ROUNDS[sit.kind];
    if (
      minCd &&
      isInitiativeOnCooldown(
        nextCooldowns,
        cdKey,
        migrated.season,
        completedRound,
        minCd,
        migrated.totalRounds || 38,
      )
    ) {
      return;
    }
    if (pendingSituations.length >= MAX_PENDING_SITUATIONS) return;
    pendingSituations.push({ ...sit, cooldownKey: cdKey, resolved: false });
    nextCooldowns = recordInitiativeCooldown(nextCooldowns, cdKey, migrated.season, completedRound);
  };

  const userActivePlayers = Object.values(nextPlayers).filter(
    (p) => p.clubId === userClub.id && isPlayerActive(p),
  );
  const userSeniorPlayers = userActivePlayers.filter(isSeniorSquadPlayer);
  const userYouthPlayers = userActivePlayers.filter(isYouthAcademyPlayer);
  const userMedSupport = resolveClubMedicalSupport(migrated, userClub.id);

  // 1. Update each player's coach relationship, promises, personal life cooldown, and personality-driven morale
  const completedLeaveIds = new Set<string>();
  let nextLeaveRequests = (system.leaveRequests || []).filter((r) => {
    const reqPlayer = nextPlayers[r.playerId];
    return Boolean(reqPlayer && reqPlayer.clubId === userClub.id && isPlayerActive(reqPlayer));
  });
  for (const rawPlayer of userActivePlayers) {
    let p = nextPlayers[rawPlayer.id];
    if (!p?.behavior) continue;

    const traits = getPersonalityTraits(p);
    const isYouth = isYouthAcademyPlayer(p);
    const isStarter = starterSet.has(p.id);
    const perf = reportPlayers[p.id];
    const playedMatch = Boolean(perf && perf.minutes > 0);
    const startedMatch = Boolean(perf?.started);
    const matchRating = perf?.rating ?? 0;

    const rel = { ...p.behavior.coachRelation };
    const life = { ...p.behavior.personalLife };
    let moraleDelta = 0;

    // Gradual city adaptation progress
    if (life.cityAdaptation < 92) {
      const adaptGain = traits.sociability >= 68 ? 2 : 1;
      life.cityAdaptation = clamp(life.cityAdaptation + adaptGain, 0, 100);
    }

    // Active personal life effect tick
    if (life.activeEffect && life.activeEffect.roundsRemaining > 0) {
      moraleDelta += Math.round(life.activeEffect.moraleModifier * 0.5);
      const remaining = life.activeEffect.roundsRemaining - 1;
      const prevUnavailable = life.activeEffect.unavailableRoundsRemaining ?? 0;
      const nextUnavailable =
        prevUnavailable > 0 && userMatchesPlayed > 0
          ? Math.max(0, prevUnavailable - userMatchesPlayed)
          : prevUnavailable;
      if (remaining > 0 || nextUnavailable > 0) {
        life.activeEffect = {
          ...life.activeEffect,
          roundsRemaining: Math.max(remaining, nextUnavailable),
          unavailableRoundsRemaining: nextUnavailable > 0 ? nextUnavailable : undefined,
        };
      } else {
        // Expired unconfirmed suspicion/investigation archives neutrally; formal charges
        // ('acusacao', 'condenacao') and 'arquivado' are strictly preserved.
        life.activeLegalStatus = settleExpiredEffectLegalStatus(
          life.activeLegalStatus,
          life.activeEffect,
        );
        life.activeEffect = null;
      }
    }

    // Active approved personal leave tick (distinct from injury/suspension/indiscipline)
    const leaveStartSeason = life.activeLeave?.startedSeason ?? migrated.season;
    const leaveHasStarted =
      life.activeLeave &&
      (migrated.season > leaveStartSeason ||
        (migrated.season === leaveStartSeason && completedRound >= life.activeLeave.startedRound));
    if (life.activeLeave && leaveHasStarted) {
      const medicallyOut = isPlayerUnavailableDueToInjury(p);
      const prevLeaveMatches = life.activeLeave.matchesRemaining;
      // Do NOT decrement leave matches while a medical injury already prevents the player from playing
      const nextLeaveMatches =
        prevLeaveMatches > 0 && userMatchesPlayed > 0 && !medicallyOut
          ? Math.max(0, prevLeaveMatches - userMatchesPlayed)
          : prevLeaveMatches;
      const prevTrainingDays = life.activeLeave.trainingDaysRemaining;
      const trainingStep = medicallyOut ? 0 : userMatchesPlayed > 0 ? userMatchesPlayed * 3 : 1;
      const nextTrainingDays = Math.max(0, prevTrainingDays - trainingStep);

      if (nextLeaveMatches > 0 || nextTrainingDays > 0) {
        life.activeLeave = {
          ...life.activeLeave,
          matchesRemaining: nextLeaveMatches,
          trainingDaysRemaining: nextTrainingDays,
        };
      } else {
        completedLeaveIds.add(life.activeLeave.requestId);
        life.activeLeave = null;
      }
    }

    if (!isYouth && userOutcome !== 'none') {
      // Played vs benched reaction driven by personality
      if (playedMatch) {
        rel.consecutiveBenchRounds = 0;
        rel.opportunitySatisfaction = clamp(
          rel.opportunitySatisfaction + (startedMatch ? 3 : 1),
          10,
          100,
        );
        rel.fairnessPerception = clamp(rel.fairnessPerception + 1, 10, 100);

        if (matchRating >= 7.4) {
          rel.trust = clamp(rel.trust + 2, 5, 100);
          rel.respect = clamp(rel.respect + 2, 5, 100);
          moraleDelta += 2;
        }

        // Temperamental / vain player reaction to early substitution (< 65 min, not injured, not sent off)
        const subbedEarly = Boolean(
          perf?.subbedEarlyFriction ||
            (perf?.started &&
              perf.subbedOutMinute &&
              perf.subbedOutMinute <= 64 &&
              !perf.injured &&
              perf.redCards === 0),
        );
        if (subbedEarly && (traits.temperament <= 46 || traits.vanity >= 74) && traits.professionalism < 78) {
          rel.subbedEarlyFriction += 1;
          rel.fairnessPerception = clamp(rel.fairnessPerception - 5, 10, 100);
          rel.trust = clamp(rel.trust - 3, 5, 100);
          moraleDelta -= 4;
          p = recordPlayerMemory(p, {
            id: `mem_sub_${migrated.season}_${completedRound}_${p.id}`,
            season: migrated.season,
            round: completedRound,
            kind: 'substituicao',
            summary: `Ficou visivelmente incomodado ao ser substituído aos ${perf?.subbedOutMinute || 60}' na rodada ${completedRound}.`,
            sentiment: 'negativo',
            impactWeight: 5,
          });
          if (rel.subbedEarlyFriction >= 1 && rng() < 0.65) {
            addSituation({
              id: `sit_sub_${migrated.season}_${completedRound}_${p.id}`,
              targetType: 'player',
              entityId: p.id,
              entityName: p.name,
              entitySubtitle: `${p.position} · ${p.age} anos`,
              kind: 'substituicao_tensa',
              urgency: 'media',
              headline: `${p.name} questiona substituição precoce`,
              summary: `Incomodado por sair antes do esperado no último jogo, ${p.name} pediu para conversar sobre sua leitura da partida.`,
              createdSeason: migrated.season,
              createdRound: completedRound,
              expiresRound: migrated.currentRound + 2,
            });
          }
        } else if (rel.subbedEarlyFriction > 0 && startedMatch && (!perf?.subbedOutMinute || perf.subbedOutMinute >= 75)) {
          rel.subbedEarlyFriction = Math.max(0, rel.subbedEarlyFriction - 1);
        }
      } else if (p.fitness >= 65 && !((p.activeInjury?.roundsRemaining ?? 0) > 0)) {
        rel.consecutiveBenchRounds += 1;
        const ambitionPressure =
          traits.ambition >= 74 || p.ambition === 'Quer ser a estrela do time'
            ? 3.5
            : traits.ambition >= 58 || p.ambition === 'Quer ser titular'
              ? 2
              : 0.5;
        const loyaltyBuffer = traits.loyalty >= 75 || p.ambition === 'Aceita ser reserva' ? 0.5 : 1;
        const drop = Math.round(ambitionPressure * loyaltyBuffer);
        if (drop > 0) {
          rel.opportunitySatisfaction = clamp(rel.opportunitySatisfaction - drop, 8, 100);
          if (rel.consecutiveBenchRounds >= 3) {
            rel.fairnessPerception = clamp(rel.fairnessPerception - Math.ceil(drop * 0.6), 8, 100);
            moraleDelta -= Math.min(4, drop);
          }
        }
      }

      // Vanity check: vain star annoyed if another player steals MVP spotlight while they played poorly/benched
      if (
        mvpId &&
        mvpId !== p.id &&
        traits.vanity >= 76 &&
        traits.loyalty < 65 &&
        (!playedMatch || matchRating < 6.4) &&
        rng() < 0.16
      ) {
        moraleDelta -= 2;
        rel.fairnessPerception = clamp(rel.fairnessPerception - 2, 10, 100);
      }

      // Team outcome reaction differentiated by professionalism, resilience, and leadership buffer
      if (userOutcome === 'win') {
        rel.projectIdentification = clamp(rel.projectIdentification + 1, 10, 100);
        rel.respect = clamp(rel.respect + 1, 10, 100);
        moraleDelta += traits.competitiveness >= 70 ? 2 : 1;
      } else if (userOutcome === 'loss') {
        let lossPenalty = traits.resilience >= 74 || traits.professionalism >= 78 ? 1 : 3;
        if (hasPositiveLeaderBuffer && lossPenalty > 1) lossPenalty -= 1;
        moraleDelta -= lossPenalty;
        if (traits.professionalism < 60) {
          rel.respect = clamp(rel.respect - 1, 10, 100);
        }
      }
    } else if (isYouth) {
      // Youth players steadily build confidence or hunger depending on training & mentorship
      const hasMentor = dr.relations.some(
        (r) => r.type === 'mentoria' && (r.playerAId === p.id || r.playerBId === p.id),
      );
      if (hasMentor) {
        rel.projectIdentification = clamp(rel.projectIdentification + 1, 20, 100);
        moraleDelta += 1;
      }
      if (p.age >= 18 && traits.ambition >= 74 && rng() < 0.08) {
        addSituation({
          id: `sit_youth_${migrated.season}_${completedRound}_${p.id}`,
          targetType: 'player',
          entityId: p.id,
          entityName: p.name,
          entitySubtitle: `Base (${p.youthCategory?.toUpperCase() || 'SUB-20'}) · ${p.position}`,
          kind: 'oportunidade_base',
          urgency: 'media',
          headline: `${p.name} pede oportunidade no profissional`,
          summary: `Destaque nos treinos da base, ${p.name} procurou a comissão para saber se terá chances no time principal.`,
          createdSeason: migrated.season,
          createdRound: completedRound,
          expiresRound: migrated.currentRound + 3,
        });
      }
    }

    // Evaluate active behavioral promises
    const nextPromises: PlayerBehavioralPromise[] = [];
    for (const pr of p.behavior?.activePromises || []) {
      if (pr.status !== 'ativa') {
        nextPromises.push(pr);
        continue;
      }
      let updatedPr = { ...pr };
      if (pr.kind === 'mais_minutos' || pr.kind === 'titularidade') {
        const hit = pr.kind === 'titularidade' ? startedMatch : playedMatch;
        if (hit) {
          updatedPr.progressMatches = (updatedPr.progressMatches || 0) + 1;
        }
        const target = pr.targetMatches || 2;
        if ((updatedPr.progressMatches || 0) >= target) {
          updatedPr.status = 'cumprida';
          rel.trust = clamp(rel.trust + 9, 5, 100);
          rel.respect = clamp(rel.respect + 6, 5, 100);
          rel.fairnessPerception = clamp(rel.fairnessPerception + 8, 5, 100);
          moraleDelta += 5;
          p = recordPlayerMemory(p, {
            id: `mem_pr_ok_${pr.id}`,
            season: migrated.season,
            round: completedRound,
            kind: 'promessa_cumprida',
            summary: `Promessa cumprida: ${pr.description}`,
            sentiment: 'positivo',
            impactWeight: 8,
          });
        } else if (
          migrated.season > pr.deadlineSeason ||
          (migrated.season === pr.deadlineSeason && completedRound >= pr.deadlineRound)
        ) {
          updatedPr.status = 'quebrada';
          rel.trust = clamp(rel.trust - 14, 5, 100);
          rel.respect = clamp(rel.respect - 8, 5, 100);
          rel.fairnessPerception = clamp(rel.fairnessPerception - 12, 5, 100);
          moraleDelta -= 8;
          p = recordPlayerMemory(p, {
            id: `mem_pr_fail_${pr.id}`,
            season: migrated.season,
            round: completedRound,
            kind: 'promessa_quebrada',
            summary: `Promessa descumprida: ${pr.description}`,
            sentiment: 'negativo',
            impactWeight: 9,
          });
          addSituation({
            id: `sit_pr_fail_${pr.id}`,
            targetType: 'player',
            entityId: p.id,
            entityName: p.name,
            entitySubtitle: `${p.position} · ${p.age} anos`,
            kind: 'promessa_quebrada',
            urgency: 'alta',
            headline: `${p.name} cobra promessa não cumprida`,
            summary: `O prazo combinado para "${pr.description}" venceu e ${p.name} demonstrou frustração com a palavra dada.`,
            createdSeason: migrated.season,
            createdRound: completedRound,
            expiresRound: migrated.currentRound + 3,
          });
          pushUniqueNews(
            createBehavioralNewsArticle({
              id: `news_beh_pr_fail_${pr.id}`,
              season: migrated.season,
              round: completedRound,
              category: 'diretoria',
              headline: `Clima pesado: ${p.name} demonstra frustração por promessa não cumprida no ${userClub.shortName}`,
              summary: `Fontes próximas ao vestiário indicam que ${p.name} esperava receber a sequência prometida nas últimas rodadas e pediu reunião interna.`,
              relatedClubId: userClub.id,
              relatedPlayerId: p.id,
            }),
          );
        }
      } else if (pr.kind === 'espaco_base') {
        if (p.squadLevel === 'senior') {
          updatedPr.status = 'cumprida';
          rel.trust = clamp(rel.trust + 10, 5, 100);
          moraleDelta += 6;
          p = recordPlayerMemory(p, {
            id: `mem_pr_base_ok_${pr.id}`,
            season: migrated.season,
            round: completedRound,
            kind: 'promessa_cumprida',
            summary: 'Recebeu a promoção prometida para o elenco profissional.',
            sentiment: 'positivo',
            impactWeight: 8,
          });
        } else if (
          migrated.season > pr.deadlineSeason ||
          (migrated.season === pr.deadlineSeason && completedRound >= pr.deadlineRound)
        ) {
          updatedPr.status = 'quebrada';
          rel.trust = clamp(rel.trust - 10, 5, 100);
          moraleDelta -= 5;
          p = recordPlayerMemory(p, {
            id: `mem_pr_base_fail_${pr.id}`,
            season: migrated.season,
            round: completedRound,
            kind: 'promessa_quebrada',
            summary: 'Esperava espaço no profissional dentro do prazo combinado e não foi promovido.',
            sentiment: 'negativo',
            impactWeight: 7,
          });
        }
      } else if (
        migrated.season > pr.deadlineSeason ||
        (migrated.season === pr.deadlineSeason && completedRound >= pr.deadlineRound)
      ) {
        if (pr.kind === 'transferencia' && p.isTransferListed) {
          updatedPr.status = 'cumprida';
          rel.respect = clamp(rel.respect + 4, 5, 100);
        } else if (pr.kind === 'resolucao_conflito') {
          const stillHasConflict = dr.relations.some(
            (r) => r.type === 'conflito' && (r.playerAId === p.id || r.playerBId === p.id),
          );
          updatedPr.status = stillHasConflict ? 'quebrada' : 'cumprida';
          if (updatedPr.status === 'cumprida') {
            rel.trust = clamp(rel.trust + 6, 5, 100);
          } else {
            rel.trust = clamp(rel.trust - 8, 5, 100);
          }
        }
      }
      nextPromises.push(updatedPr);
    }

    // Recompute coach relationship status
    rel.lastUpdatedSeason = migrated.season;
    rel.lastUpdatedRound = completedRound;
    const { status, statusLabel } = deriveCoachRelationStatus(rel);
    const updatedCoachRel: CoachRelationshipState = {
      ...rel,
      status,
      statusLabel,
    };

    // Trigger proactive unhappy-reserve situation for restless ambitious/competitive players
    if (
      !isYouth &&
      !isStarter &&
      rel.consecutiveBenchRounds >= 3 &&
      rel.opportunitySatisfaction <= 48 &&
      traits.ambition >= 62 &&
      !nextPromises.some((pr) => pr.status === 'ativa' && (pr.kind === 'mais_minutos' || pr.kind === 'titularidade')) &&
      rng() < 0.42
    ) {
      addSituation({
        id: `sit_bench_${migrated.season}_${completedRound}_${p.id}`,
        targetType: 'player',
        entityId: p.id,
        entityName: p.name,
        entitySubtitle: `${p.position} · ${p.age} anos`,
        kind: 'reserva_insatisfeito',
        urgency: rel.consecutiveBenchRounds >= 5 ? 'alta' : 'media',
        headline: `${p.name} quer conversar sobre falta de minutos`,
        summary: `Sem atuar como esperava nas últimas rodadas, ${p.name} procurou o comando para entender seu espaço no elenco.`,
        createdSeason: migrated.season,
        createdRound: completedRound,
        expiresRound: migrated.currentRound + 3,
      });
      if (rel.consecutiveBenchRounds >= 4 && rng() < 0.45) {
        pushUniqueNews(
          createBehavioralNewsArticle({
            id: `news_beh_unhappy_${migrated.season}_${completedRound}_${p.id}`,
            season: migrated.season,
            round: completedRound,
            category: 'diretoria',
            headline: `Inquietação no elenco: ${p.name} busca mais espaço no ${userClub.shortName}`,
            summary: `Pouco aproveitado nas últimas rodadas, ${p.name} manifestou internamente o desejo de receber mais minutos em campo.`,
            relatedClubId: userClub.id,
            relatedPlayerId: p.id,
          }),
        );
      }
    }

    // Etapa 7.7: Individualized health & recovery behavioral consequences
    let nextMedicalPsychology = p.behavior?.medicalPsychology;
    if (!isYouth) {
      const medOutcome = evaluatePlayerMedicalBehaviorRound({
        state: migrated,
        player: p,
        completedRound,
        userFixture,
        playedMinutes: perf?.minutes ?? 0,
        matchRating,
        isStarter,
        consecutiveBenchRounds: updatedCoachRel.consecutiveBenchRounds,
        coachTrust: updatedCoachRel.trust,
        trainingLevel: userMedSupport.trainingLevel,
        hasFitnessCoach: userMedSupport.fitnessCoachRating !== null,
        healthParkLevel: userMedSupport.healthParkLevel,
        fitnessCoachRating: userMedSupport.fitnessCoachRating,
        doctorRating: userMedSupport.doctorRating,
        physioRating: userMedSupport.physioRating,
      });
      nextMedicalPsychology = medOutcome.medicalPsychology;
      if (medOutcome.changed || medOutcome.moraleDelta !== 0) {
        moraleDelta += medOutcome.moraleDelta;
        updatedCoachRel.trust = clamp(updatedCoachRel.trust + medOutcome.coachRelDelta.trust, 5, 100);
        updatedCoachRel.respect = clamp(updatedCoachRel.respect + medOutcome.coachRelDelta.respect, 5, 100);
        updatedCoachRel.fairnessPerception = clamp(
          updatedCoachRel.fairnessPerception + medOutcome.coachRelDelta.fairnessPerception,
          5,
          100,
        );
        updatedCoachRel.projectIdentification = clamp(
          updatedCoachRel.projectIdentification + medOutcome.coachRelDelta.projectIdentification,
          5,
          100,
        );
        const derivedMedRel = deriveCoachRelationStatus(updatedCoachRel);
        updatedCoachRel.status = derivedMedRel.status;
        updatedCoachRel.statusLabel = derivedMedRel.statusLabel;

        for (const mem of medOutcome.memories) {
          p = recordPlayerMemory(p, mem);
        }
        if (medOutcome.situation) {
          addSituation(medOutcome.situation);
        }
      }
    }

    const updatedMorale = clamp(p.morale + moraleDelta, 18, 99);
    // Keep legacy playerTrust synced smoothly with coachRelation.trust
    nextPlayerTrust[p.id] = clamp(
      Math.round((nextPlayerTrust[p.id] ?? updatedCoachRel.trust) * 0.45 + updatedCoachRel.trust * 0.55),
      10,
      100,
    );

    const nextBehProfile: PlayerBehavioralProfile = {
      ...p.behavior!,
      coachRelation: updatedCoachRel,
      personalLife: life,
      memories: p.behavior?.memories || [],
      activePromises: nextPromises.slice(-6),
      medicalPsychology: nextMedicalPsychology,
      currentSituationTag: '',
      squadStandingLabel: '',
    };
    const playerForTag: Player = { ...p, morale: updatedMorale, behavior: nextBehProfile };
    nextBehProfile.currentSituationTag = derivePlayerSituationTag(
      playerForTag,
      updatedCoachRel,
      life,
      isStarter,
      dr.relations,
    );
    nextBehProfile.squadStandingLabel = deriveSquadStandingLabel(playerForTag, isStarter, dr);

    nextPlayers[p.id] = {
      ...p,
      morale: updatedMorale,
      behavior: nextBehProfile,
    };
  }

  // 2. Controlled Personal Life Event Generator (natural frequency; absence of events is normal)
  let lastPersonalEventRound = system.lastPersonalEventRound;
  const roundsSincePersonal = completedRound - lastPersonalEventRound;
  const isPersonalWindowRound = completedRound >= 3 && (completedRound - 3) % 5 === 0;
  const shouldRollPersonal =
    isPersonalWindowRound && (roundsSincePersonal >= 6 || roundsSincePersonal < 0) && rng() < 0.25;

  if (shouldRollPersonal && userActivePlayers.length > 0) {
    const eligiblePlayers = userActivePlayers
      .map((p) => nextPlayers[p.id])
      .filter((p) => {
        const life = p.behavior?.personalLife;
        if (!life || life.activeEffect) return false;
        const cooledDown =
          !life.lastEventSeason ||
          life.lastEventSeason < migrated.season ||
          completedRound - (life.lastEventRound || 0) >= 18;
        return cooledDown;
      });

    if (eligiblePlayers.length > 0) {
      // Fairness weighting: avoid concentrating events on players with higher history count
      const weighted = eligiblePlayers.map((p) => ({
        player: p,
        weight: 1 / (1 + (p.behavior?.personalLife.eventHistory?.length ?? 0) * 0.75),
      }));
      const totalW = weighted.reduce((s, w) => s + w.weight, 0);
      let rollW = rng() * totalW;
      let chosen = weighted[0].player;
      for (const item of weighted) {
        rollW -= item.weight;
        if (rollW <= 0) {
          chosen = item.player;
          break;
        }
      }

      const evKind = pickEligiblePersonalEvent(chosen, userClub, migrated.season, rng);
      if (evKind) {
        const tempState: GameState = {
          ...migrated,
          players: nextPlayers,
          negotiations: nextNegotiations,
          behaviorSystem: {
            ...system,
            pendingSituations: Array.from(system.pendingSituations),
            processedEventIds: Array.from(processedIds),
          },
        };
        const result = applyPersonalLifeEvent(tempState, chosen.id, evKind, {
          round: completedRound,
        });
        if (result.applied) {
          nextPlayers[chosen.id] = result.state.players[chosen.id];
          nextNegotiations = result.state.negotiations;
          lastPersonalEventRound = completedRound;
          if (result.newsArticle) {
            pushUniqueNews(result.newsArticle);
          }
          if (result.situation) {
            addSituation(result.situation);
          }

          // Spontaneous personal leave request tied to compatible personal life events
          const leaveMap: Partial<
            Record<
              PersonalLifeEventKind,
              {
                reason: PersonalLeaveReason;
                urgency: PersonalLeaveUrgency;
                matches: number;
                prob: number;
              }
            >
          > = {
            casamento: { reason: 'casamento', urgency: 'media', matches: 1, prob: 0.55 },
            nascimento_filho: { reason: 'nascimento_adocao', urgency: 'alta', matches: 2, prob: 0.7 },
            falecimento_familiar: { reason: 'falecimento_familiar', urgency: 'critica', matches: 2, prob: 0.85 },
            problema_familiar: { reason: 'saude_familiar', urgency: 'alta', matches: 1, prob: 0.45 },
            mudanca_residencia: { reason: 'mudanca_emergencia', urgency: 'baixa', matches: 1, prob: 0.2 },
          };
          const mappedLeave = leaveMap[evKind];
          const recentLeaveForPlayer = isPlayerOnLeaveRequestCooldown(
            migrated,
            chosen.id,
            completedRound,
            nextLeaveRequests,
          );
          if (mappedLeave && !recentLeaveForPlayer && rng() < mappedLeave.prob) {
            const leaveState: GameState = {
              ...migrated,
              currentRound: completedRound,
              players: nextPlayers,
              behaviorSystem: {
                ...system,
                leaveRequests: nextLeaveRequests,
                processedEventIds: Array.from(processedIds),
              },
            };
            const createdLeave = createPersonalLeaveRequest(leaveState, chosen.id, {
              reason: mappedLeave.reason,
              urgency: mappedLeave.urgency,
              requestedMatches: mappedLeave.matches,
              startRound: completedRound + 1,
            });
            if (createdLeave.created && createdLeave.request) {
              nextLeaveRequests = [createdLeave.request, ...nextLeaveRequests];
            }
          }
        }
      }
    }
  }

  // 2b. Rare Sporting Disciplinary Occurrence check (separated from legal/criminal cases)
  if (completedRound >= 5 && rng() < 0.0022 && userSeniorPlayers.length > 0) {
    const discCandidates = userSeniorPlayers
      .map((p) => nextPlayers[p.id])
      .filter((p) => p && !p.behavior?.personalLife.activeEffect);
    if (discCandidates.length > 0) {
      const startIdx = Math.floor(rng() * discCandidates.length);
      for (let i = 0; i < discCandidates.length; i++) {
        const candidate = discCandidates[(startIdx + i) % discCandidates.length];
        const picked = pickEligibleDisciplinaryEvent(candidate, migrated.season, rng);
        if (picked) {
          const tempState: GameState = {
            ...migrated,
            players: nextPlayers,
            negotiations: nextNegotiations,
            behaviorSystem: {
              ...system,
              pendingSituations: Array.from(system.pendingSituations),
              processedEventIds: Array.from(processedIds),
            },
          };
          const discRes = applyPersonalLifeEvent(tempState, candidate.id, picked.kind, {
            round: completedRound,
            privacy: picked.privacy,
            legalStatus: picked.legalStatus,
          });
          if (discRes.applied) {
            nextPlayers[candidate.id] = discRes.state.players[candidate.id];
            if (discRes.newsArticle) {
              pushUniqueNews(discRes.newsArticle);
            }
            if (discRes.situation) {
              addSituation(discRes.situation);
            }
          }
          break;
        }
      }
    }
  }

  // 2c. Extremely rare Legal Occurrence check:
  // Global per-club probability (~0.02%/round => < 0.8% per club per season, NEVER multiplied by squad size),
  // completely independent from personality traits, with club-wide consecutive-season cooldown.
  const clubHadRecentLegalEvent = userSeniorPlayers.some((p) =>
    (nextPlayers[p.id]?.behavior?.personalLife.eventHistory || []).some(
      (h) =>
        (h.kind === 'ocorrencia_criminal' || h.kind === 'agressao_violencia') &&
        migrated.season - h.season <= 1,
    ),
  );
  if (
    completedRound >= 6 &&
    !clubHadRecentLegalEvent &&
    rng() < 0.0002 &&
    userSeniorPlayers.length > 0
  ) {
    const legalPicked = pickUltraRareLegalEvent(
      userSeniorPlayers.map((p) => nextPlayers[p.id]).filter(Boolean),
      migrated.season,
      rng,
    );
    if (legalPicked) {
      const tempState: GameState = {
        ...migrated,
        players: nextPlayers,
        negotiations: nextNegotiations,
        behaviorSystem: {
          ...system,
          pendingSituations: Array.from(system.pendingSituations),
          processedEventIds: Array.from(processedIds),
        },
      };
      const legalRes = applyPersonalLifeEvent(tempState, legalPicked.player.id, legalPicked.kind, {
        round: completedRound,
        privacy: legalPicked.privacy,
        legalStatus: legalPicked.legalStatus,
      });
      if (legalRes.applied) {
        nextPlayers[legalPicked.player.id] = legalRes.state.players[legalPicked.player.id];
        if (legalRes.newsArticle) {
          pushUniqueNews(legalRes.newsArticle);
        }
        if (legalRes.situation) {
          addSituation(legalRes.situation);
        }
      }
    }
  }

  // 3. Dressing Room Dynamics Evolution (balanced positive, neutral, and occasional negative ties)
  const existingConflictCount = dr.relations.filter((r) => r.type === 'conflito').length;
  // Positive dynamic: Captain praises or mentors a youth/young player
  if (completedRound % 4 === 2 && dr.captainId && rng() < 0.52) {
    const captain = nextPlayers[dr.captainId];
    const youngCandidate =
      userYouthPlayers.find((y) => y.age >= 16) ||
      userSeniorPlayers.find((s) => s.id !== dr.captainId && s.age <= 21);
    if (captain && youngCandidate) {
      const key = [captain.id, youngCandidate.id].sort().join('__');
      const existing = dr.relations.find((r) => [r.playerAId, r.playerBId].sort().join('__') === key);
      if (existing) {
        existing.strength = clamp(existing.strength + 6, -100, 100);
        existing.lastUpdatedRound = completedRound;
      } else {
        dr.relations.push({
          id: `rel_${userClub.id}_${key}`,
          clubId: userClub.id,
          playerAId: captain.id,
          playerBId: youngCandidate.id,
          type: 'mentoria',
          strength: 66,
          startedSeason: migrated.season,
          startedRound: completedRound,
          lastUpdatedRound: completedRound,
          note: `${captain.name} elogiou a postura de ${youngCandidate.name} e passou a acompanhá-lo nos treinos.`,
        });
      }
      nextPlayers[youngCandidate.id] = {
        ...nextPlayers[youngCandidate.id],
        morale: clamp(nextPlayers[youngCandidate.id].morale + 4, 18, 99),
      };
      nextPlayers[youngCandidate.id] = recordPlayerMemory(nextPlayers[youngCandidate.id], {
        id: `mem_mentor_${migrated.season}_${completedRound}_${youngCandidate.id}`,
        season: migrated.season,
        round: completedRound,
        kind: 'relacao',
        summary: `Recebeu apoio e elogios públicos do capitão ${captain.name}.`,
        sentiment: 'positivo',
        impactWeight: 6,
        relatedEntityId: captain.id,
        relatedEntityName: captain.name,
      });
      pushUniqueNews(
        createBehavioralNewsArticle({
          id: `news_beh_mentor_${migrated.season}_${completedRound}_${youngCandidate.id}`,
          season: migrated.season,
          round: completedRound,
          category: 'desempenho',
          headline: `Vestiário forte: ${captain.name} elogia evolução do jovem ${youngCandidate.name}`,
          summary: `Capitão do ${userClub.name} destacou o empenho de ${youngCandidate.name} nos treinamentos da semana e reforçou o ambiente de integração no CT.`,
          relatedClubId: userClub.id,
          relatedPlayerId: youngCandidate.id,
          quote: {
            speaker: captain.name,
            role: `Capitão do ${userClub.shortName}`,
            text: `${youngCandidate.name} escuta, trabalha sério e tem personalidade. Nosso papel é dar confiança para ele crescer no clube.`,
          },
        }),
      );
    }
  }

  // Positive collective news: Group backing the coach/project after a strong run
  if (userOutcome === 'win' && dr.atmosphere >= 74 && completedRound % 5 === 0 && rng() < 0.5) {
    const spokesperson = leaderPlayers[0] || userSeniorPlayers[0];
    if (spokesperson) {
      pushUniqueNews(
        createBehavioralNewsArticle({
          id: `news_beh_backing_${migrated.season}_${completedRound}`,
          season: migrated.season,
          round: completedRound,
          category: 'diretoria',
          headline: `Grupo fechado: elenco do ${userClub.shortName} demonstra apoio público ao comando`,
          summary: `Após a vitória na rodada ${completedRound}, lideranças lideradas por ${spokesperson.name} destacaram a confiança no projeto técnico e na condução do vestiário.`,
          relatedClubId: userClub.id,
          relatedPlayerId: spokesperson.id,
        }),
      );
    }
  }

  // Rare negative dynamic: Escalate a heated rivalry or clash into a dressing-room conflict (only if 0 active conflicts)
  if (existingConflictCount === 0 && completedRound >= 3 && rng() < (userOutcome === 'loss' ? 0.24 : 0.09)) {
    const rivalRel = dr.relations.find((r) => r.type === 'rivalidade' || r.type === 'disputa_posicao');
    const volatilePlayer = userSeniorPlayers.find(
      (p) => getPersonalityTraits(p).temperament <= 48 || getPersonalityTraits(p).vanity >= 72,
    );
    const pairA = rivalRel ? nextPlayers[rivalRel.playerAId] : volatilePlayer;
    const pairB = rivalRel
      ? nextPlayers[rivalRel.playerBId]
      : userSeniorPlayers.find(
          (p) =>
            pairA &&
            p.id !== pairA.id &&
            (p.position === pairA.position || getPersonalityTraits(p).competitiveness >= 70),
        );

    if (pairA && pairB) {
      if (rivalRel) {
        rivalRel.type = 'conflito';
        rivalRel.strength = clamp(rivalRel.strength - 28, -95, -35);
        rivalRel.lastUpdatedRound = completedRound;
        rivalRel.note = `Discussão mais ríspida em treino elevou a tensão entre ${pairA.name} e ${pairB.name}.`;
      } else {
        const key = [pairA.id, pairB.id].sort().join('__');
        dr.relations.push({
          id: `rel_${userClub.id}_${key}`,
          clubId: userClub.id,
          playerAId: pairA.id,
          playerBId: pairB.id,
          type: 'conflito',
          strength: -52,
          startedSeason: migrated.season,
          startedRound: completedRound,
          lastUpdatedRound: completedRound,
          note: `Desentendimento no treino gerou atrito entre ${pairA.name} e ${pairB.name}.`,
        });
      }

      nextPlayers[pairA.id] = recordPlayerMemory(
        { ...nextPlayers[pairA.id], morale: clamp(nextPlayers[pairA.id].morale - 4, 18, 99) },
        {
          id: `mem_conf_${migrated.season}_${completedRound}_${pairA.id}`,
          season: migrated.season,
          round: completedRound,
          kind: 'conflito',
          summary: `Teve atrito interno com ${pairB.name} durante os treinamentos da semana.`,
          sentiment: 'negativo',
          impactWeight: 6,
          relatedEntityId: pairB.id,
          relatedEntityName: pairB.name,
        },
      );
      nextPlayers[pairB.id] = recordPlayerMemory(
        { ...nextPlayers[pairB.id], morale: clamp(nextPlayers[pairB.id].morale - 4, 18, 99) },
        {
          id: `mem_conf_${migrated.season}_${completedRound}_${pairB.id}`,
          season: migrated.season,
          round: completedRound,
          kind: 'conflito',
          summary: `Teve desentendimento no CT com ${pairA.name}.`,
          sentiment: 'negativo',
          impactWeight: 6,
          relatedEntityId: pairA.id,
          relatedEntityName: pairA.name,
        },
      );

      addSituation({
        id: `sit_conf_${migrated.season}_${completedRound}_${pairA.id}`,
        targetType: 'player',
        entityId: pairA.id,
        entityName: pairA.name,
        entitySubtitle: `${pairA.position} · Atrito com ${pairB.name}`,
        relatedPlayerId: pairB.id,
        kind: 'conflito_vestiario',
        urgency: 'alta',
        headline: `Atrito no CT entre ${pairA.name} e ${pairB.name}`,
        summary: `Os dois trocaram cobranças ríspidas no treino e o clima no vestiário pede intervenção para evitar desgaste maior.`,
        createdSeason: migrated.season,
        createdRound: completedRound,
        expiresRound: migrated.currentRound + 3,
      });

      pushUniqueNews(
        createBehavioralNewsArticle({
          id: `news_beh_conflict_${migrated.season}_${completedRound}_${pairA.id}`,
          season: migrated.season,
          round: completedRound,
          category: 'diretoria',
          headline: `Faísca no treino: ${pairA.name} e ${pairB.name} protagonizam discussão no ${userClub.shortName}`,
          summary: `O episódio ocorreu durante atividade fechada no CT e mobilizou as lideranças do grupo para acalmar os ânimos.`,
          relatedClubId: userClub.id,
          relatedPlayerId: pairA.id,
        }),
      );
    }
  }

  // 3b. Spontaneous individualized player initiatives (career, contract, tactical suggestion, repair)
  // Skip in isolated no-fixture simulations (e.g. Cohort A personal-life validation).
  let nextInitiativeLastEvaluatedKey = system.initiativeLastEvaluatedKey;
  if (migrated.fixtures.length > 0) {
    const initiativeEval = evaluatePlayerInitiativesForRound({
      state: migrated,
      system: { ...system, initiativeCooldowns: nextCooldowns },
      players: nextPlayers,
      userClubId: userClub.id,
      completedRound,
      starterSet,
      existingOpenSituations: pendingSituations,
    });
    for (const sit of initiativeEval.situations) {
      addSituation(sit);
    }
    for (const [cdKey, stamp] of Object.entries(initiativeEval.cooldownUpdates)) {
      nextCooldowns = recordInitiativeCooldown(nextCooldowns, cdKey, stamp.season, stamp.round);
    }
    for (const art of initiativeEval.newsArticles) {
      pushUniqueNews(art);
    }
    nextInitiativeLastEvaluatedKey = initiativeEval.evaluatedKey;
  }

  // Recompute dressing room atmosphere after updates
  const refreshedSeniors = userSeniorPlayers.map((p) => nextPlayers[p.id]);
  const drMetrics = computeDressingRoomAtmosphere(refreshedSeniors, dr.relations, dr.leaderIds);
  dr.atmosphere = drMetrics.atmosphere;
  dr.cohesionLabel = drMetrics.cohesionLabel;
  dr.recentSummary = drMetrics.recentSummary;

  // 4. Proactive Agent Outreaches (contextual, personality-driven, cooldown-gated)
  let nextAgentCooldowns: Record<string, { season: number; round: number }> = {
    ...(system.agentOutreachCooldowns || {}),
  };
  let nextIgnoredOutreachIds = [...(system.ignoredOutreachIds || [])];
  const ignoredOutreachSet = new Set(nextIgnoredOutreachIds);
  let agentOutreaches = system.agentOutreaches
    .map((o) => {
      if (o.status !== 'pendente') return o;
      // 1. Revalidate context first: invalidated outreaches close with zero penalty,
      // no relationship mutation, no ignoredOutreachIds entry, and no ignored cooldown.
      if (
        !isAgentOutreachStillValid(
          { ...migrated, players: nextPlayers },
          o,
          { ignoreExpiration: true },
        ).valid
      ) {
        return { ...o, status: 'expirada' as const };
      }
      // 2. Only still-valid outreaches are penalized once when expired.
      const isExpired =
        migrated.season > o.season ||
        (migrated.season === o.season && migrated.currentRound > o.expiresRound);
      if (isExpired) {
        if (!ignoredOutreachSet.has(o.id) && nextNegotiations) {
          const ag = nextNegotiations.agents?.[o.agentId];
          if (ag) {
            const updatedRel = computeIgnoredOutreachOutcome(
              nextNegotiations.agentRelations?.[ag.id],
              ag,
              o,
              migrated.season,
              completedRound,
            );
            nextNegotiations = {
              ...nextNegotiations,
              agentRelations: {
                ...(nextNegotiations.agentRelations || {}),
                [ag.id]: updatedRel,
              },
            };
            const cdKey = o.cooldownKey || makeAgentOutreachCooldownKey(ag.id, o.kind, o.playerId);
            nextAgentCooldowns = recordAgentOutreachCooldown(
              nextAgentCooldowns,
              cdKey,
              migrated.season,
              completedRound,
            );
          }
          ignoredOutreachSet.add(o.id);
          nextIgnoredOutreachIds.push(o.id);
        }
        return { ...o, status: 'expirada' as const };
      }
      return o;
    })
    .filter((o) => o.status === 'pendente' || completedRound - o.round <= 5)
    .slice(0, MAX_RETAINED_OUTREACHES);

  if (nextIgnoredOutreachIds.length > MAX_IGNORED_OUTREACH_IDS) {
    nextIgnoredOutreachIds = nextIgnoredOutreachIds.slice(
      nextIgnoredOutreachIds.length - MAX_IGNORED_OUTREACH_IDS,
    );
  }

  let lastAgentOutreachRound = system.lastAgentOutreachRound;
  let nextAgentOutreachLastEvaluatedKey = system.agentOutreachLastEvaluatedKey;
  if (nextNegotiations && migrated.fixtures.length > 0) {
    const pendingOutreaches = agentOutreaches.filter((o) => o.status === 'pendente');
    const outreachEval = evaluateAgentOutreachesForRound({
      state: migrated,
      system: {
        ...system,
        lastAgentOutreachRound,
        agentOutreachCooldowns: nextAgentCooldowns,
      },
      negotiations: nextNegotiations,
      players: nextPlayers,
      userClubId: userClub.id,
      completedRound,
      existingPendingOutreaches: pendingOutreaches,
    });
    for (const item of outreachEval.outreaches) {
      if (!agentOutreaches.some((o) => o.id === item.id)) {
        agentOutreaches = [item, ...agentOutreaches].slice(0, MAX_RETAINED_OUTREACHES);
        lastAgentOutreachRound = completedRound;
      }
    }
    for (const [cdKey, stamp] of Object.entries(outreachEval.cooldownUpdates)) {
      nextAgentCooldowns = recordAgentOutreachCooldown(
        nextAgentCooldowns,
        cdKey,
        stamp.season,
        stamp.round,
      );
    }
    for (const art of outreachEval.newsArticles) {
      pushUniqueNews(art);
    }
    nextAgentOutreachLastEvaluatedKey = outreachEval.evaluatedKey;
  }

  // Expire stale active multi-turn dialogues (bounded retention)
  const nextActiveDialogues = { ...system.activeDialogues };
  for (const [entId, dlg] of Object.entries(nextActiveDialogues)) {
    if (
      dlg.status === 'ativa' &&
      dlg.expiresRound !== undefined &&
      migrated.currentRound > dlg.expiresRound &&
      migrated.season >= dlg.season
    ) {
      nextActiveDialogues[entId] = {
        ...dlg,
        status: 'concluida',
        availableChoices: [],
        outcomeSummary: 'Conversa encerrada por expiração de prazo.',
      };
    }
  }

  const nextState: GameState = {
    ...migrated,
    players: nextPlayers,
    playerTrust: nextPlayerTrust,
    negotiations: nextNegotiations,
    newsFeed:
      generatedNews.length > 0
        ? prependNewsArticles(migrated.newsFeed, generatedNews)
        : migrated.newsFeed,
    behaviorSystem: {
      ...system,
      dressingRooms: {
        ...system.dressingRooms,
        [userClub.id]: dr,
      },
      pendingSituations,
      agentOutreaches,
      activeDialogues: nextActiveDialogues,
      lastPersonalEventRound,
      lastAgentOutreachRound,
      processedEventIds: Array.from(processedIds).slice(-90),
      leaveRequests: nextLeaveRequests,
      leaveHistory: (system.leaveHistory || []).map((entry) =>
        completedLeaveIds.has(entry.id)
          ? { ...entry, status: 'concluida' as const }
          : entry,
      ),
      initiativeCooldowns: nextCooldowns,
      initiativeLastEvaluatedKey: nextInitiativeLastEvaluatedKey,
      ignoredSituationIds: ignoredIds,
      agentOutreachCooldowns: nextAgentCooldowns,
      agentOutreachLastEvaluatedKey: nextAgentOutreachLastEvaluatedKey,
      ignoredOutreachIds: nextIgnoredOutreachIds,
    },
  };

  const withCoachReferrals = processPendingCoachReferrals(nextState, completedRound);
  return processAutonomousDepartmentLeaveRequests(withCoachReferrals, completedRound, true);
}


/**
 * Multi-season carryover: preserves memories, evolves long-term relationships & dressing room,
 * cleans retired/departed ties, and refreshes captain/leaders for the new season.
 */
export function advanceBehavioralSeason(
  state: GameState,
  finishedSeason: number,
  nextSeason: number,
): GameState {
  const migrated = migrateBehavioralSystemState(state);
  const userClub = migrated.clubs[migrated.userClubId];
  const system = migrated.behaviorSystem;
  if (!userClub || !system) return migrated;

  const nextPlayers: Record<string, Player> = { ...migrated.players };
  const starterSet = new Set(userClub.tactics.starterIds);

  for (const [id, p] of Object.entries(nextPlayers)) {
    if (p.clubId !== userClub.id || !isPlayerActive(p) || !p.behavior) continue;
    const rel = { ...p.behavior.coachRelation };
    // Gentle preseason reset of short-term bench/sub friction while preserving trust, respect & memories
    rel.consecutiveBenchRounds = 0;
    rel.subbedEarlyFriction = 0;
    rel.opportunitySatisfaction = clamp(Math.round(rel.opportunitySatisfaction * 0.7 + 64 * 0.3), 25, 92);
    rel.lastUpdatedSeason = nextSeason;
    rel.lastUpdatedRound = 1;
    const { status, statusLabel } = deriveCoachRelationStatus(rel);

    const prevEffect = p.behavior.personalLife.activeEffect;
    const isEffectStillActive = Boolean(
      prevEffect &&
        (prevEffect.roundsRemaining > 0 || (prevEffect.unavailableRoundsRemaining ?? 0) > 0),
    );
    const isOngoingLegalOrDisciplinary = Boolean(
      isEffectStillActive &&
        prevEffect &&
        ((prevEffect.legalStatus &&
          prevEffect.legalStatus !== 'nenhum' &&
          prevEffect.legalStatus !== 'arquivado') ||
          prevEffect.category === 'disciplinar'),
    );

    let nextActiveEffect = isOngoingLegalOrDisciplinary ? prevEffect : null;
    let nextLegalStatus = p.behavior.personalLife.activeLegalStatus;
    if (prevEffect && !isOngoingLegalOrDisciplinary) {
      // Only settle legal/disciplinary status when the effect duration has actually ended
      // (never auto-archive an ongoing suspicion/investigation solely due to season rollover).
      if (!isEffectStillActive) {
        nextLegalStatus = settleExpiredEffectLegalStatus(nextLegalStatus, prevEffect);
      }
      nextActiveEffect = null;
    }
    const life: PlayerPersonalLife = {
      ...p.behavior.personalLife,
      cityAdaptation: clamp(p.behavior.personalLife.cityAdaptation + 10, 45, 98),
      activeLegalStatus: nextLegalStatus,
      activeEffect: nextActiveEffect,
    };

    // Expire or settle leftover promises from finished season
    const carriedPromises = p.behavior.activePromises.filter(
      (pr) => pr.status === 'ativa' && pr.deadlineSeason >= nextSeason,
    );

    const carriedMed = p.behavior.medicalPsychology
      ? {
          ...p.behavior.medicalPsychology,
          physicalConfidence: clamp(p.behavior.medicalPsychology.physicalConfidence + 14, 40, 100),
          reinjuryFear: Math.max(0, p.behavior.medicalPsychology.reinjuryFear - 18),
          absenceFrustration: Math.max(0, p.behavior.medicalPsychology.absenceFrustration - 24),
          returnAnxiety: Math.max(0, p.behavior.medicalPsychology.returnAnxiety - 24),
          reliefRoundsRemaining: 0,
        }
      : undefined;

    nextPlayers[id] = {
      ...p,
      behavior: {
        ...p.behavior,
        coachRelation: { ...rel, status, statusLabel },
        personalLife: life,
        activePromises: carriedPromises,
        medicalPsychology: carriedMed,
      },
    };
  }

  const seniorSquad = Object.values(nextPlayers).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
  );
  const youthSquad = Object.values(nextPlayers).filter(
    (p) => p.clubId === userClub.id && isYouthAcademyPlayer(p),
  );
  const validIds = new Set([...seniorSquad.map((p) => p.id), ...youthSquad.map((p) => p.id)]);

  const prevDr = system.dressingRooms[userClub.id];
  const carriedRelations = (prevDr?.relations || [])
    .filter((r) => validIds.has(r.playerAId) && validIds.has(r.playerBId))
    .map((r) => ({
      ...r,
      // Conflicts soften slightly across seasons unless unresolved
      type: r.type === 'conflito' && r.strength > -60 ? ('rivalidade' as const) : r.type,
      strength:
        r.type === 'amizade' || r.type === 'mentoria'
          ? clamp(r.strength + 3, -100, 100)
          : r.strength,
    }));

  const sortedLeaders = [...seniorSquad].sort(
    (a, b) => getPersonalityTraits(b).leadership - getPersonalityTraits(a).leadership,
  );
  const captainId =
    prevDr?.captainId && validIds.has(prevDr.captainId)
      ? prevDr.captainId
      : sortedLeaders[0]?.id;
  const leaderIds = sortedLeaders.slice(0, Math.min(3, sortedLeaders.length)).map((p) => p.id);

  const metrics = computeDressingRoomAtmosphere(seniorSquad, carriedRelations, leaderIds);
  const refreshedDr: DressingRoomState = {
    ...(prevDr || buildInitialDressingRoom(userClub, seniorSquad, youthSquad, nextSeason, 1)),
    captainId,
    leaderIds,
    relations: carriedRelations,
    atmosphere: metrics.atmosphere,
    cohesionLabel: metrics.cohesionLabel,
    recentSummary:
      finishedSeason > 0
        ? `Início da T${nextSeason}: ${metrics.recentSummary}`
        : metrics.recentSummary,
  };

  for (const p of [...seniorSquad, ...youthSquad]) {
    const cur = nextPlayers[p.id];
    if (cur?.behavior) {
      nextPlayers[p.id] = {
        ...cur,
        behavior: {
          ...cur.behavior,
          currentSituationTag: derivePlayerSituationTag(
            cur,
            cur.behavior.coachRelation,
            cur.behavior.personalLife,
            starterSet.has(cur.id),
            refreshedDr.relations,
          ),
          squadStandingLabel: deriveSquadStandingLabel(cur, starterSet.has(cur.id), refreshedDr),
        },
      };
    }
  }

  return {
    ...migrated,
    players: nextPlayers,
    behaviorSystem: {
      ...system,
      dressingRooms: {
        ...system.dressingRooms,
        [userClub.id]: refreshedDr,
      },
      pendingSituations: [],
      agentOutreaches: [],
      activeDialogues: {},
      lastPersonalEventRound: 0,
      lastAgentOutreachRound: 0,
      initiativeCooldowns: pruneInitiativeCooldowns(
        system.initiativeCooldowns,
        validIds,
        nextSeason,
      ),
      initiativeLastEvaluatedKey: undefined,
      ignoredSituationIds: [],
      leaveRequests: (system.leaveRequests || []).filter(
        (r) => r.status === 'pendente' && validIds.has(r.playerId),
      ),
      initiativeReferrals: system.initiativeReferrals
        ? system.initiativeReferrals.filter(
            (r) => r.status === 'pendente' && validIds.has(r.playerId),
          )
        : undefined,
      agentOutreachCooldowns: pruneAgentOutreachCooldowns(
        system.agentOutreachCooldowns,
        new Set(Object.keys(migrated.negotiations?.agents || {})),
        new Set(Object.keys(nextPlayers)),
        nextSeason,
      ),
      agentOutreachLastEvaluatedKey: undefined,
      ignoredOutreachIds: [],
    },
  };
}
