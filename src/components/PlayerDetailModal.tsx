import React, { useState } from 'react';
import {
  Club,
  GameState,
  Player,
  YouthCategoryId,
  YouthContractType,
  YouthDevelopmentTrend,
} from '../types/game';
import { formatMoney } from '../utils/format';
import {
  X,
  ArrowLeftRight,
  DollarSign,
  MessageSquare,
  ArrowUpRight,
  FileSignature,
  UserMinus,
  AlertTriangle,
  Eye,
  Binoculars,
} from 'lucide-react';
import { CharacterPortrait, CountryFlag } from './CharacterPortrait';
import { ClubCrest } from './ClubCrest';
import { isYouthAcademyPlayer } from '../engine/worldPopulationEngine';
import {
  canAssignYouthToCategory,
  getYouthObservableAssessment,
  YOUTH_CATEGORY_ORDER,
  YOUTH_CATEGORY_SPECS,
} from '../engine/youthAcademyEngine';
import { getPlayerVisibilityAssessment } from '../engine/scoutingEngine';
import {
  ATTRIBUTE_LABELS_PT,
  AttributeKey,
  formatTenScale,
  potentialToBand,
} from '../engine/playerIdentityEngine';

interface PlayerDetailModalProps {
  state?: GameState;
  player: Player;
  club: Club | null;
  isUserPlayer: boolean;
  onClose: () => void;
  onOpenTransferModal?: (player: Player) => void;
  onToggleTransferList?: (playerId: string) => void;
  onSellPlayer?: (playerId: string) => void;
  onTalkToPlayer?: (player: Player) => void;
  onToggleObservePlayer?: (playerId: string) => void;
  onRequestScoutReport?: (playerId: string) => void;
  onPromoteYouth?: (playerId: string) => void;
  onMoveYouthCategory?: (playerId: string, targetCategory: YouthCategoryId) => void;
  onReleaseYouth?: (playerId: string) => void;
  onOfferYouthContract?: (
    playerId: string,
    contractType: YouthContractType,
    years?: number,
  ) => void;
}

const ATTR_KEYS: AttributeKey[] = [
  'finishing',
  'passing',
  'vision',
  'dribbling',
  'tackling',
  'marking',
  'pace',
  'stamina',
  'strength',
  'goalkeeping',
];

const TREND_LABELS: Record<YouthDevelopmentTrend, { label: string; color: string }> = {
  surpresa: { label: 'Surpresa Positiva', color: 'text-emerald-300' },
  acelerada: { label: 'Evolução Acelerada', color: 'text-emerald-400' },
  constante: { label: 'Evolução Constante', color: 'text-sky-300' },
  lenta: { label: 'Ritmo Lento', color: 'text-slate-400' },
  estagnada: { label: 'Estagnada', color: 'text-amber-400' },
};

const CONTRACT_LABELS: Record<YouthContractType, string> = {
  formacao: 'Formação',
  profissional: 'Profissional',
};

export const PlayerDetailModal: React.FC<PlayerDetailModalProps> = ({
  state,
  player,
  club,
  isUserPlayer,
  onClose,
  onOpenTransferModal,
  onToggleTransferList,
  onSellPlayer,
  onTalkToPlayer,
  onToggleObservePlayer,
  onRequestScoutReport,
  onPromoteYouth,
  onMoveYouthCategory,
  onReleaseYouth,
  onOfferYouthContract,
}) => {
  const [confirmRelease, setConfirmRelease] = useState(false);

  const isYouth = isYouthAcademyPlayer(player);
  const youthObs = isYouth
    ? getYouthObservableAssessment(player, club, state?.season ?? 1)
    : null;
  const externalVis =
    !isYouth && state && !isUserPlayer
      ? getPlayerVisibilityAssessment(state, player)
      : null;

  const s = player.seasonStats;
  const avgRating = s.ratingCount > 0 ? (s.ratingSum / s.ratingCount).toFixed(2) : '—';
  const passPct =
    s.passesAttempted > 0
      ? `${Math.round((s.passesCompleted / s.passesAttempted) * 100)}%`
      : '—';

  const activeCompatibleCategories =
    isYouth && isUserPlayer && club?.youthAcademy
      ? YOUTH_CATEGORY_ORDER.filter(
          (cid) =>
            cid !== player.youthCategory &&
            club.youthAcademy!.categories[cid]?.active &&
            canAssignYouthToCategory(player.age, cid),
        )
      : [];

  const isObserved = Boolean(state?.observedPlayerIds?.includes(player.id));

  // Header right-side qualitative reading (never leaks raw numeric potential!)
  const headerProjectionLabel = isYouth
    ? youthObs?.estimatedPotentialBand || 'Em análise'
    : isUserPlayer
      ? potentialToBand(player.potential, player.age)
      : externalVis?.potentialBand || 'Sem relatório';

  const headerSubNote = isYouth
    ? `${player.youthCategory ? YOUTH_CATEGORY_SPECS[player.youthCategory].label : 'Base'} · Margem ±${youthObs?.uncertaintyTenScale.toFixed(1).replace('.', ',')}`
    : isUserPlayer
      ? `${player.playingProfile}`
      : externalVis?.hasAnyIntel
        ? `Leitura ${externalVis.knowledgeLevel}%`
        : 'Acione olheiro/observador';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Perfil de ${player.name}`}
    >
      <div className="w-full max-w-3xl bg-[#121A22] border border-white/14 rounded-xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 sm:px-6 py-4 sm:py-5 border-b border-white/10 bg-[#0F161E]">
          <div className="flex items-center gap-4 min-w-0">
            <CharacterPortrait
              id={player.id}
              name={player.name}
              role="player"
              primaryColor={club?.primaryColor || '#10B981'}
              secondaryColor={club?.secondaryColor || '#F8FAFC'}
              size={60}
              age={player.age}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-slate-400 mb-1 flex-wrap">
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono font-semibold">
                  {player.position}
                  {player.secondaryPositions?.length > 0
                    ? `/${player.secondaryPositions.join('/')}`
                    : ''}
                </span>
                {isYouth && player.youthCategory && (
                  <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 font-semibold">
                    {YOUTH_CATEGORY_SPECS[player.youthCategory].label}
                  </span>
                )}
                <CountryFlag country={player.nationality} size={16} />
                <span>{player.nationality}</span>
                <span>·</span>
                <span>{player.age} anos</span>
                <span>·</span>
                {club && (
                  <ClubCrest
                    shortName={club.shortName}
                    primaryColor={club.primaryColor}
                    secondaryColor={club.secondaryColor}
                    size={18}
                  />
                )}
                <span className="truncate">{club ? club.name : 'Agente / Mercado Livre'}</span>
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-white truncate">
                {player.name}
              </h2>
              <div className="text-xs text-emerald-400 mt-1">
                {isUserPlayer || isYouth || externalVis?.observedProfile
                  ? `Perfil: ${player.playingProfile} · ${player.personality.archetype}`
                  : 'Perfil de jogo aguardando relatório de observação'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                {isYouth ? 'Projeção Estimada' : 'Projeção'}
              </div>
              <div className="text-sm font-bold text-emerald-300 whitespace-nowrap">
                {headerProjectionLabel}
              </div>
              <div className="text-[11px] text-slate-400 font-mono tabular-nums whitespace-nowrap">
                {headerSubNote}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar perfil"
              className="p-2 rounded-lg bg-[#19232E] hover:bg-[#243242] text-slate-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-6">
          {/* Youth Status Alert Banner */}
          {isYouth && youthObs && (player.ageLimitWarning || youthObs.readyForPromotion) && (
            <div
              className={`rounded-lg border px-4 py-2.5 text-xs flex items-center gap-2.5 ${
                player.ageLimitWarning
                  ? 'bg-amber-950/35 border-amber-500/40 text-amber-200'
                  : 'bg-emerald-950/35 border-emerald-500/40 text-emerald-200'
              }`}
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {player.ageLimitWarning
                  ? `${youthObs.ageStatusLabel} — decida entre promover ao profissional, mover de categoria ou dispensar.`
                  : `${youthObs.readinessLabel} — comissão técnica indica que o jovem já tem condições de subir ao elenco principal.`}
              </span>
            </div>
          )}

          {/* Contract & Condition strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
            <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
              <div className="text-[11px] text-slate-400 font-sans">
                {isYouth ? 'Avaliação Patrimonial' : 'Valor de Mercado'}
              </div>
              <div className="text-base font-bold text-emerald-400">
                {formatMoney(player.marketValue)}
              </div>
            </div>
            <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
              <div className="text-[11px] text-slate-400 font-sans">
                {isYouth ? 'Bolsa / Salário Sem.' : 'Salário Semanal'}
              </div>
              <div className="text-base font-bold text-white">
                {formatMoney(player.wage, false)}
              </div>
            </div>
            <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
              <div className="text-[11px] text-slate-400 font-sans">Vínculo</div>
              <div className="text-base font-bold text-white font-sans">
                {isYouth
                  ? `${CONTRACT_LABELS[player.youthContractType ?? 'formacao']} · ${player.contractYears}a`
                  : `${player.contractYears} anos`}
              </div>
            </div>
            <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
              <div className="text-[11px] text-slate-400 font-sans">Físico / Moral</div>
              <div className="text-base font-bold text-white">
                {player.fitness}% / {player.morale}%
              </div>
            </div>
          </div>

          {/* Personality, Traits & Ambition */}
          {(isUserPlayer || isYouth || externalVis?.hasAnyIntel) && (
            <div className="bg-[#0B1117] border border-white/8 rounded-lg p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-400">
                  Personalidade:{' '}
                  <strong className="text-white">
                    {isUserPlayer || isYouth
                      ? player.personality.archetype
                      : externalVis?.knownPersonality || 'Em apuração'}
                  </strong>
                </span>
                <span className="text-slate-400">
                  Objetivo:{' '}
                  <strong className="text-slate-200">
                    {isUserPlayer || isYouth
                      ? player.ambition
                      : externalVis?.knownAmbition || 'Em apuração'}
                  </strong>
                </span>
              </div>
              <div className="text-slate-300">
                <span className="text-slate-400">Características: </span>
                {(isUserPlayer || isYouth
                  ? player.specialTraits
                  : externalVis?.knownTraits || []
                ).length > 0
                  ? (isUserPlayer || isYouth
                      ? player.specialTraits
                      : externalVis?.knownTraits || []
                    ).join(' · ')
                  : 'Nenhuma característica especial confirmada'}
              </div>
            </div>
          )}

          {/* Attributes Grid (Scale 0-10; ranges for youth & scouted externals) */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-semibold text-white">
                {isYouth
                  ? 'Qualidades Observadas pela Comissão da Base (Escala 0–10)'
                  : isUserPlayer
                    ? 'Qualidades Técnicas & Físicas (Escala 0–10)'
                    : 'Leitura de Qualidades (Escala 0–10)'}
              </h3>
              {isYouth && youthObs && (
                <span className="text-[11px] text-slate-400">
                  Leitura estimada ({youthObs.staffReliability}% confiança · sujeita a erro)
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5">
              {ATTR_KEYS.map((key) => {
                const label = ATTRIBUTE_LABELS_PT[key];
                let displayVal = '?';
                let barPct = 0;

                if (isYouth && youthObs) {
                  const est = youthObs.attributeRanges[key];
                  displayVal =
                    est.min === est.max
                      ? formatTenScale(est.min)
                      : `${formatTenScale(est.min)}–${formatTenScale(est.max)}`;
                  barPct = Math.round((est.min + est.max) / 2);
                } else if (isUserPlayer) {
                  const raw = player.attributes[key];
                  displayVal = formatTenScale(raw);
                  barPct = raw;
                } else if (externalVis) {
                  const est = externalVis.attributes[key];
                  displayVal = est.text;
                  barPct =
                    est.kind === 'exact'
                      ? est.value
                      : est.kind === 'range'
                        ? Math.round((est.min + est.max) / 2)
                        : 0;
                }

                const barColor =
                  barPct >= 80
                    ? 'bg-emerald-500'
                    : barPct >= 66
                      ? 'bg-sky-500'
                      : barPct > 0
                        ? 'bg-slate-500'
                        : 'bg-slate-800';

                return (
                  <div key={key} className="flex items-center gap-3 text-xs">
                    <span className="w-28 text-slate-300 shrink-0">{label}</span>
                    <div className="flex-1 h-2 bg-[#0B1117] rounded-full overflow-hidden">
                      <div className={`h-full ${barColor}`} style={{ width: `${barPct}%` }} />
                    </div>
                    <span className="w-16 text-right font-mono font-bold text-white tabular-nums shrink-0">
                      {displayVal}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Youth Development History by Season */}
          {player.youthDevelopmentHistory && player.youthDevelopmentHistory.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-white mb-2">
                Evolução por Temporada na Base
              </h3>
              <div className="border border-white/10 rounded-lg overflow-hidden divide-y divide-white/8">
                {player.youthDevelopmentHistory
                  .slice()
                  .reverse()
                  .map((entry) => {
                    const tMeta = TREND_LABELS[entry.trend];
                    return (
                      <div key={`${entry.season}_${entry.category}`} className="p-3 bg-[#0B1117] space-y-1 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-white">
                            T{entry.season} · {YOUTH_CATEGORY_SPECS[entry.category].label} · {entry.clubName}
                          </span>
                          <span className={`font-semibold ${tMeta.color}`}>
                            {tMeta.label} · {entry.estimatedMinutes} min
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-300">{entry.summary}</p>
                        {(entry.attributeHighlights.length > 0 ||
                          entry.positionChange ||
                          entry.traitDeveloped) && (
                          <div className="text-[11px] font-mono text-sky-300 flex flex-wrap gap-x-3 gap-y-0.5">
                            {entry.attributeHighlights.length > 0 && (
                              <span>{entry.attributeHighlights.join(' · ')}</span>
                            )}
                            {entry.positionChange && (
                              <span className="text-emerald-300 font-sans">
                                Nova posição: {entry.positionChange.from} → {entry.positionChange.to}
                              </span>
                            )}
                            {entry.traitDeveloped && (
                              <span className="text-amber-300 font-sans">
                                Traço desenvolvido: {entry.traitDeveloped}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* Current Season Statistics (for senior players or anyone with senior matches) */}
          {(!isYouth || s.matches > 0) && (
            <div>
              <h3 className="text-sm font-semibold text-white mb-3">
                Estatísticas na Temporada Atual
              </h3>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 text-center font-mono tabular-nums">
                <div className="bg-[#0B1117] border border-white/8 rounded-lg p-2.5">
                  <div className="text-[11px] text-slate-400 font-sans">Jogos</div>
                  <div className="text-sm font-bold text-white">{s.matches}</div>
                </div>
                <div className="bg-[#0B1117] border border-white/8 rounded-lg p-2.5">
                  <div className="text-[11px] text-slate-400 font-sans">Gols</div>
                  <div className="text-sm font-bold text-emerald-400">{s.goals}</div>
                </div>
                <div className="bg-[#0B1117] border border-white/8 rounded-lg p-2.5">
                  <div className="text-[11px] text-slate-400 font-sans">Assistências</div>
                  <div className="text-sm font-bold text-sky-400">{s.assists}</div>
                </div>
                <div className="bg-[#0B1117] border border-white/8 rounded-lg p-2.5">
                  <div className="text-[11px] text-slate-400 font-sans">xG / xA</div>
                  <div className="text-sm font-bold text-white">
                    {s.xg.toFixed(1)} / {s.xa.toFixed(1)}
                  </div>
                </div>
                <div className="bg-[#0B1117] border border-white/8 rounded-lg p-2.5">
                  <div className="text-[11px] text-slate-400 font-sans">% Passe</div>
                  <div className="text-sm font-bold text-white">{passPct}</div>
                </div>
                <div className="bg-[#0B1117] border border-white/8 rounded-lg p-2.5">
                  <div className="text-[11px] text-slate-400 font-sans">Nota Média</div>
                  <div className="text-sm font-bold text-amber-400">{avgRating}</div>
                </div>
              </div>
            </div>
          )}

          {/* Career History */}
          {player.careerHistory.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-white mb-2">Histórico de Carreira</h3>
              <div className="border border-white/10 rounded-lg overflow-hidden">
                <table className="w-full text-xs text-left font-mono tabular-nums">
                  <thead className="bg-[#0B1117] text-slate-400 font-sans">
                    <tr>
                      <th className="py-2 px-3">Temp</th>
                      <th className="py-2 px-3">Clube / Categoria</th>
                      <th className="py-2 px-3 text-right">Jogos</th>
                      <th className="py-2 px-3 text-right">Gols</th>
                      <th className="py-2 px-3 text-right">Ast</th>
                      <th className="py-2 px-3 text-right">Nota</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/6">
                    {player.careerHistory.map((h, idx) => (
                      <tr key={`${h.season}_${idx}`}>
                        <td className="py-2 px-3">T{h.season}</td>
                        <td className="py-2 px-3 font-sans">{h.clubName}</td>
                        <td className="py-2 px-3 text-right">{h.matches}</td>
                        <td className="py-2 px-3 text-right text-emerald-400">{h.goals}</td>
                        <td className="py-2 px-3 text-right">{h.assists}</td>
                        <td className="py-2 px-3 text-right text-amber-400">{h.avgRating}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 sm:px-6 py-4 border-t border-white/10 bg-[#0F161E] flex flex-wrap items-center justify-end gap-2.5">
          {isUserPlayer && isYouth ? (
            <>
              {onMoveYouthCategory && activeCompatibleCategories.length > 0 && (
                <select
                  value=""
                  aria-label="Transferir jovem de categoria"
                  onChange={(e) => {
                    const target = e.target.value as YouthCategoryId;
                    if (target) onMoveYouthCategory(player.id, target);
                  }}
                  className="px-3 py-2 text-xs font-semibold rounded-lg bg-[#19232E] border border-white/12 text-slate-200 cursor-pointer"
                >
                  <option value="">Mudar Categoria...</option>
                  {activeCompatibleCategories.map((cid) => (
                    <option key={cid} value={cid}>
                      Mover para {YOUTH_CATEGORY_SPECS[cid].label}
                    </option>
                  ))}
                </select>
              )}

              {onOfferYouthContract &&
                (player.youthContractType !== 'profissional' || player.contractYears <= 2) && (
                  <button
                    type="button"
                    onClick={() =>
                      onOfferYouthContract(
                        player.id,
                        player.age >= 16 ? 'profissional' : 'formacao',
                        player.age >= 16 ? 4 : 3,
                      )
                    }
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#19232E] hover:bg-[#233140] border border-white/10 text-sky-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileSignature className="w-3.5 h-3.5" />
                    {player.youthContractType === 'profissional'
                      ? 'Renovar Contrato (+4a)'
                      : player.age >= 16
                        ? 'Assinar Contrato Profissional'
                        : 'Renovar Vínculo de Formação'}
                  </button>
                )}

              {onReleaseYouth &&
                (confirmRelease ? (
                  <button
                    type="button"
                    onClick={() => {
                      onReleaseYouth(player.id);
                      onClose();
                    }}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
                  >
                    Confirmar Dispensa ({player.age >= 17 ? 'Vai ao mercado livre' : 'Deixa a base'})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRelease(true)}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#19232E] hover:bg-rose-950/60 border border-white/10 text-slate-300 hover:text-rose-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserMinus className="w-3.5 h-3.5" />
                    Dispensar
                  </button>
                ))}

              {onPromoteYouth && player.age >= 15 && (
                <button
                  type="button"
                  onClick={() => {
                    onPromoteYouth(player.id);
                    onClose();
                  }}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  Promover ao Profissional
                </button>
              )}
            </>
          ) : isUserPlayer ? (
            <>
              {onTalkToPlayer && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onTalkToPlayer(player);
                  }}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Conversar no Gabinete
                </button>
              )}
              {onToggleTransferList && (
                <button
                  type="button"
                  onClick={() => onToggleTransferList(player.id)}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#19232E] hover:bg-[#233140] border border-white/10 text-slate-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  {player.isTransferListed
                    ? 'Remover da Lista de Transferências'
                    : 'Listar para Transferência'}
                </button>
              )}
              {onSellPlayer && (
                <button
                  type="button"
                  onClick={() => {
                    onSellPlayer(player.id);
                    onClose();
                  }}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-500 text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <DollarSign className="w-3.5 h-3.5" />
                  Vender por {formatMoney(Math.round(player.marketValue * 0.95))}
                </button>
              )}
            </>
          ) : (
            <>
              {onToggleObservePlayer && (
                <button
                  type="button"
                  onClick={() => onToggleObservePlayer(player.id)}
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#19232E] hover:bg-[#233140] border border-white/10 text-sky-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  {isObserved ? 'Parar Observação' : 'Designar Observador'}
                </button>
              )}
              {onRequestScoutReport && (
                <button
                  type="button"
                  onClick={() => onRequestScoutReport(player.id)}
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#19232E] hover:bg-[#233140] border border-white/10 text-emerald-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <Binoculars className="w-3.5 h-3.5" />
                  Relatório de Olheiro (R$ 60 mil)
                </button>
              )}
              {onOpenTransferModal && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTransferModal(player);
                  }}
                  className="px-5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  Apresentar Proposta de Contratação
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
