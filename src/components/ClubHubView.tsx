import React from 'react';
import {
  BarChart3,
  Binoculars,
  Building2,
  ChevronRight,
  DollarSign,
  FastForward,
  GraduationCap,
  MessageSquare,
  Newspaper,
  Play,
  ShoppingBag,
  SkipForward,
  Sliders,
  Users,
} from 'lucide-react';
import {
  Club,
  Fixture,
  LeagueStanding,
  TownState,
  WorkspaceTab,
} from '../types/game';
import { ClubCrest } from './ClubCrest';
import { TOWN_TIER_LABELS } from '../engine/hometownEngine';
import { formatMoney } from '../utils/format';

interface ClubHubViewProps {
  season: number;
  currentRound: number;
  totalRounds: number;
  userClub: Club;
  leagueName: string;
  userRank: number;
  userStanding?: LeagueStanding;
  squadCount: number;
  loanedOutCount: number;
  youthCount: number;
  youthAlertsCount: number;
  activeScoutsCount: number;
  scoutReportsCount: number;
  unreadNewsCount: number;
  pendingProposalsCount: number;
  ownerName: string;
  coachName: string;
  delegateCoach: boolean;
  town: TownState;
  nextFixture: Fixture | null;
  opponentClub: Club | null;
  lastMatch: Fixture | null;
  clubs: Record<string, Club>;
  onNavigate: (tab: WorkspaceTab) => void;
  onPlayMatch3D: () => void;
  onSimulateRound: () => void;
  onSimulateToSeasonEnd: () => void;
}

interface HubDestination {
  id: WorkspaceTab;
  title: string;
  summary: string;
  alertLabel?: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const ClubHubView: React.FC<ClubHubViewProps> = ({
  season,
  currentRound,
  totalRounds,
  userClub,
  leagueName,
  userRank,
  userStanding,
  squadCount,
  loanedOutCount,
  youthCount,
  youthAlertsCount,
  activeScoutsCount,
  scoutReportsCount,
  unreadNewsCount,
  pendingProposalsCount,
  ownerName,
  coachName,
  delegateCoach,
  town,
  nextFixture,
  opponentClub,
  lastMatch,
  clubs,
  onNavigate,
  onPlayMatch3D,
  onSimulateRound,
  onSimulateToSeasonEnd,
}) => {
  const seasonFinished = currentRound > totalRounds;
  const shortLeagueName = leagueName.replace('Brasileirão ', '');
  const presidentDisplay = /^presidente$/i.test(ownerName.trim())
    ? 'Presidente'
    : `Pres. ${ownerName}`;

  const sections: Array<{ title: string; items: HubDestination[] }> = [
    {
      title: 'Futebol & Campo',
      items: [
        {
          id: 'squad',
          title: 'Elenco Principal',
          summary:
            loanedOutCount > 0
              ? `${squadCount} atletas · ${loanedOutCount} emprestados`
              : `${squadCount} atletas registrados`,
          icon: Users,
        },
        {
          id: 'tactics',
          title: 'Diretrizes Táticas',
          summary: `${userClub.tactics.formation} · ${delegateCoach ? 'Escalação autônoma' : 'Escalação direta'}`,
          icon: Sliders,
        },
        {
          id: 'youth',
          title: 'Categorias de Base',
          summary: `${youthCount} jovens em formação`,
          alertLabel:
            youthAlertsCount > 0
              ? `${youthAlertsCount} ${youthAlertsCount === 1 ? 'alerta' : 'alertas'}`
              : undefined,
          icon: GraduationCap,
        },
        {
          id: 'stats',
          title: 'Ligas & Copas',
          summary: `${userRank}º na ${shortLeagueName} · ${userStanding?.points ?? 0} pts`,
          icon: BarChart3,
        },
      ],
    },
    {
      title: 'Mercado & Finanças',
      items: [
        {
          id: 'transfers',
          title: 'Contratações',
          summary: `Verba disponível: ${formatMoney(userClub.transferBudget)}`,
          icon: ShoppingBag,
        },
        {
          id: 'scouting',
          title: 'Olheiros',
          summary: `${activeScoutsCount} olheiros · ${scoutReportsCount} relatórios`,
          icon: Binoculars,
        },
        {
          id: 'finances',
          title: 'Finanças',
          summary: `Saldo em caixa: ${formatMoney(userClub.balance)}`,
          icon: DollarSign,
        },
      ],
    },
    {
      title: 'Presidência & Clube',
      items: [
        {
          id: 'hometown',
          title: 'Cidade & Dono',
          summary: `${town.cityName} (${TOWN_TIER_LABELS[town.tier]})`,
          alertLabel:
            pendingProposalsCount > 0
              ? `${pendingProposalsCount} ${pendingProposalsCount === 1 ? 'pendência' : 'pendências'}`
              : undefined,
          icon: Building2,
        },
        {
          id: 'conversations',
          title: 'Conversas',
          summary: `Técnico ${coachName} e vestiário`,
          icon: MessageSquare,
        },
        {
          id: 'news',
          title: 'Notícias',
          summary:
            unreadNewsCount > 0
              ? 'Novas manchetes na imprensa'
              : 'Imprensa esportiva em dia',
          alertLabel:
            unreadNewsCount > 0
              ? `${unreadNewsCount} ${unreadNewsCount === 1 ? 'nova' : 'novas'}`
              : undefined,
          icon: Newspaper,
        },
      ],
    },
  ];

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      {/* Primary Focus: Club Context & Next Match */}
      <section className="relative overflow-hidden bg-[#121A22] border border-white/10 rounded-2xl p-6 sm:p-7">
        <img
          src="/assets/images/stadium_night.jpg"
          alt="Estádio em dia de jogo"
          className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-15"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#121A22] via-[#121A22]/90 to-[#121A22]/75" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          {/* Left: Matchup / Club Status */}
          <div className="space-y-4 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400">
              <span className="font-semibold text-emerald-400">
                {nextFixture
                  ? `${nextFixture.competitionName || leagueName} · ${nextFixture.stageName || `Semana ${currentRound}`}`
                  : seasonFinished
                    ? `Temporada ${season} encerrada`
                    : `Semana ${currentRound}/${totalRounds} · Folga de copas`}
              </span>
              <span aria-hidden="true">·</span>
              <span>{presidentDisplay}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {userRank}º na {shortLeagueName}
              </span>
            </div>

            {nextFixture && opponentClub ? (
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5">
                <div className="flex items-center gap-3 min-w-0">
                  <ClubCrest
                    shortName={userClub.shortName}
                    primaryColor={userClub.primaryColor}
                    secondaryColor={userClub.secondaryColor}
                    size={46}
                  />
                  <div className="min-w-0">
                    <h1 className="font-display text-xl sm:text-2xl font-bold text-white truncate">
                      {userClub.name}
                    </h1>
                    <div className="text-xs text-slate-400 truncate">
                      {nextFixture.homeClubId === userClub.id
                        ? `Em casa · ${userClub.stadiumName}`
                        : `Fora · ${opponentClub.stadiumName}`}
                    </div>
                  </div>
                </div>

                <span className="font-mono text-[11px] font-bold text-slate-400 tracking-wider pl-1 sm:pl-0 shrink-0">
                  {nextFixture.isKnockout ? 'MATA-MATA · VS' : 'VS'}
                </span>

                <div className="flex items-center gap-3 min-w-0">
                  <ClubCrest
                    shortName={opponentClub.shortName}
                    primaryColor={opponentClub.primaryColor}
                    secondaryColor={opponentClub.secondaryColor}
                    size={42}
                  />
                  <div className="min-w-0">
                    <div className="font-display text-lg font-bold text-slate-100 truncate">
                      {opponentClub.name}
                    </div>
                    <div className="text-xs text-slate-400 font-mono tabular-nums">
                      {opponentClub.tactics.formation} · Rep {opponentClub.reputation}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-3.5">
                <ClubCrest
                  shortName={userClub.shortName}
                  primaryColor={userClub.primaryColor}
                  secondaryColor={userClub.secondaryColor}
                  size={48}
                />
                <div>
                  <h1 className="font-display text-xl sm:text-2xl font-bold text-white">
                    {userClub.name}
                  </h1>
                  <p className="text-sm text-slate-400 mt-0.5">
                    {seasonFinished
                      ? `Todas as ${totalRounds} semanas da temporada foram concluídas.`
                      : 'Semana sem partida do seu clube. Avance para o próximo compromisso.'}
                  </p>
                </div>
              </div>
            )}

            {lastMatch && (
              <div className="text-xs text-slate-400 font-mono tabular-nums">
                Último resultado: {clubs[lastMatch.homeClubId]?.shortName} {lastMatch.homeGoals} -{' '}
                {lastMatch.awayGoals} {clubs[lastMatch.awayClubId]?.shortName}
                {lastMatch.penaltiesScore ? ` (${lastMatch.penaltiesScore})` : ''}
              </div>
            )}
          </div>

          {/* Right: Primary Match & Calendar Controls */}
          <div className="flex flex-wrap lg:flex-col items-stretch sm:items-center lg:items-stretch gap-2.5 shrink-0 lg:min-w-[200px]">
            {nextFixture ? (
              <>
                <button
                  type="button"
                  onClick={onPlayMatch3D}
                  className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Assistir em 3D
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onSimulateRound}
                    className="flex-1 px-3.5 py-2 bg-[#19232E] hover:bg-[#22303F] border border-white/10 text-slate-200 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                    Simular
                  </button>
                  <button
                    type="button"
                    onClick={onSimulateToSeasonEnd}
                    className="flex-1 px-3.5 py-2 bg-[#19232E] hover:bg-[#22303F] border border-white/10 text-slate-300 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <FastForward className="w-3.5 h-3.5 text-amber-400" />
                    Fim Temp.
                  </button>
                </div>
              </>
            ) : !seasonFinished ? (
              <>
                <button
                  type="button"
                  onClick={onSimulateRound}
                  className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <SkipForward className="w-4 h-4" />
                  Avançar Semana
                </button>
                <button
                  type="button"
                  onClick={onSimulateToSeasonEnd}
                  className="px-3.5 py-2 bg-[#19232E] hover:bg-[#22303F] border border-white/10 text-slate-300 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FastForward className="w-3.5 h-3.5 text-amber-400" />
                  Finalizar Temporada
                </button>
              </>
            ) : null}
          </div>
        </div>
      </section>

      {/* Hub Destinations by Area */}
      <div className="space-y-7">
        {sections.map((section) => (
          <section key={section.title} className="space-y-3">
            <h2 className="font-display text-sm font-semibold text-slate-400 tracking-wide">
              {section.title}
            </h2>

            <div
              className={`grid grid-cols-1 sm:grid-cols-2 ${
                section.items.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
              } gap-3.5`}
            >
              {section.items.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    className="group text-left bg-[#121A22] hover:bg-[#16202A] border border-white/10 hover:border-emerald-500/45 rounded-xl p-5 transition-colors cursor-pointer flex flex-col justify-between gap-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="w-10 h-10 rounded-lg bg-[#0E151D] border border-white/8 flex items-center justify-center shrink-0">
                        <Icon className="w-5 h-5 text-emerald-400" />
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {item.alertLabel && (
                          <span className="text-xs font-mono font-semibold text-amber-300 tabular-nums whitespace-nowrap">
                            {item.alertLabel}
                          </span>
                        )}
                        <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-emerald-400 group-hover:translate-x-0.5 transition-all" />
                      </div>
                    </div>

                    <div className="space-y-1 min-w-0">
                      <h3 className="font-display text-base font-bold text-white truncate">
                        {item.title}
                      </h3>
                      <p className="text-xs text-slate-400 font-mono tabular-nums truncate">
                        {item.summary}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
};
