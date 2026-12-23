import type { GameState } from '../types/game';
import { clamp } from './deterministicRng';
import { isPlayerActive } from './playerEligibility';
import {
  buildScoutReport,
  createOrAdvanceObserverReport,
  deepenExistingScoutReport,
  MAX_SIMULTANEOUS_OBSERVATIONS,
} from './scoutingEngine';

/**
 * Direct user/CEO scouting actions: toggling player observation,
 * deepening mission candidates, and requesting scout reports.
 */

export function toggleObservePlayer(
  state: GameState,
  playerId: string,
): { state: GameState; message: string; active: boolean } {
  const player = state.players[playerId];
  const userClub = state.clubs[state.userClubId];
  if (!player || !isPlayerActive(player)) {
    return {
      state,
      message: 'Jogadores aposentados não podem ser colocados em observação.',
      active: false,
    };
  }
  if (player.clubId === userClub.id) {
    return {
      state,
      message: 'Apenas atletas de fora do elenco precisam de observação individual.',
      active: false,
    };
  }

  const currentObserved = state.observedPlayerIds || [];
  if (currentObserved.includes(playerId)) {
    return {
      state: {
        ...state,
        observedPlayerIds: currentObserved.filter((id) => id !== playerId),
      },
      message: `Observador liberado do acompanhamento de ${player.name}.`,
      active: false,
    };
  }

  if (currentObserved.length >= MAX_SIMULTANEOUS_OBSERVATIONS) {
    return {
      state,
      message: `Limite de ${MAX_SIMULTANEOUS_OBSERVATIONS} alvos simultâneos em observação individual atingido.`,
      active: false,
    };
  }

  const chiefScout = state.owner.staff.find((s) => s.role === 'Chefe de Olheiros');
  const observerName = chiefScout
    ? `Observação · Equipe ${chiefScout.name.split(' ')[0]}`
    : 'Celso Alencar (Observador)';
  const observerQuality = chiefScout
    ? clamp(Math.round(chiefScout.rating / 5), 10, 19)
    : 13;

  const existing = state.observerReports?.[playerId];
  const initialObs =
    existing ??
    createOrAdvanceObserverReport({
      player,
      round: state.currentRound,
      observerName,
      analyticsLevel: userClub.facilities.analytics,
      observerQuality,
    });

  return {
    state: {
      ...state,
      observedPlayerIds: [...currentObserved, playerId],
      observerReports: {
        ...(state.observerReports || {}),
        [playerId]: initialObs,
      },
    },
    message: `Observador designado para acompanhar ${player.name}. Relatório inicial disponível.`,
    active: true,
  };
}

/**
 * Starts individual observation for a candidate discovered inside a ScoutingMission
 * without mixing general missions with individual tracking.
 */
export function deepenMissionCandidateObservation(
  state: GameState,
  playerId: string,
  sourceMissionId?: string,
): { state: GameState; ok: boolean; message: string } {
  const player = state.players[playerId];
  const userClub = state.clubs[state.userClubId];
  if (!player || !isPlayerActive(player) || player.clubId === userClub.id) {
    return {
      state,
      ok: false,
      message: 'Este jogador não está disponível para observação individual.',
    };
  }

  const currentObserved = state.observedPlayerIds || [];
  if (currentObserved.includes(playerId)) {
    return {
      state,
      ok: true,
      message: `${player.name} já está em acompanhamento individual na aba Observador.`,
    };
  }
  if (currentObserved.length >= MAX_SIMULTANEOUS_OBSERVATIONS) {
    return {
      state,
      ok: false,
      message: `Limite de ${MAX_SIMULTANEOUS_OBSERVATIONS} alvos simultâneos em observação individual atingido. Libere uma vaga na aba Observador.`,
    };
  }

  const sourceMission = sourceMissionId
    ? (state.scoutingMissions ?? []).find((m) => m.id === sourceMissionId)
    : undefined;
  const chiefScout = state.owner.staff.find((s) => s.role === 'Chefe de Olheiros');
  const observerName = sourceMission
    ? `${sourceMission.scoutName} (Acompanhamento)`
    : chiefScout
      ? `Observação · Equipe ${chiefScout.name.split(' ')[0]}`
      : 'Celso Alencar (Observador)';
  const observerQuality =
    sourceMission?.scoutQuality ??
    (chiefScout ? clamp(Math.round(chiefScout.rating / 5), 10, 19) : 13);

  const existing = state.observerReports?.[playerId];
  const report =
    existing ??
    createOrAdvanceObserverReport({
      player,
      round: state.currentRound,
      observerName,
      analyticsLevel: userClub.facilities.analytics,
      observerQuality,
      sourceMissionId,
    });

  return {
    state: {
      ...state,
      observedPlayerIds: [...currentObserved, playerId],
      observerReports: {
        ...(state.observerReports || {}),
        [playerId]: report,
      },
    },
    ok: true,
    message: `${player.name} encaminhado para Observação Individual. Avance rodadas para aprofundar o dossiê.`,
  };
}

export function requestScoutReportForPlayer(
  state: GameState,
  playerId: string,
): { state: GameState; message: string } {
  const player = state.players[playerId];
  const userClub = state.clubs[state.userClubId];
  const cost = 60_000;
  if (!player || !isPlayerActive(player)) {
    return { state, message: 'Jogador aposentado não pode receber relatório de contratação.' };
  }
  if (player.clubId === userClub.id) {
    return { state, message: 'Jogador já pertence ao seu elenco.' };
  }
  if (userClub.balance < cost) {
    return { state, message: 'Saldo insuficiente para deslocar um olheiro (R$ 60 mil).' };
  }

  const hiredScouts = state.scouts.filter((s) => s.hired);
  const matchingScout =
    hiredScouts.find((s) => s.specialtyRegion === player.region) ??
    hiredScouts[0] ??
    state.scouts[0];

  const existing = state.scoutReports.find((r) => r.playerId === playerId);
  const report = existing
    ? deepenExistingScoutReport(existing, player, matchingScout, state.currentRound)
    : buildScoutReport({
        player,
        scout: matchingScout,
        round: state.currentRound,
      });

  return {
    state: {
      ...state,
      clubs: {
        ...state.clubs,
        [userClub.id]: {
          ...userClub,
          balance: userClub.balance - cost,
        },
      },
      scoutReports: [
        report,
        ...state.scoutReports.filter((r) => r.playerId !== playerId),
      ],
      finances: [
        {
          id: `fin_scout_req_${playerId}_${Date.now()}`,
          round: state.currentRound,
          season: state.season,
          category: 'Olheiros' as const,
          description: `Relatório de olheiro: ${player.name} (${matchingScout.name})`,
          amount: -cost,
        },
        ...state.finances,
      ].slice(0, 90),
    },
    message: existing
      ? `Relatório de ${player.name} atualizado por ${matchingScout.name} (${report.knowledge}% de leitura).`
      : `${matchingScout.name} enviou o primeiro relatório de ${player.name}.`,
  };
}
