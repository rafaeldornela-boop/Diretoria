import React, { useMemo, useState } from 'react';
import {
  Club,
  ClubEmployee,
  ClubStaffCoach,
  DressingRoomState,
  Fixture,
  Player,
} from '../types/game';
import { CharacterPortrait } from './CharacterPortrait';
import { MedicalAlertChip, MedicalConditionBadge } from './PlayerMedicalUI';
import {
  buildPlayerMedicalView,
  extractRecentRoundMinutesMap,
  type PlayerMedicalView,
} from '../utils/medicalDisplay';
import {
  formatTenScale,
  getTopAttributeHighlights,
} from '../engine/playerIdentityEngine';
import { LOAN_TYPE_LABELS } from '../engine/loanEngine';
import { formatMoney } from '../utils/format';
import { MessageSquare, Search, Users } from 'lucide-react';

interface SquadViewProps {
  season: number;
  currentRound?: number;
  userClub: Club;
  squad: Player[];
  loanedOutPlayers?: Player[];
  dressingRoom?: DressingRoomState;
  playersMap?: Record<string, Player>;
  coach?: ClubStaffCoach | null;
  fitnessCoach?: ClubEmployee | null;
  doctor?: ClubEmployee | null;
  physio?: ClubEmployee | null;
  healthParkLevel?: number;
  lastMatchResult?: Fixture | null;
  fixtures?: Fixture[];
  worldSeed?: number;
  onTalkToPlayer: (player: Player) => void;
  onInspectPlayer: (player: Player) => void;
}

type PositionFilter = 'ALL' | 'GOL' | 'DEF' | 'MEI' | 'ATA';

function matchesPositionGroup(pos: Player['position'], filter: PositionFilter): boolean {
  if (filter === 'ALL') return true;
  if (filter === 'GOL') return pos === 'GOL';
  if (filter === 'DEF') return pos === 'ZAG' || pos === 'LD' || pos === 'LE';
  if (filter === 'MEI') return pos === 'VOL' || pos === 'MC' || pos === 'MEI';
  return pos === 'PE' || pos === 'PD' || pos === 'ATA';
}

export const SquadView: React.FC<SquadViewProps> = ({
  season,
  currentRound = 1,
  userClub,
  squad,
  loanedOutPlayers = [],
  dressingRoom,
  playersMap,
  coach = null,
  fitnessCoach = null,
  doctor = null,
  physio = null,
  healthParkLevel = 0,
  lastMatchResult = null,
  fixtures,
  worldSeed,
  onTalkToPlayer,
  onInspectPlayer,
}) => {
  const [posFilter, setPosFilter] = useState<PositionFilter>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');

  const starterSet = useMemo(
    () => new Set(userClub.tactics.starterIds),
    [userClub.tactics.starterIds],
  );

  const medicalViews = useMemo(() => {
    const recentMinutes = extractRecentRoundMinutesMap({
      lastMatchResult,
      fixtures,
      clubId: userClub.id,
      season,
      currentRound,
    });
    const map = new Map<string, PlayerMedicalView>();
    for (const p of squad) {
      map.set(
        p.id,
        buildPlayerMedicalView({
          player: p,
          clubId: userClub.id,
          season,
          round: currentRound,
          trainingLevel: userClub.facilities?.training ?? 2,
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
  }, [squad, userClub, season, currentRound, healthParkLevel, fitnessCoach, doctor, physio, coach, lastMatchResult, fixtures, worldSeed]);

  const avgAge = useMemo(() => {
    if (squad.length === 0) return '—';
    const sum = squad.reduce((acc, p) => acc + p.age, 0);
    return (sum / squad.length).toFixed(1).replace('.', ',');
  }, [squad]);

  const filteredSquad = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return [...squad]
      .filter((p) => {
        if (!matchesPositionGroup(p.position, posFilter)) return false;
        if (!query) return true;
        return (
          p.name.toLowerCase().includes(query) ||
          p.position.toLowerCase().includes(query) ||
          p.playingProfile.toLowerCase().includes(query)
        );
      })
      .sort((a, b) => {
        const aStart = starterSet.has(a.id) ? 1 : 0;
        const bStart = starterSet.has(b.id) ? 1 : 0;
        if (aStart !== bStart) return bStart - aStart;
        return b.overall - a.overall;
      });
  }, [squad, posFilter, searchTerm, starterSet]);

  const filterButtons: Array<{ id: PositionFilter; label: string }> = [
    { id: 'ALL', label: 'Todos' },
    { id: 'GOL', label: 'Goleiros' },
    { id: 'DEF', label: 'Defesa' },
    { id: 'MEI', label: 'Meio-Campo' },
    { id: 'ATA', label: 'Ataque' },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header & Summary */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <Users className="w-6 h-6 text-emerald-700 shrink-0" />
            Elenco Principal · {userClub.name}
          </h1>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {squad.length} atletas · Média de idade {avgAge} anos
          </p>
        </div>

        {/* Filter & Search Bar */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 bg-white border border-[#E2E8E5] rounded-lg">
            {filterButtons.map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setPosFilter(btn.id)}
                className={`px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  posFilter === btn.id
                    ? 'bg-[#0F764A] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          <div className="relative sm:w-52">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar atleta..."
              aria-label="Buscar atleta no elenco"
              className="w-full bg-white border border-[#E2E8E5] rounded-lg pl-8 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Dressing Room Atmosphere Summary */}
      {dressingRoom && (
        <div className="bg-white border border-[#E2E8E5] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-900">
                Vestiário: {dressingRoom.cohesionLabel}
              </span>
              {dressingRoom.captainId && playersMap?.[dressingRoom.captainId] && (
                <span className="text-[11px] text-emerald-700 font-medium">
                  · Capitão: {playersMap[dressingRoom.captainId].name}
                </span>
              )}
              {dressingRoom.relations.some((r) => r.type === 'conflito') && (
                <span className="text-[11px] text-rose-700 font-semibold">
                  · Atrito ativo pede mediação
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500">{dressingRoom.recentSummary}</p>
          </div>
          {dressingRoom.affinityGroups.length > 0 && (
            <div className="text-[11px] text-slate-500">
              Grupos: {dressingRoom.affinityGroups.map((g) => g.name).join(' · ')}
            </div>
          )}
        </div>
      )}

      {/* Squad Roster Data Grid */}
      <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E2E8E5] flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-800 font-mono tabular-nums">
            Exibindo {filteredSquad.length} de {squad.length} atletas
          </span>
          <span className="text-xs text-slate-500">
            Clique em um atleta para abrir o dossiê completo
          </span>
        </div>

        {filteredSquad.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Nenhum atleta encontrado com os filtros atuais.
          </div>
        ) : (
          <>
            {/* Mobile Squad Cards */}
            <div className="sm:hidden divide-y divide-[#EDF2EF]">
              {filteredSquad.map((p) => {
                const isStarter = starterSet.has(p.id);
                const avg =
                  p.seasonStats.ratingCount > 0
                    ? (p.seasonStats.ratingSum / p.seasonStats.ratingCount)
                        .toFixed(1)
                        .replace('.', ',')
                    : '—';
                const topQuals = getTopAttributeHighlights(p, 1);
                const isLoanedIn = p.activeLoan?.loanClubId === userClub.id;
                const medView = medicalViews.get(p.id);
                return (
                  <div
                    key={p.id}
                    className={`p-3.5 space-y-2.5 ${
                      medView?.hasUnavailableInjury ? 'bg-rose-50/40' : ''
                    }`}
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
                            <span className="font-mono text-[11px] font-bold text-slate-700">
                              {p.position}
                            </span>
                            <span className="text-sm font-bold text-slate-900 truncate">{p.name}</span>
                            {isLoanedIn && (
                              <span className="text-[11px] font-semibold text-sky-700 shrink-0">
                                · Emprestado
                              </span>
                            )}
                            {p.contract?.promiseTracker.transferRequested ? (
                              <span className="text-[11px] font-semibold text-rose-700 shrink-0">
                                · Pediu saída
                              </span>
                            ) : p.contract?.promiseTracker.status === 'descumprida' ? (
                              <span className="text-[11px] font-semibold text-amber-700 shrink-0">
                                · Promessa quebrada
                              </span>
                            ) : p.contract?.promiseTracker.status === 'em_risco' ? (
                              <span className="text-[11px] font-semibold text-amber-700 shrink-0">
                                · Função em risco
                              </span>
                            ) : null}
                            {medView && <MedicalAlertChip view={medView} surface="light" />}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            <span
                              className={
                                isStarter ? 'text-emerald-700 font-semibold' : 'text-slate-500'
                              }
                            >
                              {isStarter ? 'Titular' : 'Reserva'}
                            </span>{' '}
                            · {p.age}a · {p.playingProfile}
                          </div>
                        </div>
                      </button>

                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className="text-sm font-bold text-sky-700">
                          {topQuals[0]
                            ? `${topQuals[0].label.split(' ')[0]} ${formatTenScale(topQuals[0].value)}`
                            : '—'}
                        </div>
                        <div className="text-[10px] text-amber-700">Nota {avg}</div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                      <div className="flex items-center gap-3 text-slate-700 flex-wrap">
                        <span>
                          {medView ? (
                            <MedicalConditionBadge view={medView} surface="light" />
                          ) : (
                            '—'
                          )}
                        </span>
                        <span>G {p.seasonStats.goals}</span>
                        <span>A {p.seasonStats.assists}</span>
                        <span className="text-emerald-700">{formatMoney(p.marketValue)}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onTalkToPlayer(p)}
                        className="px-3 min-h-[40px] rounded-lg bg-[#EDF2EF] hover:bg-[#E2EBE6] border border-[#E2E8E5] text-emerald-700 text-xs font-sans font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        Conversar
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F4F7F5] text-slate-500 border-b border-[#E2E8E5]">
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
                <tbody className="divide-y divide-[#EDF2EF] font-mono tabular-nums">
                  {filteredSquad.map((p) => {
                    const isStarter = starterSet.has(p.id);
                    const avg =
                      p.seasonStats.ratingCount > 0
                        ? (p.seasonStats.ratingSum / p.seasonStats.ratingCount)
                            .toFixed(1)
                            .replace('.', ',')
                        : '—';
                    const topQuals = getTopAttributeHighlights(p, 2);
                    const isLoanedIn = p.activeLoan?.loanClubId === userClub.id;
                    const medView = medicalViews.get(p.id);
                    return (
                      <tr
                        key={p.id}
                        className={`transition-colors ${
                          medView?.hasUnavailableInjury
                            ? 'bg-rose-50/40 hover:bg-rose-50/70'
                            : 'hover:bg-[#F8FAF9]'
                        }`}
                      >
                        <td className="py-2.5 px-4 font-sans">
                          <button
                            type="button"
                            onClick={() => onInspectPlayer(p)}
                            className="text-left hover:text-emerald-700 cursor-pointer"
                          >
                            <div className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                              <span>{p.name}</span>
                              {isLoanedIn && (
                                <span className="text-[11px] font-medium text-sky-700">
                                  · Emprestado ({p.activeLoan?.originClubName}
                                  {p.activeLoan?.type === 'opcao_compra'
                                    ? ` · Opção ${formatMoney(p.activeLoan.buyFee ?? 0)}`
                                    : p.activeLoan?.type === 'obrigacao_compra'
                                      ? ` · Obrigação ${formatMoney(p.activeLoan.buyFee ?? 0)}`
                                      : ''}
                                  )
                                </span>
                              )}
                              {p.contract?.promiseTracker.transferRequested ? (
                                <span className="text-[11px] font-semibold text-rose-700">
                                  · Pediu saída
                                </span>
                              ) : p.contract?.promiseTracker.status === 'descumprida' ? (
                                <span className="text-[11px] font-semibold text-amber-700">
                                  · Promessa quebrada
                                </span>
                              ) : p.contract?.promiseTracker.status === 'em_risco' ? (
                                <span className="text-[11px] font-semibold text-amber-700">
                                  · Função em risco
                                </span>
                              ) : null}
                              {medView && <MedicalAlertChip view={medView} surface="light" />}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {p.nationality} ·{' '}
                              {p.behavior?.currentSituationTag || p.specialTraits?.[0] || p.trait}
                            </div>
                          </button>
                        </td>
                        <td className="py-2.5 px-2.5 font-sans">
                          <span
                            className={
                              isStarter ? 'text-emerald-700 font-semibold' : 'text-slate-500'
                            }
                          >
                            {isStarter ? 'Titular' : 'Reserva'}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 text-slate-700 font-semibold">
                          {p.position}
                          {p.secondaryPositions?.[0] && (
                            <span className="text-[10px] text-slate-500 ml-0.5">
                              /{p.secondaryPositions[0]}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 font-sans">
                          <div className="text-slate-900 font-medium">{p.playingProfile}</div>
                          <div className="text-[11px] font-mono tabular-nums text-sky-700">
                            {topQuals
                              .map((q) => `${q.label.split(' ')[0]} ${formatTenScale(q.value)}`)
                              .join(' · ')}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-right">{p.age}</td>
                        <td className="py-2.5 px-2.5 text-right">
                          {medView ? (
                            <MedicalConditionBadge view={medView} surface="light" className="text-[11px]" />
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 text-right">
                          {p.seasonStats.goals} / {p.seasonStats.assists}
                        </td>
                        <td className="py-2.5 px-2.5 text-right text-amber-700">{avg}</td>
                        <td className="py-2.5 px-2.5 text-right text-slate-800">
                          {formatMoney(p.marketValue)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-sans">
                          <button
                            type="button"
                            onClick={() => onTalkToPlayer(p)}
                            aria-label={`Conversar com ${p.name}`}
                            className="px-2.5 py-1 rounded-md bg-[#EDF2EF] hover:bg-[#0F764A] border border-[#E2E8E5] hover:border-[#0F764A] text-emerald-700 hover:text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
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
          </>
        )}
      </div>

      {/* Loaned-Out Players */}
      {loanedOutPlayers.length > 0 && (
        <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8E5] flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-slate-900">
              Atletas Emprestados pelo Clube ({loanedOutPlayers.length})
            </h2>
            <span className="text-xs text-slate-500">
              Retorno automático ao fim do contrato preservando histórico e evolução
            </span>
          </div>
          <div className="divide-y divide-[#EDF2EF]">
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
                    className="text-left hover:text-sky-700 cursor-pointer"
                  >
                    <div className="font-semibold text-slate-900">
                      {lp.name}{' '}
                      <span className="font-mono text-[11px] text-slate-500">
                        ({lp.position} · {lp.age}a)
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Cedido ao <span className="text-sky-700 font-semibold">{loan?.loanClubName || 'Clube'}</span> ·{' '}
                      {LOAN_TYPE_LABELS[loan?.type || 'simples']}
                      {(loan?.buyFee ?? 0) > 0 ? ` (${formatMoney(loan!.buyFee!)})` : ''} · Fim T{loan?.endSeason ?? season}
                    </div>
                  </button>
                  <div className="font-mono tabular-nums text-right">
                    <div className="text-emerald-700 font-semibold">
                      {Math.round((loan?.wageSharePct ?? 0.65) * 100)}% do salário coberto
                    </div>
                    <div className="text-[11px] text-slate-500">
                      No empréstimo: {loan?.matchesPlayed ?? lp.seasonStats.matches}J ·{' '}
                      {loan?.goalsDuringLoan ?? lp.seasonStats.goals}G ·{' '}
                      {loan?.assistsDuringLoan ?? lp.seasonStats.assists}A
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
