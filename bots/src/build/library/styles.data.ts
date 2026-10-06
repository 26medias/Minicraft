/**
 * The town styles, one per kind of land, as Minecraft picks a village's look from its biome: plains (oak and
 * cobblestone), taiga (spruce, mossy stone), snowy (spruce with snow roofs), desert (sandstone, flat roofs) and
 * savanna (acacia with terracotta roofs). Real catalog names only (checked against blockNames() in the test and at
 * startup); never a liquid, TNT, or anything that falls.
 */

export type RoofKind = 'gable' | 'flat';

export interface TownStyle {
	name: string;
	/** Foundations, the well, the blacksmith. */
	foundation: string;
	/** Corner posts and beams. */
	frame: string;
	wall: string;
	/** House floors. */
	floor: string;
	/** Roof blocks, one picked per building for variety. */
	roofs: readonly string[];
	roofKind: RoofKind;
	window: string;
	/** The church and the blacksmith. */
	stone: string;
	/** Streets (replacing the ground's top block) and the plaza. */
	road: string;
	plaza: string;
	post: string;
	light: string;
	/** Farm soil and the crops on it. */
	soil: string;
	crops: readonly string[];
	/** The well's water, the farm channel, pools and fountains: real water, always walled in (the engine checks). */
	water: string;
	/** Market stall awnings. */
	awnings: readonly string[];
	/** Bridges (library/bridges.ts), full blocks only: the deck, the railing along its edges, the pier legs, the arches, the cables and hangers, the suspension towers. */
	deck: string;
	rail: string;
	pier: string;
	arch: string;
	cable: string;
	tower: string;
}

/** What the road builder needs of a style: the road surface, a foundation, the lamp (a post and a light) and the bridge slots. Every TownStyle satisfies it. */
export type RoadStyle = Pick<TownStyle, 'name' | 'foundation' | 'road' | 'post' | 'light' | 'deck' | 'rail' | 'pier' | 'arch' | 'cable' | 'tower'>;

/** The six bridge slots of a style, in one list (the style tests walk it). */
export const BRIDGE_SLOTS = ['deck', 'rail', 'pier', 'arch', 'cable', 'tower'] as const;

export const STYLES: readonly TownStyle[] = [
	{
		name: 'plains', foundation: 'cobblestone', frame: 'oak_log', wall: 'oak_planks', floor: 'spruce_planks',
		roofs: ['spruce_planks', 'dark_oak_planks', 'bricks'], roofKind: 'gable', window: 'glass', stone: 'stone_bricks',
		road: 'gravel', plaza: 'cobblestone', post: 'oak_log', light: 'lamp', soil: 'coarse_dirt',
		crops: ['hay_block', 'pumpkin', 'melon', 'oak_leaves'], water: 'water', awnings: ['red_wool', 'white_wool', 'yellow_wool'],
		deck: 'oak_planks', rail: 'spruce_planks', pier: 'oak_log', arch: 'stone_bricks', cable: 'iron_bars', tower: 'stone_bricks',
	},
	{
		name: 'taiga', foundation: 'mossy_cobblestone', frame: 'spruce_log', wall: 'spruce_planks', floor: 'oak_planks',
		roofs: ['dark_oak_planks', 'spruce_planks', 'cobblestone'], roofKind: 'gable', window: 'glass', stone: 'mossy_stone_bricks',
		road: 'gravel', plaza: 'mossy_cobblestone', post: 'spruce_log', light: 'lamp', soil: 'podzol',
		crops: ['pumpkin', 'hay_block', 'spruce_leaves'], water: 'water', awnings: ['green_wool', 'brown_wool', 'white_wool'],
		deck: 'spruce_planks', rail: 'dark_oak_planks', pier: 'spruce_log', arch: 'mossy_stone_bricks', cable: 'iron_bars', tower: 'mossy_stone_bricks',
	},
	{
		name: 'snowy', foundation: 'cobblestone', frame: 'spruce_log', wall: 'spruce_planks', floor: 'spruce_planks',
		roofs: ['snow_block', 'snow_block', 'dark_oak_planks'], roofKind: 'gable', window: 'light_blue_stained_glass', stone: 'stone_bricks',
		road: 'gravel', plaza: 'packed_ice', post: 'spruce_log', light: 'pearlescent_froglight', soil: 'coarse_dirt',
		crops: ['pumpkin', 'hay_block'], water: 'water', awnings: ['light_blue_wool', 'white_wool', 'blue_wool'],
		deck: 'spruce_planks', rail: 'iron_bars', pier: 'spruce_log', arch: 'stone_bricks', cable: 'iron_bars', tower: 'stone_bricks',
	},
	{
		name: 'desert', foundation: 'sandstone', frame: 'cut_sandstone', wall: 'smooth_sandstone', floor: 'cut_sandstone',
		roofs: ['cut_sandstone', 'smooth_sandstone'], roofKind: 'flat', window: 'orange_stained_glass', stone: 'cut_sandstone',
		road: 'smooth_sandstone', plaza: 'chiseled_sandstone', post: 'stripped_acacia_log', light: 'ochre_froglight', soil: 'coarse_dirt',
		crops: ['melon', 'hay_block', 'pumpkin'], water: 'water', awnings: ['orange_wool', 'yellow_wool', 'red_wool'],
		deck: 'cut_sandstone', rail: 'smooth_sandstone', pier: 'sandstone', arch: 'cut_sandstone', cable: 'iron_bars', tower: 'cut_sandstone',
	},
	{
		name: 'savanna', foundation: 'cobblestone', frame: 'acacia_log', wall: 'acacia_planks', floor: 'oak_planks',
		roofs: ['orange_terracotta', 'terracotta', 'acacia_planks'], roofKind: 'gable', window: 'glass', stone: 'stone_bricks',
		road: 'gravel', plaza: 'cobblestone', post: 'acacia_log', light: 'lamp', soil: 'coarse_dirt',
		crops: ['hay_block', 'melon', 'acacia_leaves'], water: 'water', awnings: ['orange_wool', 'yellow_wool', 'lime_wool'],
		deck: 'acacia_planks', rail: 'dark_oak_planks', pier: 'acacia_log', arch: 'stone_bricks', cable: 'iron_bars', tower: 'stone_bricks',
	},
];

/** Furniture and fittings every style shares (all full blocks). */
export const FURNITURE = {
	bedHead: 'white_wool', bedFoot: 'red_wool', table: 'crafting_table', stove: 'furnace', chest: 'barrel', shelf: 'bookshelf',
	anvil: 'iron_block', forge: 'magma_block', blast: 'blast_furnace', smith: 'smithing_table', cartography: 'cartography_table',
	bell: 'gold_block', altar: 'quartz_block', glassA: 'yellow_stained_glass', glassB: 'light_blue_stained_glass', lamp: 'lamp',
	pew: 'spruce_planks', loom: 'loom', hay: 'hay_block',
} as const;

/** Every block name a style (and the shared furniture) uses. */
export function styleBlocks(s: TownStyle): string[] {
	return [s.foundation, s.frame, s.wall, s.floor, ...s.roofs, s.window, s.stone, s.road, s.plaza, s.post, s.light, s.soil, ...s.crops, s.water, ...s.awnings, ...BRIDGE_SLOTS.map((k) => s[k]), ...Object.values(FURNITURE)];
}

/**
 * The style for the land around a town centre, by what grows and lies there (as Minecraft's biomes do): sand →
 * desert, snow → snowy, mostly spruce trees → taiga, mostly acacia → savanna, else plains.
 */
export function styleForLand(counts: Readonly<Record<string, number>>): TownStyle {
	const n = (k: string) => counts[k] ?? 0;
	const by = (name: string) => STYLES.find((s) => s.name === name)!;
	const ground = n('grass_block') + n('sand') + n('snow_block') + n('dirt') + n('red_sand') + n('podzol');
	if (n('sand') + n('red_sand') > ground * 0.4) return by('desert');
	if (n('snow_block') > ground * 0.3) return by('snowy');
	const logs = n('oak_log') + n('spruce_log') + n('acacia_log') + n('birch_log') + n('dark_oak_log') + n('jungle_log') + n('cherry_log');
	if (logs > 0 && n('spruce_log') > logs * 0.5) return by('taiga');
	if (logs > 0 && n('acacia_log') > logs * 0.5) return by('savanna');
	return by('plains');
}

/** A city's look: towers of concrete or stone with glass, asphalt streets with sidewalks and a centre line. */
export interface CityStyle extends TownStyle {
	/** Curtain-wall glass, one picked per tower. */
	glass: readonly string[];
	/** Main walls of towers and offices, one picked per building. */
	concrete: readonly string[];
	/** Columns, floor edges, parapets. */
	trim: string;
	asphalt: string; stripe: string; sidewalk: string;
	/** Apartment brick, one picked per building. */
	brick: readonly string[];
	/** The light on top of an antenna. */
	beacon: string;
	/** Hedges and tree tops in parks and gardens. */
	leaves: string;
}

const cityBase = {
	foundation: 'stone_bricks', frame: 'oak_log', wall: 'white_concrete', floor: 'polished_andesite', roofs: ['dark_oak_planks', 'bricks'],
	roofKind: 'gable' as const, window: 'glass', stone: 'stone_bricks', road: 'gray_concrete', plaza: 'smooth_stone', post: 'iron_block',
	light: 'sea_lantern', soil: 'coarse_dirt', crops: ['oak_leaves'], water: 'water', awnings: ['red_wool', 'white_wool'],
	asphalt: 'gray_concrete', stripe: 'yellow_concrete', sidewalk: 'smooth_stone', beacon: 'redstone_lamp', leaves: 'oak_leaves',
	deck: 'gray_concrete', rail: 'iron_bars', pier: 'stone_bricks', arch: 'stone_bricks', cable: 'iron_bars', tower: 'stone_bricks',
};

export const CITY_STYLES: readonly CityStyle[] = [
	{
		...cityBase, name: 'glass city', glass: ['light_blue_stained_glass', 'cyan_stained_glass', 'glass'],
		concrete: ['white_concrete', 'light_gray_concrete'], trim: 'quartz_block', brick: ['bricks', 'terracotta'],
	},
	{
		...cityBase, name: 'downtown', glass: ['light_blue_stained_glass', 'gray_stained_glass', 'blue_stained_glass'],
		concrete: ['stone_bricks', 'polished_andesite', 'smooth_stone'], trim: 'polished_blackstone', brick: ['bricks', 'red_terracotta'],
		stripe: 'white_concrete', asphalt: 'black_concrete', deck: 'black_concrete', pier: 'polished_andesite', tower: 'polished_andesite',
	},
	{
		...cityBase, name: 'sunny city', glass: ['yellow_stained_glass', 'orange_stained_glass', 'light_blue_stained_glass'],
		concrete: ['smooth_sandstone', 'white_terracotta', 'cut_sandstone'], trim: 'chiseled_quartz_block', brick: ['orange_terracotta', 'bricks'],
		sidewalk: 'cut_sandstone', deck: 'smooth_sandstone', pier: 'cut_sandstone', arch: 'cut_sandstone', tower: 'cut_sandstone',
	},
];

export function cityStyleBlocks(s: CityStyle): string[] {
	return [...styleBlocks(s), ...s.glass, ...s.concrete, s.trim, s.asphalt, s.stripe, s.sidewalk, ...s.brick, s.beacon, s.leaves];
}

/** Oversized estates and Roman monuments use their own palettes and planner families. */
export const MANSION_STYLES: readonly CityStyle[] = [
	{ ...CITY_STYLES[0], name: 'limestone estate', wall: 'smooth_quartz', concrete: ['smooth_quartz', 'quartz_block'],
		floor: 'dark_oak_planks', frame: 'dark_oak_log', roofs: ['deepslate_tiles', 'deepslate_bricks'],
		trim: 'chiseled_quartz_block', awnings: ['red_wool', 'blue_wool', 'green_wool'] },
	{ ...CITY_STYLES[2], name: 'sandstone palace', wall: 'smooth_sandstone', floor: 'polished_granite',
		roofs: ['bricks', 'red_terracotta'], awnings: ['red_wool', 'orange_wool'] },
];

export const ROMAN_STYLES: readonly CityStyle[] = [
	{ ...CITY_STYLES[0], name: 'roman marble', wall: 'smooth_quartz', concrete: ['quartz_block', 'smooth_quartz'],
		trim: 'chiseled_quartz_block', floor: 'polished_diorite', frame: 'dark_oak_planks',
		roofs: ['bricks', 'red_terracotta'], awnings: ['red_wool', 'white_wool'],
		deck: 'polished_diorite', rail: 'quartz_bricks', pier: 'quartz_block', arch: 'quartz_bricks', tower: 'quartz_block' },
	{ ...CITY_STYLES[2], name: 'roman travertine', wall: 'smooth_sandstone', concrete: ['sandstone', 'cut_sandstone'],
		trim: 'chiseled_sandstone', floor: 'polished_andesite', roofs: ['terracotta', 'bricks'],
		awnings: ['red_wool', 'yellow_wool'],
		deck: 'cut_sandstone', rail: 'smooth_sandstone', pier: 'sandstone', arch: 'cut_sandstone', tower: 'cut_sandstone' },
];

/** Style sets by family: a building's `family` names the set its generator draws from (registry.ts). */
export const STYLE_FAMILIES: Readonly<Record<string, readonly TownStyle[]>> = { village: STYLES, city: CITY_STYLES, mansion: MANSION_STYLES, roman: ROMAN_STYLES };

/** Every block a style uses (city styles have more slots). */
export function styleBlocksOf(s: TownStyle): string[] {
	return 'glass' in s ? cityStyleBlocks(s as CityStyle) : styleBlocks(s);
}
