/**
 * Pack format and Mod API types (mod system spec §3.1, §5, §7.1, §7.2). Types and `definePack` only: no
 * `BLOCKS` value is read here, so a pack file can import this module without a cycle (spec §3.1 import order).
 */
import type { BlockSound } from '../data/blocks.base.data';
import type { DerivedTexture } from '../data/atlas-derive';
import type { Ingredient, Recipe } from '../data/recipes.data';

export type PlainTiles = { all: string };
export type EmptyOnlyTiles = { front: string; side: string; top: string; frontEmpty: string; sideEmpty: string; topEmpty: string };
/** `top[n]` / `topEmpty[n]` are indexed by facing 0..3 = N, E, S, W. */
export type FacingTiles = {
	front: string; side: string; top: readonly [n: string, e: string, s: string, w: string];
	frontEmpty: string; sideEmpty: string; topEmpty: readonly [string, string, string, string];
};

export type PackBlock = {
	name: string; label: string; hardness?: number; lightLevel?: number; sound?: BlockSound;
	solid?: boolean; transparent?: boolean; translucent?: boolean; lightFilter?: number;   // default solid, opaque, filter 15 (0 when transparent)
	form: 'plain' | 'empty-only' | 'facing';
	craftedOnly?: boolean;                                 // default true: needs a count to place
	itemOnly?: boolean;                                    // an inventory item that is never placed (mob drops)
	tiles: PlainTiles | EmptyOnlyTiles | FacingTiles;
};

export type ResearchDef = { id: string; label: string; tier: number; needs: Ingredient[]; requires?: string[]; iconBlock?: string };
/** A pack's recipe: a Recipe whose `tab` is a LOCAL tab id; the engine names the tab `<pack>:<id>`. */
export type PackRecipe = Omit<Recipe, 'tab'> & { tab: string };
export type PackCraftTab = { id: string; title: string; iconBlock: string };

export type PackDef = {
	name: string;                                          // ^[a-z0-9_-]{1,32}$
	label: string; blurb: string;                          // short, plain words for the Mods panel
	idRange: readonly [number, number];
	/** name -> first id of the row (ids.json, append-only). The pack module imports its own ids.json and passes it here. */
	ids: Readonly<Record<string, number>>;
	usesTreasure?: boolean;
	blocks: readonly PackBlock[];
	derivedTextures: Readonly<Record<string, DerivedTexture>>;   // tile name -> row (the DERIVED_TEXTURES row type)
	research: readonly ResearchDef[];
	recipes: readonly PackRecipe[];
	craftTabs: readonly PackCraftTab[];                    // local ids; engine names them `<pack>:<id>`
	trackedBlocks?: readonly string[];                     // base names of rows the engine indexes (must exist)
	rules?: () => ModRules;
};

export const PACK_NAME_PATTERN = /^[a-z0-9_-]{1,32}$/;

/** Freezes plain objects and arrays all the way down. Functions (`rules`) are left alone. */
function deepFreeze<T>(v: T): T {
	if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
		Object.freeze(v);
		for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
	}
	return v;
}

function must(ok: boolean, pack: string, what: string): void {
	if (!ok) throw new TypeError(`definePack(${pack}): ${what}`);
}

/**
 * Validates the SHAPE of a pack, fills defaults and freezes it. It is pure: it reads no `BLOCKS` or `BLOCK_BY_NAME`
 * value (so a module whose top level calls it can be dropped by the bundler when unused: every call site is
 * marked as a pure call with an @__PURE__ comment). Rules that need the game's data (ranges, names, tiles) are `src/mods/check.ts`.
 */
export function definePack(def: PackDef): PackDef {
	const n = typeof def?.name === 'string' ? def.name : '?';
	must(typeof def === 'object' && def !== null, n, 'not an object');
	must(typeof def.name === 'string' && PACK_NAME_PATTERN.test(def.name), n, 'name must match ^[a-z0-9_-]{1,32}$');
	must(typeof def.label === 'string' && typeof def.blurb === 'string', n, 'label and blurb must be strings');
	must(Array.isArray(def.idRange) && def.idRange.length === 2 && def.idRange.every((x) => Number.isInteger(x)) && def.idRange[0] <= def.idRange[1], n, 'idRange must be [low, high] integers');
	must(typeof def.ids === 'object' && def.ids !== null, n, 'ids must be the ids.json object');
	must(Array.isArray(def.blocks) && Array.isArray(def.research) && Array.isArray(def.recipes) && Array.isArray(def.craftTabs), n, 'blocks, research, recipes and craftTabs must be arrays');
	must(typeof def.derivedTextures === 'object' && def.derivedTextures !== null, n, 'derivedTextures must be an object');
	for (const b of def.blocks) {
		must(typeof b.name === 'string' && typeof b.label === 'string', n, `block ${String(b.name)} needs a name and a label`);
		must(b.form === 'plain' || b.form === 'empty-only' || b.form === 'facing', n, `block ${b.name}: form must be plain, empty-only or facing`);
		const keys = Object.keys(b.tiles ?? {}).sort().join(',');
		const want = b.form === 'plain' ? 'all' : 'front,frontEmpty,side,sideEmpty,top,topEmpty';
		must(keys === want, n, `block ${b.name}: a ${b.form} block's tiles are {${want}}`);
		if (b.form === 'facing') {
			const t = b.tiles as FacingTiles;
			must(Array.isArray(t.top) && t.top.length === 4 && Array.isArray(t.topEmpty) && t.topEmpty.length === 4, n, `block ${b.name}: top and topEmpty need four tiles (N, E, S, W)`);
		}
	}
	const blocks = def.blocks.map((b) => ({ ...b, craftedOnly: b.craftedOnly ?? true, itemOnly: b.itemOnly ?? false }));
	return deepFreeze({ ...def, usesTreasure: def.usesTreasure ?? false, blocks, trackedBlocks: def.trackedBlocks ?? [] });
}

// ---- Rules and the Mod API (spec §7.1, §7.2). The hosts (S6) implement ModApi; a pack's rules() only calls it. ----

export type EditKind = 'place' | 'mine' | 'replace' | 'rotate' | 'blast' | 'mod' | 'world';
export type BlockEdit =
	| { x: number; y: number; z: number; oldId: number; newId: number; kind: EditKind }
	| { kind: 'overflow' };               // the queue was cut; rescan tracked()
export type ModPlayer = { id: number; key: string; name: string; x: number; y: number; z: number };  // solo id 0; key = the name
export type CraftKind = 'block' | 'pickaxe' | 'research';

export type ModInstance = {
	tick?(dtMs: number): void;
	onBlockEdit?(e: BlockEdit): void;
	onTracked?(e: { x: number; y: number; z: number; id: number; added: boolean }): void;   // a position enters or leaves the set
	onCraft?(e: { playerId: number; recipeId: string; kind: CraftKind }): void;
	onJoin?(p: ModPlayer): void;       // solo: once at init for me()
	onLeave?(p: ModPlayer): void;
	dispose?(): void;                  // the host also clears this mod's HUD line, bar and merge-toasts
};
export type ModRules = { init(api: ModApi): ModInstance };

export type Cell = { x: number; y: number; z: number };
export interface ModApi {
	// Reads. A cell in an unloaded chunk reads -1 and is never generated.
	block(x: number, y: number, z: number): number;
	isLoaded(x: number, z: number): boolean;
	isSolid(x: number, y: number, z: number): boolean;
	surfaceY(x: number, z: number): number;
	blockInfo(id: number): { name: string; hardness: number; solid: boolean; liquid: 'none' | 'water' | 'lava'; transparent: boolean };
	name(id: number): string;
	idOf(name: string): number;
	readonly height: number;
	/** Wrapped east-west delta; positions are canonical, never use |dx| on raw x. */
	dx(ax: number, bx: number): number;
	canonX(x: number): number;
	// Variants
	variant(id: number): { base: number; facing: 0 | 1 | 2 | 3 | null; empty: boolean } | null;
	withVariant(id: number, v: { facing?: 0 | 1 | 2 | 3; empty?: boolean }): number;
	// Writes (at most 512 cells per call, 2048 per tick)
	setBlock(x: number, y: number, z: number, id: number): boolean;
	setBlocks(cells: readonly (Cell & { id: number })[]): number;
	// Tracked
	tracked(): Iterable<Cell & { id: number }>;
	// Players
	players(): ModPlayer[];
	me(): ModPlayer;
	count(playerId: number, name: string): number;
	aim(playerId: number): (Cell & { id: number }) | null;
	researchLevel(playerId: number): number;
	hasResearch(playerId: number, id: string): boolean;
	treasure(playerId: number): Cell | null;
	loseTreasure(playerId: number, cells: readonly Cell[]): boolean;
	// Items
	give(playerId: number, name: string, count: number, opts?: { hotbar?: boolean }): boolean;
	// HUD (one line and one bar per mod)
	hud: { line(playerId: number, text: string | null): void; bar(playerId: number, fraction: number | null): void };
	toast(playerId: number, text: string, opts?: { merge?: string }): void;
	// Storage (64 KiB per mod per world)
	storage: { get(key: string): unknown; set(key: string, json: unknown): boolean; keys(): string[]; bytes(): number };
	// Time, random
	now(): number;
	random(): number;
}
