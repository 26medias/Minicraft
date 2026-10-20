// Generated once from docs/superpowers/specs/earn-blocks-draft by export-ts.mjs. From now on THIS file is the source of truth: edit it by hand.
import type { EarnQuestRow } from './types';

/** The goal kinds a quest may use. All are latched. */
export const EARN_GOAL_KINDS: readonly string[] = ['have', 'made', 'learn', 'pickaxe', 'mined'];
/** What a NEW earn world starts with (D9): logs for planks (2), a wood pickaxe (8) and a stone pickaxe (4), and coal for glass. */
export const EARN_BIRTH_KIT: Readonly<Record<string, number>> = { oak_log: 16, coal_ore: 2 };
/** After the first hour the board opens one chain at a time, in this order. The first one is pinned for him. */
export const EARN_OPEN_ORDER: readonly string[] = ['stone', 'wood', 'work', 'garden', 'ice', 'metal'];
/** A first-hour quest must be reachable with a wood or stone pickaxe. */
export const EARN_STARTER_MAX_TIER = 2;
/** A first-hour `have` goal may name only these blocks (a new player reaches them with a wood or stone pickaxe, or crafts them). */
export const EARN_START_HAVE_OK: readonly string[] = ['stone', 'oak_planks', 'birch_planks', 'spruce_planks', 'acacia_planks', 'cherry_planks', 'crafting_table', 'cobblestone', 'furnace', 'stone_bricks', 'glass', 'oak_log'];
/** The first hour needs this many logs: 8 planks (2 logs) + wood pickaxe (8) + stone pickaxe (4). The kit must cover it. */
export const EARN_FIRST_HOUR_LOGS = 14;

export const EARN_QUEST_ROWS: readonly EarnQuestRow[] = [
	{ id: 'ob_dig', label: 'Dig!', icon: 'stone', group: 'start', after: [], goal: [{ kind: 'have', any: ['stone'], n: 10 }], line: 'Dig!', release: 'R1' },
	{ id: 'ob_planks', label: 'Make 8 Planks', icon: 'oak_planks', group: 'start', after: ['ob_dig'], goal: [{ kind: 'have', any: ['oak_planks', 'birch_planks', 'spruce_planks', 'acacia_planks', 'cherry_planks'], n: 8 }], line: 'Make 8 Planks', release: 'R1' },
	{ id: 'ob_bench', label: 'A Workbench', icon: 'crafting_table', group: 'start', after: ['ob_planks'], goal: [{ kind: 'have', any: ['crafting_table'], n: 1 }], line: 'A Workbench', release: 'R1' },
	{ id: 'ob_wood_pick', label: 'Wood Pickaxe', icon: 'oak_planks', group: 'start', after: ['ob_bench'], goal: [{ kind: 'pickaxe', tier: 1 }], line: 'Wood Pickaxe', release: 'R1' },
	{ id: 'ob_cobble', label: 'Get 16 Cobblestone', icon: 'cobblestone', group: 'start', after: ['ob_wood_pick'], goal: [{ kind: 'have', any: ['cobblestone'], n: 16 }], line: 'Get 16 Cobblestone', release: 'R1' },
	{ id: 'ob_furnace', label: 'A Furnace', icon: 'furnace', group: 'start', after: ['ob_cobble'], goal: [{ kind: 'have', any: ['furnace'], n: 1 }], line: 'A Furnace', release: 'R1' },
	{ id: 'ob_bricks', label: 'Make 8 Stone Bricks', icon: 'stone_bricks', group: 'start', after: ['ob_furnace'], goal: [{ kind: 'have', any: ['stone_bricks'], n: 8 }], line: 'Make 8 Stone Bricks', release: 'R1' },
	{ id: 'ob_stone_pick', label: 'Stone Pickaxe', icon: 'cobblestone', group: 'start', after: ['ob_bricks'], goal: [{ kind: 'pickaxe', tier: 2 }], line: 'Stone Pickaxe', release: 'R1' },
	{ id: 'ob_glass', label: 'Make 4 Glass', icon: 'glass', group: 'start', after: ['ob_stone_pick'], goal: [{ kind: 'have', any: ['glass'], n: 4 }], line: 'Make 4 Glass', release: 'R1' },
	{ id: 'stone_stone_polish_learn', label: 'Learn Shiny Stone', icon: 'polished_granite', group: 'stone', after: ['ob_glass'], goal: [{ kind: 'learn', research: 'stone_polish' }], card: 'stone_polish', line: 'Shiny granite, diorite and andesite.', release: 'R1' },
	{ id: 'stone_make', label: 'Make polished granite', icon: 'polished_granite', group: 'stone', after: ['stone_stone_polish_learn'], goal: [{ kind: 'made', block: 'polished_granite' }], line: 'Craft one.', release: 'R2' },
	{ id: 'wood_wood_graft_learn', label: 'Learn New Trees', icon: 'jungle_log', group: 'wood', after: ['ob_glass'], goal: [{ kind: 'learn', research: 'wood_graft' }], card: 'wood_graft', line: 'Grow new kinds of trees.', release: 'R1' },
	{ id: 'wood_make', label: 'Make jungle log', icon: 'jungle_log', group: 'wood', after: ['wood_wood_graft_learn'], goal: [{ kind: 'made', block: 'jungle_log' }], line: 'Craft one.', release: 'R2' },
	{ id: 'work_work_books_learn', label: 'Learn Library', icon: 'bookshelf', group: 'work', after: ['ob_glass'], goal: [{ kind: 'learn', research: 'work_books' }], card: 'work_books', line: 'Bookshelves.', release: 'R1' },
	{ id: 'work_make', label: 'Make bookshelf', icon: 'bookshelf', group: 'work', after: ['work_work_books_learn'], goal: [{ kind: 'made', block: 'bookshelf' }], line: 'Craft one.', release: 'R2' },
	{ id: 'garden_garden_grow_learn', label: 'Learn Gardening', icon: 'melon', group: 'garden', after: ['ob_glass'], goal: [{ kind: 'learn', research: 'garden_grow' }], card: 'garden_grow', line: 'Pumpkins, melons, hay and rooted dirt.', release: 'R1' },
	{ id: 'garden_make', label: 'Make pumpkin', icon: 'pumpkin', group: 'garden', after: ['garden_garden_grow_learn'], goal: [{ kind: 'made', block: 'pumpkin' }], line: 'Craft one.', release: 'R2' },
	{ id: 'ice_ice_work_learn', label: 'Learn Ice and Tint', icon: 'blue_ice', group: 'ice', after: ['ob_glass'], goal: [{ kind: 'learn', research: 'ice_work' }], card: 'ice_work', line: 'Tinted glass, packed ice and blue ice.', release: 'R1' },
	{ id: 'ice_make', label: 'Make blue ice', icon: 'blue_ice', group: 'ice', after: ['ice_ice_work_learn'], goal: [{ kind: 'made', block: 'blue_ice' }], line: 'Craft one.', release: 'R2' },
	{ id: 'metal_metal_smelt_learn', label: 'Learn Smelting', icon: 'iron_block', group: 'metal', after: ['ob_glass'], goal: [{ kind: 'learn', research: 'metal_smelt' }], card: 'metal_smelt', line: 'Iron, copper and coal blocks. Iron bars.', release: 'R1' },
	{ id: 'metal_make', label: 'Make iron block', icon: 'iron_block', group: 'metal', after: ['metal_metal_smelt_learn'], goal: [{ kind: 'made', block: 'iron_block' }], line: 'Craft one.', release: 'R2' },
	{ id: 'color_color_weave_learn', label: 'Learn Weaving', icon: 'white_wool', group: 'color', after: ['ob_glass'], goal: [{ kind: 'learn', research: 'color_weave' }], card: 'color_weave', line: 'Make wool. Dye it red, yellow, blue, black, green or brown.', release: 'R1' },
	{ id: 'color_color_mix_learn', label: 'Learn Color Mixing', icon: 'purple_wool', group: 'color', after: ['color_color_weave_learn'], goal: [{ kind: 'learn', research: 'color_mix' }], card: 'color_mix', line: 'Mix two colors to make a new one.', release: 'R1' },
	{ id: 'color_make', label: 'Make purple wool', icon: 'purple_wool', group: 'color', after: ['color_color_mix_learn'], goal: [{ kind: 'made', block: 'purple_wool' }], line: 'Craft one.', release: 'R2' },
	{ id: 'gold_metal_precious_learn', label: 'Learn Precious Metals', icon: 'gold_block', group: 'gold', after: ['metal_metal_smelt_learn'], goal: [{ kind: 'learn', research: 'metal_precious' }], card: 'metal_precious', line: 'Gold, lapis and redstone blocks.', release: 'R1' },
	{ id: 'gold_make', label: 'Make gold block', icon: 'gold_block', group: 'gold', after: ['gold_metal_precious_learn'], goal: [{ kind: 'made', block: 'gold_block' }], line: 'Craft one.', release: 'R2' },
	{ id: 'nether_nether_forge_learn', label: 'Learn Nether Forge', icon: 'netherrack', group: 'nether', after: ['metal_metal_smelt_learn'], goal: [{ kind: 'learn', research: 'nether_forge' }], card: 'nether_forge', line: 'Netherrack, soul sand and basalt.', release: 'R1' },
	{ id: 'nether_make', label: 'Make netherrack', icon: 'netherrack', group: 'nether', after: ['nether_nether_forge_learn'], goal: [{ kind: 'made', block: 'netherrack' }], line: 'Craft one.', release: 'R2' },
	{ id: 'end_stone_deep_learn', label: 'Learn Deep Stone', icon: 'deepslate_tiles', group: 'end', after: ['stone_stone_polish_learn'], goal: [{ kind: 'learn', research: 'stone_deep' }], card: 'stone_deep', line: 'Deepslate bricks and tiles.', release: 'R1' },
	{ id: 'end_stone_obsidian_learn', label: 'Learn Obsidian', icon: 'obsidian', group: 'end', after: ['end_stone_deep_learn'], goal: [{ kind: 'learn', research: 'stone_obsidian' }], card: 'stone_obsidian', line: 'Hard black glass-stone.', release: 'R1' },
	{ id: 'end_end_edge_learn', label: 'Learn The End', icon: 'purpur_block', group: 'end', after: ['end_stone_obsidian_learn'], goal: [{ kind: 'learn', research: 'end_edge' }], card: 'end_edge', line: 'End stone and purpur.', release: 'R1' },
	{ id: 'end_make', label: 'Make purpur block', icon: 'purpur_block', group: 'end', after: ['end_end_edge_learn'], goal: [{ kind: 'made', block: 'purpur_block' }], line: 'Craft one.', release: 'R2' },
	{ id: 'light_light_red_learn', label: 'Learn Redstone Lamps', icon: 'redstone_lamp', group: 'light', after: ['gold_metal_precious_learn'], goal: [{ kind: 'learn', research: 'light_red' }], card: 'light_red', line: 'A lamp with a red heart.', release: 'R1' },
	{ id: 'light_make', label: 'Make redstone lamp', icon: 'redstone_lamp', group: 'light', after: ['light_light_red_learn'], goal: [{ kind: 'made', block: 'redstone_lamp' }], line: 'Craft one.', release: 'R2' },
	{ id: 'ocean_ocean_reef_learn', label: 'Learn Coral Reef', icon: 'brain_coral_block', group: 'ocean', after: ['color_color_mix_learn'], goal: [{ kind: 'learn', research: 'ocean_reef' }], card: 'ocean_reef', line: 'Five colors of living coral.', release: 'R1' },
	{ id: 'ocean_make', label: 'Make brain coral block', icon: 'brain_coral_block', group: 'ocean', after: ['ocean_ocean_reef_learn'], goal: [{ kind: 'made', block: 'brain_coral_block' }], line: 'Craft one.', release: 'R2' },
	{ id: 'big_dig', label: 'Big Dig', icon: 'stone', group: 'goals', after: ['ob_stone_pick'], goal: [{ kind: 'mined', n: 5000 }], line: 'Mine 5,000 blocks.', release: 'R2' },
	// The id `big_house` is historical: it was "A Big Palette" (hold 100 stone bricks), which rewarded hoarding. It is the Iron Pickaxe quest now. Ids are save data: never rename it.
	{ id: 'big_house', label: 'Iron Pickaxe', icon: 'iron_block', group: 'goals', after: ['ob_bricks'], goal: [{ kind: 'pickaxe', tier: 4 }], line: 'Craft the Iron Pickaxe.', release: 'R1' },
];
