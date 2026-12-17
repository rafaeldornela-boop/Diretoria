import type {
  GameState,
  TransferWindowSpec,
  TransferWindowStatus,
} from '../types/game';

export const TRANSFER_WINDOWS: TransferWindowSpec[] = [
  {
    id: 'janela_1',
    name: 'Janela de Abertura',
    shortName: 'Janela 1',
    startRound: 1,
    endRound: 6,
    description:
      'Principal período de contratações, empréstimos e ajustes de elenco no início da temporada.',
  },
  {
    id: 'janela_2',
    name: 'Janela de Meio de Temporada',
    shortName: 'Janela 2',
    startRound: 16,
    endRound: 21,
    description:
      'Janela de correção de rota na virada do turno para reforços pontuais e reposições.',
  },
];

export function getTransferWindowStatus(
  round: number,
  totalRounds = 32,
): TransferWindowStatus {
  const safeRound = Math.max(1, Math.min(totalRounds, round));
  const activeWindow =
    TRANSFER_WINDOWS.find((w) => safeRound >= w.startRound && safeRound <= w.endRound) || null;

  if (activeWindow) {
    const roundsRemaining = Math.max(0, activeWindow.endRound - safeRound);
    return {
      isOpen: true,
      activeWindow,
      nextWindow:
        TRANSFER_WINDOWS.find((w) => w.startRound > activeWindow.endRound) || TRANSFER_WINDOWS[0],
      roundsRemaining,
      roundsUntilNext: 0,
      allowFreeAgents: true,
      allowRenewals: true,
      summaryLabel: `${activeWindow.name} aberta · S${activeWindow.startRound}–S${activeWindow.endRound} (${
        roundsRemaining === 0 ? 'última semana' : `restam ${roundsRemaining} sem.`
      })`,
    };
  }

  const upcomingInSeason = TRANSFER_WINDOWS.find((w) => w.startRound > safeRound) || null;
  if (upcomingInSeason) {
    const wait = upcomingInSeason.startRound - safeRound;
    return {
      isOpen: false,
      activeWindow: null,
      nextWindow: upcomingInSeason,
      roundsRemaining: 0,
      roundsUntilNext: wait,
      allowFreeAgents: true,
      allowRenewals: true,
      summaryLabel: `Janela fechada · ${upcomingInSeason.name} abre em ${wait} sem. (S${upcomingInSeason.startRound}) · Livres e renovações liberados`,
    };
  }

  const roundsToNextSeason = Math.max(1, totalRounds - safeRound + 1);
  return {
    isOpen: false,
    activeWindow: null,
    nextWindow: TRANSFER_WINDOWS[0],
    roundsRemaining: 0,
    roundsUntilNext: roundsToNextSeason,
    allowFreeAgents: true,
    allowRenewals: true,
    summaryLabel:
      'Janela fechada · Próxima abertura na Temp. seguinte (S1) · Livres e renovações liberados',
  };
}

export function canExecuteMarketOperation(
  state: GameState,
  operation: 'transfer' | 'loan' | 'free_agent' | 'renewal',
): { allowed: boolean; reason?: string; windowStatus: TransferWindowStatus } {
  const windowStatus = getTransferWindowStatus(state.currentRound, state.totalRounds || 32);
  if (operation === 'free_agent' || operation === 'renewal') {
    return { allowed: true, windowStatus };
  }
  if (windowStatus.isOpen) {
    return { allowed: true, windowStatus };
  }
  const nextLabel = windowStatus.nextWindow
    ? `${windowStatus.nextWindow.name} (S${windowStatus.nextWindow.startRound})`
    : 'próxima temporada (S1)';
  return {
    allowed: false,
    windowStatus,
    reason: `Janela de transferências fechada no momento. Transferências e empréstimos entre clubes reabrem na ${nextLabel}. Jogadores livres e renovações seguem disponíveis.`,
  };
}
