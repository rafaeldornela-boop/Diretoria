import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  ClipboardList,
  MessageSquare,
  Search,
  Send,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  ConversationCategory,
  ConversationTone,
  GameState,
  Player,
} from '../types/game';
import {
  COACH_CONTACT_ID,
  getContactTrust,
  getTopicsForContact,
  hasTalkedThisRound,
} from '../engine/presidentConversationEngine';
import { formatMoney } from '../utils/format';
import { CharacterPortrait } from './CharacterPortrait';

export interface ConversationTarget {
  category: ConversationCategory;
  contactId: string;
}

interface ConversationsViewProps {
  state: GameState;
  squad: Player[];
  initialTarget?: ConversationTarget | null;
  onTalk: (
    category: ConversationCategory,
    contactId: string,
    topicId: string,
  ) => void;
  onInspectPlayer: (player: Player) => void;
  onOpenStaffMarket: () => void;
}

const TONE_LABELS: Record<ConversationTone, { text: string; colorClass: string }> = {
  apoio: { text: 'Apoio', colorClass: 'text-emerald-400' },
  estrategia: { text: 'Estratégia', colorClass: 'text-sky-400' },
  cobranca: { text: 'Cobrança', colorClass: 'text-amber-400' },
  beneficio: { text: 'Investimento', colorClass: 'text-emerald-300' },
};

export const ConversationsView: React.FC<ConversationsViewProps> = ({
  state,
  squad,
  initialTarget,
  onTalk,
  onInspectPlayer,
  onOpenStaffMarket,
}) => {
  const [category, setCategory] = useState<ConversationCategory>(
    initialTarget?.category || 'coach',
  );
  const [selectedContactId, setSelectedContactId] = useState<string>(
    initialTarget?.contactId || COACH_CONTACT_ID,
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const feedRef = useRef<HTMLDivElement | null>(null);

  const club = state.clubs[state.userClubId];
  const { owner } = state;

  const sortedSquad = useMemo(() => {
    const starterSet = new Set(club.tactics.starterIds);
    return [...squad].sort((a, b) => {
      const aS = starterSet.has(a.id) ? 1 : 0;
      const bS = starterSet.has(b.id) ? 1 : 0;
      if (aS !== bS) return bS - aS;
      return b.overall - a.overall;
    });
  }, [squad, club.tactics.starterIds]);

  useEffect(() => {
    if (initialTarget) {
      setCategory(initialTarget.category);
      setSelectedContactId(initialTarget.contactId);
    }
  }, [initialTarget]);

  const handleCategoryChange = (nextCat: ConversationCategory) => {
    setCategory(nextCat);
    if (nextCat === 'coach') {
      setSelectedContactId(COACH_CONTACT_ID);
    } else if (nextCat === 'staff') {
      setSelectedContactId(owner.staff[0]?.id || 'staff_director');
    } else {
      setSelectedContactId(sortedSquad[0]?.id || '');
    }
  };

  const filteredSquad = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sortedSquad;
    return sortedSquad.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.position.toLowerCase().includes(q),
    );
  }, [sortedSquad, searchQuery]);

  // Ensure selected contact exists in current category
  const activeContactId = useMemo(() => {
    if (category === 'coach') return COACH_CONTACT_ID;
    if (category === 'staff') {
      return owner.staff.some((e) => e.id === selectedContactId)
        ? selectedContactId
        : owner.staff[0]?.id || 'staff_director';
    }
    return sortedSquad.some((p) => p.id === selectedContactId)
      ? selectedContactId
      : sortedSquad[0]?.id || '';
  }, [category, selectedContactId, owner.staff, sortedSquad]);

  const activePlayer =
    category === 'players' ? state.players[activeContactId] || null : null;
  const activeEmployee =
    category === 'staff'
      ? owner.staff.find((e) => e.id === activeContactId) || null
      : null;

  const activeTrust = getContactTrust(state, category, activeContactId);
  const talkedThisRound = hasTalkedThisRound(state, activeContactId);
  const thread = state.conversations?.[activeContactId];
  const messageCount = thread?.messages.length ?? 0;

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [activeContactId, messageCount]);

  const topics = useMemo(
    () => getTopicsForContact(state, category, activeContactId),
    [state, category, activeContactId],
  );

  const starterSet = new Set(club.tactics.starterIds);

  return (
    <div className="space-y-6">
      {/* Executive Office Header */}
      <div className="bg-[#121A22] border border-white/10 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="text-xs font-semibold text-emerald-400">
            Gabinete da Presidência · {club.name} · Semana {Math.min(state.currentRound, state.totalRounds)}/{state.totalRounds}
          </div>
          <h1 className="font-display text-2xl font-bold text-white mt-0.5">
            Conversas com Elenco, Técnico e Funcionários
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Conduza reuniões como Presidente {owner.name}: alinhe estilo de jogo com o treinador, motive ou renove com jogadores e acione diretores do clube.
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs font-mono tabular-nums shrink-0 border-t lg:border-t-0 border-white/10 pt-3 lg:pt-0">
          <div>
            <div className="text-slate-400 font-sans">Caixa Disponível</div>
            <div className="text-sm font-bold text-white">{formatMoney(club.balance)}</div>
          </div>
          <div className="h-7 w-px bg-white/10" />
          <div>
            <div className="text-slate-400 font-sans">Confiança Técnico</div>
            <div className="text-sm font-bold text-emerald-400">{owner.coach.trust ?? 76}%</div>
          </div>
        </div>
      </div>

      {/* Main 2-Column Meeting Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Directory */}
        <section
          aria-label="Lista de Contatos do Clube"
          className="lg:col-span-4 bg-[#121A22] border border-white/10 rounded-xl overflow-hidden flex flex-col"
        >
          {/* Category Segmented Tabs */}
          <div className="p-2.5 border-b border-white/10 bg-[#0E151D] grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => handleCategoryChange('coach')}
              className={`px-2.5 py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                category === 'coach'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-[#141E28] text-slate-300 hover:text-white'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5 shrink-0" />
              Técnico
            </button>
            <button
              type="button"
              onClick={() => handleCategoryChange('players')}
              className={`px-2.5 py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                category === 'players'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-[#141E28] text-slate-300 hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              Jogadores
            </button>
            <button
              type="button"
              onClick={() => handleCategoryChange('staff')}
              className={`px-2.5 py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                category === 'staff'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-[#141E28] text-slate-300 hover:text-white'
              }`}
            >
              <Briefcase className="w-3.5 h-3.5 shrink-0" />
              Funcionários
            </button>
          </div>

          {/* Search box for players */}
          {category === 'players' && (
            <div className="p-3 border-b border-white/8">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar jogador ou posição..."
                  aria-label="Buscar jogador para conversar"
                  className="w-full bg-[#0B1117] border border-white/10 rounded-lg pl-8 pr-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>
          )}

          {/* Contacts List */}
          <div className="divide-y divide-white/6 max-h-[540px] overflow-y-auto">
            {category === 'coach' && (
              <button
                type="button"
                onClick={() => setSelectedContactId(COACH_CONTACT_ID)}
                className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                  activeContactId === COACH_CONTACT_ID
                    ? 'bg-emerald-950/40'
                    : 'hover:bg-white/[0.03]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-white">{owner.coach.name}</span>
                  <span className="text-xs font-mono font-bold text-emerald-400 tabular-nums">
                    {owner.coach.trust ?? 76}%
                  </span>
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Técnico Principal · {owner.coach.style} · {owner.coach.preferredFormation}
                </div>
                <div className="mt-2 h-1.5 bg-[#0B1117] rounded-sm overflow-hidden">
                  <div
                    className="h-full bg-emerald-500"
                    style={{ width: `${owner.coach.trust ?? 76}%` }}
                  />
                </div>
                <div className="text-[11px] text-slate-400 mt-1.5">
                  {hasTalkedThisRound(state, COACH_CONTACT_ID)
                    ? 'Reunião desta semana concluída'
                    : 'Disponível para reunião hoje'}
                </div>
              </button>
            )}

            {category === 'staff' &&
              owner.staff.map((emp) => {
                const selected = activeContactId === emp.id;
                const done = hasTalkedThisRound(state, emp.id);
                return (
                  <button
                    key={emp.id}
                    type="button"
                    onClick={() => setSelectedContactId(emp.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                      selected ? 'bg-emerald-950/40' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-white truncate">{emp.name}</span>
                      <span className="text-xs font-mono font-bold text-sky-400 tabular-nums shrink-0">
                        {emp.trust}%
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5 truncate">
                      {emp.role} · Nota {emp.rating}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1.5">
                      <span className="truncate">{emp.specialty}</span>
                      {done && (
                        <span className="text-emerald-400 shrink-0 ml-2">Reunido</span>
                      )}
                    </div>
                  </button>
                );
              })}

            {category === 'players' &&
              (filteredSquad.length === 0 ? (
                <div className="p-5 text-xs text-slate-400 text-center">
                  Nenhum jogador encontrado para "{searchQuery}".
                </div>
              ) : (
                filteredSquad.map((p) => {
                  const selected = activeContactId === p.id;
                  const done = hasTalkedThisRound(state, p.id);
                  const isStarter = starterSet.has(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedContactId(p.id)}
                      className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                        selected ? 'bg-emerald-950/40' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white truncate">
                          {p.name}
                        </span>
                        <span className="text-[11px] text-emerald-400 font-medium truncate max-w-[130px] shrink-0">
                          {p.playingProfile}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-400 mt-0.5 font-mono tabular-nums">
                        <span className="font-sans">
                          {p.position} · {isStarter ? 'Titular' : 'Reserva'} · {p.age}a
                        </span>
                        <span>
                          Moral {p.morale}%{done ? ' · Reunido' : ''}
                        </span>
                      </div>
                    </button>
                  );
                })
              ))}
          </div>
        </section>

        {/* Right Meeting Room */}
        <section
          aria-label="Sala de Reunião da Presidência"
          className="lg:col-span-8 bg-[#121A22] border border-white/10 rounded-xl overflow-hidden flex flex-col"
        >
          {/* Contact Profile Header */}
          <div className="px-5 py-4 border-b border-white/10 bg-[#0E151D] flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <CharacterPortrait
                id={activeContactId || 'contact'}
                name={
                  category === 'coach'
                    ? owner.coach.name
                    : category === 'staff'
                      ? activeEmployee?.name || 'Funcionário'
                      : activePlayer?.name || 'Jogador'
                }
                role={category === 'coach' ? 'coach' : category === 'staff' ? 'staff' : 'player'}
                primaryColor={club.primaryColor}
                secondaryColor={club.secondaryColor}
                size={54}
                age={category === 'players' && activePlayer ? activePlayer.age : 45}
              />
              <div>
                <div className="text-xs text-emerald-400 font-semibold">
                  {category === 'coach'
                    ? `Técnico Principal · Estilo ${owner.coach.style} · Formação ${owner.coach.preferredFormation}`
                    : category === 'staff' && activeEmployee
                      ? `${activeEmployee.role} · ${activeEmployee.specialty}`
                      : activePlayer
                        ? `${activePlayer.position} · ${activePlayer.nationality} · ${activePlayer.age} anos · ${starterSet.has(activePlayer.id) ? 'Titular' : 'Reserva'}`
                        : 'Selecione um contato'}
                </div>
                <h2 className="font-display text-xl font-bold text-white mt-0.5">
                  {category === 'coach'
                    ? owner.coach.name
                    : category === 'staff'
                      ? activeEmployee?.name
                      : activePlayer?.name}
                </h2>
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 mt-1 font-mono tabular-nums">
                <span>
                  Confiança na Presidência:{' '}
                  <strong className="text-white">{activeTrust}%</strong>
                </span>
                {activePlayer && (
                  <>
                    <span>·</span>
                    <span>
                      Moral: <strong className="text-emerald-400">{activePlayer.morale}%</strong>
                    </span>
                    <span>·</span>
                    <span>
                      Físico: <strong className="text-white">{activePlayer.fitness}%</strong>
                    </span>
                    <span>·</span>
                    <span>
                      Contrato: <strong className="text-white">{activePlayer.contractYears}a ({formatMoney(activePlayer.wage, false)}/sem)</strong>
                    </span>
                  </>
                )}
                {category === 'coach' && (
                  <>
                    <span>·</span>
                    <span>
                      Nota Tática: <strong className="text-amber-300">{owner.coach.rating}</strong>
                    </span>
                    <span>·</span>
                    <span>
                      Salário: <strong className="text-white">{formatMoney(owner.coach.weeklyWage, false)}/sem</strong>
                    </span>
                  </>
                )}
                {activeEmployee && (
                  <>
                    <span>·</span>
                    <span>
                      Competência: <strong className="text-sky-300">{activeEmployee.rating}</strong>
                    </span>
                    <span>·</span>
                    <span>
                      Salário: <strong className="text-white">{formatMoney(activeEmployee.weeklyWage, false)}/sem</strong>
                    </span>
                  </>
                )}
              </div>
            </div>
            </div>

            <div className="flex items-center gap-2">
              {category === 'coach' && (
                <button
                  type="button"
                  onClick={onOpenStaffMarket}
                  className="px-3 py-1.5 rounded-lg bg-[#19232E] hover:bg-[#22303F] border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                  Trocar / Avaliar Técnico
                </button>
              )}
              {activePlayer && (
                <button
                  type="button"
                  onClick={() => onInspectPlayer(activePlayer)}
                  className="px-3 py-1.5 rounded-lg bg-[#19232E] hover:bg-[#22303F] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer whitespace-nowrap"
                >
                  Abrir Dossiê Completo
                </button>
              )}
            </div>
          </div>

          {/* Conversation History Feed */}
          <div
            ref={feedRef}
            className="p-5 space-y-3.5 min-h-[220px] max-h-[340px] overflow-y-auto bg-[#0B1117]/60 border-b border-white/10"
          >
            {!thread || thread.messages.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <MessageSquare className="w-6 h-6 text-slate-600 mx-auto" />
                <div className="text-sm font-semibold text-slate-300">
                  Sala pronta para conversar com{' '}
                  {category === 'coach'
                    ? owner.coach.name
                    : category === 'staff'
                      ? activeEmployee?.name
                      : activePlayer?.name}
                </div>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Escolha uma das pautas abaixo para iniciar a reunião. Suas palavras impactam diretamente a moral, confiança, tática, finanças ou físico do clube.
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
                          ? 'bg-emerald-950/60 border-emerald-500/30 text-emerald-50'
                          : 'bg-[#121A22] border-white/10 text-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-4 text-[11px] mb-1">
                        <span
                          className={`font-bold ${
                            isPresident ? 'text-emerald-300' : 'text-sky-300'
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
                        <div className="mt-2 pt-2 border-t border-white/10 text-[11px] font-semibold text-emerald-400 flex items-center gap-1.5">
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

          {/* Presidential Topics / Dialogue Options */}
          <div className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white">
                Pautas da Presidência
              </h3>
              <span className="text-xs text-slate-400">
                {talkedThisRound
                  ? 'Reunião semanal já realizada com este contato — avance a semana para novas pautas'
                  : 'Selecione uma abordagem para conversar agora'}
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
                    onClick={() => onTalk(category, activeContactId, topic.id)}
                    className={`text-left p-3.5 rounded-xl border transition-colors flex flex-col justify-between gap-2 ${
                      disabled
                        ? 'bg-[#0E151D] border-white/6 opacity-55 cursor-not-allowed'
                        : 'bg-[#151F2A] border-white/10 hover:border-emerald-500/50 hover:bg-[#192634] cursor-pointer'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                        <span className={toneInfo.colorClass}>{toneInfo.text}</span>
                        {topic.cost ? (
                          <span className="font-mono tabular-nums text-amber-300">
                            {formatMoney(topic.cost)}
                          </span>
                        ) : (
                          <span className="text-slate-500">Sem custo</span>
                        )}
                      </div>
                      <div className="text-xs font-bold text-white flex items-center justify-between gap-2">
                        <span>{topic.label}</span>
                        {!disabled && (
                          <Send className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        {topic.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
