import React, { useEffect, useMemo, useState } from 'react';
import { Club, League } from '../types/game';
import { ClubCrest } from './ClubCrest';
import { formatMoney } from '../utils/format';
import { ArrowLeft, Play, Search, X } from 'lucide-react';

interface RealClubPickerModalProps {
  leagues: League[];
  clubs: Record<string, Club>;
  ownerName?: string;
  onBack?: () => void;
  onClose: () => void;
  onStartCareer: (clubId: string) => void;
}

export const RealClubPickerModal: React.FC<RealClubPickerModalProps> = ({
  leagues,
  clubs,
  ownerName,
  onBack,
  onClose,
  onStartCareer,
}) => {
  const [selectedLeagueId, setSelectedLeagueId] = useState<string>(leagues[0]?.id || 'br_a');
  const [selectedClubId, setSelectedClubId] = useState<string>('flamengo');
  const [searchTerm, setSearchTerm] = useState<string>('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const leagueClubs = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return Object.values(clubs).filter((c) => {
      if (c.leagueId !== selectedLeagueId) return false;
      if (!query) return true;
      return (
        c.name.toLowerCase().includes(query) ||
        c.city.toLowerCase().includes(query) ||
        c.shortName.toLowerCase().includes(query)
      );
    });
  }, [clubs, selectedLeagueId, searchTerm]);

  useEffect(() => {
    const firstInLeague = Object.values(clubs).find((c) => c.leagueId === selectedLeagueId);
    if (firstInLeague && clubs[selectedClubId]?.leagueId !== selectedLeagueId) {
      setSelectedClubId(firstInLeague.id);
    }
  }, [selectedLeagueId, clubs, selectedClubId]);

  const selectedClub = clubs[selectedClubId] || leagueClubs[0];
  const selectedLeague = leagues.find((l) => l.id === selectedLeagueId);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/50 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="real-club-picker-title"
        className="w-full max-w-5xl max-h-[92vh] bg-[#F8FAFC] text-slate-900 rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Window Header */}
        <div className="flex items-center justify-between gap-4 px-5 sm:px-6 py-4 bg-white border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack || onClose}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {onBack ? 'Alterar Nome' : 'Voltar'}
            </button>
            <div className="min-w-0">
              <h2
                id="real-club-picker-title"
                className="font-display text-lg sm:text-xl font-bold text-slate-900 truncate"
              >
                Passo 2 de 2 · Escolher Clube Real
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {ownerName
                  ? `CEO ${ownerName} · Selecione a liga e o clube que deseja presidir`
                  : 'Selecione uma liga e escolha o clube que deseja presidir'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de escolha de clube"
            className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-900 flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Window Body */}
        <div className="overflow-y-auto p-5 sm:p-6 space-y-5">
          {/* League Tabs & Search */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Ligas disponíveis">
              {leagues.map((lg) => {
                const isActive = selectedLeagueId === lg.id;
                return (
                  <button
                    key={lg.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => {
                      setSelectedLeagueId(lg.id);
                      setSearchTerm('');
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {lg.name}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full md:w-56 shrink-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filtrar clube ou cidade..."
                aria-label="Filtrar clube ou cidade"
                className="w-full bg-white border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          {/* Club Grid & Dossier */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
            <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[420px] overflow-y-auto pr-1">
              {leagueClubs.length === 0 ? (
                <div className="sm:col-span-2 bg-white border border-slate-200 rounded-xl p-6 text-center text-sm text-slate-500">
                  Nenhum clube encontrado nesta liga para "{searchTerm}".
                </div>
              ) : (
                leagueClubs.map((club) => {
                  const active = club.id === selectedClub?.id;
                  return (
                    <button
                      key={club.id}
                      type="button"
                      onClick={() => setSelectedClubId(club.id)}
                      className={`text-left p-3.5 rounded-xl border transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                        active
                          ? 'bg-emerald-50/90 border-emerald-600 ring-1 ring-emerald-600/20'
                          : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <ClubCrest
                          shortName={club.shortName}
                          primaryColor={club.primaryColor}
                          secondaryColor={club.secondaryColor}
                          size={38}
                        />
                        <div className="min-w-0">
                          <div className="font-display font-bold text-sm text-slate-900 truncate">
                            {club.name}
                          </div>
                          <div className="text-xs text-slate-500 truncate">
                            {club.city}{club.stateCode ? ` (${club.stateCode})` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className="text-[10px] text-slate-500">Rep</div>
                        <div className="text-sm font-bold text-emerald-700">{club.reputation}</div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {selectedClub && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-5">
                <div>
                  <div className="flex items-center gap-3 pb-4 border-b border-slate-200 mb-4">
                    <ClubCrest
                      shortName={selectedClub.shortName}
                      primaryColor={selectedClub.primaryColor}
                      secondaryColor={selectedClub.secondaryColor}
                      size={52}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-emerald-700 truncate">
                        {selectedLeague?.name}
                      </div>
                      <h3 className="font-display text-lg font-bold text-slate-900 truncate">
                        {selectedClub.name}
                      </h3>
                      <div className="text-xs text-slate-500 truncate">
                        {selectedClub.city} · {selectedClub.stadiumName}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5 text-xs font-mono tabular-nums">
                    <div className="flex justify-between py-1.5 border-b border-slate-100">
                      <span className="text-slate-600 font-sans">Verba de Compras</span>
                      <span className="font-bold text-emerald-700">
                        {formatMoney(selectedClub.transferBudget)}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-100">
                      <span className="text-slate-600 font-sans">Saldo em Caixa</span>
                      <span className="font-bold text-slate-900">
                        {formatMoney(selectedClub.balance)}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-100">
                      <span className="text-slate-600 font-sans">Capacidade do Estádio</span>
                      <span className="font-bold text-slate-900">
                        {selectedClub.stadiumCapacity.toLocaleString('pt-BR')}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <span className="text-slate-600 font-sans">Formação Padrão</span>
                      <span className="font-bold text-slate-800">{selectedClub.tactics.formation}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  data-start="true"
                  onClick={() => onStartCareer(selectedClub.id)}
                  className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Assumir {selectedClub.shortName}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
