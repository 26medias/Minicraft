/**
 * The pack registry and merge (mod system spec §3.1, §3.2, §5). It MUST NOT import `blocks.data`: `blocks.data`
 * merges `packBlocks(ACTIVE_PACKS)` into BLOCKS, and `atlas-derive` merges the packs' tile rows, so a value import
 * back would be a cycle (the SDK guard and the TDZ both depend on it). Types from `blocks.base.data` are fine.
 */
import type { BlockDef, BlockFaceTextures } from '../data/blocks.base.data';
import type { CraftTabDef, Recipe } from '../data/recipes.data';
import { DEVPACK } from './devpack';
import { PENDING_PACKS } from './pending';
import { SHIPPED_PACKS } from './shipped';
import testPack from '../../mods/_test/pack';
import type { EmptyOnlyTiles, FacingTiles, PackBlock, PackDef } from './types';

/**
 * Shipped packs, plus the test pack and the pending packs when the dev flag is on (spec B §10.2). Rollup folds the flag and drops
 * both from a production build. Order: shipped, then the test pack, then pending. It differs once a pack ships (`[siege, probe]`
 * instead of `[probe, siege]`), so a test picks a pack by NAME (`packByName`), never by index.
 */
export const ACTIVE_PACKS: readonly PackDef[] = DEVPACK ? [...SHIPPED_PACKS, testPack, ...PENDING_PACKS] : SHIPPED_PACKS;

/** The compiled pack with this name. Throws when none is compiled in (a test asking for a pack its project does not have). */
export function packByName(name: string): PackDef {
	const p = ACTIVE_PACKS.find((x) => x.name === name);
	if (p === undefined) throw new Error(`no compiled pack named ${name} (compiled: ${ACTIVE_PACKS.map((x) => x.name).join(', ') || 'none'})`);
	return p;
}

/** True for a pack that is not shipped (the test pack and the pending packs): its tiles may be missing from the atlas on disk. */
export function isDevPack(pack: PackDef): boolean {
	return !SHIPPED_PACKS.includes(pack);
}

/** True for a block of a dev pack: its tiles may be missing from the atlas on disk (the atlas is built without the flag). */
export function isDevPackBlock(blockId: number): boolean {
	const p = packOf(blockId);
	return p !== undefined && isDevPack(p);
}

/** The compiled pack that owns a block id, by its id range (core ids and ids above every pack give undefined). */
export function packOf(blockId: number): PackDef | undefined {
	return ACTIVE_PACKS.find((p) => blockId >= p.idRange[0] && blockId <= p.idRange[1]);
}

/** True when any of the packs has a facing block: it drives the R row and the R key. */
export function hasFacingBlocks(packs: readonly PackDef[] = ACTIVE_PACKS): boolean {
	return packs.some((p) => p.blocks.some((b) => b.form === 'facing'));
}

/** The packs on in this world. Multiplayer worlds run no pack (ruling A2). The names are not checked against the build: the host intersects. */
export function activePackNames(save: { mods?: { enabled: string[] } }, isMultiplayer: boolean): string[] {
	return isMultiplayer ? [] : [...(save.mods?.enabled ?? [])];
}

/**
 * The packs on for this player in a multiplayer world (spec C section 8): the pack is listed by the world (`welcome.mods`), this build
 * knows it, and the player switched it on (`extras.mods.on`). The result follows the order of `packs`. An old server sends no `mods`:
 * then nothing is on. The world list alone turns nothing on: every player starts with the switch off.
 */
export function mpActivePacks(welcomeMods: readonly string[] | undefined, extrasMods: { on: string[] } | undefined, packs: readonly PackDef[] = ACTIVE_PACKS): string[] {
	if (!Array.isArray(welcomeMods)) return [];
	const on: unknown = extrasMods?.on;
	if (!Array.isArray(on)) return [];
	return packs.filter((p) => welcomeMods.includes(p.name) && on.includes(p.name)).map((p) => p.name);
}

/** Tab name of a pack's local tab id. */
const tabName = (pack: PackDef, local: string): string => `${pack.name}:${local}`;

/** Facing 0..3 = N, E, S, W; the front tile sits on the face the block looks toward (nz, px, pz, nx). */
const FRONT_FACE = ['nz', 'px', 'pz', 'nx'] as const;

function sixTextures(front: string, side: string, top: string): BlockFaceTextures {
	return { kind: 'six', px: side, nx: side, py: top, ny: side, pz: side, nz: front };
}

function facingSix(t: FacingTiles, facing: number, empty: boolean): BlockFaceTextures {
	const front = empty ? t.frontEmpty : t.front, side = empty ? t.sideEmpty : t.side, top = (empty ? t.topEmpty : t.top)[facing];
	const tex = { kind: 'six' as const, px: side, nx: side, py: top, ny: side, pz: side, nz: side };
	tex[FRONT_FACE[facing]] = front;
	return tex;
}

function rowBase(b: PackBlock, id: number, name: string, textures: BlockFaceTextures, variant?: BlockDef['variant'], variantOf?: string): BlockDef {
	const transparent = b.transparent ?? false;
	const def: BlockDef = {
		id, name, label: b.label,
		solid: b.solid ?? true, transparent, translucent: b.translucent ?? false,
		hardness: b.hardness ?? 1, lightLevel: b.lightLevel ?? 0, lightFilter: b.lightFilter ?? (transparent ? 0 : 15),
		liquid: 'none', textures, group: 'other',
	};
	if (b.sound) def.sound = b.sound;
	if (variant) def.variant = variant;
	if (variantOf) def.variantOf = variantOf;
	return def;
}

/** Every BlockDef of the packs: a facing row is 8 defs (id = base + facing + 4 × empty), empty-only 2, plain 1. */
export function packBlocks(packs: readonly PackDef[]): BlockDef[] {
	const out: BlockDef[] = [];
	for (const pack of packs) {
		for (const b of pack.blocks) {
			const base = pack.ids[b.name];
			if (!Number.isInteger(base)) throw new Error(`Pack ${pack.name}: block ${b.name} has no id in ids.json (run npm run gen-mod-ids)`);
			if (b.form === 'plain') {
				out.push(rowBase(b, base, b.name, { kind: 'uniform', all: (b.tiles as { all: string }).all }));
			} else if (b.form === 'empty-only') {
				const t = b.tiles as EmptyOnlyTiles;
				out.push(rowBase(b, base, b.name, sixTextures(t.front, t.side, t.top), { facing: null, empty: false }));
				out.push(rowBase(b, base + 1, `${b.name}__empty`, sixTextures(t.frontEmpty, t.sideEmpty, t.topEmpty), { facing: null, empty: true }, b.name));
			} else {
				const t = b.tiles as FacingTiles;
				for (let empty = 0; empty < 2; empty++) for (let f = 0; f < 4; f++) {
					const id = base + f + 4 * empty;
					const first = empty === 0 && f === 0;
					const name = first ? b.name : `${b.name}__${'nesw'[f]}${empty ? '_empty' : ''}`;
					out.push(rowBase(b, id, name, facingSix(t, f, empty === 1), { facing: f as 0 | 1 | 2 | 3, empty: empty === 1 }, first ? undefined : b.name));
				}
			}
		}
	}
	return out;
}

/** Pack recipes on their `<pack>:<tab>` tabs, then each research as a recipe (output `research`) on `<pack>:research`. */
export function packRecipes(packs: readonly PackDef[]): Recipe[] {
	const out: Recipe[] = [];
	for (const pack of packs) {
		for (const r of pack.research) {
			const recipe: Recipe = { id: r.id, output: { kind: 'research', id: r.id }, needs: [...r.needs], tab: tabName(pack, 'research') };
			if (r.requires) recipe.requires = [...r.requires];
			out.push(recipe);
		}
		for (const r of pack.recipes) out.push({ ...r, tab: tabName(pack, r.tab) });
	}
	return out;
}

/** Every pack's craft tabs as `<pack>:<id>`, in declared order. */
export function packTabs(packs: readonly PackDef[]): CraftTabDef[] {
	return packs.flatMap((pack) => pack.craftTabs.map((t) => ({ id: tabName(pack, t.id), title: t.title, iconBlock: t.iconBlock })));
}
