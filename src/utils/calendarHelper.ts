import {
  Club,
  CupTournament,
  Fixture,
  GameState,
  Player,
  WorkspaceTab,
} from '../types/game';
import { getClubYouthPlayers, YOUTH_CATEGORY_SPECS } from '../engine/youthAcademyEngine';
import { TOTAL_SEASON_ROUNDS } from '../engine/seasonEngine';
import { TRANSFER_WINDOWS } from '../engine/transferWindowRules';

export interface SeasonPeriodBlock {
  id: 'p1' | 'p2' | 'p3' | 'p4';
  label: string;
  shortLabel: string;
  subtitle: string;
  startRound: number;
  endRound: number;
}

export const SEASON_PERIOD_BLOCKS: SeasonPeriodBlock[] = [
  {
    id: 'p1',
    label: 'Abertura (S1–S8)',
    shortLabel: 'S1–S8',
    subtitle: 'Estaduais, início da liga e Oitavas da Copa do Brasil',
    startRound: 1,
    endRound: 8,
  },
  {
    id: 'p2',
    label: '1º Turno (S9–S16)',
    shortLabel: 'S9–S16',
    subtitle: 'Sequência da liga e Quartas das copas',
    startRound: 9,
    endRound: 16,
  },
  {
    id: 'p3',
    label: 'Virada & Semis (S17–S24)',
    shortLabel: 'S17–S24',
    subtitle: 'Returno da liga e Semifinais de mata-mata',
    startRound: 17,
    endRound: 24,
  },
  {
    id: 'p4',
    label: 'Reta Final (S25–S32)',
    shortLabel: 'S25–S32',
    subtitle: 'Finais continentais, Copa do Brasil e decisão da liga',
    startRound: 25,
    endRound: TOTAL_SEASON_ROUNDS,
  },
];

export type MatchOutcomeTag = 'V' | 'E' | 'D' | null;

export interface ReservedCupSlot {
  cupId: string;
  cupName: string;
  cupShortName: string;
  category: CupTournament['category'];
  stageName: string;
  calendarRound: number;
}

export interface CalendarMilestone {
  id: string;
  round: number;
  kind: 'scouting' | 'loan_option' | 'loan_end' | 'market_window';
  title: string;
  detail: string;
  targetTab: WorkspaceTab;
  playerId?: string;
}

export interface CalendarWeekSummary {
  round: number;
  status: 'completed' | 'current' | 'upcoming';
  userFixture: Fixture | null;
  opponent: Club | null;
  isUserHome: boolean;
  userOutcome: MatchOutcomeTag;
  reservedCupSlots: ReservedCupSlot[];
  milestones: CalendarMilestone[];
  allRoundFixtures: Fixture[];
}

export interface HubPendingDecision {
  id: string;
  priority: 'alta' | 'media';
  category: 'diretoria' | 'base' | 'mercado' | 'emprestimo' | 'scouting';
  title: string;
  subtitle: string;
  actionLabel: string;
  targetTab: WorkspaceTab;
  playerId?: string;
}

/**
 * Determines whether the user's club is still alive in a given cup tournament
 * so future empty knockout stages are only shown as reserved windows if relevant.
 */
export function isClubAliveInCup(
  cup: CupTournament,
  clubId: string,
  fixturesById: Record<string, Fixture>,
): boolean {
  if (cup.championClubId) {
    return cup.championClubId === clubId;
  }

  let participated = false;
  for (const stage of cup.rounds) {
    for (const fxId of stage.fixtureIds) {
      const fx = fixturesById[fxId];
      if (!fx) continue;
      if (fx.homeClubId === clubId || fx.awayClubId === clubId) {
        participated = true;
        if (fx.played) {
          const userWon =
            fx.winnerClubId === clubId ||
            (fx.homeClubId === clubId && (fx.homeGoals ?? 0) > (fx.awayGoals ?? 0)) ||
            (fx.awayClubId === clubId && (fx.awayGoals ?? 0) > (fx.homeGoals ?? 0));
          if (!userWon) return false;
        }
      }
    }
  }
  return participated;
}

export function getMatchOutcomeForClub(fixture: Fixture, clubId: string): MatchOutcomeTag {
  if (!fixture.played || fixture.homeGoals === null || fixture.awayGoals === null) {
    return null;
  }
  if (fixture.winnerClubId) {
    return fixture.winnerClubId === clubId ? 'V' : 'D';
  }
  const isHome = fixture.homeClubId === clubId;
  const userGoals = isHome ? fixture.homeGoals : fixture.awayGoals;
  const oppGoals = isHome ? fixture.awayGoals : fixture.homeGoals;
  if (userGoals > oppGoals) return 'V';
  if (userGoals < oppGoals) return 'D';
  return 'E';
}

export function getPeriodBlockForRound(round: number): SeasonPeriodBlock {
  const clamped = Math.max(1, Math.min(TOTAL_SEASON_ROUNDS, round));
  return (
    SEASON_PERIOD_BLOCKS.find((b) => clamped >= b.startRound && clamped <= b.endRound) ||
    SEASON_PERIOD_BLOCKS[0]
  );
}

/**
 * Builds the complete 32-week season calendar strictly from GameState's
 * real fixtures, cups, active scouting missions, and active loan deadlines.
 */
export function buildSeasonCalendar(state: GameState): CalendarWeekSummary[] {
  const totalRounds = state.totalRounds || TOTAL_SEASON_ROUNDS;
  const userClubId = state.userClubId;

  const fixturesById: Record<string, Fixture> = {};
  const fixturesByRound: Record<number, Fixture[]> = {};
  for (const fx of state.fixtures) {
    fixturesById[fx.id] = fx;
    if (!fixturesByRound[fx.round]) fixturesByRound[fx.round] = [];
    fixturesByRound[fx.round].push(fx);
  }

  // Real future cup windows where the user's club is still alive
  const reservedByRound: Record<number, ReservedCupSlot[]> = {};
  for (const cup of state.cups) {
    if (!isClubAliveInCup(cup, userClubId, fixturesById)) continue;
    for (const stage of cup.rounds) {
      if (stage.fixtureIds.length === 0 && stage.calendarRound >= state.currentRound) {
        if (!reservedByRound[stage.calendarRound]) reservedByRound[stage.calendarRound] = [];
        reservedByRound[stage.calendarRound].push({
          cupId: cup.id,
          cupName: cup.name,
          cupShortName: cup.shortName,
          category: cup.category,
          stageName: stage.stageName,
          calendarRound: stage.calendarRound,
        });
      }
    }
  }

  // Real milestones anchored to existing game state fields
  const milestonesByRound: Record<number, CalendarMilestone[]> = {};
  const pushMilestone = (m: CalendarMilestone) => {
    const r = Math.max(1, Math.min(totalRounds, m.round));
    if (!milestonesByRound[r]) milestonesByRound[r] = [];
    milestonesByRound[r].push({ ...m, round: r });
  };

  for (const mission of state.scoutingMissions || []) {
    if (
      mission.status === 'ativa' &&
      mission.expectedCompletionSeason === state.season &&
      mission.expectedCompletionRound >= state.currentRound
    ) {
      const targetRound = Math.min(totalRounds, mission.expectedCompletionRound);
      pushMilestone({
        id: `mission_${mission.id}`,
        round: targetRound,
        kind: 'scouting',
        title: `Entrega de olheiro · ${mission.criteria.position}`,
        detail: `${mission.scoutName} (${mission.progress}%)`,
        targetTab: 'scouting',
      });
    }
  }

  for (const player of Object.values(state.players)) {
    const loan = player.activeLoan;
    if (!loan || loan.status !== 'ativo') continue;
    const involvesUser =
      loan.loanClubId === userClubId || loan.originClubId === userClubId;
    if (!involvesUser) continue;

    if (
      loan.type === 'opcao_compra' &&
      loan.optionDecision === 'pendente' &&
      loan.optionDeadlineSeason === state.season &&
      loan.optionDeadlineRound &&
      loan.optionDeadlineRound >= state.currentRound
    ) {
      pushMilestone({
        id: `loan_opt_${player.id}`,
        round: loan.optionDeadlineRound,
        kind: 'loan_option',
        title: `Prazo opção de compra · ${player.name}`,
        detail:
          loan.loanClubId === userClubId
            ? 'Decisão de compra do seu clube'
            : 'Prazo do clube comprador',
        targetTab: 'transfers',
        playerId: player.id,
      });
    }

    if (loan.endSeason === state.season && state.currentRound <= totalRounds) {
      pushMilestone({
        id: `loan_end_${player.id}`,
        round: totalRounds,
        kind: 'loan_end',
        title: `Fim de empréstimo · ${player.name}`,
        detail:
          loan.originClubId === userClubId
            ? 'Retorno previsto ao elenco'
            : 'Encerramento do empréstimo recebido',
        targetTab: 'transfers',
        playerId: player.id,
      });
    }
  }

  // Seasonal transfer window opening & closing milestones
  for (const win of TRANSFER_WINDOWS) {
    pushMilestone({
      id: `win_open_${win.id}`,
      round: win.startRound,
      kind: 'market_window',
      title: `Abertura · ${win.name}`,
      detail: `Mercado oficial aberto (S${win.startRound}–S${win.endRound})`,
      targetTab: 'transfers',
    });
    pushMilestone({
      id: `win_close_${win.id}`,
      round: win.endRound,
      kind: 'market_window',
      title: `Fechamento · ${win.name}`,
      detail: 'Última semana para transferências e empréstimos entre clubes',
      targetTab: 'transfers',
    });
  }

  const weeks: CalendarWeekSummary[] = [];
  for (let r = 1; r <= totalRounds; r++) {
    const allRoundFixtures = fixturesByRound[r] || [];
    const userFixture =
      allRoundFixtures.find(
        (f) => f.homeClubId === userClubId || f.awayClubId === userClubId,
      ) || null;
    const isUserHome = userFixture ? userFixture.homeClubId === userClubId : false;
    const oppId = userFixture
      ? isUserHome
        ? userFixture.awayClubId
        : userFixture.homeClubId
      : null;
    const opponent = oppId ? state.clubs[oppId] || null : null;

    const status: CalendarWeekSummary['status'] =
      r < state.currentRound
        ? 'completed'
        : r === state.currentRound
          ? 'current'
          : 'upcoming';

    weeks.push({
      round: r,
      status,
      userFixture,
      opponent,
      isUserHome,
      userOutcome: userFixture ? getMatchOutcomeForClub(userFixture, userClubId) : null,
      reservedCupSlots: userFixture ? [] : reservedByRound[r] || [],
      milestones: milestonesByRound[r] || [],
      allRoundFixtures,
    });
  }

  return weeks;
}

/**
 * Extracts upcoming 5 weeks of real schedule starting at currentRound for the Club Hub Agenda.
 */
export function getUpcomingHubAgenda(state: GameState, count = 5): CalendarWeekSummary[] {
  const calendar = buildSeasonCalendar(state);
  const startIdx = Math.max(0, Math.min(calendar.length - 1, state.currentRound - 1));
  return calendar.slice(startIdx, startIdx + count);
}

/**
 * Aggregates real pending executive, academy, transfer, loan, and scouting decisions
 * strictly from live GameState — never fabricates alerts.
 */
export function collectHubPendingDecisions(state: GameState): HubPendingDecision[] {
  const decisions: HubPendingDecision[] = [];
  const userClubId = state.userClubId;

  // 1. Board / Hometown executive proposals
  if (state.proposals.length > 0) {
    const top = state.proposals[0];
    decisions.push({
      id: `proposals_${state.proposals.length}`,
      priority: 'alta',
      category: 'diretoria',
      title:
        state.proposals.length === 1
          ? top.title
          : `${state.proposals.length} propostas aguardando decisão na diretoria`,
      subtitle: `${top.senderName} (${top.senderRole})`,
      actionLabel: 'Analisar',
      targetTab: 'board_staff',
    });
  }

  // 1b. Urgent player / dressing room / agent conversation requests
  const openSituations = (state.behaviorSystem?.pendingSituations || []).filter((s) => !s.resolved);
  const openOutreaches = (state.behaviorSystem?.agentOutreaches || []).filter(
    (o) => o.status === 'pendente',
  );
  if (openSituations.length > 0) {
    const topSit = openSituations[0];
    decisions.push({
      id: `beh_sit_${topSit.id}`,
      priority: topSit.urgency,
      category: 'diretoria',
      title:
        openSituations.length === 1
          ? topSit.headline
          : `${openSituations.length} conversas pendentes no vestiário`,
      subtitle: `${topSit.entityName} · ${topSit.entitySubtitle}`,
      actionLabel: 'Conversar',
      targetTab: 'conversations',
      playerId: topSit.targetType === 'player' ? topSit.entityId : undefined,
    });
  } else if (openOutreaches.length > 0) {
    const topOut = openOutreaches[0];
    decisions.push({
      id: `beh_ag_${topOut.id}`,
      priority: 'media',
      category: 'mercado',
      title: topOut.headline,
      subtitle: `${topOut.agentName} · ${topOut.agencyName}`,
      actionLabel: 'Responder',
      targetTab: 'conversations',
    });
  }

  // 1c. Incoming transfer/loan offers & proactive agent market pitches
  const pendingIncomingOffers = (state.autonomousMarket?.incomingOffers || []).filter(
    (o) => o.status === 'pendente' || o.status === 'contraproposta',
  );
  if (pendingIncomingOffers.length > 0) {
    const firstOffer = pendingIncomingOffers[0];
    decisions.push({
      id: `inc_offer_${firstOffer.id}`,
      priority: 'alta',
      category: 'mercado',
      title:
        pendingIncomingOffers.length === 1
          ? `Proposta do ${firstOffer.buyingClubShortName} por ${firstOffer.playerName}`
          : `${pendingIncomingOffers.length} propostas recebidas por atletas do elenco`,
      subtitle:
        firstOffer.kind === 'emprestimo'
          ? `Empréstimo · ${firstOffer.buyingClubName}`
          : `${firstOffer.buyingClubName} aguarda resposta no Mercado`,
      actionLabel: 'Analisar',
      targetTab: 'transfers',
      playerId: firstOffer.playerId,
    });
  } else {
    const pendingPitches = (state.autonomousMarket?.agentPitches || []).filter(
      (p) => p.status === 'pendente',
    );
    if (pendingPitches.length > 0) {
      const topPitch = pendingPitches[0];
      decisions.push({
        id: `mkt_pitch_${topPitch.id}`,
        priority: 'media',
        category: 'mercado',
        title: topPitch.headline,
        subtitle: `${topPitch.agentName} · ${topPitch.agencyName}`,
        actionLabel: 'Ver Mercado',
        targetTab: 'transfers',
        playerId: topPitch.playerId,
      });
    }
  }

  // 2. Active negotiations with counter-offers or awaiting personal contract
  const openSessions = Object.values(state.negotiations?.sessions || {}).filter(
    (s) => s.stage === 'clube' || s.stage === 'pessoal',
  );
  if (openSessions.length > 0) {
    const first = openSessions[0];
    const targetPlayer = state.players[first.playerId];
    const hasCounter =
      (first.stage === 'clube' && Boolean(first.clubCounterOffer)) ||
      (first.stage === 'pessoal' && Boolean(first.personalCounterOffer));
    decisions.push({
      id: `neg_${openSessions.length}`,
      priority: 'alta',
      category: 'mercado',
      title:
        openSessions.length === 1 && targetPlayer
          ? `Negociação aberta por ${targetPlayer.name}`
          : `${openSessions.length} negociações de contratação em andamento`,
      subtitle:
        first.stage === 'pessoal'
          ? 'Clube liberou — falta acordo pessoal com o atleta'
          : hasCounter
            ? 'Contraproposta recebida aguardando resposta'
            : 'Tratativa em curso no mercado',
      actionLabel: 'Continuar',
      targetTab: 'transfers',
      playerId: targetPlayer?.id,
    });
  }

  // 3. Loan buy options with pending decision (especially when deadline is within 6 rounds)
  const pendingBuyOptions: Player[] = Object.values(state.players).filter((p) => {
    const loan = p.activeLoan;
    return Boolean(
      loan &&
        loan.status === 'ativo' &&
        loan.loanClubId === userClubId &&
        loan.type === 'opcao_compra' &&
        loan.optionDecision === 'pendente',
    );
  });
  if (pendingBuyOptions.length > 0) {
    const urgent = pendingBuyOptions[0];
    const loan = urgent.activeLoan!;
    const deadlineLabel =
      loan.optionDeadlineRound && loan.optionDeadlineSeason
        ? `Prazo: S${loan.optionDeadlineRound} · T${loan.optionDeadlineSeason}`
        : `Fim da T${loan.endSeason}`;
    const isNear =
      loan.optionDeadlineSeason === state.season &&
      Boolean(loan.optionDeadlineRound && loan.optionDeadlineRound - state.currentRound <= 6);
    decisions.push({
      id: `loan_opt_pending_${pendingBuyOptions.length}`,
      priority: isNear ? 'alta' : 'media',
      category: 'emprestimo',
      title:
        pendingBuyOptions.length === 1
          ? `Opção de compra pendente: ${urgent.name}`
          : `${pendingBuyOptions.length} opções de compra de empréstimo pendentes`,
      subtitle: deadlineLabel,
      actionLabel: 'Decidir',
      targetTab: 'transfers',
      playerId: urgent.id,
    });
  }

  // 4. Youth Academy age limit alerts
  const youthPlayers = getClubYouthPlayers(state.players, userClubId);
  const youthAlerts = youthPlayers.filter((p) => {
    if (!p.ageLimitWarning) return false;
    const cat = p.youthCategory || 'sub20';
    return cat === 'sub20' || p.age > YOUTH_CATEGORY_SPECS[cat].maxAge;
  });
  if (youthAlerts.length > 0) {
    decisions.push({
      id: `youth_alerts_${youthAlerts.length}`,
      priority: 'media',
      category: 'base',
      title:
        youthAlerts.length === 1
          ? `${youthAlerts[0].name} atingiu limite etário na base`
          : `${youthAlerts.length} atletas da base exigem promoção ou definição`,
      subtitle: 'Categorias de Base · evitar perda por limite de idade',
      actionLabel: 'Ver Base',
      targetTab: 'youth',
    });
  }

  // 5. Completed scouting missions with candidates found
  const completedMissions = (state.scoutingMissions || []).filter(
    (m) => m.status === 'concluida' && m.results.length > 0,
  );
  if (completedMissions.length > 0) {
    const latest = completedMissions[0];
    decisions.push({
      id: `scout_done_${latest.id}`,
      priority: 'media',
      category: 'scouting',
      title: `Relatório pronto: missão de ${latest.criteria.position}`,
      subtitle: `${latest.scoutName} encontrou ${latest.results.length} candidato(s)`,
      actionLabel: 'Revisar',
      targetTab: 'scouting',
    });
  }

  return decisions.slice(0, 5);
}
