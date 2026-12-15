import React, { useMemo, useState } from 'react';
import {
  CaptureOfferTier,
  CaptureScopeLevel,
  Club,
  GameState,
  Player,
  YouthCaptureReport,
  YouthCategoryId,
} from '../types/game';
import {
  CAPTURE_SCOPE_LABELS,
  CAPTURE_SCOPE_ORDER,
  computeClubCaptureWeeklyCost,
  computeLocationYouthPool,
  formatAttributeRangeTen,
  getOpenTrialCost,
  getTrialInvitationCost,
  ORIGIN_SOURCE_LABELS,
  PARTNER_TYPE_LABELS,
  scopeRank,
} from '../engine/regionalCaptureEngine';
import {
  canAssignYouthToCategory,
  getClubYouthPlayers,
  YOUTH_CATEGORY_ORDER,
  YOUTH_CATEGORY_SPECS,
} from '../engine/youthAcademyEngine';
import { isUnattachedYouth } from '../engine/worldPopulationEngine';
import { formatMoney } from '../utils/format';
import { CharacterPortrait } from './CharacterPortrait';
import {
  Binoculars,
  Building2,
  CheckCircle2,
  ClipboardList,
  Compass,
  Eye,
  Handshake,
  Lock,
  MapPin,
  Search,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';

interface RegionalCapturePanelProps {
  state: GameState;
  club: Club;
  onInspectPlayer: (player: Player) => void;
  onTogglePartnership: (partnerId: string) => void;
  onInvestPartnership: (partnerId: string) => void;
  onToggleHireScout: (scoutId: string) => void;
  onAssignScout: (scoutId: string, locationId: string | null) => void;
  onOrganizeTrial: (locationId: string, targetCategory: YouthCategoryId) => void;
  onToggleTrackProspect: (prospectId: string) => void;
  onInviteToTrial: (prospectId: string) => void;
  onOfferAcademySpot: (
    prospectId: string,
    targetCategory: YouthCategoryId,
    offerTier: CaptureOfferTier,
  ) => void;
}

type CaptureSubView = 'prospects' | 'trials_regions' | 'partners' | 'scouts';

const OFFER_TIER_LABELS: Record<CaptureOfferTier, string> = {
  bolsa_padrao: 'Bolsa Formação',
  bolsa_reforcada: 'Bolsa Reforçada + Moradia',
  contrato_profissional: 'Contrato Profissional (16+)',
};

export const RegionalCapturePanel: React.FC<RegionalCapturePanelProps> = ({
  state,
  club,
  onInspectPlayer,
  onTogglePartnership,
  onInvestPartnership,
  onToggleHireScout,
  onAssignScout,
  onOrganizeTrial,
  onToggleTrackProspect,
  onInviteToTrial,
  onOfferAcademySpot,
}) => {
  const net = club.captureNetwork;
  const academy = club.youthAcademy;

  const [subView, setSubView] = useState<CaptureSubView>('prospects');
  const [statusFilter, setStatusFilter] = useState<'disponiveis' | 'avaliacao' | 'todos'>('disponiveis');
  const [searchTerm, setSearchTerm] = useState('');
  const [offerDraftId, setOfferDraftId] = useState<string | null>(null);
  const [offerCategory, setOfferCategory] = useState<YouthCategoryId>('sub17');
  const [offerTier, setOfferTier] = useState<CaptureOfferTier>('bolsa_padrao');

  const unlockedLocations = useMemo(
    () => (net?.accessibleLocations || []).filter((l) => l.unlocked),
    [net],
  );
  const activeCategories = useMemo(
    () =>
      academy
        ? YOUTH_CATEGORY_ORDER.filter((cid) => academy.categories[cid]?.active)
        : [],
    [academy],
  );

  const [trialLocationId, setTrialLocationId] = useState<string>(
    unlockedLocations[0]?.id ?? '',
  );
  const [trialCategory, setTrialCategory] = useState<YouthCategoryId>(
    activeCategories[0] ?? 'sub20',
  );

  const costBreakdown = useMemo(() => computeClubCaptureWeeklyCost(club), [club]);

  const categoryUsage = useMemo(() => {
    const map: Record<YouthCategoryId, { count: number; max: number; active: boolean }> = {
      sub15: { count: 0, max: 0, active: false },
      sub17: { count: 0, max: 0, active: false },
      sub18: { count: 0, max: 0, active: false },
      sub20: { count: 0, max: 0, active: false },
    };
    if (!academy) return map;
    for (const cid of YOUTH_CATEGORY_ORDER) {
      map[cid] = {
        count: getClubYouthPlayers(state.players, club.id, cid).length,
        max: academy.categories[cid].maxCapacity,
        active: academy.categories[cid].active,
      };
    }
    return map;
  }, [academy, state.players, club.id]);

  if (!net || !academy) {
    return (
      <div className="bg-[#121A22] border border-white/10 rounded-xl p-6 text-sm text-slate-300">
        Rede regional de captação indisponível para este clube.
      </div>
    );
  }

  const effectiveTrialLocId =
    unlockedLocations.some((l) => l.id === trialLocationId)
      ? trialLocationId
      : unlockedLocations[0]?.id ?? '';
  const selectedTrialLoc = unlockedLocations.find((l) => l.id === effectiveTrialLocId);
  const effectiveTrialCat = activeCategories.includes(trialCategory)
    ? trialCategory
    : activeCategories[0] ?? 'sub20';

  const totalYouthTrackedByPartners = net.partnerships
    .filter((p) => p.active)
    .reduce((sum, p) => sum + p.estimatedYouthTracked, 0);

  const allReports = net.reports.filter((r) => Boolean(state.players[r.prospectId]));
  const availableReports = allReports.filter((r) => {
    const p = state.players[r.prospectId];
    return p && isUnattachedYouth(p);
  });
  const inTrialCount = availableReports.filter((r) => r.trialStatus === 'em_avaliacao').length;

  const filteredReports = allReports
    .filter((r) => {
      const p = state.players[r.prospectId];
      if (!p) return false;
      if (statusFilter === 'disponiveis' && !isUnattachedYouth(p)) return false;
      if (statusFilter === 'avaliacao' && r.trialStatus !== 'em_avaliacao' && !r.trackingActive) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const hit =
          p.name.toLowerCase().includes(q) ||
          r.locationName.toLowerCase().includes(q) ||
          r.sourceName.toLowerCase().includes(q) ||
          p.position.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const pA = state.players[a.prospectId];
      const pB = state.players[b.prospectId];
      const availA = pA && isUnattachedYouth(pA) ? 1 : 0;
      const availB = pB && isUnattachedYouth(pB) ? 1 : 0;
      if (availB !== availA) return availB - availA;
      if (b.trialStatus === 'em_avaliacao' && a.trialStatus !== 'em_avaliacao') return 1;
      if (a.trialStatus === 'em_avaliacao' && b.trialStatus !== 'em_avaliacao') return -1;
      return b.lastUpdatedRound - a.lastUpdatedRound || b.knowledge - a.knowledge;
    });

  const trialCooldownLeft =
    net.lastTrialSeason === state.season && net.lastTrialRound !== undefined
      ? Math.max(0, 3 - (state.currentRound - net.lastTrialRound))
      : 0;

  const openOfferEditor = (rep: YouthCaptureReport, prospect: Player) => {
    const compatible = activeCategories.filter((cid) =>
      canAssignYouthToCategory(prospect.age, cid, true),
    );
    setOfferCategory(compatible[0] ?? rep.recommendedCategory);
    setOfferTier('bolsa_padrao');
    setOfferDraftId(offerDraftId === prospect.id ? null : prospect.id);
  };

  return (
    <div className="space-y-5">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#121A22] border border-white/10 rounded-xl p-4">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">
            Alcance da Rede
          </div>
          <div className="text-xl font-bold text-white mt-1">
            {CAPTURE_SCOPE_LABELS[net.maxScope]}
          </div>
          <div className="text-xs text-slate-400 font-mono tabular-nums mt-1">
            {unlockedLocations.length}/{net.accessibleLocations.length} localidades ativas · Base Nv.{club.facilities.youth}
          </div>
        </div>

        <div className="bg-[#121A22] border border-white/10 rounded-xl p-4">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">
            Escolinhas & Parceiros
          </div>
          <div className="text-xl font-bold text-emerald-400 font-mono tabular-nums mt-1">
            {costBreakdown.activePartnershipsCount}/{net.partnerships.length}
          </div>
          <div className="text-xs text-slate-400 font-mono tabular-nums mt-1">
            ~{totalYouthTrackedByPartners.toLocaleString('pt-BR')} jovens na base parceira
          </div>
        </div>

        <div className="bg-[#121A22] border border-white/10 rounded-xl p-4">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">
            Radar de Jovens
          </div>
          <div className="text-xl font-bold text-white font-mono tabular-nums mt-1">
            {availableReports.length} disponíveis
          </div>
          <div className="text-xs text-slate-400 font-mono tabular-nums mt-1">
            {inTrialCount} em avaliação · {net.seasonSigningsCount} captados na temp.
          </div>
        </div>

        <div className="bg-[#121A22] border border-white/10 rounded-xl p-4">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">
            Custo Semanal da Rede
          </div>
          <div className="text-xl font-bold text-amber-300 font-mono tabular-nums mt-1">
            {formatMoney(costBreakdown.totalWeeklyCost, false)}
          </div>
          <div className="text-xs text-slate-400 font-mono tabular-nums mt-1">
            Parceiros {formatMoney(costBreakdown.partnershipsWeekly, false)} · Equipe {formatMoney(costBreakdown.scoutsWeekly, false)}
          </div>
        </div>
      </div>

      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'prospects' as const, label: 'Jovens Observados', count: availableReports.length, icon: Binoculars },
            { id: 'trials_regions' as const, label: 'Peneiras & Regiões', count: unlockedLocations.length, icon: Compass },
            { id: 'partners' as const, label: 'Escolinhas & Parceiros', count: costBreakdown.activePartnershipsCount, icon: Handshake },
            { id: 'scouts' as const, label: 'Equipe de Captação', count: costBreakdown.hiredScoutsCount, icon: Users },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubView(tab.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition cursor-pointer ${
                  active
                    ? 'bg-emerald-600 text-white'
                    : 'bg-[#121A22] text-slate-300 hover:bg-[#19232E] border border-white/10'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                <span className="font-mono tabular-nums text-[11px] opacity-80">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="text-xs text-slate-400">
          Cidade sede: <strong className="text-slate-200">{state.town.cityName}/{state.town.stateCode}</strong> ·{' '}
          <span className="font-mono tabular-nums">
            {state.town.population.toLocaleString('pt-BR')} hab.
          </span>{' '}
          · Escolinhas da Cidade Nv.{state.town.projects.communityYouth}/5
        </div>
      </div>

      {/* SUB-VIEW 1: OBSERVED PROSPECTS & REPORTS */}
      {subView === 'prospects' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'disponiveis', label: 'Disponíveis' },
                  { id: 'avaliacao', label: 'Em Avaliação / Acompanhando' },
                  { id: 'todos', label: 'Histórico Completo' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    statusFilter === f.id
                      ? 'bg-[#1E2A36] text-white border border-emerald-500/40'
                      : 'bg-[#121A22] text-slate-400 hover:text-slate-200 border border-white/8'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar nome, cidade, posição..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg bg-[#0B1117] border border-white/10 text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500/50"
              />
            </div>
          </div>

          {filteredReports.length === 0 ? (
            <div className="bg-[#121A22] border border-white/10 rounded-xl p-8 text-center space-y-2">
              <p className="text-sm text-slate-200 font-medium">
                Nenhum jovem neste filtro no momento.
              </p>
              <p className="text-xs text-slate-400">
                Organize uma peneira aberta em &ldquo;Peneiras &amp; Regiões&rdquo; ou avance rodadas com sua equipe de captação designada.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredReports.map((rep) => {
                const prospect = state.players[rep.prospectId];
                if (!prospect) return null;
                const available = isUnattachedYouth(prospect);
                const rivalNames = rep.interestedClubIds
                  .map((id) => state.clubs[id]?.shortName)
                  .filter(Boolean);
                const trialCost = getTrialInvitationCost(club, rep.scope);
                const compatibleCategories = activeCategories.filter((cid) =>
                  canAssignYouthToCategory(prospect.age, cid, true),
                );
                const isOfferOpen = offerDraftId === prospect.id;

                const keyAttrs: Array<{ key: keyof typeof rep.estimatedAttributes; label: string }> =
                  prospect.position === 'GOL'
                    ? [
                        { key: 'goalkeeping', label: 'Goleiro' },
                        { key: 'vision', label: 'Visão' },
                        { key: 'passing', label: 'Passe' },
                        { key: 'strength', label: 'Força' },
                      ]
                    : [
                        { key: 'pace', label: 'Ritmo' },
                        { key: 'passing', label: 'Passe' },
                        { key: 'dribbling', label: 'Drible' },
                        { key: 'finishing', label: 'Finaliz.' },
                        { key: 'tackling', label: 'Desarme' },
                      ];

                return (
                  <div
                    key={`${rep.clubId}_${rep.prospectId}`}
                    className="bg-[#121A22] border border-white/10 rounded-xl p-4 space-y-3"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() => onInspectPlayer(prospect)}
                          className="shrink-0 cursor-pointer"
                          title="Abrir dossiê do jovem"
                        >
                          <CharacterPortrait
                            id={prospect.id}
                            name={prospect.name}
                            role="player"
                            primaryColor="#10B981"
                            secondaryColor="#F8FAFC"
                            size={44}
                            age={prospect.age}
                          />
                        </button>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <button
                              type="button"
                              onClick={() => onInspectPlayer(prospect)}
                              className="text-sm font-bold text-white hover:text-emerald-300 transition cursor-pointer truncate"
                            >
                              {prospect.name}
                            </button>
                            <span className="text-xs font-mono font-semibold text-emerald-400">
                              {prospect.position}
                            </span>
                            <span className="text-xs text-slate-400 font-mono tabular-nums">
                              {prospect.age} anos
                            </span>
                            <span className="text-xs text-slate-500">·</span>
                            <span className="text-xs text-slate-300">
                              {rep.observedProfile}
                            </span>
                          </div>
                          <div className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span>
                              Origem: <strong className="text-slate-200">{rep.locationName}</strong> ({CAPTURE_SCOPE_LABELS[rep.scope]})
                            </span>
                            <span>·</span>
                            <span>{rep.sourceName}</span>
                            <span>·</span>
                            <span>{ORIGIN_SOURCE_LABELS[rep.source]}</span>
                          </div>
                          <div className="text-[11px] text-slate-400 mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                            <span>
                              Leitura:{' '}
                              <strong className="text-slate-200 font-mono tabular-nums">
                                {rep.knowledge}%
                              </strong>{' '}
                              (margem ±{rep.uncertaintyTenScale.toFixed(1).replace('.', ',')})
                            </span>
                            {rep.trialStatus === 'em_avaliacao' && (
                              <span className="text-sky-300 font-semibold">
                                Em avaliação no CT ({rep.trialRoundsLeft} rod. restante{rep.trialRoundsLeft === 1 ? '' : 's'})
                              </span>
                            )}
                            {rep.trialStatus === 'concluida' && available && (
                              <span className="text-emerald-300 font-semibold">
                                Avaliação no CT concluída
                              </span>
                            )}
                            {rivalNames.length > 0 && available && (
                              <span className="text-amber-300">
                                Concorrência: {rivalNames.join(', ')}
                              </span>
                            )}
                            {!available && (
                              <span
                                className={
                                  rep.offerStatus === 'aceita'
                                    ? 'text-emerald-400 font-semibold'
                                    : 'text-rose-300 font-semibold'
                                }
                              >
                                {rep.offerFeedback ||
                                  (prospect.clubId === club.id
                                    ? 'Integrado à sua base'
                                    : `Assinou com ${state.clubs[prospect.clubId || '']?.name || 'outro clube'}`)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Right side qualitative projection (never raw potential!) */}
                      <div className="flex flex-wrap items-center gap-4 lg:justify-end shrink-0">
                        <div className="text-left lg:text-right">
                          <div className="text-[10px] uppercase tracking-wider text-slate-400">
                            Projeção Estimada
                          </div>
                          <div className="text-sm font-bold text-emerald-300">
                            {rep.estimatedPotentialBand}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            Categoria sugerida: {YOUTH_CATEGORY_SPECS[rep.recommendedCategory].label}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Estimated 0-10 Attribute Ranges & Observed Notes */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-2 border-t border-white/8 items-center">
                      <div className="lg:col-span-7 flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono tabular-nums">
                        {keyAttrs.map(({ key, label }) => {
                          const rng = rep.estimatedAttributes[key];
                          return (
                            <span key={key} className="text-slate-300">
                              <span className="text-slate-500 font-sans mr-1">{label}</span>
                              <strong className="text-white">
                                {formatAttributeRangeTen(rng.min, rng.max)}
                              </strong>
                            </span>
                          );
                        })}
                        {rep.discoveredTraits.length > 0 && (
                          <span className="text-sky-300 font-sans">
                            Traços: {rep.discoveredTraits.join(' · ')}
                          </span>
                        )}
                      </div>

                      {/* Action buttons */}
                      <div className="lg:col-span-5 flex flex-wrap items-center lg:justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => onInspectPlayer(prospect)}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#19232E] hover:bg-[#233140] border border-white/10 text-slate-200 cursor-pointer"
                        >
                          Dossiê
                        </button>

                        {available && (
                          <>
                            <button
                              type="button"
                              onClick={() => onToggleTrackProspect(prospect.id)}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 cursor-pointer ${
                                rep.trackingActive
                                  ? 'bg-sky-950/50 border-sky-500/40 text-sky-200'
                                  : 'bg-[#19232E] hover:bg-[#233140] border-white/10 text-slate-300'
                              }`}
                            >
                              <Eye className="w-3.5 h-3.5" />
                              {rep.trackingActive ? 'Acompanhando' : 'Acompanhar'}
                            </button>

                            {rep.trialStatus === 'nenhum' && (
                              <button
                                type="button"
                                onClick={() => onInviteToTrial(prospect.id)}
                                className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#19232E] hover:bg-[#233140] border border-white/10 text-sky-300 cursor-pointer"
                              >
                                Avaliar no CT ({formatMoney(trialCost, false)})
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => openOfferEditor(rep, prospect)}
                              disabled={compatibleCategories.length === 0}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-400 text-white flex items-center gap-1.5 cursor-pointer"
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                              Oferecer Vaga
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {rep.offerFeedback && available && rep.offerStatus === 'recusada' && (
                      <div className="text-xs text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded-lg px-3 py-2">
                        {rep.offerFeedback}
                      </div>
                    )}

                    {/* Inline Offer Form */}
                    {isOfferOpen && available && (
                      <div className="bg-[#0B1117] border border-emerald-500/30 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1">
                          <div>
                            <label className="block text-[11px] text-slate-400 mb-1">
                              Categoria de destino
                            </label>
                            <select
                              value={offerCategory}
                              onChange={(e) => setOfferCategory(e.target.value as YouthCategoryId)}
                              className="w-full px-3 py-2 text-xs rounded-lg bg-[#121A22] border border-white/12 text-white"
                            >
                              {compatibleCategories.map((cid) => {
                                const u = categoryUsage[cid];
                                return (
                                  <option key={cid} value={cid}>
                                    {YOUTH_CATEGORY_SPECS[cid].label} ({u.count}/{u.max} vagas)
                                  </option>
                                );
                              })}
                            </select>
                          </div>

                          <div>
                            <label className="block text-[11px] text-slate-400 mb-1">
                              Condição da proposta
                            </label>
                            <select
                              value={offerTier}
                              onChange={(e) => setOfferTier(e.target.value as CaptureOfferTier)}
                              className="w-full px-3 py-2 text-xs rounded-lg bg-[#121A22] border border-white/12 text-white"
                            >
                              <option value="bolsa_padrao">{OFFER_TIER_LABELS.bolsa_padrao}</option>
                              <option value="bolsa_reforcada">{OFFER_TIER_LABELS.bolsa_reforcada}</option>
                              {prospect.age >= 16 && (
                                <option value="contrato_profissional">
                                  {OFFER_TIER_LABELS.contrato_profissional}
                                </option>
                              )}
                            </select>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setOfferDraftId(null)}
                            className="px-3 py-2 rounded-lg text-xs font-medium bg-[#19232E] text-slate-300 cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onOfferAcademySpot(prospect.id, offerCategory, offerTier);
                              setOfferDraftId(null);
                            }}
                            className="px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                          >
                            Enviar Proposta
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUB-VIEW 2: OPEN TRIALS & GEOGRAPHIC NETWORK */}
      {subView === 'trials_regions' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Open Trial Organizer */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-[#121A22] border border-white/10 rounded-xl p-5 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-emerald-400" />
                  Organizar Peneira Aberta
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Avalia jovens da cidade e municípios vizinhos conforme população, faixa etária e reputação do clube. Resultados dependem da leitura da sua equipe e podem conter erros.
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Localidade acessível
                  </label>
                  <select
                    value={effectiveTrialLocId}
                    onChange={(e) => setTrialLocationId(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg bg-[#0B1117] border border-white/12 text-white"
                  >
                    {unlockedLocations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} ({loc.stateOrCountry}) · {CAPTURE_SCOPE_LABELS[loc.scope]} · {loc.population.toLocaleString('pt-BR')} hab.
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Categoria alvo
                  </label>
                  <select
                    value={effectiveTrialCat}
                    onChange={(e) => setTrialCategory(e.target.value as YouthCategoryId)}
                    className="w-full px-3 py-2 text-xs rounded-lg bg-[#0B1117] border border-white/12 text-white"
                  >
                    {activeCategories.map((cid) => {
                      const spec = YOUTH_CATEGORY_SPECS[cid];
                      const u = categoryUsage[cid];
                      return (
                        <option key={cid} value={cid}>
                          {spec.label} ({spec.minAge}–{spec.maxAge} anos · {u.count}/{u.max} atletas)
                        </option>
                      );
                    })}
                  </select>
                </div>

                {selectedTrialLoc && (
                  <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3 text-xs space-y-1 font-mono tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-slate-400 font-sans">Base demográfica jovem (13–19a)</span>
                      <span className="text-white">
                        ~{computeLocationYouthPool(selectedTrialLoc).toLocaleString('pt-BR')} atletas potenciais
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400 font-sans">Tradição futebolística local</span>
                      <span className="text-emerald-400">{selectedTrialLoc.footballTradition}/100</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400 font-sans">Custo operacional da peneira</span>
                      <span className="text-amber-300">
                        {formatMoney(getOpenTrialCost(club, selectedTrialLoc), false)}
                      </span>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={!selectedTrialLoc || trialCooldownLeft > 0}
                  onClick={() => {
                    if (selectedTrialLoc) {
                      onOrganizeTrial(selectedTrialLoc.id, effectiveTrialCat);
                      setSubView('prospects');
                    }
                  }}
                  className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-400 text-white transition cursor-pointer"
                >
                  {trialCooldownLeft > 0
                    ? `Aguarde ${trialCooldownLeft} rodada(s) para nova peneira`
                    : selectedTrialLoc
                      ? `Realizar Peneira em ${selectedTrialLoc.name}`
                      : 'Sem localidade disponível'}
                </button>
              </div>
            </div>

            {/* Recent Trials Log */}
            <div className="bg-[#121A22] border border-white/10 rounded-xl p-5 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Peneiras Realizadas
              </h3>
              {net.trials.length === 0 ? (
                <p className="text-xs text-slate-400">
                  Nenhuma peneira aberta realizada nesta carreira ainda.
                </p>
              ) : (
                <div className="divide-y divide-white/8">
                  {net.trials.slice(0, 6).map((t) => (
                    <div key={t.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <div className="font-semibold text-white">
                          {t.locationName} · {YOUTH_CATEGORY_SPECS[t.targetCategory].label}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                          T{t.season} R{t.round} · {t.participantsCount} inscritos · {t.discoveredProspectIds.length} destacados
                        </div>
                      </div>
                      <span className="font-mono tabular-nums text-slate-300">
                        {formatMoney(t.cost, false)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Geographic Reach Map Table */}
          <div className="lg:col-span-7 bg-[#121A22] border border-white/10 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <MapPin className="w-4 h-4 text-emerald-400" />
                Regiões & Zonas de Captação
              </h3>
              <span className="text-xs text-slate-400">
                Alcance atual: <strong className="text-emerald-300">{CAPTURE_SCOPE_LABELS[net.maxScope]}</strong>
              </span>
            </div>

            <div className="space-y-4">
              {CAPTURE_SCOPE_ORDER.map((scope: CaptureScopeLevel) => {
                const locs = net.accessibleLocations.filter((l) => l.scope === scope);
                if (locs.length === 0) return null;
                const scopeUnlocked = scopeRank(scope) <= scopeRank(net.maxScope);
                return (
                  <div key={scope} className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-200 uppercase tracking-wider text-[11px]">
                        Escala {CAPTURE_SCOPE_LABELS[scope]}
                      </span>
                      {!scopeUnlocked && (
                        <span className="text-[11px] text-slate-400 flex items-center gap-1">
                          <Lock className="w-3 h-3" />
                          {locs[0].unlockRequirement}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {locs.map((loc) => (
                        <div
                          key={loc.id}
                          className={`rounded-lg border p-3 text-xs ${
                            loc.unlocked
                              ? 'bg-[#0B1117] border-white/10'
                              : 'bg-[#0B1117]/50 border-white/6 opacity-65'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-white truncate">
                              {loc.name}
                            </span>
                            <span className="text-[11px] font-mono text-slate-400 shrink-0">
                              {loc.distanceKm === 0 ? 'Sede' : `${loc.distanceKm} km`}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1">
                            {loc.population.toLocaleString('pt-BR')} hab. · Jovens {Math.round(loc.youthAgeShare * 100)}% · Tradição {loc.footballTradition}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* SUB-VIEW 3: GRASSROOTS SCHOOLS & PARTNERSHIPS */}
      {subView === 'partners' && (
        <div className="space-y-3">
          <div className="bg-[#121A22] border border-white/10 rounded-xl p-4 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-2">
            <span>
              Convênios com escolinhas, escolas e projetos ampliam o universo de jovens observados e a fidelidade local — sem gerar craques automáticos.
            </span>
            <span className="font-mono tabular-nums text-slate-400">
              Custo semanal atual: <strong className="text-amber-300">{formatMoney(costBreakdown.partnershipsWeekly, false)}</strong>
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {net.partnerships.map((partner) => {
              const loc = net.accessibleLocations.find((l) => l.id === partner.locationId);
              const locked = Boolean(loc && !loc.unlocked);
              const activationFee = Math.max(15_000, partner.weeklyCost * 3);
              const investCost = Math.max(25_000, partner.weeklyCost * 5);

              return (
                <div
                  key={partner.id}
                  className={`bg-[#121A22] border rounded-xl p-4 space-y-3 ${
                    partner.active ? 'border-emerald-500/35' : 'border-white/10'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        <h4 className="text-sm font-bold text-white truncate">
                          {partner.name}
                        </h4>
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        {PARTNER_TYPE_LABELS[partner.type]} · {partner.locationName} ({CAPTURE_SCOPE_LABELS[partner.scope]}) · {partner.ageRange[0]}–{partner.ageRange[1]} anos
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-semibold shrink-0 ${
                        partner.active
                          ? 'text-emerald-400'
                          : locked
                            ? 'text-slate-500'
                            : 'text-slate-400'
                      }`}
                    >
                      {partner.active ? 'Convênio Ativo' : locked ? 'Região Bloqueada' : 'Disponível'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 bg-[#0B1117] border border-white/8 rounded-lg p-2.5 text-xs font-mono tabular-nums">
                    <div>
                      <div className="text-[10px] text-slate-400 font-sans">Jovens / Cap.</div>
                      <div className="font-bold text-white">
                        ~{partner.estimatedYouthTracked} · {partner.observationCapacity}/temp
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 font-sans">Estrutura / Rel.</div>
                      <div className="font-bold text-sky-300">
                        {partner.structureQuality} / {partner.relationship}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 font-sans">Manutenção</div>
                      <div className="font-bold text-amber-300">
                        {formatMoney(partner.weeklyCost, false)}/sem
                      </div>
                    </div>
                  </div>

                  {partner.isMunicipalHometown && (
                    <div className="text-[11px] text-emerald-300/90">
                      Integrada diretamente às Escolinhas Comunitárias da Cidade (Nv.{state.town.projects.communityYouth}/5 em Cidade &amp; Dono).
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    {partner.active && (
                      <button
                        type="button"
                        onClick={() => onInvestPartnership(partner.id)}
                        disabled={partner.structureQuality >= 94 && partner.relationship >= 96}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#19232E] hover:bg-[#233140] disabled:opacity-45 border border-white/10 text-sky-300 cursor-pointer"
                      >
                        Reforçar Estrutura ({formatMoney(investCost, false)})
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => onTogglePartnership(partner.id)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-40 ${
                        partner.active
                          ? 'bg-[#19232E] hover:bg-rose-950/60 border border-white/10 text-slate-300 hover:text-rose-300'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      {partner.active
                        ? 'Encerrar Convênio'
                        : locked
                          ? 'Desbloqueie a Região'
                          : `Firmar Convênio (${formatMoney(activationFee, false)})`}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SUB-VIEW 4: CAPTURE SCOUTS STAFF */}
      {subView === 'scouts' && (
        <div className="space-y-3">
          <div className="bg-[#121A22] border border-white/10 rounded-xl p-4 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-2">
            <span>
              Profissionais de captação observam localidades continuamente, refinam relatórios e ampliam o alcance geográfico da base.
            </span>
            <span className="font-mono tabular-nums text-slate-400">
              Folha de captação: <strong className="text-amber-300">{formatMoney(costBreakdown.scoutsWeekly, false)}/sem</strong>
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {net.scouts.map((scout) => {
              const eligibleLocs = unlockedLocations.filter(
                (l) => scopeRank(l.scope) <= scopeRank(scout.networkReach),
              );
              const hiringFee = Math.max(15_000, scout.weeklyWage * 3);

              return (
                <div
                  key={scout.id}
                  className={`bg-[#121A22] border rounded-xl p-4 space-y-3 ${
                    scout.hired ? 'border-emerald-500/35' : 'border-white/10'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-bold text-white flex items-center gap-2">
                        <UserCheck className="w-4 h-4 text-emerald-400" />
                        {scout.name}
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        {scout.role} · Alcance {CAPTURE_SCOPE_LABELS[scout.networkReach]}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums text-xs">
                      <div className="text-amber-300 font-bold">
                        {formatMoney(scout.weeklyWage, false)}/sem
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {scout.hired ? 'Contratado' : 'Disponível'}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 bg-[#0B1117] border border-white/8 rounded-lg p-2.5 text-xs font-mono tabular-nums">
                    <div>
                      <div className="text-[10px] text-slate-400 font-sans">Aval. Atual</div>
                      <div className="font-bold text-white">{scout.judgingAbility}/20</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 font-sans">Aval. Potencial</div>
                      <div className="font-bold text-emerald-400">{scout.judgingPotential}/20</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 font-sans">Progresso</div>
                      <div className="font-bold text-sky-300">
                        {scout.hired ? `${scout.missionProgress}%` : '—'}
                      </div>
                    </div>
                  </div>

                  {scout.hired && (
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Localidade designada
                      </label>
                      <select
                        value={scout.assignedLocationId ?? ''}
                        onChange={(e) =>
                          onAssignScout(scout.id, e.target.value || null)
                        }
                        className="w-full px-3 py-2 text-xs rounded-lg bg-[#0B1117] border border-white/12 text-white"
                      >
                        <option value="">Sem destino fixo</option>
                        {eligibleLocs.map((loc) => (
                          <option key={loc.id} value={loc.id}>
                            {loc.name} ({CAPTURE_SCOPE_LABELS[loc.scope]})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1">
                    {scout.hired ? (
                      <span className="text-[11px] text-emerald-400 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Em atividade na rede
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-400">
                        Taxa inicial: {formatMoney(hiringFee, false)}
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => onToggleHireScout(scout.id)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                        scout.hired
                          ? 'bg-[#19232E] hover:bg-rose-950/60 border border-white/10 text-slate-300 hover:text-rose-300'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      {scout.hired ? 'Desligar' : 'Contratar'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
