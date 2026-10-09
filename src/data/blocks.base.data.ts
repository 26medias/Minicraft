export type BlockId = number;

export type Face = 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';

export type BlockFaceTextures =
	| { kind: 'uniform'; all: string }
	| { kind: 'top-bottom-side'; top: string; bottom: string; side: string }
	| { kind: 'columnar'; top: string; bottom: string; sides: string }
	| { kind: 'six'; px: string; nx: string; py: string; ny: string; pz: string; nz: string };

export type BlockDef = {
	id: BlockId;
	name: string;
	label: string;
	solid: boolean;
	transparent: boolean;
	// Rendered in the blended translucent pass (stained glass). Implies transparent.
	translucent: boolean;
	// Seconds of continuous mining required to break. 0 for non-mineable (air).
	hardness: number;
	lightLevel: number;  // 0-15, emission
	lightFilter: number;  // 0-15, attenuation for light passing through
	liquid: 'none' | 'water' | 'lava';
	textures: BlockFaceTextures | null;
	group: BlockGroup;
	// Slot kept so BLOCKS[id] stays aligned; never shown, never placeable.
	retired?: true;
	// Present exactly on TNT blocks: blast radius (blocks) and kid-ignited fuse (seconds). Spec §6.
	// `shape` (toys spec §4): what the blast does; absent means 'sphere', today's TNT.
	tnt?: { radius: number; fuse: number; shape?: 'sphere' | 'tunnel' | 'flatten' | 'lake' | 'dome' | 'firework' };
	// Present exactly on the two pads (toys spec §3.1–3.2): what landing on or standing on it does.
	pad?: 'slime' | 'launch';
	// What mining and placing it sounds like (sound spec §2). Absent: resolved by name from
	// SOUND_RULES (block-sounds.data.ts), else 'stone'.
	sound?: BlockSound;
	// A pack block that is one of several ids of a row (mod system spec §3.2): `variantOf` is the row's base name
	// (absent on the base id itself, which is the inventory item); `variant` says which one it is. Facing is
	// 0..3 = N, E, S, W, or null for an empty-only row.
	variantOf?: string;
	variant?: { facing: 0 | 1 | 2 | 3 | null; empty: boolean };
};

export type BlockSound = 'stone' | 'dirt' | 'wood' | 'sand' | 'leaves' | 'glass';

export const AIR: BlockId = 0;

export const BASE_BLOCKS: BlockDef[] = [
	{ id: 0, name: 'air', label: 'Air', solid: false, transparent: true, translucent: false, group: 'basics', hardness: 0,
		lightLevel: 0, lightFilter: 0, liquid: 'none',
		textures: null },
	{ id: 1, name: 'grass_block', label: 'Grass', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 0.3,
		lightLevel: 0, lightFilter: 15, liquid: 'none',
		textures: { kind: 'top-bottom-side', top: 'grass_block_top', bottom: 'dirt', side: 'grass_block_side' } },
	{ id: 2, name: 'dirt', label: 'Dirt', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 0.3,
		lightLevel: 0, lightFilter: 15, liquid: 'none',
		textures: { kind: 'uniform', all: 'dirt' } },
	{ id: 3, name: 'stone', label: 'Stone', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 1.2,
		lightLevel: 0, lightFilter: 15, liquid: 'none',
		textures: { kind: 'uniform', all: 'stone' } },
	{ id: 4, name: 'cobblestone', label: 'Cobblestone', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 1.2,
		lightLevel: 0, lightFilter: 15, liquid: 'none',
		textures: { kind: 'uniform', all: 'cobblestone' } },
	{ id: 5, name: 'sand', label: 'Sand', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 0.3,
		lightLevel: 0, lightFilter: 15, liquid: 'none',
		textures: { kind: 'uniform', all: 'sand' } },
	{ id: 6, name: 'oak_planks', label: 'Oak Planks', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 0.8,
		lightLevel: 0, lightFilter: 15, liquid: 'none',
		textures: { kind: 'uniform', all: 'oak_planks' } },
	{ id: 7, name: 'oak_log', label: 'Oak Log', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 0.8,
		lightLevel: 0, lightFilter: 15, liquid: 'none',
		textures: { kind: 'columnar', top: 'oak_log_top', bottom: 'oak_log_top', sides: 'oak_log' } },
	{ id: 8, name: 'glass', label: 'Glass', solid: true, transparent: true, translucent: true, group: 'basics', hardness: 0.2,
		lightLevel: 0, lightFilter: 0, liquid: 'none',
		textures: { kind: 'uniform', all: 'glass' } },
	{ id: 9, name: 'white_wool', label: 'White Wool', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 0.5,
		lightLevel: 0, lightFilter: 15, liquid: 'none',
		textures: { kind: 'uniform', all: 'white_wool' } },
	{ id: 10, name: 'red_wool', label: 'Red Wool', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 0.5,
		lightLevel: 0, lightFilter: 15, liquid: 'none',
		textures: { kind: 'uniform', all: 'red_wool' } },
	{ id: 11, name: 'blue_wool', label: 'Blue Wool', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 0.5,
		lightLevel: 0, lightFilter: 15, liquid: 'none',
		textures: { kind: 'uniform', all: 'blue_wool' } },
	{ id: 12, name: 'green_wool', label: 'Green Wool', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 0.5,
		lightLevel: 0, lightFilter: 15, liquid: 'none',
		textures: { kind: 'uniform', all: 'green_wool' } },
	{ id: 13, name: 'yellow_wool', label: 'Yellow Wool', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 0.5,
		lightLevel: 0, lightFilter: 15, liquid: 'none',
		textures: { kind: 'uniform', all: 'yellow_wool' } },
	{ id: 14, name: 'black_wool', label: 'Black Wool', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 0.5,
		lightLevel: 0, lightFilter: 15, liquid: 'none',
		textures: { kind: 'uniform', all: 'black_wool' } },
	{ id: 15, name: 'tnt', label: 'TNT', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 0.5,
		lightLevel: 0, lightFilter: 15, liquid: 'none', tnt: { radius: 3, fuse: 2.5 },
		textures: { kind: 'top-bottom-side', top: 'tnt_top', bottom: 'tnt_bottom', side: 'tnt_side' } },
	{ id: 16, name: 'lamp', label: 'Lamp', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 0.3,
		lightLevel: 15, lightFilter: 15, liquid: 'none',
		textures: { kind: 'uniform', all: 'glowstone' } },
	{ id: 17, name: 'water', label: 'Water', solid: false, transparent: true, translucent: false, group: 'basics', hardness: 0,
		lightLevel: 0, lightFilter: 2, liquid: 'water',
		textures: { kind: 'uniform', all: 'water_still' } },
	{ id: 18, name: 'lava', label: 'Lava', solid: false, transparent: true, translucent: false, group: 'basics', hardness: 0,
		lightLevel: 12, lightFilter: 3, liquid: 'lava',
		textures: { kind: 'uniform', all: 'lava_still' } },
	{ id: 19, name: 'obsidian', label: 'Obsidian', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 1.2,
		lightLevel: 0, lightFilter: 15, liquid: 'none',
		textures: { kind: 'uniform', all: 'obsidian' } },
];

export type BlockGroup =
	| 'basics' | 'wood' | 'stone' | 'earth' | 'sand' | 'ore' | 'metal' | 'wool'
	| 'concrete' | 'terracotta' | 'glazed' | 'glass' | 'light' | 'nether' | 'end'
	| 'deepslate' | 'coral' | 'utility' | 'other';

/** Inventory display order. */
export const GROUP_ORDER: BlockGroup[] = [
	'basics', 'wood', 'stone', 'earth', 'sand', 'ore', 'metal', 'wool', 'concrete',
	'terracotta', 'glazed', 'glass', 'light', 'nether', 'end', 'deepslate', 'coral',
	'utility', 'other',
];

/** First id the generator may assign. A constant, never BASE_BLOCKS.length. */
export const GENERATED_ID_START = 20;
export const HOTBAR_SIZE = 9;

/** What a new world starts with. Names must exist in BASE_BLOCKS. */
export const DEFAULT_HOTBAR: BlockId[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];
