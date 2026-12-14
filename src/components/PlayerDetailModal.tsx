import React from 'react';
import { Club, GameState, Player } from '../types/game';
import { formatMoney } from '../utils/format';
import { X, ArrowLeftRight, DollarSign, MessageSquare } from 'lucide-react';
import { CharacterPortrait, CountryFlag } from './CharacterPortrait';
import { ClubCrest } from './ClubCrest';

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
}

const ATTR_LABELS: Array<{ key: keyof Player['attributes']; label: string }> = [
  { key: 'finishing', label: 'Finalização' },
  { key: 'passing', label: 'Passe' },
  { key: 'vision', label: 'Visão de Jogo' },
  { key: 'dribbling', label: 'Drible' },
  { key: 'tackling', label: 'Desarme' },
  { key: 'marking', label: 'Marcação' },
  { key: 'pace', label: 'Velocidade' },
  { key: 'stamina', label: 'Resistência' },
  { key: 'strength', label: 'Força Física' },
  { key: 'goalkeeping', label: 'Reflexos (GOL)' },
];

export const PlayerDetailModal: React.FC<PlayerDetailModalProps> = ({
  player,
  club,
  isUserPlayer,
  onClose,
  onOpenTransferModal,
  onToggleTransferList,
  onSellPlayer,
  onTalkToPlayer,
}) => {
  const s = player.seasonStats;
  const avgRating = s.ratingCount > 0 ? (s.ratingSum / s.ratingCount).toFixed(2) : '—';
  const passPct =
    s.passesAttempted > 0
      ? `${Math.round((s.passesCompleted / s.passesAttempted) * 100)}%`
      : '—';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Perfil de ${player.name}`}
    >
      <div className="w-full max-w-3xl bg-[#121A22] border border-white/14 rounded-xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-white/10 bg-[#0F161E]">
          <div className="flex items-center gap-4">
            <CharacterPortrait
              id={player.id}
              name={player.name}
              role="player"
              primaryColor={club?.primaryColor || '#10B981'}
              secondaryColor={club?.secondaryColor || '#F8FAFC'}
              size={64}
              age={player.age}
            />
            <div>
              <div className="flex items-center gap-2 text-xs text-slate-400 mb-1 flex-wrap">
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-semibold">
                  {player.position}
                </span>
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
                <span>{club ? club.name : 'Agente / Base Global'}</span>
              </div>
              <h2 className="font-display text-2xl font-bold text-white">{player.name}</h2>
              <div className="text-xs text-emerald-400 mt-1">
                Função: {player.role} · Característica: {player.trait}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-right font-mono tabular-nums">
              <div className="text-[11px] text-slate-400">OVR / POT</div>
              <div className="text-xl font-bold text-white">
                {player.overall} <span className="text-sm text-emerald-400">/ {player.potential}</span>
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
        <div className="p-6 overflow-y-auto space-y-6">
          {/* Contract & Condition strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
            <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
              <div className="text-[11px] text-slate-400 font-sans">Valor de Mercado</div>
              <div className="text-base font-bold text-emerald-400">
                {formatMoney(player.marketValue)}
              </div>
            </div>
            <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
              <div className="text-[11px] text-slate-400 font-sans">Salário Semanal</div>
              <div className="text-base font-bold text-white">
                {formatMoney(player.wage, false)}
              </div>
            </div>
            <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
              <div className="text-[11px] text-slate-400 font-sans">Contrato</div>
              <div className="text-base font-bold text-white">{player.contractYears} anos</div>
            </div>
            <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
              <div className="text-[11px] text-slate-400 font-sans">Físico / Moral</div>
              <div className="text-base font-bold text-white">
                {player.fitness}% / {player.morale}%
              </div>
            </div>
          </div>

          {/* Attributes Grid */}
          <div>
            <h3 className="text-sm font-semibold text-white mb-3">Atributos Técnicos & Físicos</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5">
              {ATTR_LABELS.map(({ key, label }) => {
                const val = player.attributes[key];
                const barColor =
                  val >= 82 ? 'bg-emerald-500' : val >= 70 ? 'bg-sky-500' : 'bg-slate-500';
                return (
                  <div key={key} className="flex items-center gap-3 text-xs">
                    <span className="w-28 text-slate-300 shrink-0">{label}</span>
                    <div className="flex-1 h-2 bg-[#0B1117] rounded-full overflow-hidden">
                      <div className={`h-full ${barColor}`} style={{ width: `${val}%` }} />
                    </div>
                    <span className="w-7 text-right font-mono font-bold text-white tabular-nums">
                      {val}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Current Season Statistics */}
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

          {/* Career History */}
          {player.careerHistory.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-white mb-2">Histórico de Temporadas</h3>
              <div className="border border-white/10 rounded-lg overflow-hidden">
                <table className="w-full text-xs text-left font-mono tabular-nums">
                  <thead className="bg-[#0B1117] text-slate-400 font-sans">
                    <tr>
                      <th className="py-2 px-3">Temp</th>
                      <th className="py-2 px-3">Clube</th>
                      <th className="py-2 px-3 text-right">Jogos</th>
                      <th className="py-2 px-3 text-right">Gols</th>
                      <th className="py-2 px-3 text-right">Ast</th>
                      <th className="py-2 px-3 text-right">Nota</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/6">
                    {player.careerHistory.map((h) => (
                      <tr key={h.season}>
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
        <div className="px-6 py-4 border-t border-white/10 bg-[#0F161E] flex flex-wrap items-center justify-end gap-3">
          {isUserPlayer ? (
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
                  {player.isTransferListed ? 'Remover da Lista de Transferências' : 'Listar para Transferência'}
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
            onOpenTransferModal && (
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
            )
          )}
        </div>
      </div>
    </div>
  );
};
