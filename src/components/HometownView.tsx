import React, { useState } from 'react';
import { Building2, HeartHandshake, Landmark, Sparkles, X } from 'lucide-react';
import { GameState, TownProjects } from '../types/game';
import {
  getTownUpgradeCost,
  TOWN_PROJECT_META,
  TOWN_TIER_LABELS,
} from '../engine/hometownEngine';
import { formatMoney } from '../utils/format';
import { makeCityMemoryKey } from '../engine/footballEcosystemEngine';
import { CharacterPortrait } from './CharacterPortrait';

interface Props {
  state: GameState;
  onUpgradeTown: (projectKey: keyof TownProjects) => void;
  onOpenCaptureNetwork?: () => void;
}

export const HometownView: React.FC<Props> = ({
  state,
  onUpgradeTown,
  onOpenCaptureNetwork,
}) => {
  const [feedback, setFeedback] = useState<string | null>(null);

  const club = state.clubs[state.userClubId];
  const { town } = state;

  const flash = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 3500);
  };

  return (
    <div className="space-y-6">
      {/* City & Territory Header */}
      <div className="relative overflow-hidden bg-white border border-[#E2E8E5] rounded-xl p-5 shadow-[var(--shadow-card)] flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <img
          src={`${import.meta.env.BASE_URL}assets/images/hometown_city.jpg`}
          alt={`Panorama de ${town.cityName}`}
          className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-20"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-white/95 via-[#F8FAF9]/90 to-[#F8FAF9]/75" />
        <div className="relative z-10 flex items-center gap-4 min-w-0">
          <div className="w-14 h-14 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
            <Building2 className="w-7 h-7 text-emerald-700" />
          </div>
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-700">
              <span>Cidade & Território</span>
              <span className="text-slate-600">•</span>
              <span className="text-amber-700">
                Nível {town.tier}/5 — {TOWN_TIER_LABELS[town.tier]}
              </span>
            </div>
            <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight truncate">
              {town.cityName}
              {town.stateCode ? `, ${town.stateCode}` : ''}
            </h2>
            <p className="text-sm text-slate-700">
              Sede do <span className="text-slate-900 font-semibold">{club.name}</span> · Estádio{' '}
              <span className="text-slate-900 font-semibold">{club.stadiumName}</span> ({club.stadiumCapacity.toLocaleString('pt-BR')} lugares)
            </p>
          </div>
        </div>

        <div className="relative z-10 grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
          <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">População</div>
            <div className="text-base font-bold text-slate-900 tabular-nums mt-0.5">
              {town.population.toLocaleString('pt-BR')}
            </div>
          </div>
          <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Clima da Cidade</div>
            <div className="text-base font-bold text-emerald-700 tabular-nums mt-0.5">
              {town.happiness}%
            </div>
          </div>
          <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Estádio</div>
            <div className="text-base font-bold text-slate-900 tabular-nums mt-0.5">
              {club.stadiumCapacity.toLocaleString('pt-BR')}
            </div>
          </div>
          <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Caixa do Clube</div>
            <div className="text-base font-bold text-sky-700 tabular-nums mt-0.5">
              {formatMoney(club.balance)}
            </div>
          </div>
        </div>
      </div>

      {feedback && (
        <div className="bg-[#E9F7F0] border border-emerald-200 text-emerald-700 px-4 py-2.5 rounded-lg text-sm font-medium flex items-center justify-between">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-emerald-700 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Urban Projects (Town Building) */}
      <section className="space-y-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Landmark className="w-4 h-4 text-emerald-700" />
            Desenvolvimento Urbano de {town.cityName}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Evolua sua cidade de Vila Local até Metrópole do Futebol. Cada obra amplia estádio, patrocinadores, base e saúde do elenco.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {TOWN_PROJECT_META.map((meta) => {
            const level = town.projects[meta.key];
            const maxed = level >= 5;
            const mayorApproval = town.npcs.find((n) => n.id === 'npc_mayor')?.approval ?? 60;
            const cost = getTownUpgradeCost(meta.key, level, mayorApproval);
            const canAfford = !maxed && club.balance >= cost;

            const projectImg =
              meta.key === 'stadium'
                ? `${import.meta.env.BASE_URL}assets/images/stadium_night.jpg`
                : meta.key === 'communityYouth' || meta.key === 'healthPark'
                  ? `${import.meta.env.BASE_URL}assets/images/training_center.jpg`
                  : `${import.meta.env.BASE_URL}assets/images/hometown_city.jpg`;

            return (
              <div
                key={meta.key}
                className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl overflow-hidden flex flex-col justify-between"
              >
                <div className="h-24 w-full overflow-hidden relative bg-[#F4F7F5]">
                  <img
                    src={projectImg}
                    alt={meta.name}
                    loading="lazy"
                    className="w-full h-full object-cover opacity-80"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-900/45 via-transparent to-transparent" />
                  <span className="absolute bottom-2 right-3 text-xs font-bold text-emerald-700 bg-[#F4F7F5]/85 px-2 py-0.5 rounded tabular-nums">
                    Nv. {level}/5
                  </span>
                </div>

                <div className="p-4 pt-2 flex flex-col justify-between gap-4 flex-1">
                  <div className="space-y-2.5">
                    <h4 className="text-sm font-bold text-slate-900">{meta.name}</h4>

                    <div className="grid grid-cols-5 gap-1">
                      {[1, 2, 3, 4, 5].map((step) => (
                        <div
                          key={step}
                          className={`h-1.5 rounded-sm ${
                            step <= level ? 'bg-emerald-500' : 'bg-[#EDF2EF]'
                          }`}
                        />
                      ))}
                    </div>

                    <p className="text-xs text-slate-500 leading-relaxed">{meta.effect}</p>
                    {meta.key === 'communityYouth' && onOpenCaptureNetwork && (
                      <button
                        type="button"
                        onClick={onOpenCaptureNetwork}
                        className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-700 underline underline-offset-2 cursor-pointer"
                      >
                        Ver escolinha integrada na Rede de Captação →
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={!canAfford}
                    onClick={() => {
                      onUpgradeTown(meta.key);
                      flash(`${meta.name} evoluído para o Nível ${level + 1}!`);
                    }}
                    className={`w-full py-2 px-3 rounded-lg text-xs font-bold transition-colors tabular-nums cursor-pointer ${
                      maxed
                        ? 'bg-[#E9F7F0] text-emerald-700 border border-emerald-200 cursor-default'
                        : canAfford
                          ? 'bg-[#0F764A] hover:bg-[#0B5E3A] text-white'
                          : 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
                    }`}
                  >
                    {maxed
                      ? 'Obra no Nível Máximo'
                      : `Investir ${formatMoney(cost)} (Nv. ${level + 1})`}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Regional Football Memory for User's City */}
      {(() => {
        const mem =
          state.ecosystem?.regionalMemory[
            makeCityMemoryKey(town.cityName, club.country || 'Brasil')
          ];
        if (!mem) return null;
        return (
          <section className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-700" />
                  Identidade Formadora de {town.cityName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Presença da cidade e de seus projetos no ecossistema profissional.
                </p>
              </div>
              <span className="text-xs font-mono font-bold text-emerald-700 tabular-nums">
                Reputação Territorial: {mem.reputationScore}/100
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">Revelados no Pro</div>
                <div className="text-lg font-bold text-slate-900 mt-0.5">{mem.revealedProCount}</div>
              </div>
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">Nível Elite / Série A</div>
                <div className="text-lg font-bold text-emerald-700 mt-0.5">{mem.topTierProCount}</div>
              </div>
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">Solidariedade Gerada</div>
                <div className="text-base font-bold text-amber-700 mt-0.5">
                  {formatMoney(mem.totalSolidarityGenerated)}
                </div>
              </div>
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3">
                <div className="text-slate-500 font-sans">Projetos Ativos</div>
                <div className="text-lg font-bold text-sky-700 mt-0.5">
                  {Object.keys(mem.projectsReputation).length}
                </div>
              </div>
            </div>

            {mem.notablePlayers.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {mem.notablePlayers.slice(0, 5).map((np) => (
                  <div
                    key={np.playerId}
                    className="px-2.5 py-1.5 rounded-lg bg-[#F4F7F5] border border-[#E2E8E5] text-[11px] text-slate-800"
                  >
                    <strong className="text-slate-900">{np.playerName}</strong> · {np.clubName} (T{np.season})
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })()}

      {/* Living Town NPCs */}
      <section className="space-y-3">
        <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <HeartHandshake className="w-4 h-4 text-sky-700" />
          Personagens da Cidade & Aprovação Popular
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {town.npcs.map((npc) => (
            <div
              key={npc.id}
              className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-4 space-y-3"
            >
              <div className="flex items-center gap-3">
                <CharacterPortrait
                  id={npc.id}
                  name={npc.name}
                  role="staff"
                  primaryColor="#0284C7"
                  secondaryColor="#F8FAFC"
                  size={44}
                  age={44}
                />
                <div>
                  <div className="text-[11px] uppercase tracking-wider font-semibold text-sky-700">
                    {npc.role}
                  </div>
                  <div className="text-sm font-bold text-slate-900 mt-0.5">{npc.name}</div>
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-500">Aprovação</span>
                  <span className="font-bold text-slate-900 tabular-nums">{npc.approval}%</span>
                </div>
                <div className="w-full h-2 bg-[#EDF2EF] rounded-sm overflow-hidden">
                  <div
                    className={`h-full ${
                      npc.approval >= 75
                        ? 'bg-emerald-500'
                        : npc.approval >= 50
                          ? 'bg-amber-400'
                          : 'bg-rose-500'
                    }`}
                    style={{ width: `${npc.approval}%` }}
                  />
                </div>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">{npc.perkSummary}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
