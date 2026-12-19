import type {
  CoachDecisionRecord,
  CoachMatchMemory,
} from '../types/coachDecision';
import type {
  FormationKey,
  MatchEvent,
  MatchPlayerPerformance,
  MatchReport,
} from '../types/game';

export type PresentedCoachDecisionStatus = 'executada' | 'rejeitada' | 'nao_validada';

export interface PresentedCoachDecision {
  id: string;
  minute: number;
  side: 'home' | 'away';
  clubShortName: string;
  coachName: string;
  type: CoachDecisionRecord['decision']['type'];
  typeLabel: string;
  title: string;
  reason: string;
  analysisSummary?: string;
  status: PresentedCoachDecisionStatus;
  statusLabel: string;
  rejectionReason?: string;
  consequencesSummary?: string;
  confidencePct: number;
}

const MENTALITY_LABELS: Record<string, string> = {
  ultra_defensiva: 'Ultra Defensiva',
  defensiva: 'Defensiva',
  equilibrada: 'Equilibrada',
  ofensiva: 'Ofensiva',
  ultra_ofensiva: 'Ultra Ofensiva',
};

const PRESSING_LABELS: Record<string, string> = {
  baixa: 'Pressão Baixa',
  media: 'Pressão Média',
  alta: 'Pressão Alta',
};

const LINE_LABELS: Record<string, string> = {
  recuada: 'Linha Recuada',
  normal: 'Linha Normal',
  adiantada: 'Linha Adiantada',
};

const WIDTH_LABELS: Record<string, string> = {
  fechada: 'Amplitude Fechada',
  normal: 'Amplitude Normal',
  aberta: 'Amplitude Aberta',
};

const TEMPO_LABELS: Record<string, string> = {
  lento: 'Ritmo Lento',
  padrao: 'Ritmo Padrão',
  rapido: 'Ritmo Rápido',
};

const PASSING_LABELS: Record<string, string> = {
  curto: 'Passes Curtos',
  misto: 'Passes Mistos',
  direto: 'Jogo Direto',
};

const ROLE_LABELS: Record<string, string> = {
  goleiro: 'Goleiro',
  zagueiro_central: 'Zagueiro Central',
  lateral_defensivo: 'Lateral Defensivo',
  lateral_ofensivo: 'Lateral Ofensivo',
  volante_marcador: 'Volante Marcador',
  armador_recuado: 'Armador Recuado',
  meia_central: 'Meia Central',
  meia_box_to_box: 'Meia Box-to-Box',
  meia_armador: 'Meia Armador',
  ponta_invertida: 'Ponta Invertida',
  ponta_aberta: 'Ponta Aberta',
  segundo_atacante: 'Segundo Atacante',
  centroavante_fixo: 'Centroavante Fixo',
  atacante_movel: 'Atacante Móvel',
};

const DECISION_TYPE_LABELS: Record<CoachDecisionRecord['decision']['type'], string> = {
  substitution: 'Substituição',
  tactical_adjustment: 'Ajuste Tático',
  formation_change: 'Mudança de Formação',
  role_or_position_adjustment: 'Ajuste Individual',
  no_action: 'Manutenção',
};

function resolvePlayerName(
  playerId: string,
  players: Record<string, MatchPlayerPerformance>,
  memory?: CoachMatchMemory,
): string {
  const fromReport = players[playerId]?.playerName;
  if (fromReport) return fromReport;
  const fromSnap = memory?.lastSnapshot?.ownTeam.players.find(
    (p) => p.playerId === playerId,
  )?.name;
  if (fromSnap) return fromSnap;
  return 'Atleta';
}

function formatConsequences(record: CoachDecisionRecord): string | undefined {
  const c = record.consequences;
  if (!c) return undefined;
  if (c.summary && c.summary.trim().length > 0) return c.summary;

  const parts: string[] = [];
  if (c.scoreDiffChange !== 0) {
    parts.push(
      c.scoreDiffChange > 0
        ? `Saldo +${c.scoreDiffChange} gol(s)`
        : `Saldo ${c.scoreDiffChange} gol(s)`,
    );
  }
  if (Math.abs(c.xgForDelta - c.xgAgainstDelta) >= 0.05) {
    const netXg = c.xgForDelta - c.xgAgainstDelta;
    parts.push(`${netXg >= 0 ? '+' : ''}${netXg.toFixed(2)} xG líquido`);
  }
  if (Math.abs(c.possessionPctDelta) >= 1) {
    parts.push(
      `${c.possessionPctDelta >= 0 ? '+' : ''}${Math.round(c.possessionPctDelta)}% posse`,
    );
  }
  if (parts.length === 0) {
    return `Estabilidade mantida (${c.minutesAfterDecision} min após a decisão).`;
  }
  return `${parts.join(' · ')} (${c.minutesAfterDecision} min depois).`;
}

function formatDecisionTitle(
  record: CoachDecisionRecord,
  players: Record<string, MatchPlayerPerformance>,
  memory?: CoachMatchMemory,
): string {
  const d = record.decision;
  switch (d.type) {
    case 'substitution': {
      const outName = resolvePlayerName(d.outPlayerId, players, memory);
      const inName = resolvePlayerName(d.inPlayerId, players, memory);
      return `Sai ${outName}, entra ${inName}`;
    }
    case 'formation_change':
      return `Mudança de formação para ${d.newFormation}`;
    case 'tactical_adjustment': {
      const changes: string[] = [];
      if (d.changes.mentality) {
        changes.push(MENTALITY_LABELS[d.changes.mentality] || d.changes.mentality);
      }
      if (d.changes.pressing) {
        changes.push(PRESSING_LABELS[d.changes.pressing] || d.changes.pressing);
      }
      if (d.changes.defensiveLine) {
        changes.push(LINE_LABELS[d.changes.defensiveLine] || d.changes.defensiveLine);
      }
      if (d.changes.width) {
        changes.push(WIDTH_LABELS[d.changes.width] || d.changes.width);
      }
      if (d.changes.tempo) {
        changes.push(TEMPO_LABELS[d.changes.tempo] || d.changes.tempo);
      }
      if (d.changes.passingStyle) {
        changes.push(PASSING_LABELS[d.changes.passingStyle] || d.changes.passingStyle);
      }
      return changes.length > 0
        ? `Ajuste tático: ${changes.join(' · ')}`
        : 'Ajuste tático na equipe';
    }
    case 'role_or_position_adjustment': {
      const pName = resolvePlayerName(d.playerId, players, memory);
      const roleStr = d.newRole ? ROLE_LABELS[d.newRole] || d.newRole : undefined;
      const posStr = d.newPosition;
      if (posStr && roleStr) return `${pName}: ${posStr} (${roleStr})`;
      if (roleStr) return `${pName}: função ${roleStr}`;
      if (posStr) return `${pName}: deslocado para ${posStr}`;
      return `Ajuste individual em ${pName}`;
    }
    case 'no_action':
      return 'Manutenção do plano de jogo';
  }
}

export function extractPresentedCoachDecisions(
  report: MatchReport,
  options?: { includeNoAction?: boolean },
): PresentedCoachDecision[] {
  const memory = report.coachMemory;
  if (!memory) return [];

  const includeNoAction = options?.includeNoAction ?? false;
  const sides: Array<{ side: 'home' | 'away'; mem: CoachMatchMemory; short: string }> = [
    { side: 'home', mem: memory.home, short: report.homeShortName },
    { side: 'away', mem: memory.away, short: report.awayShortName },
  ];

  const items: PresentedCoachDecision[] = [];
  for (const { side, mem, short } of sides) {
    if (!mem || !Array.isArray(mem.records)) continue;
    for (const rec of mem.records) {
      if (!includeNoAction && rec.decision.type === 'no_action') continue;
      const status: PresentedCoachDecisionStatus = rec.executed
        ? 'executada'
        : rec.validationStatus === 'rejected'
          ? 'rejeitada'
          : 'nao_validada';
      const statusLabel =
        status === 'executada'
          ? 'Executada'
          : status === 'rejeitada'
            ? 'Não aplicada'
            : 'Observação';

      items.push({
        id: rec.recordId,
        minute: rec.minute,
        side,
        clubShortName: short,
        coachName: rec.coachName || mem.coachName,
        type: rec.decision.type,
        typeLabel: DECISION_TYPE_LABELS[rec.decision.type],
        title: formatDecisionTitle(rec, report.players, mem),
        reason: rec.rationale || rec.decision.reason,
        analysisSummary: rec.analysis?.summary,
        status,
        statusLabel,
        rejectionReason: rec.rejectionReason,
        consequencesSummary: formatConsequences(rec),
        confidencePct: Math.round((rec.confidence ?? 0.5) * 100),
      });
    }
  }

  return items.sort((a, b) => a.minute - b.minute || a.side.localeCompare(b.side));
}

export interface LiveMatchSnapshotAtMinute {
  minute: number;
  homeGoals: number;
  awayGoals: number;
  homeFormation: FormationKey;
  awayFormation: FormationKey;
  visibleEvents: MatchEvent[];
  visibleDecisions: PresentedCoachDecision[];
  activeHomePlayers: MatchPlayerPerformance[];
  activeAwayPlayers: MatchPlayerPerformance[];
  ballPosition: { x: number; y: number };
  latestEvent: MatchEvent | null;
}

export function buildLiveMatchSnapshotAtMinute(
  report: MatchReport,
  minute: number,
  allDecisions?: PresentedCoachDecision[],
): LiveMatchSnapshotAtMinute {
  const clampedMinute = Math.max(0, Math.min(90, Math.floor(minute)));
  const visibleEvents = (report.events || []).filter((ev) => ev.minute <= clampedMinute);

  let homeGoals = 0;
  let awayGoals = 0;
  for (const ev of visibleEvents) {
    if (ev.type === 'goal') {
      if (ev.team === 'home') homeGoals += 1;
      else awayGoals += 1;
    }
  }
  // When match reaches 90', ensure exact parity with final MatchReport score
  if (clampedMinute >= 90) {
    homeGoals = report.homeGoals;
    awayGoals = report.awayGoals;
  }

  const decisions = allDecisions ?? extractPresentedCoachDecisions(report);
  const visibleDecisions = decisions.filter((d) => d.minute <= clampedMinute);

  // Determine formations at clampedMinute from executed formation_change decisions
  let homeFormation: FormationKey = report.homeFormation;
  let awayFormation: FormationKey = report.awayFormation;
  if (report.coachMemory) {
    const homeFormationChanges = report.coachMemory.home.records.filter(
      (r) => r.executed && r.decision.type === 'formation_change',
    );
    const awayFormationChanges = report.coachMemory.away.records.filter(
      (r) => r.executed && r.decision.type === 'formation_change',
    );
    const latestHomeChange = [...homeFormationChanges]
      .reverse()
      .find((r) => r.minute <= clampedMinute);
    if (latestHomeChange && latestHomeChange.decision.type === 'formation_change') {
      homeFormation = latestHomeChange.decision.newFormation;
    }
    const latestAwayChange = [...awayFormationChanges]
      .reverse()
      .find((r) => r.minute <= clampedMinute);
    if (latestAwayChange && latestAwayChange.decision.type === 'formation_change') {
      awayFormation = latestAwayChange.decision.newFormation;
    }
  }

  const redCardMinutes = new Map<string, number>();
  for (const ev of visibleEvents) {
    if (ev.type === 'red_card' && ev.playerId) {
      redCardMinutes.set(ev.playerId, ev.minute);
    }
  }

  const isPlayerOnPitch = (p: MatchPlayerPerformance): boolean => {
    const redMin = redCardMinutes.get(p.playerId);
    if (redMin !== undefined && redMin <= clampedMinute) return false;
    if (p.started) {
      return p.subbedOutMinute === undefined || p.subbedOutMinute > clampedMinute;
    }
    return (
      p.subbedInMinute !== undefined &&
      p.subbedInMinute <= clampedMinute &&
      (p.subbedOutMinute === undefined || p.subbedOutMinute > clampedMinute)
    );
  };

  const allPerf = Object.values(report.players || {});
  const activeHomePlayers = allPerf.filter((p) => p.team === 'home' && isPlayerOnPitch(p));
  const activeAwayPlayers = allPerf.filter((p) => p.team === 'away' && isPlayerOnPitch(p));

  const latestEvent = visibleEvents.length > 0 ? visibleEvents[visibleEvents.length - 1] : null;
  const ballPosition =
    latestEvent && latestEvent.x !== undefined && latestEvent.y !== undefined
      ? { x: latestEvent.x, y: latestEvent.y }
      : { x: 50, y: 50 };

  return {
    minute: clampedMinute,
    homeGoals,
    awayGoals,
    homeFormation,
    awayFormation,
    visibleEvents,
    visibleDecisions,
    activeHomePlayers,
    activeAwayPlayers,
    ballPosition,
    latestEvent,
  };
}
