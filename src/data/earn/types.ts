import type { Ingredient } from '../recipes.data';

/** Row types of the earn tree (earn-every-block spec §3). See README.md for the id rules and why the earn lists are separate. */

/** One branch of the research tree. `id` is also the tab suffix: the Craft tab of the branch is `earn:<id>`. */
export type EarnBranchRow = { id: string; label: string; color: string; icon: string };

/**
 * One recipe. `research` is the card that unlocks it, or null for a start recipe. `alt` marks an extra way to make a block that
 * worldgen already writes (a backup for a biome-only block). Every other row is the ONE main recipe of its output.
 */
export type EarnRecipeRow = { id: string; out: string; count: number; needs: Ingredient[]; research: string | null; branch: string; alt?: true };

/** One research card. `needs` is empty for the three free root cards. `line` is the one sentence a child reads. */
export type EarnResearchRow = { id: string; label: string; branch: string; requires: string[]; needs: Ingredient[]; icon: string; line: string };

/** What a sticker asks for. See `achievements.mjs` in the design source for the meaning of each kind. */
export type EarnRule =
	| { kind: 'pickaxe'; tier: number }
	| { kind: 'branch'; branch: string }
	| { kind: 'scholar'; n: number | 'all' }
	| { kind: 'collect'; blocks: (string | string[])[] }
	| { kind: 'variety'; n: number }
	| { kind: 'made'; block: string }
	| { kind: 'counter'; stat: 'placed' | 'mined' | 'crafted'; n: number };
export type EarnAchievementRow = { id: string; label: string; icon: string; group: string; rule: EarnRule; line: string };

/** What a quest asks for. All goals are latched: once done, done. `have` and `any` name blocks; `n` is a count. */
export type EarnGoal =
	| { kind: 'have'; any: string[]; n: number }
	| { kind: 'made'; block: string }
	| { kind: 'learn'; research: string }
	| { kind: 'pickaxe'; tier: number }
	| { kind: 'mined'; n: number };
/** `release` says which release ships the quest: R1 quests use only saved state (have, learn, pickaxe); R2 quests need the counters. */
export type EarnQuestRow = { id: string; label: string; icon: string; group: string; after: string[]; goal: EarnGoal[]; line: string; release: 'R1' | 'R2'; card?: string };
