import type { GameState } from '../types/game';
import { createInitialClubStaff } from './hometownEngine';
import { ensureStaffMarketState } from './staffMarketEngine';
import {
  ensureCoachCompetencies,
  ensureCoachPersonalityTraits,
} from './coachDecisionInfrastructure';
import { migrateInjurySystemState } from './injuryEngine';
import { createInitialConversations } from './presidentConversationEngine';
import { createInitialNewsFeed } from './newsEngine';
import { migrateGameStateIdentity } from './playerIdentityEngine';
import { migrateScoutingState } from './scoutingEngine';
import { migrateOpponentScoutingState } from './opponentScoutingEngine';
import { migrateLivingUniverseState } from './livingUniverseEngine';
import { migrateYouthAcademyState } from './youthAcademyEngine';
import { migrateCaptureNetworkState } from './regionalCaptureEngine';
import { migrateYouthDevelopmentState } from './youthDevelopmentEngine';
import { migrateFootballEcosystemState } from './footballEcosystemEngine';
import { migrateNegotiationState } from './negotiationEngine';
import { migrateLoanSystemState } from './loanEngine';
import { migrateBehavioralSystemState } from './playerBehaviorEngine';
import { migrateAutonomousMarketState } from './autonomousMarketEngine';
import { migrateClubPresidentState } from '../ai/presidentAI';
import { migratePlayerAIDialoguesState } from '../ai/playerAI';
import { migrateStaffAIState } from '../ai/staffAI';
import { migratePressAIState } from '../ai/pressAI';
import { migrateGovernanceState } from './governanceEngine';
import { ensureFinancialGovernanceFields } from './financialGovernanceEngine';
import { migrateNationalTeamsState } from './nationalTeamEngine';
import {
  DEFAULT_WORLD_SEED,
  ensureMinimumProfessionalSquads,
} from './worldPopulationEngine';

function isStructurallyValidSave(
  parsed: GameState | null | undefined,
): parsed is GameState {
  return Boolean(
    parsed &&
      parsed.clubs &&
      parsed.players &&
      parsed.userClubId &&
      parsed.town &&
      parsed.owner &&
      Array.isArray(parsed.cups),
  );
}

/**
 * Validates, prepares legacy defaults, runs all save migrations in exact
 * canonical order, and applies post-migration adjustments.
 *
 * Returns `null` when the input is missing, structurally incomplete, or throws
 * during migration.
 */
export function migrateParsedSave(
  parsed: GameState | null | undefined,
): GameState | null {
  try {
    if (!isStructurallyValidSave(parsed)) {
      return null;
    }

    const club = parsed.clubs[parsed.userClubId];
    const isLowerTier = club?.leagueId === 'br_d' || club?.leagueId === 'br_c';
    if (
      (!Array.isArray(parsed.owner.staff) || parsed.owner.staff.length === 0) &&
      (!Array.isArray(parsed.owner.vacantStaffRoles) || parsed.owner.vacantStaffRoles.length === 0)
    ) {
      parsed.owner.staff = createInitialClubStaff(
        isLowerTier,
        `${parsed.userClubId}_${parsed.worldSeed ?? 2026}`,
        [parsed.owner.name, parsed.owner.coach?.name].filter(Boolean),
        club?.reputation,
      );
    }
    if (parsed.owner.coach) {
      if (parsed.owner.coach.trust === undefined) {
        parsed.owner.coach.trust = 76;
      }
      parsed.owner.coach = ensureCoachPersonalityTraits(
        ensureCoachCompetencies(parsed.owner.coach),
      );
    }
    if (!parsed.playerTrust) {
      parsed.playerTrust = {};
    }
    if (!parsed.conversations) {
      parsed.conversations = createInitialConversations(parsed);
    }
    if (!Array.isArray(parsed.newsFeed) || parsed.newsFeed.length === 0) {
      parsed.newsFeed = createInitialNewsFeed(parsed);
    }

    const afterLoanMigration = migrateLoanSystemState(
      migrateNegotiationState(
        migrateScoutingState(
          migrateFootballEcosystemState(
            migrateYouthDevelopmentState(
              migrateCaptureNetworkState(
                migrateYouthAcademyState(
                  migrateInjurySystemState(migrateGameStateIdentity(parsed)),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    const minSquadResult = ensureMinimumProfessionalSquads({
      season: afterLoanMigration.season ?? 1,
      worldSeed: afterLoanMigration.worldSeed ?? DEFAULT_WORLD_SEED,
      populationSequence: afterLoanMigration.populationSequence ?? 1,
      clubs: afterLoanMigration.clubs,
      players: afterLoanMigration.players,
      leagues: afterLoanMigration.leagues,
      rngSeedTag: 'save_migration',
      originType: 'club_youth_intake',
      rebuildInvalidLineups: true,
      initializeInjuryDefaults: true,
    });
    const withMinSquads: GameState =
      minSquadResult.generatedPlayerIds.length === 0
        ? afterLoanMigration
        : {
            ...afterLoanMigration,
            clubs: minSquadResult.clubs,
            players: minSquadResult.players,
            populationSequence: minSquadResult.populationSequence,
          };

    const migrated = migrateNationalTeamsState(
      ensureStaffMarketState(
        ensureFinancialGovernanceFields(
          migrateGovernanceState(
            migrateLivingUniverseState(
              migrateOpponentScoutingState(
                migratePressAIState(
                  migrateStaffAIState(
                    migratePlayerAIDialoguesState(
                      migrateClubPresidentState(
                        migrateAutonomousMarketState(
                          migrateBehavioralSystemState(withMinSquads),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );

    if (
      migrated.currentRound > 1 &&
      migrated.governance &&
      migrated.governance.seasonPlanCompletedSeason === undefined
    ) {
      return {
        ...migrated,
        governance: {
          ...migrated.governance,
          seasonPlanCompletedSeason: migrated.season,
        },
      };
    }

    return migrated;
  } catch {
    return null;
  }
}
