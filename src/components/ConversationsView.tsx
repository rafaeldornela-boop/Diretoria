import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  CheckCircle2,
  ClipboardList,
  Handshake,
  Landmark,
  MessageSquare,
  Search,
  Send,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  ConversationCategory,
  ConversationTone,
  DialogueSituationKind,
  GameState,
  Player,
} from '../types/game';
import {
  COACH_CONTACT_ID,
  getContactTrust,
  getTopicsForContact,
  hasTalkedThisRound,
} from '../engine/presidentConversationEngine';
import {
  deriveAgentProfile,
  getPlayerBehavioralOverview,
  PERSONAL_LEAVE_LABELS,
  resolveSuggestedNegotiationAction,
} from '../engine/playerBehaviorEngine';
import { getRelationshipQualitativeStatus } from '../engine/negotiationEngine';
import type { PersonalLeaveRecipient } from '../types/game';
import { CLUB_PRESIDENT_CONTACT_ID } from '../ai/presidentAI';
import { TECHNICAL_MEETING_CONTACT_ID } from '../ai/staffAI';
import { formatMoney } from '../utils/format';
import { CharacterPortrait } from './CharacterPortrait';
import { PresidentOfficePanel } from './PresidentOfficePanel';
import { PlayerConversationPanel } from './PlayerConversationPanel';
import { StaffConversationPanel } from './StaffConversationPanel';
import { TechnicalMeetingPanel } from './TechnicalMeetingPanel';
import { AgentConversationPanel } from './AgentConversationPanel';
import type { DispatchAIOperationFn } from '../ai/aiStateTransaction';

type ConversationsViewTab = ConversationCategory | 'meeting';

export interface ConversationTarget {
  category: ConversationCategory;
  contactId: string;
}

interface ConversationsViewProps {
  state: GameState;
  squad: Player[];
  youthSquad?: Player[];
  initialTarget?: ConversationTarget | null;
  onTalk: (
    category: ConversationCategory,
    contactId: string,
    topicId: string,
  ) => void;
  onStartChainedDialogue: (params: {
    targetType: 'player' | 'agent';
    entityId: string;
    situationId?: string;
    situationKind?: DialogueSituationKind;
    relatedPlayerId?: string;
  }) => void;
  onAdvanceChainedDialogue: (entityId: string, choiceId: string) => void;
  onDispatchAIOperation: DispatchAIOperationFn;
  getCareerSessionId?: () => number;
  onInspectPlayer: (player: Player) => void;
  onOpenStaffMarket: () => void;
  onOpenNegotiation?: (player: Player) => void;
  onOpenOutgoingLoan?: (player: Player) => void;
  onResolveLeaveRequest?: (
    requestId: string,
    decision: {
      action: 'aprovar' | 'negociar' | 'recusar';
      decidedBy: PersonalLeaveRecipient;
      approvedMatches?: number;
      decisionNote?: string;
    },
  ) => void;
}

const TONE_LABELS: Record<ConversationTone, { text: string; colorClass: string }> = {
  apoio: { text: 'Apoio', colorClass: 'text-emerald-700' },
  estrategia: { text: 'Estratégia', colorClass: 'text-sky-700' },
  cobranca: { text: 'Cobrança', colorClass: 'text-amber-700' },
  beneficio: { text: 'Investimento', colorClass: 'text-emerald-700' },
};

const LEAVE_RECIPIENT_LABELS: Record<PersonalLeaveRecipient, string> = {
  ceo: 'CEO',
  treinador: 'Treinador',
  diretor_futebol: 'Diretor de Futebol',
  diretor_base: 'Diretor de Base',
};

export const ConversationsView: React.FC<ConversationsViewProps> = ({
  state,
  squad,
  youthSquad = [],
  initialTarget,
  onTalk,
  onStartChainedDialogue,
  onAdvanceChainedDialogue,
  onDispatchAIOperation,
  getCareerSessionId,
  onInspectPlayer,
  onOpenStaffMarket,
  onOpenNegotiation,
  onOpenOutgoingLoan,
  onResolveLeaveRequest,
}) => {
  const [category, setCategory] = useState<ConversationsViewTab>(
    initialTarget?.contactId === TECHNICAL_MEETING_CONTACT_ID
      ? 'meeting'
      : initialTarget?.category || 'players',
  );
  const [playerScope, setPlayerScope] = useState<'senior' | 'youth'>('senior');
  const [playerChatMode, setPlayerChatMode] = useState<'ai' | 'situational'>('ai');
  const [staffChatMode, setStaffChatMode] = useState<'ai' | 'executive'>('ai');
  const [selectedContactId, setSelectedContactId] = useState<string>(
    initialTarget?.contactId || squad[0]?.id || COACH_CONTACT_ID,
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [forceTraditionalAgentId, setForceTraditionalAgentId] = useState<string | null>(null);
  const [leaveNegotiateMatches, setLeaveNegotiateMatches] = useState<Record<string, number>>({});
  const executiveActionsRef = useRef<HTMLDivElement | null>(null);
  const [leaveRefusalNotes, setLeaveRefusalNotes] = useState<Record<string, string>>({});
  const feedRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setForceTraditionalAgentId(null);
  }, [selectedContactId, category]);

  const club = state.clubs[state.userClubId];
  const { owner } = state;
  const behaviorSys = state.behaviorSystem;

  const pendingSituations = useMemo(
    () => (behaviorSys?.pendingSituations || []).filter((s) => !s.resolved),
    [behaviorSys?.pendingSituations],
  );
  const pendingOutreaches = useMemo(
    () => (behaviorSys?.agentOutreaches || []).filter((o) => o.status === 'pendente'),
    [behaviorSys?.agentOutreaches],
  );
  const pendingLeaveRequests = useMemo(
    () => (behaviorSys?.leaveRequests || []).filter((r) => r.status === 'pendente'),
    [behaviorSys?.leaveRequests],
  );

  const sortedSeniorSquad = useMemo(() => {
    const starterSet = new Set(club.tactics.starterIds);
    const urgentIds = new Set(pendingSituations.map((s) => s.entityId));
    return [...squad].sort((a, b) => {
      const aUrg = urgentIds.has(a.id) ? 1 : 0;
      const bUrg = urgentIds.has(b.id) ? 1 : 0;
      if (aUrg !== bUrg) return bUrg - aUrg;
      const aS = starterSet.has(a.id) ? 1 : 0;
      const bS = starterSet.has(b.id) ? 1 : 0;
      if (aS !== bS) return bS - aS;
      return b.overall - a.overall;
    });
  }, [squad, club.tactics.starterIds, pendingSituations]);

  const sortedYouthSquad = useMemo(() => {
    const urgentIds = new Set(pendingSituations.map((s) => s.entityId));
    return [...youthSquad].sort((a, b) => {
      const aUrg = urgentIds.has(a.id) ? 1 : 0;
      const bUrg = urgentIds.has(b.id) ? 1 : 0;
      if (aUrg !== bUrg) return bUrg - aUrg;
      return b.potential - a.potential;
    });
  }, [youthSquad, pendingSituations]);

  const agentsList = useMemo(() => {
    const allAgents = Object.values(state.negotiations?.agents || {});
    const pendingAgentIds = new Set(pendingOutreaches.map((o) => o.agentId));
    const userClubAgentIds = new Set(
      squad.map((p) => p.agentId).filter((id): id is string => Boolean(id)),
    );
    return [...allAgents].sort((a, b) => {
      const aPend = pendingAgentIds.has(a.id) ? 2 : userClubAgentIds.has(a.id) ? 1 : 0;
      const bPend = pendingAgentIds.has(b.id) ? 2 : userClubAgentIds.has(b.id) ? 1 : 0;
      if (aPend !== bPend) return bPend - aPend;
      const relA = state.negotiations?.agentRelations?.[a.id]?.score ?? 55;
      const relB = state.negotiations?.agentRelations?.[b.id]?.score ?? 55;
      return relB - relA;
    });
  }, [state.negotiations?.agents, state.negotiations?.agentRelations, pendingOutreaches, squad]);

  const lastAppliedTargetRef = useRef<ConversationTarget | null>(null);

  useEffect(() => {
    if (initialTarget && initialTarget !== lastAppliedTargetRef.current) {
      lastAppliedTargetRef.current = initialTarget;
      if (initialTarget.contactId === TECHNICAL_MEETING_CONTACT_ID) {
        setCategory('meeting');
        return;
      }
      setCategory(initialTarget.category);
      setSelectedContactId(initialTarget.contactId);
      if (initialTarget.category === 'players') {
        const targetPlayer = state.players[initialTarget.contactId];
        if (targetPlayer?.squadLevel === 'youth') {
          setPlayerScope('youth');
        } else {
          setPlayerScope('senior');
        }
      }
    }
  }, [initialTarget, state.players]);

  const handleCategoryChange = (nextCat: ConversationsViewTab) => {
    setCategory(nextCat);
    if (nextCat === 'meeting') {
      return;
    }
    if (nextCat === 'president') {
      setSelectedContactId(CLUB_PRESIDENT_CONTACT_ID);
    } else if (nextCat === 'coach') {
      setSelectedContactId(COACH_CONTACT_ID);
    } else if (nextCat === 'staff') {
      setSelectedContactId(owner.staff[0]?.id || 'staff_director');
    } else if (nextCat === 'agents') {
      setSelectedContactId(agentsList[0]?.id || '');
    } else {
      const list = playerScope === 'youth' ? sortedYouthSquad : sortedSeniorSquad;
      setSelectedContactId(list[0]?.id || sortedSeniorSquad[0]?.id || '');
    }
  };

  const handleOpenStaffFromMeeting = (staffId: string) => {
    if (staffId === COACH_CONTACT_ID) {
      setCategory('coach');
      setSelectedContactId(COACH_CONTACT_ID);
    } else {
      setCategory('staff');
      setSelectedContactId(staffId);
    }
    setStaffChatMode('ai');
  };

  const currentPlayerPool = playerScope === 'youth' ? sortedYouthSquad : sortedSeniorSquad;

  const filteredPlayers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return currentPlayerPool;
    return currentPlayerPool.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.position.toLowerCase().includes(q),
    );
  }, [currentPlayerPool, searchQuery]);

  const activeContactId = useMemo(() => {
    if (category === 'meeting') return TECHNICAL_MEETING_CONTACT_ID;
    if (category === 'president') return CLUB_PRESIDENT_CONTACT_ID;
    if (category === 'coach') return COACH_CONTACT_ID;
    if (category === 'staff') {
      return owner.staff.some((e) => e.id === selectedContactId)
        ? selectedContactId
        : owner.staff[0]?.id || 'staff_director';
    }
    if (category === 'agents') {
      return agentsList.some((a) => a.id === selectedContactId)
        ? selectedContactId
        : agentsList[0]?.id || '';
    }
    const inPool = currentPlayerPool.some((p) => p.id === selectedContactId);
    if (inPool) return selectedContactId;
    const inAny = [...sortedSeniorSquad, ...sortedYouthSquad].some((p) => p.id === selectedContactId);
    if (inAny) return selectedContactId;
    return currentPlayerPool[0]?.id || '';
  }, [category, selectedContactId, owner.staff, agentsList, currentPlayerPool, sortedSeniorSquad, sortedYouthSquad]);

  const activePlayer =
    category === 'players' ? state.players[activeContactId] || null : null;
  const activeEmployee =
    category === 'staff'
      ? owner.staff.find((e) => e.id === activeContactId) || null
      : null;
  const activeAgent =
    category === 'agents'
      ? state.negotiations?.agents?.[activeContactId] || null
      : null;

  const activeChainedDialogue =
    (category === 'players' || category === 'agents') && activeContactId
      ? behaviorSys?.activeDialogues?.[activeContactId] || null
      : null;

  const activeTrust =
    category === 'meeting'
      ? 75
      : category === 'president'
        ? state.clubPresident?.relationship.trustLevel ?? 65
        : category === 'agents'
          ? state.negotiations?.agentRelations?.[activeContactId]?.score ?? 55
          : getContactTrust(state, category, activeContactId);
  const talkedThisRound =
    category === 'president' || category === 'meeting'
      ? false
      : hasTalkedThisRound(state, activeContactId);
  const thread =
    category === 'president' || category === 'meeting'
      ? undefined
      : state.conversations?.[activeContactId];
  const messageCount = (thread?.messages.length ?? 0) + (activeChainedDialogue?.messages.length ?? 0);

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [activeContactId, messageCount]);

  const topics = useMemo(() => {
    if (category === 'president' || category === 'agents' || category === 'meeting') return [];
    if (category === 'players' && activePlayer?.squadLevel === 'youth') return [];
    return getTopicsForContact(state, category, activeContactId);
  }, [state, category, activeContactId, activePlayer?.squadLevel]);

  const activeBehavioralOverview = useMemo(
    () => (activePlayer ? getPlayerBehavioralOverview(state, activePlayer) : null),
    [state, activePlayer],
  );

  const activeAgentOutreach = useMemo(
    () =>
      activeAgent
        ? pendingOutreaches.find((o) => o.agentId === activeAgent.id) || null
        : null,
    [activeAgent, pendingOutreaches],
  );
  const activeAgentProfile = useMemo(
    () => (activeAgent ? deriveAgentProfile(activeAgent) : null),
    [activeAgent],
  );
  const activeAgentRelRecord = activeAgent
    ? state.negotiations?.agentRelations?.[activeAgent.id]
    : undefined;
  const activeAgentRelStatus = useMemo(
    () => getRelationshipQualitativeStatus(activeAgentRelRecord?.score ?? 55),
    [activeAgentRelRecord?.score],
  );
  const suggestedNegAction = useMemo(
    () =>
      activeChainedDialogue?.status === 'concluida'
        ? resolveSuggestedNegotiationAction(state, activeChainedDialogue)
        : null,
    [state, activeChainedDialogue],
  );
  const canRenderSuggestedNegButton = Boolean(
    suggestedNegAction &&
      state.players[suggestedNegAction.playerId] &&
      (suggestedNegAction.kind === 'external_transfer'
        ? Boolean(onOpenNegotiation)
        : suggestedNegAction.kind === 'outgoing_loan'
          ? Boolean(onOpenOutgoingLoan)
          : true),
  );
  const handleExecuteSuggestedNegotiation = () => {
    if (!suggestedNegAction) return;
    const targetPlayer = state.players[suggestedNegAction.playerId];
    if (!targetPlayer) return;
    if (suggestedNegAction.kind === 'external_transfer') {
      onOpenNegotiation?.(targetPlayer);
      return;
    }
    if (suggestedNegAction.kind === 'outgoing_loan') {
      onOpenOutgoingLoan?.(targetPlayer);
      return;
    }
    // Route own-club renewal / market-listing suggestions to the existing official
    // executive actions panel so the CEO explicitly confirms (never auto-executes).
    setCategory('players');
    setPlayerScope(targetPlayer.squadLevel === 'youth' ? 'youth' : 'senior');
    setSelectedContactId(targetPlayer.id);
    setPlayerChatMode('situational');
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        executiveActionsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  };

  const trustBarColor =
    activeTrust >= 75
      ? 'bg-emerald-500'
      : activeTrust >= 50
        ? 'bg-sky-500'
        : 'bg-amber-500';

  const handleOpenPendingSituation = (sit: typeof pendingSituations[number]) => {
    const p = state.players[sit.entityId];
    setCategory('players');
    if (p?.squadLevel === 'youth') setPlayerScope('youth');
    else setPlayerScope('senior');
    setSelectedContactId(sit.entityId);
    setPlayerChatMode('situational');
    onStartChainedDialogue({
      targetType: 'player',
      entityId: sit.entityId,
      situationId: sit.id,
      situationKind: sit.kind,
      relatedPlayerId: sit.relatedPlayerId,
    });
  };

  const handleOpenPendingOutreach = (out: typeof pendingOutreaches[number]) => {
    setCategory('agents');
    setSelectedContactId(out.agentId);
    onStartChainedDialogue({
      targetType: 'agent',
      entityId: out.agentId,
      situationId: out.id,
      situationKind: out.kind === 'convite_social' ? 'convite_empresario' : 'abordagem_empresario',
      relatedPlayerId: out.playerId,
    });
  };

  const totalPendingCount =
    pendingSituations.length + pendingOutreaches.length + pendingLeaveRequests.length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <MessageSquare className="w-6 h-6 text-emerald-700 shrink-0" />
            Gabinete de Conversas
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Diálogos encadeados com elenco, base, comissão técnica, diretoria e empresários — suas decisões geram memória e consequências reais.
          </p>
        </div>

        {/* Category Tabs */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 bg-white border border-[#E2E8E5] rounded-lg">
          <button
            type="button"
            onClick={() => handleCategoryChange('president')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              category === 'president'
                ? 'bg-[#0F764A] text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Landmark className="w-3.5 h-3.5" />
            Conselho
          </button>
          <button
            type="button"
            onClick={() => handleCategoryChange('players')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              category === 'players'
                ? 'bg-[#0F764A] text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Jogadores ({squad.length + youthSquad.length})
            {pendingSituations.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                {pendingSituations.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleCategoryChange('agents')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              category === 'agents'
                ? 'bg-[#0F764A] text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Handshake className="w-3.5 h-3.5" />
            Empresários
            {pendingOutreaches.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                {pendingOutreaches.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleCategoryChange('coach')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              category === 'coach'
                ? 'bg-[#0F764A] text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5" />
            Técnico
          </button>
          <button
            type="button"
            onClick={() => handleCategoryChange('staff')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              category === 'staff'
                ? 'bg-[#0F764A] text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5" />
            Comissão
          </button>
          <button
            type="button"
            onClick={() => handleCategoryChange('meeting')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              category === 'meeting'
                ? 'bg-[#0F764A] text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            Reunião Técnica
          </button>
        </div>
      </div>

      {/* Proactive Pending Situations / Agent Outreaches Banner */}
      {category !== 'president' && category !== 'meeting' && totalPendingCount > 0 && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>Pedidos de conversa aguardando resposta ({totalPendingCount})</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {pendingSituations.map((sit) => (
              <button
                key={sit.id}
                type="button"
                onClick={() => handleOpenPendingSituation(sit)}
                className="text-left bg-white hover:bg-[#E9F7F0]/60 border border-amber-200 hover:border-emerald-300 rounded-lg px-3.5 py-2.5 transition-colors cursor-pointer space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-900">
                  <span className="truncate">{sit.headline}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {sit.requiresCEODecision !== undefined && (
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                          sit.requiresCEODecision
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {sit.requiresCEODecision ? 'CEO' : 'Interna'}
                      </span>
                    )}
                    <span className="text-[10px] font-bold text-emerald-700">Atender</span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 line-clamp-2">{sit.summary}</p>
                {sit.contextNote && (
                  <p className="text-[10px] text-slate-500">
                    <span className="font-semibold text-slate-700">Motivo:</span> {sit.contextNote}
                  </p>
                )}
                {sit.desiredOutcome && (
                  <p className="text-[10px] text-slate-500">
                    <span className="font-semibold text-slate-700">Pedido:</span> {sit.desiredOutcome}
                  </p>
                )}
                {sit.consequencesPreview && (
                  <p className="text-[10px] text-slate-500">
                    <span className="font-semibold text-slate-700">Possíveis efeitos:</span>{' '}
                    {sit.consequencesPreview}
                  </p>
                )}
              </button>
            ))}
            {pendingOutreaches.map((out) => (
              <button
                key={out.id}
                type="button"
                onClick={() => handleOpenPendingOutreach(out)}
                className="text-left bg-white hover:bg-[#E9F7F0]/60 border border-amber-200 hover:border-emerald-300 rounded-lg px-3.5 py-2.5 transition-colors cursor-pointer space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-900">
                  <span className="truncate">{out.headline}</span>
                  <span className="text-[10px] font-bold text-sky-700 shrink-0">Empresário</span>
                </div>
                <p className="text-[11px] text-slate-600 line-clamp-2">{out.summary}</p>
                {out.contextNote && (
                  <p className="text-[10px] text-slate-500">
                    <span className="font-semibold text-slate-700">Motivo:</span> {out.contextNote}
                  </p>
                )}
                {out.desiredOutcome && (
                  <p className="text-[10px] text-slate-500">
                    <span className="font-semibold text-slate-700">Objetivo:</span> {out.desiredOutcome}
                  </p>
                )}
                {out.credibilityHint && (
                  <p className="text-[10px] text-slate-500">
                    <span className="font-semibold text-slate-700">Confiabilidade:</span>{' '}
                    {out.credibilityHint}
                  </p>
                )}
              </button>
            ))}
            {pendingLeaveRequests.map((req) => {
              const negMatches = leaveNegotiateMatches[req.id] ?? req.requestedMatches;
              const refusalNote = leaveRefusalNotes[req.id] ?? '';
              const ceoCanDecide = req.requiresCEODecision || req.recipient === 'ceo';
              return (
                <div
                  key={req.id}
                  className="md:col-span-2 bg-white border border-sky-200 rounded-lg px-3.5 py-3 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-900">
                    <span className="truncate">
                      Licença pessoal · {req.playerName} (
                      {req.disclosedReason ? PERSONAL_LEAVE_LABELS[req.reason] : 'Motivo sigiloso'})
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 text-[10px] font-bold">
                        {LEAVE_RECIPIENT_LABELS[req.recipient]}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                        {req.requiresCEODecision ? 'Exige CEO' : 'Rotineira'}
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-600">{req.playerMessage}</p>
                  <div className="text-[10px] text-slate-500">
                    Solicitado: {req.requestedMatches} partida(s) · Urgência: {req.urgency} · Início: R
                    {req.startRound} · Privacidade: {req.privacy}
                  </div>
                  {onResolveLeaveRequest && ceoCanDecide ? (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          onResolveLeaveRequest(req.id, {
                            action: 'aprovar',
                            decidedBy: 'ceo',
                          })
                        }
                        className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Aprovar ({req.requestedMatches}j)
                      </button>
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min={1}
                          max={8}
                          value={negMatches}
                          aria-label={`Jogos negociados para ${req.playerName}`}
                          onChange={(e) =>
                            setLeaveNegotiateMatches((prev) => ({
                              ...prev,
                              [req.id]: Math.max(1, Math.min(8, Number(e.target.value) || 1)),
                            }))
                          }
                          className="w-12 px-1.5 py-1 border border-slate-200 rounded text-[11px] text-center"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            onResolveLeaveRequest(req.id, {
                              action: 'negociar',
                              decidedBy: 'ceo',
                              approvedMatches: negMatches,
                              decisionNote: `Duração negociada para ${negMatches} partida(s).`,
                            })
                          }
                          className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Negociar
                        </button>
                      </div>
                      <div className="flex items-center gap-1 flex-1 min-w-[200px]">
                        <input
                          type="text"
                          placeholder="Justificativa para recusa..."
                          value={refusalNote}
                          aria-label={`Justificativa para recusa de ${req.playerName}`}
                          onChange={(e) =>
                            setLeaveRefusalNotes((prev) => ({
                              ...prev,
                              [req.id]: e.target.value,
                            }))
                          }
                          className="flex-1 px-2 py-1 border border-slate-200 rounded text-[11px]"
                        />
                        <button
                          type="button"
                          disabled={refusalNote.trim().length < 5}
                          onClick={() =>
                            onResolveLeaveRequest(req.id, {
                              action: 'recusar',
                              decidedBy: 'ceo',
                              decisionNote: refusalNote.trim(),
                            })
                          }
                          className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Recusar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-500 pt-1 italic">
                      Aguardando decisão do departamento responsável: {LEAVE_RECIPIENT_LABELS[req.recipient]}.
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {(behaviorSys?.leaveHistory || []).length > 0 && (
            <div className="pt-2 border-t border-amber-200/70 space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
                Decisões recentes de licença
              </div>
              {(behaviorSys?.leaveHistory || []).slice(0, 3).map((hist) => (
                <div
                  key={hist.id}
                  className="text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2 bg-white/70 rounded px-2.5 py-1 border border-slate-100"
                >
                  <span>
                    <strong className="text-slate-800">{hist.playerName}</strong> ·{' '}
                    {hist.disclosedReason ? PERSONAL_LEAVE_LABELS[hist.reason] : 'Motivo sigiloso'} (
                    {hist.status})
                  </span>
                  <span className="text-[10px] text-slate-500">
                    Decidido por: {hist.resolvedBy ? LEAVE_RECIPIENT_LABELS[hist.resolvedBy] : '—'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {category === 'president' ? (
        <PresidentOfficePanel
          state={state}
          onDispatchAIOperation={onDispatchAIOperation}
          getCareerSessionId={getCareerSessionId}
        />
      ) : category === 'meeting' ? (
        <TechnicalMeetingPanel
          state={state}
          onDispatchAIOperation={onDispatchAIOperation}
          getCareerSessionId={getCareerSessionId}
          onOpenStaffChat={handleOpenStaffFromMeeting}
        />
      ) : (
      /* Main Split Workspace */
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Directory */}
        <aside className="lg:col-span-4 bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8E5] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                {category === 'coach'
                  ? 'Comissão Técnica'
                  : category === 'staff'
                    ? 'Diretoria & Staff'
                    : category === 'agents'
                      ? 'Empresários & Agências'
                      : 'Jogadores do Clube'}
              </h2>
              {category === 'staff' && (
                <button
                  type="button"
                  onClick={onOpenStaffMarket}
                  className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                >
                  Gerenciar Staff
                </button>
              )}
              {category === 'players' && youthSquad.length > 0 && (
                <div className="flex items-center gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setPlayerScope('senior');
                      if (sortedSeniorSquad[0]) setSelectedContactId(sortedSeniorSquad[0].id);
                    }}
                    className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                      playerScope === 'senior'
                        ? 'bg-[#0F764A] text-white'
                        : 'bg-[#EDF2EF] text-slate-600'
                    }`}
                  >
                    Pro ({squad.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlayerScope('youth');
                      if (sortedYouthSquad[0]) setSelectedContactId(sortedYouthSquad[0].id);
                    }}
                    className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                      playerScope === 'youth'
                        ? 'bg-[#0F764A] text-white'
                        : 'bg-[#EDF2EF] text-slate-600'
                    }`}
                  >
                    Base ({youthSquad.length})
                  </button>
                </div>
              )}
            </div>

            {category === 'players' && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar jogador..."
                  aria-label="Buscar jogador para conversar"
                  className="w-full bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            )}
          </div>

          <div className="divide-y divide-[#EDF2EF] max-h-[520px] overflow-y-auto">
            {category === 'coach' && (
              <button
                type="button"
                onClick={() => setSelectedContactId(COACH_CONTACT_ID)}
                className="w-full text-left px-4 py-3.5 bg-[#E9F7F0] border-l-2 border-[#0F764A] flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <CharacterPortrait
                    id={COACH_CONTACT_ID}
                    name={owner.coach.name}
                    role="coach"
                    primaryColor={club.primaryColor}
                    size={40}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 truncate">
                      {owner.coach.name}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      Técnico · {owner.coach.style} · {owner.coach.preferredFormation}
                    </div>
                  </div>
                </div>
                <span className="text-xs font-mono font-bold text-emerald-700 tabular-nums shrink-0">
                  {owner.coach.trust ?? 76}%
                </span>
              </button>
            )}

            {category === 'staff' &&
              owner.staff.map((emp) => {
                const selected = emp.id === activeContactId;
                return (
                  <button
                    key={emp.id}
                    type="button"
                    onClick={() => setSelectedContactId(emp.id)}
                    className={`w-full text-left px-4 py-3 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#E9F7F0] border-l-2 border-[#0F764A]'
                        : 'hover:bg-[#F8FAF9]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CharacterPortrait
                        id={emp.id}
                        name={emp.name}
                        role="staff"
                        primaryColor={club.primaryColor}
                        size={36}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">{emp.name}</div>
                        <div className="text-[11px] text-slate-500 truncate">{emp.role}</div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-mono font-bold text-emerald-700 tabular-nums">
                        {emp.trust}%
                      </div>
                    </div>
                  </button>
                );
              })}

            {category === 'agents' &&
              agentsList.map((ag) => {
                const selected = ag.id === activeContactId;
                const relScore = state.negotiations?.agentRelations?.[ag.id]?.score ?? 55;
                const hasOutreach = pendingOutreaches.some((o) => o.agentId === ag.id);
                const clientsInClub = squad.filter((p) => p.agentId === ag.id).length;
                return (
                  <button
                    key={ag.id}
                    type="button"
                    onClick={() => setSelectedContactId(ag.id)}
                    className={`w-full text-left px-4 py-3 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#E9F7F0] border-l-2 border-[#0F764A]'
                        : 'hover:bg-[#F8FAF9]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate flex items-center gap-1.5">
                        <span className="truncate">{ag.name}</span>
                        {hasOutreach && (
                          <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {ag.agencyName}
                        {clientsInClub > 0 ? ` · ${clientsInClub} atleta(s) no elenco` : ''}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`text-xs font-mono font-bold tabular-nums ${
                          relScore >= 68
                            ? 'text-emerald-700'
                            : relScore >= 45
                              ? 'text-slate-700'
                              : 'text-rose-700'
                        }`}
                      >
                        {relScore}%
                      </div>
                      <div className="text-[10px] text-slate-500">Relação</div>
                    </div>
                  </button>
                );
              })}

            {category === 'players' &&
              filteredPlayers.map((p) => {
                const selected = p.id === activeContactId;
                const isStarter = club.tactics.starterIds.includes(p.id);
                const hasPending = pendingSituations.some((s) => s.entityId === p.id);
                const sitTag = p.behavior?.currentSituationTag;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedContactId(p.id)}
                    className={`w-full text-left px-4 py-3 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#E9F7F0] border-l-2 border-[#0F764A]'
                        : 'hover:bg-[#F8FAF9]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CharacterPortrait
                        id={p.id}
                        name={p.name}
                        role="player"
                        primaryColor={club.primaryColor}
                        size={36}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate flex items-center gap-1.5">
                          <span className="truncate">{p.name}</span>
                          {hasPending && (
                            <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {p.position} ·{' '}
                          {p.squadLevel === 'youth'
                            ? p.youthCategory?.toUpperCase() || 'Base'
                            : isStarter
                              ? 'Titular'
                              : 'Reserva'}
                          {sitTag ? ` · ${sitTag}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`text-xs font-mono font-bold tabular-nums ${
                          p.morale >= 75
                            ? 'text-emerald-700'
                            : p.morale >= 55
                              ? 'text-slate-700'
                              : 'text-rose-700'
                        }`}
                      >
                        M {p.morale}
                      </div>
                    </div>
                  </button>
                );
              })}
          </div>
        </aside>

        {/* Right Meeting Room */}
        <section className="lg:col-span-8 bg-white border border-[#E2E8E5] rounded-xl overflow-hidden flex flex-col">
          {/* Contact Header */}
          <div className="px-5 py-4 border-b border-[#E2E8E5] bg-[#F4F7F5] flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              {category === 'coach' ? (
                <CharacterPortrait
                  id={COACH_CONTACT_ID}
                  name={owner.coach.name}
                  role="coach"
                  primaryColor={club.primaryColor}
                  size={48}
                />
              ) : category === 'staff' && activeEmployee ? (
                <CharacterPortrait
                  id={activeEmployee.id}
                  name={activeEmployee.name}
                  role="staff"
                  primaryColor={club.primaryColor}
                  size={48}
                />
              ) : category === 'players' && activePlayer ? (
                <CharacterPortrait
                  id={activePlayer.id}
                  name={activePlayer.name}
                  role="player"
                  primaryColor={club.primaryColor}
                  size={48}
                />
              ) : null}
              <div className="min-w-0">
                <div className="text-base font-display font-bold text-slate-900 truncate">
                  {category === 'coach'
                    ? owner.coach.name
                    : category === 'staff'
                      ? activeEmployee?.name
                      : category === 'agents'
                        ? activeAgent?.name
                        : activePlayer?.name}
                </div>
                <div className="text-xs text-slate-600 mt-0.5">
                  {category === 'coach' &&
                    `Técnico Principal · Estilo ${owner.coach.style} · Esquema ${owner.coach.preferredFormation}`}
                  {category === 'staff' && activeEmployee &&
                    `${activeEmployee.role} · ${activeEmployee.specialty}`}
                  {category === 'agents' && activeAgent && activeAgentProfile &&
                    `${activeAgent.agencyName} · ${activeAgentProfile.archetypeLabel} · ${activeAgentProfile.credibilityLabel}`}
                  {category === 'players' && activePlayer && activeBehavioralOverview &&
                    `${activePlayer.position} · ${activePlayer.age} anos · ${activeBehavioralOverview.coachStatusLabel}`}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              {category === 'agents' ? (
                <div className="text-right">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">
                    Relação com Agência
                  </div>
                  <div className="text-xs font-semibold text-slate-900 mt-0.5">
                    {activeAgentRelStatus.label}
                  </div>
                  {activeAgentRelRecord?.recentNote && (
                    <div className="text-[10px] text-slate-500 max-w-[200px] truncate">
                      {activeAgentRelRecord.recentNote}
                    </div>
                  )}
                </div>
              ) : category !== 'players' ? (
                <div className="text-right">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">
                    Confiança na Gestão
                  </div>
                  <div className="flex items-center gap-2 mt-0.5">
                    <div className="w-24 h-2 bg-[#E2E8E5] rounded-full overflow-hidden">
                      <div className={`h-full ${trustBarColor}`} style={{ width: `${activeTrust}%` }} />
                    </div>
                    <span className="text-xs font-mono font-bold text-slate-900 tabular-nums">
                      {activeTrust}%
                    </span>
                  </div>
                </div>
              ) : (
                activeBehavioralOverview && (
                  <span className="px-2.5 py-1 rounded-md bg-white border border-[#E2E8E5] text-[11px] font-semibold text-slate-700">
                    {activeBehavioralOverview.situationTag}
                  </span>
                )
              )}

              {activePlayer && (
                <button
                  type="button"
                  onClick={() => onInspectPlayer(activePlayer)}
                  className="px-3 py-1.5 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                >
                  Abrir Dossiê
                </button>
              )}
            </div>
          </div>

          {/* Player Mode Switch: Free Contextual Conversation vs Situational/Executive */}
          {category === 'players' && activePlayer && (
            <div className="px-5 py-2.5 bg-white border-b border-[#E2E8E5] flex flex-wrap items-center justify-between gap-2">
              <div role="tablist" aria-label="Modo de conversa com o jogador" className="flex items-center gap-1.5">
                <button
                  type="button"
                  role="tab"
                  aria-selected={playerChatMode === 'ai'}
                  onClick={() => setPlayerChatMode('ai')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    playerChatMode === 'ai'
                      ? 'bg-[#0F764A] text-white'
                      : 'bg-[#F4F7F5] text-slate-700 hover:bg-[#E2E8E5]'
                  }`}
                >
                  Conversa Individual
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={playerChatMode === 'situational'}
                  onClick={() => setPlayerChatMode('situational')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors flex items-center gap-1.5 ${
                    playerChatMode === 'situational'
                      ? 'bg-[#0F764A] text-white'
                      : 'bg-[#F4F7F5] text-slate-700 hover:bg-[#E2E8E5]'
                  }`}
                >
                  Situações &amp; Ações Executivas
                  {(Boolean(activeBehavioralOverview?.pendingSituation) ||
                    activeChainedDialogue?.status === 'ativa') && (
                    <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                      !
                    </span>
                  )}
                </button>
              </div>
              <span className="text-[11px] text-slate-500">
                {playerChatMode === 'ai'
                  ? 'Diálogo contextual com memória individual do atleta'
                  : 'Pautas estruturadas, eventos pendentes e decisões contratuais'}
              </span>
            </div>
          )}

          {/* Staff & Coach Mode Switch: Contextual AI vs Executive Pautas */}
          {(category === 'coach' || category === 'staff') && (
            <div className="px-5 py-2.5 bg-white border-b border-[#E2E8E5] flex flex-wrap items-center justify-between gap-2">
              <div role="tablist" aria-label="Modo de conversa com a comissão técnica" className="flex items-center gap-1.5">
                <button
                  type="button"
                  role="tab"
                  aria-selected={staffChatMode === 'ai'}
                  onClick={() => setStaffChatMode('ai')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    staffChatMode === 'ai'
                      ? 'bg-[#0F764A] text-white'
                      : 'bg-[#F4F7F5] text-slate-700 hover:bg-[#E2E8E5]'
                  }`}
                >
                  Conversa Técnica
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={staffChatMode === 'executive'}
                  onClick={() => setStaffChatMode('executive')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    staffChatMode === 'executive'
                      ? 'bg-[#0F764A] text-white'
                      : 'bg-[#F4F7F5] text-slate-700 hover:bg-[#E2E8E5]'
                  }`}
                >
                  Pautas do CEO
                </button>
              </div>
              <span className="text-[11px] text-slate-500">
                {staffChatMode === 'ai'
                  ? 'Análise contextual por especialidade, memória e recomendações consultivas'
                  : 'Ações executivas semanais e investimentos diretos'}
              </span>
            </div>
          )}

          {/* Contextual AI Staff & Coach Conversation */}
          {(category === 'coach' || category === 'staff') &&
            staffChatMode === 'ai' && (
              <StaffConversationPanel
                state={state}
                staffId={activeContactId}
                club={club}
                onDispatchAIOperation={onDispatchAIOperation}
                getCareerSessionId={getCareerSessionId}
                onOpenTechnicalMeeting={() => setCategory('meeting')}
                compactHeader
              />
            )}

          {/* Contextual AI Player Conversation */}
          {category === 'players' &&
            activePlayer &&
            playerChatMode === 'ai' && (
              <div className="p-4 sm:p-5 bg-[#F8FAF9]">
                <PlayerConversationPanel
                  state={state}
                  player={activePlayer}
                  club={club}
                  onDispatchAIOperation={onDispatchAIOperation}
                  getCareerSessionId={getCareerSessionId}
                  compactHeader
                />
              </div>
            )}

          {/* Interactive Chained Dialogue Section (Players in situational mode & Agents) */}
          {(category === 'agents' ||
            (category === 'players' && playerChatMode === 'situational')) &&
            activeContactId && (
            <div className="p-5 bg-[#F8FAF9] border-b border-[#E2E8E5] space-y-4">
              {category === 'agents' && activeAgent && forceTraditionalAgentId !== activeAgent.id ? (
                <AgentConversationPanel
                  state={state}
                  agent={activeAgent}
                  relatedPlayerId={activeAgentOutreach?.playerId}
                  onDispatchAIOperation={onDispatchAIOperation}
                  onFallbackChainedDialogue={() => {
                    setForceTraditionalAgentId(activeAgent.id);
                    if (!activeChainedDialogue) {
                      onStartChainedDialogue({
                        targetType: 'agent',
                        entityId: activeContactId,
                        situationId: activeAgentOutreach?.id,
                        situationKind:
                          activeAgentOutreach?.kind === 'convite_social'
                            ? 'convite_empresario'
                            : 'abordagem_empresario',
                        relatedPlayerId: activeAgentOutreach?.playerId,
                      });
                    }
                  }}
                />
              ) : activeChainedDialogue ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        {activeChainedDialogue.title}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {activeChainedDialogue.status === 'ativa'
                          ? `Conversa encadeada · Turno ${activeChainedDialogue.turn} de ${activeChainedDialogue.maxTurns}`
                          : 'Conversa concluída — consequências aplicadas'}
                      </div>
                    </div>
                    {activeChainedDialogue.status === 'concluida' && (
                      <button
                        type="button"
                        onClick={() =>
                          onStartChainedDialogue({
                            targetType: category === 'agents' ? 'agent' : 'player',
                            entityId: activeContactId,
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-xs font-semibold text-slate-800 cursor-pointer"
                      >
                        Nova Conversa
                      </button>
                    )}
                  </div>

                  {/* Multi-turn dialogue feed */}
                  <div ref={feedRef} className="space-y-3 max-h-[360px] overflow-y-auto pr-1">
                    {activeChainedDialogue.messages.map((msg) => {
                      const isManager = msg.sender === 'manager';
                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${isManager ? 'items-end' : 'items-start'}`}
                        >
                          <div
                            className={`max-w-[88%] rounded-xl px-4 py-3 text-xs leading-relaxed border ${
                              isManager
                                ? 'bg-[#E9F7F0] border-emerald-200 text-slate-900'
                                : 'bg-white border-[#E2E8E5] text-slate-800'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-4 text-[11px] mb-1">
                              <span
                                className={`font-bold ${
                                  isManager ? 'text-emerald-700' : 'text-sky-700'
                                }`}
                              >
                                {msg.senderName}
                              </span>
                              {msg.toneTag && (
                                <span className="text-[10px] font-semibold text-slate-500">
                                  {msg.toneTag}
                                </span>
                              )}
                            </div>
                            <p>{msg.text}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Outcome summary or Turn choices */}
                  {activeChainedDialogue.status === 'concluida' ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>{activeChainedDialogue.outcomeSummary || 'Conversa concluída.'}</span>
                      </div>
                      {canRenderSuggestedNegButton && suggestedNegAction && (
                        <button
                          type="button"
                          onClick={handleExecuteSuggestedNegotiation}
                          className="px-3 py-1 rounded-md bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                        >
                          {suggestedNegAction.label}
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="text-xs font-bold text-slate-900">
                        Escolha sua resposta:
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {activeChainedDialogue.availableChoices.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => onAdvanceChainedDialogue(activeContactId, opt.id)}
                            className="text-left p-3 rounded-xl bg-white hover:bg-[#E9F7F0] border border-[#E2E8E5] hover:border-emerald-300 transition-colors cursor-pointer space-y-1"
                          >
                            <div className="text-xs font-bold text-slate-900 flex items-center justify-between gap-2">
                              <span>{opt.label}</span>
                              <Send className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                            </div>
                            <div className="text-[11px] text-slate-500">{opt.previewHint}</div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-sm font-bold text-slate-900">
                      {category === 'agents'
                        ? activeAgentOutreach
                          ? activeAgentOutreach.headline
                          : `Conversa direta com ${activeAgent?.name}`
                        : activeBehavioralOverview?.pendingSituation
                          ? activeBehavioralOverview.pendingSituation.headline
                          : `Conversa individual com ${activePlayer?.name}`}
                    </div>
                    <p className="text-xs text-slate-600">
                      {category === 'agents'
                        ? activeAgentOutreach?.summary ||
                          'Converse diretamente com o empresário sobre clientes, mercado e relação com a agência.'
                        : activeBehavioralOverview?.pendingSituation?.summary ||
                          'Inicie um diálogo em turnos para alinhar expectativas, ouvir o momento pessoal ou mediar situações do vestiário.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onStartChainedDialogue({
                        targetType: category === 'agents' ? 'agent' : 'player',
                        entityId: activeContactId,
                        situationId:
                          category === 'agents'
                            ? activeAgentOutreach?.id
                            : activeBehavioralOverview?.pendingSituation?.id,
                        situationKind:
                          category === 'agents'
                            ? activeAgentOutreach?.kind === 'convite_social'
                              ? 'convite_empresario'
                              : 'abordagem_empresario'
                            : activeBehavioralOverview?.pendingSituation?.kind,
                        relatedPlayerId:
                          category === 'agents'
                            ? activeAgentOutreach?.playerId
                            : activeBehavioralOverview?.pendingSituation?.relatedPlayerId,
                      })
                    }
                    className="px-4 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Iniciar Conversa em Turnos
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Legacy Presidential History & Executive Pautas (Coach, Staff, and Senior Player executive actions) */}
          {category !== 'agents' &&
            !(category === 'players' && activePlayer?.squadLevel === 'youth') &&
            !(category === 'players' && playerChatMode === 'ai') &&
            !((category === 'coach' || category === 'staff') && staffChatMode === 'ai') && (
            <>
              {(category === 'coach' || category === 'staff' || (thread && thread.messages.length > 0)) && (
                <div
                  ref={category === 'coach' || category === 'staff' ? feedRef : undefined}
                  className="p-5 space-y-3.5 min-h-[160px] max-h-[280px] overflow-y-auto bg-[#F4F7F5]/60 border-b border-[#E2E8E5]"
                >
                  {!thread || thread.messages.length === 0 ? (
                    <div className="py-8 text-center space-y-2">
                      <MessageSquare className="w-6 h-6 text-slate-500 mx-auto" />
                      <div className="text-sm font-semibold text-slate-700">
                        Sala pronta para conversar com{' '}
                        {category === 'coach'
                          ? owner.coach.name
                          : category === 'staff'
                            ? activeEmployee?.name
                            : activePlayer?.name}
                      </div>
                      <p className="text-xs text-slate-500 max-w-md mx-auto">
                        Escolha uma das pautas abaixo para alinhar decisões institucionais, táticas ou financeiras.
                      </p>
                    </div>
                  ) : (
                    thread.messages.map((msg) => {
                      const isPresident = msg.sender === 'president';
                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${isPresident ? 'items-end' : 'items-start'}`}
                        >
                          <div
                            className={`max-w-[88%] rounded-xl px-4 py-3 text-xs leading-relaxed border ${
                              isPresident
                                ? 'bg-[#E9F7F0] border-emerald-200 text-slate-900'
                                : 'bg-white border-[#E2E8E5] text-slate-800'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-4 text-[11px] mb-1">
                              <span
                                className={`font-bold ${
                                  isPresident ? 'text-emerald-700' : 'text-sky-700'
                                }`}
                              >
                                {msg.senderName}
                              </span>
                              <span className="text-slate-500 font-mono tabular-nums">
                                T{msg.season} · Sem. {msg.round}
                              </span>
                            </div>
                            <p>{msg.text}</p>
                            {msg.impactSummary && (
                              <div className="mt-2 pt-2 border-t border-[#E2E8E5] text-[11px] font-semibold text-emerald-700 flex items-center gap-1.5">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>{msg.impactSummary}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {topics.length > 0 && (
                <div ref={executiveActionsRef} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <ClipboardList className="w-4 h-4 text-emerald-700" />
                      {category === 'players' ? 'Ações Executivas & Contrato' : 'Pautas do CEO'}
                    </h3>
                    <span className="text-xs text-slate-500">
                      {talkedThisRound
                        ? 'Pauta semanal já realizada — avance a semana para novas pautas'
                        : 'Selecione uma ação executiva'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {topics.map((topic) => {
                      const toneInfo = TONE_LABELS[topic.tone];
                      const cantAfford = Boolean(topic.cost && club.balance < topic.cost);
                      const disabled = talkedThisRound || cantAfford;

                      return (
                        <button
                          key={topic.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => {
                            onTalk(category, activeContactId, topic.id);
                          }}
                          className={`text-left p-3.5 rounded-xl border transition-colors flex flex-col justify-between gap-2 ${
                            disabled
                              ? 'bg-[#F8FAF9] border-[#E2E8E5] opacity-55 cursor-not-allowed'
                              : 'bg-[#F8FAF9] border-[#E2E8E5] hover:border-[#B8E6CF] hover:bg-[#E9F7F0]/60 cursor-pointer'
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                              <span className={toneInfo.colorClass}>{toneInfo.text}</span>
                              {topic.cost ? (
                                <span className="font-mono tabular-nums text-amber-700">
                                  {formatMoney(topic.cost)}
                                </span>
                              ) : (
                                <span className="text-slate-500">Sem custo</span>
                              )}
                            </div>
                            <div className="text-xs font-bold text-slate-900 flex items-center justify-between gap-2">
                              <span>{topic.label}</span>
                              {!disabled && (
                                <Send className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 leading-relaxed">
                              {topic.description}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
      )}
    </div>
  );
};
