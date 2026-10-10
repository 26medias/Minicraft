/**
 * minicraft-bot: write bots that join a Minicraft multiplayer world (Node ≥ 22). Built from the game's
 * own world, net and worldgen modules (`npm run build:bot` in the Minicraft repo). See README.md.
 */
import { Chunk } from '../../../src/engine/world/chunk';
import { generateChunk, worldProfile } from '../../../src/engine/world/generation';
import { craftedOnlySet } from '../../../src/game/inventory';
import { ACTIVE_PACKS } from '../../../src/mods/registry';

export { BotClient } from './bot-client';
export type { BotClientOptions, BotEvents, BotPlayer, ConnectOptions, ConnectResult, JournalEntry, PoseInput, WalkResult, WebSocketCtor } from './bot-client';
export { BotWorld, CORE_CATALOG_MAX, blockId, blockName, blockNames, raycastVoxel } from './bot-world';
export type { BlockChangeListener, Pose, Vec3 } from './bot-world';
export { BlockedError, NotConnectedError, OutdatedClientError, ReplacedError, ServerRefusedError, TagError } from './errors';
export type { TagFailCode } from './errors';
export type { TagErrCode } from '../../../src/net/protocol';
export type { TagInput, TagResult } from './geotag-wire';
export type { GeoTag, TagLimits } from '../../../src/net/protocol';
export type { GeoBox } from '../../../src/net/geotag-box';
export { boxOf, boxContains, boxOverlaps, boxSpanX, boxCentreX, boxError } from '../../../src/net/geotag-box';
export { roadTag, intersectionTag, roadEndTag, doorTag, linkTag, isOpenRoadEnd } from './geotag-types';
export type { Dir, TagBase } from './geotag-types';
export type { GeotagEvents, GeotagView, TagFilter, TagPatch } from './geotags';
export { CLIENT_VERSION, POS_EVERY_MS } from '../../../src/net/protocol';
/** Planet worlds (gen ≥ 3) wrap east–west: x = 511 is next to x = 0. Canonical x is 0 … 511. */
export { wrapX, wrapDeltaX } from '../../../src/engine/world/coords';
export { worldWraps, isKnownGen, NEWEST_GEN_VERSION } from '../../../src/engine/world/generation';
export type { EditOut, FxMsg, LeavingMsg, Spawn, WorldListing } from '../../../src/net/protocol';
export { EYE_HEIGHT, FLY_SPEED, WALK_SPEED } from '../../../src/game/player-constants';
/** The catalog's solidity rules, as pure functions of a block id (the same ones `BotWorld.isSolid` / `isLiquid` use). */
export { isLiquid as isLiquidId, isSolid as isSolidId } from '../../../src/data/blocks.data';
export type { VoxelHit } from '../../../src/engine/input/raycast';
/** Blocks the world generator places (a bot can mine only these). */
export { WORLDGEN_BLOCKS } from '../../../src/data/crafting.data';
/** Blocks only crafting makes (never mined, never held by a bot): the core list plus the compiled packs' crafted-only blocks (mod system spec §5). */
export const CRAFTED_ONLY: readonly string[] = Object.freeze([...craftedOnlySet(ACTIVE_PACKS)]);
/** Toy TNT: the game's blast cells for flatten/tunnel TNT, TNT specs (radius, fuse) and the crafting recipes. Read-only. */
/** Pickaxes (read-only): the game's tiers, mining time and area-break cells (a w × h × d box on the hit face). */
export { PICKAXES, AREA_FLOOR_ARMED, AREA_FLOOR_HELD } from '../../../src/data/crafting.data';
export type { PickaxeDef, PickaxeTier } from '../../../src/data/crafting.data';
export { miningDuration, isMultiBlock } from '../../../src/game/tools';
export type { Face } from '../../../src/data/blocks.base.data';
export { blastCells, tntSpec, RECIPES, FLATTEN_HEIGHT, TUNNEL_LENGTH } from './blast';
export type { BlastToy, BlastWorld, Cell, Ingredient, Recipe, TntSpec, TunnelDir } from './blast';
import { areaCells as gameAreaCells } from '../../../src/game/tools';
import type { Face } from '../../../src/data/blocks.base.data';
import type { PickaxeTier } from '../../../src/data/crafting.data';
import { spawnV3 } from '../../../src/engine/world/v3/spawn';
/** The world's generated spawn column, the point "first" joins spawn at (the game uses spawnV3 on every gen). brain2 spec §6. */
export function worldSpawn(seed: number, _gen: number): { x: number; z: number } {
	// The game's resolveMpSpawn uses spawnV3 for 'first' joins on every gen (mp-spawn.ts:27); so does this.
	const s = spawnV3(seed);
	return { x: s.x, z: s.z };
}

/**
 * The block ids of one generated chunk (before any player edit), exactly as the game generates it:
 * 16 × height × 16, indexed `y·256 + z·16 + x` (local x, z). `gen` is the world's generator version.
 */
export function generateChunkBlocks(seed: number, gen: number, cx: number, cz: number): Uint16Array {
	const c = new Chunk(cx, cz, worldProfile(gen).height);
	generateChunk(c, seed, gen);
	return c.blocks;
}

/**
 * The game's area-break cells for a pickaxe (every cell, air included): a w × h plane centred on `target` on the hit
 * `face`, `d` deep away from the player (the face's opposite direction). Same order as the game.
 */
export function areaCells(target: { x: number; y: number; z: number }, face: Face, tier: PickaxeTier): Array<{ x: number; y: number; z: number }> {
	return gameAreaCells(target, face, tier);
}
