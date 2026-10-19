// Research nodes. A node's `needs` are spent once. Every crafted block named here must be makeable with the node's own ancestors
// (validator checks this), so a study block never comes from the research that needs it.
import { ore, one, anyOf, LOGS, LEAVES, PLANKS, WET, PIGMENT } from './recipes.mjs';

export const BRANCHES = {
	wood: { label: 'Wood', color: '#b8824a', icon: 'oak_log' },
	stone: { label: 'Stone', color: '#8c9096', icon: 'stone_bricks' },
	color: { label: 'Colors', color: '#d6559b', icon: 'magenta_wool' },
	ice: { label: 'Ice and Glass', color: '#5cc3e8', icon: 'blue_ice' },
	metal: { label: 'Metal', color: '#d9a441', icon: 'iron_block' },
	nether: { label: 'Nether', color: '#b23a3a', icon: 'netherrack' },
	end: { label: 'The End', color: '#8e6bc4', icon: 'purpur_block' },
	light: { label: 'Light', color: '#f1d65a', icon: 'sea_lantern' },
	garden: { label: 'Garden', color: '#6aa84f', icon: 'pumpkin' },
	ocean: { label: 'Ocean', color: '#2f8fa8', icon: 'tube_coral_block' },
	work: { label: 'Workshop', color: '#a0714f', icon: 'crafting_table' },
	build: { label: 'Build (exists)', color: '#7aa0c8', icon: 'bricks' },
};

const CT = one('crafting_table', 1), FU = one('furnace', 1), LO = one('loom', 1), SM = one('smithing_table', 1);
const logs = (n) => anyOf(LOGS, n), leaves = (n) => anyOf(LEAVES, n), planks = (n) => anyOf(PLANKS, n), wet = (n) => anyOf(WET, n);

// id, label, branch, requires, needs, icon, line (what the kid reads)
// Costs ask for VARIETY in small counts (3 to 5 kinds), not bulk of one block: area pickaxes break 9 to 125 blocks a swing, so a bulk
// cost of a common block is free after the iron pickaxe. Variety sends him to caves, biomes and ore layers. `needs: []` = learned at the start.
export const RESEARCH = [
	['wood_strip', 'Axe Work', 'wood', [], [], 'stripped_oak_log', 'Strip the bark off logs.'],
	['wood_bark', 'Bark Blocks', 'wood', ['wood_strip'], [CT, logs(12)], 'oak_wood', 'Logs with bark on every side.'],
	['wood_graft', 'Tree Grafting', 'wood', ['wood_strip'], [CT, logs(12), one('moss_block', 2), ore('coal', 2), one('clay', 2), one('snow_block', 2)], 'jungle_log', 'Grow new kinds of trees.'],
	['wood_rare', 'Rare Timber', 'wood', ['wood_graft', 'wood_bark'], [CT, one('jungle_log', 4), one('dark_oak_log', 4), one('mangrove_log', 4), one('pale_oak_log', 4)], 'dark_oak_wood', 'Bark and bare wood of the new trees.'],
	['wood_leaves', 'Leaf Garden', 'wood', ['wood_graft'], [CT, leaves(12), one('moss_block', 4), anyOf(PIGMENT.red, 2)], 'azalea_leaves', 'New kinds of leaves.'],
	['wood_bamboo', 'Bamboo Grove', 'wood', ['wood_graft'], [CT, one('jungle_log', 8)], 'bamboo_planks', 'Bamboo blocks and planks.'],

	['stone_cut', 'Stone Cutting', 'stone', [], [], 'stone_bricks', 'Bricks, smooth stone and mossy stone.'],
	['stone_polish', 'Polishing', 'stone', ['stone_cut'], [CT, one('granite', 6), one('diorite', 6), one('andesite', 6)], 'polished_granite', 'Shiny granite, diorite and andesite.'],
	['stone_kiln', 'Brick Kiln', 'stone', ['stone_cut'], [FU, one('clay', 8), one('stone', 8), ore('coal', 2)], 'bricks', 'Bake red bricks.'],
	['stone_mud', 'Mud Works', 'stone', ['stone_kiln', 'wood_graft'], [FU, one('clay', 4), one('mangrove_log', 2), one('dirt', 8)], 'mud_bricks', 'Mud, packed mud and mud bricks.'],
	['stone_sand', 'Sand Cutting', 'stone', ['stone_cut'], [FU, one('sandstone', 8), one('sand', 8), ore('coal', 2)], 'cut_sandstone', 'Cut, smooth and red sandstone.'],
	['stone_quartz', 'Quartz Cutting', 'stone', ['stone_polish'], [FU, one('calcite', 12), one('diorite', 6)], 'quartz_block', 'White quartz blocks.'],
	['stone_sea', 'Sea Stone', 'stone', ['stone_polish'], [FU, one('tuff', 8), one('moss_block', 4), ore('lapis', 2), wet(4)], 'prismarine', 'Prismarine from the deep sea.'],
	['stone_resin', 'Amber Resin', 'stone', ['stone_kiln', 'color_mix'], [FU, one('orange_wool', 4), one('clay', 8)], 'resin_bricks', 'Orange resin bricks.'],
	['stone_deep', 'Deep Stone', 'stone', ['stone_polish'], [FU, one('deepslate', 16), one('tuff', 8), one('calcite', 4)], 'deepslate_tiles', 'Deepslate bricks and tiles.'],
	['stone_tuff', 'Tuff Works', 'stone', ['stone_deep'], [FU, one('tuff', 24), one('calcite', 4)], 'tuff_bricks', 'Polished and chiseled tuff.'],
	['stone_obsidian', 'Obsidian', 'stone', ['stone_deep'], [FU, one('deepslate', 16), wet(4), ore('diamond', 2), one('smooth_basalt', 4)], 'obsidian', 'Hard black glass-stone.'],
	['stone_sculk', 'Sculk', 'stone', ['stone_obsidian', 'wood_graft'], [FU, one('deepslate', 16), ore('coal', 8), one('amethyst_block', 2), one('pale_oak_log', 2)], 'sculk', 'Spooky sculk blocks.'],

	['color_weave', 'Weaving', 'color', ['work_tools'], [LO, leaves(12), one('snow_block', 4)], 'white_wool', 'Make wool. Dye it red, yellow, blue, black, green or brown.'],
	['color_mix', 'Color Mixing', 'color', ['color_weave'], [LO, one('red_wool', 4), one('yellow_wool', 4), one('blue_wool', 4)], 'purple_wool', 'Mix two colors to make a new one.'],
	['color_kiln', 'Color Kiln', 'color', ['color_mix', 'stone_kiln'], [FU, one('clay', 8), ore('coal', 4), one('white_wool', 8)], 'blue_terracotta', 'Colored terracotta.'],
	['color_glaze', 'Glazing', 'color', ['color_kiln'], [FU, ore('coal', 8), ore('gold', 2), one('blue_terracotta', 2)], 'cyan_glazed_terracotta', 'Shiny glazed terracotta.'],
	['color_powder', 'Concrete Mix', 'color', ['color_mix'], [CT, one('sand', 8), one('gravel', 8), one('white_wool', 2)], 'orange_concrete_powder', 'Colored powder.'],
	['color_concrete', 'Concrete Setting', 'color', ['color_powder'], [CT, one('white_concrete_powder', 4), wet(4)], 'lime_concrete', 'Powder turns into hard concrete.'],
	['color_glass', 'Stained Glass', 'color', ['color_mix'], [CT, one('glass', 16), one('red_wool', 2), one('blue_wool', 2)], 'purple_stained_glass', 'Glass in every color.'],

	['ice_work', 'Ice and Tint', 'ice', ['stone_cut'], [one('glass', 1), wet(8), one('amethyst_block', 2)], 'blue_ice', 'Tinted glass, packed ice and blue ice.'],

	['metal_smelt', 'Smelting', 'metal', ['stone_cut', 'work_tools'], [FU, ore('coal', 8), ore('iron', 8), ore('copper', 8)], 'iron_block', 'Iron, copper and coal blocks. Iron bars.'],
	['metal_precious', 'Precious Metals', 'metal', ['metal_smelt'], [FU, ore('gold', 8), ore('lapis', 6), ore('redstone', 6)], 'gold_block', 'Gold, lapis and redstone blocks.'],
	['metal_gems', 'Gem Cutting', 'metal', ['metal_precious'], [SM, ore('diamond', 4), ore('emerald', 2)], 'diamond_block', 'Diamond and emerald blocks.'],
	['metal_weather', 'Weathering', 'metal', ['metal_smelt'], [FU, one('copper_block', 2), one('moss_block', 8)], 'exposed_copper', 'Copper turns green over time.'],
	['metal_cut', 'Copper Cutting', 'metal', ['metal_smelt'], [SM, one('copper_block', 2), ore('iron', 4)], 'cut_copper', 'Cut, chiseled and grate copper. Copper bulbs.'],
	['metal_aged', 'Aged Copper', 'metal', ['metal_weather', 'metal_cut'], [SM, one('copper_block', 4), one('moss_block', 8), ore('redstone', 4)], 'oxidized_cut_copper', 'Cut every stage of copper.'],
	['metal_netherite', 'Netherite', 'metal', ['metal_gems', 'nether_ore', 'stone_obsidian'], [SM, ore('diamond', 4), one('gold_block', 1), one('obsidian', 2)], 'netherite_block', 'The toughest block of all.'],

	['nether_forge', 'Nether Forge', 'nether', ['metal_smelt'], [FU, anyOf(PIGMENT.red, 4), one('stone', 16), one('gravel', 8)], 'netherrack', 'Netherrack, soul sand and basalt.'],
	['nether_black', 'Blackstone', 'nether', ['nether_forge'], [FU, one('smooth_basalt', 8), ore('coal', 4)], 'polished_blackstone_bricks', 'Blackstone and its bricks.'],
	['nether_brick', 'Nether Bricks', 'nether', ['nether_forge'], [FU, one('netherrack', 16), ore('coal', 4)], 'nether_bricks', 'Nether brick walls.'],
	['nether_fungus', 'Fungus Forest', 'nether', ['nether_forge', 'wood_strip'], [CT, logs(8), one('netherrack', 8), anyOf(PIGMENT.red, 4), ore('lapis', 2)], 'warped_stem', 'Crimson and warped wood, nylium and warts.'],
	['nether_fungus2', 'Warm Glow', 'nether', ['nether_fungus', 'nether_brick'], [FU, one('crimson_stem', 4), one('warped_stem', 4), one('lamp', 1)], 'shroomlight', 'Red nether bricks and shroomlight.'],
	['nether_ore', 'Nether Ores', 'nether', ['nether_brick'], [FU, one('netherrack', 16), ore('gold', 4), one('calcite', 8)], 'magma_block', 'Nether gold, quartz ore and magma.'],

	['end_edge', 'Edge of the World', 'end', ['stone_obsidian'], [one('obsidian', 4), one('amethyst_block', 2), one('sandstone', 8), ore('emerald', 1)], 'purpur_block', 'End stone and purpur.'],

	['light_red', 'Redstone Lamps', 'light', ['metal_precious'], [one('lamp', 2), ore('redstone', 8)], 'redstone_lamp', 'A lamp with a red heart.'],
	['light_frog', 'Froglights', 'light', ['light_red', 'color_mix'], [one('lamp', 4), one('moss_block', 8), one('amethyst_block', 2)], 'pearlescent_froglight', 'Three glowing froglight colors.'],
	['light_sea', 'Sea Lantern', 'light', ['stone_sea', 'light_red'], [one('lamp', 2), one('prismarine_bricks', 4)], 'sea_lantern', 'A glowing blue-white lantern.'],

	['garden_grow', 'Gardening', 'garden', ['wood_strip'], [CT, one('dirt', 16), one('moss_block', 4), anyOf(PIGMENT.yellow, 2)], 'melon', 'Pumpkins, melons, hay and rooted dirt.'],
	['garden_carve', 'Carving', 'garden', ['garden_grow'], [CT, one('pumpkin', 2), one('lamp', 1)], 'jack_o_lantern', 'Carved pumpkins and jack o lanterns.'],
	['garden_bees', 'Beekeeping', 'garden', ['garden_grow', 'wood_bark'], [CT, one('hay_block', 2), planks(6), one('clay', 2)], 'beehive', 'Honeycomb, hives and nests.'],

	['ocean_reef', 'Coral Reef', 'ocean', ['color_mix'], [one('sand', 16), one('moss_block', 4), one('blue_wool', 2), one('pink_wool', 2)], 'brain_coral_block', 'Five colors of living coral.'],
	['ocean_dead', 'Dead Reef', 'ocean', ['ocean_reef'], [one('tube_coral_block', 2), one('gravel', 8)], 'dead_brain_coral_block', 'Gray dead coral.'],
	['ocean_buried', 'Buried Treasure', 'ocean', ['ocean_reef'], [one('sand', 16), one('gravel', 16), one('clay', 4), ore('gold', 2)], 'suspicious_sand', 'Suspicious sand and gravel.'],
	['ocean_sponge', 'Sponges', 'ocean', ['ocean_reef'], [one('sand', 16), one('clay', 8), wet(4)], 'sponge', 'Sponges that soak up water.'],

	['work_tools', 'Workshop Tools', 'work', [], [], 'loom', 'Loom, barrel, smithing table and more.'],
	['work_books', 'Library', 'work', ['work_tools'], [CT, planks(12), leaves(12)], 'bookshelf', 'Bookshelves.'],
	['work_machine', 'Gadget Blocks', 'work', ['work_tools', 'metal_smelt', 'stone_quartz', 'garden_grow'], [SM, ore('iron', 8), ore('redstone', 8)], 'dispenser', 'Dispenser, jukebox, observer and more.'],
	['work_compass', 'Compass Stone', 'work', ['work_machine', 'metal_gems'], [SM, one('iron_block', 1), one('chiseled_stone_bricks', 4)], 'lodestone', 'A stone that points the way.'],
];

// The four that already exist in the game (src/data/research.data.ts). Shown for context, not redesigned.
export const BUILD_EXISTING = [
	['shape_2x4', 'Wide Placing 2x4', 'build', [], 'bricks', 'Place 2x4 blocks. Press T.'],
	['shape_4x4', 'Wide Placing 4x4', 'build', ['shape_2x4'], 'bricks', 'Place 4x4 blocks.'],
	['shape_4x10', 'Wide Placing 4x10', 'build', ['shape_4x4'], 'bricks', 'Place 4x10 blocks.'],
	['shape_10x10', 'Wide Placing 10x10', 'build', ['shape_4x10'], 'bricks', 'Place 10x10 blocks.'],
];
