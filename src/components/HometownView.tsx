import React, { useEffect, useRef, useState } from 'react';
import {
  Binoculars,
  Building2,
  Check,
  Crown,
  HeartHandshake,
  Landmark,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  ClubEmployeeRole,
  ClubStaffCoach,
  CoachCandidate,
  ConversationCategory,
  GameState,
  StaffCandidate,
  TownProjects,
} from '../types/game';
import {
  AVAILABLE_COACHES,
  getTownUpgradeCost,
  TOWN_PROJECT_META,
  TOWN_TIER_LABELS,
} from '../engine/hometownEngine';
import {
  ALL_STAFF_ROLES,
  getCoachSeveranceFee,
  getStaffSeveranceFee,
} from '../engine/staffMarketEngine';
import { COACH_CONTACT_ID } from '../engine/presidentConversationEngine';
import { TECHNICAL_MEETING_CONTACT_ID } from '../ai/staffAI';
import { CLUB_PRESIDENT_CONTACT_ID } from '../ai/presidentAI';
import { potentialToBand } from '../engine/playerIdentityEngine';
import { formatMoney } from '../utils/format';
import { makeCityMemoryKey } from '../engine/footballEcosystemEngine';
import { CharacterPortrait } from './CharacterPortrait';

export type HometownSubTab = 'town' | 'staff' | 'dynasty';

interface Props {
  state: GameState;
  initialSubTab?: HometownSubTab;
  onUpgradeTown: (projectKey: keyof TownProjects) => void;
  onResolveProposal: (proposalId: string, approve: boolean) => void;
  onBuyAsset: (assetId: string) => void;
  onInjectCapital: (amount: number) => void;
  onHireCoach: (coach: ClubStaffCoach | CoachCandidate) => void;
  onDismissCoach: () => void;
  onDismissStaffMember: (staffId: string) => void;
  onHireStaffMember: (candidate: StaffCandidate) => void;
  onHireScout: (scoutId: string) => void;
  onDismissScout: (scoutId: string) => void;
  onRefreshStaffMarket: () => void;
  onToggleDelegateCoach: () => void;
  onPromoteHeir: (heirId: string) => void;
  onPassTorch: (heirId: string) => void;
  onOpenConversation: (category: ConversationCategory, contactId: string) => void;
  onOpenCaptureNetwork?: () => void;
}

export const HometownView: React.FC<Props> = ({
  state,
  initialSubTab,
  onUpgradeTown,
  onResolveProposal,
  onBuyAsset,
  onInjectCapital,
  onHireCoach,
  onDismissCoach,
  onDismissStaffMember,
  onHireStaffMember,
  onHireScout,
  onDismissScout,
  onRefreshStaffMarket,
  onToggleDelegateCoach,
  onPromoteHeir,
  onPassTorch,
  onOpenConversation,
  onOpenCaptureNetwork,
}) => {
  const [subTab, setSubTab] = useState<HometownSubTab>(initialSubTab || 'town');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [marketTab, setMarketTab] = useState<'staff' | 'coaches' | 'scouts'>('staff');
  const [selectedRoleFilter, setSelectedRoleFilter] = useState<'ALL' | ClubEmployeeRole>('ALL');
  const [confirmDismissId, setConfirmDismissId] = useState<string | null>(null);
  const marketSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  const club = state.clubs[state.userClubId];
  const { town, owner, proposals } = state;
  const staffMarket = state.staffMarket;
  const coachCandidates: CoachCandidate[] =
    staffMarket?.coaches && staffMarket.coaches.length > 0
      ? staffMarket.coaches
      : AVAILABLE_COACHES.map((c, idx) => ({
          ...c,
          id: `legacy_coach_${idx}`,
          age: 44,
          nationality: 'Brasil',
          signingFee: 0,
          experienceLabel: 'Mercado Nacional',
        }));
  const staffCandidates: StaffCandidate[] = staffMarket?.employees || [];
  const hiredScouts = state.scouts.filter((s) => s.hired);
  const availableScouts = state.scouts.filter((s) => !s.hired);
  const vacantRoleCount = ALL_STAFF_ROLES.filter(
    (role) => !owner.staff.some((e) => e.role === role),
  ).length;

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
      <div className="relative overflow-hidden bg-white border border-[#E2E8E5] rounded-xl p-5 shadow-[var(--shadow-card)] flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <img
          src="/assets/images/hometown_city.jpg"
          alt={`Panorama de ${town.cityName}`}
          className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-20"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-white/95 via-[#F8FAF9]/90 to-[#F8FAF9]/75" />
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
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-700">
              <Building2 className="w-4 h-4" />
              <span>CEO & Proprietário do Clube · Hometown FC</span>
              <span className="text-slate-600">•</span>
              <span className="text-amber-700">
                Nível {town.tier}/5 — {TOWN_TIER_LABELS[town.tier]}
              </span>
            </div>
            <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              {town.cityName}
              {town.stateCode ? `, ${town.stateCode}` : ''} · {club.name}
            </h2>
            <p className="text-sm text-slate-700">
              CEO <span className="text-slate-900 font-semibold">{owner.name}</span> ({owner.age} anos · {owner.generation}ª Geração) · Estádio{' '}
              <span className="text-slate-900 font-semibold">{club.stadiumName}</span> ({club.stadiumCapacity.toLocaleString('pt-BR')} lugares)
            </p>
          </div>
        </div>

        <div className="relative z-10 grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
          <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">População</div>
            <div className="text-base font-bold text-slate-900 tabular-nums mt-0.5">
              {town.population.toLocaleString('pt-BR')}
            </div>
          </div>
          <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Clima da Cidade</div>
            <div className="text-base font-bold text-emerald-700 tabular-nums mt-0.5">
              {town.happiness}%
            </div>
          </div>
          <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Caixa do Clube</div>
            <div className="text-base font-bold text-sky-700 tabular-nums mt-0.5">
              {formatMoney(club.balance)}
            </div>
          </div>
          <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Patrimônio Pessoal</div>
            <div className="text-base font-bold text-amber-700 tabular-nums mt-0.5">
              {formatMoney(owner.personalWealth)}
            </div>
          </div>
        </div>
      </div>

      {feedback && (
        <div className="bg-[#E9F7F0] border border-emerald-200 text-emerald-700 px-4 py-2.5 rounded-lg text-sm font-medium flex items-center justify-between">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-emerald-700 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#E2E8E5] pb-3">
        <button
          type="button"
          onClick={() => setSubTab('town')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
            subTab === 'town'
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              : 'bg-[#F8FAF9] text-slate-700 border border-[#E2E8E5] hover:text-slate-900'
          }`}
        >
          <Building2 className="w-4 h-4" />
          Cidade & Mesa do CEO
          {proposals.length > 0 && (
            <span className="ml-1 px-1.5 py-0.5 text-[11px] font-bold bg-amber-50 text-amber-700 rounded tabular-nums">
              {proposals.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSubTab('staff')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
            subTab === 'staff'
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              : 'bg-[#F8FAF9] text-slate-700 border border-[#E2E8E5] hover:text-slate-900'
          }`}
        >
          <UserCheck className="w-4 h-4" />
          Staff, Comissão & Mercado
          {(vacantRoleCount > 0 || owner.coach.isInterim) && (
            <span className="ml-1 px-1.5 py-0.5 text-[11px] font-bold bg-amber-100 text-amber-800 rounded tabular-nums">
              {vacantRoleCount + (owner.coach.isInterim ? 1 : 0)} vaga(s)
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSubTab('dynasty')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
            subTab === 'dynasty'
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              : 'bg-[#F8FAF9] text-slate-700 border border-[#E2E8E5] hover:text-slate-900'
          }`}
        >
          <Crown className="w-4 h-4" />
          Patrimônio Pessoal & Dinastia
        </button>

        <button
          type="button"
          onClick={() => onOpenConversation('president', CLUB_PRESIDENT_CONTACT_ID)}
          className="sm:ml-auto px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 bg-[#0F764A] hover:bg-[#0B5E3A] text-white transition-colors cursor-pointer whitespace-nowrap"
        >
          <Landmark className="w-4 h-4" />
          Conselho Consultivo
        </button>
      </div>

      {/* TAB 1: TOWN BUILDING, CEO APPROVAL DESK & NPCS */}
      {subTab === 'town' && (
        <div className="space-y-6">
          {/* Executive Approval Desk */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-amber-700" />
                  Mesa do CEO — Solicitações Pendentes
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Diretoria, base, comissão técnica e parceiros locais encaminham solicitações para aprovação ou recusa do CEO.
                </p>
              </div>
              <span className="text-xs font-semibold text-slate-500 tabular-nums">
                {proposals.length} {proposals.length === 1 ? 'proposta ativa' : 'propostas ativas'}
              </span>
            </div>

            {proposals.length === 0 ? (
              <div className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-5 text-sm text-slate-500">
                Nenhuma decisão pendente nesta rodada. Avance o calendário para receber novas recomendações da diretoria e da cidade.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {proposals.map((prop) => {
                  const canAfford = prop.cost <= 0 || club.balance >= prop.cost;
                  return (
                    <div
                      key={prop.id}
                      className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-4 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                            {prop.senderName} · {prop.senderRole}
                          </span>
                          <span className="text-xs font-bold tabular-nums text-slate-700">
                            {prop.cost > 0
                              ? `Custo: ${formatMoney(prop.cost)}`
                              : prop.cost < 0
                                ? `Receita: +${formatMoney(Math.abs(prop.cost))}`
                                : 'Sem custo imediato'}
                          </span>
                        </div>
                        <h4 className="text-base font-bold text-slate-900">{prop.title}</h4>
                        <p className="text-sm text-slate-700 leading-relaxed">{prop.description}</p>
                        <div className="text-xs font-medium text-emerald-700 bg-[#E9F7F0] border border-emerald-200 rounded-lg px-3 py-1.5 flex flex-wrap gap-3">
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

                      <div className="flex items-center gap-2.5 pt-2 border-t border-[#E2E8E5]">
                        <button
                          type="button"
                          disabled={!canAfford}
                          onClick={() => {
                            onResolveProposal(prop.id, true);
                            flash(`Proposta aprovada: ${prop.title}`);
                          }}
                          className={`flex-1 py-2 px-3 rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            canAfford
                              ? 'bg-[#0F764A] hover:bg-[#0B5E3A] text-white'
                              : 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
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
                          className="px-4 py-2 rounded-lg text-sm font-semibold bg-[#EDF2EF] hover:bg-[#E2E8E5] text-slate-700 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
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
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Landmark className="w-4 h-4 text-emerald-700" />
                Desenvolvimento Urbano de {town.cityName}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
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
                    className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl overflow-hidden flex flex-col justify-between"
                  >
                    <div className="h-24 w-full overflow-hidden relative bg-[#F4F7F5]">
                      <img
                        src={projectImg}
                        alt={meta.name}
                        loading="lazy"
                        className="w-full h-full object-cover opacity-80"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-slate-900/45 via-transparent to-transparent" />
                      <span className="absolute bottom-2 right-3 text-xs font-bold text-emerald-700 bg-[#F4F7F5]/85 px-2 py-0.5 rounded tabular-nums">
                        Nv. {level}/5
                      </span>
                    </div>

                    <div className="p-4 pt-2 flex flex-col justify-between gap-4 flex-1">
                      <div className="space-y-2.5">
                        <h4 className="text-sm font-bold text-slate-900">{meta.name}</h4>

                        <div className="grid grid-cols-5 gap-1">
                          {[1, 2, 3, 4, 5].map((step) => (
                            <div
                              key={step}
                              className={`h-1.5 rounded-sm ${
                                step <= level ? 'bg-emerald-500' : 'bg-[#EDF2EF]'
                              }`}
                            />
                          ))}
                        </div>

                        <p className="text-xs text-slate-500 leading-relaxed">{meta.effect}</p>
                        {meta.key === 'communityYouth' && onOpenCaptureNetwork && (
                          <button
                            type="button"
                            onClick={onOpenCaptureNetwork}
                            className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-700 underline underline-offset-2 cursor-pointer"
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
                            ? 'bg-[#E9F7F0] text-emerald-700 border border-emerald-200 cursor-default'
                            : canAfford
                              ? 'bg-[#0F764A] hover:bg-[#0B5E3A] text-white'
                              : 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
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
              <section className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-emerald-700" />
                      Identidade Formadora de {town.cityName}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Presença da cidade e de seus projetos no ecossistema profissional.
                    </p>
                  </div>
                  <span className="text-xs font-mono font-bold text-emerald-700 tabular-nums">
                    Reputação Territorial: {mem.reputationScore}/100
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                    <div className="text-slate-500 font-sans">Revelados no Pro</div>
                    <div className="text-lg font-bold text-slate-900 mt-0.5">{mem.revealedProCount}</div>
                  </div>
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                    <div className="text-slate-500 font-sans">Nível Elite / Série A</div>
                    <div className="text-lg font-bold text-emerald-700 mt-0.5">{mem.topTierProCount}</div>
                  </div>
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                    <div className="text-slate-500 font-sans">Solidariedade Gerada</div>
                    <div className="text-base font-bold text-amber-700 mt-0.5">
                      {formatMoney(mem.totalSolidarityGenerated)}
                    </div>
                  </div>
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                    <div className="text-slate-500 font-sans">Projetos Ativos</div>
                    <div className="text-lg font-bold text-sky-700 mt-0.5">
                      {Object.keys(mem.projectsReputation).length}
                    </div>
                  </div>
                </div>

                {mem.notablePlayers.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {mem.notablePlayers.slice(0, 5).map((np) => (
                      <div
                        key={np.playerId}
                        className="px-2.5 py-1.5 rounded-lg bg-[#F4F7F5] border border-[#E2E8E5] text-[11px] text-slate-800"
                      >
                        <strong className="text-slate-900">{np.playerName}</strong> · {np.clubName} (T{np.season})
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })()}

          {/* Living Town NPCs */}
          <section className="space-y-3">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <HeartHandshake className="w-4 h-4 text-sky-700" />
              Personagens da Cidade & Aprovação Popular
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              {town.npcs.map((npc) => (
                <div
                  key={npc.id}
                  className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-4 space-y-3"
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
                      <div className="text-[11px] uppercase tracking-wider font-semibold text-sky-700">
                        {npc.role}
                      </div>
                      <div className="text-sm font-bold text-slate-900 mt-0.5">{npc.name}</div>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-500">Aprovação</span>
                      <span className="font-bold text-slate-900 tabular-nums">{npc.approval}%</span>
                    </div>
                    <div className="w-full h-2 bg-[#EDF2EF] rounded-sm overflow-hidden">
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
                  <p className="text-xs text-slate-500 leading-relaxed">{npc.perkSummary}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: EXECUTIVE STAFF, DISMISSAL & DYNAMIC STAFF MARKET */}
      {subTab === 'staff' && (
        <div className="space-y-6">
          <div className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-base font-bold text-slate-900">
                Delegar Escalação ao Técnico Principal
              </h3>
              <p className="text-sm text-slate-500 max-w-2xl">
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
                  ? 'bg-[#0F764A] hover:bg-[#0B5E3A] text-white'
                  : 'bg-[#EDF2EF] hover:bg-[#E2E8E5] text-slate-800 border border-[#E2E8E5]'
              }`}
            >
              {owner.delegateLineupToCoach ? 'Delegação Ativa (Automático)' : 'Ativar Delegação ao Técnico'}
            </button>
          </div>

          {/* Current Head Coach + Current Executive/Technical Staff */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Head Coach Card */}
            <div
              className={`lg:col-span-5 bg-[#F8FAF9] border rounded-xl p-5 flex flex-col justify-between gap-4 ${
                owner.coach.isInterim ? 'border-amber-300 bg-amber-50/40' : 'border-emerald-200'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-xs font-bold uppercase tracking-wider ${
                      owner.coach.isInterim ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    {owner.coach.isInterim ? 'Comando Interino (Vaga Aberta)' : 'Técnico Principal Atual'}
                  </span>
                  <span className="text-xs font-bold text-amber-700 tabular-nums">
                    Tática {owner.coach.rating} · Confiança {owner.coach.trust ?? 76}%
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <CharacterPortrait
                    id={`coach_${owner.coach.name}`}
                    name={owner.coach.name}
                    role="coach"
                    primaryColor={club.primaryColor}
                    secondaryColor={club.secondaryColor}
                    size={48}
                    age={46}
                  />
                  <div className="min-w-0">
                    <h4 className="text-lg font-extrabold text-slate-900 truncate">
                      {owner.coach.name}
                    </h4>
                    <p className="text-xs text-slate-700">
                      Estilo: <span className="font-semibold text-slate-900">{owner.coach.style}</span> · Formação:{' '}
                      <span className="font-semibold text-slate-900">{owner.coach.preferredFormation}</span>
                    </p>
                    <p className="text-xs text-slate-500 tabular-nums">
                      {owner.coach.isInterim
                        ? 'Sem custo salarial adicional · Contrate um técnico no mercado abaixo'
                        : `Salário: ${formatMoney(owner.coach.weeklyWage, false)}/sem · Rescisão: ${formatMoney(getCoachSeveranceFee(owner.coach), false)}`}
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-[#E2E8E5]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenConversation('coach', COACH_CONTACT_ID)}
                    className="w-full py-2 px-3 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    Conversar
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenConversation('coach', TECHNICAL_MEETING_CONTACT_ID)}
                    className="w-full py-2 px-3 rounded-lg bg-white hover:bg-[#E9F7F0] border border-emerald-300 text-emerald-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Users className="w-3.5 h-3.5" />
                    Reunião Técnica
                  </button>
                </div>

                {!owner.coach.isInterim ? (
                  confirmDismissId === 'head_coach' ? (
                    <div className="flex items-center gap-2 bg-rose-50 border border-rose-200 rounded-lg p-2">
                      <span className="text-[11px] font-semibold text-rose-800 flex-1">
                        Confirmar dispensa? Rescisão de {formatMoney(getCoachSeveranceFee(owner.coach), false)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onDismissCoach();
                          setConfirmDismissId(null);
                          setMarketTab('coaches');
                          flash(`${owner.coach.name} dispensado. Comissão Interina assumiu.`);
                        }}
                        className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
                      >
                        Confirmar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDismissId(null)}
                        className="px-2 py-1 rounded bg-white border border-slate-200 text-slate-600 text-[11px] font-semibold cursor-pointer shrink-0"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDismissId('head_coach')}
                      className="w-full py-2 px-3 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <UserMinus className="w-3.5 h-3.5" />
                      Dispensar Técnico Atual
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setMarketTab('coaches');
                      marketSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className="w-full py-2 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Contratar Novo Técnico no Mercado
                  </button>
                )}
              </div>
            </div>

            {/* Executive & Technical Staff Roster (All 6 Roles, Occupied or Vacant) */}
            <div className="lg:col-span-7 bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-sky-700">
                    Diretoria & Staff Atual ({owner.staff.length}/{ALL_STAFF_ROLES.length} preenchidos)
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Você pode dispensar qualquer profissional atual e contratar novos especialistas no mercado abaixo.
                  </p>
                </div>
              </div>

              <div className="divide-y divide-[#EDF2EF]">
                {ALL_STAFF_ROLES.map((role) => {
                  const emp = owner.staff.find((e) => e.role === role);
                  if (!emp) {
                    return (
                      <div
                        key={role}
                        className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-amber-800 flex items-center gap-1.5">
                            <span>{role}</span>
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                              Cargo Vago
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Nenhum profissional contratado para esta pasta.
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setMarketTab('staff');
                            setSelectedRoleFilter(role);
                            marketSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          Contratar
                        </button>
                      </div>
                    );
                  }

                  const sevFee = getStaffSeveranceFee(emp.weeklyWage);
                  const isConfirming = confirmDismissId === emp.id;

                  return (
                    <div key={emp.id} className="py-2.5 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-900 truncate">{emp.name}</span>
                            <span className="text-[11px] font-mono font-bold text-emerald-700 tabular-nums">
                              Nv. {emp.rating}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                              {formatMoney(emp.weeklyWage, false)}/sem
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {emp.role} · {emp.specialty} · Confiança {emp.trust}%
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onOpenConversation('staff', emp.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-emerald-700 font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <MessageSquare className="w-3 h-3" />
                            Conversar
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMarketTab('staff');
                              setSelectedRoleFilter(emp.role);
                              marketSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-sky-50 border border-slate-200 text-sky-700 font-semibold cursor-pointer"
                          >
                            Substituir
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDismissId(isConfirming ? null : emp.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 border border-rose-200 text-rose-700 font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <UserMinus className="w-3 h-3" />
                            Dispensar
                          </button>
                        </div>
                      </div>

                      {isConfirming && (
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                          <span className="text-[11px] font-semibold text-rose-800">
                            Dispensar {emp.name} ({emp.role})? Rescisão contratual: {formatMoney(sevFee, false)}.
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                onDismissStaffMember(emp.id);
                                setConfirmDismissId(null);
                                setMarketTab('staff');
                                setSelectedRoleFilter(emp.role);
                                flash(`${emp.name} (${emp.role}) dispensado.`);
                              }}
                              className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                            >
                              Confirmar Dispensa
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDismissId(null)}
                              className="px-2 py-1 rounded bg-white border border-slate-200 text-slate-600 text-[11px] font-semibold cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Current Scouts Roster + Direct Jump to Hire Scouts */}
          <div className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                  <Binoculars className="w-3.5 h-3.5" />
                  Equipe de Olheiros ({hiredScouts.length}/{state.scouts.length})
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Contrate novos olheiros ou dispense profissionais da rede de observação.
                </p>
              </div>
              {availableScouts.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMarketTab('scouts');
                    marketSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Contratar Olheiros ({availableScouts.length})
                </button>
              )}
            </div>

            {hiredScouts.length === 0 ? (
              <div className="text-xs text-slate-500 bg-white border border-[#E2E8E5] rounded-lg p-3">
                Nenhum olheiro contratado no momento.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {hiredScouts.map((s) => (
                  <div
                    key={s.id}
                    className="bg-white border border-[#E2E8E5] rounded-lg p-3 flex items-center justify-between gap-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{s.name}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {s.specialtyRegion} · Téc {s.judgingAbility}/20 · Teto {s.judgingPotential}/20
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-0.5">
                        {formatMoney(s.weeklyWage, false)}/sem
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDismissScout(s.id)}
                      className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <UserMinus className="w-3 h-3" />
                      Dispensar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Dynamic Market Section: Staff + Coaches + Scouts */}
          <div ref={marketSectionRef} className="space-y-4 pt-2 border-t border-[#E2E8E5]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Mercado de Profissionais Disponíveis
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Profissionais livres gerados para esta carreira. Contrate para preencher vagas, reforçar os olheiros ou substituir membros atuais.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
                <div className="grid grid-cols-3 sm:inline-flex rounded-lg border border-[#E2E8E5] bg-[#F4F7F5] p-0.5 gap-0.5">
                  <button
                    type="button"
                    onClick={() => setMarketTab('staff')}
                    className={`min-h-[40px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap truncate ${
                      marketTab === 'staff'
                        ? 'bg-white text-emerald-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span className="sm:hidden">Staff ({staffCandidates.length})</span>
                    <span className="hidden sm:inline">Diretoria & Staff ({staffCandidates.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMarketTab('coaches')}
                    className={`min-h-[40px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap truncate ${
                      marketTab === 'coaches'
                        ? 'bg-white text-emerald-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Técnicos ({coachCandidates.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMarketTab('scouts')}
                    className={`min-h-[40px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap truncate ${
                      marketTab === 'scouts'
                        ? 'bg-white text-emerald-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Olheiros ({availableScouts.length})
                  </button>
                </div>

                {marketTab !== 'scouts' && (
                  <button
                    type="button"
                    onClick={() => {
                      onRefreshStaffMarket();
                      flash('Nova lista de profissionais livres mapeada no mercado!');
                    }}
                    className="min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-lg border border-[#CBD5D0] bg-white hover:bg-[#EDF2EF] text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-emerald-700" />
                    Buscar Novos Candidatos
                  </button>
                )}
              </div>
            </div>

            {marketTab === 'staff' && (
              <div className="space-y-4">
                {/* Role filter buttons */}
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedRoleFilter('ALL')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      selectedRoleFilter === 'ALL'
                        ? 'bg-[#0F764A] border-[#0F764A] text-white'
                        : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#F4F7F5]'
                    }`}
                  >
                    Todos os Cargos
                  </button>
                  {ALL_STAFF_ROLES.map((role) => {
                    const isVacant = !owner.staff.some((e) => e.role === role);
                    const active = selectedRoleFilter === role;
                    return (
                      <button
                        key={role}
                        type="button"
                        onClick={() => setSelectedRoleFilter(role)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                          active
                            ? 'bg-[#0F764A] border-[#0F764A] text-white'
                            : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#F4F7F5]'
                        }`}
                      >
                        <span>{role}</span>
                        {isVacant && (
                          <span
                            className={`w-2 h-2 rounded-full ${
                              active ? 'bg-amber-300' : 'bg-amber-500'
                            }`}
                            title="Cargo vago"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {(() => {
                  const filtered = staffCandidates.filter(
                    (c) => selectedRoleFilter === 'ALL' || c.role === selectedRoleFilter,
                  );
                  if (filtered.length === 0) {
                    return (
                      <div className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-6 text-center space-y-2">
                        <p className="text-sm text-slate-600">
                          Nenhum candidato restante para este filtro.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            onRefreshStaffMarket();
                            flash('Novos profissionais disponíveis carregados!');
                          }}
                          className="px-4 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Buscar Novos Candidatos
                        </button>
                      </div>
                    );
                  }

                  return (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                      {filtered.map((cand) => {
                        const existing = owner.staff.find((e) => e.role === cand.role);
                        const sevCost = existing ? getStaffSeveranceFee(existing.weeklyWage) : 0;
                        const totalCost = cand.signingFee + sevCost;
                        const canAfford = club.balance >= totalCost;

                        return (
                          <div
                            key={cand.id}
                            className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-4 flex flex-col justify-between gap-3.5"
                          >
                            <div className="space-y-2">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="text-[11px] font-bold uppercase tracking-wider text-sky-700">
                                    {cand.role}
                                  </div>
                                  <h4 className="text-sm font-bold text-slate-900 truncate mt-0.5">
                                    {cand.name}
                                  </h4>
                                  <div className="text-[11px] text-slate-500">
                                    {cand.nationality} · {cand.age} anos · {cand.experienceLabel}
                                  </div>
                                </div>
                                <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-xs font-mono font-bold text-emerald-700 tabular-nums shrink-0">
                                  Nv. {cand.rating}
                                </span>
                              </div>

                              <p className="text-xs text-slate-700 leading-relaxed">
                                Especialidade: <span className="font-semibold text-slate-900">{cand.specialty}</span>
                              </p>

                              <div className="text-[11px] text-slate-600 bg-white border border-[#EDF2EF] rounded-lg p-2.5 space-y-1 font-mono tabular-nums">
                                <div className="flex justify-between">
                                  <span className="font-sans text-slate-500">Salário</span>
                                  <span className="font-semibold text-slate-900">
                                    {formatMoney(cand.weeklyWage, false)}/sem
                                  </span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="font-sans text-slate-500">Luvas</span>
                                  <span className="font-semibold text-slate-900">
                                    {formatMoney(cand.signingFee, false)}
                                  </span>
                                </div>
                                {existing && (
                                  <div className="flex justify-between text-rose-700">
                                    <span className="font-sans">Rescisão ({existing.name.split(' ')[0]})</span>
                                    <span className="font-semibold">
                                      +{formatMoney(sevCost, false)}
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={!canAfford}
                              onClick={() => {
                                onHireStaffMember(cand);
                                flash(`${cand.name} contratado(a) como ${cand.role}!`);
                              }}
                              className={`w-full py-2 px-3 rounded-lg text-xs font-bold transition-colors tabular-nums cursor-pointer flex items-center justify-center gap-1.5 ${
                                canAfford
                                  ? existing
                                    ? 'bg-sky-600 hover:bg-sky-700 text-white'
                                    : 'bg-[#0F764A] hover:bg-[#0B5E3A] text-white'
                                  : 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
                              }`}
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                              {!canAfford
                                ? `Saldo insuficiente (${formatMoney(totalCost, false)})`
                                : existing
                                  ? `Substituir por ${formatMoney(totalCost, false)}`
                                  : `Contratar (${formatMoney(totalCost, false)})`}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            )}

            {marketTab === 'coaches' && (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {coachCandidates.map((coach) => {
                  const isCurrent = owner.coach.name === coach.name;
                  const sevCost =
                    !isCurrent && !owner.coach.isInterim ? getCoachSeveranceFee(owner.coach) : 0;
                  const totalCost = coach.signingFee + sevCost;
                  const canAfford = club.balance >= totalCost;

                  return (
                    <div
                      key={coach.id}
                      className={`bg-[#F8FAF9] border rounded-xl p-4 flex flex-col justify-between gap-4 ${
                        isCurrent ? 'border-emerald-300' : 'border-[#E2E8E5]'
                      }`}
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h4 className="text-sm font-bold text-slate-900 truncate">
                              {coach.name}
                            </h4>
                            <div className="text-[11px] text-slate-500">
                              {coach.nationality} · {coach.age} anos · {coach.experienceLabel}
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-xs font-mono font-bold text-amber-700 tabular-nums shrink-0">
                            Tática {coach.rating}
                          </span>
                        </div>

                        <p className="text-xs text-slate-700">
                          Estilo: <span className="font-semibold text-slate-900">{coach.style}</span> · Formação:{' '}
                          <span className="font-semibold text-slate-900">{coach.preferredFormation}</span>
                        </p>

                        <div className="text-[11px] text-slate-600 bg-white border border-[#EDF2EF] rounded-lg p-2.5 space-y-1 font-mono tabular-nums">
                          <div className="flex justify-between">
                            <span className="font-sans text-slate-500">Salário</span>
                            <span className="font-semibold text-slate-900">
                              {formatMoney(coach.weeklyWage, false)}/sem
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="font-sans text-slate-500">Luvas</span>
                            <span className="font-semibold text-slate-900">
                              {formatMoney(coach.signingFee, false)}
                            </span>
                          </div>
                          {sevCost > 0 && (
                            <div className="flex justify-between text-rose-700">
                              <span className="font-sans">Rescisão técnico atual</span>
                              <span className="font-semibold">+{formatMoney(sevCost, false)}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isCurrent || !canAfford}
                        onClick={() => {
                          onHireCoach(coach);
                          flash(`${coach.name} contratado como novo técnico principal!`);
                        }}
                        className={`w-full py-2 px-3 rounded-lg text-xs font-bold transition-colors tabular-nums cursor-pointer ${
                          isCurrent
                            ? 'bg-[#E9F7F0] text-emerald-700 border border-emerald-200 cursor-default'
                            : canAfford
                              ? 'bg-[#0F764A] hover:bg-[#0B5E3A] text-white'
                              : 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        {isCurrent
                          ? 'Técnico Atual do Clube'
                          : !canAfford
                            ? `Saldo insuficiente (${formatMoney(totalCost, false)})`
                            : totalCost > 0
                              ? `Contratar (${formatMoney(totalCost, false)})`
                              : `Contratar ${coach.name}`}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {marketTab === 'scouts' && (
              <div className="space-y-3">
                {availableScouts.length === 0 ? (
                  <div className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-6 text-center text-sm text-slate-600">
                    Todos os olheiros disponíveis já fazem parte da equipe do clube.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {availableScouts.map((s) => (
                      <div
                        key={s.id}
                        className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-4 flex flex-col justify-between gap-3.5"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                                Olheiro · {s.specialtyRegion}
                              </div>
                              <h4 className="text-sm font-bold text-slate-900 truncate mt-0.5">
                                {s.name}
                              </h4>
                              <div className="text-[11px] text-slate-500">
                                {s.nationality}
                              </div>
                            </div>
                            <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-xs font-mono font-bold text-emerald-700 tabular-nums shrink-0">
                              {s.judgingAbility}/{s.judgingPotential}
                            </span>
                          </div>

                          <div className="text-[11px] text-slate-600 bg-white border border-[#EDF2EF] rounded-lg p-2.5 space-y-1 font-mono tabular-nums">
                            <div className="flex justify-between">
                              <span className="font-sans text-slate-500">Avaliação Téc / Teto</span>
                              <span className="font-semibold text-slate-900">
                                {s.judgingAbility}/20 · {s.judgingPotential}/20
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="font-sans text-slate-500">Salário</span>
                              <span className="font-semibold text-slate-900">
                                {formatMoney(s.weeklyWage, false)}/sem
                              </span>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            onHireScout(s.id);
                            flash(`${s.name} contratado para a equipe de olheiros!`);
                          }}
                          className="w-full min-h-[42px] sm:min-h-[36px] py-2 px-3 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          Contratar Olheiro
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: PERSONAL WEALTH, ASSETS & FAMILY DYNASTY */}
      {subTab === 'dynasty' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-amber-700 flex items-center gap-1.5">
                    <Wallet className="w-4 h-4" />
                    Patrimônio Pessoal do Dono
                  </div>
                  <div className="text-3xl font-extrabold text-slate-900 tabular-nums mt-1">
                    {formatMoney(owner.personalWealth)}
                  </div>
                </div>
                <div className="text-right text-xs text-slate-500 space-y-1 tabular-nums">
                  <div>
                    Dividendos: <span className="text-emerald-700 font-semibold">+{formatMoney(weeklyDividend)}/sem</span>
                  </div>
                  <div>
                    Renda Passiva: <span className="text-amber-700 font-semibold">+{formatMoney(totalPassiveIncome)}/sem</span>
                  </div>
                  <div>
                    Prestígio: <span className="text-slate-900 font-semibold">{Math.min(100, totalPrestige)}/100</span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-[#E2E8E5] space-y-2">
                <div className="text-xs font-semibold text-slate-700">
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
                            ? 'bg-amber-50 hover:bg-amber-500/30 text-amber-700 border border-amber-200'
                            : 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        +{formatMoney(amt)}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                  <Users className="w-4 h-4" />
                  Dinastia Familiar · {owner.generation}ª Geração
                </div>
                <span className="text-xs text-slate-500">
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
                      className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div>
                        <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
                          <span>{heir.name}</span>
                          <span className="text-xs font-semibold text-amber-700 tabular-nums">
                            {heir.age} anos
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          Vocação: <span className="text-slate-800 font-semibold">{heir.ambition}</span> · Talento:{' '}
                          <span className="text-emerald-700 font-semibold tabular-nums">{heir.talent}</span>
                          {heir.promotedToSquad && (
                            <span className="ml-2 text-emerald-700 font-semibold">• No elenco principal</span>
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
                                ? 'bg-[#0F764A] hover:bg-[#0B5E3A] text-white'
                                : 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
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
                              ? 'bg-amber-50 hover:bg-amber-500/30 text-amber-700 border border-amber-200'
                              : 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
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
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-amber-700" />
                Ativos Pessoais & Negócios na Cidade
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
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
                    className={`bg-[#F8FAF9] border rounded-xl overflow-hidden flex flex-col justify-between ${
                      asset.owned ? 'border-amber-200' : 'border-[#E2E8E5]'
                    }`}
                  >
                    <div className="h-28 w-full relative bg-[#F4F7F5] overflow-hidden">
                      <img
                        src={assetImg}
                        alt={asset.name}
                        loading="lazy"
                        className="w-full h-full object-cover opacity-85"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#111B2E] via-transparent to-transparent" />
                      <span className="absolute top-2.5 right-3 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[#F4F7F5]/85 text-slate-800 border border-[#E2E8E5]">
                        {asset.category}
                      </span>
                    </div>

                    <div className="p-4 pt-2 flex flex-col justify-between gap-4 flex-1">
                      <div className="space-y-1.5">
                        <h4 className="text-sm font-bold text-slate-900">{asset.name}</h4>
                        <div className="flex items-center justify-between text-xs pt-1 tabular-nums">
                          <span className="text-emerald-700 font-semibold">
                            Renda: +{formatMoney(asset.weeklyPassiveIncome)}/sem
                          </span>
                          <span className="text-amber-700 font-semibold flex items-center gap-1">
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
                            ? 'bg-amber-50 text-amber-700 border border-amber-200 cursor-default'
                            : canBuy
                              ? 'bg-[#0F764A] hover:bg-[#0B5E3A] text-white'
                              : 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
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
