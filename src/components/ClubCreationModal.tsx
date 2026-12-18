import React, { useEffect, useState } from 'react';
import { CustomClubOptions } from '../types/game';
import { BRAZILIAN_CITIES_PRESETS } from '../data/brazilianClubsData';
import { ClubCrest } from './ClubCrest';
import { ArrowLeft, Play, X } from 'lucide-react';

interface ClubCreationModalProps {
  initialOwnerName?: string;
  onBack?: () => void;
  onClose: () => void;
  onStartCustomHometown: (options: CustomClubOptions) => void;
}

const COLOR_PRESETS = [
  { name: 'Esmeralda', primary: '#10B981', secondary: '#F8FAFC' },
  { name: 'Rubro-Negro', primary: '#DC2626', secondary: '#111827' },
  { name: 'Celeste', primary: '#0284C7', secondary: '#FFFFFF' },
  { name: 'Ouro & Preto', primary: '#EAB308', secondary: '#111827' },
  { name: 'Roxo Real', primary: '#7C3AED', secondary: '#F8FAFC' },
  { name: 'Laranja Sol', primary: '#EA580C', secondary: '#111827' },
];

export const ClubCreationModal: React.FC<ClubCreationModalProps> = ({
  initialOwnerName,
  onBack,
  onClose,
  onStartCustomHometown,
}) => {
  const defaultCity = BRAZILIAN_CITIES_PRESETS[0];
  const [selectedPresetIdx, setSelectedPresetIdx] = useState<number>(0);
  const [clubName, setClubName] = useState<string>(defaultCity.suggestedClub);
  const [shortName, setShortName] = useState<string>(defaultCity.shortName);
  const [city, setCity] = useState<string>(defaultCity.city);
  const [stateCode, setStateCode] = useState<string>(defaultCity.stateCode);
  const [stateCupId, setStateCupId] = useState(defaultCity.stateCupId);
  const [stadiumName, setStadiumName] = useState<string>(defaultCity.stadium);
  const [ownerName, setOwnerName] = useState<string>(initialOwnerName?.trim() || 'Carlos Eduardo Mendes');
  const [primaryColor, setPrimaryColor] = useState<string>('#10B981');
  const [secondaryColor, setSecondaryColor] = useState<string>('#F8FAFC');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const applyCityPreset = (idx: number) => {
    const preset = BRAZILIAN_CITIES_PRESETS[idx];
    setSelectedPresetIdx(idx);
    setCity(preset.city);
    setStateCode(preset.stateCode);
    setStateCupId(preset.stateCupId);
    setClubName(preset.suggestedClub);
    setShortName(preset.shortName);
    setStadiumName(preset.stadium);
    setFormError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedClub = clubName.trim();
    const trimmedCity = city.trim();
    const trimmedShort = shortName.trim().toUpperCase().slice(0, 3);
    const trimmedStadium = stadiumName.trim();
    const trimmedOwner = ownerName.trim();

    if (!trimmedClub) {
      setFormError('Informe o nome do seu clube para continuar.');
      return;
    }
    if (trimmedShort.length < 2) {
      setFormError('Informe uma sigla com 2 ou 3 letras.');
      return;
    }
    if (!trimmedCity) {
      setFormError('Informe a cidade natal do clube.');
      return;
    }
    if (!trimmedStadium) {
      setFormError('Informe o nome do estádio municipal.');
      return;
    }
    if (!trimmedOwner) {
      setFormError('Informe o nome do presidente.');
      return;
    }

    setFormError(null);
    onStartCustomHometown({
      clubName: trimmedClub,
      shortName: trimmedShort,
      cityName: trimmedCity,
      stateCode,
      stateCupId,
      stadiumName: trimmedStadium,
      primaryColor,
      secondaryColor,
      ownerName: trimmedOwner,
    });
  };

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
        aria-labelledby="club-creation-title"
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
                id="club-creation-title"
                className="font-display text-lg sm:text-xl font-bold text-slate-900 truncate"
              >
                Passo 2 de 2 · Criar Clube na Sua Cidade
              </h2>
              <p className="text-xs text-slate-500 truncate">
                Estreia na Série D · Cidade evolutiva de Vila a Metrópole
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de criação de clube"
            className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-900 flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Window Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 sm:p-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Form Area */}
            <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-2.5">
                  Cidade sugerida (ou personalize nos campos abaixo)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                  {BRAZILIAN_CITIES_PRESETS.map((preset, idx) => (
                    <button
                      key={preset.city}
                      type="button"
                      onClick={() => applyCityPreset(idx)}
                      className={`px-3 py-2 rounded-lg text-left text-xs border transition-colors cursor-pointer ${
                        selectedPresetIdx === idx
                          ? 'bg-emerald-50 border-emerald-600 text-emerald-950 font-semibold'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-100/70'
                      }`}
                    >
                      <div className="truncate">{preset.city}</div>
                      <div className="text-[11px] text-slate-500">{preset.stateCode}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="ht-club-name">
                    Nome do Clube
                  </label>
                  <input
                    id="ht-club-name"
                    type="text"
                    value={clubName}
                    onChange={(e) => {
                      setClubName(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="ht-short">
                      Sigla
                    </label>
                    <input
                      id="ht-short"
                      type="text"
                      maxLength={3}
                      value={shortName}
                      onChange={(e) => {
                        setShortName(e.target.value.toUpperCase());
                        if (formError) setFormError(null);
                      }}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono uppercase focus:bg-white focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="ht-city">
                      Cidade Natal
                    </label>
                    <input
                      id="ht-city"
                      type="text"
                      value={city}
                      onChange={(e) => {
                        setCity(e.target.value);
                        if (formError) setFormError(null);
                      }}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="ht-stadium">
                    Estádio Municipal
                  </label>
                  <input
                    id="ht-stadium"
                    type="text"
                    value={stadiumName}
                    onChange={(e) => {
                      setStadiumName(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="ht-owner">
                    Nome do CEO / Proprietário
                  </label>
                  <input
                    id="ht-owner"
                    type="text"
                    value={ownerName}
                    onChange={(e) => {
                      setOwnerName(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-slate-700 mb-2">
                  Cores Oficiais do Escudo e Uniforme
                </div>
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
                        className={`px-3 py-1.5 rounded-lg text-xs border flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-emerald-50 border-emerald-600 text-emerald-950 font-semibold'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-slate-300"
                          style={{
                            background: `linear-gradient(135deg, ${c.primary} 50%, ${c.secondary} 50%)`,
                          }}
                        />
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right Live Preview & Confirm */}
            <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-5">
              <div className="space-y-4">
                <div className="flex items-center gap-3.5 pb-4 border-b border-slate-200">
                  <ClubCrest
                    shortName={shortName.trim().toUpperCase() || 'HFC'}
                    primaryColor={primaryColor}
                    secondaryColor={secondaryColor}
                    size={54}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-emerald-700">
                      Brasileirão Série D
                    </div>
                    <h3 className="font-display text-lg font-bold text-slate-900 truncate">
                      {clubName.trim() || 'Novo Clube'}
                    </h3>
                    <div className="text-xs text-slate-500 truncate">
                      {city.trim() || 'Cidade'}, {stateCode} · {stadiumName.trim() || 'Estádio'}
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 text-xs font-mono tabular-nums">
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-600 font-sans">Caixa Inicial</span>
                    <span className="font-bold text-slate-900">R$ 2,20M</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-600 font-sans">Verba de Compras</span>
                    <span className="font-bold text-emerald-700">R$ 1,10M</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-600 font-sans">Patrimônio Pessoal</span>
                    <span className="font-bold text-slate-900">R$ 1,20M</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-600 font-sans">Estádio Inicial</span>
                    <span className="font-bold text-slate-900">4.500 lugares</span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-slate-600 font-sans">Competições</span>
                    <span className="font-semibold text-slate-800 font-sans">Estadual · CdB · Série D</span>
                  </div>
                </div>

                {formError && (
                  <p role="alert" className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {formError}
                  </p>
                )}
              </div>

              <button
                type="submit"
                data-start="true"
                className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <Play className="w-4 h-4 fill-current" />
                Fundar Clube e Começar
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
