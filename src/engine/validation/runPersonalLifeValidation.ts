import { createNewGameState } from '../seasonEngine';
import { advanceBehavioralRound, applyPersonalLifeEvent } from '../playerBehaviorEngine';
import type { GameState, PersonalLifeEventRecord } from '../../types/game';

const SEASONS_TO_SIMULATE = 5000;
const ROUNDS_PER_SEASON = 38;
const CLUB_IDS = [
  'flamengo',
  'palmeiras',
  'corinthians',
  'sao-paulo',
  'atletico-mg',
  'gremio',
];

const LEGAL_KINDS = new Set(['ocorrencia_criminal', 'agressao_violencia']);
const SPORTING_DISC_KINDS = new Set([
  'flagra_festa',
  'problema_alcool_indisciplina',
  'conflito_publico',
  'infracao_transito',
]);

/**
 * Trims unrelated AI clubs from the snapshot purely to speed up cloning 5,000 seasons.
 * Every player, trait, personal life profile, dressing room, and rule for the user club
 * comes verbatim from createNewGameState() and is processed by the real advanceBehavioralRound().
 */
function buildTrimmedUserClubBase(full: GameState): GameState {
  const userClubId = full.userClubId;
  const oppClubId = Object.keys(full.clubs).find((id) => id !== userClubId)!;
  const userPlayers: GameState['players'] = {};
  for (const [id, p] of Object.entries(full.players)) {
    if (p.clubId === userClubId) userPlayers[id] = p;
  }
  return {
    ...full,
    clubs: {
      [userClubId]: full.clubs[userClubId],
      [oppClubId]: full.clubs[oppClubId],
    },
    players: userPlayers,
    fixtures: [],
    newsFeed: [],
  };
}

function makePlayedRoundFixture(state: GameState, round: number, seed: number) {
  const userClubId = state.userClubId;
  const oppClubId =
    Object.keys(state.clubs).find((id) => id !== userClubId) || userClubId;
  const outcomeRoll = (seed * 31 + round * 17) % 3;
  const homeGoals = outcomeRoll === 0 ? 2 : outcomeRoll === 1 ? 1 : 0;
  const awayGoals = outcomeRoll === 0 ? 0 : outcomeRoll === 1 ? 1 : 1;
  return {
    id: `val_fx_s${state.season}_r${round}`,
    leagueId: state.clubs[userClubId].leagueId,
    round,
    homeClubId: userClubId,
    awayClubId: oppClubId,
    homeGoals,
    awayGoals,
    homeXg: homeGoals + 0.2,
    awayXg: awayGoals + 0.2,
    played: true,
    events: [],
  };
}

function collectSeasonEvents(state: GameState, season: number): Array<{
  playerId: string;
  record: PersonalLifeEventRecord;
}> {
  const out: Array<{ playerId: string; record: PersonalLifeEventRecord }> = [];
  for (const p of Object.values(state.players)) {
    if (p.clubId !== state.userClubId) continue;
    const hist = p.behavior?.personalLife.eventHistory || [];
    for (const rec of hist) {
      if (rec.season === season) {
        out.push({ playerId: p.id, record: rec });
      }
    }
  }
  return out;
}

function simulateSeason(base: GameState, worldSeed: number, seasonNumber = 1): GameState {
  let s: GameState = structuredClone(base);
  s.worldSeed = worldSeed;
  s.season = seasonNumber;
  s.totalRounds = ROUNDS_PER_SEASON;

  for (let r = 1; r <= ROUNDS_PER_SEASON; r++) {
    s.currentRound = r;
    s.fixtures = [makePlayedRoundFixture(s, r, worldSeed)];
    s = advanceBehavioralRound(s, r);
  }
  return s;
}

function main() {
  const t0 = Date.now();
  console.log(
    `Preparing base states for ${CLUB_IDS.length} clubs and simulating ${SEASONS_TO_SIMULATE} full ${ROUNDS_PER_SEASON}-round seasons...`,
  );

  // Build real base GameStates once per club using createNewGameState
  const baseStates = CLUB_IDS.map((cid) => buildTrimmedUserClubBase(createNewGameState(cid)));

  let totalCommon = 0;
  let totalSportingDisc = 0;
  let totalLegal = 0;

  let seasonsZeroCommon = 0;
  const commonDist: Record<string, number> = { '0': 0, '1': 0, '2': 0, '3': 0, '4+': 0 };
  let maxCommonInSeason = 0;
  let maxCommonPerPlayerInSeason = 0;

  let seasonsWithSportingDisc = 0;
  let seasonsWithLegal = 0;
  const legalByKind: Record<string, number> = {};
  const legalByStatus: Record<string, number> = {};
  const sportingByKind: Record<string, number> = {};
  const commonByKind: Record<string, number> = {};
  const commonByPeriod: Record<string, number> = {
    '1-10': 0,
    '11-20': 0,
    '21-30': 0,
    '31-38': 0,
  };

  for (let i = 0; i < SEASONS_TO_SIMULATE; i++) {
    const base = baseStates[i % baseStates.length];
    const seed = 10_000 + i * 7919;
    const finalState = simulateSeason(base, seed, 1);
    const events = collectSeasonEvents(finalState, 1);

    let seasonCommon = 0;
    let seasonDisc = 0;
    let seasonLegal = 0;
    const playerCommonCount = new Map<string, number>();

    for (const { playerId, record } of events) {
      if (LEGAL_KINDS.has(record.kind)) {
        seasonLegal++;
        legalByKind[record.kind] = (legalByKind[record.kind] || 0) + 1;
        const st = record.legalStatus || 'nenhum';
        legalByStatus[st] = (legalByStatus[st] || 0) + 1;
      } else if (SPORTING_DISC_KINDS.has(record.kind)) {
        seasonDisc++;
        sportingByKind[record.kind] = (sportingByKind[record.kind] || 0) + 1;
      } else {
        seasonCommon++;
        commonByKind[record.kind] = (commonByKind[record.kind] || 0) + 1;
        const prev = playerCommonCount.get(playerId) || 0;
        playerCommonCount.set(playerId, prev + 1);
        if (prev + 1 > maxCommonPerPlayerInSeason) {
          maxCommonPerPlayerInSeason = prev + 1;
        }
        if (record.round <= 10) commonByPeriod['1-10']++;
        else if (record.round <= 20) commonByPeriod['11-20']++;
        else if (record.round <= 30) commonByPeriod['21-30']++;
        else commonByPeriod['31-38']++;
      }
    }

    totalCommon += seasonCommon;
    totalSportingDisc += seasonDisc;
    totalLegal += seasonLegal;

    if (seasonCommon === 0) {
      seasonsZeroCommon++;
      commonDist['0']++;
    } else if (seasonCommon === 1) commonDist['1']++;
    else if (seasonCommon === 2) commonDist['2']++;
    else if (seasonCommon === 3) commonDist['3']++;
    else commonDist['4+']++;

    if (seasonCommon > maxCommonInSeason) maxCommonInSeason = seasonCommon;
    if (seasonDisc > 0) seasonsWithSportingDisc++;
    if (seasonLegal > 0) seasonsWithLegal++;
  }

  // Test 2: Consecutive-season legal cooldown verification (200 trials with injected S1 legal event)
  let cooldownViolations = 0;
  const cooldownTrials = 200;
  for (let i = 0; i < cooldownTrials; i++) {
    const base = structuredClone(baseStates[i % baseStates.length]);
    base.worldSeed = 900_000 + i * 101;
    base.season = 1;
    const pId = Object.keys(base.players).find((id) => base.players[id].clubId === base.userClubId)!;
    const injected = applyPersonalLifeEvent(base, pId, 'ocorrencia_criminal', {
      round: 10,
      legalStatus: 'investigacao',
      privacy: 'publico',
    });
    let s2 = injected.state;
    s2.season = 2;
    s2.totalRounds = ROUNDS_PER_SEASON;
    for (let r = 1; r <= ROUNDS_PER_SEASON; r++) {
      s2.currentRound = r;
      s2.fixtures = [makePlayedRoundFixture(s2, r, base.worldSeed)];
      s2 = advanceBehavioralRound(s2, r);
    }
    const s2Legal = collectSeasonEvents(s2, 2).filter((e) => LEGAL_KINDS.has(e.record.kind));
    if (s2Legal.length > 0) cooldownViolations++;
  }

  // Test 3: Exact seed reproducibility check
  const detBase = baseStates[0];
  const detA = simulateSeason(detBase, 424242, 1);
  const detB = simulateSeason(detBase, 424242, 1);
  const evA = JSON.stringify(collectSeasonEvents(detA, 1));
  const evB = JSON.stringify(collectSeasonEvents(detB, 1));
  const reproducible = evA === evB;

  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
  console.log('\n=== RESULTADO DA VALIDACAO ESTATISTICA (ETAPA 1) ===');
  console.log(
    JSON.stringify(
      {
        seasonsSimulated: SEASONS_TO_SIMULATE,
        roundsPerSeason: ROUNDS_PER_SEASON,
        elapsedSeconds: Number(elapsedSec),
        commonPersonalEvents: {
          total: totalCommon,
          avgPerClubSeason: Number((totalCommon / SEASONS_TO_SIMULATE).toFixed(4)),
          pctZeroSeasons: Number(((seasonsZeroCommon / SEASONS_TO_SIMULATE) * 100).toFixed(2)),
          distributionCounts: commonDist,
          distributionPct: Object.fromEntries(
            Object.entries(commonDist).map(([k, v]) => [
              k,
              Number(((v / SEASONS_TO_SIMULATE) * 100).toFixed(2)),
            ]),
          ),
          maxInSingleSeason: maxCommonInSeason,
          maxPerSinglePlayerInSeason: maxCommonPerPlayerInSeason,
          byPeriod: commonByPeriod,
          byKind: commonByKind,
        },
        sportingDisciplinaryEvents: {
          total: totalSportingDisc,
          avgPerClubSeason: Number((totalSportingDisc / SEASONS_TO_SIMULATE).toFixed(4)),
          seasonsWithAtLeastOne: seasonsWithSportingDisc,
          pctSeasonsWithAtLeastOne: Number(
            ((seasonsWithSportingDisc / SEASONS_TO_SIMULATE) * 100).toFixed(2),
          ),
          byKind: sportingByKind,
        },
        legalOccurrences: {
          total: totalLegal,
          seasonsWithAtLeastOne: seasonsWithLegal,
          pctSeasonsWithAtLeastOne: Number(
            ((seasonsWithLegal / SEASONS_TO_SIMULATE) * 100).toFixed(4),
          ),
          byKind: legalByKind,
          byStatus: legalByStatus,
        },
        consecutiveSeasonLegalCooldown: {
          trials: cooldownTrials,
          violationsInSeason2: cooldownViolations,
          confirmed: cooldownViolations === 0,
        },
        seedReproducibility: {
          seed: 424242,
          identicalEventHistory: reproducible,
        },
      },
      null,
      2,
    ),
  );
}

main();
