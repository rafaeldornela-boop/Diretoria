import type {
  GameState,
  MatchReactionComment,
  MatchReport,
} from '../types/game';
import {
  buildAssistantReaction,
  buildCoachReaction,
  buildFanReaction,
  buildPressReaction,
} from './narrative/coreReactions';
import { buildPostMatchContext } from './narrative/narrativeContext';
import {
  buildBoardReaction,
  buildPlayerReactions,
} from './narrative/stakeholderReactions';

export function generatePostMatchReactions(
  report: MatchReport,
  state: GameState,
): MatchReactionComment[] {
  const ctx = buildPostMatchContext(report, state);
  return [
    buildPressReaction(ctx),
    buildFanReaction(ctx),
    buildCoachReaction(ctx),
    buildAssistantReaction(ctx),
    buildBoardReaction(ctx),
    ...buildPlayerReactions(ctx),
  ];
}
