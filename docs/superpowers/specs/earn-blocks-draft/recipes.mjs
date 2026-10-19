// Earn-every-block design: recipe rows. One source of truth for the artifacts and the validator.
// Row: { out, n, needs:[{any:[names], n}], rs: research id | null (start), alt?: true (extra way to make a mined block) }

export const ore = (x, n) => ({ any: [`${x}_ore`, `deepslate_${x}_ore`], n });
export const one = (b, n) => ({ any: [b], n });
export const anyOf = (list, n) => ({ any: list, n });

export const NAT = ['oak', 'birch', 'spruce', 'acacia', 'cherry'];
export const GRAFT = ['dark_oak', 'jungle', 'mangrove', 'pale_oak'];
export const LOGS = NAT.map((s) => `${s}_log`);
export const LEAVES = NAT.map((s) => `${s}_leaves`);
export const PLANKS = NAT.map((s) => `${s}_planks`);
export const STRIPPED = NAT.map((s) => `stripped_${s}_log`);
export const WET = ['ice', 'snow_block'];

export const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
// Mined pigment blocks, common ones first. Used to dye white wool.
export const PIGMENT = {
	white: ['snow_block', 'calcite'],
	red: ['granite', 'red_terracotta', 'redstone_ore', 'deepslate_redstone_ore', 'red_sand'],
	yellow: ['sand', 'yellow_terracotta', 'gold_ore', 'deepslate_gold_ore'],
	blue: ['lapis_ore', 'deepslate_lapis_ore'],
	black: ['coal_ore', 'deepslate_coal_ore'],
	green: ['moss_block', 'oak_leaves', 'spruce_leaves', 'birch_leaves'],
	brown: ['dirt', 'coarse_dirt', 'podzol', 'brown_terracotta'],
};
export const MIX = {
	orange: ['red', 'yellow'], lime: ['green', 'white'], pink: ['red', 'white'], gray: ['black', 'white'], light_gray: ['gray', 'white'],
	light_blue: ['blue', 'white'], cyan: ['blue', 'green'], purple: ['blue', 'red'], magenta: ['purple', 'pink'],
};
const wool = (c, n) => one(`${c}_wool`, n);

export function buildRecipes() {
	const R = [];
	const add = (out, n, needs, rs, extra = {}) => R.push({ out, n, needs, rs, ...extra });

	// ---------- START (no research) ----------
	add('cobblestone', 2, [one('stone', 1)], null);
	for (const s of NAT) add(`${s}_planks`, 4, [anyOf(LOGS, 1)], null);
	add('crafting_table', 1, [anyOf(PLANKS, 4)], null);
	add('furnace', 1, [one('cobblestone', 8)], null);
	add('glass', 4, [one('sand', 4), ore('coal', 1)], null);
	add('lamp', 2, [one('glass', 2), ore('coal', 1)], null);

	// ---------- WOOD ----------
	for (const s of NAT) add(`stripped_${s}_log`, 1, [anyOf(LOGS, 1)], 'wood_strip');
	for (const s of NAT) add(`${s}_wood`, 3, [anyOf(LOGS, 4)], 'wood_bark');
	for (const s of NAT) add(`stripped_${s}_wood`, 3, [anyOf(STRIPPED, 4)], 'wood_bark');
	const SIGN = { dark_oak: [ore('coal', 1)], jungle: [one('moss_block', 1)], mangrove: [one('clay', 1)], pale_oak: [one('snow_block', 1)] };
	for (const g of GRAFT) add(`${g}_log`, 4, [anyOf(LOGS, 4), ...SIGN[g]], 'wood_graft');
	for (const g of GRAFT) add(`${g}_planks`, 4, [one(`${g}_log`, 1)], 'wood_graft');
	for (const g of GRAFT) {
		add(`stripped_${g}_log`, 1, [one(`${g}_log`, 1)], 'wood_rare');
		add(`${g}_wood`, 3, [one(`${g}_log`, 4)], 'wood_rare');
		add(`stripped_${g}_wood`, 3, [one(`stripped_${g}_log`, 4)], 'wood_rare');
	}
	for (const g of GRAFT) add(`${g}_leaves`, 4, [anyOf(LEAVES, 4), one(`${g}_log`, 1)], 'wood_leaves');
	add('azalea_leaves', 4, [anyOf(LEAVES, 4), one('moss_block', 1)], 'wood_leaves');
	add('flowering_azalea_leaves', 4, [one('azalea_leaves', 4), anyOf(PIGMENT.red, 1)], 'wood_leaves');
	add('bamboo_block', 4, [one('jungle_log', 4)], 'wood_bamboo');
	add('stripped_bamboo_block', 1, [one('bamboo_block', 1)], 'wood_bamboo');
	add('bamboo_planks', 2, [one('bamboo_block', 1)], 'wood_bamboo');
	add('bamboo_mosaic', 4, [one('bamboo_planks', 4)], 'wood_bamboo');

	// ---------- STONE ----------
	add('stone_bricks', 4, [one('stone', 4)], 'stone_cut');
	add('cracked_stone_bricks', 4, [one('stone_bricks', 4), one('gravel', 1)], 'stone_cut');
	add('mossy_stone_bricks', 4, [one('stone_bricks', 4), one('moss_block', 1)], 'stone_cut');
	add('chiseled_stone_bricks', 2, [one('stone_bricks', 4)], 'stone_cut');
	add('mossy_cobblestone', 4, [one('cobblestone', 4), one('moss_block', 1)], 'stone_cut');
	add('smooth_stone', 4, [one('stone', 4), ore('coal', 1)], 'stone_cut');
	add('bone_block', 2, [one('calcite', 4)], 'stone_cut');
	for (const s of ['granite', 'diorite', 'andesite']) add(`polished_${s}`, 4, [one(s, 4)], 'stone_polish');
	add('bricks', 4, [one('clay', 4), one('stone', 2)], 'stone_kiln');
	add('mud', 2, [one('dirt', 2), one('clay', 1)], 'stone_mud');
	add('packed_mud', 4, [one('mud', 4), one('sand', 1)], 'stone_mud');
	add('mud_bricks', 4, [one('packed_mud', 4)], 'stone_mud');
	add('muddy_mangrove_roots', 2, [one('mud', 2), one('mangrove_log', 1)], 'stone_mud');
	add('cut_sandstone', 4, [one('sandstone', 4)], 'stone_sand');
	add('chiseled_sandstone', 2, [one('sandstone', 4)], 'stone_sand');
	add('smooth_sandstone', 4, [one('sandstone', 4), ore('coal', 1)], 'stone_sand');
	add('red_sandstone', 4, [one('red_sand', 4)], 'stone_sand');
	add('red_sand', 4, [one('sand', 4), anyOf(PIGMENT.red.filter((x) => x !== 'red_sand'), 1)], 'stone_sand', { alt: true });
	add('cut_red_sandstone', 4, [one('red_sandstone', 4)], 'stone_sand');
	add('chiseled_red_sandstone', 2, [one('red_sandstone', 4)], 'stone_sand');
	add('smooth_red_sandstone', 4, [one('red_sandstone', 4), ore('coal', 1)], 'stone_sand');
	add('quartz_block', 4, [one('calcite', 4), one('diorite', 2)], 'stone_quartz');
	add('quartz_bricks', 4, [one('quartz_block', 4)], 'stone_quartz');
	add('quartz_pillar', 2, [one('quartz_block', 2)], 'stone_quartz');
	add('chiseled_quartz_block', 2, [one('quartz_block', 2)], 'stone_quartz');
	add('smooth_quartz', 4, [one('quartz_block', 4), ore('coal', 1)], 'stone_quartz');
	add('prismarine', 4, [one('tuff', 4), one('moss_block', 1), ore('lapis', 1)], 'stone_sea');
	add('prismarine_bricks', 4, [one('prismarine', 4)], 'stone_sea');
	add('dark_prismarine', 4, [one('prismarine', 4), ore('coal', 1)], 'stone_sea');
	add('resin_block', 4, [wool('orange', 2), one('clay', 4)], 'stone_resin');
	add('resin_bricks', 4, [one('resin_block', 4)], 'stone_resin');
	add('chiseled_resin_bricks', 2, [one('resin_bricks', 4)], 'stone_resin');
	add('cobbled_deepslate', 2, [one('deepslate', 1)], 'stone_deep');
	add('polished_deepslate', 4, [one('cobbled_deepslate', 4)], 'stone_deep');
	add('deepslate_bricks', 4, [one('polished_deepslate', 4)], 'stone_deep');
	add('deepslate_tiles', 4, [one('deepslate_bricks', 4)], 'stone_deep');
	add('cracked_deepslate_bricks', 4, [one('deepslate_bricks', 4), one('gravel', 1)], 'stone_deep');
	add('cracked_deepslate_tiles', 4, [one('deepslate_tiles', 4), one('gravel', 1)], 'stone_deep');
	add('chiseled_deepslate', 2, [one('deepslate_bricks', 4)], 'stone_deep');
	add('polished_tuff', 4, [one('tuff', 4)], 'stone_tuff');
	add('tuff_bricks', 4, [one('polished_tuff', 4)], 'stone_tuff');
	add('chiseled_tuff', 2, [one('tuff', 4)], 'stone_tuff');
	add('chiseled_tuff_bricks', 2, [one('tuff_bricks', 4)], 'stone_tuff');
	add('obsidian', 2, [one('deepslate', 4), anyOf(WET, 2)], 'stone_obsidian');
	add('crying_obsidian', 2, [one('obsidian', 2), ore('lapis', 1)], 'stone_obsidian');
	add('sculk', 4, [one('deepslate', 4), ore('coal', 2)], 'stone_sculk');
	add('sculk_catalyst', 1, [one('sculk', 4), one('amethyst_block', 1)], 'stone_sculk');
	add('creaking_heart', 1, [one('pale_oak_log', 4), one('sculk', 2)], 'stone_sculk');

	// ---------- COLORS ----------
	add('white_wool', 4, [anyOf(LEAVES, 4), anyOf(PIGMENT.white, 1)], 'color_weave');
	for (const c of ['red', 'yellow', 'blue', 'black', 'green', 'brown']) add(`${c}_wool`, 4, [wool('white', 4), anyOf(PIGMENT[c], 1)], 'color_weave');
	for (const [c, [a, b]] of Object.entries(MIX)) add(`${c}_wool`, 4, [wool(a, 2), wool(b, 2)], 'color_mix');
	add('terracotta', 4, [one('clay', 4), ore('coal', 1)], 'color_kiln', { alt: true });
	for (const c of COLORS) add(`${c}_terracotta`, 8, [one('terracotta', 8), wool(c, 1)], 'color_kiln', ['orange', 'yellow', 'white', 'red', 'brown', 'light_gray'].includes(c) ? { alt: true } : {});
	for (const c of COLORS) add(`${c}_glazed_terracotta`, 2, [one(`${c}_terracotta`, 2), ore('coal', 1)], 'color_glaze');
	for (const c of COLORS) add(`${c}_concrete_powder`, 8, [one('sand', 4), one('gravel', 4), wool(c, 1)], 'color_powder');
	for (const c of COLORS) add(`${c}_concrete`, 4, [one(`${c}_concrete_powder`, 4), anyOf(WET, 1)], 'color_concrete');
	for (const c of COLORS) add(`${c}_stained_glass`, 8, [one('glass', 8), wool(c, 1)], 'color_glass');

	// ---------- GLASS AND ICE ----------
	add('tinted_glass', 2, [one('glass', 2), one('amethyst_block', 1)], 'ice_work');
	add('packed_ice', 2, [anyOf(WET, 4)], 'ice_work');
	add('blue_ice', 2, [one('packed_ice', 4)], 'ice_work');

	// ---------- METAL ----------
	add('coal_block', 1, [ore('coal', 6)], 'metal_smelt');
	add('iron_block', 1, [ore('iron', 6)], 'metal_smelt');
	add('copper_block', 1, [ore('copper', 6)], 'metal_smelt');
	add('raw_iron_block', 1, [ore('iron', 4)], 'metal_smelt');
	add('raw_copper_block', 1, [ore('copper', 4)], 'metal_smelt');
	add('iron_bars', 6, [ore('iron', 3)], 'metal_smelt');
	add('gold_block', 1, [ore('gold', 6)], 'metal_precious');
	add('raw_gold_block', 1, [ore('gold', 4)], 'metal_precious');
	add('lapis_block', 1, [ore('lapis', 6)], 'metal_precious');
	add('redstone_block', 1, [ore('redstone', 6)], 'metal_precious');
	add('diamond_block', 1, [ore('diamond', 9)], 'metal_gems');
	add('emerald_block', 1, [ore('emerald', 6)], 'metal_gems');
	const STATE = [{ p: '', base: 'copper_block' }, { p: 'exposed_', base: 'exposed_copper' }, { p: 'weathered_', base: 'weathered_copper' }, { p: 'oxidized_', base: 'oxidized_copper' }];
	STATE.forEach((st, i) => {
		if (i > 0) add(st.base, 2, [one(STATE[i - 1].base, 2), one('moss_block', 1)], 'metal_weather');
	});
	STATE.forEach((st, i) => {
		const cut = `${st.p}cut_copper`, chi = `${st.p}chiseled_copper`, gr = `${st.p}copper_grate`, bu = `${st.p}copper_bulb`;
		const rs = i === 0 ? 'metal_cut' : 'metal_aged';
		add(cut, 4, [one(st.base, 1)], rs);
		add(chi, 2, [one(cut, 2)], rs);
		add(gr, 4, [one(st.base, 2)], rs);
		add(bu, 4, [one(st.base, 2), ore('redstone', 1)], rs);
	});

	// ---------- NETHER ----------
	add('netherrack', 4, [one('stone', 4), one('gravel', 2), anyOf(PIGMENT.red, 1)], 'nether_forge');
	add('soul_sand', 4, [one('sand', 4), ore('coal', 1)], 'nether_forge');
	add('soul_soil', 4, [one('dirt', 4), ore('coal', 1)], 'nether_forge');
	add('basalt', 4, [one('smooth_basalt', 4)], 'nether_forge');
	add('polished_basalt', 4, [one('basalt', 4)], 'nether_forge');
	add('blackstone', 4, [one('basalt', 4), ore('coal', 1)], 'nether_black');
	add('polished_blackstone', 4, [one('blackstone', 4)], 'nether_black');
	add('polished_blackstone_bricks', 4, [one('polished_blackstone', 4)], 'nether_black');
	add('cracked_polished_blackstone_bricks', 4, [one('polished_blackstone_bricks', 4), one('gravel', 1)], 'nether_black');
	add('chiseled_polished_blackstone', 2, [one('polished_blackstone_bricks', 4)], 'nether_black');
	add('gilded_blackstone', 4, [one('blackstone', 4), ore('gold', 1)], 'nether_black');
	add('nether_bricks', 4, [one('netherrack', 4), ore('coal', 1)], 'nether_brick');
	add('cracked_nether_bricks', 4, [one('nether_bricks', 4), one('gravel', 1)], 'nether_brick');
	add('chiseled_nether_bricks', 2, [one('nether_bricks', 4)], 'nether_brick');
	add('crimson_stem', 4, [anyOf(LOGS, 4), anyOf(PIGMENT.red, 1)], 'nether_fungus');
	add('warped_stem', 4, [anyOf(LOGS, 4), ore('lapis', 1)], 'nether_fungus');
	for (const k of ['crimson', 'warped']) {
		add(`${k}_planks`, 4, [one(`${k}_stem`, 1)], 'nether_fungus');
		add(`stripped_${k}_stem`, 1, [one(`${k}_stem`, 1)], 'nether_fungus');
		add(`${k}_hyphae`, 3, [one(`${k}_stem`, 4)], 'nether_fungus');
		add(`stripped_${k}_hyphae`, 3, [one(`stripped_${k}_stem`, 4)], 'nether_fungus');
		add(`${k}_nylium`, 4, [one('netherrack', 4), one(`${k}_stem`, 1)], 'nether_fungus');
	}
	add('nether_wart_block', 4, [one('crimson_stem', 2), one('netherrack', 2)], 'nether_fungus');
	add('warped_wart_block', 4, [one('warped_stem', 2), one('netherrack', 2)], 'nether_fungus');
	add('red_nether_bricks', 4, [one('nether_bricks', 2), one('nether_wart_block', 2)], 'nether_fungus2');
	add('shroomlight', 2, [one('nether_wart_block', 4), one('lamp', 1)], 'nether_fungus2');
	add('nether_gold_ore', 4, [one('netherrack', 4), ore('gold', 1)], 'nether_ore');
	add('nether_quartz_ore', 4, [one('netherrack', 4), one('calcite', 2)], 'nether_ore');
	add('magma_block', 4, [one('netherrack', 4), ore('coal', 1), anyOf(PIGMENT.red, 1)], 'nether_ore');
	add('ancient_debris', 1, [one('netherrack', 8), ore('diamond', 1), one('obsidian', 1)], 'metal_netherite');
	add('netherite_block', 1, [one('ancient_debris', 4), one('gold_block', 4)], 'metal_netherite');

	// ---------- END ----------
	add('end_stone', 4, [one('sandstone', 4), anyOf(PIGMENT.yellow, 1)], 'end_edge');
	add('end_stone_bricks', 4, [one('end_stone', 4)], 'end_edge');
	add('purpur_block', 4, [one('end_stone', 4), one('amethyst_block', 1)], 'end_edge');
	add('purpur_pillar', 2, [one('purpur_block', 2)], 'end_edge');

	// ---------- LIGHT ----------
	add('redstone_lamp', 1, [one('lamp', 1), ore('redstone', 2)], 'light_red');
	add('ochre_froglight', 2, [one('lamp', 2), anyOf(PIGMENT.yellow, 2)], 'light_frog');
	add('verdant_froglight', 2, [one('lamp', 2), one('moss_block', 2)], 'light_frog');
	add('pearlescent_froglight', 2, [one('lamp', 2), one('amethyst_block', 1), wool('pink', 1)], 'light_frog');
	add('sea_lantern', 2, [one('prismarine_bricks', 2), one('lamp', 2)], 'light_sea');
	add('jack_o_lantern', 1, [one('carved_pumpkin', 1), one('lamp', 1)], 'garden_carve');

	// ---------- GARDEN ----------
	add('pumpkin', 2, [one('dirt', 4), anyOf(PIGMENT.yellow, 1)], 'garden_grow');
	add('melon', 2, [one('dirt', 4), anyOf(PIGMENT.green, 1)], 'garden_grow');
	add('hay_block', 2, [one('dirt', 4), anyOf(PIGMENT.yellow, 2)], 'garden_grow');
	add('rooted_dirt', 4, [one('dirt', 4), anyOf(LOGS, 1)], 'garden_grow');
	add('mycelium', 4, [one('dirt', 4), one('amethyst_block', 1)], 'garden_grow');
	add('pale_moss_block', 4, [one('moss_block', 4), one('snow_block', 1)], 'garden_grow');
	add('carved_pumpkin', 1, [one('pumpkin', 1)], 'garden_carve');
	add('dried_kelp_block', 2, [one('moss_block', 4), one('sand', 1)], 'garden_carve');
	add('honeycomb_block', 2, [one('hay_block', 2), one('clay', 1)], 'garden_bees');
	add('beehive', 1, [anyOf(PLANKS, 6), one('honeycomb_block', 3)], 'garden_bees');
	add('bee_nest', 1, [one('beehive', 1), one('honeycomb_block', 1)], 'garden_bees');
	add('sponge', 2, [one('sand', 4), one('clay', 2)], 'ocean_sponge');
	add('wet_sponge', 1, [one('sponge', 1), anyOf(WET, 1)], 'ocean_sponge');

	// ---------- OCEAN ----------
	const CORAL = { tube: 'blue', brain: 'pink', bubble: 'purple', fire: 'red', horn: 'yellow' };
	for (const [k, c] of Object.entries(CORAL)) add(`${k}_coral_block`, 4, [one('sand', 4), wool(c, 1), one('moss_block', 1)], 'ocean_reef');
	for (const k of Object.keys(CORAL)) add(`dead_${k}_coral_block`, 4, [one(`${k}_coral_block`, 4), one('gravel', 1)], 'ocean_dead');
	add('suspicious_sand', 4, [one('sand', 4), one('clay', 1)], 'ocean_buried');
	add('suspicious_gravel', 4, [one('gravel', 4), one('clay', 1)], 'ocean_buried');

	// ---------- WORKSHOP ----------
	add('loom', 1, [anyOf(PLANKS, 2), anyOf(LEAVES, 4)], 'work_tools');
	add('barrel', 1, [anyOf(PLANKS, 4), anyOf(LOGS, 2)], 'work_tools');
	add('cartography_table', 1, [anyOf(PLANKS, 4), anyOf(LEAVES, 4)], 'work_tools');
	add('fletching_table', 1, [anyOf(PLANKS, 4), one('gravel', 2)], 'work_tools');
	add('smithing_table', 1, [anyOf(PLANKS, 4), ore('iron', 2)], 'work_tools');
	add('bookshelf', 1, [anyOf(PLANKS, 6), anyOf(LEAVES, 6)], 'work_books');
	add('smoker', 1, [one('furnace', 1), anyOf(LOGS, 4)], 'work_machine');
	add('blast_furnace', 1, [one('furnace', 1), ore('iron', 5), one('smooth_stone', 3)], 'work_machine');
	add('dropper', 1, [one('cobblestone', 7), ore('redstone', 1)], 'work_machine');
	add('dispenser', 1, [one('dropper', 1), anyOf(PLANKS, 2)], 'work_machine');
	add('observer', 1, [one('cobblestone', 6), ore('redstone', 2), one('quartz_block', 1)], 'work_machine');
	add('note_block', 1, [anyOf(PLANKS, 8), ore('redstone', 1)], 'work_machine');
	add('jukebox', 1, [anyOf(PLANKS, 8), ore('diamond', 1)], 'work_machine');
	add('target', 1, [ore('redstone', 4), one('hay_block', 1)], 'work_machine');
	add('crafter', 1, [ore('iron', 4), ore('redstone', 3), one('crafting_table', 1), one('dropper', 1)], 'work_machine');
	add('lodestone', 1, [one('chiseled_stone_bricks', 8), one('iron_block', 1)], 'work_compass');
	return R;
}
