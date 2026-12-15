import React, { useState } from 'react';
import {
  Building2,
  Check,
  Crown,
  HeartHandshake,
  Landmark,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { ClubStaffCoach, ConversationCategory, GameState, TownProjects } from '../types/game';
import {
  AVAILABLE_COACHES,
  getTownUpgradeCost,
  TOWN_PROJECT_META,
  TOWN_TIER_LABELS,
} from '../engine/hometownEngine';
import { COACH_CONTACT_ID } from '../engine/presidentConversationEngine';
import { potentialToBand } from '../engine/playerIdentityEngine';
import { formatMoney } from '../utils/format';
import { makeCityMemoryKey } from '../engine/footballEcosystemEngine';
import { CharacterPortrait } from './CharacterPortrait';

interface Props {
  state: GameState;
  onUpgradeTown: (projectKey: keyof TownProjects) => void;
  onResolveProposal: (proposalId: string, approve: boolean) => void;
  onBuyAsset: (assetId: string) => void;
  onInjectCapital: (amount: number) => void;
  onHireCoach: (coach: ClubStaffCoach) => void;
  onToggleDelegateCoach: () => void;
  onPromoteHeir: (heirId: string) => void;
  onPassTorch: (heirId: string) => void;
  onOpenConversation: (category: ConversationCategory, contactId: string) => void;
  onOpenCaptureNetwork?: () => void;
}

type HometownSubTab = 'town' | 'staff' | 'dynasty';

export const HometownView: React.FC<Props> = ({
  state,
  onUpgradeTown,
  onResolveProposal,
  onBuyAsset,
  onInjectCapital,
  onHireCoach,
  onToggleDelegateCoach,
  onPromoteHeir,
  onPassTorch,
  onOpenConversation,
  onOpenCaptureNetwork,
}) => {
  const [subTab, setSubTab] = useState<HometownSubTab>('town');
  const [feedback, setFeedback] = useState<string | null>(null);

  const club = state.clubs[state.userClubId];
  const { town, owner, proposals } = state;

  const totalPassiveIncome = owner.assets
    .filter((a) => a.owned)
    .reduce((sum, a) => sum + a.weeklyPassiveIncome, 0);
  const totalPrestige = owner.assets
    .filter((a) => a.owned)
    .reduce((sum, a) => sum + a.prestigeBonus, 45);
  const weeklyDividend = Math.max(
    35_000,
    Math.round((club.sponsorWeekly + club.tvRightsWeekly) * 0.04),
  );

  const flash = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 3500);
  };

  return (
    <div className="space-y-6">
      {/* Hometown & Owner Executive Header */}
      <div className="relative overflow-hidden bg-[#111B2E] border border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <img
          src="/assets/images/hometown_city.jpg"
          alt={`Panorama de ${town.cityName}`}
          className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-25"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0B1117]/95 via-[#0B1117]/80 to-[#0B1117]/65" />
        <div className="relative z-10 flex items-center gap-4">
          <CharacterPortrait
            id="owner_president"
            name={owner.name}
            role="owner"
            primaryColor={club.primaryColor}
            secondaryColor={club.secondaryColor}
            size={64}
            age={owner.age}
          />
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-400">
              <Building2 className="w-4 h-4" />
              <span>Modo Dono do Clube · Hometown FC</span>
              <span className="text-slate-600">•</span>
              <span className="text-amber-300">
                Nível {town.tier}/5 — {TOWN_TIER_LABELS[town.tier]}
              </span>
            </div>
            <h2 className="text-2xl font-extrabold text-white tracking-tight">
              {town.cityName}
              {town.stateCode ? `, ${town.stateCode}` : ''} · {club.name}
            </h2>
            <p className="text-sm text-slate-300">
              Presidente <span className="text-slate-100 font-semibold">{owner.name}</span> ({owner.age} anos · {owner.generation}ª Geração) · Estádio{' '}
              <span className="text-slate-100 font-semibold">{club.stadiumName}</span> ({club.stadiumCapacity.toLocaleString('pt-BR')} lugares)
            </p>
          </div>
        </div>

        <div className="relative z-10 grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
          <div className="bg-[#0B1220] border border-slate-800 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">População</div>
            <div className="text-base font-bold text-white tabular-nums mt-0.5">
              {town.population.toLocaleString('pt-BR')}
            </div>
          </div>
          <div className="bg-[#0B1220] border border-slate-800 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">Clima da Cidade</div>
            <div className="text-base font-bold text-emerald-400 tabular-nums mt-0.5">
              {town.happiness}%
            </div>
          </div>
          <div className="bg-[#0B1220] border border-slate-800 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">Caixa do Clube</div>
            <div className="text-base font-bold text-sky-300 tabular-nums mt-0.5">
              {formatMoney(club.balance)}
            </div>
          </div>
          <div className="bg-[#0B1220] border border-slate-800 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">Patrimônio Pessoal</div>
            <div className="text-base font-bold text-amber-300 tabular-nums mt-0.5">
              {formatMoney(owner.personalWealth)}
            </div>
          </div>
        </div>
      </div>

      {feedback && (
        <div className="bg-emerald-950/70 border border-emerald-500/40 text-emerald-200 px-4 py-2.5 rounded-lg text-sm font-medium flex items-center justify-between">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-emerald-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        <button
          type="button"
          onClick={() => setSubTab('town')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
            subTab === 'town'
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
              : 'bg-[#111B2E] text-slate-300 border border-slate-800 hover:text-white'
          }`}
        >
          <Building2 className="w-4 h-4" />
          Cidade & Mesa do Presidente
          {proposals.length > 0 && (
            <span className="ml-1 px-1.5 py-0.5 text-[11px] font-bold bg-amber-500/20 text-amber-300 rounded tabular-nums">
              {proposals.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSubTab('staff')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
            subTab === 'staff'
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
              : 'bg-[#111B2E] text-slate-300 border border-slate-800 hover:text-white'
          }`}
        >
          <UserCheck className="w-4 h-4" />
          Comissão Técnica & Delegação
        </button>

        <button
          type="button"
          onClick={() => setSubTab('dynasty')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
            subTab === 'dynasty'
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
              : 'bg-[#111B2E] text-slate-300 border border-slate-800 hover:text-white'
          }`}
        >
          <Crown className="w-4 h-4" />
          Patrimônio Pessoal & Dinastia
        </button>
      </div>

      {/* TAB 1: TOWN BUILDING, PRESIDENT DESK & NPCS */}
      {subTab === 'town' && (
        <div className="space-y-6">
          {/* Executive Approval Desk */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-amber-400" />
                  Mesa do Presidente — Decisões Pendentes
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Seu diretor de futebol, prefeito e empresários locais trazem propostas a cada rodada para você aprovar ou recusar.
                </p>
              </div>
              <span className="text-xs font-semibold text-slate-400 tabular-nums">
                {proposals.length} {proposals.length === 1 ? 'proposta ativa' : 'propostas ativas'}
              </span>
            </div>

            {proposals.length === 0 ? (
              <div className="bg-[#111B2E] border border-slate-800 rounded-xl p-5 text-sm text-slate-400">
                Nenhuma decisão pendente nesta rodada. Avance o calendário para receber novas recomendações da diretoria e da cidade.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {proposals.map((prop) => {
                  const canAfford = prop.cost <= 0 || club.balance >= prop.cost;
                  return (
                    <div
                      key={prop.id}
                      className="bg-[#111B2E] border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                            {prop.senderName} · {prop.senderRole}
                          </span>
                          <span className="text-xs font-bold tabular-nums text-slate-300">
                            {prop.cost > 0
                              ? `Custo: ${formatMoney(prop.cost)}`
                              : prop.cost < 0
                                ? `Receita: +${formatMoney(Math.abs(prop.cost))}`
                                : 'Sem custo imediato'}
                          </span>
                        </div>
                        <h4 className="text-base font-bold text-white">{prop.title}</h4>
                        <p className="text-sm text-slate-300 leading-relaxed">{prop.description}</p>
                        <div className="text-xs font-medium text-emerald-400 bg-emerald-950/40 border border-emerald-500/20 rounded-lg px-3 py-1.5 flex flex-wrap gap-3">
                          {prop.sponsorWeeklyBonus ? (
                            <span>Patrocínio: +{formatMoney(prop.sponsorWeeklyBonus)}/sem</span>
                          ) : null}
                          {prop.populationDelta ? (
                            <span>Cidade: +{prop.populationDelta.toLocaleString('pt-BR')} hab.</span>
                          ) : null}
                          {prop.npcApprovalDelta ? (
                            <span>Aprovação local: +{prop.npcApprovalDelta}%</span>
                          ) : null}
                          {prop.youthCandidate ? (
                            <span>
                              Jovem {prop.youthCandidate.position} ({prop.youthCandidate.age}a) · {prop.youthCandidate.playingProfile || 'Promessa da Base'} · {prop.youthCandidate.potentialBand || potentialToBand(prop.youthCandidate.potential, prop.youthCandidate.age)}
                            </span>
                          ) : null}
                          {!prop.sponsorWeeklyBonus && !prop.populationDelta && !prop.npcApprovalDelta && !prop.youthCandidate ? (
                            <span>Reforço recomendado pela diretoria técnica</span>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 pt-2 border-t border-slate-800">
                        <button
                          type="button"
                          disabled={!canAfford}
                          onClick={() => {
                            onResolveProposal(prop.id, true);
                            flash(`Proposta aprovada: ${prop.title}`);
                          }}
                          className={`flex-1 py-2 px-3 rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            canAfford
                              ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                              : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                          }`}
                        >
                          <Check className="w-4 h-4" />
                          {canAfford ? 'Aprovar' : 'Saldo Insuficiente'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onResolveProposal(prop.id, false);
                            flash(`Proposta recusada: ${prop.title}`);
                          }}
                          className="px-4 py-2 rounded-lg text-sm font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                          Recusar
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Urban Projects (Town Building) */}
          <section className="space-y-3">
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Landmark className="w-4 h-4 text-emerald-400" />
                Desenvolvimento Urbano de {town.cityName}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Evolua sua cidade de Vila Local até Metrópole do Futebol. Cada obra amplia estádio, patrocinadores, base e saúde do elenco.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {TOWN_PROJECT_META.map((meta) => {
                const level = town.projects[meta.key];
                const maxed = level >= 5;
                const mayorApproval = town.npcs.find((n) => n.id === 'npc_mayor')?.approval ?? 60;
                const cost = getTownUpgradeCost(meta.key, level, mayorApproval);
                const canAfford = !maxed && club.balance >= cost;

                const projectImg =
                  meta.key === 'stadium'
                    ? '/assets/images/stadium_night.jpg'
                    : meta.key === 'communityYouth' || meta.key === 'healthPark'
                      ? '/assets/images/training_center.jpg'
                      : '/assets/images/hometown_city.jpg';

                return (
                  <div
                    key={meta.key}
                    className="bg-[#111B2E] border border-slate-800 rounded-xl overflow-hidden flex flex-col justify-between"
                  >
                    <div className="h-24 w-full overflow-hidden relative bg-[#0B1220]">
                      <img
                        src={projectImg}
                        alt={meta.name}
                        loading="lazy"
                        className="w-full h-full object-cover opacity-80"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#111B2E] via-transparent to-transparent" />
                      <span className="absolute bottom-2 right-3 text-xs font-bold text-emerald-300 bg-[#0B1117]/85 px-2 py-0.5 rounded tabular-nums">
                        Nv. {level}/5
                      </span>
                    </div>

                    <div className="p-4 pt-2 flex flex-col justify-between gap-4 flex-1">
                      <div className="space-y-2.5">
                        <h4 className="text-sm font-bold text-white">{meta.name}</h4>

                        <div className="grid grid-cols-5 gap-1">
                          {[1, 2, 3, 4, 5].map((step) => (
                            <div
                              key={step}
                              className={`h-1.5 rounded-sm ${
                                step <= level ? 'bg-emerald-500' : 'bg-slate-800'
                              }`}
                            />
                          ))}
                        </div>

                        <p className="text-xs text-slate-400 leading-relaxed">{meta.effect}</p>
                        {meta.key === 'communityYouth' && onOpenCaptureNetwork && (
                          <button
                            type="button"
                            onClick={onOpenCaptureNetwork}
                            className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 underline underline-offset-2 cursor-pointer"
                          >
                            Ver escolinha integrada na Rede de Captação →
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={!canAfford}
                        onClick={() => {
                          onUpgradeTown(meta.key);
                          flash(`${meta.name} evoluído para o Nível ${level + 1}!`);
                        }}
                        className={`w-full py-2 px-3 rounded-lg text-xs font-bold transition-colors tabular-nums cursor-pointer ${
                          maxed
                            ? 'bg-emerald-950/60 text-emerald-400 border border-emerald-500/30 cursor-default'
                            : canAfford
                              ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                              : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        {maxed
                          ? 'Obra no Nível Máximo'
                          : `Investir ${formatMoney(cost)} (Nv. ${level + 1})`}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Regional Football Memory for User's City */}
          {(() => {
            const mem =
              state.ecosystem?.regionalMemory[
                makeCityMemoryKey(town.cityName, club.country || 'Brasil')
              ];
            if (!mem) return null;
            return (
              <section className="bg-[#111B2E] border border-slate-800 rounded-xl p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-emerald-400" />
                      Identidade Formadora de {town.cityName}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Presença da cidade e de seus projetos no ecossistema profissional.
                    </p>
                  </div>
                  <span className="text-xs font-mono font-bold text-emerald-400 tabular-nums">
                    Reputação Territorial: {mem.reputationScore}/100
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
                  <div className="bg-[#0B1220] border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400 font-sans">Revelados no Pro</div>
                    <div className="text-lg font-bold text-white mt-0.5">{mem.revealedProCount}</div>
                  </div>
                  <div className="bg-[#0B1220] border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400 font-sans">Nível Elite / Série A</div>
                    <div className="text-lg font-bold text-emerald-400 mt-0.5">{mem.topTierProCount}</div>
                  </div>
                  <div className="bg-[#0B1220] border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400 font-sans">Solidariedade Gerada</div>
                    <div className="text-base font-bold text-amber-300 mt-0.5">
                      {formatMoney(mem.totalSolidarityGenerated)}
                    </div>
                  </div>
                  <div className="bg-[#0B1220] border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400 font-sans">Projetos Ativos</div>
                    <div className="text-lg font-bold text-sky-400 mt-0.5">
                      {Object.keys(mem.projectsReputation).length}
                    </div>
                  </div>
                </div>

                {mem.notablePlayers.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {mem.notablePlayers.slice(0, 5).map((np) => (
                      <div
                        key={np.playerId}
                        className="px-2.5 py-1.5 rounded-lg bg-[#0B1220] border border-slate-800 text-[11px] text-slate-200"
                      >
                        <strong className="text-white">{np.playerName}</strong> · {np.clubName} (T{np.season})
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })()}

          {/* Living Town NPCs */}
          <section className="space-y-3">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <HeartHandshake className="w-4 h-4 text-sky-400" />
              Personagens da Cidade & Aprovação Popular
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              {town.npcs.map((npc) => (
                <div
                  key={npc.id}
                  className="bg-[#111B2E] border border-slate-800 rounded-xl p-4 space-y-3"
                >
                  <div className="flex items-center gap-3">
                    <CharacterPortrait
                      id={npc.id}
                      name={npc.name}
                      role="staff"
                      primaryColor="#0284C7"
                      secondaryColor="#F8FAFC"
                      size={44}
                      age={44}
                    />
                    <div>
                      <div className="text-[11px] uppercase tracking-wider font-semibold text-sky-400">
                        {npc.role}
                      </div>
                      <div className="text-sm font-bold text-white mt-0.5">{npc.name}</div>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-400">Aprovação</span>
                      <span className="font-bold text-white tabular-nums">{npc.approval}%</span>
                    </div>
                    <div className="w-full h-2 bg-slate-800 rounded-sm overflow-hidden">
                      <div
                        className={`h-full ${
                          npc.approval >= 75
                            ? 'bg-emerald-500'
                            : npc.approval >= 50
                              ? 'bg-amber-400'
                              : 'bg-rose-500'
                        }`}
                        style={{ width: `${npc.approval}%` }}
                      />
                    </div>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">{npc.perkSummary}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: EXECUTIVE STAFF & COACH DELEGATION */}
      {subTab === 'staff' && (
        <div className="space-y-6">
          <div className="bg-[#111B2E] border border-slate-800 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-base font-bold text-white">
                Delegar Escalação ao Técnico Principal (Estilo Hometown FC)
              </h3>
              <p className="text-sm text-slate-400 max-w-2xl">
                Quando ativado, seu técnico escala automaticamente o melhor time titular na formação preferida dele antes das rodadas simuladas. Desative quando quiser controlar cada posição manualmente na aba Táticas.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onToggleDelegateCoach();
                flash(
                  owner.delegateLineupToCoach
                    ? 'Controle manual da escalação reativado.'
                    : `Escalação delegada ao técnico ${owner.coach.name}!`,
                );
              }}
              className={`px-5 py-2.5 rounded-lg text-sm font-bold shrink-0 transition-colors cursor-pointer ${
                owner.delegateLineupToCoach
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
              }`}
            >
              {owner.delegateLineupToCoach ? 'Delegação Ativa (Automático)' : 'Ativar Delegação ao Técnico'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-[#111B2E] border border-emerald-500/30 rounded-xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                  Técnico Principal Atual
                </div>
                <div className="flex items-center justify-between">
                  <h4 className="text-lg font-extrabold text-white">{owner.coach.name}</h4>
                  <span className="text-sm font-bold text-amber-300 tabular-nums">
                    Tática {owner.coach.rating} · Confiança {owner.coach.trust ?? 76}%
                  </span>
                </div>
                <p className="text-sm text-slate-300">
                  Estilo: <span className="font-semibold text-white">{owner.coach.style}</span> · Formação:{' '}
                  <span className="font-semibold text-white">{owner.coach.preferredFormation}</span>
                </p>
                <p className="text-xs text-slate-400 tabular-nums">
                  Salário semanal: {formatMoney(owner.coach.weeklyWage, false)}/sem
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenConversation('coach', COACH_CONTACT_ID)}
                className="w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Conversar com o Técnico
              </button>
            </div>

            <div className="bg-[#111B2E] border border-slate-800 rounded-xl p-5 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-sky-400">
                Diretoria & Funcionários do Clube
              </div>
              <div className="divide-y divide-white/8">
                {owner.staff.map((emp) => (
                  <div
                    key={emp.id}
                    className="py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">{emp.name}</div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {emp.role} · Confiança {emp.trust}%
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenConversation('staff', emp.id)}
                      className="px-2.5 py-1 rounded-lg bg-[#19232E] hover:bg-[#22303F] border border-white/10 text-emerald-300 font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <MessageSquare className="w-3 h-3" />
                      Conversar
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-base font-bold text-white">Mercado de Técnicos Brasileiros</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {AVAILABLE_COACHES.map((coach) => {
                const isCurrent = owner.coach.name === coach.name;
                return (
                  <div
                    key={coach.name}
                    className={`bg-[#111B2E] border rounded-xl p-4 flex flex-col justify-between gap-4 ${
                      isCurrent ? 'border-emerald-500/50' : 'border-slate-800'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-bold text-white">{coach.name}</h4>
                        <span className="text-xs font-bold text-amber-300 tabular-nums">
                          Tática {coach.rating}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300">
                        Estilo: {coach.style} · Formação: {coach.preferredFormation}
                      </p>
                      <div className="text-xs text-slate-400 pt-1 tabular-nums">
                        Salário: {formatMoney(coach.weeklyWage, false)}/sem
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isCurrent}
                      onClick={() => {
                        onHireCoach(coach);
                        flash(`${coach.name} contratado como novo técnico principal!`);
                      }}
                      className={`w-full py-2 px-3 rounded-lg text-xs font-bold transition-colors tabular-nums cursor-pointer ${
                        isCurrent
                          ? 'bg-emerald-950/60 text-emerald-400 border border-emerald-500/30 cursor-default'
                          : 'bg-sky-600 hover:bg-sky-500 text-white'
                      }`}
                    >
                      {isCurrent ? 'Técnico Atual do Clube' : `Contratar ${coach.name}`}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: PERSONAL WEALTH, ASSETS & FAMILY DYNASTY */}
      {subTab === 'dynasty' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-[#111B2E] border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                    <Wallet className="w-4 h-4" />
                    Patrimônio Pessoal do Dono
                  </div>
                  <div className="text-3xl font-extrabold text-white tabular-nums mt-1">
                    {formatMoney(owner.personalWealth)}
                  </div>
                </div>
                <div className="text-right text-xs text-slate-400 space-y-1 tabular-nums">
                  <div>
                    Dividendos: <span className="text-emerald-400 font-semibold">+{formatMoney(weeklyDividend)}/sem</span>
                  </div>
                  <div>
                    Renda Passiva: <span className="text-amber-300 font-semibold">+{formatMoney(totalPassiveIncome)}/sem</span>
                  </div>
                  <div>
                    Prestígio: <span className="text-white font-semibold">{Math.min(100, totalPrestige)}/100</span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-800 space-y-2">
                <div className="text-xs font-semibold text-slate-300">
                  Aportar Capital Pessoal no {club.shortName} (70% vai para Orçamento de Transferências)
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {[500_000, 2_000_000, 5_000_000].map((amt) => {
                    const canInject = owner.personalWealth >= amt;
                    return (
                      <button
                        key={amt}
                        type="button"
                        disabled={!canInject}
                        onClick={() => {
                          onInjectCapital(amt);
                          flash(`Aporte pessoal de ${formatMoney(amt)} injetado no caixa do clube!`);
                        }}
                        className={`py-2 px-2.5 rounded-lg text-xs font-bold tabular-nums transition-colors cursor-pointer ${
                          canInject
                            ? 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40'
                            : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        +{formatMoney(amt)}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="bg-[#111B2E] border border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                  <Users className="w-4 h-4" />
                  Dinastia Familiar · {owner.generation}ª Geração
                </div>
                <span className="text-xs text-slate-400">
                  {owner.name} ({owner.age} anos)
                </span>
              </div>

              <div className="space-y-3">
                {owner.heirs.map((heir) => {
                  const canPromote =
                    !heir.promotedToSquad &&
                    heir.age >= 17 &&
                    heir.ambition === 'Promessa da Base';
                  const canSucceed = heir.age >= 18;
                  return (
                    <div
                      key={heir.id}
                      className="bg-[#0B1220] border border-slate-800 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div>
                        <div className="text-sm font-bold text-white flex items-center gap-2">
                          <span>{heir.name}</span>
                          <span className="text-xs font-semibold text-amber-300 tabular-nums">
                            {heir.age} anos
                          </span>
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          Vocação: <span className="text-slate-200 font-semibold">{heir.ambition}</span> · Talento:{' '}
                          <span className="text-emerald-400 font-semibold tabular-nums">{heir.talent}</span>
                          {heir.promotedToSquad && (
                            <span className="ml-2 text-emerald-300 font-semibold">• No elenco principal</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {heir.ambition === 'Promessa da Base' && !heir.promotedToSquad && (
                          <button
                            type="button"
                            disabled={!canPromote}
                            onClick={() => {
                              onPromoteHeir(heir.id);
                              flash(`${heir.name} promovido ao elenco profissional!`);
                            }}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                              canPromote
                                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                            }`}
                          >
                            {canPromote ? 'Promover ao Elenco' : 'Promover (17+ anos)'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={!canSucceed}
                          onClick={() => {
                            onPassTorch(heir.id);
                            flash(`Sucessão concluída! ${heir.name} assume a presidência na ${owner.generation + 1}ª Geração!`);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                            canSucceed
                              ? 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40'
                              : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                          }`}
                        >
                          {canSucceed ? 'Passar Bastão' : 'Sucessão (18+)'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <section className="space-y-3">
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-amber-400" />
                Ativos Pessoais & Negócios na Cidade
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Use seu patrimônio pessoal para adquirir negócios locais e propriedades que geram renda semanal independente do caixa do clube.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {owner.assets.map((asset) => {
                const canBuy = !asset.owned && owner.personalWealth >= asset.cost;
                const lowerName = `${asset.name} ${asset.category}`.toLowerCase();
                const assetImg =
                  /fazenda|haras|agro|sítio|campo/.test(lowerName)
                    ? '/assets/images/rural_estate.jpg'
                    : /mansão|casa|cobertura|residência|imóvel|apartamento/.test(lowerName)
                      ? '/assets/images/owner_mansion.jpg'
                      : '/assets/images/hometown_city.jpg';
                return (
                  <div
                    key={asset.id}
                    className={`bg-[#111B2E] border rounded-xl overflow-hidden flex flex-col justify-between ${
                      asset.owned ? 'border-amber-500/40' : 'border-slate-800'
                    }`}
                  >
                    <div className="h-28 w-full relative bg-[#0B1220] overflow-hidden">
                      <img
                        src={assetImg}
                        alt={asset.name}
                        loading="lazy"
                        className="w-full h-full object-cover opacity-85"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#111B2E] via-transparent to-transparent" />
                      <span className="absolute top-2.5 right-3 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[#0B1117]/85 text-slate-200 border border-white/10">
                        {asset.category}
                      </span>
                    </div>

                    <div className="p-4 pt-2 flex flex-col justify-between gap-4 flex-1">
                      <div className="space-y-1.5">
                        <h4 className="text-sm font-bold text-white">{asset.name}</h4>
                        <div className="flex items-center justify-between text-xs pt-1 tabular-nums">
                          <span className="text-emerald-400 font-semibold">
                            Renda: +{formatMoney(asset.weeklyPassiveIncome)}/sem
                          </span>
                          <span className="text-amber-300 font-semibold flex items-center gap-1">
                            <Sparkles className="w-3 h-3" /> +{asset.prestigeBonus} prestígio
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={asset.owned || !canBuy}
                        onClick={() => {
                          onBuyAsset(asset.id);
                          flash(`${asset.name} adquirido para seu patrimônio pessoal!`);
                        }}
                        className={`w-full py-2 px-3 rounded-lg text-xs font-bold transition-colors tabular-nums cursor-pointer ${
                          asset.owned
                            ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30 cursor-default'
                            : canBuy
                              ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                              : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        {asset.owned ? 'Ativo Adquirido' : `Comprar por ${formatMoney(asset.cost)}`}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
