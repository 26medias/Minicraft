import { WORLDGEN_BLOCKS } from '../crafting.data';
import { isCoreCounted, isCraftedOnly } from '../../game/inventory';
import { EARN_BRANCHES } from './branches.data';
import { EARN_RECIPE_ROWS } from './recipes.earn.data';
import { EARN_RESEARCH_ROWS } from './research.earn.data';
import { EARN_ACHIEVEMENT_GROUPS, EARN_ACHIEVEMENT_ROWS } from './achievements.earn.data';
import { EARN_QUEST_ROWS, EARN_GOAL_KINDS, EARN_BIRTH_KIT, EARN_OPEN_ORDER, EARN_STARTER_MAX_TIER, EARN_START_HAVE_OK, EARN_FIRST_HOUR_LOGS } from './quests.earn.data';
import { earnCountedNames } from './rule';
import type { EarnDesign, EarnWorldInput } from './earn-check';
import { Chunk } from '../../engine/world/chunk';
import { generateChunkV3 } from '../../engine/world/v3/generate';
import { BLOCKS } from '../blocks.data';

/** The sample the spec measured: 3 seeds x 576 chunks (24 x 24). The four never-written ores were absent from all of it. */
export const SAMPLE_SEEDS = [1, 2, 3];
export const SAMPLE_CHUNKS = 24;

let cache: ReadonlySet<string> | null = null;

/** The names of every block worldgen v3 really writes in the sample (air, water, lava and bedrock included). Cached for the test process. */
export function generatedBlockNames(): ReadonlySet<string> {
	if (cache) return cache;
	const seen = new Uint8Array(BLOCKS.length);
	for (const seed of SAMPLE_SEEDS) {
		for (let cx = 0; cx < SAMPLE_CHUNKS; cx++) {
			for (let cz = 0; cz < SAMPLE_CHUNKS; cz++) {
				const c = new Chunk(cx, cz, 256);
				generateChunkV3(c, seed);
				for (let i = 0; i < c.blocks.length; i++) seen[c.blocks[i]] = 1;
			}
		}
	}
	const names = new Set<string>();
	for (let id = 0; id < seen.length; id++) if (seen[id]) names.add(BLOCKS[id].name);
	cache = names;
	return names;
}

/** A deep copy of the real data: a test may change it without touching the module constants. */
export function realDesign(): EarnDesign {
	return structuredClone({
		recipes: [...EARN_RECIPE_ROWS], research: [...EARN_RESEARCH_ROWS], branches: [...EARN_BRANCHES],
		achievements: [...EARN_ACHIEVEMENT_ROWS], achievementGroups: EARN_ACHIEVEMENT_GROUPS.map((g) => g.id), quests: [...EARN_QUEST_ROWS],
		goalKinds: [...EARN_GOAL_KINDS], birthKit: { ...EARN_BIRTH_KIT }, openOrder: [...EARN_OPEN_ORDER], starterMaxTier: EARN_STARTER_MAX_TIER,
		startHaveOk: [...EARN_START_HAVE_OK], firstHourLogs: EARN_FIRST_HOUR_LOGS,
	}) as EarnDesign;
}

/** The catalog and worldgen facts the checker reads, from the real game. `rows` are the 380 earn-counted blocks. */
export function realWorld(): EarnWorldInput {
	return {
		rows: earnCountedNames().map((name) => ({ name, counted: isCoreCounted(name), crafted: isCraftedOnly(name) })),
		worldgen: WORLDGEN_BLOCKS,
		generated: generatedBlockNames(),
	};
}
