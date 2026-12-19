import React, { useState } from 'react';
import { Crown, Sparkles, TrendingUp, Users, Wallet, X } from 'lucide-react';
import { GameState } from '../types/game';
import { formatMoney } from '../utils/format';
import { CharacterPortrait } from './CharacterPortrait';

interface OwnerProfileViewProps {
  state: GameState;
  onBuyAsset: (assetId: string) => void;
  onInjectCapital: (amount: number) => void;
  onPromoteHeir: (heirId: string) => void;
  onPassTorch: (heirId: string) => void;
}

export const OwnerProfileView: React.FC<OwnerProfileViewProps> = ({
  state,
  onBuyAsset,
  onInjectCapital,
  onPromoteHeir,
  onPassTorch,
}) => {
  const [feedback, setFeedback] = useState<string | null>(null);

  const club = state.clubs[state.userClubId];
  const { owner } = state;

  const totalPassiveIncome = owner.assets
    .filter((a) => a.owned)
    .reduce((sum, a) => sum + a.weeklyPassiveIncome, 0);
  const totalPrestige = owner.assets
    .filter((a) => a.owned)
    .reduce((sum, a) => sum + a.prestigeBonus, 45);
  const weeklyDividend = Math.max(
    35_000,
    Math.round((club.sponsorWeekly + club.tvRightsWeekly) * 0.04),
  );

  const flash = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 3500);
  };

  return (
    <div className="space-y-6">
      {/* Owner Personal (PF) Header */}
      <div className="bg-white border border-[#E2E8E5] rounded-xl p-5 shadow-[var(--shadow-card)] flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-center gap-4 min-w-0">
          <CharacterPortrait
            id="owner_president"
            name={owner.name}
            role="owner"
            primaryColor={club.primaryColor}
            secondaryColor={club.secondaryColor}
            size={64}
            age={owner.age}
          />
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-700">
              <Crown className="w-4 h-4 shrink-0" />
              <span>Proprietário · Pessoa Física & Dinastia</span>
            </div>
            <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight truncate">
              {owner.name}
            </h2>
            <p className="text-sm text-slate-600">
              {owner.age} anos · {owner.generation}ª Geração · Proprietário do{' '}
              <span className="text-slate-900 font-semibold">{club.name}</span>
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
          <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Patrimônio Pessoal</div>
            <div className="text-base font-bold text-amber-700 tabular-nums mt-0.5">
              {formatMoney(owner.personalWealth)}
            </div>
          </div>
          <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Dividendos</div>
            <div className="text-base font-bold text-emerald-700 tabular-nums mt-0.5">
              +{formatMoney(weeklyDividend)}/sem
            </div>
          </div>
          <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Renda Passiva</div>
            <div className="text-base font-bold text-amber-700 tabular-nums mt-0.5">
              +{formatMoney(totalPassiveIncome)}/sem
            </div>
          </div>
          <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Prestígio</div>
            <div className="text-base font-bold text-slate-900 tabular-nums mt-0.5">
              {Math.min(100, totalPrestige)}/100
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-amber-700 flex items-center gap-1.5">
                <Wallet className="w-4 h-4" />
                Patrimônio Pessoal do Dono
              </div>
              <div className="text-3xl font-extrabold text-slate-900 tabular-nums mt-1">
                {formatMoney(owner.personalWealth)}
              </div>
            </div>
            <div className="text-right text-xs text-slate-500 space-y-1 tabular-nums">
              <div>
                Dividendos: <span className="text-emerald-700 font-semibold">+{formatMoney(weeklyDividend)}/sem</span>
              </div>
              <div>
                Renda Passiva: <span className="text-amber-700 font-semibold">+{formatMoney(totalPassiveIncome)}/sem</span>
              </div>
              <div>
                Prestígio: <span className="text-slate-900 font-semibold">{Math.min(100, totalPrestige)}/100</span>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-[#E2E8E5] space-y-2">
            <div className="text-xs font-semibold text-slate-700">
              Aportar Capital Pessoal no {club.shortName} (PF → PJ · 70% vai para Orçamento de Transferências)
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[500_000, 2_000_000, 5_000_000].map((amt) => {
                const canInject = owner.personalWealth >= amt;
                return (
                  <button
                    key={amt}
                    type="button"
                    disabled={!canInject}
                    onClick={() => {
                      onInjectCapital(amt);
                      flash(`Aporte pessoal de ${formatMoney(amt)} injetado no caixa do clube!`);
                    }}
                    className={`py-2 px-2.5 rounded-lg text-xs font-bold tabular-nums transition-colors cursor-pointer ${
                      canInject
                        ? 'bg-amber-50 hover:bg-amber-500/30 text-amber-700 border border-amber-200'
                        : 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
                    }`}
                  >
                    +{formatMoney(amt)}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
              <Users className="w-4 h-4" />
              Dinastia Familiar · {owner.generation}ª Geração
            </div>
            <span className="text-xs text-slate-500">
              {owner.name} ({owner.age} anos)
            </span>
          </div>

          <div className="space-y-3">
            {owner.heirs.map((heir) => {
              const canPromote =
                !heir.promotedToSquad &&
                heir.age >= 17 &&
                heir.ambition === 'Promessa da Base';
              const canSucceed = heir.age >= 18;
              return (
                <div
                  key={heir.id}
                  className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <span>{heir.name}</span>
                      <span className="text-xs font-semibold text-amber-700 tabular-nums">
                        {heir.age} anos
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Vocação: <span className="text-slate-800 font-semibold">{heir.ambition}</span> · Talento:{' '}
                      <span className="text-emerald-700 font-semibold tabular-nums">{heir.talent}</span>
                      {heir.promotedToSquad && (
                        <span className="ml-2 text-emerald-700 font-semibold">• No elenco principal</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {heir.ambition === 'Promessa da Base' && !heir.promotedToSquad && (
                      <button
                        type="button"
                        disabled={!canPromote}
                        onClick={() => {
                          onPromoteHeir(heir.id);
                          flash(`${heir.name} promovido ao elenco profissional!`);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                          canPromote
                            ? 'bg-[#0F764A] hover:bg-[#0B5E3A] text-white'
                            : 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        {canPromote ? 'Promover ao Elenco' : 'Promover (17+ anos)'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!canSucceed}
                      onClick={() => {
                        onPassTorch(heir.id);
                        flash(`Sucessão concluída! ${heir.name} assume a presidência na ${owner.generation + 1}ª Geração!`);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        canSucceed
                          ? 'bg-amber-50 hover:bg-amber-500/30 text-amber-700 border border-amber-200'
                          : 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
                      }`}
                    >
                      {canSucceed ? 'Passar Bastão' : 'Sucessão (18+)'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <section className="space-y-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-amber-700" />
            Ativos Pessoais & Negócios na Cidade
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Use seu patrimônio pessoal para adquirir negócios locais e propriedades que geram renda semanal independente do caixa do clube.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {owner.assets.map((asset) => {
            const canBuy = !asset.owned && owner.personalWealth >= asset.cost;
            const lowerName = `${asset.name} ${asset.category}`.toLowerCase();
            const assetImg =
              /fazenda|haras|agro|sítio|campo/.test(lowerName)
                ? `${import.meta.env.BASE_URL}assets/images/rural_estate.jpg`
                : /mansão|casa|cobertura|residência|imóvel|apartamento/.test(lowerName)
                  ? `${import.meta.env.BASE_URL}assets/images/owner_mansion.jpg`
                  : `${import.meta.env.BASE_URL}assets/images/hometown_city.jpg`;
            return (
              <div
                key={asset.id}
                className={`bg-[#F8FAF9] border rounded-xl overflow-hidden flex flex-col justify-between ${
                  asset.owned ? 'border-amber-200' : 'border-[#E2E8E5]'
                }`}
              >
                <div className="h-28 w-full relative bg-[#F4F7F5] overflow-hidden">
                  <img
                    src={assetImg}
                    alt={asset.name}
                    loading="lazy"
                    className="w-full h-full object-cover opacity-85"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#111B2E] via-transparent to-transparent" />
                  <span className="absolute top-2.5 right-3 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[#F4F7F5]/85 text-slate-800 border border-[#E2E8E5]">
                    {asset.category}
                  </span>
                </div>

                <div className="p-4 pt-2 flex flex-col justify-between gap-4 flex-1">
                  <div className="space-y-1.5">
                    <h4 className="text-sm font-bold text-slate-900">{asset.name}</h4>
                    <div className="flex items-center justify-between text-xs pt-1 tabular-nums">
                      <span className="text-emerald-700 font-semibold">
                        Renda: +{formatMoney(asset.weeklyPassiveIncome)}/sem
                      </span>
                      <span className="text-amber-700 font-semibold flex items-center gap-1">
                        <Sparkles className="w-3 h-3" /> +{asset.prestigeBonus} prestígio
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={asset.owned || !canBuy}
                    onClick={() => {
                      onBuyAsset(asset.id);
                      flash(`${asset.name} adquirido para seu patrimônio pessoal!`);
                    }}
                    className={`w-full py-2 px-3 rounded-lg text-xs font-bold transition-colors tabular-nums cursor-pointer ${
                      asset.owned
                        ? 'bg-amber-50 text-amber-700 border border-amber-200 cursor-default'
                        : canBuy
                          ? 'bg-[#0F764A] hover:bg-[#0B5E3A] text-white'
                          : 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
                    }`}
                  >
                    {asset.owned ? 'Ativo Adquirido' : `Comprar por ${formatMoney(asset.cost)}`}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
