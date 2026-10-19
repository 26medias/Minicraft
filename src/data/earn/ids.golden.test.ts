import { describe, it, expect } from 'vitest';
import { EARN_RECIPES } from './earn';
import { EARN_RESEARCH } from './earn-research';
import { EARN_QUEST_ROWS } from './quests.earn.data';
import { EARN_ACHIEVEMENT_ROWS } from './achievements.earn.data';

/**
 * Research, recipe, quest and sticker ids are SAVE DATA (`player.research`, `player.quests`, `player.stickers`, `stats.made`). A rename or a removal after
 * the flip would orphan the progress that players saved. The lists below are the ids at the flip (generated once from the data files).
 * The check is a SUBSET check: a new id must NOT fail it (adding a card is allowed); a missing id fails it.
 */
const MESSAGE = 'An id is saved in players\' worlds. Do not rename or remove it.';

const PINNED_RESEARCH: readonly string[] = [
	'color_concrete', 'color_glass', 'color_glaze', 'color_kiln', 'color_mix', 'color_powder', 'color_weave', 'end_edge', 'garden_bees', 'garden_carve',
	'garden_grow', 'ice_work', 'light_frog', 'light_red', 'light_sea', 'metal_aged', 'metal_cut', 'metal_gems', 'metal_netherite', 'metal_precious',
	'metal_smelt', 'metal_weather', 'nether_black', 'nether_brick', 'nether_forge', 'nether_fungus', 'nether_fungus2', 'nether_ore', 'ocean_buried',
	'ocean_dead', 'ocean_reef', 'ocean_sponge', 'stone_cut', 'stone_deep', 'stone_kiln', 'stone_mud', 'stone_obsidian', 'stone_polish', 'stone_quartz',
	'stone_resin', 'stone_sand', 'stone_sculk', 'stone_sea', 'stone_tuff', 'wood_bamboo', 'wood_bark', 'wood_graft', 'wood_leaves', 'wood_rare',
	'wood_strip', 'work_books', 'work_compass', 'work_machine', 'work_tools',
];

const PINNED_RECIPES: readonly string[] = [
	'e_acacia_planks', 'e_acacia_wood', 'e_ancient_debris', 'e_azalea_leaves', 'e_bamboo_block', 'e_bamboo_mosaic', 'e_bamboo_planks', 'e_barrel',
	'e_basalt', 'e_bee_nest', 'e_beehive', 'e_birch_planks', 'e_birch_wood', 'e_black_concrete', 'e_black_concrete_powder', 'e_black_glazed_terracotta',
	'e_black_stained_glass', 'e_black_terracotta', 'e_black_wool', 'e_blackstone', 'e_blast_furnace', 'e_blue_concrete', 'e_blue_concrete_powder',
	'e_blue_glazed_terracotta', 'e_blue_ice', 'e_blue_stained_glass', 'e_blue_terracotta', 'e_blue_wool', 'e_bone_block', 'e_bookshelf',
	'e_brain_coral_block', 'e_bricks', 'e_brown_concrete', 'e_brown_concrete_powder', 'e_brown_glazed_terracotta', 'e_brown_stained_glass',
	'e_brown_terracotta_b1', 'e_brown_wool', 'e_bubble_coral_block', 'e_cartography_table', 'e_carved_pumpkin', 'e_cherry_planks', 'e_cherry_wood',
	'e_chiseled_copper', 'e_chiseled_deepslate', 'e_chiseled_nether_bricks', 'e_chiseled_polished_blackstone', 'e_chiseled_quartz_block',
	'e_chiseled_red_sandstone', 'e_chiseled_resin_bricks', 'e_chiseled_sandstone', 'e_chiseled_stone_bricks', 'e_chiseled_tuff',
	'e_chiseled_tuff_bricks', 'e_coal_block', 'e_cobbled_deepslate', 'e_cobblestone', 'e_copper_block', 'e_copper_bulb', 'e_copper_grate',
	'e_cracked_deepslate_bricks', 'e_cracked_deepslate_tiles', 'e_cracked_nether_bricks', 'e_cracked_polished_blackstone_bricks',
	'e_cracked_stone_bricks', 'e_crafter', 'e_crafting_table', 'e_creaking_heart', 'e_crimson_hyphae', 'e_crimson_nylium', 'e_crimson_planks',
	'e_crimson_stem', 'e_crying_obsidian', 'e_cut_copper', 'e_cut_red_sandstone', 'e_cut_sandstone', 'e_cyan_concrete', 'e_cyan_concrete_powder',
	'e_cyan_glazed_terracotta', 'e_cyan_stained_glass', 'e_cyan_terracotta', 'e_cyan_wool', 'e_dark_oak_leaves', 'e_dark_oak_log', 'e_dark_oak_planks',
	'e_dark_oak_wood', 'e_dark_prismarine', 'e_dead_brain_coral_block', 'e_dead_bubble_coral_block', 'e_dead_fire_coral_block',
	'e_dead_horn_coral_block', 'e_dead_tube_coral_block', 'e_deepslate_bricks', 'e_deepslate_tiles', 'e_diamond_block', 'e_dispenser',
	'e_dried_kelp_block', 'e_dropper', 'e_emerald_block', 'e_end_stone', 'e_end_stone_bricks', 'e_exposed_chiseled_copper', 'e_exposed_copper',
	'e_exposed_copper_bulb', 'e_exposed_copper_grate', 'e_exposed_cut_copper', 'e_fire_coral_block', 'e_fletching_table', 'e_flowering_azalea_leaves',
	'e_furnace', 'e_gilded_blackstone', 'e_glass', 'e_gold_block', 'e_gray_concrete', 'e_gray_concrete_powder', 'e_gray_glazed_terracotta',
	'e_gray_stained_glass', 'e_gray_terracotta', 'e_gray_wool', 'e_green_concrete', 'e_green_concrete_powder', 'e_green_glazed_terracotta',
	'e_green_stained_glass', 'e_green_terracotta', 'e_green_wool', 'e_hay_block', 'e_honeycomb_block', 'e_horn_coral_block', 'e_iron_bars',
	'e_iron_block', 'e_jack_o_lantern', 'e_jukebox', 'e_jungle_leaves', 'e_jungle_log', 'e_jungle_planks', 'e_jungle_wood', 'e_lamp', 'e_lapis_block',
	'e_light_blue_concrete', 'e_light_blue_concrete_powder', 'e_light_blue_glazed_terracotta', 'e_light_blue_stained_glass', 'e_light_blue_terracotta',
	'e_light_blue_wool', 'e_light_gray_concrete', 'e_light_gray_concrete_powder', 'e_light_gray_glazed_terracotta', 'e_light_gray_stained_glass',
	'e_light_gray_terracotta_b1', 'e_light_gray_wool', 'e_lime_concrete', 'e_lime_concrete_powder', 'e_lime_glazed_terracotta', 'e_lime_stained_glass',
	'e_lime_terracotta', 'e_lime_wool', 'e_lodestone', 'e_loom', 'e_magenta_concrete', 'e_magenta_concrete_powder', 'e_magenta_glazed_terracotta',
	'e_magenta_stained_glass', 'e_magenta_terracotta', 'e_magenta_wool', 'e_magma_block', 'e_mangrove_leaves', 'e_mangrove_log', 'e_mangrove_planks',
	'e_mangrove_wood', 'e_melon', 'e_mossy_cobblestone', 'e_mossy_stone_bricks', 'e_mud', 'e_mud_bricks', 'e_muddy_mangrove_roots', 'e_mycelium',
	'e_nether_bricks', 'e_nether_gold_ore', 'e_nether_quartz_ore', 'e_nether_wart_block', 'e_netherite_block', 'e_netherrack', 'e_note_block',
	'e_oak_planks', 'e_oak_wood', 'e_observer', 'e_obsidian', 'e_ochre_froglight', 'e_orange_concrete', 'e_orange_concrete_powder',
	'e_orange_glazed_terracotta', 'e_orange_stained_glass', 'e_orange_terracotta_b1', 'e_orange_wool', 'e_oxidized_chiseled_copper',
	'e_oxidized_copper', 'e_oxidized_copper_bulb', 'e_oxidized_copper_grate', 'e_oxidized_cut_copper', 'e_packed_ice', 'e_packed_mud',
	'e_pale_moss_block', 'e_pale_oak_leaves', 'e_pale_oak_log', 'e_pale_oak_planks', 'e_pale_oak_wood', 'e_pearlescent_froglight', 'e_pink_concrete',
	'e_pink_concrete_powder', 'e_pink_glazed_terracotta', 'e_pink_stained_glass', 'e_pink_terracotta', 'e_pink_wool', 'e_polished_andesite',
	'e_polished_basalt', 'e_polished_blackstone', 'e_polished_blackstone_bricks', 'e_polished_deepslate', 'e_polished_diorite', 'e_polished_granite',
	'e_polished_tuff', 'e_prismarine', 'e_prismarine_bricks', 'e_pumpkin', 'e_purple_concrete', 'e_purple_concrete_powder',
	'e_purple_glazed_terracotta', 'e_purple_stained_glass', 'e_purple_terracotta', 'e_purple_wool', 'e_purpur_block', 'e_purpur_pillar',
	'e_quartz_block', 'e_quartz_bricks', 'e_quartz_pillar', 'e_raw_copper_block', 'e_raw_gold_block', 'e_raw_iron_block', 'e_red_concrete',
	'e_red_concrete_powder', 'e_red_glazed_terracotta', 'e_red_nether_bricks', 'e_red_sand_b1', 'e_red_sandstone', 'e_red_stained_glass',
	'e_red_terracotta_b1', 'e_red_wool', 'e_redstone_block', 'e_redstone_lamp', 'e_resin_block', 'e_resin_bricks', 'e_rooted_dirt', 'e_sculk',
	'e_sculk_catalyst', 'e_sea_lantern', 'e_shroomlight', 'e_smithing_table', 'e_smoker', 'e_smooth_quartz', 'e_smooth_red_sandstone',
	'e_smooth_sandstone', 'e_smooth_stone', 'e_soul_sand', 'e_soul_soil', 'e_sponge', 'e_spruce_planks', 'e_spruce_wood', 'e_stone_bricks',
	'e_stripped_acacia_log', 'e_stripped_acacia_wood', 'e_stripped_bamboo_block', 'e_stripped_birch_log', 'e_stripped_birch_wood',
	'e_stripped_cherry_log', 'e_stripped_cherry_wood', 'e_stripped_crimson_hyphae', 'e_stripped_crimson_stem', 'e_stripped_dark_oak_log',
	'e_stripped_dark_oak_wood', 'e_stripped_jungle_log', 'e_stripped_jungle_wood', 'e_stripped_mangrove_log', 'e_stripped_mangrove_wood',
	'e_stripped_oak_log', 'e_stripped_oak_wood', 'e_stripped_pale_oak_log', 'e_stripped_pale_oak_wood', 'e_stripped_spruce_log',
	'e_stripped_spruce_wood', 'e_stripped_warped_hyphae', 'e_stripped_warped_stem', 'e_suspicious_gravel', 'e_suspicious_sand', 'e_target',
	'e_terracotta_b1', 'e_tinted_glass', 'e_tube_coral_block', 'e_tuff_bricks', 'e_verdant_froglight', 'e_warped_hyphae', 'e_warped_nylium',
	'e_warped_planks', 'e_warped_stem', 'e_warped_wart_block', 'e_weathered_chiseled_copper', 'e_weathered_copper', 'e_weathered_copper_bulb',
	'e_weathered_copper_grate', 'e_weathered_cut_copper', 'e_wet_sponge', 'e_white_concrete', 'e_white_concrete_powder', 'e_white_glazed_terracotta',
	'e_white_stained_glass', 'e_white_terracotta_b1', 'e_white_wool', 'e_yellow_concrete', 'e_yellow_concrete_powder', 'e_yellow_glazed_terracotta',
	'e_yellow_stained_glass', 'e_yellow_terracotta_b1', 'e_yellow_wool',
];

const PINNED_QUESTS: readonly string[] = [
	'big_dig', 'big_house', 'color_color_mix_learn', 'color_color_weave_learn', 'color_make', 'end_end_edge_learn', 'end_make', 'end_stone_deep_learn',
	'end_stone_obsidian_learn', 'garden_garden_grow_learn', 'garden_make', 'gold_make', 'gold_metal_precious_learn', 'ice_ice_work_learn', 'ice_make',
	'light_light_red_learn', 'light_make', 'metal_make', 'metal_metal_smelt_learn', 'nether_make', 'nether_nether_forge_learn', 'ob_bench', 'ob_bricks',
	'ob_cobble', 'ob_dig', 'ob_furnace', 'ob_glass', 'ob_planks', 'ob_stone_pick', 'ob_wood_pick', 'ocean_make', 'ocean_ocean_reef_learn', 'stone_make',
	'stone_stone_polish_learn', 'wood_make', 'wood_wood_graft_learn', 'work_make', 'work_work_books_learn',
];

const PINNED_STICKERS: readonly string[] = [
	'col_boom', 'col_concrete', 'col_copper', 'col_gadget', 'col_glass', 'col_glazed', 'col_light', 'col_nether', 'col_ores', 'col_planks', 'col_reef',
	'col_rocks', 'col_terracotta', 'col_wool', 'crafted_1', 'crafted_50', 'crafted_500', 'deep_diver', 'first_amethyst', 'first_bricks',
	'first_diamond', 'first_emerald', 'first_glass', 'first_gold', 'first_iron', 'first_netherite', 'first_obsidian', 'master_color', 'master_end',
	'master_garden', 'master_ice', 'master_light', 'master_metal', 'master_nether', 'master_ocean', 'master_stone', 'master_wood', 'master_work',
	'mined_1', 'mined_1000', 'mined_20000', 'pick_1', 'pick_2', 'pick_3', 'pick_4', 'pick_5', 'pick_6', 'pick_7', 'placed_100', 'placed_1000',
	'placed_10000', 'scholar_1', 'scholar_10', 'scholar_25', 'scholar_all', 'var_150', 'var_300', 'var_50',
];

function missing(pinned: readonly string[], now: readonly string[]): string[] {
	const have = new Set(now);
	return pinned.filter((id) => !have.has(id));
}

describe('the pinned ids still exist (Review Focus 3)', () => {
	const cases: [string, readonly string[], readonly string[], number][] = [
		['research ids', PINNED_RESEARCH, EARN_RESEARCH.map((r) => r.id), 54],
		['recipe ids', PINNED_RECIPES, EARN_RECIPES.map((r) => r.id), 322],
		['quest ids', PINNED_QUESTS, EARN_QUEST_ROWS.map((r) => r.id), 38],
		['sticker ids', PINNED_STICKERS, EARN_ACHIEVEMENT_ROWS.map((r) => r.id), 58],
	];
	for (const [name, pinned, now, count] of cases) {
		it(`every pinned ${name} still exists`, () => {
			// Catches (Review Focus 3): a renamed or removed id. A new id is allowed (subset check).
			expect(pinned.length, `the pinned list of ${name} has ${count} ids`).toBe(count);
			expect(new Set(pinned).size, `the pinned ${name} are unique`).toBe(pinned.length);
			expect(missing(pinned, now), MESSAGE).toEqual([]);
		});
	}
	it('the check itself: a missing id is found, a new id is not an error', () => {
		// Catches: a pin that cannot go red (it must fail on a rename) or that goes red on every addition (it tells the reader to add an id and then fails).
		expect(missing(['a', 'b'], ['a', 'c'])).toEqual(['b']);
		expect(missing(['a', 'b'], ['a', 'b', 'new'])).toEqual([]);
	});
});
