import React, { useMemo, useState } from 'react';
import {
  Club,
  GameState,
  League,
  Player,
  PlayingProfile,
  Position,
} from '../types/game';
import { formatMoney } from '../utils/format';
import { getPlayerVisibilityAssessment } from '../engine/scoutingEngine';
import { PROXIMITY_SIGNAL_LABELS } from '../engine/negotiationEngine';
import {
  describeLoanObligationProgress,
  LOAN_TYPE_LABELS,
} from '../engine/loanEngine';
import { isUnattachedYouth, isYouthAcademyPlayer } from '../engine/worldPopulationEngine';
import { ArrowLeftRight, Binoculars, Eye, Handshake, Search } from 'lucide-react';

interface TransfersViewProps {
  state: GameState;
  leagues: League[];
  clubs: Record<string, Club>;
  players: Record<string, Player>;
  userClub: Club;
  onInspectPlayer: (player: Player) => void;
  onNegotiatePlayer: (player: Player) => void;
  onCancelNegotiation?: (playerId: string) => void;
  onToggleObservePlayer: (playerId: string) => void;
  onRequestScoutReport: (playerId: string) => void;
  onExerciseLoanOption?: (playerId: string) => void;
  onDeclineLoanOption?: (playerId: string) => void;
}

const POSITIONS: Array<'ALL' | Position> = [
  'ALL',
  'GOL',
  'ZAG',
  'LD',
  'LE',
  'VOL',
  'MC',
  'MEI',
  'PD',
  'PE',
  'ATA',
];

const PROFILES: Array<'ALL' | PlayingProfile> = [
  'ALL',
  'Goleiro Líbero',
  'Goleiro Clássico',
  'Zagueiro Destruidor',
  'Zagueiro Construtor',
  'Zagueiro de Antecipação',
  'Lateral Ofensivo',
  'Lateral Defensivo',
  'Volante Marcador',
  'Volante Construtor',
  'Box-to-Box',
  'Armador',
  'Ponta Driblador',
  'Ponta Velocista',
  'Centroavante de Referência',
  'Atacante Móvel',
  'Finalizador',
];

export const TransfersView: React.FC<TransfersViewProps> = ({
  state,
  leagues,
  clubs,
  players,
  userClub,
  onInspectPlayer,
  onNegotiatePlayer,
  onCancelNegotiation,
  onToggleObservePlayer,
  onRequestScoutReport,
  onExerciseLoanOption,
  onDeclineLoanOption,
}) => {
  const [search, setSearch] = useState('');
  const [leagueFilter, setLeagueFilter] = useState<string>('ALL');
  const [posFilter, setPosFilter] = useState<'ALL' | Position>('ALL');
  const [profileFilter, setProfileFilter] = useState<'ALL' | PlayingProfile>('ALL');
  const [intelFilter, setIntelFilter] = useState<'ALL' | 'SCOUTED' | 'OBSERVED'>('ALL');
  const [maxAge, setMaxAge] = useState<number>(36);
  const [onlyListed, setOnlyListed] = useState<boolean>(false);

  const scoutedIds = useMemo(
    () => new Set(state.scoutReports.map((r) => r.playerId)),
    [state.scoutReports],
  );
  const observedIds = useMemo(
    () => new Set(state.observedPlayerIds || []),
    [state.observedPlayerIds],
  );

  const filteredPlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.values(players)
      .filter((p) => {
        if (p.careerStatus === 'retired') return false;
        if (isUnattachedYouth(p)) return false;
        if (isYouthAcademyPlayer(p) && p.age < 17) return false;
        if (p.clubId === userClub.id) return false;
        if (onlyListed && !p.isTransferListed) return false;
        if (posFilter !== 'ALL' && p.position !== posFilter && !p.secondaryPositions?.includes(posFilter)) {
          return false;
        }
        if (p.age > maxAge) return false;
        if (intelFilter === 'SCOUTED' && !scoutedIds.has(p.id) && !state.observerReports?.[p.id]) {
          return false;
        }
        if (intelFilter === 'OBSERVED' && !observedIds.has(p.id)) {
          return false;
        }
        if (profileFilter !== 'ALL') {
          // Only filter by profile when the player is scouted/observed OR match profile transparently
          const hasIntel = scoutedIds.has(p.id) || Boolean(state.observerReports?.[p.id]);
          if (!hasIntel || p.playingProfile !== profileFilter) return false;
        }
        if (leagueFilter === 'FREE') {
          if (p.clubId !== null) return false;
        } else if (leagueFilter !== 'ALL') {
          const c = p.clubId ? clubs[p.clubId] : null;
          if (!c || c.leagueId !== leagueFilter) return false;
        }
        if (q) {
          const clubName = p.clubId ? clubs[p.clubId]?.name.toLowerCase() || '' : '';
          if (
            !p.name.toLowerCase().includes(q) &&
            !p.nationality.toLowerCase().includes(q) &&
            !clubName.includes(q)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        // Prioritize scouted/observed targets, then market value (no raw OVR spreadsheet sorting!)
        const aIntel = observedIds.has(a.id) ? 2 : scoutedIds.has(a.id) ? 1 : 0;
        const bIntel = observedIds.has(b.id) ? 2 : scoutedIds.has(b.id) ? 1 : 0;
        if (aIntel !== bIntel) return bIntel - aIntel;
        return b.marketValue - a.marketValue;
      })
      .slice(0, 60);
  }, [
    players,
    userClub.id,
    onlyListed,
    posFilter,
    maxAge,
    intelFilter,
    profileFilter,
    leagueFilter,
    search,
    clubs,
    scoutedIds,
    observedIds,
    state.observerReports,
  ]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">
            Mercado Global de Transferências
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Atletas sem relatório exibem apenas dados públicos de mercado. Envie olheiros ou o observador individual para descobrir perfil, qualidades (0–10) e comportamento.
          </p>
        </div>

        <div className="bg-[#121A22] border border-white/10 rounded-lg px-4 py-2 font-mono tabular-nums text-xs">
          <span className="text-slate-400 font-sans mr-2">Orçamento Disponível:</span>
          <span className="font-bold text-emerald-400">
            {formatMoney(userClub.transferBudget)}
          </span>
        </div>
      </div>

      {/* Active Negotiations Strip */}
      {(() => {
        const activeSessions = Object.values(state.negotiations?.sessions || {}).filter(
          (s) =>
            (s.stage === 'clube' || s.stage === 'pessoal') &&
            players[s.playerId] &&
            players[s.playerId].clubId !== userClub.id,
        );
        if (activeSessions.length === 0) return null;
        return (
          <div className="bg-[#121A22] border border-emerald-500/30 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold text-white flex items-center gap-2">
                <Handshake className="w-4 h-4 text-emerald-400" />
                Negociações em Andamento ({activeSessions.length})
              </h2>
              <span className="text-[11px] text-slate-400">
                Retome de onde parou sem perder o avanço entre clubes
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {activeSessions.map((sess) => {
                const target = players[sess.playerId];
                const seller = sess.sellingClubId ? clubs[sess.sellingClubId] : null;
                const sig =
                  sess.stage === 'clube'
                    ? PROXIMITY_SIGNAL_LABELS[sess.clubSignal]
                    : PROXIMITY_SIGNAL_LABELS[sess.personalSignal];
                return (
                  <div
                    key={sess.id}
                    className="bg-[#0B1117] border border-white/10 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-white truncate">
                        {target.name} ({target.position}) ·{' '}
                        <span className="text-slate-400 font-normal">
                          {sess.stage === 'clube'
                            ? `Fase 1: ${seller?.shortName || 'Clube'}`
                            : sess.isFreeAgent
                              ? 'Agente Livre · Contrato'
                              : 'Fase 2: Jogador & Agente'}
                        </span>
                      </div>
                      <div className="text-[11px] text-emerald-300 truncate mt-0.5">
                        {sig.label}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onCancelNegotiation && (
                        <button
                          type="button"
                          onClick={() => onCancelNegotiation(target.id)}
                          className="px-2.5 py-1.5 rounded-md bg-[#19232E] hover:bg-red-950/60 text-slate-300 hover:text-red-200 text-[11px] font-semibold cursor-pointer"
                        >
                          Encerrar
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onNegotiatePlayer(target)}
                        className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Retomar
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Active Loans & Upcoming Buy Option / Obligation Deadlines */}
      {(() => {
        const userLoans = Object.values(players).filter(
          (p) =>
            p.careerStatus !== 'retired' &&
            p.activeLoan &&
            (p.activeLoan.loanClubId === userClub.id || p.activeLoan.originClubId === userClub.id),
        );
        if (userLoans.length === 0) return null;
        return (
          <div className="bg-[#121A22] border border-sky-500/30 rounded-xl p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-bold text-white flex items-center gap-2">
                <ArrowLeftRight className="w-4 h-4 text-sky-400" />
                Empréstimos Ativos & Prazos ({userLoans.length})
              </h2>
              <span className="text-[11px] text-slate-400">
                Acompanhe cláusulas de compra, metas e retornos automáticos
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {userLoans.map((p) => {
                const loan = p.activeLoan!;
                const isIncoming = loan.loanClubId === userClub.id;
                const loanType = loan.type || 'simples';
                const canDecideOption =
                  isIncoming &&
                  loanType === 'opcao_compra' &&
                  (loan.optionDecision ?? 'pendente') === 'pendente' &&
                  (state.season < (loan.optionDeadlineSeason ?? loan.endSeason) ||
                    (state.season === (loan.optionDeadlineSeason ?? loan.endSeason) &&
                      state.currentRound <= (loan.optionDeadlineRound ?? state.totalRounds)));
                const obProgress =
                  loanType === 'obrigacao_compra' ? describeLoanObligationProgress(loan) : null;

                return (
                  <div
                    key={p.id}
                    className="bg-[#0B1117] border border-white/10 rounded-lg px-3.5 py-3 flex flex-col justify-between gap-2.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onInspectPlayer(p)}
                        className="text-left min-w-0 cursor-pointer hover:text-sky-300"
                      >
                        <div className="font-semibold text-white truncate">
                          {p.name} ({p.position}) ·{' '}
                          <span className={isIncoming ? 'text-sky-300' : 'text-amber-300'}>
                            {isIncoming
                              ? `Recebido (${loan.originClubName})`
                              : `Cedido (${loan.loanClubName})`}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {LOAN_TYPE_LABELS[loanType]} · Fim T{loan.endSeason} ·{' '}
                          {Math.round(loan.wageSharePct * 100)}% sal. destino ·{' '}
                          {loan.matchesPlayed ?? 0}J / {loan.goalsDuringLoan ?? 0}G /{' '}
                          {loan.assistsDuringLoan ?? 0}A
                        </div>
                      </button>
                      {(loan.buyFee ?? 0) > 0 && (
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <div className="text-[11px] font-bold text-amber-300">
                            {formatMoney(loan.buyFee!)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {loanType === 'opcao_compra'
                              ? `Prazo R${loan.optionDeadlineRound ?? state.totalRounds}/T${loan.optionDeadlineSeason ?? loan.endSeason}`
                              : 'Obrigação'}
                          </div>
                        </div>
                      )}
                    </div>

                    {obProgress && (
                      <div className="text-[11px] text-amber-200 bg-amber-950/30 border border-amber-500/25 rounded px-2.5 py-1.5">
                        {obProgress.label}
                      </div>
                    )}

                    {loanType === 'opcao_compra' && loan.optionDecision === 'recusada' && (
                      <div className="text-[11px] text-slate-400">
                        Opção recusada — retorno automático ao fim da T{loan.endSeason}.
                      </div>
                    )}

                    {loanType === 'opcao_compra' && loan.optionDecision === 'expirada' && (
                      <div className="text-[11px] text-slate-400">
                        Prazo da opção expirado — retorno automático ao fim da T{loan.endSeason}.
                      </div>
                    )}

                    {canDecideOption && (onExerciseLoanOption || onDeclineLoanOption) && (
                      <div className="flex items-center justify-end gap-2 pt-1">
                        {onDeclineLoanOption && (
                          <button
                            type="button"
                            onClick={() => onDeclineLoanOption(p.id)}
                            className="px-2.5 py-1.5 rounded-md bg-[#19232E] hover:bg-red-950/60 text-slate-300 hover:text-red-200 text-[11px] font-semibold cursor-pointer"
                          >
                            Recusar Opção
                          </button>
                        )}
                        {onExerciseLoanOption && (
                          <button
                            type="button"
                            onClick={() => onExerciseLoanOption(p.id)}
                            className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Exercer Compra ({formatMoney(loan.buyFee ?? 0)})
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Filters Bar */}
      <div className="bg-[#121A22] border border-white/10 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-center">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar jogador, país ou clube..."
            aria-label="Buscar jogador no mercado"
            className="w-full bg-[#0B1117] border border-white/12 rounded-lg pl-8 pr-3 py-2 text-xs text-white placeholder:text-slate-500"
          />
        </div>

        <select
          value={leagueFilter}
          onChange={(e) => setLeagueFilter(e.target.value)}
          aria-label="Filtrar por liga"
          className="bg-[#0B1117] border border-white/12 rounded-lg px-3 py-2 text-xs text-white"
        >
          <option value="ALL">Todas as Ligas Mundiais</option>
          <option value="FREE">Jovens Promessas / Livres</option>
          {leagues.map((lg) => (
            <option key={lg.id} value={lg.id}>
              {lg.name} ({lg.country})
            </option>
          ))}
        </select>

        <select
          value={posFilter}
          onChange={(e) => setPosFilter(e.target.value as 'ALL' | Position)}
          aria-label="Filtrar por posição"
          className="bg-[#0B1117] border border-white/12 rounded-lg px-3 py-2 text-xs text-white"
        >
          {POSITIONS.map((p) => (
            <option key={p} value={p}>
              {p === 'ALL' ? 'Todas as Posições' : `Posição: ${p}`}
            </option>
          ))}
        </select>

        <select
          value={profileFilter}
          onChange={(e) => setProfileFilter(e.target.value as 'ALL' | PlayingProfile)}
          aria-label="Filtrar por perfil de jogo observado"
          className="bg-[#0B1117] border border-white/12 rounded-lg px-3 py-2 text-xs text-white"
        >
          {PROFILES.map((pr) => (
            <option key={pr} value={pr}>
              {pr === 'ALL' ? 'Todos os Perfis' : pr}
            </option>
          ))}
        </select>

        <select
          value={intelFilter}
          onChange={(e) => setIntelFilter(e.target.value as 'ALL' | 'SCOUTED' | 'OBSERVED')}
          aria-label="Filtrar por status de observação"
          className="bg-[#0B1117] border border-white/12 rounded-lg px-3 py-2 text-xs text-white"
        >
          <option value="ALL">Qualquer Leitura</option>
          <option value="SCOUTED">Com Relatório</option>
          <option value="OBSERVED">Em Observação Individual</option>
        </select>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <label htmlFor="max-age-filter">Idade máx: {maxAge}</label>
            <label className="inline-flex items-center gap-1 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyListed}
                onChange={(e) => setOnlyListed(e.target.checked)}
                className="accent-emerald-500"
              />
              À venda
            </label>
          </div>
          <input
            id="max-age-filter"
            type="range"
            min={18}
            max={38}
            value={maxAge}
            onChange={(e) => setMaxAge(Number(e.target.value))}
            className="w-full accent-emerald-500"
          />
        </div>
      </div>

      {/* Results Table (No raw OVR / POT spreadsheet) */}
      <div className="bg-[#121A22] border border-white/10 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#0B1117] text-slate-400 border-b border-white/10">
              <tr>
                <th className="py-3 px-4 font-semibold">Jogador</th>
                <th className="py-3 px-3 font-semibold">Posição</th>
                <th className="py-3 px-3 font-semibold">Perfil & Leitura (0–10)</th>
                <th className="py-3 px-3 font-semibold">Projeção</th>
                <th className="py-3 px-3 font-semibold">Clube Atual</th>
                <th className="py-3 px-3 font-semibold text-right">Idade</th>
                <th className="py-3 px-3 font-semibold text-right">Valor</th>
                <th className="py-3 px-4 font-semibold text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6">
              {filteredPlayers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-400">
                    Nenhum atleta encontrado para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                filteredPlayers.map((p) => {
                  const c = p.clubId ? clubs[p.clubId] : null;
                  const vis = getPlayerVisibilityAssessment(state, p);
                  const isObserved = observedIds.has(p.id);
                  return (
                    <tr key={p.id} className="hover:bg-white/[0.03] transition-colors">
                      <td className="py-2.5 px-4">
                        <button
                          type="button"
                          onClick={() => onInspectPlayer(p)}
                          className="text-left hover:text-emerald-400 cursor-pointer"
                        >
                          <div className="font-semibold text-white">{p.name}</div>
                          <div className="text-[11px] text-slate-400">
                            {p.nationality}
                            {vis.knownTraits[0] ? ` · ${vis.knownTraits[0]}` : ''}
                          </div>
                        </button>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-300">
                        <span className="font-semibold text-white">{p.position}</span>
                        {p.secondaryPositions?.length > 0 && (
                          <span className="text-[11px] text-slate-500 ml-1">
                            /{p.secondaryPositions[0]}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 min-w-[230px]">
                        {vis.hasAnyIntel ? (
                          <div>
                            <div className="text-slate-100 font-medium">
                              {vis.observedProfile ?? 'Perfil em análise'}{' '}
                              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                · {vis.knowledgeLevel}%
                              </span>
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-sky-300 leading-snug">
                              {vis.highlightSummary}
                            </div>
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-500">
                            Sem relatório técnico
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {vis.potentialBand ? (
                          <span className="text-emerald-300 font-semibold">
                            {vis.potentialBand}
                          </span>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-300">
                        {c ? c.name : 'Mercado / Livre'}
                        {p.isTransferListed && c && (
                          <span className="ml-1.5 text-[11px] text-amber-400">· À venda</span>
                        )}
                        {p.activeLoan && (
                          <span className="ml-1.5 text-[11px] text-sky-400">· Emprestado</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                        {p.age}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200">
                        {formatMoney(p.marketValue)}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onToggleObservePlayer(p.id)}
                            title={isObserved ? 'Parar acompanhamento individual' : 'Designar Observador Individual'}
                            className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                              isObserved
                                ? 'bg-sky-600/20 border-sky-500/50 text-sky-300'
                                : 'bg-[#0B1117] border-white/10 text-slate-300 hover:text-white'
                            }`}
                          >
                            <Eye className="w-3 h-3" />
                            {isObserved ? 'Observando' : 'Observar'}
                          </button>
                          {!vis.scoutReport && (
                            <button
                              type="button"
                              onClick={() => onRequestScoutReport(p.id)}
                              title="Enviar olheiro (R$ 60 mil)"
                              className="p-1.5 rounded-lg bg-[#19232E] hover:bg-[#233140] border border-white/10 text-emerald-400 cursor-pointer"
                              aria-label={`Enviar olheiro para ${p.name}`}
                            >
                              <Binoculars className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={Boolean(p.activeLoan)}
                            onClick={() => onNegotiatePlayer(p)}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap ${
                              p.activeLoan
                                ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                                : state.negotiations?.sessions?.[p.id]?.stage === 'pessoal' ||
                                    state.negotiations?.sessions?.[p.id]?.stage === 'clube'
                                  ? 'bg-amber-600 hover:bg-amber-500 text-white cursor-pointer'
                                  : 'bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer'
                            }`}
                          >
                            {p.activeLoan
                              ? 'Emprestado'
                              : state.negotiations?.sessions?.[p.id]?.stage === 'pessoal' ||
                                  state.negotiations?.sessions?.[p.id]?.stage === 'clube'
                                ? 'Retomar'
                                : 'Negociar'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
