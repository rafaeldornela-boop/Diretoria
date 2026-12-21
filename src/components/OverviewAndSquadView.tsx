import React, { useMemo } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  Club,
  ClubEmployee,
  ClubStaffCoach,
  Fixture,
  LeagueStanding,
  NewsArticle,
  Player,
  TownState,
} from '../types/game';
import { ClubCrest } from './ClubCrest';
import { CharacterPortrait } from './CharacterPortrait';
import { MedicalAlertChip, MedicalConditionBadge } from './PlayerMedicalUI';
import {
  buildPlayerMedicalView,
  extractRecentRoundMinutesMap,
  type PlayerMedicalView,
} from '../utils/medicalDisplay';
import { TOWN_TIER_LABELS } from '../engine/hometownEngine';
import {
  formatTenScale,
  getTopAttributeHighlights,
} from '../engine/playerIdentityEngine';
import { formatMoney } from '../utils/format';
import { ArrowUpRight, Building2, FastForward, MessageSquare, Newspaper, Play, SkipForward, Trophy, Users } from 'lucide-react';

interface OverviewAndSquadViewProps {
  season: number;
  currentRound: number;
  totalRounds: number;
  userClub: Club;
  leagueName: string;
  squad: Player[];
  loanedOutPlayers?: Player[];
  nextFixture: Fixture | null;
  opponentClub: Club | null;
  lastMatch: Fixture | null;
  clubs: Record<string, Club>;
  leagueStandings: LeagueStanding[];
  town: TownState;
  ownerName: string;
  coachName: string;
  coach?: ClubStaffCoach | null;
  fitnessCoach?: ClubEmployee | null;
  doctor?: ClubEmployee | null;
  physio?: ClubEmployee | null;
  fixtures?: Fixture[];
  worldSeed?: number;
  pendingProposalsCount: number;
  delegateCoach: boolean;
  newsFeed: NewsArticle[];
  onPlayMatch: () => void;
  onSimulateRound: () => void;
  onSimulateToSeasonEnd: () => void;
  onOpenHometown: () => void;
  onOpenConversations: () => void;
  onOpenNews: () => void;
  onTalkToPlayer: (player: Player) => void;
  onInspectPlayer: (player: Player) => void;
}

export const OverviewAndSquadView: React.FC<OverviewAndSquadViewProps> = ({
  season,
  currentRound,
  totalRounds,
  userClub,
  leagueName,
  squad,
  loanedOutPlayers = [],
  nextFixture,
  opponentClub,
  lastMatch,
  clubs,
  leagueStandings,
  town,
  ownerName,
  coachName,
  coach = null,
  fitnessCoach = null,
  doctor = null,
  physio = null,
  fixtures,
  worldSeed,
  pendingProposalsCount,
  delegateCoach,
  newsFeed,
  onPlayMatch,
  onSimulateRound,
  onSimulateToSeasonEnd,
  onOpenHometown,
  onOpenConversations,
  onOpenNews,
  onTalkToPlayer,
  onInspectPlayer,
}) => {
  const userRank = leagueStandings.findIndex((s) => s.clubId === userClub.id) + 1;
  const userStanding = leagueStandings.find((s) => s.clubId === userClub.id);
  const starterSet = new Set(userClub.tactics.starterIds);
  const seasonFinished = currentRound > totalRounds;

  const sortedSquad = [...squad].sort((a, b) => {
    const aStart = starterSet.has(a.id) ? 1 : 0;
    const bStart = starterSet.has(b.id) ? 1 : 0;
    if (aStart !== bStart) return bStart - aStart;
    return b.overall - a.overall;
  });

  const medicalViews = useMemo(() => {
    const recentMinutes = extractRecentRoundMinutesMap({
      lastMatchResult: lastMatch,
      fixtures,
      clubId: userClub.id,
      season,
      currentRound,
    });
    const healthParkLevel = town?.projects?.healthPark ?? 0;
    const trainingLevel = userClub.facilities?.training ?? 2;
    const map = new Map<string, PlayerMedicalView>();
    for (const p of squad) {
      map.set(
        p.id,
        buildPlayerMedicalView({
          player: p,
          clubId: userClub.id,
          season,
          round: currentRound,
          trainingLevel,
          healthParkLevel,
          fitnessCoach,
          doctor,
          physio,
          coach,
          recentMatchMinutes: recentMinutes[p.id] ?? 0,
          worldSeed,
        }),
      );
    }
    return map;
  }, [squad, userClub.id, userClub.facilities?.training, season, currentRound, town?.projects?.healthPark, fitnessCoach, doctor, physio, coach, lastMatch, fixtures, worldSeed]);

  return (
    <div className="space-y-6">
      {/* President & Club Executive Quick Strip */}
      <div className="bg-[#121A22] border border-emerald-500/25 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="font-bold text-emerald-400 flex items-center gap-1.5">
            <Building2 className="w-4 h-4" />
            {/^(presidente|ceo)$/i.test(ownerName.trim()) ? 'CEO' : `CEO ${ownerName}`} · {town.cityName}{town.stateCode ? `, ${town.stateCode}` : ''} ({TOWN_TIER_LABELS[town.tier]})
          </span>
          <span className="text-slate-600">|</span>
          <span className="text-slate-300">
            Técnico: <strong className="text-white">{coachName}</strong> ({delegateCoach ? 'Escalação Autônoma' : 'Intervenção Direta'})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenConversations}
            className="px-3.5 py-1.5 rounded-lg bg-[#19232E] hover:bg-[#22303F] border border-white/10 text-slate-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
          >
            <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
            Gabinete & Conversas
          </button>
          <button
            type="button"
            onClick={onOpenHometown}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
          >
            <span>Mesa do CEO</span>
            {pendingProposalsCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-300 font-mono tabular-nums">
                {pendingProposalsCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Top 3-Card Summary Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Next Match Hero Card */}
        <div className="relative overflow-hidden lg:col-span-6 bg-[#121A22] border border-white/10 rounded-xl p-5 flex flex-col justify-between">
          <img
            src={`${import.meta.env.BASE_URL}assets/images/stadium_night.jpg`}
            alt="Estádio em dia de jogo"
            className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-20"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#121A22] via-[#121A22]/85 to-[#121A22]/65" />
          <div className="relative z-10">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 mb-4">
              <span className="font-semibold text-emerald-400">
                {nextFixture
                  ? `${nextFixture.competitionName || leagueName} · ${nextFixture.stageName || `Semana ${currentRound}`}`
                  : seasonFinished
                    ? `Temporada ${season} Encerrada`
                    : `Semana ${currentRound}/${totalRounds} · Folga de Copas`}
              </span>
              <span>
                {nextFixture
                  ? nextFixture.homeClubId === userClub.id
                    ? `Em Casa · ${userClub.stadiumName}`
                    : `Fora · ${opponentClub?.stadiumName || ''}`
                  : `Temp. ${season} · Sem. ${Math.min(currentRound, totalRounds)}/${totalRounds}`}
              </span>
            </div>

            {nextFixture && opponentClub ? (
              <div className="flex items-center justify-between gap-4 py-2">
                <div className="flex items-center gap-3 min-w-0">
                  <ClubCrest
                    shortName={userClub.shortName}
                    primaryColor={userClub.primaryColor}
                    secondaryColor={userClub.secondaryColor}
                    size={48}
                  />
                  <div className="min-w-0">
                    <div className="font-display font-bold text-lg text-white truncate">
                      {userClub.name}
                    </div>
                    <div className="text-xs text-slate-400">
                      {userClub.tactics.formation} · {userRank}º na {leagueName.replace('Brasileirão ', '')}
                    </div>
                  </div>
                </div>

                <div className="font-mono text-sm font-bold text-slate-400 px-2 shrink-0">
                  {nextFixture.isKnockout ? 'MATA-MATA' : 'VS'}
                </div>

                <div className="flex items-center gap-3 text-right min-w-0">
                  <div className="min-w-0">
                    <div className="font-display font-bold text-lg text-white truncate">
                      {opponentClub.name}
                    </div>
                    <div className="text-xs text-slate-400">
                      {opponentClub.tactics.formation} · Rep {opponentClub.reputation}
                    </div>
                  </div>
                  <ClubCrest
                    shortName={opponentClub.shortName}
                    primaryColor={opponentClub.primaryColor}
                    secondaryColor={opponentClub.secondaryColor}
                    size={48}
                  />
                </div>
              </div>
            ) : seasonFinished ? (
              <div className="py-4 text-sm text-emerald-400 font-semibold">
                Todas as 32 semanas da temporada foram concluídas! Abra o relatório final.
              </div>
            ) : (
              <div className="py-4 space-y-1">
                <div className="text-sm text-amber-300 font-semibold">
                  Semana de Mata-Mata sem jogo do {userClub.shortName}
                </div>
                <p className="text-xs text-slate-400">
                  Outros clubes disputam fases eliminatórias das copas nesta semana. Avance a semana para seguir ao próximo confronto do {userClub.name}.
                </p>
              </div>
            )}
          </div>

          <div className="pt-4 mt-4 border-t border-white/10 flex flex-wrap items-center gap-2.5">
            {nextFixture ? (
              <>
                <button
                  type="button"
                  onClick={onPlayMatch}
                  className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Jogar Partida
                </button>
                <button
                  type="button"
                  onClick={onSimulateRound}
                  className="px-3.5 py-2.5 bg-[#19232E] hover:bg-[#22303F] border border-white/10 text-slate-200 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                  Simular Rodada
                </button>
              </>
            ) : !seasonFinished ? (
              <button
                type="button"
                onClick={onSimulateRound}
                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <SkipForward className="w-4 h-4" />
                Avançar Semana
              </button>
            ) : null}

            <button
              type="button"
              onClick={onSimulateToSeasonEnd}
              className="px-3.5 py-2.5 bg-[#19232E] hover:bg-[#22303F] border border-white/10 text-slate-300 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap ml-auto"
            >
              <FastForward className="w-3.5 h-3.5 text-amber-400" />
              Finalizar Temporada
            </button>
          </div>
        </div>

        {/* League Position Mini-Table */}
        <div className="lg:col-span-3 bg-[#121A22] border border-white/10 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-bold text-white flex items-center gap-1.5 truncate">
                <Trophy className="w-4 h-4 text-emerald-400 shrink-0" />
                {leagueName.replace('Brasileirão ', '')}
              </h2>
              <span className="font-mono text-xs font-bold text-emerald-400 tabular-nums shrink-0">
                {userStanding?.points || 0} pts ({userRank}º)
              </span>
            </div>

            <div className="space-y-1.5 text-xs">
              {leagueStandings.slice(0, 5).map((st, idx) => {
                const c = clubs[st.clubId];
                const isMe = st.clubId === userClub.id;
                return (
                  <div
                    key={st.clubId}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg ${
                      isMe ? 'bg-emerald-950/50 text-emerald-300 font-semibold' : 'text-slate-300'
                    }`}
                  >
                    <span className="truncate">
                      {idx + 1}. {c?.name}
                    </span>
                    <span className="font-mono tabular-nums font-bold">{st.points}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {lastMatch && (
            <div className="pt-3 mt-3 border-t border-white/8 text-[11px] text-slate-400 font-mono tabular-nums">
              Último: {clubs[lastMatch.homeClubId]?.shortName} {lastMatch.homeGoals} -{' '}
              {lastMatch.awayGoals} {clubs[lastMatch.awayClubId]?.shortName}
              {lastMatch.penaltiesScore ? ` (${lastMatch.penaltiesScore})` : ''}
            </div>
          )}
        </div>

        {/* Club Snapshot KPIs */}
        <div className="lg:col-span-3 bg-[#121A22] border border-white/10 rounded-xl p-5 flex flex-col justify-between font-mono tabular-nums">
          <h2 className="font-display text-sm font-bold text-white font-sans mb-3">
            Resumo Financeiro & Elenco
          </h2>
          <div className="space-y-2.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-400 font-sans">Saldo em Caixa</span>
              <span className="font-bold text-white">{formatMoney(userClub.balance)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400 font-sans">Verba de Compras</span>
              <span className="font-bold text-emerald-400">{formatMoney(userClub.transferBudget)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400 font-sans">Tamanho do Elenco</span>
              <span className="font-bold text-white">{squad.length} atletas</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400 font-sans">Média de Idade</span>
              <span className="font-bold text-sky-400">
                {(
                  squad.reduce((acc, p) => acc + p.age, 0) / Math.max(1, squad.length)
                )
                  .toFixed(1)
                  .replace('.', ',')}{' '}
                anos
              </span>
            </div>
          </div>
          <div className="pt-3 mt-3 border-t border-white/8 text-[11px] text-slate-400 font-sans">
            Estádio: {userClub.stadiumName} ({userClub.stadiumCapacity.toLocaleString('pt-BR')})
          </div>
        </div>
      </div>

      {/* Latest Sports Headlines Strip */}
      {newsFeed.length > 0 && (
        <section className="bg-[#121A22] border border-white/10 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-white flex items-center gap-2">
              <Newspaper className="w-4 h-4 text-emerald-400" />
              Últimas Manchetes Esportivas
            </h2>
            <button
              type="button"
              onClick={onOpenNews}
              className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
            >
              Abrir Jornal Completo
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <MotionConfig reducedMotion="user">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 relative">
              <AnimatePresence mode="popLayout" initial={false}>
                {newsFeed.slice(0, 3).map((item, idx) => {
                  const catLabel =
                    item.category === 'desempenho'
                      ? 'Desempenho'
                      : item.category === 'mercado'
                        ? 'Mercado'
                        : 'Diretoria';
                  const catColor =
                    item.category === 'desempenho'
                      ? 'text-emerald-400'
                      : item.category === 'mercado'
                        ? 'text-sky-400'
                        : 'text-amber-400';
                  return (
                    <motion.button
                      key={item.id}
                      layout="position"
                      type="button"
                      initial={{ opacity: 0, y: -12, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.97 }}
                      transition={{
                        duration: 0.28,
                        delay: idx * 0.03,
                        ease: [0.16, 1, 0.3, 1],
                      }}
                      onClick={onOpenNews}
                      className="text-left bg-[#0E151D] hover:bg-[#16202B] border border-white/8 hover:border-emerald-500/35 rounded-lg p-3.5 transition-colors cursor-pointer flex flex-col justify-between gap-2"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className={`font-semibold ${catColor}`}>
                            {catLabel} · {item.outlet}
                          </span>
                          {!item.read && (
                            <span className="text-emerald-400 font-bold">Nova</span>
                          )}
                        </div>
                        <div className="text-xs font-bold text-white leading-snug line-clamp-2">
                          {item.headline}
                        </div>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {item.dayLabel}
                      </div>
                    </motion.button>
                  );
                })}
              </AnimatePresence>
            </div>
          </MotionConfig>
        </section>
      )}

      {/* Squad Roster Data Grid */}
      <div className="bg-[#121A22] border border-white/10 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-400" />
            Elenco Principal — {userClub.name}
          </h2>
          <span className="text-xs text-slate-400">
            Clique em um atleta para abrir dossiê completo e opções de venda
          </span>
        </div>

        {/* Mobile Squad Cards */}
        <div className="sm:hidden divide-y divide-white/8">
          {sortedSquad.map((p) => {
            const isStarter = starterSet.has(p.id);
            const avg =
              p.seasonStats.ratingCount > 0
                ? (p.seasonStats.ratingSum / p.seasonStats.ratingCount).toFixed(1).replace('.', ',')
                : '—';
            const topQuals = getTopAttributeHighlights(p, 1);
            const isLoanedIn = p.activeLoan?.loanClubId === userClub.id;
            const medView = medicalViews.get(p.id)!;
            return (
              <div
                key={p.id}
                className={`p-3.5 space-y-2.5 ${medView.hasUnavailableInjury ? 'bg-rose-500/5' : ''}`}
              >
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onInspectPlayer(p)}
                    className="flex items-center gap-3 min-w-0 text-left cursor-pointer flex-1"
                  >
                    <CharacterPortrait
                      id={p.id}
                      name={p.name}
                      role="player"
                      primaryColor={userClub.primaryColor}
                      secondaryColor={userClub.secondaryColor}
                      size={44}
                      age={p.age}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded bg-white/8 text-[10px] font-mono font-bold text-slate-200">
                          {p.position}
                        </span>
                        <span className="text-sm font-bold text-white truncate">{p.name}</span>
                        {isLoanedIn && (
                          <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] font-semibold text-sky-300 shrink-0">
                            Emprestado
                          </span>
                        )}
                        <MedicalAlertChip view={medView} surface="dark" compact />
                      </div>
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        <span className={isStarter ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
                          {isStarter ? 'Titular' : 'Reserva'}
                        </span>{' '}
                        · {p.age}a · {p.playingProfile}
                      </div>
                    </div>
                  </button>

                  <div className="text-right font-mono tabular-nums shrink-0">
                    <div className="text-sm font-bold text-sky-300">
                      {topQuals[0] ? `${topQuals[0].label.split(' ')[0]} ${formatTenScale(topQuals[0].value)}` : '—'}
                    </div>
                    <div className="text-[10px] text-amber-400">Nota {avg}</div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                  <div className="flex items-center gap-3 text-slate-300 flex-wrap">
                    <MedicalConditionBadge view={medView} surface="dark" />
                    <span>G {p.seasonStats.goals}</span>
                    <span>A {p.seasonStats.assists}</span>
                    <span className="text-emerald-400">{formatMoney(p.marketValue)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onTalkToPlayer(p)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#19232E] border border-white/10 text-emerald-300 text-[11px] font-sans font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <MessageSquare className="w-3 h-3" />
                    Conversar
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="hidden sm:block overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#0B1117] text-slate-400 border-b border-white/10">
              <tr>
                <th className="py-2.5 px-4 font-semibold">Jogador</th>
                <th className="py-2.5 px-2.5 font-semibold">Status</th>
                <th className="py-2.5 px-2.5 font-semibold">Pos</th>
                <th className="py-2.5 px-2.5 font-semibold">Perfil & Qualidades (0–10)</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Idade</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Condição</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">G / A</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Nota</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Valor</th>
                <th className="py-2.5 px-4 font-semibold text-right">Gabinete</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6 font-mono tabular-nums">
              {sortedSquad.map((p) => {
                const isStarter = starterSet.has(p.id);
                const avg =
                  p.seasonStats.ratingCount > 0
                    ? (p.seasonStats.ratingSum / p.seasonStats.ratingCount).toFixed(1).replace('.', ',')
                    : '—';
                const topQuals = getTopAttributeHighlights(p, 2);
                const isLoanedIn = p.activeLoan?.loanClubId === userClub.id;
                const medView = medicalViews.get(p.id)!;
                return (
                  <tr
                    key={p.id}
                    className={`transition-colors ${
                      medView.hasUnavailableInjury
                        ? 'bg-rose-500/8 hover:bg-rose-500/12'
                        : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <td className="py-2.5 px-4 font-sans">
                      <button
                        type="button"
                        onClick={() => onInspectPlayer(p)}
                        className="text-left hover:text-emerald-400 cursor-pointer"
                      >
                        <div className="font-semibold text-white flex items-center gap-1.5 flex-wrap">
                          <span>{p.name}</span>
                          {isLoanedIn && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] font-semibold text-sky-300">
                              Emprestado ({p.activeLoan?.originClubName})
                            </span>
                          )}
                          <MedicalAlertChip view={medView} surface="dark" compact />
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {p.nationality} · {p.specialTraits?.[0] || p.trait}
                        </div>
                      </button>
                    </td>
                    <td className="py-2.5 px-2.5 font-sans">
                      <span
                        className={
                          isStarter
                            ? 'text-emerald-400 font-semibold'
                            : 'text-slate-400'
                        }
                      >
                        {isStarter ? 'Titular' : 'Reserva'}
                      </span>
                    </td>
                    <td className="py-2.5 px-2.5 text-slate-300 font-semibold">
                      {p.position}
                      {p.secondaryPositions?.[0] && (
                        <span className="text-[10px] text-slate-500 ml-0.5">
                          /{p.secondaryPositions[0]}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 font-sans">
                      <div className="text-slate-100 font-medium">{p.playingProfile}</div>
                      <div className="text-[11px] font-mono tabular-nums text-sky-300">
                        {topQuals
                          .map((q) => `${q.label.split(' ')[0]} ${formatTenScale(q.value)}`)
                          .join(' · ')}
                      </div>
                    </td>
                    <td className="py-2.5 px-2.5 text-right">{p.age}</td>
                    <td className="py-2.5 px-2.5 text-right">
                      <MedicalConditionBadge view={medView} surface="dark" className="text-[11px]" />
                    </td>
                    <td className="py-2.5 px-2.5 text-right">
                      {p.seasonStats.goals} / {p.seasonStats.assists}
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-amber-400">{avg}</td>
                    <td className="py-2.5 px-2.5 text-right text-slate-200">
                      {formatMoney(p.marketValue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-sans">
                      <button
                        type="button"
                        onClick={() => onTalkToPlayer(p)}
                        aria-label={`Conversar com ${p.name}`}
                        className="px-2.5 py-1 rounded-md bg-[#19232E] hover:bg-emerald-600/25 border border-white/10 hover:border-emerald-500/40 text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                      >
                        <MessageSquare className="w-3 h-3" />
                        Conversar
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {loanedOutPlayers && loanedOutPlayers.length > 0 && (
        <div className="bg-[#121A22] border border-sky-500/25 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-white flex items-center gap-2">
              Atletas Emprestados pelo Clube ({loanedOutPlayers.length})
            </h2>
            <span className="text-xs text-slate-400">
              Retorno automático garantido preservando histórico e evolução
            </span>
          </div>
          <div className="divide-y divide-white/8">
            {loanedOutPlayers.map((lp) => {
              const loan = lp.activeLoan;
              return (
                <div
                  key={lp.id}
                  className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-white/[0.02]"
                >
                  <button
                    type="button"
                    onClick={() => onInspectPlayer(lp)}
                    className="text-left hover:text-sky-300 cursor-pointer"
                  >
                    <div className="font-semibold text-white">
                      {lp.name}{' '}
                      <span className="font-mono text-[11px] text-slate-400">
                        ({lp.position} · {lp.age}a)
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Cedido ao <span className="text-sky-300 font-semibold">{loan?.loanClubName || 'Clube'}</span> · Retorna fim da T{loan?.endSeason ?? season}
                    </div>
                  </button>
                  <div className="font-mono tabular-nums text-right">
                    <div className="text-emerald-300 font-semibold">
                      {Math.round((loan?.wageSharePct ?? 0.65) * 100)}% do salário coberto
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Jogos na T{season}: {lp.seasonStats.matches}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
