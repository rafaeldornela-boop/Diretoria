import type { GameState, PlayerMemoryKind } from '../types/game';
import { getRelationshipQualitativeStatus } from '../engine/negotiationEngine';
import type {
  AIMemoryCategory,
  AIMemorySentiment,
  CharacterMemoryRecord,
  CharacterMemorySnapshot,
  CharacterReference,
} from './types';

const MAX_DEFAULT_MEMORY_RECORDS = 10;

function mapPlayerMemoryKind(kind: PlayerMemoryKind): AIMemoryCategory {
  switch (kind) {
    case 'promessa_feita':
    case 'promessa_cumprida':
    case 'promessa_quebrada':
      return 'promessa';
    case 'conversa':
      return 'conversa';
    case 'conflito':
    case 'reconciliacao':
      return 'conflito';
    case 'relacao':
      return 'relacionamento';
    case 'vida_pessoal':
    case 'saude':
      return 'vida_pessoal';
    case 'substituicao':
      return 'tatica';
    case 'decisao':
    default:
      return 'decisao';
  }
}

function recencyAndImportanceScore(
  rec: CharacterMemoryRecord,
  currentSeason: number,
  currentRound: number,
): number {
  const seasonGap = Math.max(0, currentSeason - rec.season);
  const roundGap = seasonGap === 0 ? Math.max(0, currentRound - rec.round) : seasonGap * 32;
  const recencyBonus = Math.max(0, 12 - Math.floor(roundGap / 3));
  return rec.importance * 2 + recencyBonus;
}

/**
 * In-memory bounded store ready for Phase 2+ contextual memory persistence.
 * Completely independent from existing GameState saves in Phase 1 (can be serialized later).
 */
export class CharacterMemoryStore {
  private readonly maxPerCharacter: number;
  private readonly recordsByKey = new Map<string, CharacterMemoryRecord[]>();

  constructor(maxPerCharacter = 24) {
    this.maxPerCharacter = Math.max(4, maxPerCharacter);
  }

  private keyOf(role: CharacterReference['role'], entityId: string): string {
    return `${role}:${entityId}`;
  }

  add(record: CharacterMemoryRecord): void {
    const key = this.keyOf(record.characterRole, record.characterId);
    const existing = this.recordsByKey.get(key) ?? [];
    if (existing.some((item) => item.id === record.id)) {
      return;
    }
    const next = [record, ...existing]
      .sort((a, b) => b.season - a.season || b.round - a.round || b.importance - a.importance)
      .slice(0, this.maxPerCharacter);
    this.recordsByKey.set(key, next);
  }

  list(ref: CharacterReference, limit = MAX_DEFAULT_MEMORY_RECORDS): CharacterMemoryRecord[] {
    const key = this.keyOf(ref.role, ref.entityId);
    const items = this.recordsByKey.get(key) ?? [];
    return items.slice(0, Math.max(1, limit));
  }

  clear(ref?: CharacterReference): void {
    if (!ref) {
      this.recordsByKey.clear();
      return;
    }
    this.recordsByKey.delete(this.keyOf(ref.role, ref.entityId));
  }

  serialize(): Record<string, CharacterMemoryRecord[]> {
    const out: Record<string, CharacterMemoryRecord[]> = {};
    for (const [key, list] of this.recordsByKey.entries()) {
      out[key] = list.map((item) => ({ ...item }));
    }
    return out;
  }

  static hydrate(
    data: Record<string, CharacterMemoryRecord[]> | undefined,
    maxPerCharacter = 24,
  ): CharacterMemoryStore {
    const store = new CharacterMemoryStore(maxPerCharacter);
    if (!data || typeof data !== 'object') return store;
    for (const list of Object.values(data)) {
      if (!Array.isArray(list)) continue;
      for (const rec of list) {
        if (rec && typeof rec.id === 'string' && typeof rec.summary === 'string') {
          store.add(rec);
        }
      }
    }
    return store;
  }
}

/**
 * Collects a bounded, deduplicated contextual memory snapshot for any Diretoria character
 * using existing GameState records (PlayerBehavioralProfile, ConversationThread, Relationships, News)
 * plus optional extra records from CharacterMemoryStore.
 */
export function collectCharacterMemorySnapshot(
  state: GameState,
  ref: CharacterReference,
  options?: {
    maxRecords?: number;
    memoryStore?: CharacterMemoryStore;
  },
): CharacterMemorySnapshot {
  const maxRecords = Math.max(1, Math.min(20, options?.maxRecords ?? MAX_DEFAULT_MEMORY_RECORDS));
  const collected: CharacterMemoryRecord[] = [];
  const activePromises: CharacterMemorySnapshot['activePromises'] = [];
  const keyRelationships: CharacterMemorySnapshot['keyRelationships'] = [];
  let characterName = ref.entityId;

  const pushUnique = (rec: CharacterMemoryRecord) => {
    if (!collected.some((c) => c.id === rec.id)) {
      collected.push(rec);
    }
  };

  if (options?.memoryStore) {
    for (const rec of options.memoryStore.list(ref, maxRecords)) {
      pushUnique(rec);
    }
  }

  if (ref.role === 'player') {
    const player = state.players[ref.entityId];
    if (player) {
      characterName = player.name;
      const behavior = player.behavior;
      if (behavior) {
        for (const mem of behavior.memories || []) {
          pushUnique({
            id: `pbm_${mem.id}`,
            characterRole: 'player',
            characterId: player.id,
            season: mem.season,
            round: mem.round,
            category: mapPlayerMemoryKind(mem.kind),
            summary: mem.summary,
            sentiment: mem.sentiment,
            importance: mem.impactWeight,
            relatedEntityId: mem.relatedEntityId,
            relatedEntityName: mem.relatedEntityName,
            source: 'player_behavior',
          });
        }
        for (const prom of behavior.activePromises || []) {
          activePromises.push({
            description: prom.description,
            status: prom.status,
            deadlineLabel: `T${prom.deadlineSeason} S${prom.deadlineRound}`,
          });
        }
        keyRelationships.push({
          entityName: state.owner.coach.name,
          relationType: 'Treinador',
          qualityLabel: behavior.coachRelation.statusLabel,
          note: behavior.currentSituationTag,
        });
      }

      // Dressing room peer relations involving this player
      const room = player.clubId ? state.behaviorSystem?.dressingRooms?.[player.clubId] : undefined;
      if (room) {
        for (const rel of room.relations) {
          if (rel.playerAId !== player.id && rel.playerBId !== player.id) continue;
          const peerId = rel.playerAId === player.id ? rel.playerBId : rel.playerAId;
          const peer = state.players[peerId];
          if (!peer) continue;
          keyRelationships.push({
            entityName: peer.name,
            relationType: `Companheiro (${rel.type})`,
            qualityLabel: rel.strength >= 25 ? 'Positiva' : rel.strength <= -20 ? 'Tensa' : 'Neutra',
            note: rel.note,
          });
        }
      }

      // Recent conversation thread messages with President if any
      const thread = state.conversations?.[`player_${player.id}`] || state.conversations?.[player.id];
      if (thread) {
        for (const msg of thread.messages.slice(-4)) {
          pushUnique({
            id: `conv_${msg.id}`,
            characterRole: 'player',
            characterId: player.id,
            season: msg.season,
            round: msg.round,
            category: 'conversa',
            summary: `${msg.senderName}: ${msg.text.slice(0, 140)}`,
            sentiment: 'neutro',
            importance: 5,
            source: 'conversation',
          });
        }
      }
    }
  } else if (ref.role === 'coach') {
    characterName = state.owner.coach.name;
    const trust = state.owner.coach.trust ?? 75;
    keyRelationships.push({
      entityName: state.owner.name,
      relationType: 'Presidente',
      qualityLabel: getRelationshipQualitativeStatus(trust).label,
    });
    const thread = state.conversations?.['coach'];
    if (thread) {
      for (const msg of thread.messages.slice(-5)) {
        pushUnique({
          id: `conv_${msg.id}`,
          characterRole: 'coach',
          characterId: 'coach',
          season: msg.season,
          round: msg.round,
          category: 'conversa',
          summary: `${msg.senderName}: ${msg.text.slice(0, 140)}`,
          sentiment: 'neutro',
          importance: 6,
          source: 'conversation',
        });
      }
    }
  } else if (ref.role === 'staff') {
    const emp = state.owner.staff.find((s) => s.id === ref.entityId);
    if (emp) {
      characterName = emp.name;
      keyRelationships.push({
        entityName: state.owner.name,
        relationType: 'Presidente',
        qualityLabel: getRelationshipQualitativeStatus(emp.trust).label,
      });
      const thread = state.conversations?.[`staff_${emp.id}`] || state.conversations?.[emp.id];
      if (thread) {
        for (const msg of thread.messages.slice(-4)) {
          pushUnique({
            id: `conv_${msg.id}`,
            characterRole: 'staff',
            characterId: emp.id,
            season: msg.season,
            round: msg.round,
            category: 'conversa',
            summary: `${msg.senderName}: ${msg.text.slice(0, 140)}`,
            sentiment: 'neutro',
            importance: 5,
            source: 'conversation',
          });
        }
      }
    }
  } else if (ref.role === 'sporting_director') {
    characterName = state.owner.sportingDirector.name;
    keyRelationships.push({
      entityName: state.owner.name,
      relationType: 'Presidente',
      qualityLabel: 'Parceria Diretiva',
    });
  } else if (ref.role === 'agent') {
    const agent = state.negotiations?.agents?.[ref.entityId];
    if (agent) {
      characterName = agent.name;
      const rel = state.negotiations?.agentRelations?.[agent.id];
      if (rel) {
        const qual = getRelationshipQualitativeStatus(rel.score);
        keyRelationships.push({
          entityName: state.clubs[state.userClubId]?.name || 'Clube',
          relationType: 'Diretoria',
          qualityLabel: qual.label,
          note: rel.recentNote,
        });
        if (rel.recentNote) {
          const sentiment: AIMemorySentiment =
            rel.score >= 62 ? 'positivo' : rel.score <= 38 ? 'negativo' : 'neutro';
          pushUnique({
            id: `agent_rel_${agent.id}_${rel.lastInteractionSeason}_${rel.lastInteractionRound}`,
            characterRole: 'agent',
            characterId: agent.id,
            season: rel.lastInteractionSeason,
            round: rel.lastInteractionRound,
            category: 'mercado',
            summary: rel.recentNote,
            sentiment,
            importance: 7,
            source: 'negotiation',
          });
        }
      }
      const recentPitches = (state.autonomousMarket?.agentPitches || [])
        .filter((p) => p.agentId === agent.id)
        .slice(0, 3);
      for (const pitch of recentPitches) {
        pushUnique({
          id: `pitch_mem_${pitch.id}`,
          characterRole: 'agent',
          characterId: agent.id,
          season: pitch.season,
          round: pitch.round,
          category: 'mercado',
          summary: `${pitch.headline} (${pitch.status})`,
          sentiment: pitch.status === 'aceita' ? 'positivo' : pitch.status === 'recusada' ? 'negativo' : 'neutro',
          importance: 6,
          relatedEntityId: pitch.playerId,
          relatedEntityName: pitch.playerName,
          source: 'negotiation',
        });
      }
    }
  } else if (ref.role === 'journalist') {
    characterName = `Redação · ${ref.entityId}`;
    const outletArticles = (state.newsFeed || [])
      .filter((a) => a.outlet === ref.entityId)
      .slice(0, 5);
    for (const art of outletArticles) {
      pushUnique({
        id: `news_mem_${art.id}`,
        characterRole: 'journalist',
        characterId: ref.entityId,
        season: art.season,
        round: art.round,
        category: 'imprensa',
        summary: art.headline,
        sentiment: 'neutro',
        importance: art.isBreaking ? 8 : 5,
        relatedEntityId: art.relatedPlayerId || art.relatedClubId,
        source: 'news',
      });
    }
  } else if (ref.role === 'owner') {
    characterName = state.owner.name;
  }

  const ranked = collected
    .sort(
      (a, b) =>
        recencyAndImportanceScore(b, state.season, state.currentRound) -
        recencyAndImportanceScore(a, state.season, state.currentRound),
    )
    .slice(0, maxRecords);

  return {
    characterRole: ref.role,
    characterId: ref.entityId,
    characterName,
    records: ranked,
    activePromises: activePromises.slice(0, 5),
    keyRelationships: keyRelationships.slice(0, 6),
  };
}

/**
 * Formats a CharacterMemorySnapshot into concise, token-efficient lines for prompt construction.
 */
export function formatMemoryForPrompt(
  snapshot: CharacterMemorySnapshot,
  maxItems = 6,
): string[] {
  const lines: string[] = [];
  for (const rec of snapshot.records.slice(0, maxItems)) {
    lines.push(`[T${rec.season} S${rec.round} · ${rec.category}] ${rec.summary}`);
  }
  for (const prom of snapshot.activePromises.slice(0, 3)) {
    lines.push(`[Promessa ${prom.status} · prazo ${prom.deadlineLabel}] ${prom.description}`);
  }
  return lines;
}
