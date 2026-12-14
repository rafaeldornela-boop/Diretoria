import {
  AttributeRange,
  Club,
  DirectorVerdict,
  GameState,
  ObserverReport,
  ObserverStage,
  PersonalityArchetype,
  Player,
  PlayerAmbition,
  PlayerAttributes,
  PlayerSpecialTrait,
  PlayingProfile,
  Position,
  PotentialBand,
  Scout,
  ScoutReport,
  SportingDirectorAssessment,
} from '../types/game';
import {
  ATTRIBUTE_LABELS_PT,
  AttributeKey,
  clamp,
  createSeededRng,
  formatAttributeRange,
  formatTenScale,
  potentialToBand,
} from './playerIdentityEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';

const ALL_ATTRIBUTE_KEYS: AttributeKey[] = [
  'finishing',
  'passing',
  'vision',
  'dribbling',
  'tackling',
  'marking',
  'pace',
  'stamina',
  'strength',
  'goalkeeping',
];

const POTENTIAL_BAND_ORDER: PotentialBand[] = [
  'Limitado',
  'Comum',
  'Promissor',
  'Alto Potencial',
  'Diferenciado',
  'Talento Raro',
];

export const MAX_SIMULTANEOUS_OBSERVATIONS = 4;

/**
 * Generates noisy, scout-skill-dependent attribute ranges on the internal 0-100 scale
 * (rendered in UI as 0,0-10,0 ranges such as "7,5–8,5").
 * Better scouts and deeper observation narrow the interval, while imperfect observers
 * can genuinely misjudge a quality slightly.
 */
export function estimateAttributesWithUncertainty(
  player: Player,
  accuracy1to20: number,
  knowledge0to100: number,
  seedKey: string,
): {
  ranges: Record<AttributeKey, AttributeRange>;
  uncertaintyTenScale: number;
} {
  const rng = createSeededRng(seedKey);
  const accNorm = clamp(accuracy1to20, 1, 20) / 20; // 0.05 to 1.0
  const knowNorm = clamp(knowledge0to100, 15, 100) / 100;

  // Half-width on 0-100 scale: from ~15 (1,5 on 0-10) down to ~3 (0,3 on 0-10)
  const baseHalfWidth = Math.round(clamp(17 - accNorm * 7.5 - knowNorm * 6.8, 2.5, 16));
  const biasScale = Math.max(1.5, baseHalfWidth * (1.15 - accNorm * 0.65));

  const ranges = {} as Record<AttributeKey, AttributeRange>;

  for (const key of ALL_ATTRIBUTE_KEYS) {
    const trueVal = player.attributes[key];
    // Deterministic reading bias per (source, player, attribute)
    const readingBias = Math.round((rng() - 0.5) * 2 * biasScale);
    const perceivedCenter = clamp(trueVal + readingBias, 15, 98);
    const localHalf = Math.max(2, Math.round(baseHalfWidth + (rng() - 0.5) * 3));
    const min = clamp(perceivedCenter - localHalf, 10, 96);
    const max = clamp(perceivedCenter + localHalf, min + 2, 99);
    ranges[key] = { min, max };
  }

  return {
    ranges,
    uncertaintyTenScale: Number((baseHalfWidth / 10).toFixed(1)),
  };
}

/**
 * Estimates qualitative potential band with realistic scout fallibility.
 * Never returns exact numeric potential.
 */
export function estimatePotentialBand(
  player: Player,
  judgingPotential1to20: number,
  knowledge0to100: number,
  seedKey: string,
): PotentialBand {
  const trueBand = potentialToBand(player.potential, player.age);
  const trueIdx = POTENTIAL_BAND_ORDER.indexOf(trueBand);
  const rng = createSeededRng(`${seedKey}_pot`);

  const missChance = clamp(
    0.58 - (judgingPotential1to20 / 20) * 0.34 - (knowledge0to100 / 100) * 0.2,
    0.05,
    0.52,
  );
  if (rng() < missChance) {
    const shift = rng() < 0.5 ? -1 : 1;
    const shiftedIdx = clamp(trueIdx + shift, 0, POTENTIAL_BAND_ORDER.length - 1);
    return POTENTIAL_BAND_ORDER[shiftedIdx];
  }
  return trueBand;
}

/**
 * Extracts perceived strengths & weaknesses from estimated ranges (without leaking true values).
 */
export function summarizeObservedQualities(
  position: Position,
  ranges: Record<AttributeKey, AttributeRange>,
): { strengths: string[]; weaknesses: string[] } {
  const relevant = ALL_ATTRIBUTE_KEYS.filter((k) =>
    position === 'GOL' ? true : k !== 'goalkeeping',
  );
  const scored = relevant.map((key) => ({
    key,
    label: ATTRIBUTE_LABELS_PT[key],
    mid: (ranges[key].min + ranges[key].max) / 2,
    rangeText: formatAttributeRange(ranges[key].min, ranges[key].max),
  }));
  scored.sort((a, b) => b.mid - a.mid);

  const strengths = scored
    .slice(0, 2)
    .map((s) => `${s.label} (${s.rangeText})`);
  const weaknesses = scored
    .slice(-2)
    .reverse()
    .map((w) => `${w.label} (${w.rangeText})`);

  return { strengths, weaknesses };
}

/**
 * Builds a realistic ScoutReport driven by the scout's judging attributes and region specialty.
 */
export function buildScoutReport(params: {
  player: Player;
  scout: Scout;
  round: number;
  knowledge?: number;
  existingId?: string;
  shortlisted?: boolean;
}): ScoutReport {
  const { player, scout, round } = params;
  const specialtyBonus = scout.specialtyRegion === player.region ? 2 : 0;
  const effAbility = clamp(scout.judgingAbility + specialtyBonus, 1, 20);
  const effPotential = clamp(scout.judgingPotential + specialtyBonus, 1, 20);
  const seed = `${scout.id}_${player.id}`;
  const rng = createSeededRng(`${seed}_rep`);

  const knowledge =
    params.knowledge ??
    Math.round(clamp(36 + effAbility * 1.4 + rng() * 14, 35, 72));

  const { ranges, uncertaintyTenScale } = estimateAttributesWithUncertainty(
    player,
    effAbility,
    knowledge,
    `${seed}_k${Math.floor(knowledge / 15)}`,
  );

  const potentialBand = estimatePotentialBand(player, effPotential, knowledge, `${seed}_k${Math.floor(knowledge / 20)}`);
  const { strengths, weaknesses } = summarizeObservedQualities(player.position, ranges);

  // Scouts detect technical/obvious traits first; deeper behavioral ones require the Observer
  const visibleTraits: PlayerSpecialTrait[] = [];
  if (knowledge >= 48 && player.specialTraits.length > 0) {
    visibleTraits.push(player.specialTraits[0]);
  }
  if (knowledge >= 78 && player.specialTraits.length > 1) {
    visibleTraits.push(player.specialTraits[1]);
  }

  // Compute qualitative grade from perceived midpoints + perceived potential band (no exact OVR leak)
  const potIdx = POTENTIAL_BAND_ORDER.indexOf(potentialBand);
  const avgCoreMid =
    ALL_ATTRIBUTE_KEYS.filter((k) => (player.position === 'GOL' ? k === 'goalkeeping' : k !== 'goalkeeping'))
      .map((k) => (ranges[k].min + ranges[k].max) / 2)
      .sort((a, b) => b - a)
      .slice(0, 4)
      .reduce((acc, v) => acc + v, 0) / 4;

  const gradeScore = avgCoreMid * 0.65 + (55 + potIdx * 8) * 0.35;
  const grade: ScoutReport['grade'] =
    gradeScore >= 84
      ? 'A+'
      : gradeScore >= 78
        ? 'A'
        : gradeScore >= 71
          ? 'B+'
          : gradeScore >= 64
            ? 'B'
            : 'C';

  // Legacy numeric range fields kept synced internally for compatibility (never shown as OVR/POT truth)
  const legacyErr = Math.max(3, Math.round(uncertaintyTenScale * 8));
  const estMinOvr = clamp(player.overall - legacyErr, 42, 95);
  const estMaxOvr = clamp(player.overall + legacyErr, estMinOvr + 2, 98);
  const estMinPot = clamp(player.potential - legacyErr - 2, estMinOvr, 96);
  const estMaxPot = clamp(player.potential + legacyErr + 2, estMinPot + 2, 99);

  const summary = `Perfil observado: ${player.playingProfile}. Destaques em ${strengths.join(' e ')}. Teto estimado: ${potentialBand}. Margem de leitura ±${uncertaintyTenScale.toFixed(1).replace('.', ',')}.`;

  return {
    id: params.existingId ?? `rep_${round}_${player.id}_${scout.id}`,
    playerId: player.id,
    scoutId: scout.id,
    scoutName: scout.name,
    scoutAccuracy: effAbility,
    region: player.region,
    knowledge,
    grade,
    estimatedMinOvr: estMinOvr,
    estimatedMaxOvr: estMaxOvr,
    estimatedMinPot: estMinPot,
    estimatedMaxPot: estMaxPot,
    estimatedAttributes: ranges,
    potentialBand,
    observedProfile: player.playingProfile,
    discoveredTraits: visibleTraits,
    strengths,
    weaknesses,
    uncertainty: uncertaintyTenScale,
    summary,
    recommendedFee: Math.round((player.marketValue * (0.94 + rng() * 0.18)) / 50_000) * 50_000,
    shortlisted: params.shortlisted ?? false,
    discoveredRound: round,
  };
}

/**
 * Deepens an existing scout report: raises knowledge (capped at 92% so uncertainty shrinks
 * realistically instead of turning into a raw spreadsheet) and tightens attribute intervals.
 */
export function deepenExistingScoutReport(
  report: ScoutReport,
  player: Player,
  scout: Scout | undefined,
  round: number,
): ScoutReport {
  const effectiveScout: Scout = scout ?? {
    id: report.scoutId || 'scout_default',
    name: report.scoutName || 'Olheiro do Clube',
    nationality: 'Brasil',
    specialtyRegion: player.region,
    judgingAbility: report.scoutAccuracy ?? 14,
    judgingPotential: report.scoutAccuracy ?? 14,
    adaptability: 14,
    weeklyWage: 12_000,
    hired: true,
    assignedRegion: player.region,
    missionFocus: 'first_team',
    missionProgress: 50,
  };
  const nextKnowledge = Math.min(92, report.knowledge + 26);
  return buildScoutReport({
    player,
    scout: effectiveScout,
    round,
    knowledge: nextKnowledge,
    existingId: report.id,
    shortlisted: report.shortlisted,
  });
}

/**
 * Creates or advances an individual ObserverReport (Observador).
 * Tracks a single player progressively across matches to uncover behavioral traits,
 * ambition, personality archetype, and real field strengths/limitations.
 */
export function createOrAdvanceObserverReport(params: {
  player: Player;
  existing?: ObserverReport;
  round: number;
  observerName?: string;
  analyticsLevel?: number; // 1-5 club analytics facility
}): ObserverReport {
  const { player, existing, round, analyticsLevel = 2 } = params;
  const observerName = params.observerName ?? existing?.observerName ?? 'Celso Alencar (Observador)';
  const roundsWatched = existing ? existing.roundsWatched + 1 : 1;

  const stage: ObserverStage =
    roundsWatched >= 4 ? 'completo' : roundsWatched >= 2 ? 'acompanhamento' : 'inicial';

  const reliability = clamp(
    42 + roundsWatched * 13 + analyticsLevel * 3,
    46,
    95,
  );
  const effectiveAccuracy = clamp(12 + Math.min(6, roundsWatched * 1.5) + analyticsLevel * 0.5, 11, 20);

  const { ranges } = estimateAttributesWithUncertainty(
    player,
    effectiveAccuracy,
    reliability,
    `obs_${player.id}_s${stage}`,
  );
  const potentialBand = estimatePotentialBand(
    player,
    effectiveAccuracy,
    reliability,
    `obs_${player.id}_s${stage}`,
  );
  const { strengths, weaknesses } = summarizeObservedQualities(player.position, ranges);

  // Progressive discovery of behavioral traits, personality, and ambition
  const discoveredTraits: PlayerSpecialTrait[] =
    stage === 'completo'
      ? [...player.specialTraits]
      : stage === 'acompanhamento'
        ? player.specialTraits.slice(0, Math.min(2, player.specialTraits.length))
        : player.specialTraits.slice(0, 1);

  const discoveredPersonality: PersonalityArchetype | undefined =
    stage === 'inicial' ? undefined : player.personality.archetype;

  const discoveredAmbition: PlayerAmbition | undefined =
    stage === 'completo' ? player.ambition : undefined;

  let behavioralNotes = '';
  if (stage === 'inicial') {
    behavioralNotes = `Primeira observação em campo concluída. Atua claramente como ${player.playingProfile}, com destaque inicial em ${strengths[0]}. Mais jogos são necessários para ler sua reação sob pressão e comportamento de vestiário.`;
  } else if (stage === 'acompanhamento') {
    const traitLine =
      discoveredTraits.length > 0
        ? `Indícios comportamentais observados: ${discoveredTraits.join(', ')}.`
        : 'Comportamento disciplinado sem sinais claros de oscilação.';
    behavioralNotes = `Acompanhamento individual (${roundsWatched} rodadas). Perfil emocional tende a "${discoveredPersonality}". ${traitLine} Ponto de atenção em campo: ${weaknesses[0]}.`;
  } else {
    const traitLine =
      discoveredTraits.length > 0
        ? `Características confirmadas: ${discoveredTraits.join(' · ')}.`
        : 'Perfil mental equilibrado e estável.';
    behavioralNotes = `Dossiê completo após ${roundsWatched} observações diretas. Personalidade "${discoveredPersonality}" e objetivo pessoal claro: "${discoveredAmbition}". ${traitLine} Entrega sólida em ${strengths.join(' e ')}, mas exige proteção quanto a ${weaknesses[0]}.`;
  }

  return {
    playerId: player.id,
    observerName,
    stage,
    roundsWatched,
    startedRound: existing?.startedRound ?? round,
    lastUpdatedRound: round,
    discoveredTraits,
    discoveredAmbition,
    discoveredPersonality,
    observedProfile: player.playingProfile,
    fieldStrengths: strengths,
    fieldLimitations: weaknesses,
    behavioralNotes,
    reliability,
    refinedAttributes: ranges,
    potentialBand,
  };
}

/**
 * Evaluates tactical compatibility between a player's PlayingProfile and club tactics + coach style.
 */
function computeTacticalCompatibility(
  profile: PlayingProfile,
  club: Club,
  coachStyle: string,
): number {
  let score = 68;
  const t = club.tactics;

  // Passing style alignment
  if (t.passingStyle === 'curto') {
    if (
      profile === 'Zagueiro Construtor' ||
      profile === 'Volante Construtor' ||
      profile === 'Armador' ||
      profile === 'Goleiro Líbero' ||
      profile === 'Atacante Móvel'
    ) {
      score += 18;
    } else if (profile === 'Zagueiro Destruidor' || profile === 'Centroavante de Referência') {
      score -= 10;
    }
  } else if (t.passingStyle === 'direto') {
    if (
      profile === 'Centroavante de Referência' ||
      profile === 'Ponta Velocista' ||
      profile === 'Finalizador' ||
      profile === 'Zagueiro Destruidor'
    ) {
      score += 16;
    } else if (profile === 'Volante Construtor' || profile === 'Armador') {
      score -= 8;
    }
  }

  // Pressing & mentality alignment
  if (t.pressing === 'gegenpress' || t.mentality === 'pressao_total') {
    if (profile === 'Box-to-Box' || profile === 'Zagueiro de Antecipação' || profile === 'Ponta Velocista') {
      score += 12;
    } else if (profile === 'Centroavante de Referência' || profile === 'Lateral Defensivo') {
      score -= 8;
    }
  } else if (t.mentality === 'defensiva' || t.defensiveLine === 'baixa') {
    if (
      profile === 'Zagueiro Destruidor' ||
      profile === 'Volante Marcador' ||
      profile === 'Lateral Defensivo' ||
      profile === 'Goleiro Clássico'
    ) {
      score += 15;
    } else if (profile === 'Lateral Ofensivo' || profile === 'Goleiro Líbero') {
      score -= 10;
    }
  }

  // Coach philosophy alignment
  if (coachStyle === 'Posse & Base') {
    if (profile === 'Zagueiro Construtor' || profile === 'Armador' || profile === 'Volante Construtor') {
      score += 8;
    }
  } else if (coachStyle === 'Defesa Sólida') {
    if (profile === 'Zagueiro Destruidor' || profile === 'Volante Marcador' || profile === 'Lateral Defensivo') {
      score += 8;
    }
  } else if (coachStyle === 'Ofensivo') {
    if (profile === 'Lateral Ofensivo' || profile === 'Ponta Driblador' || profile === 'Finalizador') {
      score += 8;
    }
  }

  return clamp(Math.round(score), 32, 96);
}

/**
 * Sporting Director's independent analysis of a target player.
 * Evaluates squad needs, tactical fit, financials, age, and personality,
 * and can explicitly disagree with Scout opinions.
 */
export function evaluatePlayerBySportingDirector(
  state: GameState,
  player: Player,
): SportingDirectorAssessment {
  const club = state.clubs[state.userClubId];
  const director = state.owner.sportingDirector;
  const coachStyle = state.owner.coach.style;

  const squad = Object.values(state.players).filter(
    (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
  );
  const samePosPlayers = squad.filter(
    (p) => p.position === player.position || p.secondaryPositions?.includes(player.position),
  );
  const naturalSamePos = squad.filter((p) => p.position === player.position);
  const avgSquadPosLevel =
    naturalSamePos.length > 0
      ? naturalSamePos.reduce((s, p) => s + p.overall, 0) / naturalSamePos.length
      : 60;
  const oldestAtPos = naturalSamePos.reduce((m, p) => Math.max(m, p.age), 0);

  const minDepthNeeded =
    player.position === 'ZAG' ? 4 : player.position === 'GOL' || player.position === 'MC' || player.position === 'ATA' ? 2 : 2;

  let squadNeedLevel: SportingDirectorAssessment['squadNeedLevel'] = 'Elenco Coberto';
  if (naturalSamePos.length < minDepthNeeded || (naturalSamePos.length === minDepthNeeded && oldestAtPos >= 32)) {
    squadNeedLevel = 'Prioridade Alta';
  } else if (player.overall >= avgSquadPosLevel + 3 || samePosPlayers.length <= minDepthNeeded) {
    squadNeedLevel = 'Carência Moderada';
  }

  const tacticalFitScore = computeTacticalCompatibility(player.playingProfile, club, coachStyle);
  const tacticalFitLabel: SportingDirectorAssessment['tacticalFitLabel'] =
    tacticalFitScore >= 82
      ? 'Encaixe Ideal'
      : tacticalFitScore >= 68
        ? 'Compatível'
        : tacticalFitScore >= 54
          ? 'Adaptação Necessária'
          : 'Fora do Modelo';

  // Financial & contract assessment
  const budgetRatio = club.transferBudget > 0 ? player.marketValue / club.transferBudget : 99;
  const currentWages = squad.reduce((s, p) => s + p.wage, 0);
  const wageHeadroom = club.wageBudget - currentWages;
  const feeIsHigh = budgetRatio > 0.72;
  const wageIsTight = player.wage > Math.max(15_000, wageHeadroom * 0.85);

  let financialVerdict = 'Operação viável dentro do teto orçamentário do clube.';
  if (player.clubId === null) {
    financialVerdict = 'Oportunidade livre/base de mercado com baixo risco patrimonial.';
  } else if (feeIsHigh && wageIsTight) {
    financialVerdict = 'Custo de aquisição e pedida salarial pressionam fortemente o fluxo de caixa.';
  } else if (feeIsHigh) {
    financialVerdict = 'Valor de mercado consome grande fatia do orçamento de transferências.';
  } else if (wageIsTight) {
    financialVerdict = 'Passe acessível, mas salário exige reequilíbrio da folha.';
  } else if (player.age <= 22 && player.potential >= player.overall + 8) {
    financialVerdict = 'Excelente margem de revenda futura e valorização patrimonial.';
  }

  // Personality & dressing room evaluation
  const hasRiskTrait =
    player.specialTraits.includes('Temperamental') ||
    player.specialTraits.includes('Treme em grandes jogos') ||
    player.specialTraits.includes('Inconsistente');
  const hasAnchorTrait =
    player.specialTraits.includes('Líder nato') ||
    player.specialTraits.includes('Profissional exemplar') ||
    player.specialTraits.includes('Leal ao clube');

  let personalityNote = `Perfil emocional ${player.personality.archetype.toLowerCase()}; objetivo atual: "${player.ambition}".`;
  if (hasRiskTrait) {
    personalityNote = `Alerta comportamental (${player.specialTraits.filter((t) => t === 'Temperamental' || t === 'Treme em grandes jogos' || t === 'Inconsistente').join(', ')}): exige gestão firme de vestiário.`;
  } else if (hasAnchorTrait) {
    personalityNote = `Perfil confiável (${player.specialTraits.filter((t) => t === 'Líder nato' || t === 'Profissional exemplar' || t === 'Leal ao clube').join(', ')}), agrega maturidade ao projeto.`;
  }

  // Director's independent composite score
  let directorScore = 54;
  directorScore += (tacticalFitScore - 65) * 0.52;
  directorScore += squadNeedLevel === 'Prioridade Alta' ? 16 : squadNeedLevel === 'Carência Moderada' ? 7 : -9;
  directorScore += clamp((player.overall - avgSquadPosLevel) * 1.4, -14, 18);
  if (feeIsHigh) directorScore -= 14;
  if (wageIsTight) directorScore -= 8;
  if (player.age >= 32) directorScore -= 10;
  else if (player.age <= 22) directorScore += 6;
  if (hasRiskTrait) directorScore -= 8;
  if (hasAnchorTrait) directorScore += 6;

  const verdict: DirectorVerdict =
    directorScore >= 76
      ? 'Recomenda Forte'
      : directorScore >= 62
        ? 'Recomenda com Ressalvas'
        : directorScore >= 48
          ? 'Monitorar'
          : 'Desaconselha';

  // Compare explicitly against scout reports to model realistic internal debate
  const scoutReport = state.scoutReports.find((r) => r.playerId === player.id);
  let agreesWithScouts = true;
  let disagreementReason: string | undefined;

  if (scoutReport) {
    const scoutEnthusiastic = scoutReport.grade === 'A+' || scoutReport.grade === 'A';
    const scoutCool = scoutReport.grade === 'B' || scoutReport.grade === 'C';

    if (scoutEnthusiastic && (verdict === 'Desaconselha' || verdict === 'Monitorar')) {
      agreesWithScouts = false;
      const reasons: string[] = [];
      if (tacticalFitScore < 62) {
        reasons.push(`o perfil "${player.playingProfile}" foge do modelo de jogo atual`);
      }
      if (feeIsHigh || wageIsTight) {
        reasons.push('o pacote financeiro compromete o equilíbrio do clube');
      }
      if (squadNeedLevel === 'Elenco Coberto') {
        reasons.push(`a posição ${player.position} já está bem servida no elenco`);
      }
      if (hasRiskTrait) {
        reasons.push('o perfil comportamental traz risco ao vestiário');
      }
      disagreementReason = `Diverge do olheiro (${scoutReport.grade}): apesar do talento técnico apontado, ${reasons.slice(0, 2).join(' e ') || 'o custo-benefício não justifica a operação agora'}.`;
    } else if (scoutCool && verdict === 'Recomenda Forte') {
      agreesWithScouts = false;
      disagreementReason = `Diverge do olheiro (${scoutReport.grade}): o relatório subestima o impacto prático — o perfil "${player.playingProfile}" entrega encaixe tático imediato para uma carência real do elenco.`;
    }
  }

  const recommendedMaxFee = Math.max(
    100_000,
    Math.round(
      (player.marketValue *
        (verdict === 'Recomenda Forte' ? 1.08 : verdict === 'Recomenda com Ressalvas' ? 0.94 : 0.78)) /
        50_000,
    ) * 50_000,
  );

  const summary =
    `${squadNeedLevel} para ${player.position}. ${tacticalFitLabel} (${tacticalFitScore}%) como ${player.playingProfile} no esquema ${club.tactics.formation}. ${financialVerdict}`;

  return {
    playerId: player.id,
    directorName: director.name,
    verdict,
    tacticalFitScore,
    tacticalFitLabel,
    squadNeedLevel,
    financialVerdict,
    personalityNote,
    agreesWithScouts,
    disagreementReason,
    summary,
    recommendedMaxFee,
  };
}

/**
 * Generates top squad needs and sporting director recommendations across the market.
 */
export function getSportingDirectorSquadNeeds(state: GameState): Array<{
  position: Position;
  severity: 'Prioridade Alta' | 'Carência Moderada';
  reason: string;
}> {
  const club = state.clubs[state.userClubId];
  const squad = Object.values(state.players).filter(
    (p) => p.clubId === club.id && isSeniorSquadPlayer(p),
  );
  const targets: Array<{ pos: Position; minCount: number }> = [
    { pos: 'GOL', minCount: 2 },
    { pos: 'ZAG', minCount: 4 },
    { pos: 'LD', minCount: 2 },
    { pos: 'LE', minCount: 2 },
    { pos: 'VOL', minCount: 2 },
    { pos: 'MC', minCount: 2 },
    { pos: 'MEI', minCount: 1 },
    { pos: 'PD', minCount: 1 },
    { pos: 'PE', minCount: 1 },
    { pos: 'ATA', minCount: 2 },
  ];

  const needs: Array<{
    position: Position;
    severity: 'Prioridade Alta' | 'Carência Moderada';
    reason: string;
  }> = [];

  for (const t of targets) {
    const group = squad.filter((p) => p.position === t.pos);
    const avgAge = group.length > 0 ? group.reduce((s, p) => s + p.age, 0) / group.length : 0;
    if (group.length < t.minCount) {
      needs.push({
        position: t.pos,
        severity: 'Prioridade Alta',
        reason: `Apenas ${group.length} opção natural para ${t.pos} (mínimo recomendado: ${t.minCount}).`,
      });
    } else if (avgAge >= 30.5) {
      needs.push({
        position: t.pos,
        severity: 'Carência Moderada',
        reason: `Setor envelhecido (média ${avgAge.toFixed(1).replace('.', ',')} anos) — precisa de renovação.`,
      });
    }
  }

  return needs.slice(0, 5);
}

export interface PlayerVisibilityAssessment {
  isOwnClub: boolean;
  scoutReport?: ScoutReport;
  observerReport?: ObserverReport;
  hasAnyIntel: boolean;
  knowledgeLevel: number; // 0-100
  observedProfile: PlayingProfile | null;
  potentialBand: PotentialBand | null;
  knownTraits: PlayerSpecialTrait[];
  knownPersonality: PersonalityArchetype | null;
  knownAmbition: PlayerAmbition | null;
  attributes: Record<
    AttributeKey,
    | { kind: 'exact'; value: number; text: string }
    | { kind: 'range'; min: number; max: number; text: string }
    | { kind: 'unknown'; text: string }
  >;
  highlightSummary: string;
}

/**
 * Unified information-hiding & multi-source merge layer used by PlayerDetailModal,
 * TransfersView, ScoutingView, and OverviewAndSquadView.
 * Guarantees no raw OVR/POT spreadsheet leaks for external players.
 */
export function getPlayerVisibilityAssessment(
  state: GameState,
  player: Player,
): PlayerVisibilityAssessment {
  const isOwnClub = player.clubId === state.userClubId;
  const scoutReport = state.scoutReports.find((r) => r.playerId === player.id);
  const observerReport = state.observerReports?.[player.id];

  const attributes = {} as PlayerVisibilityAssessment['attributes'];

  if (isOwnClub) {
    for (const key of ALL_ATTRIBUTE_KEYS) {
      attributes[key] = {
        kind: 'exact',
        value: player.attributes[key],
        text: formatTenScale(player.attributes[key]),
      };
    }
    const sorted = ALL_ATTRIBUTE_KEYS.filter((k) =>
      player.position === 'GOL' ? true : k !== 'goalkeeping',
    )
      .map((k) => ({ k, v: player.attributes[k] }))
      .sort((a, b) => b.v - a.v)
      .slice(0, 2);

    return {
      isOwnClub: true,
      scoutReport,
      observerReport,
      hasAnyIntel: true,
      knowledgeLevel: 100,
      observedProfile: player.playingProfile,
      potentialBand: potentialToBand(player.potential, player.age),
      knownTraits: player.specialTraits,
      knownPersonality: player.personality.archetype,
      knownAmbition: player.ambition,
      attributes,
      highlightSummary: sorted
        .map((s) => `${ATTRIBUTE_LABELS_PT[s.k]} ${formatTenScale(s.v)}`)
        .join(' · '),
    };
  }

  // External player: merge Scout + Observer intel (intersect intervals when both exist)
  const hasScout = Boolean(scoutReport);
  const hasObs = Boolean(observerReport);
  const hasAnyIntel = hasScout || hasObs;

  if (!hasAnyIntel) {
    for (const key of ALL_ATTRIBUTE_KEYS) {
      attributes[key] = { kind: 'unknown', text: '?' };
    }
    return {
      isOwnClub: false,
      hasAnyIntel: false,
      knowledgeLevel: 0,
      observedProfile: null,
      potentialBand: null,
      knownTraits: [],
      knownPersonality: null,
      knownAmbition: null,
      attributes,
      highlightSummary: 'Sem relatório — acione olheiro ou observador',
    };
  }

  // Ensure legacy ScoutReports loaded from old saves still produce estimated ranges
  const scoutRanges =
    scoutReport?.estimatedAttributes ??
    (scoutReport
      ? estimateAttributesWithUncertainty(
          player,
          scoutReport.scoutAccuracy ?? 14,
          scoutReport.knowledge,
          `${scoutReport.scoutId}_${player.id}_legacy`,
        ).ranges
      : undefined);
  const obsRanges = observerReport?.refinedAttributes;

  for (const key of ALL_ATTRIBUTE_KEYS) {
    const sR = scoutRanges?.[key];
    const oR = obsRanges?.[key];
    if (sR && oR) {
      // Intersect or average-tighten when both sources watched the player
      const min = Math.max(sR.min, oR.min);
      const max = Math.min(sR.max, oR.max);
      const lo = min <= max ? min : Math.round((sR.min + oR.min) / 2);
      const hi = min <= max ? max : Math.round((sR.max + oR.max) / 2);
      attributes[key] = {
        kind: 'range',
        min: lo,
        max: hi,
        text: formatAttributeRange(lo, hi),
      };
    } else if (oR) {
      attributes[key] = {
        kind: 'range',
        min: oR.min,
        max: oR.max,
        text: formatAttributeRange(oR.min, oR.max),
      };
    } else if (sR) {
      attributes[key] = {
        kind: 'range',
        min: sR.min,
        max: sR.max,
        text: formatAttributeRange(sR.min, sR.max),
      };
    } else {
      attributes[key] = { kind: 'unknown', text: '?' };
    }
  }

  const traitSet = new Set<PlayerSpecialTrait>();
  for (const t of scoutReport?.discoveredTraits ?? []) traitSet.add(t);
  for (const t of observerReport?.discoveredTraits ?? []) traitSet.add(t);

  const knowledgeLevel = Math.max(
    scoutReport?.knowledge ?? 0,
    observerReport?.reliability ?? 0,
  );
  const observedProfile =
    observerReport?.observedProfile ??
    scoutReport?.observedProfile ??
    (knowledgeLevel >= 45 ? player.playingProfile : null);
  const potentialBand =
    observerReport?.potentialBand ??
    scoutReport?.potentialBand ??
    potentialToBand(player.potential, player.age);

  const highlights =
    observerReport?.fieldStrengths ??
    scoutReport?.strengths ??
    [];

  return {
    isOwnClub: false,
    scoutReport,
    observerReport,
    hasAnyIntel: true,
    knowledgeLevel,
    observedProfile,
    potentialBand,
    knownTraits: Array.from(traitSet),
    knownPersonality: observerReport?.discoveredPersonality ?? null,
    knownAmbition: observerReport?.discoveredAmbition ?? null,
    attributes,
    highlightSummary:
      highlights.length > 0
        ? highlights.join(' · ')
        : observedProfile
          ? `Perfil: ${observedProfile}`
          : 'Observação inicial',
  };
}
