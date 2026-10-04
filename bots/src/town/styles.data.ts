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
	/** The well's water and the farm channel: a blue block (a real liquid is never placed). */
	water: string;
	/** Market stall awnings. */
	awnings: readonly string[];
}

export const STYLES: readonly TownStyle[] = [
	{
		name: 'plains', foundation: 'cobblestone', frame: 'oak_log', wall: 'oak_planks', floor: 'spruce_planks',
		roofs: ['spruce_planks', 'dark_oak_planks', 'bricks'], roofKind: 'gable', window: 'glass', stone: 'stone_bricks',
		road: 'gravel', plaza: 'cobblestone', post: 'oak_log', light: 'lamp', soil: 'coarse_dirt',
		crops: ['hay_block', 'pumpkin', 'melon', 'oak_leaves'], water: 'blue_stained_glass', awnings: ['red_wool', 'white_wool', 'yellow_wool'],
	},
	{
		name: 'taiga', foundation: 'mossy_cobblestone', frame: 'spruce_log', wall: 'spruce_planks', floor: 'oak_planks',
		roofs: ['dark_oak_planks', 'spruce_planks', 'cobblestone'], roofKind: 'gable', window: 'glass', stone: 'mossy_stone_bricks',
		road: 'gravel', plaza: 'mossy_cobblestone', post: 'spruce_log', light: 'lamp', soil: 'podzol',
		crops: ['pumpkin', 'hay_block', 'spruce_leaves'], water: 'blue_stained_glass', awnings: ['green_wool', 'brown_wool', 'white_wool'],
	},
	{
		name: 'snowy', foundation: 'cobblestone', frame: 'spruce_log', wall: 'spruce_planks', floor: 'spruce_planks',
		roofs: ['snow_block', 'snow_block', 'dark_oak_planks'], roofKind: 'gable', window: 'light_blue_stained_glass', stone: 'stone_bricks',
		road: 'gravel', plaza: 'packed_ice', post: 'spruce_log', light: 'pearlescent_froglight', soil: 'coarse_dirt',
		crops: ['pumpkin', 'hay_block'], water: 'blue_ice', awnings: ['light_blue_wool', 'white_wool', 'blue_wool'],
	},
	{
		name: 'desert', foundation: 'sandstone', frame: 'cut_sandstone', wall: 'smooth_sandstone', floor: 'cut_sandstone',
		roofs: ['cut_sandstone', 'smooth_sandstone'], roofKind: 'flat', window: 'orange_stained_glass', stone: 'cut_sandstone',
		road: 'smooth_sandstone', plaza: 'chiseled_sandstone', post: 'stripped_acacia_log', light: 'ochre_froglight', soil: 'coarse_dirt',
		crops: ['melon', 'hay_block', 'pumpkin'], water: 'blue_stained_glass', awnings: ['orange_wool', 'yellow_wool', 'red_wool'],
	},
	{
		name: 'savanna', foundation: 'cobblestone', frame: 'acacia_log', wall: 'acacia_planks', floor: 'oak_planks',
		roofs: ['orange_terracotta', 'terracotta', 'acacia_planks'], roofKind: 'gable', window: 'glass', stone: 'stone_bricks',
		road: 'gravel', plaza: 'cobblestone', post: 'acacia_log', light: 'lamp', soil: 'coarse_dirt',
		crops: ['hay_block', 'melon', 'acacia_leaves'], water: 'blue_stained_glass', awnings: ['orange_wool', 'yellow_wool', 'lime_wool'],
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
	return [s.foundation, s.frame, s.wall, s.floor, ...s.roofs, s.window, s.stone, s.road, s.plaza, s.post, s.light, s.soil, ...s.crops, s.water, ...s.awnings, ...Object.values(FURNITURE)];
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
