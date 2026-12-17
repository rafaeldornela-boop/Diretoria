import React, { useState } from 'react';
import { Club, CustomClubOptions, League } from '../types/game';
import { ArrowRight, Building2, RotateCcw, Trophy } from 'lucide-react';
import { ClubCreationModal } from './ClubCreationModal';
import { RealClubPickerModal } from './RealClubPickerModal';
import diretoriaCrest from '../assets/images/diretoria_crest_emblem.png';

interface TitleScreenProps {
  leagues: League[];
  clubs: Record<string, Club>;
  hasSavedCareer: boolean;
  onStartCareer: (clubId: string) => void;
  onStartCustomHometown: (options: CustomClubOptions) => void;
  onContinueCareer: () => void;
}

type SetupWindow = 'hometown' | 'real' | null;

export const TitleScreen: React.FC<TitleScreenProps> = ({
  leagues,
  clubs,
  hasSavedCareer,
  onStartCareer,
  onStartCustomHometown,
  onContinueCareer,
}) => {
  const [activeWindow, setActiveWindow] = useState<SetupWindow>(null);
  const [crestError, setCrestError] = useState(false);

  const playableClubCount = Object.values(clubs).filter(
    (c) => c.leagueId !== 'conmebol_ext',
  ).length;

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
            onClick={() => setActiveWindow('hometown')}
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
            onClick={() => setActiveWindow('real')}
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

      {/* Setup Windows opened ONLY after choosing game style */}
      {activeWindow === 'hometown' && (
        <ClubCreationModal
          onClose={() => setActiveWindow(null)}
          onStartCustomHometown={onStartCustomHometown}
        />
      )}

      {activeWindow === 'real' && (
        <RealClubPickerModal
          leagues={leagues}
          clubs={clubs}
          onClose={() => setActiveWindow(null)}
          onStartCareer={onStartCareer}
        />
      )}
    </div>
  );
};
