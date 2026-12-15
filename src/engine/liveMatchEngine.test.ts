import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LiveMatchEngine,
  PITCH_HALF_X,
  PITCH_HALF_Z,
} from './liveMatchEngine';
import { createNewGameState } from './seasonEngine';
import { Club, FormationKey, Player, TacticsConfig } from '../types/game';

/** Deterministic mulberry32 PRNG for reproducible tests */
function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Shared base game state created once so tests run fast */
const baseState = createNewGameState('flamengo');

function makeClubPair(
  homeId: string,
  awayId: string,
  homeOverrides?: Partial<TacticsConfig>,
  awayOverrides?: Partial<TacticsConfig>,
): { home: Club; away: Club; players: Record<string, Player> } {
  const home = structuredClone(baseState.clubs[homeId]);
  const away = structuredClone(baseState.clubs[awayId]);
  if (homeOverrides) home.tactics = { ...home.tactics, ...homeOverrides };
  if (awayOverrides) away.tactics = { ...away.tactics, ...awayOverrides };
  return { home, away, players: baseState.players };
}

/** Helper to access private internals safely for deterministic scenario setup in unit tests */
function engineInternals(engine: LiveMatchEngine): Record<string, any> {
  return engine as unknown as Record<string, any>;
}

function assertStateConsistency(engine: LiveMatchEngine, label: string) {
  const f = engine.getFlightDiagnostics();
  const s = engine.getSpatialDiagnostics();

  assert.equal(s.hasNonFiniteValues, false, `${label}: non-finite values detected`);
  assert.equal(f.ballOutOfBounds, false, `${label}: ball remained out of bounds`);

  if (f.ballInFlight) {
    assert.equal(f.ballCarrierId, null, `${label}: ballCarrierId must be null while ball is in flight`);
    assert.ok(
      f.flightElapsed <= f.flightMaxDuration + 0.35,
      `${label}: ball flight exceeded max duration (${f.flightElapsed.toFixed(2)}s > ${f.flightMaxDuration.toFixed(2)}s)`,
    );
  } else {
    assert.equal(f.passTargetIdx, null, `${label}: passTargetIdx must be null when ball is not in flight`);
    assert.equal(f.isShotFlight, false, `${label}: isShotFlight must be false when ball is not in flight`);
    assert.ok(f.ballCarrierId !== null, `${label}: ballCarrierId must be set when ball is possessed`);
  }
}

// ============================================================================
// 1. Passe curto com recepção
// ============================================================================
test('1. Passe curto com recepção conclui corretamente sem travar em voo', () => {
  const { home, away, players } = makeClubPair('flamengo', 'palmeiras');
  const engine = new LiveMatchEngine(home, away, players, home.id, {
    rng: createSeededRng(101),
  });
  const priv = engineInternals(engine);

  // Place passer (slot 6) and short receiver (slot 7) 12m apart with away team far away
  const passer = engine.state.homeActors[6];
  const receiver = engine.state.homeActors[7];
  passer.x = -5;
  passer.z = -4;
  receiver.x = 7;
  receiver.z = -2;
  receiver.targetX = 7;
  receiver.targetZ = -2;

  for (const opp of engine.state.awayActors) {
    if (!opp.isGk) {
      opp.x = 34;
      opp.z = 22;
    }
  }

  engine.state.ball.x = passer.x + 0.7;
  engine.state.ball.z = passer.z;
  priv.setPossession('home', 6, false);

  const passesBefore = engine.state.homePasses;
  priv.launchPass(passer, receiver, 'home', true, 82);

  assert.equal(engine.getFlightDiagnostics().ballInFlight, true);
  assert.equal(engine.getFlightDiagnostics().passTargetIdx, 7);

  let steps = 0;
  while (engine.getFlightDiagnostics().ballInFlight && steps < 60) {
    engine.step(0.03, 1);
    assertStateConsistency(engine, 'short-pass');
    steps++;
  }

  const diag = engine.getFlightDiagnostics();
  assert.equal(diag.ballInFlight, false, 'Short pass should resolve cleanly');
  assert.equal(diag.possessionTeam, 'home');
  assert.equal(diag.carrierIdx, 7, 'Intended receiver should control the short pass');
  assert.equal(diag.ballCarrierId, receiver.playerId);
  assert.equal(engine.state.homePasses, passesBefore + 1);
  assert.ok(steps < 40, `Short pass took too many steps: ${steps}`);
});

// ============================================================================
// 2. Passe longo com recepção (incluindo velocidade 4x sem tunneling)
// ============================================================================
test('2. Passe longo com recepção funciona mesmo em 4x sem tunneling nem voo infinito', () => {
  const { home, away, players } = makeClubPair('flamengo', 'palmeiras');
  const engine = new LiveMatchEngine(home, away, players, home.id, {
    rng: createSeededRng(202),
  });
  const priv = engineInternals(engine);

  const passer = engine.state.homeActors[2]; // CB
  const receiver = engine.state.homeActors[9]; // Striker/Winger
  passer.x = -24;
  passer.z = -10;
  receiver.x = 14;
  receiver.z = 12;
  receiver.targetX = 18;
  receiver.targetZ = 14;

  // Keep opponents away from lane so we isolate long pass reception + lead tracking
  for (const opp of engine.state.awayActors) {
    if (!opp.isGk) {
      opp.x = 40;
      opp.z = -24;
    }
  }

  engine.state.ball.x = passer.x + 0.7;
  engine.state.ball.z = passer.z;
  priv.setPossession('home', 2, false);

  const passesBefore = engine.state.homePasses;
  priv.launchPass(passer, receiver, 'home', true, 85);

  const startDist = Math.hypot(receiver.x - passer.x, receiver.z - passer.z);
  assert.ok(startDist > 30, 'Test setup must represent a genuine long pass (>30m)');

  let steps = 0;
  while (engine.getFlightDiagnostics().ballInFlight && steps < 60) {
    // 4x speed (high simDt = 0.20s) used to cause 5.2m/step tunneling before the fix
    engine.step(0.05, 4);
    assertStateConsistency(engine, 'long-pass-4x');
    steps++;
  }

  const diag = engine.getFlightDiagnostics();
  assert.equal(diag.ballInFlight, false, 'Long pass at 4x must not stay in flight');
  assert.equal(diag.possessionTeam, 'home');
  assert.equal(diag.carrierIdx, 9, 'Long pass receiver must catch the ball at 4x speed');
  assert.equal(engine.state.homePasses, passesBefore + 1);
});

// ============================================================================
// 3. Passe interceptado
// ============================================================================
test('3. Passe interceptado por adversário na linha de passe muda posse e incrementa desarme', () => {
  const { home, away, players } = makeClubPair('flamengo', 'palmeiras');
  // Constant low RNG guarantees interception probability check succeeds when defender is on the line
  const engine = new LiveMatchEngine(home, away, players, home.id, {
    rng: () => 0.05,
  });
  const priv = engineInternals(engine);

  const passer = engine.state.homeActors[5];
  const receiver = engine.state.homeActors[9];
  const interceptor = engine.state.awayActors[5];

  // Keep other home teammates off the passing line so we test pure lane interception
  for (const mate of engine.state.homeActors) {
    if (mate.slotIndex !== 5 && mate.slotIndex !== 9 && !mate.isGk) {
      mate.x = -26;
      mate.z = 22;
    }
  }

  passer.x = -10;
  passer.z = 0;
  receiver.x = 14;
  receiver.z = 0;
  receiver.targetX = 14;
  receiver.targetZ = 0;

  // Position opponent directly in the passing lane ~7m ahead of passer
  interceptor.x = -2.5;
  interceptor.z = 0.1;
  interceptor.targetX = -2.5;
  interceptor.targetZ = 0.1;

  engine.state.ball.x = passer.x + 0.7;
  engine.state.ball.z = passer.z;
  priv.setPossession('home', 5, false);

  const awayTacklesBefore = engine.state.awayTackles;
  priv.launchPass(passer, receiver, 'home', true, 75);

  let steps = 0;
  while (engine.getFlightDiagnostics().ballInFlight && steps < 60) {
    engine.step(0.03, 1);
    assertStateConsistency(engine, 'intercepted-pass');
    steps++;
  }

  const diag = engine.getFlightDiagnostics();
  const spatial = engine.getSpatialDiagnostics();
  assert.equal(diag.ballInFlight, false);
  assert.equal(diag.possessionTeam, 'away', 'Interception must switch possession to defending team');
  assert.equal(diag.carrierIdx, interceptor.slotIndex);
  assert.equal(engine.state.awayTackles, awayTacklesBefore + 1);
  assert.ok(spatial.interceptions >= 1, 'Diagnostic interception counter must increment');
});

// ============================================================================
// 4. Passe que erra o recebedor
// ============================================================================
test('4. Passes errados não ficam presos em voo nem viram recepção automática', () => {
  let totalMissed = 0;
  let totalLostOrOut = 0;

  for (let trial = 0; trial < 20; trial++) {
    const { home, away, players } = makeClubPair('flamengo', 'palmeiras');
    const engine = new LiveMatchEngine(home, away, players, home.id, {
      rng: createSeededRng(400 + trial),
    });
    const priv = engineInternals(engine);

    const passer = engine.state.homeActors[6];
    const receiver = engine.state.homeActors[10];
    passer.x = 4;
    passer.z = 16;
    receiver.x = 24;
    receiver.z = 24;
    receiver.targetX = 24;
    receiver.targetZ = 24;

    // Place a defender near the target zone to contest errant deliveries
    engine.state.awayActors[1].x = 22;
    engine.state.awayActors[1].z = 18;

    engine.state.ball.x = passer.x + 0.7;
    engine.state.ball.z = passer.z;
    priv.setPossession('home', 6, false);

    const passesBefore = engine.state.homePasses;
    priv.launchPass(passer, receiver, 'home', false, 68);
    totalMissed++;

    let steps = 0;
    while (engine.getFlightDiagnostics().ballInFlight && steps < 120) {
      engine.step(0.04, 2);
      assertStateConsistency(engine, `missed-pass-${trial}`);
      steps++;
    }

    const diag = engine.getFlightDiagnostics();
    assert.equal(diag.ballInFlight, false, `Missed pass trial ${trial} stayed in flight!`);
    assert.equal(diag.ballOutOfBounds, false, `Missed pass trial ${trial} left ball out of bounds!`);

    const wasLost =
      diag.possessionTeam === 'away' || engine.state.homePasses === passesBefore;
    if (wasLost) totalLostOrOut++;
  }

  assert.ok(
    totalLostOrOut >= Math.floor(totalMissed * 0.7),
    `Expected majority of errant passes to fail/be lost, got ${totalLostOrOut}/${totalMissed}`,
  );
});

// ============================================================================
// 5. Bola ultrapassando os limites do campo (lateral e linha de fundo)
// ============================================================================
test('5. Bola saindo pela lateral e pela linha de fundo resolve reposição válida dentro do campo', () => {
  // Case A: Sideline out-of-bounds -> throw-in for opponent
  {
    const { home, away, players } = makeClubPair('flamengo', 'palmeiras');
    const engine = new LiveMatchEngine(home, away, players, home.id, {
      rng: createSeededRng(501),
    });
    const priv = engineInternals(engine);

    priv.ballInFlight = true;
    priv.isShotFlight = false;
    priv.flightTeam = 'home';
    priv.passTargetIdx = 8;
    priv.passOriginIdx = 6;
    priv.flightElapsed = 0.2;
    priv.flightMaxDuration = 1.8;
    engine.state.ballCarrierId = null;
    engine.state.ball = { x: 12, y: 0.22, z: PITCH_HALF_Z - 0.3, vx: 4, vy: 0, vz: 20 };

    engine.step(0.05, 1);
    assertStateConsistency(engine, 'sideline-oob');

    const diag = engine.getFlightDiagnostics();
    const spatial = engine.getSpatialDiagnostics();
    assert.equal(diag.ballInFlight, false);
    assert.equal(diag.possessionTeam, 'away', 'Throw-in must go to defending team');
    assert.ok(Math.abs(engine.state.ball.z) < PITCH_HALF_Z, 'Ball must be returned inside touchline');
    assert.equal(spatial.outOfBoundsResolutions, 1);
  }

  // Case B: Opponent goal-line out-of-bounds -> goal kick for defending GK
  {
    const { home, away, players } = makeClubPair('flamengo', 'palmeiras');
    const engine = new LiveMatchEngine(home, away, players, home.id, {
      rng: createSeededRng(502),
    });
    const priv = engineInternals(engine);

    priv.ballInFlight = true;
    priv.isShotFlight = false;
    priv.flightTeam = 'home';
    priv.passTargetIdx = 9;
    priv.passOriginIdx = 7;
    priv.flightElapsed = 0.2;
    priv.flightMaxDuration = 1.8;
    engine.state.ballCarrierId = null;
    engine.state.ball = { x: PITCH_HALF_X - 0.3, y: 0.22, z: 6, vx: 22, vy: 0, vz: 0 };

    engine.step(0.05, 1);
    assertStateConsistency(engine, 'endline-oob');

    const diag = engine.getFlightDiagnostics();
    assert.equal(diag.ballInFlight, false);
    assert.equal(diag.possessionTeam, 'away');
    assert.equal(diag.carrierIdx, 0, 'Goal kick should be awarded to defending goalkeeper');
    assert.ok(Math.abs(engine.state.ball.x) < PITCH_HALF_X);
  }
});

// ============================================================================
// 6. Mudança de posse após desarme
// ============================================================================
test('6. Mudança de posse após desarme transfere bola e atualiza estatísticas de desarme', () => {
  const { home, away, players } = makeClubPair('flamengo', 'palmeiras');
  // Low RNG guarantees tackle check passes when defender is close (< 5.5m)
  const engine = new LiveMatchEngine(home, away, players, home.id, {
    rng: () => 0.01,
  });
  const priv = engineInternals(engine);

  const carrier = engine.state.homeActors[7];
  const tackler = engine.state.awayActors[4];
  carrier.x = 5;
  carrier.z = 2;
  tackler.x = 7.2;
  tackler.z = 2.4;

  // Keep other away players further so slot 4 is unmistakably nearest
  for (const opp of engine.state.awayActors) {
    if (opp.slotIndex !== 4 && !opp.isGk) {
      opp.x = 30;
      opp.z = -20;
    }
  }

  priv.setPossession('home', 7, false);
  priv.actionCooldown = 0.01;
  engine.state.ball = { x: carrier.x + 0.7, y: 0.22, z: carrier.z, vx: 0, vy: 0, vz: 0 };

  const awayTacklesBefore = engine.state.awayTackles;
  engine.step(0.04, 1);
  assertStateConsistency(engine, 'tackle-turnover');

  const diag = engine.getFlightDiagnostics();
  assert.equal(diag.possessionTeam, 'away', 'Possession must flip to tackler team');
  assert.equal(diag.carrierIdx, 4, 'Nearest defender must become new ball carrier');
  assert.equal(diag.ballCarrierId, tackler.playerId);
  assert.equal(engine.state.awayTackles, awayTacklesBefore + 1);
  assert.equal(tackler.actionState, 'tackle');
});

// ============================================================================
// 7. Gegenpress com jogadores em posições diferentes
// ============================================================================
test('7. Gegenpress aciona 1 pressionador primário + no máx. 1 cobertura, mantendo o resto em estrutura', () => {
  const { home, away, players } = makeClubPair(
    'flamengo',
    'palmeiras',
    { formation: '4-3-3', pressing: 'padrao' },
    { formation: '4-2-3-1', pressing: 'gegenpress', mentality: 'pressao_total' },
  );
  const engine = new LiveMatchEngine(home, away, players, home.id, {
    rng: createSeededRng(707),
  });
  const priv = engineInternals(engine);

  // Place home carrier near midfield-left; place 6 away players within 15m (previously ALL 6 ran to ball!)
  const carrier = engine.state.homeActors[6];
  carrier.x = -6;
  carrier.z = -12;
  engine.state.ball = { x: -5.3, y: 0.22, z: -12, vx: 0, vy: 0, vz: 0 };
  priv.setPossession('home', 6, false);
  priv.actionCooldown = 10; // freeze carrier decision so we inspect pure gegenpress movement

  const testPositions: Array<[number, number]> = [
    [48, 0], // GK
    [2, -16], // 1
    [6, -6], // 2
    [4, 2], // 3
    [2, 14], // 4
    [-2, -9], // 5 (closest to ball)
    [-1, -15], // 6 (second closest)
    [-4, -5], // 7 (within 8m!)
    [-10, -14], // 8 (within 6m!)
    [-8, -6], // 9 (within 7m!)
    [-3, 10], // 10
  ];
  engine.state.awayActors.forEach((a, i) => {
    a.x = testPositions[i][0];
    a.z = testPositions[i][1];
  });

  const initialSpatial = engine.getSpatialDiagnostics();

  // Run 65 steps (~2.6s) under gegenpress so players have time to move toward tactical targets
  for (let i = 0; i < 65; i++) {
    priv.actionCooldown = 10;
    engine.step(0.04, 1);
    assertStateConsistency(engine, `gegenpress-step-${i}`);
  }

  // Inspect targets of away outfielders relative to ball
  const ball = engine.state.ball;
  const awayOutfield = engine.state.awayActors.filter((a) => !a.isGk);
  const targetingBallPoint = awayOutfield.filter(
    (a) => Math.hypot(a.targetX - ball.x, a.targetZ - ball.z) < 2.8,
  );
  const targetingNearBall = awayOutfield.filter(
    (a) => Math.hypot(a.targetX - ball.x, a.targetZ - ball.z) < 7.0,
  );

  assert.equal(
    targetingBallPoint.length,
    1,
    `Gegenpress must assign strictly 1 primary presser near ball, found ${targetingBallPoint.length}`,
  );
  assert.ok(
    targetingNearBall.length <= 2,
    `Gegenpress should assign at most 2 players (primary + cover) near ball, found ${targetingNearBall.length}`,
  );

  const spatial = engine.getSpatialDiagnostics();
  assert.ok(
    spatial.awayMeanPairwiseDist > initialSpatial.awayMeanPairwiseDist + 6,
    `Away team must spread back out from initial cluster (start=${initialSpatial.awayMeanPairwiseDist.toFixed(1)}m -> end=${spatial.awayMeanPairwiseDist.toFixed(1)}m)`,
  );
  assert.ok(
    spatial.awayMeanPairwiseDist >= 22,
    `Away team collapsed under gegenpress! Mean pairwise dist = ${spatial.awayMeanPairwiseDist.toFixed(1)}m`,
  );
  assert.ok(
    spatial.awaySpreadZ >= 26,
    `Away team lost tactical width under gegenpress! spreadZ = ${spatial.awaySpreadZ.toFixed(1)}m`,
  );
});

// ============================================================================
// 8. Reorganização defensiva após perda de posse
// ============================================================================
test('8. Equipe reorganiza bloco defensivo ao perder a posse e reexpande ao recuperar', () => {
  const { home, away, players } = makeClubPair(
    'flamengo',
    'palmeiras',
    { formation: '4-3-3', pressing: 'contencao', mentality: 'equilibrada' },
    { formation: '4-4-2', pressing: 'padrao', mentality: 'equilibrada' },
  );
  const engine = new LiveMatchEngine(home, away, players, home.id, {
    rng: createSeededRng(808),
  });
  const priv = engineInternals(engine);

  // Phase A: Home has possession in midfield for 2.5 seconds -> attacking shape
  priv.setPossession('home', 7, false);
  priv.actionCooldown = 10;
  engine.state.homeActors[7].x = 4;
  engine.state.homeActors[7].z = 0;
  for (let i = 0; i < 60; i++) {
    priv.actionCooldown = 10;
    engine.step(0.04, 1);
  }
  const avgHomeXWithBall =
    engine.state.homeActors
      .filter((a) => !a.isGk)
      .reduce((acc, a) => acc + a.targetX, 0) / 10;

  // Phase B: Home loses possession at midfield -> away holds ball for 2.5 seconds -> home drops into defensive block
  priv.setPossession('away', 7, true);
  engine.state.awayActors[7].x = 4;
  engine.state.awayActors[7].z = 0;
  for (let i = 0; i < 60; i++) {
    priv.actionCooldown = 10;
    engine.step(0.04, 1);
  }
  const avgHomeXWithoutBall =
    engine.state.homeActors
      .filter((a) => !a.isGk)
      .reduce((acc, a) => acc + a.targetX, 0) / 10;

  assert.ok(
    avgHomeXWithoutBall < avgHomeXWithBall - 6,
    `Home team should drop into defensive shape after losing ball (with=${avgHomeXWithBall.toFixed(1)}, without=${avgHomeXWithoutBall.toFixed(1)})`,
  );

  // Verify healthy defensive spread & no clustering during reorganization
  const spatial = engine.getSpatialDiagnostics();
  assert.ok(spatial.homeMeanPairwiseDist >= 16, 'Home team must stay organized after turnover');
  assert.ok(spatial.homeGkInZone && spatial.awayGkInZone, 'Both GKs must remain in their zones');
});

// ============================================================================
// 9. Partida completa de 90 minutos (incluindo intervalo e substituição)
// ============================================================================
test('9. Partida completa de 90 minutos atinge intervalo, 2º tempo, substituição e fim de jogo coerente', () => {
  const { home, away, players } = makeClubPair('flamengo', 'palmeiras');
  const engine = new LiveMatchEngine(home, away, players, home.id, {
    rng: createSeededRng(909),
  });

  // First half
  let safety = 0;
  while (engine.state.phase === 'first_half' && safety < 2500) {
    engine.step(0.04, 2);
    assertStateConsistency(engine, 'full-match-1h');
    safety++;
  }
  assert.equal(engine.state.phase, 'halftime');
  assert.equal(engine.state.minute, 45);
  assert.equal(engine.getFlightDiagnostics().ballInFlight, false);

  // Make a user substitution at halftime
  const outId = engine.homeClub.tactics.starterIds[8];
  const inId = engine.homeClub.tactics.benchIds[0];
  if (outId && inId) {
    const subOk = engine.makeUserSubstitution(outId, inId);
    assert.equal(subOk, true);
    assert.equal(engine.state.subsUsedHome, 1);
  }

  // Resume second half and verify kickoff reset
  engine.resumeSecondHalf();
  assert.equal(engine.state.phase, 'second_half');
  assert.equal(engine.getFlightDiagnostics().ballInFlight, false);
  assert.equal(engine.state.ball.x, 0);
  assert.equal(engine.state.ball.z, 0);

  safety = 0;
  while (engine.state.phase === 'second_half' && safety < 2500) {
    engine.step(0.04, 2);
    assertStateConsistency(engine, 'full-match-2h');
    safety++;
  }
  assert.equal(engine.state.phase, 'fulltime');
  assert.equal(engine.state.minute, 90);

  const totalPasses = engine.state.homePasses + engine.state.awayPasses;
  const totalShots = engine.state.homeShots + engine.state.awayShots;
  assert.ok(totalPasses >= 25, `Expected realistic passes in 90m match, got ${totalPasses}`);
  assert.ok(totalShots >= 4, `Expected realistic shots in 90m match, got ${totalShots}`);
  assert.ok(
    engine.state.homePossession >= 20 && engine.state.homePossession <= 80,
    `Possession should be balanced, got ${engine.state.homePossession}%`,
  );

  const result = engine.finalizeMatchResult();
  assert.equal(result.homeGoals, engine.state.homeGoals);
  assert.equal(result.awayGoals, engine.state.awayGoals);
  assert.equal(Object.keys(result.playerMatchStats).length, 22);
});

// ============================================================================
// 10. Simulação automatizada multi-partida (12 jogos completos, 6 formações, 1x/2x/4x)
// ============================================================================
test('10. Simulação prolongada de 12 partidas completas em diferentes formações, táticas e velocidades', () => {
  interface MatchConfig {
    label: string;
    homeId: string;
    awayId: string;
    homeTactics: Partial<TacticsConfig>;
    awayTactics: Partial<TacticsConfig>;
    speed: 1 | 2 | 4;
    seed: number;
  }

  const formations: FormationKey[] = ['4-3-3', '4-2-3-1', '3-5-2', '4-4-2', '5-3-2', '4-1-4-1'];
  const configs: MatchConfig[] = [
    {
      label: '4-3-3 gegenpress vs 4-2-3-1 gegenpress (1x)',
      homeId: 'flamengo',
      awayId: 'palmeiras',
      homeTactics: { formation: formations[0], pressing: 'gegenpress', mentality: 'pressao_total', passingStyle: 'curto', tempo: 'veloz' },
      awayTactics: { formation: formations[1], pressing: 'gegenpress', mentality: 'ofensiva', passingStyle: 'direto', tempo: 'veloz' },
      speed: 1,
      seed: 1001,
    },
    {
      label: '3-5-2 direto vs 5-3-2 contencao (2x)',
      homeId: 'botafogo',
      awayId: 'atletico_mg',
      homeTactics: { formation: formations[2], pressing: 'padrao', mentality: 'ofensiva', passingStyle: 'direto', tempo: 'padrao' },
      awayTactics: { formation: formations[4], pressing: 'contencao', mentality: 'defensiva', passingStyle: 'direto', tempo: 'lento' },
      speed: 2,
      seed: 1002,
    },
    {
      label: '4-4-2 gegenpress vs 4-1-4-1 curto (4x)',
      homeId: 'sao_paulo',
      awayId: 'internacional',
      homeTactics: { formation: formations[3], pressing: 'gegenpress', mentality: 'pressao_total', passingStyle: 'misto', tempo: 'veloz' },
      awayTactics: { formation: formations[5], pressing: 'padrao', mentality: 'equilibrada', passingStyle: 'curto', tempo: 'padrao' },
      speed: 4,
      seed: 1003,
    },
    {
      label: '4-2-3-1 curto vs 3-5-2 gegenpress (4x)',
      homeId: 'corinthians',
      awayId: 'gremio',
      homeTactics: { formation: formations[1], pressing: 'padrao', mentality: 'equilibrada', passingStyle: 'curto', tempo: 'lento' },
      awayTactics: { formation: formations[2], pressing: 'gegenpress', mentality: 'ofensiva', passingStyle: 'misto', tempo: 'veloz' },
      speed: 4,
      seed: 1004,
    },
    {
      label: '5-3-2 contencao vs 4-3-3 pressao_total (2x)',
      homeId: 'cruzeiro',
      awayId: 'bahia',
      homeTactics: { formation: formations[4], pressing: 'contencao', mentality: 'defensiva', passingStyle: 'direto', tempo: 'lento' },
      awayTactics: { formation: formations[0], pressing: 'gegenpress', mentality: 'pressao_total', passingStyle: 'curto', tempo: 'veloz' },
      speed: 2,
      seed: 1005,
    },
    {
      label: '4-1-4-1 gegenpress vs 4-4-2 direto (4x)',
      homeId: 'fluminense',
      awayId: 'vasco',
      homeTactics: { formation: formations[5], pressing: 'gegenpress', mentality: 'ofensiva', passingStyle: 'curto', tempo: 'veloz' },
      awayTactics: { formation: formations[3], pressing: 'padrao', mentality: 'equilibrada', passingStyle: 'direto', tempo: 'padrao' },
      speed: 4,
      seed: 1006,
    },
    {
      label: '4-3-3 gegenpress vs 4-3-3 gegenpress (4x)',
      homeId: 'palmeiras',
      awayId: 'botafogo',
      homeTactics: { formation: formations[0], pressing: 'gegenpress', mentality: 'pressao_total', passingStyle: 'direto', tempo: 'veloz' },
      awayTactics: { formation: formations[0], pressing: 'gegenpress', mentality: 'pressao_total', passingStyle: 'direto', tempo: 'veloz' },
      speed: 4,
      seed: 1007,
    },
    {
      label: '4-2-3-1 contencao vs 4-2-3-1 contencao (2x)',
      homeId: 'atletico_mg',
      awayId: 'sao_paulo',
      homeTactics: { formation: formations[1], pressing: 'contencao', mentality: 'defensiva', passingStyle: 'curto', tempo: 'lento' },
      awayTactics: { formation: formations[1], pressing: 'contencao', mentality: 'defensiva', passingStyle: 'curto', tempo: 'lento' },
      speed: 2,
      seed: 1008,
    },
    {
      label: '3-5-2 gegenpress vs 4-4-2 gegenpress (2x)',
      homeId: 'internacional',
      awayId: 'corinthians',
      homeTactics: { formation: formations[2], pressing: 'gegenpress', mentality: 'ofensiva', passingStyle: 'misto', tempo: 'veloz' },
      awayTactics: { formation: formations[3], pressing: 'gegenpress', mentality: 'ofensiva', passingStyle: 'misto', tempo: 'veloz' },
      speed: 2,
      seed: 1009,
    },
    {
      label: '5-3-2 padrao vs 4-1-4-1 direto (4x)',
      homeId: 'gremio',
      awayId: 'cruzeiro',
      homeTactics: { formation: formations[4], pressing: 'padrao', mentality: 'equilibrada', passingStyle: 'misto', tempo: 'padrao' },
      awayTactics: { formation: formations[5], pressing: 'padrao', mentality: 'ofensiva', passingStyle: 'direto', tempo: 'veloz' },
      speed: 4,
      seed: 1010,
    },
    {
      label: '4-4-2 curto vs 3-5-2 contencao (1x)',
      homeId: 'bahia',
      awayId: 'fluminense',
      homeTactics: { formation: formations[3], pressing: 'padrao', mentality: 'ofensiva', passingStyle: 'curto', tempo: 'padrao' },
      awayTactics: { formation: formations[2], pressing: 'contencao', mentality: 'defensiva', passingStyle: 'direto', tempo: 'lento' },
      speed: 1,
      seed: 1011,
    },
    {
      label: '4-1-4-1 gegenpress vs 5-3-2 gegenpress (4x)',
      homeId: 'vasco',
      awayId: 'flamengo',
      homeTactics: { formation: formations[5], pressing: 'gegenpress', mentality: 'pressao_total', passingStyle: 'direto', tempo: 'veloz' },
      awayTactics: { formation: formations[4], pressing: 'gegenpress', mentality: 'ofensiva', passingStyle: 'curto', tempo: 'veloz' },
      speed: 4,
      seed: 1012,
    },
  ];

  let globalMinPairwise = Infinity;
  let globalAvgPairwiseSum = 0;
  let globalSamples = 0;
  let globalMinSpreadX = Infinity;
  let globalMinSpreadZ = Infinity;
  let globalMaxOutfieldNearBall5m = 0;
  let globalAvgOutfieldNearBall5mSum = 0;
  let globalMaxPassDuration = 0;
  let globalPassDurationSum = 0;
  let globalPassDurationCount = 0;
  let globalInterceptions = 0;
  let globalOobResolutions = 0;
  let globalTimeoutRecoveries = 0;
  let globalTotalGoals = 0;
  let globalTotalPasses = 0;

  for (const cfg of configs) {
    const { home, away, players } = makeClubPair(
      cfg.homeId,
      cfg.awayId,
      cfg.homeTactics,
      cfg.awayTactics,
    );
    const engine = new LiveMatchEngine(home, away, players, home.id, {
      rng: createSeededRng(cfg.seed),
    });

    let tickCount = 0;
    const runHalf = (targetPhase: 'halftime' | 'fulltime') => {
      let guard = 0;
      while (engine.state.phase !== targetPhase && guard < 4000) {
        engine.step(0.04, cfg.speed);
        tickCount++;
        guard++;

        const f = engine.getFlightDiagnostics();
        assert.equal(f.ballOutOfBounds, false, `${cfg.label}: ball escaped pitch at tick ${tickCount}`);
        if (f.ballInFlight) {
          assert.equal(f.ballCarrierId, null, `${cfg.label}: ballCarrierId non-null in flight`);
          assert.ok(
            f.flightElapsed <= f.flightMaxDuration + 0.35,
            `${cfg.label}: infinite flight detected (${f.flightElapsed.toFixed(2)}s)`,
          );
        }

        // Sample spatial diagnostics regularly (skip kickoff first 3 ticks)
        if (tickCount % 5 === 0) {
          const s = engine.getSpatialDiagnostics();
          assert.equal(s.hasNonFiniteValues, false, `${cfg.label}: NaN/Infinity detected`);
          assert.ok(s.homeGkInZone, `${cfg.label}: home GK left zone`);
          assert.ok(s.awayGkInZone, `${cfg.label}: away GK left zone`);
          assert.ok(
            s.ballDistToBoundary >= -0.05,
            `${cfg.label}: ball outside boundary (${s.ballDistToBoundary.toFixed(2)}m)`,
          );

          const minPair = Math.min(s.homeMeanPairwiseDist, s.awayMeanPairwiseDist);
          const minX = Math.min(s.homeSpreadX, s.awaySpreadX);
          const minZ = Math.min(s.homeSpreadZ, s.awaySpreadZ);

          if (minPair < globalMinPairwise) globalMinPairwise = minPair;
          if (minX < globalMinSpreadX) globalMinSpreadX = minX;
          if (minZ < globalMinSpreadZ) globalMinSpreadZ = minZ;
          if (s.outfieldNearBall5m > globalMaxOutfieldNearBall5m) {
            globalMaxOutfieldNearBall5m = s.outfieldNearBall5m;
          }

          globalAvgPairwiseSum += (s.homeMeanPairwiseDist + s.awayMeanPairwiseDist) / 2;
          globalAvgOutfieldNearBall5mSum += s.outfieldNearBall5m;
          globalSamples++;

          // Hard anti-clumping invariants throughout the entire match
          assert.ok(
            minPair >= 14.0,
            `${cfg.label}: team collapsed at min ${engine.state.minute}' (mean pairwise=${minPair.toFixed(1)}m)`,
          );
          assert.ok(
            minX >= 18.0,
            `${cfg.label}: longitudinal collapse at min ${engine.state.minute}' (spreadX=${minX.toFixed(1)}m)`,
          );
          assert.ok(
            minZ >= 20.0,
            `${cfg.label}: lateral collapse at min ${engine.state.minute}' (spreadZ=${minZ.toFixed(1)}m)`,
          );
          assert.ok(
            s.outfieldNearBall5m <= 8,
            `${cfg.label}: excessive player pile-up around ball (${s.outfieldNearBall5m} outfielders within 5m at min ${engine.state.minute}')`,
          );
        }
      }
      assert.equal(engine.state.phase, targetPhase, `${cfg.label}: failed to reach ${targetPhase}`);
    };

    runHalf('halftime');
    engine.resumeSecondHalf();
    runHalf('fulltime');

    const finalDiag = engine.getSpatialDiagnostics();
    assert.ok(
      finalDiag.possessionSwitches >= 12,
      `${cfg.label}: too few possession switches (${finalDiag.possessionSwitches})`,
    );
    assert.ok(
      finalDiag.maxPassDuration <= 2.9,
      `${cfg.label}: abnormal max pass duration (${finalDiag.maxPassDuration.toFixed(2)}s)`,
    );

    if (finalDiag.maxPassDuration > globalMaxPassDuration) {
      globalMaxPassDuration = finalDiag.maxPassDuration;
    }
    for (const d of finalDiag.completedPassDurations) {
      globalPassDurationSum += d;
      globalPassDurationCount++;
    }
    globalInterceptions += finalDiag.interceptions;
    globalOobResolutions += finalDiag.outOfBoundsResolutions;
    globalTimeoutRecoveries += finalDiag.flightTimeoutRecoveries;
    globalTotalGoals += engine.state.homeGoals + engine.state.awayGoals;
    globalTotalPasses += engine.state.homePasses + engine.state.awayPasses;
  }

  const avgPairwise = globalAvgPairwiseSum / Math.max(1, globalSamples);
  const avgNearBall5m = globalAvgOutfieldNearBall5mSum / Math.max(1, globalSamples);
  const avgPassDur = globalPassDurationSum / Math.max(1, globalPassDurationCount);

  console.log(
    `[Multi-Match 12x90m Diagnostics] samples=${globalSamples} | avgPairwise=${avgPairwise.toFixed(2)}m (min=${globalMinPairwise.toFixed(2)}m) | minSpreadX=${globalMinSpreadX.toFixed(1)}m | minSpreadZ=${globalMinSpreadZ.toFixed(1)}m | avgNearBall5m=${avgNearBall5m.toFixed(2)} (max=${globalMaxOutfieldNearBall5m}) | avgPassDur=${avgPassDur.toFixed(2)}s (max=${globalMaxPassDuration.toFixed(2)}s) | passes=${globalTotalPasses} | goals=${globalTotalGoals} | interceptions=${globalInterceptions} | oobResolutions=${globalOobResolutions} | timeoutRecoveries=${globalTimeoutRecoveries}`,
  );
});

// ============================================================================
// 11. Movimentação e reposição após gols e defesas do goleiro
// ============================================================================
test('11. Gols reiniciam no círculo central e defesas devolvem posse limpa ao goleiro sem travar', () => {
  // Case A: Goal -> kickoff reset at center for conceding team
  {
    const { home, away, players } = makeClubPair('flamengo', 'palmeiras');
    // Low RNG guarantees shot converts to goal
    const engine = new LiveMatchEngine(home, away, players, home.id, {
      rng: () => 0.01,
    });
    const priv = engineInternals(engine);

    const shooter = engine.state.homeActors[9];
    shooter.x = 39;
    shooter.z = 2;
    engine.state.ball = { x: 39.7, y: 0.22, z: 2, vx: 0, vy: 0, vz: 0 };
    priv.setPossession('home', 9, false);

    priv.executeShot(shooter, 'home');
    assert.equal(engine.state.homeGoals, 1);
    assert.equal(engine.getFlightDiagnostics().isShotFlight, true);

    let steps = 0;
    while (engine.getFlightDiagnostics().ballInFlight && steps < 60) {
      engine.step(0.04, 1);
      assertStateConsistency(engine, 'post-goal-flight');
      steps++;
    }

    const diag = engine.getFlightDiagnostics();
    assert.equal(diag.ballInFlight, false);
    assert.equal(diag.isShotFlight, false);
    assert.equal(diag.possessionTeam, 'away', 'Conceding team must kick off after goal');
    assert.ok(Math.hypot(engine.state.ball.x, engine.state.ball.z) < 2.0, 'Kickoff ball must restart at center');

    // Step 1 second after kickoff and verify teams stay spread
    for (let i = 0; i < 25; i++) {
      engine.step(0.04, 1);
      assertStateConsistency(engine, 'post-goal-restart');
    }
    const spatial = engine.getSpatialDiagnostics();
    assert.ok(spatial.homeMeanPairwiseDist >= 16 && spatial.awayMeanPairwiseDist >= 16);
    assert.ok(spatial.homeGkInZone && spatial.awayGkInZone);
  }

  // Case B: Save -> defending GK restarts cleanly from own box
  {
    const { home, away, players } = makeClubPair('flamengo', 'palmeiras');
    // Mid-low RNG (0.50) falls cleanly in saved range (goalProb <= 0.48, saved < goalProb + 0.42)
    const engine = new LiveMatchEngine(home, away, players, home.id, {
      rng: () => 0.5,
    });
    const priv = engineInternals(engine);

    const shooter = engine.state.homeActors[9];
    shooter.x = 35;
    shooter.z = -3;
    engine.state.ball = { x: 35.7, y: 0.22, z: -3, vx: 0, vy: 0, vz: 0 };
    priv.setPossession('home', 9, false);

    priv.executeShot(shooter, 'home');
    assert.equal(engine.state.homeGoals, 0);
    assert.equal(engine.state.awayActors[0].saves, 1);

    let steps = 0;
    while (engine.getFlightDiagnostics().ballInFlight && steps < 60) {
      engine.step(0.04, 1);
      assertStateConsistency(engine, 'post-save-flight');
      steps++;
    }

    const diag = engine.getFlightDiagnostics();
    assert.equal(diag.ballInFlight, false);
    assert.equal(diag.possessionTeam, 'away');
    assert.equal(diag.carrierIdx, 0, 'Defending goalkeeper must hold ball after save');
    assert.ok(engine.getSpatialDiagnostics().awayGkInZone);
  }
});

// ============================================================================
// 12. Estresse extremo: muitos passes errados e trocas frequentes de posse
// ============================================================================
test('12. Partida caótica com baixa precisão de passe e gegenpress duplo mantém organização nos 90 minutos', () => {
  const { home, away, players } = makeClubPair(
    'flamengo',
    'palmeiras',
    { formation: '4-3-3', pressing: 'gegenpress', mentality: 'pressao_total', passingStyle: 'direto', tempo: 'veloz' },
    { formation: '4-2-3-1', pressing: 'gegenpress', mentality: 'pressao_total', passingStyle: 'direto', tempo: 'veloz' },
  );

  // Clone players and artificially lower passing/vision/dribbling while raising tackling/marking
  // to provoke heavy errant passes, interceptions, loose balls, and rapid turnovers
  const chaoticPlayers: Record<string, Player> = {};
  for (const pid of [...home.tactics.starterIds, ...away.tactics.starterIds]) {
    const orig = players[pid];
    if (!orig) continue;
    chaoticPlayers[pid] = {
      ...structuredClone(orig),
      attributes: {
        ...orig.attributes,
        passing: 38,
        vision: 38,
        dribbling: 42,
        tackling: 90,
        marking: 90,
        strength: 86,
      },
    };
  }

  const engine = new LiveMatchEngine(home, away, chaoticPlayers, home.id, {
    rng: createSeededRng(2026),
  });

  let minPairwise = Infinity;
  let maxNearBall5m = 0;

  const runHalf = (targetPhase: 'halftime' | 'fulltime') => {
    let guard = 0;
    while (engine.state.phase !== targetPhase && guard < 3000) {
      engine.step(0.04, 4);
      assertStateConsistency(engine, `chaotic-${targetPhase}`);
      if (guard % 4 === 0) {
        const s = engine.getSpatialDiagnostics();
        const mp = Math.min(s.homeMeanPairwiseDist, s.awayMeanPairwiseDist);
        if (mp < minPairwise) minPairwise = mp;
        if (s.outfieldNearBall5m > maxNearBall5m) maxNearBall5m = s.outfieldNearBall5m;
        assert.ok(mp >= 14.0, `Chaotic match collapsed at min ${engine.state.minute}' (mean pairwise=${mp.toFixed(1)}m)`);
        assert.ok(s.homeGkInZone && s.awayGkInZone, 'GK drifted out of zone during chaotic match');
        assert.ok(s.outfieldNearBall5m <= 8, `Pile-up during chaotic match (${s.outfieldNearBall5m} near ball)`);
      }
      guard++;
    }
    assert.equal(engine.state.phase, targetPhase);
  };

  runHalf('halftime');
  engine.resumeSecondHalf();
  runHalf('fulltime');

  const finalDiag = engine.getSpatialDiagnostics();
  assert.ok(
    finalDiag.possessionSwitches >= 30,
    `Expected frequent possession turnovers in chaotic match, got ${finalDiag.possessionSwitches}`,
  );
  assert.ok(
    finalDiag.interceptions + finalDiag.outOfBoundsResolutions + finalDiag.flightTimeoutRecoveries >= 15,
    'Expected numerous errant pass resolutions in chaotic match',
  );
  assert.ok(finalDiag.maxPassDuration <= 2.9, `Max pass duration too high: ${finalDiag.maxPassDuration.toFixed(2)}s`);

  console.log(
    `[Chaotic High-Error Match Diagnostics] switches=${finalDiag.possessionSwitches} | interceptions=${finalDiag.interceptions} | oob=${finalDiag.outOfBoundsResolutions} | timeoutRecoveries=${finalDiag.flightTimeoutRecoveries} | minPairwise=${minPairwise.toFixed(2)}m | maxNearBall5m=${maxNearBall5m} | maxPassDur=${finalDiag.maxPassDuration.toFixed(2)}s`,
  );
});

