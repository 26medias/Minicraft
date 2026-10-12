/**
 * Pack format and Mod API types (mod system spec §3.1, §5, §7.1, §7.2). Types and `definePack` only: no
 * `BLOCKS` value is read here, so a pack file can import this module without a cycle (spec §3.1 import order).
 */
import type { BlockSound } from '../data/blocks.base.data';
import type { DerivedTexture } from '../data/atlas-derive';
import type { Ingredient, Recipe } from '../data/recipes.data';
import type { GeoBox } from '../net/geotag-box';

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
	needsTurn?: boolean;                                   // facing rows only: the player must turn it with R to aim it; its first placement shows "Press R to turn it."
	tiles: PlainTiles | EmptyOnlyTiles | FacingTiles;
};

/** `learnedText` is the toast shown when the research is learned (kid words, e.g. "New: Pebble Shooter!"). */
export type ResearchDef = { id: string; label: string; tier: number; needs: Ingredient[]; requires?: string[]; iconBlock?: string; learnedText?: string };
/** A pack's recipe: a Recipe whose `tab` is a LOCAL tab id; the engine names the tab `<pack>:<id>`. */
export type PackRecipe = Omit<Recipe, 'tab'> & { tab: string };
export type PackCraftTab = { id: string; title: string; iconBlock: string };

// ---- Mod API v2 rows (spec B §4): drawn mobs, projectiles, synthesized sounds. Pure data; the engine draws and plays them. ----

/** The role of a box says how the engine animates it from the mob's movement (`static` never moves). */
export type MobBoxRole = 'body' | 'head' | 'armL' | 'armR' | 'legL' | 'legR' | 'leg0' | 'leg1' | 'leg2' | 'leg3' | 'leg4' | 'leg5' | 'static';
export const MOB_BOX_ROLES: readonly MobBoxRole[] = ['body', 'head', 'armL', 'armR', 'legL', 'legR', 'leg0', 'leg1', 'leg2', 'leg3', 'leg4', 'leg5', 'static'];
/** `back` is the +z face: the one you see when you stand behind a mob that looks toward -z. */
export type MobFace = 'front' | 'back' | 'top' | 'side';
/** `size`, `pos` and `pivot` are whole units of 1/16 block. `pos` is the BOTTOM CENTRE of the box, measured from the middle of the mob's feet (y up, front toward -z); `pivot` is a point in the same frame (a limb's default pivot is the top centre of its box). `color` and `accent` are 0xRRGGBB. */
export type MobBox = {
	role: MobBoxRole;
	size: [number, number, number]; pos: [number, number, number]; pivot?: [number, number, number];
	color: number; accent?: number;
	marks?: readonly { face: MobFace; rect: [number, number, number, number]; color: number }[];
};
/** `fog: false` keeps the model visible through the scene fog (the gate beam). */
export type MobModelDef = { name: string; scale: number; boxes: readonly MobBox[]; fog?: false };
export type ProjectileDef = { name: string; size: number; color: number; glow?: boolean };
export type SoundWave = 'sine' | 'square' | 'sawtooth' | 'noise';
export type SoundSegment = { wave: SoundWave; f0: number; f1?: number; dur: number; gain: number; delay?: number };
export type SoundDef = { name: string; segments: readonly SoundSegment[] };
/** A square and a label on the M map (the type `MapMarker` is taken by friend dots). */
export type ModMarker = { x: number; z: number; label: string; color: string };
/** A point in the world (fractions allowed), for effects and mob poses. */
export type Vec3 = { x: number; y: number; z: number };

export type PackDef = {
	name: string;                                          // ^[a-z0-9_-]{1,32}$
	label: string; blurb: string;                          // short, plain words (the label names the pack in toasts and the Parents/credits text)
	idRange: readonly [number, number];
	/** name -> first id of the row (ids.json, append-only). The pack module imports its own ids.json and passes it here. */
	ids: Readonly<Record<string, number>>;
	usesTreasure?: boolean;
	/** True when the rules are roster-aware: they run in the multiplayer mod host with a roster of players (spec C C26). `definePack` defaults it to false. */
	multiplayer?: boolean;
	/**
	 * The test codes of the pack, folded (lower-case a-z and 0-9, at most 40 characters). In multiplayer the browser sends a typed code to the host only when
	 * its folded text is in this list, so an ordinary search is not sent and not swallowed. `definePack` defaults it to []. The pack's `onCode` still decides.
	 */
	codes?: readonly string[];
	blocks: readonly PackBlock[];
	derivedTextures: Readonly<Record<string, DerivedTexture>>;   // tile name -> row (the DERIVED_TEXTURES row type)
	research: readonly ResearchDef[];
	recipes: readonly PackRecipe[];
	craftTabs: readonly PackCraftTab[];                    // local ids; engine names them `<pack>:<id>`
	trackedBlocks?: readonly string[];                     // base names of rows the engine indexes (must exist)
	mobModels: readonly MobModelDef[];                     // Mod API v2 rows; `definePack` defaults them to []
	projectiles: readonly ProjectileDef[];
	sounds: readonly SoundDef[];
	rules?: () => ModRules;
};
/** What a pack file passes to `definePack`: the v2 rows may be left out. */
export type PackInput = Omit<PackDef, 'mobModels' | 'projectiles' | 'sounds'> & Partial<Pick<PackDef, 'mobModels' | 'projectiles' | 'sounds'>>;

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
export function definePack(def: PackInput): PackDef {
	const n = typeof def?.name === 'string' ? def.name : '?';
	must(typeof def === 'object' && def !== null, n, 'not an object');
	must(typeof def.name === 'string' && PACK_NAME_PATTERN.test(def.name), n, 'name must match ^[a-z0-9_-]{1,32}$');
	must(typeof def.label === 'string' && typeof def.blurb === 'string', n, 'label and blurb must be strings');
	must(Array.isArray(def.idRange) && def.idRange.length === 2 && def.idRange.every((x) => Number.isInteger(x)) && def.idRange[0] <= def.idRange[1], n, 'idRange must be [low, high] integers');
	must(typeof def.ids === 'object' && def.ids !== null, n, 'ids must be the ids.json object');
	must(Array.isArray(def.blocks) && Array.isArray(def.research) && Array.isArray(def.recipes) && Array.isArray(def.craftTabs), n, 'blocks, research, recipes and craftTabs must be arrays');
	must(typeof def.derivedTextures === 'object' && def.derivedTextures !== null, n, 'derivedTextures must be an object');
	must(def.codes === undefined || (Array.isArray(def.codes) && def.codes.every((c) => typeof c === 'string' && /^[a-z0-9]{1,40}$/.test(c))), n, 'codes must be folded strings (a-z, 0-9, at most 40 characters)');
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
		must(b.needsTurn === undefined || (typeof b.needsTurn === 'boolean' && b.form === 'facing'), n, `block ${b.name}: needsTurn is a boolean and only a facing row can have it`);
	}
	const blocks = def.blocks.map((b) => ({ ...b, craftedOnly: b.craftedOnly ?? true, itemOnly: b.itemOnly ?? false }));
	for (const k of ['mobModels', 'projectiles', 'sounds'] as const) must(def[k] === undefined || Array.isArray(def[k]), n, `${k} must be an array`);
	return deepFreeze({
		...def, usesTreasure: def.usesTreasure ?? false, multiplayer: def.multiplayer ?? false, codes: def.codes ?? [], blocks, trackedBlocks: def.trackedBlocks ?? [],
		mobModels: def.mobModels ?? [], projectiles: def.projectiles ?? [], sounds: def.sounds ?? [],
	});
}

// ---- Rules and the Mod API (spec §7.1, §7.2). The hosts (S6) implement ModApi; a pack's rules() only calls it. ----

export type EditKind = 'place' | 'mine' | 'replace' | 'rotate' | 'blast' | 'mod' | 'world';
export type BlockEdit =
	| { x: number; y: number; z: number; oldId: number; newId: number; kind: EditKind }
	| { kind: 'overflow' };               // the queue was cut; rescan tracked()
/** Solo: id 0, key = the name. Multi: the host's roster id (from 1), `key` the player's NameKey, `color` his palette colour (`#rrggbb`), `away` while he is away from the game. */
export type ModPlayer = { id: number; key: string; name: string; x: number; y: number; z: number; away?: boolean; color?: string };
/** A kingdom (multiplayer): the owner's key, his roster id while he is online (else null), and the 31-cell box (`x0 > x1` across the east-west seam). */
export type ZoneInfo = { ownerKey: string; ownerId: number | null; box: GeoBox };
export type CraftKind = 'block' | 'pickaxe' | 'research';

export type LeaveWhy = 'off' | 'exit';
export type ModInstance = {
	tick?(dtMs: number): void;
	onBlockEdit?(e: BlockEdit): void;
	onTracked?(e: { x: number; y: number; z: number; id: number; added: boolean }): void;   // a position enters or leaves the set
	onCraft?(e: { playerId: number; recipeId: string; kind: CraftKind }): void;
	/**
	 * A code typed in the I screen that no core cheat matched (solo: the browser host; multiplayer: the host runner, for the roster player who typed it, after a mod-up kind code). `key` is `text` folded the way core
	 * cheats are: lower-case, only a-z and 0-9. Return the toast text when the pack handled it (it is shown to the player), else nothing. The first pack that answers wins.
	 */
	onCode?(e: { playerId: number; text: string; key: string }): string | void;
	onJoin?(p: ModPlayer): void;       // solo: once at init for me()
	/** `why`: 'exit' = the player leaves the world (the pack stays on in the save; keep what a reload needs); 'off' = the pack is switched off or stopped (clean up for good). Default 'off'. */
	onLeave?(p: ModPlayer, why?: LeaveWhy): void;
	dispose?(): void;                  // the host also clears this mod's HUD line, bar and merge-toasts
};
export type ModRules = { init(api: ModApi): ModInstance };

export type Cell = { x: number; y: number; z: number };
export type HudRowOpts = { row?: string; color?: string; big?: boolean };
export type HudBarOpts = { row?: string; color?: string };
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
	/** `note` is added to the engine's one lost-treasure toast (cut at 120 characters). */
	loseTreasure(playerId: number, cells: readonly Cell[], opts?: { note?: string }): boolean;
	// Items
	give(playerId: number, name: string, count: number, opts?: { hotbar?: boolean }): boolean;
	// HUD: rows keyed by `row` (default 'main': the one line and one bar of API v1), stacked per mod. `big` = large centre-top text.
	hud: {
		line(playerId: number, text: string | null, opts?: HudRowOpts): void;
		bar(playerId: number, fraction: number | null, opts?: HudBarOpts): void;
	};
	toast(playerId: number, text: string, opts?: { merge?: string }): void;
	// Storage (64 KiB per mod per world)
	storage: { get(key: string): unknown; set(key: string, json: unknown): boolean; keys(): string[]; bytes(): number };
	/** Mod API v3. A `storage` object for one player (its own scope). Solo, id 0: the same object as `storage`. An unknown id reads empty and `set` returns false. */
	playerStorage(playerId: number): ModApi['storage'];
	/** Mod API v3. Every kingdom, online or not. Solo: []. */
	zones(): readonly ZoneInfo[];
	// Time, random
	now(): number;
	random(): number;
	// ---- Mod API v2 (spec B §4). Without the matching port in the host these do nothing (spawn gives -1). ----
	/** Drawn mobs. The engine keeps only a pose to draw; the rules move them. Yaw 0 looks at -z: yaw = atan2(-dx, -dz). */
	mobs: {
		/** A new mob of a model of this pack; its id, or -1 over the box cap, for an unknown model or in a host without mobs. x is canonicalised. `tint` (`#rrggbb`) is a hint for the colour of the mob (multiplayer: its owner); the renderer keeps at most 4 variants per model. */
		spawn(model: string, x: number, y: number, z: number, opts?: { yaw?: number; tint?: string }): number;
		/** The pose at the end of this tick; the renderer interpolates over 100 ms. A jump over 8 blocks snaps. */
		move(id: number, x: number, y: number, z: number, yaw: number): void;
		hurt(id: number): void;
		remove(id: number, how: 'puff' | 'silent'): void;
		clear(): void;
	};
	/** Effects: visual (and sound) only. Damage is rules code. */
	fx: {
		shot(from: Vec3, to: Vec3, opts: { speed: number; look: string; arc?: number }): void;
		puff(x: number, y: number, z: number, opts?: { color?: number; n?: number }): void;
		blast(x: number, y: number, z: number, opts?: { radius?: number }): void;
		/** Crack overlay (stage 0..9) under `mod:<pack>:<key>`; null clears it. */
		cracks(key: string, cells: readonly Cell[] | null, stage: number): void;
	};
	sound: {
		/** A `SoundDef` of this pack, or `tnt`. With x, y, z: positional (range 32, wrap-aware). At most 8 a second per name. `to` (a roster id) limits the sound to that one player (multiplayer; solo ignores it). */
		play(name: string, x?: number, y?: number, z?: number, opts?: { gain?: number; to?: number }): void;
	};
	markers: {
		/** A square and a label on the M map under `<pack>:<key>`; null removes it. */
		set(key: string, marker: ModMarker | null): void;
	};
}

/** What a rule that only reads the world needs (the navigator, spec B §7). `FakeHost.reader()` and the real API both fit it. */
export type Reader = Pick<ModApi, 'block' | 'isSolid' | 'blockInfo' | 'canonX' | 'dx' | 'height'>;
