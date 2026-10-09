/**
 * The pack check (mod system spec §3.4): every rule a pack must keep, run in tests over fixtures that break each one
 * and over the packs the game compiles (`ACTIVE_PACKS`). Node only (it reads src/assets/blocks): never imported by
 * game code. A problem is a plain string that names the pack; an empty list is a pass.
 */
import { existsSync, readdirSync } from 'node:fs';
import { CORE_DERIVED_TEXTURES, PICKAXE_TIERS, pickaxeIconName } from '../data/atlas-derive';
import { BLOCKS } from '../data/blocks.data';
import { textureNames } from '../data/catalog-rules';
import { RECIPES } from '../data/recipes.data';
import { DECOR_TEXTURES } from '../data/texture-sources';
import { isCoreCounted } from '../game/inventory';
import { packBlocks } from './registry';
import { validStorageKey } from './storage-size';
import type { FacingTiles, PackBlock, PackDef } from './types';

/** What the pack check needs to know about the game outside the pack. Tests replace single fields to break a rule. */
export type CheckContext = {
	/** Names of the core blocks (ids below 1100). */
	coreBlockNames: ReadonlySet<string>;
	/** Names of the core tiles: PNG files in src/assets/blocks, core derived rows, pickaxe icons. */
	coreTiles: ReadonlySet<string>;
	/** Is `source` a real PNG in src/assets/blocks? */
	sourceExists(source: string): boolean;
	isCounted(name: string): boolean;
	coreRecipeIds: ReadonlySet<string>;
	/** Tiles the atlas holds without any pack (the same count build-atlas makes). */
	atlasCoreTileCount: number;
	atlasCapacity: number;
};

/** First id a shipped pack may use; below it is core (ruling A15). */
export const SHIPPED_RANGE = [1100, 64999] as const;
export const DEV_RANGE = [65000, 65099] as const;
export const RESEARCH_ID_MAX = 64;
const ASSETS = 'src/assets/blocks';

export function defaultContext(): CheckContext {
	const core = BLOCKS.filter((b) => !b.retired && b.id < SHIPPED_RANGE[0]);
	const files = new Set(readdirSync(ASSETS).filter((f) => f.endsWith('.png')).map((f) => f.slice(0, -4)));
	const icons = PICKAXE_TIERS.map(pickaxeIconName);
	// The atlas names, counted like scripts/build-atlas.ts does: every textured core block's faces, the pickaxe icons, the decor sprites.
	const atlas = new Set<string>([...icons, ...DECOR_TEXTURES]);
	for (const b of core) if (b.textures) for (const t of textureNames(b.textures)) atlas.add(t);
	return {
		coreBlockNames: new Set(core.map((b) => b.name)),
		coreTiles: new Set([...files, ...Object.keys(CORE_DERIVED_TEXTURES), ...icons]),
		sourceExists: (source) => existsSync(`${ASSETS}/${source}.png`),
		isCounted: isCoreCounted,
		coreRecipeIds: new Set(RECIPES.map((r) => r.id)),
		atlasCoreTileCount: atlas.size,
		atlasCapacity: 1024,
	};
}

/** The tile names a block row uses (each once). */
function rowTiles(b: PackBlock): string[] {
	if (b.form === 'plain') return [(b.tiles as { all: string }).all];
	const t = b.tiles as FacingTiles;
	return [...new Set([t.front, t.side, t.frontEmpty, t.sideEmpty, ...[t.top].flat(), ...[t.topEmpty].flat()])];
}

/** Tiles the pack puts in the atlas: the names its blocks use (the rows are checked to equal them). */
function packTileNames(def: PackDef): Set<string> {
	return new Set(def.blocks.flatMap(rowTiles));
}

/** Tiles of the atlas left after core + these packs (negative = over budget). Shared tile names count once. */
export function atlasMargin(packs: readonly PackDef[], ctx: CheckContext): number {
	const names = new Set<string>();
	for (const p of packs) for (const t of packTileNames(p)) names.add(t);
	return ctx.atlasCapacity - ctx.atlasCoreTileCount - names.size;
}

/** Problems with one pack. `dev` = it is a dev pack (the test pack), which has its own id range. */
export function checkPack(def: PackDef, ctx: CheckContext, opts: { dev: boolean }): string[] {
	const errs: string[] = [];
	const bad = (msg: string) => errs.push(`${def.name}: ${msg}`);
	const [lo, hi] = def.idRange;

	// Pack name and range.
	if (!validStorageKey(def.name)) bad(`pack name ${def.name} is not a valid storage key`);
	const [rlo, rhi] = opts.dev ? DEV_RANGE : SHIPPED_RANGE;
	if (lo < rlo || hi > rhi) bad(`${opts.dev ? 'dev' : 'shipped'} range ${lo}-${hi} must be inside ${rlo}-${rhi}`);

	// Ids: every row has one, every generated id is inside the range, no two blocks share an id or a name.
	const withIds = def.blocks.filter((b) => {
		const ok = Number.isInteger(def.ids[b.name]);
		if (!ok) bad(`block ${b.name} has no id in ids.json (run npm run gen-mod-ids)`);
		return ok;
	});
	const defs = packBlocks([{ ...def, blocks: withIds }]);
	const idOwner = new Map<number, string>(), nameOwner = new Set<string>();
	for (const b of defs) {
		if (b.id < lo || b.id > hi) bad(`block ${b.name}: id ${b.id} is outside the range ${lo}-${hi}`);
		const owner = idOwner.get(b.id);
		if (owner !== undefined) bad(`id ${b.id} is used by both ${owner} and ${b.name} (rows overlap)`);
		idOwner.set(b.id, b.name);
		if (nameOwner.has(b.name)) bad(`block name ${b.name} is used twice`);
		nameOwner.add(b.name);
		if (ctx.coreBlockNames.has(b.name)) bad(`block name ${b.name} is already a core block`);
	}
	const ownNames = new Set(def.blocks.map((b) => b.name));

	// Tiles: prefixed, not core, a row each, a real source, no spare rows.
	const used = packTileNames(def);
	for (const t of used) {
		if (!t.startsWith(`${def.name}_`)) bad(`tile ${t} must start with ${def.name}_`);
		if (ctx.coreTiles.has(t)) bad(`tile ${t} is a core tile name (it would shadow it)`);
		const row = def.derivedTextures[t];
		if (!row) bad(`tile ${t} has no row in derivedTextures`);
		else if (!ctx.sourceExists(row.source)) bad(`tile ${t}: source ${row.source} is not a PNG in ${ASSETS} (derived-from-derived is not supported)`);
	}
	for (const t of Object.keys(def.derivedTextures)) if (!used.has(t)) bad(`tile ${t} is in derivedTextures but no block uses it`);

	// Block flags.
	const producedBlocks = new Set(def.recipes.flatMap((r) => (r.output.kind === 'block' ? [r.output.name] : [])));
	for (const b of def.blocks) {
		if (b.itemOnly && b.form !== 'plain') bad(`block ${b.name} is itemOnly but is not a plain row`);
		if (b.craftedOnly !== false && !b.itemOnly && !producedBlocks.has(b.name)) bad(`block ${b.name} is craftedOnly but no recipe makes it`);
	}
	for (const name of def.trackedBlocks ?? []) if (!ownNames.has(name)) bad(`trackedBlocks: ${name} is not a row of this pack`);

	// Tabs.
	const tabIds = new Set(def.craftTabs.map((t) => t.id));
	if (def.research.length > 0 && !tabIds.has('research')) bad('has research but declares no research tab');
	const blockExists = (name: string) => ownNames.has(name) || ctx.coreBlockNames.has(name);
	for (const t of def.craftTabs) if (!blockExists(t.iconBlock)) bad(`tab ${t.id}: iconBlock ${t.iconBlock} is not a block`);

	// Research and recipes: ids, inputs, requires, cycles.
	const ids = new Set<string>();
	const claim = (id: string) => {
		if (ctx.coreRecipeIds.has(id)) bad(`id ${id} is already used by a core recipe`);
		else if (ids.has(id)) bad(`id ${id} is used twice`);
		ids.add(id);
	};
	const researchIds = new Set(def.research.map((r) => r.id));
	const inputOk = (name: string) => ownNames.has(name) || ctx.isCounted(name);
	for (const r of def.research) {
		claim(r.id);
		if (r.id.length > RESEARCH_ID_MAX) bad(`research id ${r.id.slice(0, 12)}... is ${r.id.length} characters; the limit is ${RESEARCH_ID_MAX}`);
		for (const n of r.needs) for (const name of n.anyOf) if (!inputOk(name)) bad(`research ${r.id}: input ${name} is not a counted block`);
		for (const q of r.requires ?? []) if (!researchIds.has(q)) bad(`research ${r.id}: requires ${q}, which is not a research of this pack`);
		if (r.iconBlock !== undefined && !blockExists(r.iconBlock)) bad(`research ${r.id}: iconBlock ${r.iconBlock} is not a block`);
	}
	for (const r of def.recipes) {
		claim(r.id);
		if (!tabIds.has(r.tab)) bad(`recipe ${r.id}: tab ${r.tab} is not declared`);
		for (const n of r.needs) for (const name of n.anyOf) if (!inputOk(name)) bad(`recipe ${r.id}: input ${name} is not a counted block`);
		if (r.output.kind === 'block' && !ownNames.has(r.output.name)) bad(`recipe ${r.id}: output ${r.output.name} is not a block of this pack`);
		for (const q of r.requires ?? []) if (!researchIds.has(q)) bad(`recipe ${r.id}: requires ${q}, which is not a research of this pack`);
	}
	// A cycle through `requires`: depth-first walk, reporting the path.
	const state = new Map<string, 'open' | 'done'>();
	const requiresOf = new Map(def.research.map((r) => [r.id, r.requires ?? []] as const));
	const walk = (id: string, path: string[]): void => {
		if (state.get(id) === 'done') return;
		if (state.get(id) === 'open') { bad(`research cycle: ${[...path.slice(path.indexOf(id)), id].join(' -> ')}`); return; }
		state.set(id, 'open');
		for (const q of requiresOf.get(id) ?? []) if (requiresOf.has(q)) walk(q, [...path, id]);
		state.set(id, 'done');
	};
	for (const r of def.research) walk(r.id, []);
	return errs;
}

/** Problems across packs: each pack's own, plus disjoint ranges, names and ids unique between packs, the atlas budget. */
export function checkPacks(shipped: readonly PackDef[], dev: readonly PackDef[], ctx: CheckContext): string[] {
	const errs: string[] = [];
	for (const p of shipped) errs.push(...checkPack(p, ctx, { dev: false }));
	for (const p of dev) errs.push(...checkPack(p, ctx, { dev: true }));
	const all = [...shipped, ...dev];
	for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
		const a = all[i], b = all[j];
		if (a.idRange[0] <= b.idRange[1] && b.idRange[0] <= a.idRange[1]) errs.push(`the ranges of ${a.name} and ${b.name} overlap`);
		const names = new Set(packBlocks([a]).map((d) => d.name));
		for (const d of packBlocks([b])) if (names.has(d.name)) errs.push(`block name ${d.name} is used by both ${a.name} and ${b.name}`);
		const ids = new Set([...a.research.map((r) => r.id), ...a.recipes.map((r) => r.id)]);
		for (const id of [...b.research.map((r) => r.id), ...b.recipes.map((r) => r.id)]) if (ids.has(id)) errs.push(`recipe or research id ${id} is used by both ${a.name} and ${b.name}`);
	}
	const margin = atlasMargin(all, ctx);
	if (margin < 0) {
		const tiles = new Set(all.flatMap((p) => [...packTileNames(p)])).size;
		errs.push(`atlas over budget: ${ctx.atlasCoreTileCount} core tiles + ${tiles} pack tiles > ${ctx.atlasCapacity}`);
	}
	return errs;
}
