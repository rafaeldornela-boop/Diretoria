import React, { useEffect, useRef, useState } from 'react';
import { Club, CustomClubOptions, League } from '../types/game';
import { ArrowLeft, ArrowRight, Building2, Check, RotateCcw, Shuffle, Trophy, User } from 'lucide-react';
import { ClubCreationModal } from './ClubCreationModal';
import { RealClubPickerModal } from './RealClubPickerModal';
import { CharacterPortrait } from './CharacterPortrait';
import diretoriaCrest from '../assets/images/diretoria_crest_emblem.png';

interface TitleScreenProps {
  leagues: League[];
  clubs: Record<string, Club>;
  hasSavedCareer: boolean;
  onStartCareer: (clubId: string, ownerName?: string) => void;
  onStartCustomHometown: (options: CustomClubOptions) => void;
  onContinueCareer: () => void;
}

type GameModeChoice = 'hometown' | 'real';
type SetupStep = 'mode' | 'name' | 'club';

const SUGGESTED_CEO_NAMES = [
  'Rafael Dornela',
  'Mariana Ribeiro',
  'Gabriel Monteiro',
  'Lucas Vasconcelos',
  'Camila Alencar',
  'Henrique Azevedo',
  'Beatriz Carvalho',
  'Rodrigo Teixeira',
  'Fernanda Bastos',
  'Bruno Nogueira',
  'Tiago Figueiredo',
  'Patrícia Medeiros',
];

export const TitleScreen: React.FC<TitleScreenProps> = ({
  leagues,
  clubs,
  hasSavedCareer,
  onStartCareer,
  onStartCustomHometown,
  onContinueCareer,
}) => {
  const [selectedMode, setSelectedMode] = useState<GameModeChoice | null>(null);
  const [setupStep, setSetupStep] = useState<SetupStep>('mode');
  const [ownerName, setOwnerName] = useState<string>('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [suggestionIndex, setSuggestionIndex] = useState<number>(0);
  const [crestError, setCrestError] = useState(false);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const playableClubCount = Object.values(clubs).filter(
    (c) => c.leagueId !== 'conmebol_ext',
  ).length;

  useEffect(() => {
    if (setupStep === 'name') {
      window.setTimeout(() => nameInputRef.current?.focus(), 40);
    }
  }, [setupStep]);

  const handleChooseMode = (mode: GameModeChoice) => {
    setSelectedMode(mode);
    setNameError(null);
    setSetupStep('name');
  };

  const handleSuggestName = () => {
    const nextIdx = (suggestionIndex + Math.floor(Math.random() * 5) + 1) % SUGGESTED_CEO_NAMES.length;
    setSuggestionIndex(nextIdx);
    setOwnerName(SUGGESTED_CEO_NAMES[nextIdx]);
    setNameError(null);
    nameInputRef.current?.focus();
  };

  const handleContinueFromName = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = ownerName.trim();
    if (cleaned.length < 2) {
      setNameError('Digite seu nome (pelo menos 2 caracteres) para continuar.');
      nameInputRef.current?.focus();
      return;
    }
    setOwnerName(cleaned);
    setNameError(null);
    setSetupStep('club');
  };

  const handleCancelAll = () => {
    setSetupStep('mode');
    setSelectedMode(null);
    setNameError(null);
  };

  return (
    <div className="min-h-screen w-full bg-[#F4F7F6] text-slate-900 flex flex-col justify-center relative overflow-hidden">
      {/* Subtle architectural pitch blueprint background */}
      <svg
        className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.06]"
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

      {setupStep === 'mode' && (
        <main className="relative z-10 max-w-4xl w-full mx-auto px-5 sm:px-8 py-12 flex flex-col items-center">
          {/* Title & Description */}
          <div className="text-center max-w-2xl mb-12">
            <div className="inline-flex items-center justify-center mb-5">
              {!crestError ? (
                <img
                  src={diretoriaCrest}
                  alt="Escudo Diretoria"
                  referrerPolicy="no-referrer"
                  onError={() => setCrestError(true)}
                  className="h-24 sm:h-28 w-auto object-contain select-none drop-shadow-[0_6px_14px_rgba(15,23,42,0.12)]"
                />
              ) : (
                <div
                  className="w-20 h-20 rounded-2xl bg-gradient-to-br from-emerald-800 to-slate-900 border border-amber-300/60 flex items-center justify-center shadow-sm"
                  aria-hidden="true"
                >
                  <Trophy className="w-9 h-9 text-amber-200" />
                </div>
              )}
            </div>

            <h1 className="font-display text-4xl sm:text-5xl font-extrabold tracking-tight text-slate-900 [text-wrap:balance]">
              Diretoria
            </h1>

            <p className="text-base sm:text-lg text-slate-600 mt-4 leading-relaxed [text-wrap:balance]">
              Assuma como CEO e proprietário do clube, gerencie finanças, categorias de base e elenco, tome decisões com técnico e diretoria e acompanhe cada rodada com simulação tática profunda e relatórios pós-jogo completos.
            </p>
          </div>

          {/* Two Game Mode Choices */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 w-full">
            <button
              type="button"
              onClick={() => handleChooseMode('hometown')}
              className="group text-left bg-white hover:bg-emerald-50/40 border border-slate-200 hover:border-emerald-600 rounded-2xl p-6 sm:p-7 transition-all duration-150 cursor-pointer flex flex-col justify-between min-h-[210px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
            >
              <div>
                <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200/80 flex items-center justify-center mb-5">
                  <Building2 className="w-5 h-5 text-emerald-700" />
                </div>

                <h2 className="font-display text-xl font-bold text-slate-900">
                  Fundar Clube na Sua Cidade
                </h2>

                <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                  Crie um clube do zero na Série D, personalize escudo e estádio, faça sua cidade crescer e construa uma dinastia até a elite.
                </p>
              </div>

              <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-sm font-semibold text-emerald-700">
                <span>Criar novo clube</span>
                <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-1" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => handleChooseMode('real')}
              className="group text-left bg-white hover:bg-emerald-50/40 border border-slate-200 hover:border-emerald-600 rounded-2xl p-6 sm:p-7 transition-all duration-150 cursor-pointer flex flex-col justify-between min-h-[210px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
            >
              <div>
                <div className="w-11 h-11 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center mb-5">
                  <Trophy className="w-5 h-5 text-slate-800" />
                </div>

                <h2 className="font-display text-xl font-bold text-slate-900">
                  Assumir Clube Real
                </h2>

                <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                  Escolha entre {playableClubCount} clubes reais nas séries A, B, C, D do Brasil e principais ligas europeias com calendário completo.
                </p>
              </div>

              <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-sm font-semibold text-emerald-700">
                <span>Escolher clube</span>
                <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-1" />
              </div>
            </button>
          </div>

          {/* Optional Continue Saved Career */}
          {hasSavedCareer && (
            <div className="mt-8">
              <button
                type="button"
                onClick={onContinueCareer}
                className="px-5 py-2.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-sm font-semibold rounded-xl transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              >
                <RotateCcw className="w-4 h-4 text-emerald-700" />
                Continuar Carreira Salva
              </button>
            </div>
          )}
        </main>
      )}

      {/* Step 1 after choosing mode: Choose your CEO / Owner Name */}
      {setupStep === 'name' && selectedMode && (
        <main className="relative z-10 max-w-xl w-full mx-auto px-5 sm:px-8 py-10">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden">
            {/* Top Bar */}
            <div className="px-6 py-4 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleCancelAll}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Trocar Modo
              </button>

              <div className="flex items-center gap-2 text-xs font-semibold">
                <span className="inline-flex items-center gap-1 text-emerald-700">
                  <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[11px] flex items-center justify-center font-bold">
                    1
                  </span>
                  Seu Nome
                </span>
                <span className="text-slate-300">/</span>
                <span className="inline-flex items-center gap-1 text-slate-400">
                  <span className="w-5 h-5 rounded-full bg-slate-200 text-slate-500 text-[11px] flex items-center justify-center font-bold">
                    2
                  </span>
                  {selectedMode === 'real' ? 'Escolher Time' : 'Criar Clube'}
                </span>
              </div>
            </div>

            <form onSubmit={handleContinueFromName} className="p-6 sm:p-8 space-y-6">
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
                  {selectedMode === 'real' ? (
                    <Trophy className="w-3.5 h-3.5" />
                  ) : (
                    <Building2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {selectedMode === 'real'
                      ? 'Modo: Assumir Clube Real'
                      : 'Modo: Fundar Clube na Sua Cidade'}
                  </span>
                </div>
                <h2 className="font-display text-2xl font-extrabold text-slate-900">
                  Identifique-se como CEO
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Escolha o nome que será usado pela imprensa, elenco, comissão técnica e diretoria ao longo da sua carreira.
                </p>
              </div>

              {/* Live Executive Preview Card */}
              <div className="rounded-xl bg-[#F4F7F6] border border-slate-200 p-4 flex items-center gap-4">
                <CharacterPortrait
                  id={`preview_ceo_${ownerName.trim() || 'diretoria'}`}
                  name={ownerName.trim() || 'CEO Diretoria'}
                  role="owner"
                  primaryColor="#059669"
                  secondaryColor="#F8FAFC"
                  size={56}
                  age={34}
                />
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
                    CEO & Proprietário
                  </div>
                  <div className="font-display text-lg font-bold text-slate-900 truncate">
                    {ownerName.trim() || 'Seu Nome Aqui'}
                  </div>
                  <div className="text-xs text-slate-500">
                    {selectedMode === 'real'
                      ? 'Próximo passo: escolher o time que vai comandar'
                      : 'Próximo passo: fundar e personalizar seu clube'}
                  </div>
                </div>
              </div>

              {/* Name Input */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="ceo-name-input"
                    className="text-xs font-semibold text-slate-700 flex items-center gap-1.5"
                  >
                    <User className="w-3.5 h-3.5 text-slate-500" />
                    Seu Nome
                  </label>
                  <button
                    type="button"
                    onClick={handleSuggestName}
                    className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Shuffle className="w-3 h-3" />
                    Sugerir nome
                  </button>
                </div>

                <input
                  ref={nameInputRef}
                  id="ceo-name-input"
                  type="text"
                  maxLength={40}
                  value={ownerName}
                  onChange={(e) => {
                    setOwnerName(e.target.value);
                    if (nameError) setNameError(null);
                  }}
                  placeholder="Digite seu nome (ex.: Rafael Dornela)"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-4 py-3 text-base text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 focus:outline-none transition-all"
                />

                {nameError && (
                  <p
                    role="alert"
                    className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2"
                  >
                    {nameError}
                  </p>
                )}
              </div>

              <button
                type="submit"
                className="w-full py-3.5 px-5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-2 shadow-sm"
              >
                <Check className="w-4 h-4" />
                <span>
                  {selectedMode === 'real'
                    ? 'Continuar para Escolher o Time'
                    : 'Continuar para Criar o Clube'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        </main>
      )}

      {/* Step 2: Club Setup / Club Picker opened after choosing CEO Name */}
      {setupStep === 'club' && selectedMode === 'hometown' && (
        <ClubCreationModal
          initialOwnerName={ownerName.trim()}
          onBack={() => setSetupStep('name')}
          onClose={handleCancelAll}
          onStartCustomHometown={onStartCustomHometown}
        />
      )}

      {setupStep === 'club' && selectedMode === 'real' && (
        <RealClubPickerModal
          leagues={leagues}
          clubs={clubs}
          ownerName={ownerName.trim()}
          onBack={() => setSetupStep('name')}
          onClose={handleCancelAll}
          onStartCareer={(clubId) => onStartCareer(clubId, ownerName.trim())}
        />
      )}
    </div>
  );
};
