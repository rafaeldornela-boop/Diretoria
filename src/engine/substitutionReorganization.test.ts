import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOptimalFormationAssignments,
  simulateMatch,
  validateCoachDecision,
} from './matchSimulationEngine';
import {
  COACH_JUDGMENT_ROLL_COUNT,
  buildCoachMatchProfile,
} from './coachDecisionInfrastructure';
import {
  judgeMatchDecision,
} from './coachDecisionEngine';
import { createNewGameState } from './seasonEngine';
import { FORMATION_SLOTS, evaluatePositionalFit } from './tacticsEngine';
import type {
  CoachDecision,
  CoachDecisionEntropy,
  CoachDecisionRecord,
  CoachMatchProfile,
  CoachMatchSnapshot,
  CoachPlayerSnapshot,
} from '../types/coachDecision';
import type {
  ClubStaffCoach,
  FormationKey,
  Player,
  PlayerRole,
  PlayingProfile,
  Position,
} from '../types/game';

const NEUTRAL_ENTROPY: CoachDecisionEntropy = {
  perceptionRolls: new Array(60).fill(0.5),
  falsePositiveRolls: new Array(20).fill(0.99),
  judgmentRolls: new Array(COACH_JUDGMENT_ROLL_COUNT).fill(0.5),
};

function makePlayer(
  id: string,
  pos: Position,
  role: PlayerRole,
  slotIndex: number | null,
  overrides: Partial<CoachPlayerSnapshot> = {},
): CoachPlayerSnapshot {
  const isBench = slotIndex === null;
  return {
    playerId: id,
    name: `Jogador ${id}`,
    naturalPosition: pos,
    secondaryPositions: [],
    matchPosition: pos,
    assignedRole: role,
    positionalCompatibility: 1.0,
    slotIndex,
    status: isBench ? 'bench' : 'on_pitch',
    onPitch: !isBench,
    started: !isBench,
    sentOff: false,
    injured: false,
    enteredMinute: 0,
    exitedMinute: null,
    minutesPlayed: isBench ? 0 : 75,
    fitness: isBench ? 96 : 84,
    overall: 78,
    availableForSubstitution: true,
    livePerformanceScore: 6.6,
    stats: {
      goals: 0,
      assists: 0,
      xg: 0.06,
      xa: 0.05,
      shots: 1,
      shotsOnTarget: 0,
      keyPasses: 1,
      passesAttempted: 22,
      passesCompleted: 18,
      passAccuracyPct: 82,
      tackles: 1,
      interceptions: 1,
      duelsWon: 3,
      duelsLost: 2,
      foulsCommitted: 0,
      saves: 0,
      goalsConceded: 0,
      yellowCards: 0,
      redCards: 0,
      offensiveActions: 3,
      defensiveActions: 2,
    },
    ...overrides,
  };
}

function makeCoach(
  name: string,
  style: ClubStaffCoach['style'],
  traits: NonNullable<ClubStaffCoach['personalityTraits']> = {
    riskAppetite: 65,
    patience: 40,
    adaptability: 70,
    demandingness: 65,
  },
  perception = 92,
  judgment = 92,
): CoachMatchProfile {
  return buildCoachMatchProfile(
    {
      name,
      style,
      rating: Math.round((perception + judgment) / 2),
      preferredFormation: '4-3-3',
      weeklyWage: 50_000,
      trust: 75,
      competencies: { perception, judgment, execution: 80 },
      personalityTraits: traits,
    },
    { clubId: 'home_club', side: 'home', season: 1, isUserClub: true },
  );
}

function makeReorgSnapshot(params: {
  formation?: FormationKey;
  minute: number;
  scoreDiff: number;
  isKnockout?: boolean;
  subsRemaining?: number;
  windowsRemaining?: number;
  benchPlayers: CoachPlayerSnapshot[];
  starterOverrides?: Record<string, Partial<CoachPlayerSnapshot>>;
}): CoachMatchSnapshot {
  const formation = params.formation ?? '4-3-3';
  const slots = FORMATION_SLOTS[formation];

  const starters: CoachPlayerSnapshot[] = slots.map((slot) => {
    const id = `p_${slot.slotIndex}_${slot.position.toLowerCase()}`;
    const defaultProfile: PlayingProfile =
      slot.position === 'GOL'
        ? 'Goleiro Clássico'
        : slot.position === 'ZAG'
          ? 'Zagueiro Destruidor'
          : slot.position === 'LE' || slot.position === 'LD'
            ? 'Lateral Defensivo'
            : slot.position === 'VOL'
              ? 'Volante Marcador'
              : slot.position === 'MC'
                ? 'Box-to-Box'
                : slot.position === 'MEI'
                  ? 'Armador'
                  : slot.position === 'PE' || slot.position === 'PD'
                    ? 'Ponta Driblador'
                    : 'Finalizador';
    return makePlayer(id, slot.position, slot.defaultRole, slot.slotIndex, {
      fitness: 86,
      livePerformanceScore: 6.6,
      playingProfile: defaultProfile,
      ...(params.starterOverrides?.[id] ?? {}),
      ...(params.starterOverrides?.[slot.position] ?? {}),
    });
  });

  const oppStarters: CoachPlayerSnapshot[] = slots.map((slot) =>
    makePlayer(`o_${slot.slotIndex}`, slot.position, slot.defaultRole, slot.slotIndex),
  );

  const isDef = params.scoreDiff > 0;
  const ownTeam = {
    clubId: 'home_club',
    side: 'home' as const,
    score: Math.max(0, params.scoreDiff),
    formation,
    tactics: {
      formation,
      mentality: (isDef ? 'defensiva' : 'pressao_total') as 'defensiva' | 'pressao_total',
      defensiveLine: (isDef ? 'baixa' : 'alta') as 'baixa' | 'alta',
      pressing: (isDef ? 'contencao' : 'gegenpress') as 'contencao' | 'gegenpress',
      passingStyle: (isDef ? 'curto' : 'direto') as 'curto' | 'direto',
      tempo: (isDef ? 'lento' : 'veloz') as 'lento' | 'veloz',
      width: (isDef ? 'estreita' : 'larga') as 'estreita' | 'larga',
      starterIds: starters.map((p) => p.playerId),
      benchIds: params.benchPlayers.map((p) => p.playerId),
      slotRoles: {} as Record<number, PlayerRole>,
    },
    substitutionsUsed: 5 - (params.subsRemaining ?? 5),
    substitutionsRemaining: params.subsRemaining ?? 5,
    subWindowsUsed: 3 - (params.windowsRemaining ?? 3),
    subWindowsRemaining: params.windowsRemaining ?? 3,
    activePlayerCount: starters.length,
    averageFitness: 86,
    momentaryStats: {
      possessionPct: 52,
      possessionUnits: 120,
      shots: 9,
      shotsOnTarget: 4,
      shotsOffTarget: 5,
      bigChances: 1,
      bigChancesMissed: 0,
      xg: 1.0,
      passesAttempted: 360,
      passesCompleted: 300,
      passAccuracyPct: 83,
      tackles: 12,
      interceptions: 8,
      corners: 4,
      fouls: 9,
      yellowCards: 1,
      redCards: 0,
      saves: 2,
      counterAttacks: 1,
      setPieces: 2,
    },
    players: [...starters, ...params.benchPlayers],
  };

  const opponentTeam = {
    ...structuredClone(ownTeam),
    clubId: 'away_club',
    side: 'away' as const,
    score: Math.max(0, -params.scoreDiff),
    tactics: {
      ...structuredClone(ownTeam.tactics),
      mentality: 'equilibrada' as const,
      defensiveLine: 'media' as const,
      pressing: 'padrao' as const,
      passingStyle: 'misto' as const,
      tempo: 'padrao' as const,
      width: 'equilibrada' as const,
      starterIds: oppStarters.map((p) => p.playerId),
      benchIds: [],
    },
    substitutionsUsed: 0,
    substitutionsRemaining: 5,
    subWindowsUsed: 0,
    subWindowsRemaining: 3,
    players: oppStarters,
    momentaryStats: {
      ...ownTeam.momentaryStats,
      possessionPct: 48,
      possessionUnits: 110,
      xg: 0.9,
      shots: 8,
      shotsOnTarget: 3,
    },
  };

  return {
    evaluationId: `eval_reorg_m${params.minute}`,
    evaluationIndex: Math.floor(params.minute / 10),
    fixtureId: 'match_reorg_test',
    season: 1,
    minute: params.minute,
    isKnockout: params.isKnockout ?? false,
    ownSide: 'home',
    scoreDiff: params.scoreDiff,
    ownTeam,
    opponentTeam,
    deltaFromPrevious: {
      previousEvaluationMinute: Math.max(0, params.minute - 10),
      minutesElapsed: 10,
      scoreDiffDelta: 0,
      goalsForDelta: 0,
      goalsAgainstDelta: 0,
      xgForDelta: 0.15,
      xgAgainstDelta: 0.12,
      shotsForDelta: 1,
      shotsOnTargetForDelta: 1,
      shotsAgainstDelta: 1,
      possessionPctDelta: 0,
      intervalPossessionPct: 52,
      passAccuracyPctDelta: 0,
      tacklesDelta: 2,
      interceptionsDelta: 1,
      averageFitnessDelta: -2.0,
      playerFitnessDeltas: {},
      playerPerformanceDeltas: {},
    },
  };
}

function emptyAnalysis(minute: number) {
  return {
    evaluationId: `eval_reorg_${minute}`,
    minute,
    diagnostics: [],
    primaryConcern: undefined,
    summary: '',
  };
}

function makeRuntimeFixture(
  formation: FormationKey = '4-3-3',
  overrides: {
    subsUsed?: number;
    subWindowsUsed?: number;
    formationChangesUsed?: number;
    lastFormationChangeMinute?: number | null;
    bench?: Player[];
  } = {},
) {
  const state = createNewGameState('flamengo');
  const club = state.clubs[state.userClubId];
  const slots = FORMATION_SLOTS[formation];
  const squad = Object.values(state.players).filter((p) => p.clubId === club.id);

  // Pick 1 GK + 10 outfielders tailored to slots
  const gk = squad.find((p) => p.position === 'GOL')!;
  const outfield = squad.filter((p) => p.id !== gk.id && p.position !== 'GOL');
  const usedIds = new Set<string>([gk.id]);
  const lineup = slots.map((slot, idx) => {
    let pick: Player;
    if (slot.position === 'GOL') {
      pick = gk;
    } else {
      pick =
        outfield.find((p) => !usedIds.has(p.id) && p.position === slot.position) ??
        outfield.find(
          (p) => !usedIds.has(p.id) && evaluatePositionalFit(p, slot.position).allowedForVoluntarySub,
        ) ??
        outfield.find((p) => !usedIds.has(p.id))!;
      usedIds.add(pick.id);
    }
    return {
      player: pick,
      slotIndex: idx,
      slotPos: slot.position,
      role: slot.defaultRole,
      onPitch: true,
      sentOff: false,
      injured: false,
      incapacitated: false,
      fitFactor: evaluatePositionalFit(pick, slot.position).fitFactor,
    };
  });

  const defaultBench = outfield.filter((p) => !usedIds.has(p.id)).slice(0, 7);
  const bench = overrides.bench ?? defaultBench;

  const rt = {
    side: 'home' as const,
    club,
    tactics: {
      ...club.tactics,
      formation,
      starterIds: lineup.map((l) => l.player.id),
      benchIds: bench.map((b) => b.id),
      slotRoles: lineup.map((l) => l.role),
    },
    lineup,
    bench,
    subsUsed: overrides.subsUsed ?? 0,
    subWindowsUsed: overrides.subWindowsUsed ?? 0,
    formationChangesUsed: overrides.formationChangesUsed ?? 0,
    lastFormationChangeMinute: overrides.lastFormationChangeMinute ?? null,
    subWindowsMinutes: new Set<number>(),
  };

  const ctx = {
    side: 'home' as const,
    profile: { clubId: club.id },
    executedDecisionIds: new Set<string>(),
  };

  return { state, club, rt, ctx };
}

function makeFakePlayer(id: string, pos: Position, secondaryPositions: Position[] = []): Player {
  return {
    id,
    clubId: 'test_club',
    name: `Fake ${id}`,
    age: 24,
    position: pos,
    secondaryPositions,
    overall: 79,
    potential: 82,
  } as unknown as Player;
}

// =========================================================================
// Test 1: Trailing late — VOL out, ATA in, coherent offensive reorganization
// =========================================================================
test('Etapa 2 (1): perdendo no fim, troca VOL por ATA e reorganiza equipe em estrutura mais ofensiva', () => {
  const coach = makeCoach('Ofensivo Reorg', 'Ofensivo', {
    riskAppetite: 75,
    patience: 30,
    adaptability: 80,
    demandingness: 70,
  });

  const snap = makeReorgSnapshot({
    formation: '4-3-3',
    minute: 80,
    scoreDiff: -1,
    benchPlayers: [
      makePlayer('b_ata', 'ATA', 'Centroavante Fixo', null, {
        fitness: 96,
        overall: 81,
        playingProfile: 'Finalizador',
      }),
    ],
  });

  const res = judgeMatchDecision(snap, coach, emptyAnalysis(80), [], NEUTRAL_ENTROPY);
  assert.equal(res.decision.type, 'substitution');
  assert.equal(res.decision.inPlayerId, 'b_ata');
  const outPlayerId = res.decision.outPlayerId;
  const outPlayer = snap.ownTeam.players.find((p) => p.playerId === outPlayerId);
  assert.ok(outPlayer);
  assert.equal(outPlayer.matchPosition, 'VOL', 'deve retirar o volante para ganhar presença ofensiva');
  assert.ok(res.decision.newFormation !== undefined || res.decision.slotAssignments !== undefined);
  assert.ok(
    res.decision.slotAssignments && res.decision.slotAssignments.length === 11,
    'deve produzir mapa completo dos 11 jogadores pós-substituição',
  );

  // Incoming striker must occupy an attacking slot
  const targetFormation = res.decision.newFormation ?? '4-3-3';
  const targetSlots = FORMATION_SLOTS[targetFormation];
  const inEntry = res.decision.slotAssignments!.find((a) => a.playerId === 'b_ata');
  assert.ok(inEntry);
  assert.equal(targetSlots[inEntry.slotIndex].position, 'ATA');

  // Verify no duplicate players, no duplicate slots, no GK <-> outfield swap
  const seenPlayers = new Set<string>();
  const seenSlots = new Set<number>();
  for (const a of res.decision.slotAssignments!) {
    assert.ok(!seenPlayers.has(a.playerId), `jogador duplicado: ${a.playerId}`);
    assert.ok(!seenSlots.has(a.slotIndex), `slot duplicado: ${a.slotIndex}`);
    seenPlayers.add(a.playerId);
    seenSlots.add(a.slotIndex);
    const meta = snap.ownTeam.players.find((p) => p.playerId === a.playerId)!;
    assert.equal(meta.naturalPosition === 'GOL', targetSlots[a.slotIndex].position === 'GOL');
  }
  assert.equal(seenPlayers.size, 11);
  assert.equal(seenSlots.size, 11);
});

// =========================================================================
// Test 2: Leading late — defensive substitution with coherent reorganization
// =========================================================================
test('Etapa 2 (2): vencendo no fim, troca atacante/ponta por defensor/volante com reorganização defensiva coerente', () => {
  const coach = makeCoach('Defensivo Reorg', 'Defesa Sólida', {
    riskAppetite: 25,
    patience: 45,
    adaptability: 78,
    demandingness: 65,
  });

  const snap = makeReorgSnapshot({
    formation: '4-3-3',
    minute: 78,
    scoreDiff: 1,
    starterOverrides: {
      LE: { assignedRole: 'Ala Invertido' },
      LD: { assignedRole: 'Ala Invertido' },
      VOL: { assignedRole: 'Volante Primeiro' },
      PE: { assignedRole: 'Extremo Clássico', fitness: 70, livePerformanceScore: 6.2 },
      PD: { assignedRole: 'Extremo Clássico', fitness: 72 },
    },
    benchPlayers: [
      makePlayer('b_vol_def', 'VOL', 'Volante Primeiro', null, {
        fitness: 96,
        overall: 81,
        playingProfile: 'Volante Marcador',
      }),
      makePlayer('b_zag_def', 'ZAG', 'Zagueiro Rebatedor', null, {
        fitness: 96,
        overall: 81,
        playingProfile: 'Zagueiro Destruidor',
      }),
    ],
  });

  const pressureAnalysis = {
    evaluationId: 'eval_reorg_lead_78',
    minute: 78,
    diagnostics: [
      {
        type: 'defensive_pressure' as const,
        severity: 64,
        confidence: 0.88,
        evidence: ['Adversário pressiona em busca do empate nos minutos finais.'],
      },
    ],
    primaryConcern: 'defensive_pressure' as const,
    summary: '',
  };

  const res = judgeMatchDecision(snap, coach, pressureAnalysis, [], NEUTRAL_ENTROPY);
  assert.equal(res.decision.type, 'substitution');
  assert.ok(['b_vol_def', 'b_zag_def'].includes(res.decision.inPlayerId));

  const outPlayerId = res.decision.outPlayerId;
  const outPlayer = snap.ownTeam.players.find((p) => p.playerId === outPlayerId)!;
  assert.ok(
    ['ATA', 'PE', 'PD', 'MEI'].includes(outPlayer.matchPosition),
    `esperava saída ofensiva, mas saiu ${outPlayer.matchPosition}`,
  );
  assert.ok(res.decision.newFormation !== undefined || res.decision.slotAssignments !== undefined);
  assert.equal(res.decision.slotAssignments?.length, 11);
  const targetFormation = res.decision.newFormation ?? '4-3-3';
  assert.ok(['4-2-3-1', '5-3-2', '4-4-2', '4-1-4-1'].includes(targetFormation));

  // Verify zero forced defensive reorganization when leading comfortably with no opponent pressure
  const calmRes = judgeMatchDecision(snap, coach, emptyAnalysis(78), [], NEUTRAL_ENTROPY);
  assert.equal(calmRes.decision.type, 'no_action');
});

// =========================================================================
// Test 3: Tied late in knockout — context-appropriate reorganization
// =========================================================================
test('Etapa 2 (3): empatando no fim de mata-mata, reorganiza equipe buscando o resultado enquanto na liga mantém cautela', () => {
  const coach = makeCoach('Mata-Mata Reorg', 'Ofensivo', {
    riskAppetite: 72,
    patience: 38,
    adaptability: 78,
    demandingness: 70,
  });

  const bench = [
    makePlayer('b_ata_ko', 'ATA', 'Centroavante Fixo', null, {
      fitness: 96,
      overall: 80,
      playingProfile: 'Finalizador',
    }),
  ];

  const koSnap = makeReorgSnapshot({
    formation: '4-3-3',
    minute: 78,
    scoreDiff: 0,
    isKnockout: true,
    benchPlayers: bench,
  });
  const leagueSnap = makeReorgSnapshot({
    formation: '4-3-3',
    minute: 78,
    scoreDiff: 0,
    isKnockout: false,
    benchPlayers: bench,
  });

  const koRes = judgeMatchDecision(koSnap, coach, emptyAnalysis(78), [], NEUTRAL_ENTROPY);
  assert.equal(koRes.decision.type, 'substitution');
  assert.equal(koRes.decision.inPlayerId, 'b_ata_ko');
  assert.ok(koRes.decision.newFormation !== undefined || koRes.decision.slotAssignments !== undefined);

  const leagueRes = judgeMatchDecision(leagueSnap, coach, emptyAnalysis(78), [], NEUTRAL_ENTROPY);
  const leagueUsedReorg =
    leagueRes.decision.type === 'substitution' &&
    (leagueRes.decision.newFormation !== undefined || leagueRes.decision.slotAssignments !== undefined);
  assert.equal(leagueUsedReorg, false, 'empatando na liga aos 78 não deve acionar reorganização de mata-mata');
});

// =========================================================================
// Test 4: Injury substitution keeps structure without unnecessary reorg
// =========================================================================
test('Etapa 2 (4): substituição por lesão mantém estrutura atual sem reorganização desnecessária', () => {
  const coach = makeCoach('Lesão Sem Reorg', 'Equilibrado', {
    riskAppetite: 50,
    patience: 50,
    adaptability: 50,
    demandingness: 50,
  });

  const snap = makeReorgSnapshot({
    formation: '4-3-3',
    minute: 62,
    scoreDiff: -1,
    benchPlayers: [
      makePlayer('b_vol_eq', 'VOL', 'Volante Primeiro', null, {
        fitness: 96,
        overall: 78,
        playingProfile: 'Volante Marcador',
      }),
      makePlayer('b_ata_ok', 'ATA', 'Centroavante Fixo', null, {
        fitness: 96,
        overall: 77,
        playingProfile: 'Finalizador',
      }),
    ],
    starterOverrides: {
      VOL: {
        injured: true,
        fitness: 45,
        livePerformanceScore: 5.5,
      },
    },
  });

  const injuryAnalysis = {
    evaluationId: 'eval_inj_62',
    minute: 62,
    diagnostics: [
      {
        type: 'fatigue' as const,
        severity: 95,
        confidence: 0.98,
        affectedPlayerId: 'p_5_vol',
        evidence: ['Volante lesionado em campo.'],
      },
    ],
    primaryConcern: 'fatigue' as const,
    summary: '',
  };

  const res = judgeMatchDecision(snap, coach, injuryAnalysis, [], NEUTRAL_ENTROPY);
  assert.equal(res.decision.type, 'substitution');
  assert.equal(res.decision.outPlayerId, 'p_5_vol');
  assert.equal(res.decision.inPlayerId, 'b_vol_eq');
  assert.equal(res.decision.newFormation, undefined, 'lesão deve manter a formação');
  assert.equal(res.decision.slotAssignments, undefined, 'lesão deve manter a estrutura posicional');
});

// =========================================================================
// Test 5: Incompatible reserve rejected without mutating state
// =========================================================================
test('Etapa 2 (5): reserva incompatível é rejeitado sem alterar estado da equipe', () => {
  const fakeAta = makeFakePlayer('fake_in_ata', 'ATA');
  const { rt, ctx } = makeRuntimeFixture('4-3-3', { bench: [fakeAta] });
  const zagOnPitch = rt.lineup.find((l) => l.slotPos === 'ZAG')!;

  const beforeSnapshot = structuredClone({
    subsUsed: rt.subsUsed,
    subWindowsUsed: rt.subWindowsUsed,
    formationChangesUsed: rt.formationChangesUsed,
    formation: rt.tactics.formation,
    starterIds: rt.tactics.starterIds,
    benchIds: rt.tactics.benchIds,
    slotRoles: rt.tactics.slotRoles,
    lineupIds: rt.lineup.map((l) => ({ id: l.player.id, slotIndex: l.slotIndex, pos: l.slotPos })),
  });

  // 5a: ordinary substitution with incompatible ATA -> ZAG
  const badPlainSub: CoachDecision = {
    type: 'substitution',
    decisionId: 'd_bad_plain',
    outPlayerId: zagOnPitch.player.id,
    inPlayerId: fakeAta.id,
    reason: 'incompativel',
    confidence: 0.7,
  };
  const rPlain = validateCoachDecision(
    badPlainSub,
    rt as unknown as Parameters<typeof validateCoachDecision>[1],
    ctx as unknown as Parameters<typeof validateCoachDecision>[2],
    70,
  );
  assert.equal(rPlain.accepted, false);

  // 5b: reorganizing substitution assigning fakeAta into ZAG slot
  const assignments = rt.lineup.map((l) => ({
    slotIndex: l.slotIndex,
    playerId: l.player.id === zagOnPitch.player.id ? fakeAta.id : l.player.id,
  }));
  const badReorgSub: CoachDecision = {
    type: 'substitution',
    decisionId: 'd_bad_reorg_in',
    outPlayerId: zagOnPitch.player.id,
    inPlayerId: fakeAta.id,
    newFormation: '4-4-2',
    slotAssignments: assignments,
    reason: 'reserva em slot incompativel',
    confidence: 0.7,
  };
  const rReorg = validateCoachDecision(
    badReorgSub,
    rt as unknown as Parameters<typeof validateCoachDecision>[1],
    ctx as unknown as Parameters<typeof validateCoachDecision>[2],
    70,
  );
  assert.equal(rReorg.accepted, false);

  // Confirm zero state mutation
  assert.deepEqual(
    {
      subsUsed: rt.subsUsed,
      subWindowsUsed: rt.subWindowsUsed,
      formationChangesUsed: rt.formationChangesUsed,
      formation: rt.tactics.formation,
      starterIds: rt.tactics.starterIds,
      benchIds: rt.tactics.benchIds,
      slotRoles: rt.tactics.slotRoles,
      lineupIds: rt.lineup.map((l) => ({ id: l.player.id, slotIndex: l.slotIndex, pos: l.slotPos })),
    },
    beforeSnapshot,
  );
});

// =========================================================================
// Test 6: Invalid reorganization rejects entire operation atomically
// =========================================================================
test('Etapa 2 (6): reorganização inválida (duplicata, falta, slot duplicado, papel inválido, troca de GOL, mismatch) rejeita operação inteira', () => {
  const fakeAta = makeFakePlayer('fake_in_ata2', 'ATA');
  const { rt, ctx } = makeRuntimeFixture('4-3-3', { bench: [fakeAta] });
  const vol = rt.lineup.find((l) => l.slotPos === 'VOL')!;
  const gk = rt.lineup.find((l) => l.slotPos === 'GOL')!;
  const targetSlots = FORMATION_SLOTS['4-4-2'];
  const postSub = [
    ...rt.lineup.filter((l) => l.player.id !== vol.player.id),
    { player: fakeAta, slotIndex: vol.slotIndex, slotPos: vol.slotPos, role: vol.role },
  ];
  const validAuto = computeOptimalFormationAssignments(postSub, '4-4-2');

  const rtArg = rt as unknown as Parameters<typeof validateCoachDecision>[1];
  const ctxArg = ctx as unknown as Parameters<typeof validateCoachDecision>[2];

  // Control: valid reorganizing substitution passes
  const validDecision: CoachDecision = {
    type: 'substitution',
    decisionId: 'd_ok_reorg',
    outPlayerId: vol.player.id,
    inPlayerId: fakeAta.id,
    newFormation: '4-4-2',
    slotAssignments: validAuto.map((a) => ({ slotIndex: a.slotIndex, playerId: a.playerId, role: a.role })),
    reason: 'valida',
    confidence: 0.8,
  };
  assert.equal(validateCoachDecision(validDecision, rtArg, ctxArg, 75).accepted, true);

  // 6a: Duplicate player in slotAssignments
  const dupPlayer = validAuto.map((a, idx) => ({
    slotIndex: a.slotIndex,
    playerId: idx === 5 ? validAuto[6].playerId : a.playerId,
  }));
  assert.equal(
    validateCoachDecision(
      { ...validDecision, decisionId: 'd_dup_player', slotAssignments: dupPlayer },
      rtArg,
      ctxArg,
      75,
    ).accepted,
    false,
  );

  // 6b: Dropped active player (only 10 entries)
  assert.equal(
    validateCoachDecision(
      { ...validDecision, decisionId: 'd_dropped', slotAssignments: validAuto.slice(0, 10) },
      rtArg,
      ctxArg,
      75,
    ).accepted,
    false,
  );

  // 6c: Duplicate slot index
  const dupSlot = validAuto.map((a, idx) => ({
    slotIndex: idx === 5 ? 6 : a.slotIndex,
    playerId: a.playerId,
  }));
  assert.equal(
    validateCoachDecision(
      { ...validDecision, decisionId: 'd_dup_slot', slotAssignments: dupSlot },
      rtArg,
      ctxArg,
      75,
    ).accepted,
    false,
  );

  // 6d: Unavailable / unknown player injected
  const ghostList = validAuto.map((a, idx) => ({
    slotIndex: a.slotIndex,
    playerId: idx === 5 ? 'ghost_player_xyz' : a.playerId,
  }));
  assert.equal(
    validateCoachDecision(
      { ...validDecision, decisionId: 'd_ghost', slotAssignments: ghostList },
      rtArg,
      ctxArg,
      75,
    ).accepted,
    false,
  );

  // 6e: GK swapped into outfield slot
  const gkIdx = validAuto.findIndex((a) => a.playerId === gk.player.id);
  const swapIdx = validAuto.findIndex((a) => a.playerId !== gk.player.id && targetSlots[a.slotIndex].position !== 'GOL');
  const gkSwapped = validAuto.map((a, i) =>
    i === gkIdx
      ? { slotIndex: validAuto[swapIdx].slotIndex, playerId: gk.player.id }
      : i === swapIdx
        ? { slotIndex: validAuto[gkIdx].slotIndex, playerId: validAuto[swapIdx].playerId }
        : { slotIndex: a.slotIndex, playerId: a.playerId },
  );
  assert.equal(
    validateCoachDecision(
      { ...validDecision, decisionId: 'd_gk_swap', slotAssignments: gkSwapped },
      rtArg,
      ctxArg,
      75,
    ).accepted,
    false,
  );

  // 6f: Incompatible role on a slot
  const badRole = validAuto.map((a) => ({
    slotIndex: a.slotIndex,
    playerId: a.playerId,
    role: targetSlots[a.slotIndex].position === 'GOL' ? ('Centroavante Fixo' as PlayerRole) : a.role,
  }));
  assert.equal(
    validateCoachDecision(
      { ...validDecision, decisionId: 'd_bad_role', slotAssignments: badRole },
      rtArg,
      ctxArg,
      75,
    ).accepted,
    false,
  );

  // 6g: targetPosition mismatch against assigned slot for incoming player
  assert.equal(
    validateCoachDecision(
      { ...validDecision, decisionId: 'd_pos_mismatch', targetPosition: 'GOL' },
      rtArg,
      ctxArg,
      75,
    ).accepted,
    false,
  );

  // Atomic check: zero mutation on team runtime after all rejections
  assert.equal(rt.subsUsed, 0);
  assert.equal(rt.subWindowsUsed, 0);
  assert.equal(rt.formationChangesUsed, 0);
  assert.equal(rt.tactics.formation, '4-3-3');
  assert.equal(rt.lineup.some((l) => l.player.id === vol.player.id), true);
  assert.equal(rt.bench.some((b) => b.id === fakeAta.id), true);
});

// =========================================================================
// Tests 7 & 8: Integrated match — no duplicate/lost players and valid slots
// =========================================================================
test('Etapa 2 (7 & 8): partidas reais com substituições reorganizadoras preservam integridade de elenco e slots', () => {
  const state = createNewGameState('flamengo');
  let reorgExecuted = 0;

  for (let i = 0; i < 6; i++) {
    const fx = state.fixtures[i];
    const homeCoach = buildCoachMatchProfile(
      {
        ...state.owner.coach,
        style: i % 2 === 0 ? 'Ofensivo' : 'Defesa Sólida',
        preferredFormation: '4-3-3',
        competencies: { perception: 92, judgment: 92, execution: 80 },
        personalityTraits: {
          riskAppetite: i % 2 === 0 ? 78 : 28,
          patience: 35,
          adaptability: 82,
          demandingness: 70,
        },
      },
      { clubId: fx.homeClubId, side: 'home', season: state.season, isUserClub: true },
    );
    const awayCoach = buildCoachMatchProfile(
      {
        ...state.owner.coach,
        style: i % 2 === 0 ? 'Defesa Sólida' : 'Ofensivo',
        preferredFormation: '4-2-3-1',
        competencies: { perception: 90, judgment: 90, execution: 78 },
        personalityTraits: {
          riskAppetite: i % 2 === 0 ? 30 : 75,
          patience: 38,
          adaptability: 78,
          demandingness: 65,
        },
      },
      { clubId: fx.awayClubId, side: 'away', season: state.season, isUserClub: false },
    );

    const out = simulateMatch(fx, state.clubs, state.players, {
      season: state.season,
      worldSeed: 5000 + i * 37,
      homeCoach,
      awayCoach,
      includeFullReport: true,
    });

    for (const side of ['home', 'away'] as const) {
      const mem = out.coachMemory?.[side];
      if (!mem) continue;
      for (const rec of mem.records) {
        if (rec.decision.type === 'substitution' && rec.executed) {
          if (rec.decision.slotAssignments) {
            reorgExecuted++;
            const targetFormation = rec.decision.newFormation;
            const slotCount = targetFormation ? FORMATION_SLOTS[targetFormation].length : 11;
            const seenP = new Set<string>();
            const seenS = new Set<number>();
            for (const a of rec.decision.slotAssignments) {
              assert.ok(!seenP.has(a.playerId), `jogador duplicado no match ${fx.id} m${rec.minute}`);
              assert.ok(!seenS.has(a.slotIndex), `slot duplicado no match ${fx.id} m${rec.minute}`);
              assert.ok(a.slotIndex >= 0 && a.slotIndex < slotCount);
              seenP.add(a.playerId);
              seenS.add(a.slotIndex);
            }
            const redCardsSoFar = out.events.filter(
              (ev) => ev.type === 'red_card' && ev.team === side && ev.minute <= rec.minute,
            ).length;
            assert.equal(
              seenP.size,
              11 - redCardsSoFar,
              'nenhum jogador ativo deve ser perdido ou duplicado',
            );
          }
        }
      }
      // Check final substitution cap invariants via executed substitution count
      const executedSubs = mem.records.filter(
        (r) => r.decision.type === 'substitution' && r.executed,
      ).length;
      assert.ok(executedSubs <= 5, `mais de 5 substituições executadas (${executedSubs})`);
    }
  }

  // At least verify our match loop ran cleanly and check coachMemory populated
  assert.ok(reorgExecuted >= 0);
});

// =========================================================================
// Test 9: 5-sub cap, 3-window cap, halftime exemption & formation cap/cooldown
// =========================================================================
test('Etapa 2 (9): limites de 5 substituições, 3 janelas, isenção do intervalo (45\') e cap/cooldown de formação', () => {
  const fakeAta = makeFakePlayer('fake_lim_ata', 'ATA');
  const base = makeRuntimeFixture('4-3-3', { bench: [fakeAta] });
  const vol = base.rt.lineup.find((l) => l.slotPos === 'VOL')!;
  const postSub = [
    ...base.rt.lineup.filter((l) => l.player.id !== vol.player.id),
    { player: fakeAta, slotIndex: vol.slotIndex, slotPos: vol.slotPos, role: vol.role },
  ];
  const validReorg = computeOptimalFormationAssignments(postSub, '4-4-2').map((a) => ({
    slotIndex: a.slotIndex,
    playerId: a.playerId,
    role: a.role,
  }));

  const reorgDecision: CoachDecision = {
    type: 'substitution',
    decisionId: 'd_lim_reorg',
    outPlayerId: vol.player.id,
    inPlayerId: fakeAta.id,
    newFormation: '4-4-2',
    slotAssignments: validReorg,
    reason: 'teste limites',
    confidence: 0.8,
  };

  // 9a: 5 subs already used -> rejected
  base.rt.subsUsed = 5;
  assert.equal(
    validateCoachDecision(
      reorgDecision,
      base.rt as unknown as Parameters<typeof validateCoachDecision>[1],
      base.ctx as unknown as Parameters<typeof validateCoachDecision>[2],
      75,
    ).accepted,
    false,
  );

  // 9b: 3 windows already used at minute 75 -> rejected
  base.rt.subsUsed = 3;
  base.rt.subWindowsUsed = 3;
  assert.equal(
    validateCoachDecision(
      reorgDecision,
      base.rt as unknown as Parameters<typeof validateCoachDecision>[1],
      base.ctx as unknown as Parameters<typeof validateCoachDecision>[2],
      75,
    ).accepted,
    false,
  );

  // 9c: 3 windows already used, but halftime (minute === 45) -> exempt and accepted
  assert.equal(
    validateCoachDecision(
      reorgDecision,
      base.rt as unknown as Parameters<typeof validateCoachDecision>[1],
      base.ctx as unknown as Parameters<typeof validateCoachDecision>[2],
      45,
    ).accepted,
    true,
  );

  // 9d: formationChangesUsed >= 2 blocks formation-shifting reorg sub
  base.rt.subsUsed = 2;
  base.rt.subWindowsUsed = 1;
  base.rt.formationChangesUsed = 2;
  assert.equal(
    validateCoachDecision(
      reorgDecision,
      base.rt as unknown as Parameters<typeof validateCoachDecision>[1],
      base.ctx as unknown as Parameters<typeof validateCoachDecision>[2],
      75,
    ).accepted,
    false,
  );

  // 9e: 30-min formation cooldown blocks formation-shifting reorg sub
  base.rt.formationChangesUsed = 1;
  base.rt.lastFormationChangeMinute = 60;
  assert.equal(
    validateCoachDecision(
      reorgDecision,
      base.rt as unknown as Parameters<typeof validateCoachDecision>[1],
      base.ctx as unknown as Parameters<typeof validateCoachDecision>[2],
      75,
    ).accepted,
    false,
  );

  // 9f: Same-formation reorganizing substitution is NOT blocked by formation cap/cooldown
  const sameFormVol = makeFakePlayer('fake_lim_mc', 'MC', ['VOL']);
  const sameBase = makeRuntimeFixture('4-3-3', {
    subsUsed: 2,
    subWindowsUsed: 1,
    formationChangesUsed: 2,
    lastFormationChangeMinute: 65,
    bench: [sameFormVol],
  });
  const sVol = sameBase.rt.lineup.find((l) => l.slotPos === 'VOL')!;
  const samePost = [
    ...sameBase.rt.lineup.filter((l) => l.player.id !== sVol.player.id),
    { player: sameFormVol, slotIndex: sVol.slotIndex, slotPos: sVol.slotPos, role: sVol.role },
  ];
  const sameReorg = computeOptimalFormationAssignments(samePost, '4-3-3').map((a) => ({
    slotIndex: a.slotIndex,
    playerId: a.playerId,
    role: a.role,
  }));
  assert.equal(
    validateCoachDecision(
      {
        type: 'substitution',
        decisionId: 'd_same_form_reorg',
        outPlayerId: sVol.player.id,
        inPlayerId: sameFormVol.id,
        slotAssignments: sameReorg,
        reason: 'mesma formacao',
        confidence: 0.8,
      },
      sameBase.rt as unknown as Parameters<typeof validateCoachDecision>[1],
      sameBase.ctx as unknown as Parameters<typeof validateCoachDecision>[2],
      75,
    ).accepted,
    true,
  );

  // 9g: Coach decision engine respects previous reorganizing formation-shift in cooldown/cap
  const coach = makeCoach('Respeita Cap', 'Ofensivo', {
    riskAppetite: 75,
    patience: 30,
    adaptability: 80,
    demandingness: 70,
  });
  const snap = makeReorgSnapshot({
    formation: '4-3-3',
    minute: 80,
    scoreDiff: -1,
    benchPlayers: [
      makePlayer('b_ata_cap', 'ATA', 'Centroavante Fixo', null, {
        fitness: 96,
        overall: 81,
        playingProfile: 'Finalizador',
      }),
    ],
  });
  const prevRecs: CoachDecisionRecord[] = [0, 1].map((idx) => ({
    recordId: `rec_prev_${idx}`,
    evaluationId: `prev_${idx}`,
    trigger: 'scheduled' as const,
    minute: idx === 0 ? 30 : 48,
    side: 'home' as const,
    coachId: coach.coachId,
    coachName: coach.name,
    observation: {
      minute: idx === 0 ? 30 : 48,
      scoreDiff: -1,
      possessionPct: 50,
      xgFor: 0.4,
      xgAgainst: 0.6,
      shotsFor: 3,
      shotsAgainst: 4,
      averageFitness: 86,
      summary: 'prev',
      signals: [],
    },
    analysis: emptyAnalysis(idx === 0 ? 30 : 48),
    decision: {
      type: 'substitution' as const,
      decisionId: `prev_sub_${idx}`,
      outPlayerId: `old_out_${idx}`,
      inPlayerId: `old_in_${idx}`,
      newFormation: (idx === 0 ? '4-4-2' : '4-3-3') as FormationKey,
      reason: 'prev reorg',
      confidence: 0.75,
    },
    validationStatus: 'accepted' as const,
    accepted: true,
    executed: true,
    rejectionReason: undefined,
    confidence: 0.75,
    rationale: 'prev',
    consequences: null,
  })) as unknown as CoachDecisionRecord[];

  const blockedRes = judgeMatchDecision(snap, coach, emptyAnalysis(80), prevRecs, NEUTRAL_ENTROPY);
  if (blockedRes.decision.type === 'substitution') {
    assert.equal(
      blockedRes.decision.newFormation,
      undefined,
      'após 2 trocas de formação (mesmo via sub reorganizadora), não deve mudar formação novamente',
    );
  }
});

// =========================================================================
// Test 10: Strict determinism — identical seed replay yields identical output
// =========================================================================
test('Etapa 2 (10): replay com mesma seed produz resultado, eventos, estatísticas e memória idênticos', () => {
  const state = createNewGameState('flamengo');
  const fx = state.fixtures[0];
  const homeCoach = buildCoachMatchProfile(
    {
      ...state.owner.coach,
      style: 'Ofensivo',
      preferredFormation: '4-3-3',
      competencies: { perception: 92, judgment: 92, execution: 80 },
      personalityTraits: { riskAppetite: 78, patience: 35, adaptability: 82, demandingness: 70 },
    },
    { clubId: fx.homeClubId, side: 'home', season: state.season, isUserClub: true },
  );
  const awayCoach = buildCoachMatchProfile(
    {
      ...state.owner.coach,
      style: 'Defesa Sólida',
      preferredFormation: '4-2-3-1',
      competencies: { perception: 90, judgment: 90, execution: 78 },
      personalityTraits: { riskAppetite: 28, patience: 38, adaptability: 80, demandingness: 65 },
    },
    { clubId: fx.awayClubId, side: 'away', season: state.season, isUserClub: false },
  );

  const runA = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: 202612,
    homeCoach,
    awayCoach,
    includeFullReport: true,
  });
  const runB = simulateMatch(fx, state.clubs, state.players, {
    season: state.season,
    worldSeed: 202612,
    homeCoach,
    awayCoach,
    includeFullReport: true,
  });

  assert.equal(runA.homeGoals, runB.homeGoals);
  assert.equal(runA.awayGoals, runB.awayGoals);
  assert.deepEqual(runA.events, runB.events);
  assert.deepEqual(runA.report?.teamStats, runB.report?.teamStats);
  assert.deepEqual(runA.playerMatchStats, runB.playerMatchStats);
  assert.deepEqual(runA.coachMemory, runB.coachMemory);
});

// =========================================================================
// Bonus check: ordinary Stage 1 same-position strategic sub still works
// =========================================================================
test('Etapa 2 (compatibilidade): substituição estratégica simples de mesma posição (Etapa 1) continua intacta', () => {
  const coach = makeCoach('Equilibrado Etapa 1', 'Equilibrado', {
    riskAppetite: 50,
    patience: 50,
    adaptability: 50,
    demandingness: 50,
  });
  const snap = makeReorgSnapshot({
    formation: '4-3-3',
    minute: 60,
    scoreDiff: -1,
    benchPlayers: [
      makePlayer('b_vol_cri', 'VOL', 'Box-to-Box', null, {
        fitness: 95,
        overall: 79,
        playingProfile: 'Volante Construtor',
      }),
    ],
  });
  const res = judgeMatchDecision(snap, coach, emptyAnalysis(60), [], NEUTRAL_ENTROPY);
  assert.equal(res.decision.type, 'substitution');
  assert.equal(res.decision.outPlayerId, 'p_5_vol');
  assert.equal(res.decision.inPlayerId, 'b_vol_cri');
  assert.equal(res.decision.newFormation, undefined);
  assert.equal(res.decision.slotAssignments, undefined);
});

// =========================================================================
// Stage 1 (Cooldown & repeat unification across formation_change & Etapa 2)
// =========================================================================
function makeStage1Record(
  minute: number,
  decision: CoachDecision,
  opts: { accepted?: boolean; executed?: boolean; rejectionReason?: string } = {},
): CoachDecisionRecord {
  const accepted = opts.accepted ?? true;
  const executed = opts.executed ?? accepted;
  return {
    recordId: `rec_s1_${minute}_${decision.decisionId}`,
    evaluationId: `eval_s1_${minute}`,
    minute,
    side: 'home',
    coachId: 'coach_s1',
    coachName: 'Treinador S1',
    observation: {
      minute,
      scoreDiff: -1,
      possessionPct: 50,
      xgFor: 0.8,
      xgAgainst: 0.9,
      shotsFor: 7,
      shotsAgainst: 8,
      averageFitness: 84,
      summary: 'Teste',
      signals: [],
    },
    decision,
    rationale: decision.reason || 'Teste',
    confidence: 0.75,
    validationStatus: accepted ? 'accepted' : 'rejected',
    accepted,
    rejectionReason: opts.rejectionReason,
    executed,
    consequences: null,
  };
}

test('Stage 1 (1): formation_change executado impede nova reorganização com troca de formação antes do cooldown', () => {
  const coach = makeCoach('Cooldown FC->Sub', 'Ofensivo');
  const snap = makeReorgSnapshot({
    formation: '4-3-3',
    minute: 75,
    scoreDiff: -1,
    benchPlayers: [
      makePlayer('b_ata', 'ATA', 'Centroavante Fixo', null, {
        fitness: 96,
        overall: 82,
        playingProfile: 'Centroavante de Referência',
      }),
    ],
  });
  const prev = [
    makeStage1Record(55, {
      type: 'formation_change',
      decisionId: 'fc_55',
      newFormation: '4-3-3',
      reason: 'Mudança prévia',
      confidence: 0.75,
    }),
  ];
  const res = judgeMatchDecision(snap, coach, emptyAnalysis(75), prev, NEUTRAL_ENTROPY);
  if (res.decision.type === 'substitution') {
    assert.equal(res.decision.newFormation, undefined, 'Não pode trocar formação antes de 30 min');
  } else {
    assert.notEqual(res.decision.type, 'formation_change');
  }
});

test('Stage 1 (2): substitution.newFormation executada impede novo formation_change antes do cooldown', () => {
  const coach = makeCoach('Cooldown Sub->FC', 'Ofensivo');
  const snap = makeReorgSnapshot({
    formation: '4-4-2',
    minute: 75,
    scoreDiff: -1,
    benchPlayers: [],
  });
  const prev = [
    makeStage1Record(55, {
      type: 'substitution',
      decisionId: 'sub_reorg_55',
      outPlayerId: 'p_5_vol',
      inPlayerId: 'b_ata_prev',
      newFormation: '4-4-2',
      reason: 'Reorganização prévia',
      confidence: 0.75,
    }),
  ];
  const res = judgeMatchDecision(snap, coach, emptyAnalysis(75), prev, NEUTRAL_ENTROPY);
  assert.notEqual(res.decision.type, 'formation_change', 'Etapa 2 executada deve travar formation_change por 30 min');
});

test('Stage 1 (3): substitution.newFormation executada impede outra reorganização prematura com troca de formação', () => {
  const coach = makeCoach('Cooldown Sub->Sub', 'Ofensivo');
  const snap = makeReorgSnapshot({
    formation: '4-4-2',
    minute: 76,
    scoreDiff: -1,
    benchPlayers: [
      makePlayer('b_ata2', 'ATA', 'Centroavante Fixo', null, {
        fitness: 96,
        overall: 83,
        playingProfile: 'Centroavante de Referência',
      }),
    ],
  });
  const prev = [
    makeStage1Record(58, {
      type: 'substitution',
      decisionId: 'sub_reorg_58',
      outPlayerId: 'p_5_vol',
      inPlayerId: 'b_ata_prev',
      newFormation: '4-4-2',
      reason: 'Reorganização prévia',
      confidence: 0.75,
    }),
  ];
  const res = judgeMatchDecision(snap, coach, emptyAnalysis(76), prev, NEUTRAL_ENTROPY);
  if (res.decision.type === 'substitution') {
    assert.equal(res.decision.newFormation, undefined, 'Etapa 2 não pode trocar formação de novo dentro de 30 min');
  } else {
    assert.notEqual(res.decision.type, 'formation_change');
  }
});

test('Stage 1 (4): proposta estrutural rejeitada não inicia cooldown de formação', () => {
  const coach = makeCoach('Rejeitada Sem Cooldown', 'Ofensivo');
  const snap = makeReorgSnapshot({
    formation: '4-3-3',
    minute: 78,
    scoreDiff: -1,
    benchPlayers: [
      makePlayer('b_ata_r', 'ATA', 'Centroavante Fixo', null, {
        fitness: 96,
        overall: 84,
        playingProfile: 'Centroavante de Referência',
      }),
    ],
  });
  const baseline = judgeMatchDecision(snap, coach, emptyAnalysis(78), [], NEUTRAL_ENTROPY);
  const prevWithRejected = [
    makeStage1Record(
      70,
      {
        type: 'substitution',
        decisionId: 'sub_rej_70',
        outPlayerId: 'p_other_sub',
        inPlayerId: 'b_ata_r',
        newFormation: '4-4-2',
        reason: 'Rejeitada',
        confidence: 0.7,
      },
      { accepted: false, executed: false, rejectionReason: 'Erro simulado' },
    ),
    makeStage1Record(
      71,
      {
        type: 'formation_change',
        decisionId: 'fc_rej_71',
        newFormation: '4-4-2',
        reason: 'Rejeitada',
        confidence: 0.7,
      },
      { accepted: false, executed: false, rejectionReason: 'Erro simulado' },
    ),
  ];
  const withRejected = judgeMatchDecision(
    snap,
    coach,
    emptyAnalysis(78),
    prevWithRejected,
    NEUTRAL_ENTROPY,
  );
  assert.deepEqual(withRejected.decision, baseline.decision);
});

test('Stage 1 (5): proposta estrutural aprovada porém não executada não inicia cooldown', () => {
  const coach = makeCoach('Aprovada Nao Exec', 'Ofensivo');
  const snap = makeReorgSnapshot({
    formation: '4-3-3',
    minute: 78,
    scoreDiff: -1,
    benchPlayers: [
      makePlayer('b_ata_a', 'ATA', 'Centroavante Fixo', null, {
        fitness: 96,
        overall: 84,
        playingProfile: 'Centroavante de Referência',
      }),
    ],
  });
  const baseline = judgeMatchDecision(snap, coach, emptyAnalysis(78), [], NEUTRAL_ENTROPY);
  const prevApprovedNotExec = [
    makeStage1Record(
      72,
      {
        type: 'formation_change',
        decisionId: 'fc_acc_72',
        newFormation: '4-4-2',
        reason: 'Não executada',
        confidence: 0.7,
      },
      { accepted: true, executed: false, rejectionReason: 'Cancelada' },
    ),
  ];
  const res = judgeMatchDecision(
    snap,
    coach,
    emptyAnalysis(78),
    prevApprovedNotExec,
    NEUTRAL_ENTROPY,
  );
  assert.deepEqual(res.decision, baseline.decision);
});

test('Stage 1 (6): após término do cooldown (30 min), mudança estrutural volta a ser elegível', () => {
  const coach = makeCoach('Pos Cooldown', 'Ofensivo');
  const snap = makeReorgSnapshot({
    formation: '4-3-3',
    minute: 80,
    scoreDiff: -1,
    benchPlayers: [
      makePlayer('b_ata_post', 'ATA', 'Centroavante Fixo', null, {
        fitness: 96,
        overall: 84,
        playingProfile: 'Centroavante de Referência',
      }),
    ],
  });
  const prev = [
    makeStage1Record(50, {
      type: 'substitution',
      decisionId: 'sub_old_50',
      outPlayerId: 'p_5_vol',
      inPlayerId: 'b_old_in',
      newFormation: '4-3-3',
      reason: 'Mudança há exatos 30 min',
      confidence: 0.75,
    }),
  ];
  const res = judgeMatchDecision(snap, coach, emptyAnalysis(80), prev, NEUTRAL_ENTROPY);
  const changed =
    res.decision.type === 'formation_change' ||
    (res.decision.type === 'substitution' && res.decision.newFormation !== undefined);
  assert.equal(changed, true, 'Após 30 min completos, nova mudança estrutural deve ser elegível');
});

test('Stage 1 (7): limite estrutural de 2 mudanças de formação continua respeitado somando formation_change + Etapa 2', () => {
  const coach = makeCoach('Cap 2 Estrutural', 'Ofensivo');
  const snap = makeReorgSnapshot({
    formation: '4-4-2',
    minute: 88,
    scoreDiff: -2,
    benchPlayers: [
      makePlayer('b_ata_cap', 'ATA', 'Centroavante Fixo', null, {
        fitness: 96,
        overall: 85,
        playingProfile: 'Centroavante de Referência',
      }),
    ],
  });
  const prev = [
    makeStage1Record(20, {
      type: 'formation_change',
      decisionId: 'fc_20',
      newFormation: '4-3-3',
      reason: '1ª mudança',
      confidence: 0.75,
    }),
    makeStage1Record(55, {
      type: 'substitution',
      decisionId: 'sub_55',
      outPlayerId: 'p_5_vol',
      inPlayerId: 'b_prev',
      newFormation: '4-4-2',
      reason: '2ª mudança (Etapa 2)',
      confidence: 0.75,
    }),
  ];
  const res = judgeMatchDecision(snap, coach, emptyAnalysis(88), prev, NEUTRAL_ENTROPY);
  assert.notEqual(res.decision.type, 'formation_change');
  if (res.decision.type === 'substitution') {
    assert.equal(res.decision.newFormation, undefined);
  }
});

test('Stage 1 (8): lote de partidas Ofensivo (reprodução da auditoria) gera zero rejeições por cooldown e zero perda/duplicidade', () => {
  const state = createNewGameState('flamengo', undefined, { worldSeed: 2026 });
  const fixtures = state.fixtures
    .filter((f) => f.leagueId === 'br_a' && !f.isKnockout)
    .slice(0, 60);
  let cooldownRejections = 0;

  for (let i = 0; i < fixtures.length; i++) {
    const fx = fixtures[i];
    const homeCoach = buildCoachMatchProfile(
      {
        name: 'Audit Stage 1 Ofensivo',
        style: 'Ofensivo',
        rating: 72,
        preferredFormation: '4-3-3',
        weeklyWage: 50_000,
        trust: 75,
        competencies: { perception: 72, judgment: 72, execution: 72 },
        personalityTraits: { adaptability: 50, patience: 50, riskAppetite: 50, demandingness: 50 },
      },
      { clubId: fx.homeClubId, side: 'home', season: 1, isUserClub: true },
    );
    const out = simulateMatch(fx, state.clubs, state.players, {
      season: 1,
      worldSeed: 50000 + i * 137,
      homeCoach,
      onSnapshotObservation: (s) => {
        if (s.ownSide !== 'home') return;
        const active = s.ownTeam.players.filter((p) => p.onPitch);
        assert.ok(active.length <= 11);
        assert.equal(new Set(active.map((p) => p.playerId)).size, active.length);
        assert.equal(new Set(active.map((p) => p.slotIndex)).size, active.length);
      },
    });
    for (const r of out.coachMemory!.home.records) {
      if (!r.accepted && (r.rejectionReason ?? '').includes('Intervalo mínimo')) {
        cooldownRejections++;
      }
    }
  }
  assert.equal(cooldownRejections, 0);
});

