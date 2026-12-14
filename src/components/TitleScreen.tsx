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
    <div className="min-h-screen w-full bg-[#F4F7F6] text-slate-900 flex flex-col justify-between relative overflow-hidden">
      {/* Subtle architectural pitch blueprint SVG background */}
      <svg
        className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.07]"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <rect x="80" y="70" width="1280" height="760" fill="none" stroke="#059669" strokeWidth="2" />
        <line x1="720" y1="70" x2="720" y2="830" stroke="#059669" strokeWidth="2" />
        <circle cx="720" cy="450" r="120" fill="none" stroke="#059669" strokeWidth="2" />
        <rect x="80" y="250" width="210" height="400" fill="none" stroke="#059669" strokeWidth="2" />
        <rect x="1150" y="250" width="210" height="400" fill="none" stroke="#059669" strokeWidth="2" />
      </svg>

      <main className="relative z-10 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 pb-24 sm:pb-8 flex-1 flex flex-col justify-center">
        {/* Header Lockup */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-5 mb-6 pb-5 border-b border-slate-200">
          <div className="flex items-center gap-4">
            <svg width="54" height="54" viewBox="0 0 56 56" fill="none" aria-hidden="true">
              <rect x="2" y="2" width="52" height="52" rx="14" fill="#FFFFFF" stroke="#059669" strokeWidth="2" />
              <path d="M16 40L28 14L40 40" stroke="#059669" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="28" cy="29" r="5" fill="#0F172A" />
              <path d="M14 40H42" stroke="#CBD5E1" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <div>
              <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900">
                Tática Pro 3D
              </h1>
              <p className="text-sm text-slate-600 mt-1">
                Seja o Presidente do Clube · Converse com técnico, jogadores e funcionários, evolua sua cidade e assista às partidas em 3D
              </p>
            </div>
          </div>

          {hasSavedCareer && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onContinueCareer}
                className="px-4 py-2.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-sm font-semibold rounded-lg shadow-xs transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4 text-emerald-600" />
                Continuar Carreira Salva
              </button>
            </div>
          )}
        </div>

        {/* Mode Switcher */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
          <button
            type="button"
            onClick={() => setMode('hometown')}
            className={`p-4 rounded-xl border text-left transition-colors cursor-pointer flex items-start gap-3 ${
              mode === 'hometown'
                ? 'bg-emerald-50/90 border-emerald-500 ring-1 ring-emerald-500/20 text-slate-900 shadow-xs'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-slate-300'
            }`}
          >
            <Building2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-display font-bold text-sm text-slate-900">
                Fundar Clube na Sua Cidade
              </div>
              <div className="text-xs text-slate-600 mt-0.5">
                Comece na Série D como Dono do Clube, evolua sua cidade de Vila a Metrópole e suba até a Série A.
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setMode('real')}
            className={`p-4 rounded-xl border text-left transition-colors cursor-pointer flex items-start gap-3 ${
              mode === 'real'
                ? 'bg-emerald-50/90 border-emerald-500 ring-1 ring-emerald-500/20 text-slate-900 shadow-xs'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-slate-300'
            }`}
          >
            <Trophy className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-display font-bold text-sm text-slate-900">
                Assumir Clube Real (Série A, B, C, D & Europa)
              </div>
              <div className="text-xs text-slate-600 mt-0.5">
                {playableClubCount} clubes reais em 9 ligas com elencos atualizados, Estaduais, Copa do Brasil e Libertadores.
              </div>
            </div>
          </button>
        </div>

        {/* MODE 1: FOUND CLUB IN SÉRIE D */}
        {mode === 'hometown' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* City Presets & Customization Form */}
            <div className="lg:col-span-8 bg-white border border-slate-200/90 shadow-xs rounded-xl p-5 space-y-5">
              <div>
                <div className="text-xs font-semibold text-emerald-700 mb-2.5">
                  1. Escolha uma cidade brasileira (ou personalize abaixo)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                  {BRAZILIAN_CITIES_PRESETS.map((preset, idx) => (
                    <button
                      key={preset.city}
                      type="button"
                      onClick={() => applyCityPreset(idx)}
                      className={`px-3 py-2 rounded-lg text-left text-xs border transition-colors cursor-pointer ${
                        selectedPresetIdx === idx
                          ? 'bg-emerald-50 border-emerald-500 text-emerald-950 font-semibold'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-100/70'
                      }`}
                    >
                      <div className="truncate">{preset.city}</div>
                      <div className="text-[10px] text-slate-500">{preset.stateCode}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="ht-club-name">
                    Nome do Seu Clube
                  </label>
                  <input
                    id="ht-club-name"
                    type="text"
                    value={clubName}
                    onChange={(e) => setClubName(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="ht-short">
                      Sigla
                    </label>
                    <input
                      id="ht-short"
                      type="text"
                      maxLength={3}
                      value={shortName}
                      onChange={(e) => setShortName(e.target.value.toUpperCase())}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono uppercase focus:bg-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="ht-city">
                      Cidade Natal
                    </label>
                    <input
                      id="ht-city"
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="ht-stadium">
                    Estádio Municipal
                  </label>
                  <input
                    id="ht-stadium"
                    type="text"
                    value={stadiumName}
                    onChange={(e) => setStadiumName(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="ht-owner">
                    Nome do Presidente / Dono
                  </label>
                  <input
                    id="ht-owner"
                    type="text"
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-slate-600 mb-2">Cores Oficiais do Escudo & Uniforme 3D</div>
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
                        className={`px-3 py-1.5 rounded-lg text-xs border flex items-center gap-2 cursor-pointer transition-colors ${
                          active
                            ? 'bg-emerald-50 border-emerald-500 text-emerald-950 font-semibold'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-slate-300"
                          style={{ background: `linear-gradient(135deg, ${c.primary} 50%, ${c.secondary} 50%)` }}
                        />
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Live Club Dossier Preview */}
            <div className="lg:col-span-4 bg-white border border-emerald-500/40 shadow-xs rounded-xl p-5 flex flex-col justify-between">
              <div className="space-y-4">
                <div className="flex items-center gap-3.5 pb-4 border-b border-slate-200">
                  <ClubCrest
                    shortName={shortName.toUpperCase() || 'HFC'}
                    primaryColor={primaryColor}
                    secondaryColor={secondaryColor}
                    size={54}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-emerald-700">
                      Brasileirão Série D · Estreante
                    </div>
                    <h2 className="font-display text-lg font-bold text-slate-900 truncate">
                      {clubName || `${city} FC`}
                    </h2>
                    <div className="text-xs text-slate-500 truncate">
                      {city}, {stateCode} · {stadiumName}
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 text-xs font-mono tabular-nums">
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-600 font-sans">Caixa Inicial do Clube</span>
                    <span className="font-bold text-slate-900">R$ 2,20M</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-600 font-sans">Verba de Transferências</span>
                    <span className="font-bold text-emerald-700">R$ 1,10M</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-600 font-sans">Patrimônio Pessoal</span>
                    <span className="font-bold text-amber-700">R$ 1,20M</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-600 font-sans">Estádio Inicial</span>
                    <span className="font-bold text-slate-900">4.500 lugares</span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-slate-600 font-sans">Competições Ano 1</span>
                    <span className="font-bold text-sky-700 font-sans">Estadual + CdB + Série D</span>
                  </div>
                </div>

                <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3 text-xs text-slate-700 leading-relaxed flex items-start gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>
                    Você decide aprovações da Mesa do Presidente, obras na cidade, contratação do técnico, dinastia familiar e pode comandar cada jogo em 3D!
                  </span>
                </div>
              </div>

              <button
                type="button"
                data-start="true"
                onClick={handleLaunchCustom}
                className="w-full mt-5 py-3 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-lg shadow-xs transition-colors cursor-pointer flex items-center justify-center gap-2"
              >
                <Play className="w-4 h-4 fill-current" />
                Fundar Clube e Começar na Série D
              </button>
            </div>
          </div>
        ) : (
          /* MODE 2: REAL CLUBS ACROSS SÉRIE A, B, C, D & EUROPE */
          <>
            <div className="mb-4">
              <div className="text-xs font-medium text-slate-600 mb-2">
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
                        ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                        : lg.country === 'Brasil'
                          ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900 hover:bg-emerald-100/70'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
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
                          ? 'bg-emerald-50/80 border-emerald-500 ring-1 ring-emerald-500/20 shadow-xs'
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
                            {club.city}{club.stateCode ? ` (${club.stateCode})` : ''} · {club.stadiumName}
                          </div>
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className="text-[10px] text-slate-500">Rep</div>
                        <div className="text-sm font-bold text-emerald-700">{club.reputation}</div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedClub && (
                <div className="bg-white border border-slate-200/90 shadow-xs rounded-xl p-5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-3 pb-4 border-b border-slate-200 mb-4">
                      <ClubCrest
                        shortName={selectedClub.shortName}
                        primaryColor={selectedClub.primaryColor}
                        secondaryColor={selectedClub.secondaryColor}
                        size={52}
                      />
                      <div className="min-w-0">
                        <h2 className="font-display text-xl font-bold text-slate-900 truncate">
                          {selectedClub.name}
                        </h2>
                        <div className="text-xs text-slate-500 truncate">
                          {selectedClub.city} · {selectedClub.stadiumName}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3 text-xs font-mono tabular-nums">
                      <div className="flex justify-between py-1.5 border-b border-slate-100">
                        <span className="text-slate-600 font-sans">Verba de Transferências</span>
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

                  <div className="pt-5 mt-5 border-t border-slate-200 space-y-2.5">
                    <div className="flex items-center gap-4 text-xs text-slate-600">
                      <span className="flex items-center gap-1.5">
                        <Trophy className="w-3.5 h-3.5 text-emerald-600" /> Estaduais + CdB + Liga
                      </span>
                      <span className="flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-emerald-600" /> Elencos Reais
                      </span>
                    </div>
                    <button
                      type="button"
                      data-start="true"
                      onClick={() => onStartCareer(selectedClub.id)}
                      className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg shadow-xs transition-colors cursor-pointer flex items-center justify-center gap-2"
                    >
                      <Play className="w-4 h-4 fill-current" />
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
      <div className="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center gap-2.5">
        {hasSavedCareer && (
          <button
            type="button"
            onClick={onContinueCareer}
            className="px-3.5 py-2.5 bg-slate-100 border border-slate-300 text-slate-800 text-xs font-semibold rounded-xl flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5 text-emerald-600" />
            Continuar
          </button>
        )}
        <button
          type="button"
          onClick={() => (mode === 'hometown' ? handleLaunchCustom() : onStartCareer(selectedClubId))}
          className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl flex items-center justify-center gap-2 shadow-sm cursor-pointer"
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
