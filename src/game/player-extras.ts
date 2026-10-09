import { BLOCK_BY_NAME } from '../data/blocks.data';
import { DEFAULT_TOOLS, MAX_PICKAXE_TIER, type Inventory, type PlayerTools } from '../data/crafting.data';
import type { PlayerSave } from '../persistence/adapter';
import type { Player } from './player';

/**
 * `research` and `treasure` are present only when the save held a valid value (never as `undefined`), so a world with no pack
 * resolves to exactly the old three fields. `treasure: null` is a value: granted, not placed.
 */
export type PlayerExtras = {
	inventory: Inventory; tools: PlayerTools; mustMine: boolean;
	research?: string[];
	treasure?: { x: number; y: number; z: number } | null;
};

/** Mod system spec §5, §6: at most this many research ids, each at most this long. The API guard checks the same numbers. */
export const RESEARCH_MAX_COUNT = 512;
export const RESEARCH_ID_MAX = 64;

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
	return extras;
}
/**
 * The player part of a save. Always carries inventory and tools, defaults
 * included (crafting spec §10), as copies: the live objects keep changing while
 * a save is in flight. `research` and `treasure` follow the omit rule (mod system spec §6): a key is written once the player has
 * ever had a value (any research learned; `treasure` null or a cell) and left out only while it is undefined, so a world that
 * never had a pack saves exactly the old player.
 */
export function playerSave(
	player: Pick<Player, 'position' | 'hotbar' | 'selected' | 'inventory' | 'tools'> & Partial<Pick<Player, 'research' | 'treasure'>>,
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
	return save;
}
