import type {
  BehavioralPromiseKind,
  CoachRelationshipState,
  DressingRoomState,
  GameState,
  PeerRelationType,
  Player,
  PlayerBehavioralPromise,
} from '../types/game';
import { clamp } from './deterministicRng';
import { isSeniorSquadPlayer } from './playerEligibility';
import { applyMedicalDialogueIntentAdjustment } from './playerMedicalBehaviorEngine';
import {
  deriveCoachRelationStatus,
  derivePlayerSituationTag,
  deriveSquadStandingLabel,
  recordPlayerMemory,
  computeDressingRoomAtmosphere,
  migrateBehavioralSystemState,
} from './playerBehaviorCore';

/**
 * Execution of validated AI-proposed behavioral promises and player responses.
 */

export interface PlayerAIProposalExecutionResult {
  state: GameState;
  applied: boolean;
  summary?: string;
  rejectedReason?: string;
}

const PROMISE_KIND_METADATA: Record<
  BehavioralPromiseKind,
  { label: string; defaultDescription: string; targetMatches?: number; roundsWindow: number }
> = {
  mais_minutos: {
    label: 'Mais minutos em campo',
    defaultDescription: 'Dar mais minutos nas próximas rodadas conforme o rendimento nos treinos.',
    targetMatches: 3,
    roundsWindow: 6,
  },
  titularidade: {
    label: 'Sequência como titular',
    defaultDescription: 'Oferecer sequência no time titular nas próximas partidas.',
    targetMatches: 4,
    roundsWindow: 7,
  },
  renovacao: {
    label: 'Abrir diálogo de renovação',
    defaultDescription: 'Avaliar renovação contratual junto à diretoria nas próximas semanas.',
    roundsWindow: 8,
  },
  transferencia: {
    label: 'Avaliar saída no mercado',
    defaultDescription: 'Considerar propostas adequadas de mercado caso surja oportunidade.',
    roundsWindow: 8,
  },
  espaco_base: {
    label: 'Espaço gradual para a base',
    defaultDescription: 'Integrar gradualmente o jovem aos planos da equipe principal.',
    targetMatches: 2,
    roundsWindow: 7,
  },
  resolucao_conflito: {
    label: 'Mediação de conflito no vestiário',
    defaultDescription: 'Acompanhar e mediar o clima interno para restabelecer harmonia no grupo.',
    roundsWindow: 5,
  },
};

/**
 * Engine-owned bridge that evaluates and applies a validated AI proposal strictly inside
 * existing behavioral systems (coachRelation, playerTrust, existing morale drift,
 * activePromises, and dressingRoom relations).
 *
 * Guarantees:
 * - Never creates a parallel morale system.
 * - Never alters technical/physical/mental attributes, overall, potential, contracts, wages, or finances.
 * - Enforces one coach-relationship adjustment per player per round to prevent farming.
 * - Every applied consequence returns a transparent human-readable summary.
 */
export function applyValidatedPlayerAIProposal(
  state: GameState,
  playerId: string,
  proposal: {
    type: 'adjust_coach_relationship' | 'register_behavioral_promise' | 'adjust_peer_relation';
    rationale: string;
    direction?: 'positiva' | 'neutra' | 'negativa';
    intensity?: 'leve' | 'moderada';
    promiseKind?: BehavioralPromiseKind;
    peerPlayerId?: string;
  },
  options?: {
    alreadyAdjustedThisRound?: boolean;
  },
): PlayerAIProposalExecutionResult {
  const migrated = migrateBehavioralSystemState(state);
  const club = migrated.clubs[migrated.userClubId];
  const player = migrated.players[playerId];
  if (!club || !player || player.clubId !== migrated.userClubId || !player.behavior) {
    return {
      state: migrated,
      applied: false,
      rejectedReason: 'Atleta não pertence ao elenco atual do clube.',
    };
  }

  const starterSet = new Set(club.tactics?.starterIds || []);
  const room = migrated.behaviorSystem?.dressingRooms?.[migrated.userClubId];

  if (proposal.type === 'adjust_coach_relationship') {
    if (options?.alreadyAdjustedThisRound) {
      return {
        state: migrated,
        applied: false,
        rejectedReason: 'Relação com este atleta já foi ajustada nesta semana.',
      };
    }
    const direction = proposal.direction || 'neutra';
    if (direction === 'neutra') {
      return {
        state: migrated,
        applied: false,
        rejectedReason: 'Conversa manteve a relação estável.',
      };
    }

    const sign = direction === 'positiva' ? 1 : -1;
    const step = proposal.intensity === 'moderada' ? 4 : 2;
    const moraleStep = proposal.intensity === 'moderada' ? 2 : 1;

    const prevRel = player.behavior.coachRelation;
    const nextTrust = clamp(prevRel.trust + sign * step, 12, 98);
    const nextRespect = clamp(prevRel.respect + sign * Math.max(1, step - 1), 15, 98);
    const nextFairness = clamp(prevRel.fairnessPerception + sign * Math.max(1, step - 1), 15, 98);
    const nextProject = clamp(
      prevRel.projectIdentification + (sign > 0 ? 1 : -1),
      15,
      98,
    );

    const partialRel = {
      ...prevRel,
      trust: nextTrust,
      respect: nextRespect,
      fairnessPerception: nextFairness,
      projectIdentification: nextProject,
      lastUpdatedSeason: migrated.season,
      lastUpdatedRound: migrated.currentRound,
    };
    const { status, statusLabel } = deriveCoachRelationStatus(partialRel);
    const nextCoachRel: CoachRelationshipState = {
      ...partialRel,
      status,
      statusLabel,
    };

    const nextMorale = clamp(player.morale + sign * moraleStep, 18, 98);
    const adjustedMedPsych = applyMedicalDialogueIntentAdjustment(
      player,
      sign > 0 ? 'positiva' : 'negativa',
    );
    const updatedPlayer: Player = {
      ...player,
      morale: nextMorale,
      behavior: {
        ...player.behavior,
        coachRelation: nextCoachRel,
        medicalPsychology: adjustedMedPsych ?? player.behavior.medicalPsychology,
        currentSituationTag: derivePlayerSituationTag(
          {
            ...player,
            behavior: {
              ...player.behavior,
              medicalPsychology: adjustedMedPsych ?? player.behavior.medicalPsychology,
            },
          },
          nextCoachRel,
          player.behavior.personalLife,
          starterSet.has(player.id),
          room?.relations || [],
        ),
        squadStandingLabel: deriveSquadStandingLabel(player, starterSet.has(player.id), room),
      },
    };

    return {
      state: {
        ...migrated,
        players: {
          ...migrated.players,
          [player.id]: updatedPlayer,
        },
        playerTrust: {
          ...(migrated.playerTrust || {}),
          [player.id]: nextTrust,
        },
      },
      applied: true,
      summary:
        sign > 0
          ? `Relação com a comissão fortalecida (${statusLabel}).`
          : `Desgaste registrado na relação com a comissão (${statusLabel}).`,
    };
  }

  if (proposal.type === 'register_behavioral_promise') {
    const kind = proposal.promiseKind;
    if (!kind || !PROMISE_KIND_METADATA[kind]) {
      return {
        state: migrated,
        applied: false,
        rejectedReason: 'Tipo de promessa não reconhecido pelo motor.',
      };
    }

    const activePromises = player.behavior.activePromises.filter((p) => p.status === 'ativa');
    if (activePromises.some((p) => p.kind === kind)) {
      return {
        state: migrated,
        applied: false,
        rejectedReason: 'Já existe uma promessa ativa equivalente para este atleta.',
      };
    }
    if (activePromises.length >= 3) {
      return {
        state: migrated,
        applied: false,
        rejectedReason: 'Limite de promessas simultâneas atingido para este atleta.',
      };
    }

    const meta = PROMISE_KIND_METADATA[kind];
    const rawDeadlineRound = migrated.currentRound + meta.roundsWindow;
    const deadlineSeason =
      rawDeadlineRound > migrated.totalRounds ? migrated.season + 1 : migrated.season;
    const deadlineRound =
      rawDeadlineRound > migrated.totalRounds
        ? Math.min(migrated.totalRounds, rawDeadlineRound - migrated.totalRounds)
        : rawDeadlineRound;

    const cleanRationale = proposal.rationale.trim();
    const description =
      cleanRationale.length >= 12 ? cleanRationale.slice(0, 160) : meta.defaultDescription;

    const newPromise: PlayerBehavioralPromise = {
      id: `prom_ai_${player.id}_${migrated.season}_${migrated.currentRound}_${kind}`,
      kind,
      description,
      madeSeason: migrated.season,
      madeRound: migrated.currentRound,
      deadlineSeason,
      deadlineRound,
      status: 'ativa',
      targetMatches: meta.targetMatches,
      progressMatches: 0,
    };

    const withPromise: Player = recordPlayerMemory(
      {
        ...player,
        behavior: {
          ...player.behavior,
          activePromises: [newPromise, ...player.behavior.activePromises].slice(0, 6),
        },
      },
      {
        season: migrated.season,
        round: migrated.currentRound,
        kind: 'promessa_feita',
        summary: `Compromisso assumido em conversa individual: ${meta.label} (prazo T${deadlineSeason} S${deadlineRound}).`,
        sentiment: 'positivo',
        impactWeight: 8,
      },
    );

    return {
      state: {
        ...migrated,
        players: {
          ...migrated.players,
          [player.id]: withPromise,
        },
      },
      applied: true,
      summary: `Compromisso registrado no motor: ${meta.label} (prazo T${deadlineSeason} S${deadlineRound}).`,
    };
  }

  if (proposal.type === 'adjust_peer_relation') {
    const peerId = proposal.peerPlayerId;
    const peer = peerId ? migrated.players[peerId] : undefined;
    if (!room || !peer || peer.id === player.id || peer.clubId !== migrated.userClubId) {
      return {
        state: migrated,
        applied: false,
        rejectedReason: 'Companheiro de elenco inválido para ajuste de vestiário.',
      };
    }

    const direction = proposal.direction || 'positiva';
    const existingIdx = room.relations.findIndex(
      (r) =>
        (r.playerAId === player.id && r.playerBId === peer.id) ||
        (r.playerAId === peer.id && r.playerBId === player.id),
    );

    if (existingIdx < 0 && direction === 'negativa') {
      return {
        state: migrated,
        applied: false,
        rejectedReason: 'Não é permitido criar conflito sem vínculo prévio no vestiário.',
      };
    }

    const nextRelations = [...room.relations];
    let updatedPlayer = player;
    let summaryText: string;

    if (existingIdx >= 0) {
      const existing = nextRelations[existingIdx];
      const delta =
        direction === 'positiva'
          ? proposal.intensity === 'moderada'
            ? 14
            : 8
          : direction === 'negativa'
            ? proposal.intensity === 'moderada'
              ? -12
              : -7
            : 0;
      if (delta === 0) {
        return { state: migrated, applied: false, rejectedReason: 'Sem alteração de vínculo.' };
      }

      const nextStrength = clamp(existing.strength + delta, -95, 95);
      let nextType: PeerRelationType = existing.type;
      let nextNote = existing.note;

      if (existing.type === 'conflito' && nextStrength >= -5) {
        nextType = 'respeito';
        nextNote = `Clima amenizado após conversa individual com a comissão (T${migrated.season} S${migrated.currentRound}).`;
        updatedPlayer = recordPlayerMemory(updatedPlayer, {
          season: migrated.season,
          round: migrated.currentRound,
          kind: 'reconciliacao',
          summary: `Atrito com ${peer.name} amenizado após mediação com o treinador.`,
          sentiment: 'positivo',
          impactWeight: 7,
          relatedEntityId: peer.id,
          relatedEntityName: peer.name,
        });
      }

      nextRelations[existingIdx] = {
        ...existing,
        type: nextType,
        strength: nextStrength,
        lastUpdatedRound: migrated.currentRound,
        note: nextNote,
      };
      summaryText =
        nextType !== existing.type
          ? `Tensão com ${peer.name} amenizada no vestiário.`
          : delta > 0
            ? `Relação com ${peer.name} fortalecida no vestiário.`
            : `Tensão com ${peer.name} acentuada no vestiário.`;
    } else {
      // Only positive new bonds (veteran-youth mentorship or newcomer integration)
      const isVeteranYouth =
        (player.age >= 27 && peer.age <= 21) || (peer.age >= 27 && player.age <= 21);
      const newType: PeerRelationType = isVeteranYouth ? 'mentoria' : 'respeito';
      nextRelations.push({
        id: `rel_ai_${player.id}_${peer.id}_${migrated.season}_${migrated.currentRound}`,
        clubId: migrated.userClubId,
        playerAId: player.id,
        playerBId: peer.id,
        type: newType,
        strength: 28,
        startedSeason: migrated.season,
        startedRound: migrated.currentRound,
        lastUpdatedRound: migrated.currentRound,
        note: isVeteranYouth
          ? `Aproximação entre liderança experiente e jovem incentivada pela comissão.`
          : `Integração positiva no grupo estimulada em conversa individual.`,
      });
      summaryText = isVeteranYouth
        ? `Aproximação de mentoria com ${peer.name} iniciada no vestiário.`
        : `Integração positiva com ${peer.name} registrada no vestiário.`;
    }

    const clubSeniorPlayers = Object.values(migrated.players).filter(
      (p) => p.clubId === migrated.userClubId && isSeniorSquadPlayer(p),
    );
    const { atmosphere, cohesionLabel, recentSummary } = computeDressingRoomAtmosphere(
      clubSeniorPlayers,
      nextRelations,
      room.leaderIds,
    );

    const nextRoom: DressingRoomState = {
      ...room,
      relations: nextRelations,
      atmosphere,
      cohesionLabel,
      recentSummary,
    };

    return {
      state: {
        ...migrated,
        players: {
          ...migrated.players,
          [updatedPlayer.id]: updatedPlayer,
        },
        behaviorSystem: {
          ...migrated.behaviorSystem!,
          dressingRooms: {
            ...migrated.behaviorSystem!.dressingRooms,
            [migrated.userClubId]: nextRoom,
          },
        },
      },
      applied: true,
      summary: summaryText,
    };
  }

  return {
    state: migrated,
    applied: false,
    rejectedReason: 'Tipo de proposta não aplicável.',
  };
}
