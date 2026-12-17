import React, { useEffect, useMemo, useState } from 'react';
import {
  CaptureOfferTier,
  Club,
  GameState,
  Player,
  PlayingProfile,
  Position,
  YouthCategoryId,
  YouthContractType,
  YouthDevelopmentTrend,
  YouthSpecialProgramType,
  YouthStaffTier,
  YouthTrainingIntensity,
  YouthTrainingPlanId,
} from '../types/game';
import {
  buildYouthCategoryStaff,
  canAssignYouthToCategory,
  computeClubYouthWeeklyCost,
  getCategoryPositionCounts,
  getClubYouthPlayers,
  getYouthFacilityUpgradeCost,
  getYouthInfrastructureSpec,
  getYouthObservableAssessment,
  YOUTH_CATEGORY_ORDER,
  YOUTH_CATEGORY_SPECS,
  YOUTH_INFRASTRUCTURE_TIERS,
  YOUTH_STAFF_TIERS,
} from '../engine/youthAcademyEngine';
import { formatMoney } from '../utils/format';
import { CharacterPortrait } from './CharacterPortrait';
import {
  AlertTriangle,
  ArrowUpRight,
  Binoculars,
  Building2,
  FileSignature,
  GraduationCap,
  Lock,
  Search,
  Sparkles,
  Target,
  TrendingUp,
  UserMinus,
  Users,
} from 'lucide-react';
import { RegionalCapturePanel } from './RegionalCapturePanel';
import { YouthDevelopmentPanel } from './YouthDevelopmentPanel';
import { getYouthDevelopmentDiagnostic } from '../engine/youthDevelopmentEngine';

interface YouthAcademyViewProps {
  state: GameState;
  club: Club;
  initialSection?: 'academy' | 'development' | 'capture';
  initialDevPlayerId?: string | null;
  onInspectPlayer: (player: Player) => void;
  onMoveCategory: (playerId: string, targetCategory: YouthCategoryId) => void;
  onPromotePlayer: (playerId: string) => void;
  onReleasePlayer: (playerId: string) => void;
  onOfferContract: (playerId: string, contractType: YouthContractType, years?: number) => void;
  onUpgradeInfrastructure: () => void;
  onProposeYouthExpansion?: () => void;
  onUpdateStaffTier: (categoryId: YouthCategoryId, tier: YouthStaffTier) => void;
  onAssignTrainingPlan: (
    playerId: string,
    planId: YouthTrainingPlanId,
    intensity: YouthTrainingIntensity,
    targetProfile?: PlayingProfile,
    targetPosition?: Position,
  ) => void;
  onStartSpecialProgram: (playerId: string, type: YouthSpecialProgramType) => void;
  onTogglePartnership: (partnerId: string) => void;
  onInvestPartnership: (partnerId: string) => void;
  onToggleHireCaptureScout: (scoutId: string) => void;
  onAssignCaptureScout: (scoutId: string, locationId: string | null) => void;
  onOrganizeOpenTrial: (locationId: string, targetCategory: YouthCategoryId) => void;
  onToggleTrackProspect: (prospectId: string) => void;
  onInviteProspectToTrial: (prospectId: string) => void;
  onOfferAcademySpot: (
    prospectId: string,
    targetCategory: YouthCategoryId,
    offerTier: CaptureOfferTier,
  ) => void;
}

const CONTRACT_LABELS: Record<YouthContractType, string> = {
  formacao: 'Formação',
  profissional: 'Profissional',
};

const TREND_STYLE: Record<YouthDevelopmentTrend, { label: string; className: string }> = {
  surpresa: { label: 'Surpresa Positiva', className: 'text-emerald-700' },
  acelerada: { label: 'Evolução Acelerada', className: 'text-emerald-700' },
  constante: { label: 'Evolução Constante', className: 'text-sky-700' },
  lenta: { label: 'Ritmo Lento', className: 'text-slate-500' },
  estagnada: { label: 'Estagnada', className: 'text-amber-700' },
};

type SectorFilter = 'ALL' | 'GOL' | 'DEF' | 'MEI' | 'ATA';

function matchesSector(pos: Position, sector: SectorFilter): boolean {
  if (sector === 'ALL') return true;
  if (sector === 'GOL') return pos === 'GOL';
  if (sector === 'DEF') return pos === 'ZAG' || pos === 'LD' || pos === 'LE';
  if (sector === 'MEI') return pos === 'VOL' || pos === 'MC' || pos === 'MEI';
  return pos === 'PD' || pos === 'PE' || pos === 'ATA';
}

export const YouthAcademyView: React.FC<YouthAcademyViewProps> = ({
  state,
  club,
  initialSection = 'academy',
  initialDevPlayerId = null,
  onInspectPlayer,
  onMoveCategory,
  onPromotePlayer,
  onReleasePlayer,
  onOfferContract,
  onUpgradeInfrastructure,
  onProposeYouthExpansion,
  onUpdateStaffTier,
  onAssignTrainingPlan,
  onStartSpecialProgram,
  onTogglePartnership,
  onInvestPartnership,
  onToggleHireCaptureScout,
  onAssignCaptureScout,
  onOrganizeOpenTrial,
  onToggleTrackProspect,
  onInviteProspectToTrial,
  onOfferAcademySpot,
}) => {
  const academy = club.youthAcademy;
  const infraLevel = club.facilities.youth;
  const infraSpec = getYouthInfrastructureSpec(infraLevel);
  const nextUpgradeCost = getYouthFacilityUpgradeCost(club);
  const nextInfraSpec = infraLevel < 5 ? YOUTH_INFRASTRUCTURE_TIERS[infraLevel + 1] : null;

  const [activeSection, setActiveSection] = useState<'academy' | 'development' | 'capture'>(
    initialSection,
  );
  const [devSelectedPlayerId, setDevSelectedPlayerId] = useState<string | null>(initialDevPlayerId);
  useEffect(() => {
    setActiveSection(initialSection);
  }, [initialSection]);
  useEffect(() => {
    if (initialDevPlayerId) {
      setDevSelectedPlayerId(initialDevPlayerId);
    }
  }, [initialDevPlayerId]);

  const defaultCat: YouthCategoryId = useMemo(() => {
    if (!academy) return 'sub20';
    return (
      YOUTH_CATEGORY_ORDER.slice()
        .reverse()
        .find((id) => academy.categories[id]?.active) ?? 'sub20'
    );
  }, [academy]);

  const [selectedCat, setSelectedCat] = useState<YouthCategoryId>(defaultCat);
  const [sectorFilter, setSectorFilter] = useState<SectorFilter>('ALL');
  const [onlyAlerts, setOnlyAlerts] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');
  const [confirmReleaseId, setConfirmReleaseId] = useState<string | null>(null);

  const allClubYouth = useMemo(
    () => getClubYouthPlayers(state.players, club.id),
    [state.players, club.id],
  );

  const costBreakdown = useMemo(
    () => computeClubYouthWeeklyCost(club, state.players),
    [club, state.players],
  );

  const playersByCategory = useMemo(() => {
    const map: Record<YouthCategoryId, Player[]> = {
      sub15: [],
      sub17: [],
      sub18: [],
      sub20: [],
    };
    for (const p of allClubYouth) {
      if (p.youthCategory && map[p.youthCategory]) {
        map[p.youthCategory].push(p);
      }
    }
    return map;
  }, [allClubYouth]);

  const totalCapacity = useMemo(() => {
    if (!academy) return 0;
    return YOUTH_CATEGORY_ORDER.reduce(
      (sum, id) => sum + (academy.categories[id]?.active ? academy.categories[id].maxCapacity : 0),
      0,
    );
  }, [academy]);

  const assessmentsById = useMemo(() => {
    const map: Record<string, ReturnType<typeof getYouthObservableAssessment>> = {};
    for (const p of allClubYouth) {
      map[p.id] = getYouthObservableAssessment(p, club, state.season);
    }
    return map;
  }, [allClubYouth, club, state.season]);

  const devDiagnosticsById = useMemo(() => {
    const map: Record<string, ReturnType<typeof getYouthDevelopmentDiagnostic>> = {};
    for (const p of allClubYouth) {
      map[p.id] = getYouthDevelopmentDiagnostic(p, club, state.season, state.currentRound);
    }
    return map;
  }, [allClubYouth, club, state.season, state.currentRound]);

  const devAlertCount = useMemo(
    () =>
      allClubYouth.filter((p) => {
        const d = devDiagnosticsById[p.id]?.dev;
        return Boolean(
          d &&
            (d.injuryRoundsRemaining > 0 ||
              d.overloadState === 'sobrecarga' ||
              d.overloadState === 'esgotado'),
        );
      }).length,
    [allClubYouth, devDiagnosticsById],
  );

  const alertPlayers = useMemo(
    () =>
      allClubYouth
        .filter((p) => {
          const obs = assessmentsById[p.id];
          return Boolean(p.ageLimitWarning || obs?.readyForPromotion);
        })
        .sort((a, b) => Number(Boolean(b.ageLimitWarning)) - Number(Boolean(a.ageLimitWarning)) || b.age - a.age),
    [allClubYouth, assessmentsById],
  );

  const ageLimitCount = useMemo(
    () => allClubYouth.filter((p) => p.ageLimitWarning).length,
    [allClubYouth],
  );

  const readyCount = useMemo(
    () => allClubYouth.filter((p) => assessmentsById[p.id]?.readyForPromotion).length,
    [allClubYouth, assessmentsById],
  );

  if (!academy) {
    return (
      <div className="bg-white border border-[#E2E8E5] rounded-xl p-6 text-sm text-slate-700">
        Estrutura das categorias de base indisponível para este clube.
      </div>
    );
  }

  const currentCatState = academy.categories[selectedCat];
  const currentCatSpec = YOUTH_CATEGORY_SPECS[selectedCat];
  const currentRoster = playersByCategory[selectedCat] || [];
  const posCounts = getCategoryPositionCounts(currentRoster);
  const sectorCounts = {
    GOL: posCounts.GOL,
    DEF: posCounts.ZAG + posCounts.LD + posCounts.LE,
    MEI: posCounts.VOL + posCounts.MC + posCounts.MEI,
    ATA: posCounts.PD + posCounts.PE + posCounts.ATA,
  };

  const filteredRoster = currentRoster
    .filter((p) => {
      if (!matchesSector(p.position, sectorFilter)) return false;
      if (onlyAlerts && !p.ageLimitWarning && !assessmentsById[p.id]?.readyForPromotion) {
        return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        if (
          !p.name.toLowerCase().includes(q) &&
          !p.playingProfile.toLowerCase().includes(q) &&
          !p.position.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      const aAlert = a.ageLimitWarning ? 2 : assessmentsById[a.id]?.readyForPromotion ? 1 : 0;
      const bAlert = b.ageLimitWarning ? 2 : assessmentsById[b.id]?.readyForPromotion ? 1 : 0;
      if (bAlert !== aAlert) return bAlert - aAlert;
      if (b.age !== a.age) return b.age - a.age;
      return a.name.localeCompare(b.name);
    });

  const activeCategories = YOUTH_CATEGORY_ORDER.filter((id) => academy.categories[id]?.active);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <GraduationCap className="w-6 h-6 text-emerald-700" />
            Categorias de Base · {club.name}
          </h1>
          <p className="text-xs text-slate-500 mt-1 max-w-2xl">
            Gerencie a formação de atletas entre Sub-15 e Sub-20, ajuste comissões técnicas e decida promoções ou renovações. As projeções refletem a leitura estimada da comissão técnica — nenhum desenvolvimento é garantido.
          </p>
        </div>

        {nextInfraSpec && (
          <div className="flex flex-wrap items-center gap-2">
            {onProposeYouthExpansion && (
              <button
                type="button"
                onClick={onProposeYouthExpansion}
                className="px-3.5 py-2 rounded-lg border border-emerald-700/30 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Building2 className="w-3.5 h-3.5" />
                Propor Expansão ao CEO/CFO
              </button>
            )}
            <button
              type="button"
              disabled={club.balance < nextUpgradeCost}
              onClick={onUpgradeInfrastructure}
              className="px-4 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:bg-[#EDF2EF] disabled:text-slate-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Building2 className="w-3.5 h-3.5" />
              Expandir Base para Nível {infraLevel + 1}/5 ({formatMoney(nextUpgradeCost)})
            </button>
          </div>
        )}
      </div>

      {/* Primary Section Switcher: Elencos & Estrutura vs Desenvolvimento Individual vs Rede de Captação */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#E2E8E5] pb-3">
        <button
          type="button"
          onClick={() => setActiveSection('academy')}
          className={`px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition cursor-pointer ${
            activeSection === 'academy'
              ? 'bg-[#0F764A] text-white'
              : 'bg-white text-slate-700 hover:bg-[#EDF2EF] border border-[#E2E8E5]'
          }`}
        >
          <GraduationCap className="w-4 h-4" />
          Elencos & Estrutura da Base
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('development')}
          className={`px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition cursor-pointer ${
            activeSection === 'development'
              ? 'bg-[#0F764A] text-white'
              : 'bg-white text-slate-700 hover:bg-[#EDF2EF] border border-[#E2E8E5]'
          }`}
        >
          <Target className="w-4 h-4" />
          Desenvolvimento Individual
          {devAlertCount > 0 && (
            <span className="font-mono tabular-nums text-[11px] text-amber-700">
              ({devAlertCount})
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('capture')}
          className={`px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition cursor-pointer ${
            activeSection === 'capture'
              ? 'bg-[#0F764A] text-white'
              : 'bg-white text-slate-700 hover:bg-[#EDF2EF] border border-[#E2E8E5]'
          }`}
        >
          <Binoculars className="w-4 h-4" />
          Rede de Captação Regional
          {club.captureNetwork && (
            <span className="font-mono tabular-nums text-[11px] opacity-85">
              ({club.captureNetwork.reports.filter((r) => state.players[r.prospectId]?.clubId === null).length})
            </span>
          )}
        </button>
      </div>

      {activeSection === 'development' ? (
        <YouthDevelopmentPanel
          state={state}
          club={club}
          initialSelectedPlayerId={devSelectedPlayerId}
          onInspectPlayer={onInspectPlayer}
          onAssignTrainingPlan={onAssignTrainingPlan}
          onStartSpecialProgram={onStartSpecialProgram}
        />
      ) : activeSection === 'capture' ? (
        <RegionalCapturePanel
          state={state}
          club={club}
          onInspectPlayer={onInspectPlayer}
          onTogglePartnership={onTogglePartnership}
          onInvestPartnership={onInvestPartnership}
          onToggleHireScout={onToggleHireCaptureScout}
          onAssignScout={onAssignCaptureScout}
          onOrganizeTrial={onOrganizeOpenTrial}
          onToggleTrackProspect={onToggleTrackProspect}
          onInviteToTrial={onInviteProspectToTrial}
          onOfferAcademySpot={onOfferAcademySpot}
        />
      ) : (
        <>
          {/* 4 KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 font-mono tabular-nums">
        <div className="bg-white border border-[#E2E8E5] rounded-xl p-4">
          <div className="text-[11px] font-sans text-slate-500">Infraestrutura da Base</div>
          <div className="text-lg sm:text-xl font-bold text-slate-900 mt-0.5">
            Nível {infraLevel}/5
          </div>
          <div className="text-[11px] font-sans text-emerald-700 leading-snug mt-0.5">
            {infraSpec.name}
          </div>
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-4">
          <div className="text-[11px] font-sans text-slate-500">Atletas em Formação</div>
          <div className="text-lg sm:text-xl font-bold text-slate-900 mt-0.5">
            {allClubYouth.length}
            <span className="text-xs text-slate-500 font-normal"> / {totalCapacity} vagas</span>
          </div>
          <div className="text-[11px] font-sans text-slate-500 mt-0.5">
            {activeCategories.length} de 4 categorias ativas
          </div>
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-4">
          <div className="text-[11px] font-sans text-slate-500">Custo Semanal da Base</div>
          <div className="text-lg sm:text-xl font-bold text-amber-700 mt-0.5">
            {formatMoney(costBreakdown.totalWeeklyCost)}
          </div>
          <div className="text-[11px] font-sans text-slate-500 leading-snug mt-0.5">
            Estr./Op. {formatMoney(costBreakdown.infrastructureMaintenance + costBreakdown.categoriesOperational)} · Comissões{' '}
            {formatMoney(costBreakdown.staffWages)} · Folha {formatMoney(costBreakdown.youthPlayerWages)}
          </div>
        </div>

        <div className="bg-white border border-[#E2E8E5] rounded-xl p-4">
          <div className="text-[11px] font-sans text-slate-500">Decisões Pendentes</div>
          <div className="text-lg sm:text-xl font-bold text-slate-900 mt-0.5">
            <span className={readyCount > 0 ? 'text-emerald-700' : 'text-slate-900'}>{readyCount}</span>
            <span className="text-xs font-sans text-slate-500 font-normal"> prontos · </span>
            <span className={ageLimitCount > 0 ? 'text-amber-700' : 'text-slate-900'}>{ageLimitCount}</span>
            <span className="text-xs font-sans text-slate-500 font-normal"> limite</span>
          </div>
          <div className="text-[11px] font-sans text-slate-500 mt-0.5">
            {YOUTH_CATEGORY_ORDER.reduce(
              (sum, cid) => sum + (academy.categories[cid]?.lastSeasonPromotions ?? 0),
              0,
            )}{' '}
            promovido(s) nesta época
          </div>
        </div>
      </div>

      {/* Club Formative Legacy & Top Revealed Talents */}
      {state.ecosystem?.clubFormationStats[club.id] && (() => {
        const fStats = state.ecosystem!.clubFormationStats[club.id];
        const revealedPlayers = fStats.topRevealedPlayerIds
          .map((pid) => state.players[pid])
          .filter(Boolean);
        return (
          <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-700" />
                Legado Formador & Revelações do {club.shortName}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums text-slate-700">
                <span>
                  Reputação Formadora: <strong className="text-emerald-700">{fStats.formativeReputation}/100</strong>
                </span>
                <span>
                  Promovidos: <strong className="text-slate-900">{fStats.graduatesPromoted}</strong>
                </span>
                <span>
                  Receita Base+Sol.:{' '}
                  <strong className="text-amber-700">
                    {formatMoney(fStats.totalAcademySalesRevenue + fStats.totalSolidarityEarned + fStats.totalTrainingCompEarned)}
                  </strong>
                </span>
              </div>
            </div>
            {revealedPlayers.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {revealedPlayers.slice(0, 6).map((rp) => (
                  <button
                    key={rp.id}
                    type="button"
                    onClick={() => onInspectPlayer(rp)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#F4F7F5] hover:bg-[#EDF2EF] border border-[#E2E8E5] text-[11px] text-slate-800 flex items-center gap-1.5 cursor-pointer"
                  >
                    <span className="font-mono text-emerald-700 font-bold">{rp.position}</span>
                    <span className="font-semibold text-slate-900">{rp.name}</span>
                    {rp.careerStatus === 'retired' && (
                      <span className="text-[10px] text-slate-500">(Aposentado)</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* Category Selector Bar */}
      <div
        className="grid grid-cols-2 lg:grid-cols-4 gap-2.5"
        role="tablist"
        aria-label="Categorias de Base"
      >
        {YOUTH_CATEGORY_ORDER.map((catId) => {
          const cat = academy.categories[catId];
          const spec = YOUTH_CATEGORY_SPECS[catId];
          const roster = playersByCategory[catId];
          const alertsInCat = roster.filter((p) => p.ageLimitWarning).length;
          const isSelected = selectedCat === catId;

          return (
            <button
              key={catId}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => {
                setSelectedCat(catId);
                setConfirmReleaseId(null);
              }}
              className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-[#E9F7F0] border-[#0F764A]'
                  : cat.active
                    ? 'bg-white border-[#E2E8E5] hover:border-[#CBD5D0]'
                    : 'bg-[#F8FAF9] border-[#E2E8E5] opacity-75 hover:opacity-95'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-display font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  {!cat.active && <Lock className="w-3.5 h-3.5 text-slate-500" />}
                  {spec.label}
                </span>
                <span className="font-mono text-xs tabular-nums text-slate-700">
                  {cat.active ? `${roster.length}/${cat.maxCapacity}` : `Nív. ${spec.unlockFacilityLevel}`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 mt-1 text-[11px] text-slate-500">
                <span>
                  {spec.minAge}–{spec.maxAge} anos
                </span>
                {cat.active ? (
                  alertsInCat > 0 ? (
                    <span className="text-amber-700 font-semibold">
                      {alertsInCat} limite etário
                    </span>
                  ) : (
                    <span className="font-mono tabular-nums text-emerald-700">
                      Treino {cat.trainingLevel}
                    </span>
                  )
                ) : (
                  <span className="text-slate-500">Bloqueada</span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Category Workspace */}
      {!currentCatState.active ? (
        <div className="bg-white border border-[#E2E8E5] rounded-xl p-8 text-center space-y-3">
          <Lock className="w-8 h-8 text-slate-500 mx-auto" />
          <h2 className="font-display text-lg font-bold text-slate-900">
            Categoria {currentCatSpec.label} ({currentCatSpec.minAge}–{currentCatSpec.maxAge} anos) bloqueada
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {currentCatSpec.description} Expanda a infraestrutura da base para o{' '}
            <strong className="text-slate-900">Nível {currentCatSpec.unlockFacilityLevel}/5</strong> para ativar esta categoria e receber novas gerações de atletas.
          </p>
          {nextInfraSpec && (
            <button
              type="button"
              disabled={club.balance < nextUpgradeCost}
              onClick={onUpgradeInfrastructure}
              className="mt-2 px-4 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:bg-[#EDF2EF] disabled:text-slate-500 text-white text-xs font-semibold cursor-pointer"
            >
              Expandir Infraestrutura para Nível {infraLevel + 1}/5 ({formatMoney(nextUpgradeCost)})
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Category Overview + Coaching Staff Bar */}
          <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
            <div className="lg:col-span-6 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Elenco {currentCatSpec.label}
                </h2>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  <span className="hidden sm:inline">· </span>
                  {currentRoster.length}/{currentCatState.maxCapacity} atletas · Faixa {currentCatSpec.minAge}–{currentCatSpec.maxAge} anos
                </span>
              </div>
              <p className="text-xs text-slate-500">{currentCatSpec.description}</p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums pt-1">
                <span className="text-slate-700">
                  GOL <strong className="text-slate-900">{sectorCounts.GOL}</strong> · DEF{' '}
                  <strong className="text-slate-900">{sectorCounts.DEF}</strong> · MEI{' '}
                  <strong className="text-slate-900">{sectorCounts.MEI}</strong> · ATA{' '}
                  <strong className="text-slate-900">{sectorCounts.ATA}</strong>
                </span>
                <span className="text-emerald-700">
                  Treino {currentCatState.trainingLevel}/100
                </span>
                <span className="text-amber-700">
                  Operação {formatMoney(currentCatState.weeklyOperationalCost + currentCatState.staff.weeklyCost)}/sem
                </span>
              </div>
            </div>

            {/* Coaching Staff Selector (Clean 3-tier control) */}
            <div className="lg:col-span-6 lg:border-l lg:border-[#E2E8E5] lg:pl-5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                    Comissão Técnica · {currentCatSpec.label}
                  </div>
                  <div className="text-sm font-semibold text-slate-900">
                    {currentCatState.staff.headName}
                    <span className="text-xs font-normal text-slate-500 ml-2">
                      · {YOUTH_STAFF_TIERS[currentCatState.staff.tier].label}
                    </span>
                  </div>
                </div>
                <div className="text-right font-mono text-xs tabular-nums text-amber-700">
                  {formatMoney(currentCatState.staff.weeklyCost)}/sem
                </div>
              </div>

              <div className="text-[11px] font-mono tabular-nums text-slate-700">
                Técnico{' '}
                <strong className="text-slate-900">
                  {(currentCatState.staff.technicalQuality / 10).toFixed(1).replace('.', ',')}
                </strong>{' '}
                · Físico{' '}
                <strong className="text-slate-900">
                  {(currentCatState.staff.physicalPrep / 10).toFixed(1).replace('.', ',')}
                </strong>{' '}
                · Individual{' '}
                <strong className="text-slate-900">
                  {(currentCatState.staff.individualDevelopment / 10).toFixed(1).replace('.', ',')}
                </strong>{' '}
                · Jovens{' '}
                <strong className="text-emerald-700">
                  {(currentCatState.staff.workingWithYouth / 10).toFixed(1).replace('.', ',')}
                </strong>
              </div>

              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`Nível da comissão do ${currentCatSpec.label}`}>
                {(['basica', 'qualificada', 'especialista'] as YouthStaffTier[]).map((tier) => {
                  const tSpec = YOUTH_STAFF_TIERS[tier];
                  const active = currentCatState.staff.tier === tier;
                  const previewCost = active
                    ? currentCatState.staff.weeklyCost
                    : buildYouthCategoryStaff(club, selectedCat, tier, 'preview').weeklyCost;
                  return (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => onUpdateStaffTier(selectedCat, tier)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#0F764A] border-emerald-500 text-white'
                          : 'bg-[#F4F7F5] border-[#E2E8E5] text-slate-700 hover:border-[#CBD5D0]'
                      }`}
                    >
                      {tSpec.label} ({formatMoney(previewCost)}/sem)
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Roster Table & Mobile Cards */}
          <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
            {/* Filters */}
            <div className="px-4 py-3 border-b border-[#E2E8E5] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(['ALL', 'GOL', 'DEF', 'MEI', 'ATA'] as SectorFilter[]).map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setSectorFilter(sec)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                      sectorFilter === sec
                        ? 'bg-[#0F764A] text-white'
                        : 'bg-[#F4F7F5] text-slate-700 hover:text-slate-900'
                    }`}
                  >
                    {sec === 'ALL' ? `Todos (${currentRoster.length})` : `${sec} (${sectorCounts[sec]})`}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setOnlyAlerts((v) => !v)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                    onlyAlerts
                      ? 'bg-amber-600 text-white'
                      : 'bg-[#F4F7F5] text-slate-700 hover:text-slate-900'
                  }`}
                >
                  Destaques & Limite
                </button>
              </div>

              <div className="relative w-full sm:w-56">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar jovem ou perfil..."
                  aria-label="Buscar atleta na categoria"
                  className="w-full bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-500"
                />
              </div>
            </div>

            {filteredRoster.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Nenhum jovem encontrado nesta seleção.
              </div>
            ) : (
              <>
                {/* Desktop Compact Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F4F7F5] text-slate-500 border-b border-[#E2E8E5]">
                      <tr>
                        <th className="py-2.5 px-4 font-semibold">Atleta</th>
                        <th className="py-2.5 px-3 font-semibold">Pos / Perfil</th>
                        <th className="py-2.5 px-3 font-semibold">Leitura Atual (0–10)</th>
                        <th className="py-2.5 px-3 font-semibold">Projeção Estimada</th>
                        <th className="py-2.5 px-3 font-semibold">Evolução</th>
                        <th className="py-2.5 px-3 font-semibold">Vínculo</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Gestão</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EDF2EF]">
                      {filteredRoster.map((p) => {
                        const obs = assessmentsById[p.id];
                        const lastDev = p.youthDevelopmentHistory?.[p.youthDevelopmentHistory.length - 1];
                        const trendMeta = lastDev ? TREND_STYLE[lastDev.trend] : null;
                        const compatibleCats = activeCategories.filter(
                          (cid) => cid !== p.youthCategory && canAssignYouthToCategory(p.age, cid),
                        );
                        const isConfirmingRelease = confirmReleaseId === p.id;

                        return (
                          <tr key={p.id} className="hover:bg-white/[0.025] transition-colors">
                            <td className="py-2.5 px-4">
                              <div className="flex items-center gap-2.5">
                                <CharacterPortrait
                                  id={p.id}
                                  name={p.name}
                                  role="player"
                                  primaryColor={club.primaryColor}
                                  secondaryColor={club.secondaryColor}
                                  size={34}
                                  age={p.age}
                                />
                                <div className="min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => onInspectPlayer(p)}
                                    className="font-semibold text-slate-900 hover:text-emerald-700 cursor-pointer text-left truncate block"
                                  >
                                    {p.name}
                                  </button>
                                  <div className="text-[11px] text-slate-500 font-mono tabular-nums flex flex-wrap items-center gap-x-1.5">
                                    <span className="whitespace-nowrap">{p.age} anos</span>
                                    {p.ageLimitWarning && (
                                      <span className="text-amber-700 font-sans font-semibold whitespace-nowrap">
                                        · Limite etário
                                      </span>
                                    )}
                                    {!p.ageLimitWarning && obs.readyForPromotion && (
                                      <span className="text-emerald-700 font-sans font-semibold whitespace-nowrap">
                                        · Pronto p/ subir
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="py-2.5 px-3">
                              <div className="font-mono font-semibold text-slate-900">
                                {p.position}
                                {p.secondaryPositions?.[0] && (
                                  <span className="text-slate-500 font-normal">
                                    /{p.secondaryPositions[0]}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate max-w-[165px]">
                                {p.playingProfile}
                              </div>
                            </td>

                            <td className="py-2.5 px-3 font-mono tabular-nums text-[11px] text-sky-700">
                              <div>{obs.strengths.slice(0, 2).join(' · ')}</div>
                              <div className="text-slate-500 font-sans">
                                {p.personality.archetype}
                              </div>
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="font-semibold text-emerald-700">
                                {obs.estimatedPotentialBand}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                                Margem ±{obs.uncertaintyTenScale.toFixed(1).replace('.', ',')}
                              </div>
                            </td>

                            <td className="py-2.5 px-3">
                              {(() => {
                                const diag = devDiagnosticsById[p.id];
                                return (
                                  <div>
                                    <div className="text-[11px] text-slate-800 font-medium truncate max-w-[175px]">
                                      {diag.planShortLabel} · {diag.intensityLabel}
                                      {(diag.conditionLabel === 'Sobrecarga' ||
                                        diag.conditionLabel === 'Lesionado') && (
                                        <span className="text-rose-700 font-semibold">
                                          {' '}
                                          · {diag.conditionLabel}
                                        </span>
                                      )}
                                    </div>
                                    {trendMeta && lastDev ? (
                                      <div className={`text-[11px] font-semibold ${trendMeta.className}`}>
                                        {trendMeta.label}
                                      </div>
                                    ) : (
                                      <div className="text-[11px] text-slate-500">
                                        {diag.recentEvolutionLabel}
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap font-mono tabular-nums">
                              <div className="text-slate-800 font-sans">
                                {CONTRACT_LABELS[p.youthContractType ?? 'formacao']} · {p.contractYears}a
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {formatMoney(p.wage, false)}/sem
                              </div>
                            </td>

                            <td className="py-2.5 px-4 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDevSelectedPlayerId(p.id);
                                    setActiveSection('development');
                                  }}
                                  aria-label={`Plano individual de ${p.name}`}
                                  title="Gerenciar plano de desenvolvimento individual"
                                  className="px-2 py-1.5 rounded-md bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-slate-800 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                                >
                                  Plano
                                </button>
                                {compatibleCats.length > 0 && (
                                  <select
                                    value=""
                                    aria-label={`Mover ${p.name} de categoria`}
                                    onChange={(e) => {
                                      const val = e.target.value as YouthCategoryId;
                                      if (val) onMoveCategory(p.id, val);
                                    }}
                                    className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-md px-2 py-1 text-[11px] text-slate-800 cursor-pointer"
                                  >
                                    <option value="">Mover...</option>
                                    {compatibleCats.map((cid) => (
                                      <option key={cid} value={cid}>
                                        {YOUTH_CATEGORY_SPECS[cid].label}
                                      </option>
                                    ))}
                                  </select>
                                )}

                                {p.age >= 15 && (
                                  <button
                                    type="button"
                                    onClick={() => onPromotePlayer(p.id)}
                                    title="Promover definitivamente ao elenco profissional"
                                    className="px-2.5 py-1.5 rounded-md bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                  >
                                    <ArrowUpRight className="w-3 h-3" />
                                    Promover
                                  </button>
                                )}

                                {(p.youthContractType !== 'profissional' || p.contractYears <= 2) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOfferContract(
                                        p.id,
                                        p.age >= 16 ? 'profissional' : 'formacao',
                                        p.age >= 16 ? 4 : 3,
                                      )
                                    }
                                    aria-label={
                                      p.youthContractType === 'profissional'
                                        ? `Renovar contrato de ${p.name}`
                                        : `Oferecer contrato para ${p.name}`
                                    }
                                    title={
                                      p.youthContractType === 'profissional'
                                        ? 'Renovar contrato profissional de base (4 anos)'
                                        : p.age >= 16
                                          ? 'Assinar vínculo profissional de base (4 anos)'
                                          : 'Renovar vínculo de formação (3 anos)'
                                    }
                                    className="p-1.5 rounded-md bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-sky-700 cursor-pointer"
                                  >
                                    <FileSignature className="w-3.5 h-3.5" />
                                  </button>
                                )}

                                {isConfirmingRelease ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmReleaseId(null);
                                      onReleasePlayer(p.id);
                                    }}
                                    className="px-2 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                                  >
                                    Confirmar
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmReleaseId(p.id)}
                                    aria-label={`Dispensar ${p.name}`}
                                    title="Dispensar atleta da base"
                                    className="p-1.5 rounded-md bg-[#F4F7F5] hover:bg-rose-50 border border-[#E2E8E5] text-slate-500 hover:text-rose-700 cursor-pointer"
                                  >
                                    <UserMinus className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards (Zero Horizontal Overflow) */}
                <div className="md:hidden divide-y divide-[#EDF2EF]">
                  {filteredRoster.map((p) => {
                    const obs = assessmentsById[p.id];
                    const lastDev = p.youthDevelopmentHistory?.[p.youthDevelopmentHistory.length - 1];
                    const trendMeta = lastDev ? TREND_STYLE[lastDev.trend] : null;
                    const compatibleCats = activeCategories.filter(
                      (cid) => cid !== p.youthCategory && canAssignYouthToCategory(p.age, cid),
                    );
                    const isConfirmingRelease = confirmReleaseId === p.id;

                    return (
                      <div key={p.id} className="p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => onInspectPlayer(p)}
                            className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer"
                          >
                            <CharacterPortrait
                              id={p.id}
                              name={p.name}
                              role="player"
                              primaryColor={club.primaryColor}
                              secondaryColor={club.secondaryColor}
                              size={36}
                              age={p.age}
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-sm text-slate-900 truncate">
                                {p.name}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {p.position} · {p.age}a · {p.playingProfile}
                              </div>
                            </div>
                          </button>
                          <div className="text-right shrink-0">
                            <div className="text-xs font-semibold text-emerald-700">
                              {obs.estimatedPotentialBand}
                            </div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              ±{obs.uncertaintyTenScale.toFixed(1).replace('.', ',')}
                            </div>
                          </div>
                        </div>

                        <div className="text-[11px] font-mono tabular-nums text-sky-700">
                          {obs.strengths.slice(0, 2).join(' · ')}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span>
                            {CONTRACT_LABELS[p.youthContractType ?? 'formacao']} ({p.contractYears}a) ·{' '}
                            {formatMoney(p.wage, false)}/sem
                          </span>
                          {p.ageLimitWarning ? (
                            <span className="text-amber-700 font-semibold">Limite etário</span>
                          ) : trendMeta ? (
                            <span className={`font-semibold ${trendMeta.className}`}>
                              {trendMeta.label}
                            </span>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              setDevSelectedPlayerId(p.id);
                              setActiveSection('development');
                            }}
                            className="px-2.5 py-1.5 rounded-md bg-[#EDF2EF] border border-[#E2E8E5] text-emerald-700 text-[11px] font-semibold cursor-pointer"
                          >
                            Plano
                          </button>
                          <button
                            type="button"
                            onClick={() => onInspectPlayer(p)}
                            className="px-2.5 py-1.5 rounded-md bg-[#EDF2EF] text-slate-800 text-[11px] font-semibold cursor-pointer"
                          >
                            Dossiê
                          </button>
                          {p.age >= 15 && (
                            <button
                              type="button"
                              onClick={() => onPromotePlayer(p.id)}
                              className="px-2.5 py-1.5 rounded-md bg-[#0F764A] text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Promover
                            </button>
                          )}
                          {(p.youthContractType !== 'profissional' || p.contractYears <= 2) && (
                            <button
                              type="button"
                              onClick={() =>
                                onOfferContract(
                                  p.id,
                                  p.age >= 16 ? 'profissional' : 'formacao',
                                  p.age >= 16 ? 4 : 3,
                                )
                              }
                              className="px-2.5 py-1.5 rounded-md bg-[#EDF2EF] border border-[#E2E8E5] text-sky-700 text-[11px] font-semibold cursor-pointer"
                            >
                              {p.youthContractType === 'profissional' ? 'Renovar' : 'Contrato'}
                            </button>
                          )}
                          {compatibleCats.length > 0 && (
                            <select
                              value=""
                              aria-label={`Mover ${p.name} de categoria`}
                              onChange={(e) => {
                                const val = e.target.value as YouthCategoryId;
                                if (val) onMoveCategory(p.id, val);
                              }}
                              className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-md px-2 py-1.5 text-[11px] text-slate-800"
                            >
                              <option value="">Mover...</option>
                              {compatibleCats.map((cid) => (
                                <option key={cid} value={cid}>
                                  {YOUTH_CATEGORY_SPECS[cid].label}
                                </option>
                              ))}
                            </select>
                          )}
                          {isConfirmingRelease ? (
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmReleaseId(null);
                                onReleasePlayer(p.id);
                              }}
                              className="px-2.5 py-1.5 rounded-md bg-rose-600 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Confirmar Dispensa
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmReleaseId(p.id)}
                              className="px-2.5 py-1.5 rounded-md bg-[#F4F7F5] border border-[#E2E8E5] text-slate-500 text-[11px] font-semibold cursor-pointer"
                            >
                              Dispensar
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Bottom 2-Column Executive Section: Alerts/Highlights + Infrastructure Progression */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Alerts & Standouts */}
        <div className="lg:col-span-5 bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8E5] flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-700" />
              Radar da Diretoria ({alertPlayers.length})
            </h2>
            <span className="text-[11px] text-slate-500">Promoção & Limite Etário</span>
          </div>

          <div className="divide-y divide-[#EDF2EF] max-h-[340px] overflow-y-auto">
            {alertPlayers.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 text-center">
                Nenhum jovem atingiu o limite de idade ou sinalização imediata de promoção nesta temporada.
              </div>
            ) : (
              alertPlayers.slice(0, 8).map((p) => {
                const obs = assessmentsById[p.id];
                const catLabel = p.youthCategory ? YOUTH_CATEGORY_SPECS[p.youthCategory].label : 'Base';
                return (
                  <div
                    key={p.id}
                    className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.02]"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onInspectPlayer(p)}
                        className="text-xs font-semibold text-slate-900 hover:text-emerald-700 cursor-pointer truncate block text-left"
                      >
                        {p.name} ({p.position})
                      </button>
                      <div className="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap">
                        <span>
                          {catLabel} · {p.age} anos · {obs.estimatedPotentialBand}
                        </span>
                      </div>
                      <div
                        className={`text-[11px] mt-0.5 flex items-center gap-1 ${
                          p.ageLimitWarning ? 'text-amber-700' : 'text-emerald-700'
                        }`}
                      >
                        {p.ageLimitWarning ? (
                          <>
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span>{obs.ageStatusLabel}</span>
                          </>
                        ) : (
                          <>
                            <TrendingUp className="w-3 h-3 shrink-0" />
                            <span>{obs.readinessLabel}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onPromotePlayer(p.id)}
                        className="px-2.5 py-1.5 rounded-md bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                      >
                        Promover
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Progressive Youth Infrastructure (Levels 1-5) */}
        <div className="lg:col-span-7 bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8E5] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <Building2 className="w-4 h-4 text-emerald-700" />
                Infraestrutura da Academia de Base
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Eleva capacidade, desbloqueia categorias e melhora treino, recuperação e retenção de talentos — com custo semanal recorrente.
              </p>
            </div>
            <span className="font-mono text-xs font-bold text-emerald-700 tabular-nums">
              Nível {infraLevel}/5
            </span>
          </div>

          <div className="divide-y divide-[#EDF2EF]">
            {[1, 2, 3, 4, 5].map((lvl) => {
              const tier = YOUTH_INFRASTRUCTURE_TIERS[lvl];
              const unlocked = lvl <= infraLevel;
              const isNext = lvl === infraLevel + 1;
              return (
                <div
                  key={lvl}
                  className={`px-5 py-3 flex flex-wrap items-center justify-between gap-3 ${
                    lvl === infraLevel ? 'bg-[#E9F7F0]' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 flex items-center gap-2">
                      <span className="font-mono text-emerald-700">N{lvl}</span>
                      <span>{tier.name}</span>
                      {lvl === infraLevel && (
                        <span className="text-[10px] font-semibold text-emerald-700 uppercase tracking-wider">
                          · Atual
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {tier.unlockedCategories.map((c) => YOUTH_CATEGORY_SPECS[c].label).join(', ')} ·{' '}
                      {tier.capacityPerCategory} vagas/cat. · Retenção +{tier.retentionBonus}% ·{' '}
                      {lvl === infraLevel
                        ? `Manutenção atual ${formatMoney(costBreakdown.infrastructureMaintenance)}/sem`
                        : `Manutenção ref. ${formatMoney(tier.weeklyMaintenance)}/sem`}
                    </div>
                  </div>

                  <div className="shrink-0">
                    {unlocked ? (
                      <span className="text-[11px] font-semibold text-emerald-700 inline-flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" />
                        Ativa
                      </span>
                    ) : isNext ? (
                      <button
                        type="button"
                        disabled={club.balance < nextUpgradeCost}
                        onClick={onUpgradeInfrastructure}
                        className="px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:bg-[#EDF2EF] disabled:text-slate-500 text-white text-[11px] font-semibold font-mono tabular-nums cursor-pointer whitespace-nowrap"
                      >
                        Expandir ({formatMoney(nextUpgradeCost)})
                      </button>
                    ) : (
                      <span className="text-[11px] font-mono text-slate-500">
                        {formatMoney(tier.baseUpgradeCost)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
        </>
      )}
    </div>
  );
};
