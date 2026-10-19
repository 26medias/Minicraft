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
import { EARN_RECIPES } from '../data/earn/earn';
import { EARN_RESEARCH_RECIPES } from '../data/earn/earn-research';
import { CORE_RESEARCH_RECIPES } from '../data/research.data';
import { DECOR_TEXTURES } from '../data/texture-sources';
import { isCoreCounted } from '../game/inventory';
import { packBlocks } from './registry';
import { validStorageKey } from './storage-size';
import { MOB_BOX_ROLES, type FacingTiles, type MobFace, type PackBlock, type PackDef } from './types';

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
/** The one pack the dev range belongs to (mods/_test). Every other compiled pack, pending ones too, is checked as a shipped pack. */
export const TEST_PACK_NAME = 'probe';
export const RESEARCH_ID_MAX = 64;
/** A multiplayer pack: its research rows travel in `mod-up` frames of at most 1 KiB (spec C C26), so rows and id length are capped. */
export const MP_RESEARCH_ROWS_MAX = 16;
export const MP_RESEARCH_ID_MAX = 32;
/** Drawn boxes in total (the renderer refuses past it, spec B ruling B8) and the mob and gate counts the check budgets for. */
export const MOB_BOX_CAP = 260;
export const MOB_LIVE_MAX = 20;
export const GATE_MAX = 3;
export const GATE_MODEL = 'gate';
export const GATE_BOXES_MAX = 10;
/** Names that rules data uses to point at a pack's rows; `checkPack` checks that each exists (and that each model is used). */
export type PackRefs = { models: readonly string[]; looks: readonly string[]; sounds: readonly string[] };
/** Sounds the engine owns: a pack may play them without a row. */
export const ENGINE_SOUNDS: ReadonlySet<string> = new Set(['tnt']);
const ROW_NAME = /^[a-z0-9_]{1,32}$/;
const MARK_FACES: readonly MobFace[] = ['front', 'back', 'top', 'side'];
const WAVES = ['sine', 'square', 'sawtooth', 'noise'];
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
		coreRecipeIds: new Set([...RECIPES, ...CORE_RESEARCH_RECIPES, ...EARN_RECIPES, ...EARN_RESEARCH_RECIPES].map((r) => r.id)),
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

const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);
const inRange = (n: unknown, lo: number, hi: number): boolean => typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi;
const isArr = (v: unknown): boolean => Array.isArray(v);
const isTriple = (v: unknown): boolean => Array.isArray(v) && v.length === 3 && v.every(isInt);

/** The Mod API v2 rows (spec B §4): mob models, projectiles, sounds, and the box budget. */
function checkRows(def: PackDef, bad: (msg: string) => void, refs: PackRefs | undefined): void {
	const dup = (kind: string, names: readonly string[]) => {
		const seen = new Set<string>();
		for (const n of names) {
			if (typeof n !== 'string' || !ROW_NAME.test(n)) bad(`${kind} name ${String(n)} must match ${ROW_NAME}`);
			else if (seen.has(n)) bad(`${kind} name ${n} is used twice`);
			seen.add(n);
		}
	};
	dup('mob model', def.mobModels.map((m) => m.name));
	dup('projectile', def.projectiles.map((m) => m.name));
	dup('sound', def.sounds.map((m) => m.name));
	for (const s of def.sounds) if (ENGINE_SOUNDS.has(s.name)) bad(`sound ${s.name} is an engine sound; pick another name`);

	for (const m of def.mobModels) {
		const at = `mob model ${m.name}`;
		if (!inRange(m.scale, 0.05, 4)) bad(`${at}: scale ${String(m.scale)} must be between 0.05 and 4`);
		if (!isArr(m.boxes) || m.boxes.length === 0) { bad(`${at}: needs at least one box`); continue; }
		if (m.boxes.length > MOB_BOX_CAP) bad(`${at}: ${m.boxes.length} boxes is over the cap of ${MOB_BOX_CAP}`);
		m.boxes.forEach((b, i) => {
			const box = `${at} box ${i}`;
			if (!MOB_BOX_ROLES.includes(b.role)) bad(`${box}: role ${String(b.role)} is not one of ${MOB_BOX_ROLES.join(', ')}`);
			if (!isTriple(b.size) || b.size.some((n) => n < 1 || n > 512)) bad(`${box}: size must be three whole numbers from 1 to 512 (units of 1/16 block)`);
			if (!isTriple(b.pos) || b.pos.some((n) => Math.abs(n) > 1024)) bad(`${box}: pos must be three whole numbers within 1024`);
			if (b.pivot !== undefined && (!isTriple(b.pivot) || b.pivot.some((n) => Math.abs(n) > 1024))) bad(`${box}: pivot must be three whole numbers within 1024`);
			if (!isInt(b.color) || b.color < 0 || b.color > 0xffffff) bad(`${box}: color must be a whole number from 0 to 0xffffff`);
			if (b.accent !== undefined && (!isInt(b.accent) || b.accent < 0 || b.accent > 0xffffff)) bad(`${box}: accent must be a whole number from 0 to 0xffffff`);
			for (const k of b.marks ?? []) {
				if (!MARK_FACES.includes(k.face)) bad(`${box}: mark face ${String(k.face)} must be front, back, top or side`);
				if (!isArr(k.rect) || k.rect.length !== 4 || !k.rect.every((n) => isInt(n) && n >= 0 && n <= 512)) bad(`${box}: a mark rect must be four whole numbers from 0 to 512`);
				if (!isInt(k.color) || k.color < 0 || k.color > 0xffffff) bad(`${box}: a mark color must be a whole number from 0 to 0xffffff`);
			}
		});
	}
	for (const p of def.projectiles) {
		if (!inRange(p.size, 0.02, 1)) bad(`projectile ${p.name}: size ${String(p.size)} must be between 0.02 and 1`);
		if (!isInt(p.color) || p.color < 0 || p.color > 0xffffff) bad(`projectile ${p.name}: color must be a whole number from 0 to 0xffffff`);
	}
	for (const s of def.sounds) {
		const at = `sound ${s.name}`;
		if (!isArr(s.segments) || s.segments.length < 1 || s.segments.length > 8) { bad(`${at}: needs 1 to 8 segments`); continue; }
		for (const g of s.segments) {
			if (!WAVES.includes(g.wave)) bad(`${at}: wave ${String(g.wave)} must be sine, square, sawtooth or noise`);
			if (!inRange(g.f0, 20, 8000)) bad(`${at}: f0 ${String(g.f0)} must be between 20 and 8000 Hz`);
			if (g.f1 !== undefined && !inRange(g.f1, 20, 8000)) bad(`${at}: f1 ${String(g.f1)} must be between 20 and 8000 Hz`);
			if (!inRange(g.dur, 0.01, 2)) bad(`${at}: dur ${String(g.dur)} must be between 0.01 and 2 seconds`);
			if (!inRange(g.gain, 0, 1)) bad(`${at}: gain ${String(g.gain)} must be between 0 and 1`);
			if (g.delay !== undefined && !inRange(g.delay, 0, 2)) bad(`${at}: delay ${String(g.delay)} must be between 0 and 2 seconds`);
			if (inRange(g.dur, 0, 2) && inRange(g.delay ?? 0, 0, 2) && (g.delay ?? 0) + g.dur > 3) bad(`${at}: delay + dur is over 3 seconds`);
		}
	}

	// The draw budget: 20 live mobs of the biggest model, plus 3 gates, stay inside the box cap (spec B ruling B8).
	const gate = def.mobModels.find((m) => m.name === GATE_MODEL);
	const gateBoxes = gate?.boxes.length ?? 0;
	if (gateBoxes > GATE_BOXES_MAX) bad(`mob model ${GATE_MODEL}: ${gateBoxes} boxes; the limit is ${GATE_BOXES_MAX}`);
	const mobMax = Math.max(0, ...def.mobModels.filter((m) => m.name !== GATE_MODEL).map((m) => m.boxes.length));
	const total = MOB_LIVE_MAX * mobMax + GATE_MAX * gateBoxes;
	if (total > MOB_BOX_CAP) bad(`box budget: ${MOB_LIVE_MAX} x ${mobMax} + ${GATE_MAX} x ${gateBoxes} = ${total} is over the cap of ${MOB_BOX_CAP}`);

	// What the rules data points at must exist, and every model must be used by something.
	if (refs !== undefined) {
		const models = new Set(def.mobModels.map((m) => m.name)), looks = new Set(def.projectiles.map((m) => m.name)), sounds = new Set(def.sounds.map((m) => m.name));
		for (const n of refs.models) if (!models.has(n)) bad(`rules data uses mob model ${n}, which is not a row of this pack`);
		for (const n of refs.looks) if (!looks.has(n)) bad(`rules data uses projectile look ${n}, which is not a row of this pack`);
		for (const n of refs.sounds) if (!sounds.has(n) && !ENGINE_SOUNDS.has(n)) bad(`rules data plays sound ${n}, which is not a row of this pack`);
		const used = new Set(refs.models);
		for (const m of def.mobModels) if (!used.has(m.name)) bad(`mob model ${m.name} is not used by any rules data`);
	}
}

/** Problems with one pack. `dev` = it is the test pack, which has its own id range (pending packs are checked as shipped). */
export function checkPack(def: PackDef, ctx: CheckContext, opts: { dev: boolean; refs?: PackRefs }): string[] {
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
	if (def.multiplayer) {
		if (def.research.length > MP_RESEARCH_ROWS_MAX) bad(`a multiplayer pack has at most ${MP_RESEARCH_ROWS_MAX} research rows (it has ${def.research.length})`);
		for (const r of def.research) if (r.id.length > MP_RESEARCH_ID_MAX) bad(`a multiplayer pack has research ids of at most ${MP_RESEARCH_ID_MAX} characters (${r.id.slice(0, 12)}... has ${r.id.length})`);
		// The craft mark (mp-link.ts): a block craft of a recipe of the pack leaves the recipe id in the player's research list, and that list
		// travels in `mod-up state` (16 ids of 32 characters). So the block recipes share the room of the research rows.
		const blocks = def.recipes.filter((r) => r.output.kind === 'block');
		if (def.research.length + blocks.length > MP_RESEARCH_ROWS_MAX) bad(`a multiplayer pack has at most ${MP_RESEARCH_ROWS_MAX} research rows and block recipes together (a block craft leaves a mark in the research list); it has ${def.research.length} and ${blocks.length}`);
		for (const r of blocks) if (r.id.length > MP_RESEARCH_ID_MAX) bad(`a multiplayer pack has block recipe ids of at most ${MP_RESEARCH_ID_MAX} characters (${r.id.slice(0, 12)}... has ${r.id.length})`);
	}
	const inputOk = (name: string) => ownNames.has(name) || ctx.isCounted(name);
	for (const r of def.research) {
		claim(r.id);
		if (r.id.length > RESEARCH_ID_MAX) bad(`research id ${r.id.slice(0, 12)}... is ${r.id.length} characters; the limit is ${RESEARCH_ID_MAX}`);
		for (const n of r.needs) for (const name of n.anyOf) if (!inputOk(name)) bad(`research ${r.id}: input ${name} is not a counted block`);
		for (const q of r.requires ?? []) if (!researchIds.has(q)) bad(`research ${r.id}: requires ${q}, which is not a research of this pack`);
		if (r.iconBlock !== undefined && !blockExists(r.iconBlock)) bad(`research ${r.id}: iconBlock ${r.iconBlock} is not a block`);
		if (r.learnedText !== undefined && (typeof r.learnedText !== 'string' || r.learnedText === '' || r.learnedText.length > 120)) bad(`research ${r.id}: learnedText must be 1 to 120 characters`);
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
	checkRows(def, bad, opts.refs);
	return errs;
}

/** `checkPacks` over the packs the game compiled: the test pack gets the dev range, all others (pending packs included) the shipped range. */
export function checkCompiled(packs: readonly PackDef[], ctx: CheckContext, refs: Readonly<Record<string, PackRefs>> = {}): string[] {
	return checkPacks(packs.filter((p) => p.name !== TEST_PACK_NAME), packs.filter((p) => p.name === TEST_PACK_NAME), ctx, refs);
}

/** Problems across packs (`shipped` = every pack the id rules treat as shipped, pending ones too; `dev` = the test pack only): each pack's own, plus disjoint ranges, names and ids unique between packs, the atlas budget. */
export function checkPacks(shipped: readonly PackDef[], dev: readonly PackDef[], ctx: CheckContext, refs: Readonly<Record<string, PackRefs>> = {}): string[] {
	const errs: string[] = [];
	for (const p of shipped) errs.push(...checkPack(p, ctx, { dev: false, refs: refs[p.name] }));
	for (const p of dev) errs.push(...checkPack(p, ctx, { dev: true, refs: refs[p.name] }));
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
