import React, { useEffect, useState } from 'react';
import { Club, CustomClubOptions, League } from '../types/game';
import { BRAZILIAN_CITIES_PRESETS } from '../data/brazilianClubsData';
import { ClubCrest } from './ClubCrest';
import { formatMoney } from '../utils/format';
import { Building2, Play, RotateCcw, Sparkles, Trophy, Users } from 'lucide-react';

interface TitleScreenProps {
  leagues: League[];
  clubs: Record<string, Club>;
  hasSavedCareer: boolean;
  onStartCareer: (clubId: string) => void;
  onStartCustomHometown: (options: CustomClubOptions) => void;
  onContinueCareer: () => void;
}

const COLOR_PRESETS = [
  { name: 'Esmeralda', primary: '#10B981', secondary: '#F8FAFC' },
  { name: 'Rubro-Negro', primary: '#DC2626', secondary: '#111827' },
  { name: 'Celeste', primary: '#0284C7', secondary: '#FFFFFF' },
  { name: 'Ouro & Preto', primary: '#EAB308', secondary: '#111827' },
  { name: 'Roxo Real', primary: '#7C3AED', secondary: '#F8FAFC' },
  { name: 'Laranja Sol', primary: '#EA580C', secondary: '#111827' },
];

export const TitleScreen: React.FC<TitleScreenProps> = ({
  leagues,
  clubs,
  hasSavedCareer,
  onStartCareer,
  onStartCustomHometown,
  onContinueCareer,
}) => {
  const [mode, setMode] = useState<'hometown' | 'real'>('hometown');
  const [selectedLeagueId, setSelectedLeagueId] = useState<string>('br_a');
  const [selectedClubId, setSelectedClubId] = useState<string>('flamengo');

  // Custom Hometown FC state
  const [selectedPresetIdx, setSelectedPresetIdx] = useState<number>(0);
  const defaultCity = BRAZILIAN_CITIES_PRESETS[0];
  const [clubName, setClubName] = useState<string>(defaultCity.suggestedClub);
  const [shortName, setShortName] = useState<string>(defaultCity.shortName);
  const [city, setCity] = useState<string>(defaultCity.city);
  const [stateCode, setStateCode] = useState<string>(defaultCity.stateCode);
  const [stateCupId, setStateCupId] = useState(defaultCity.stateCupId);
  const [stadiumName, setStadiumName] = useState<string>(defaultCity.stadium);
  const [ownerName, setOwnerName] = useState<string>('Carlos Eduardo Mendes');
  const [primaryColor, setPrimaryColor] = useState<string>('#10B981');
  const [secondaryColor, setSecondaryColor] = useState<string>('#F8FAFC');

  const leagueClubs = Object.values(clubs).filter((c) => c.leagueId === selectedLeagueId);
  const selectedClub = clubs[selectedClubId] || leagueClubs[0];
  const playableClubCount = Object.values(clubs).filter((c) => c.leagueId !== 'conmebol_ext').length;

  useEffect(() => {
    const firstInLeague = Object.values(clubs).find((c) => c.leagueId === selectedLeagueId);
    if (firstInLeague && clubs[selectedClubId]?.leagueId !== selectedLeagueId) {
      setSelectedClubId(firstInLeague.id);
    }
  }, [selectedLeagueId, clubs, selectedClubId]);

  const applyCityPreset = (idx: number) => {
    const preset = BRAZILIAN_CITIES_PRESETS[idx];
    setSelectedPresetIdx(idx);
    setCity(preset.city);
    setStateCode(preset.stateCode);
    setStateCupId(preset.stateCupId);
    setClubName(preset.suggestedClub);
    setShortName(preset.shortName);
    setStadiumName(preset.stadium);
  };

  const handleLaunchCustom = () => {
    onStartCustomHometown({
      clubName: clubName.trim() || `${city} FC`,
      shortName: shortName.trim().toUpperCase().slice(0, 3) || 'HFC',
      cityName: city.trim() || 'Uberlândia',
      stateCode,
      stateCupId,
      stadiumName: stadiumName.trim() || `Arena de ${city}`,
      primaryColor,
      secondaryColor,
      ownerName: ownerName.trim() || 'Presidente Fundador',
    });
  };

  return (
    <div className="min-h-screen w-full bg-[#0B1117] text-slate-100 flex flex-col justify-between relative overflow-hidden">
      {/* Subtle architectural pitch blueprint SVG background */}
      <svg
        className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.06]"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <rect x="80" y="70" width="1280" height="760" fill="none" stroke="#10B981" strokeWidth="2" />
        <line x1="720" y1="70" x2="720" y2="830" stroke="#10B981" strokeWidth="2" />
        <circle cx="720" cy="450" r="120" fill="none" stroke="#10B981" strokeWidth="2" />
        <rect x="80" y="250" width="210" height="400" fill="none" stroke="#10B981" strokeWidth="2" />
        <rect x="1150" y="250" width="210" height="400" fill="none" stroke="#10B981" strokeWidth="2" />
      </svg>

      <main className="relative z-10 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 pb-24 sm:pb-8 flex-1 flex flex-col justify-center">
        {/* Header Lockup */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-5 mb-6 pb-5 border-b border-white/10">
          <div className="flex items-center gap-4">
            <svg width="54" height="54" viewBox="0 0 56 56" fill="none" aria-hidden="true">
              <rect x="2" y="2" width="52" height="52" rx="14" fill="#121A22" stroke="#10B981" strokeWidth="2" />
              <path d="M16 40L28 14L40 40" stroke="#10B981" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="28" cy="29" r="5" fill="#F8FAFC" />
              <path d="M14 40H42" stroke="#334155" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <div>
              <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                Tática Pro 3D · Brasil & Hometown FC
              </h1>
              <p className="text-sm text-slate-400 mt-1">
                Seja o Presidente do Clube · Converse com técnico, jogadores e funcionários, evolua sua cidade e assista às partidas em 3D
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {hasSavedCareer && (
              <button
                type="button"
                onClick={onContinueCareer}
                className="px-4 py-2.5 bg-[#19232E] hover:bg-[#22303F] border border-white/12 text-slate-100 text-sm font-semibold rounded-lg transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4 text-emerald-400" />
                Continuar Carreira Salva
              </button>
            )}
            <button
              type="button"
              data-start="true"
              onClick={() => (mode === 'hometown' ? handleLaunchCustom() : onStartCareer(selectedClubId))}
              className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-lg transition-colors flex items-center gap-2 shadow-lg cursor-pointer whitespace-nowrap"
            >
              <Play className="w-4 h-4 fill-current" />
              {mode === 'hometown'
                ? `Fundar ${shortName.toUpperCase() || 'HFC'} na Série D`
                : `Assumir ${selectedClub?.shortName}`}
            </button>
          </div>
        </div>

        {/* Mode Switcher */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
          <button
            type="button"
            onClick={() => setMode('hometown')}
            className={`p-4 rounded-xl border text-left transition-colors cursor-pointer flex items-start gap-3 ${
              mode === 'hometown'
                ? 'bg-emerald-950/40 border-emerald-500 text-white'
                : 'bg-[#121A22] border-white/10 text-slate-300 hover:bg-[#16202A]'
            }`}
          >
            <Building2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-display font-bold text-sm text-white">
                Fundar Clube na Sua Cidade (Estilo Hometown FC)
              </div>
              <div className="text-xs text-slate-400 mt-0.5">
                Comece na Série D como Dono do Clube, evolua sua cidade de Vila a Metrópole e suba até a Série A.
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setMode('real')}
            className={`p-4 rounded-xl border text-left transition-colors cursor-pointer flex items-start gap-3 ${
              mode === 'real'
                ? 'bg-emerald-950/40 border-emerald-500 text-white'
                : 'bg-[#121A22] border-white/10 text-slate-300 hover:bg-[#16202A]'
            }`}
          >
            <Trophy className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-display font-bold text-sm text-white">
                Assumir Clube Real (Série A, B, C, D & Europa)
              </div>
              <div className="text-xs text-slate-400 mt-0.5">
                {playableClubCount} clubes reais em 9 ligas com elencos atualizados, Estaduais, Copa do Brasil e Libertadores.
              </div>
            </div>
          </button>
        </div>

        {/* MODE 1: FOUND HOMETOWN FC CLUB IN SÉRIE D */}
        {mode === 'hometown' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* City Presets & Customization Form */}
            <div className="lg:col-span-8 bg-[#121A22] border border-white/10 rounded-xl p-5 space-y-5">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-emerald-400 mb-2.5">
                  1. Escolha uma Cidade Brasileira (ou personalize abaixo)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                  {BRAZILIAN_CITIES_PRESETS.map((preset, idx) => (
                    <button
                      key={preset.city}
                      type="button"
                      onClick={() => applyCityPreset(idx)}
                      className={`px-3 py-2 rounded-lg text-left text-xs border transition-colors cursor-pointer ${
                        selectedPresetIdx === idx
                          ? 'bg-emerald-600/20 border-emerald-500 text-white font-semibold'
                          : 'bg-[#0B1117] border-white/10 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <div className="truncate">{preset.city}</div>
                      <div className="text-[10px] text-slate-400">{preset.stateCode}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs text-slate-400 mb-1" htmlFor="ht-club-name">
                    Nome do Seu Clube
                  </label>
                  <input
                    id="ht-club-name"
                    type="text"
                    value={clubName}
                    onChange={(e) => setClubName(e.target.value)}
                    className="w-full bg-[#0B1117] border border-white/12 rounded-lg px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1" htmlFor="ht-short">
                      Sigla
                    </label>
                    <input
                      id="ht-short"
                      type="text"
                      maxLength={3}
                      value={shortName}
                      onChange={(e) => setShortName(e.target.value.toUpperCase())}
                      className="w-full bg-[#0B1117] border border-white/12 rounded-lg px-3 py-2 text-sm text-white font-mono uppercase focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-xs text-slate-400 mb-1" htmlFor="ht-city">
                      Cidade Natal
                    </label>
                    <input
                      id="ht-city"
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full bg-[#0B1117] border border-white/12 rounded-lg px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1" htmlFor="ht-stadium">
                    Estádio Municipal
                  </label>
                  <input
                    id="ht-stadium"
                    type="text"
                    value={stadiumName}
                    onChange={(e) => setStadiumName(e.target.value)}
                    className="w-full bg-[#0B1117] border border-white/12 rounded-lg px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1" htmlFor="ht-owner">
                    Nome do Presidente / Dono
                  </label>
                  <input
                    id="ht-owner"
                    type="text"
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    className="w-full bg-[#0B1117] border border-white/12 rounded-lg px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <div className="text-xs text-slate-400 mb-2">Cores Oficiais do Escudo & Uniforme 3D</div>
                <div className="flex flex-wrap gap-2">
                  {COLOR_PRESETS.map((c) => {
                    const active = primaryColor === c.primary && secondaryColor === c.secondary;
                    return (
                      <button
                        key={c.name}
                        type="button"
                        onClick={() => {
                          setPrimaryColor(c.primary);
                          setSecondaryColor(c.secondary);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs border flex items-center gap-2 cursor-pointer ${
                          active
                            ? 'bg-[#19232E] border-emerald-500 text-white font-semibold'
                            : 'bg-[#0B1117] border-white/10 text-slate-300'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-white/30"
                          style={{ background: `linear-gradient(135deg, ${c.primary} 50%, ${c.secondary} 50%)` }}
                        />
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Live Hometown Club Dossier Preview */}
            <div className="lg:col-span-4 bg-[#121A22] border border-emerald-500/35 rounded-xl p-5 flex flex-col justify-between">
              <div className="space-y-4">
                <div className="flex items-center gap-3.5 pb-4 border-b border-white/10">
                  <ClubCrest
                    shortName={shortName.toUpperCase() || 'HFC'}
                    primaryColor={primaryColor}
                    secondaryColor={secondaryColor}
                    size={54}
                  />
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                      Brasileirão Série D · Estreante
                    </div>
                    <h2 className="font-display text-lg font-bold text-white truncate">
                      {clubName || `${city} FC`}
                    </h2>
                    <div className="text-xs text-slate-400 truncate">
                      {city}, {stateCode} · {stadiumName}
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 text-xs font-mono tabular-nums">
                  <div className="flex justify-between py-1 border-b border-white/6">
                    <span className="text-slate-400 font-sans">Caixa Inicial do Clube</span>
                    <span className="font-bold text-white">R$ 2,20M</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-white/6">
                    <span className="text-slate-400 font-sans">Verba de Transferências</span>
                    <span className="font-bold text-emerald-400">R$ 1,10M</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-white/6">
                    <span className="text-slate-400 font-sans">Patrimônio Pessoal</span>
                    <span className="font-bold text-amber-300">R$ 1,20M</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-white/6">
                    <span className="text-slate-400 font-sans">Estádio Inicial</span>
                    <span className="font-bold text-white">4.500 lugares</span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-slate-400 font-sans">Competições Ano 1</span>
                    <span className="font-bold text-sky-300 font-sans">Estadual + CdB + Série D</span>
                  </div>
                </div>

                <div className="bg-emerald-950/35 border border-emerald-500/20 rounded-lg p-3 text-xs text-slate-300 leading-relaxed flex items-start gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    Você decide aprovações da Mesa do Presidente, obras na cidade, contratação do técnico, dinastia familiar e pode comandar cada jogo em 3D!
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleLaunchCustom}
                className="w-full mt-5 py-3 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold rounded-lg transition-colors cursor-pointer"
              >
                Fundar Clube e Começar na Série D
              </button>
            </div>
          </div>
        ) : (
          /* MODE 2: REAL CLUBS ACROSS SÉRIE A, B, C, D & EUROPE */
          <>
            <div className="mb-4">
              <div className="text-xs font-medium text-slate-400 mb-2">
                Pirâmide Brasileira (Série A → D com Acesso e Rebaixamento) & Ligas Europeias
              </div>
              <div className="flex flex-wrap gap-1.5">
                {leagues.map((lg) => (
                  <button
                    key={lg.id}
                    type="button"
                    onClick={() => setSelectedLeagueId(lg.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                      selectedLeagueId === lg.id
                        ? 'bg-emerald-600 border-emerald-500 text-white'
                        : lg.country === 'Brasil'
                          ? 'bg-[#13202B] border-emerald-500/25 text-emerald-200 hover:bg-[#192A38]'
                          : 'bg-[#121A22] border-white/10 text-slate-300 hover:bg-[#19232E]'
                    }`}
                  >
                    {lg.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
              <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[380px] overflow-y-auto pr-1">
                {leagueClubs.map((club) => {
                  const active = club.id === selectedClubId;
                  return (
                    <button
                      key={club.id}
                      type="button"
                      onClick={() => setSelectedClubId(club.id)}
                      className={`text-left p-3.5 rounded-xl border transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                        active
                          ? 'bg-[#17232E] border-emerald-500'
                          : 'bg-[#121A22] border-white/8 hover:border-white/20 hover:bg-[#16202A]'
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
                          <div className="font-display font-bold text-sm text-white truncate">
                            {club.name}
                          </div>
                          <div className="text-xs text-slate-400 truncate">
                            {club.city}{club.stateCode ? ` (${club.stateCode})` : ''} · {club.stadiumName}
                          </div>
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className="text-[10px] text-slate-400">Rep</div>
                        <div className="text-sm font-bold text-emerald-400">{club.reputation}</div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedClub && (
                <div className="bg-[#121A22] border border-white/10 rounded-xl p-5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-3 pb-4 border-b border-white/8 mb-4">
                      <ClubCrest
                        shortName={selectedClub.shortName}
                        primaryColor={selectedClub.primaryColor}
                        secondaryColor={selectedClub.secondaryColor}
                        size={52}
                      />
                      <div className="min-w-0">
                        <h2 className="font-display text-xl font-bold text-white truncate">
                          {selectedClub.name}
                        </h2>
                        <div className="text-xs text-slate-400 truncate">
                          {selectedClub.city} · {selectedClub.stadiumName}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3 text-xs font-mono tabular-nums">
                      <div className="flex justify-between py-1.5 border-b border-white/6">
                        <span className="text-slate-400 font-sans">Verba de Transferências</span>
                        <span className="font-bold text-emerald-400">
                          {formatMoney(selectedClub.transferBudget)}
                        </span>
                      </div>
                      <div className="flex justify-between py-1.5 border-b border-white/6">
                        <span className="text-slate-400 font-sans">Saldo em Caixa</span>
                        <span className="font-bold text-white">
                          {formatMoney(selectedClub.balance)}
                        </span>
                      </div>
                      <div className="flex justify-between py-1.5 border-b border-white/6">
                        <span className="text-slate-400 font-sans">Capacidade do Estádio</span>
                        <span className="font-bold text-white">
                          {selectedClub.stadiumCapacity.toLocaleString('pt-BR')}
                        </span>
                      </div>
                      <div className="flex justify-between py-1.5">
                        <span className="text-slate-400 font-sans">Formação Padrão</span>
                        <span className="font-bold text-slate-200">{selectedClub.tactics.formation}</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-5 mt-5 border-t border-white/10 space-y-2.5">
                    <div className="flex items-center gap-4 text-xs text-slate-400">
                      <span className="flex items-center gap-1.5">
                        <Trophy className="w-3.5 h-3.5 text-emerald-400" /> Estaduais + CdB + Liga
                      </span>
                      <span className="flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-emerald-400" /> Elencos Reais
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onStartCareer(selectedClub.id)}
                      className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                    >
                      Assumir Clube como Dono & Técnico
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </main>

      <footer className="relative z-10 text-center py-3 pb-20 sm:pb-3 px-4 text-xs text-slate-500">
        Brasileirão Série A, B, C e D · Estaduais · Copa do Brasil · Libertadores · Simulação 3D em tempo real
      </footer>

      {/* Mobile Sticky Bottom CTA */}
      <div className="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-[#0E151D]/95 backdrop-blur-md border-t border-white/10 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center gap-2.5">
        {hasSavedCareer && (
          <button
            type="button"
            onClick={onContinueCareer}
            className="px-3.5 py-2.5 bg-[#19232E] border border-white/12 text-slate-100 text-xs font-semibold rounded-xl flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5 text-emerald-400" />
            Continuar
          </button>
        )}
        <button
          type="button"
          onClick={() => (mode === 'hometown' ? handleLaunchCustom() : onStartCareer(selectedClubId))}
          className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold rounded-xl flex items-center justify-center gap-2 shadow-lg cursor-pointer"
        >
          <Play className="w-4 h-4 fill-current" />
          {mode === 'hometown'
            ? `Fundar ${shortName.toUpperCase() || 'HFC'}`
            : `Assumir ${selectedClub?.shortName}`}
        </button>
      </div>
    </div>
  );
};
