import { BLOCK_BY_NAME } from '../data/blocks.data';
import { DEFAULT_TOOLS, MAX_PICKAXE_TIER, type Inventory, type PlayerTools } from '../data/crafting.data';
import type { EarnMark, EarnQuests, EarnStats, PlayerSave } from '../persistence/adapter';
import type { Player } from './player';

/**
 * `research` and `treasure` are present only when the save held a valid value (never as `undefined`), so a world with no pack
 * resolves to exactly the old three fields. `treasure: null` is a value: granted, not placed.
 */
export type PlayerExtras = {
	inventory: Inventory; tools: PlayerTools; mustMine: boolean;
	research?: string[];
	treasure?: { x: number; y: number; z: number } | null;
	stats?: EarnStats; stickers?: string[]; quests?: EarnQuests; earn?: EarnMark;
};

/** Mod system spec §5, §6: at most this many research ids, each at most this long. The API guard checks the same numbers. */
export const RESEARCH_MAX_COUNT = 512;
export const RESEARCH_ID_MAX = 64;

/** The API's cap for one earn field (api/src/schema.ts EARN_FIELD_MAX_BYTES; a test keeps them equal). A larger field is dropped on load and left out of a save, so a save never gets a 400. */
export const EARN_FIELD_MAX_BYTES = 32768;
export const EARN_PLAYER_FIELDS = ['stats', 'stickers', 'quests', 'earn'] as const;

const jsonBytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
const withinCap = (v: unknown): boolean => jsonBytes(v) <= EARN_FIELD_MAX_BYTES;

/** A plain object within the cap, copied (structuredClone makes `__proto__` an own key, never a prototype). Anything else: undefined. */
function resolveEarnObject(raw: unknown): Record<string, unknown> | undefined {
	return isPlainObject(raw) && withinCap(raw) ? structuredClone(raw) : undefined;
}

/** Strings only, once each. */
const stringsOnce = (raw: unknown[]): string[] => [...new Set(raw.filter((s): s is string => typeof s === 'string'))];

/**
 * `quests` with its two known keys checked: `done` stays only as a list of strings (once each), `pinned` only as a string or null. A bad key is dropped and
 * the rest is kept (unknown keys too). Engine review: `pinned: 123` or `done: 5` used to survive and then threw inside syncHotbar, so the world could not open.
 */
function resolveQuests(raw: unknown): EarnQuests | undefined {
	const q = resolveEarnObject(raw);
	if (q === undefined) return undefined;
	if ('done' in q) { if (Array.isArray(q.done)) q.done = stringsOnce(q.done); else delete q.done; }
	if ('pinned' in q && q.pinned !== null && typeof q.pinned !== 'string') delete q.pinned;
	return q as EarnQuests;
}

/**
 * `stats` with its known keys checked: `mined`, `placed` and `crafted` stay only as finite numbers; `made` only as a list of strings (once each).
 * A bad key is dropped and the rest is kept (unknown keys too).
 */
function resolveStats(raw: unknown): EarnStats | undefined {
	const st = resolveEarnObject(raw);
	if (st === undefined) return undefined;
	for (const k of ['mined', 'placed', 'crafted']) if (k in st && !(typeof st[k] === 'number' && Number.isFinite(st[k]))) delete st[k];
	if ('made' in st) { if (Array.isArray(st.made)) st.made = stringsOnce(st.made); else delete st.made; }
	return st as EarnStats;
}

/** Strings only, once each, within the cap. An empty list is a value. */
function resolveStickers(raw: unknown): string[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const out = stringsOnce(raw);
	return withinCap(out) ? out : undefined;
}

/** Strings of 1..64 characters, de-duplicated in order, the first 512. Not checked against the packs: an id of a removed pack is kept. */
function resolveResearch(raw: unknown): string[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const out = new Set<string>();
	for (const id of raw) {
		if (out.size >= RESEARCH_MAX_COUNT) break;
		if (typeof id === 'string' && id.length >= 1 && id.length <= RESEARCH_ID_MAX) out.add(id);
	}
	return out.size > 0 ? [...out] : undefined;
}

/** null stays null; an object with integer x, y, z is copied; anything else is undefined ("never granted"). */
function resolveTreasure(raw: unknown): { x: number; y: number; z: number } | null | undefined {
	if (raw === null) return null;
	if (!isPlainObject(raw)) return undefined;
	const { x, y, z } = raw;
	if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return undefined;
	return { x: x as number, y: y as number, z: z as number };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isTier(v: unknown): v is number {
	return Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MAX_PICKAXE_TIER;
}

/**
 * Turns whatever a save holds into usable counts, tools and mode (spec §10). The
 * companion of resolveHotbar: a save from before crafting, or one carrying junk,
 * loads with defaults instead of failing.
 *
 * - A count survives only under a live block name, as an integer >= 0. Zero is
 *   kept: a key touched down to 0 must not come back at a later start value.
 * - Tiers outside 0..MAX_PICKAXE_TIER are dropped; 0 is always owned.
 * - An equipped tier that is not owned becomes the highest owned one.
 * - mustMine is true only for a literal `true`.
 * - research keeps strings (de-duplicated, at most 512, each at most 64 long), known or not; treasure keeps a
 *   cell of integers or null (mod system spec §5, §6).
 * - The earn fields (`stats`, `stickers`, `quests`, `earn`; earn-every-block spec §5) are kept as copies when they have the right
 *   shape and are at most 32768 bytes of JSON; otherwise they are left out. An empty record or list is a value.
 */
export function resolvePlayerExtras(
	player: PlayerSave | undefined,
	mustMine: boolean | undefined,
): PlayerExtras {
	const inventory: Inventory = {};
	const rawInv: unknown = player?.inventory;
	if (isPlainObject(rawInv)) {
		for (const [name, count] of Object.entries(rawInv)) {
			// hasOwn, not a plain lookup: BLOCK_BY_NAME['constructor'] is Object's constructor.
			if (!Object.hasOwn(BLOCK_BY_NAME, name)) continue;
			if (!Number.isInteger(count) || (count as number) < 0) continue;
			inventory[name] = count as number;
		}
	}

	const rawTools: unknown = player?.tools;
	const owned = new Set<number>(DEFAULT_TOOLS.owned);
	let equipped: unknown = DEFAULT_TOOLS.equipped;
	if (isPlainObject(rawTools)) {
		if (Array.isArray(rawTools.owned)) {
			for (const t of rawTools.owned) if (isTier(t)) owned.add(t);
		}
		equipped = rawTools.equipped;
	}
	const ownedList = [...owned].sort((a, b) => a - b);
	const tools: PlayerTools = {
		owned: ownedList,
		equipped: isTier(equipped) && owned.has(equipped) ? equipped : ownedList[ownedList.length - 1],
	};

	const extras: PlayerExtras = { inventory, tools, mustMine: mustMine === true };
	const research = resolveResearch(player?.research);
	if (research) extras.research = research;
	const treasure = resolveTreasure(player?.treasure);
	if (treasure !== undefined) extras.treasure = treasure;
	const stats = resolveStats(player?.stats);
	if (stats) extras.stats = stats;
	const stickers = resolveStickers(player?.stickers);
	if (stickers) extras.stickers = stickers;
	const quests = resolveQuests(player?.quests);
	if (quests) extras.quests = quests;
	const earn = resolveEarnObject(player?.earn);
	if (earn) extras.earn = earn as EarnMark;
	return extras;
}
/**
 * The player part of a save. Always carries inventory and tools, defaults
 * included (crafting spec §10), as copies: the live objects keep changing while
 * a save is in flight. `research` and `treasure` follow the omit rule (mod system spec §6): a key is written once the player has
 * ever had a value (any research learned; `treasure` null or a cell) and left out only while it is undefined, so a world that
 * never had a pack saves exactly the old player. The earn fields (earn-every-block spec §5) follow the same rule, and one over 32768 bytes
 * is left out of this save (the API keeps its stored copy).
 */
export function playerSave(
	player: Pick<Player, 'position' | 'hotbar' | 'selected' | 'inventory' | 'tools'> & Partial<Pick<Player, 'research' | 'treasure' | 'stats' | 'stickers' | 'quests' | 'earn'>>,
	yaw: number,
	pitch: number,
): PlayerSave {
	const save: PlayerSave = {
		x: player.position[0],
		y: player.position[1],
		z: player.position[2],
		yaw,
		pitch,
		hotbar: player.hotbar,
		selected: player.selected,
		inventory: { ...player.inventory },
		tools: { owned: [...player.tools.owned], equipped: player.tools.equipped },
	};
	if (player.research && player.research.size > 0) save.research = [...player.research];
	if (player.treasure !== undefined) save.treasure = player.treasure === null ? null : { x: player.treasure.x, y: player.treasure.y, z: player.treasure.z };
	// An earn field over the API cap is left out of THIS save: the API keeps its stored copy (keepStoredExtras), so nothing is lost and no 400 loops.
	if (player.stats !== undefined && withinCap(player.stats)) save.stats = structuredClone(player.stats);
	if (player.stickers !== undefined && withinCap(player.stickers)) save.stickers = [...player.stickers];
	if (player.quests !== undefined && withinCap(player.quests)) save.quests = structuredClone(player.quests);
	if (player.earn !== undefined && withinCap(player.earn)) save.earn = structuredClone(player.earn);
	return save;
}
