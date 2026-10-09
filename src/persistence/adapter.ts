import type { BlockId } from '../data/blocks.data';
import type { WorldHeight } from '../engine/world/coords';
import type { Inventory, PlayerTools } from '../data/crafting.data';

export type PlayerSave = {
	x: number;
	y: number;
	z: number;
	yaw: number;
	pitch: number;
	hotbar: BlockId[];
	selected: number;
	/** Crafting counts by block name. Absent in saves from before crafting. */
	inventory?: Inventory;
	/** Owned and equipped pickaxe tiers. Absent in saves from before crafting. */
	tools?: PlayerTools;
	/** Learned research ids (mod system spec §5). Absent = none ever learned; unknown ids are kept on load. */
	research?: string[];
	/** The solo treasure block (spec §8): undefined = never granted, null = granted but not placed, else where it stands. */
	treasure?: { x: number; y: number; z: number } | null;
};

export type WorldSummary = {
	id: string;
	seed: number;
	name: string;
	createdAt: number;
	updatedAt: number;
	origin: 'cloud' | 'local';
	sizeBytes?: number;
	/** Cloud object whose metadata could not be read. Listed anyway — never skipped. */
	degraded?: boolean;
	/** Save format the record lives in. */
	version: 2 | 3;
	/** Absent on a degraded cloud row, and on a v3 row whose stored height is not 64|256. */
	height?: WorldHeight;
};

export type RawChunk = {
	cx: number;
	cz: number;
	blocks: Uint16Array;
	/** Optional sparse fluid metadata (flow voxels only). Absent on legacy saves. */
	fluidMeta?: Map<number, number>;
};

export type LightSave = { x: number; y: number; z: number; color: string };

/** Chunks already in wire form, so a composing adapter encodes once for both legs. */
export type EncodedChunk = { cx: number; cz: number; blocks: string; fluidMeta?: string };

export type SaveResult = {
	local: 'ok' | 'quota' | 'error';
	cloud: 'ok' | 'failed' | 'skipped';
};

// Callers always see decoded RawChunk[]. Encoding is handled internally by the adapter.
export type WorldSave = {
	/** Fixed for the life of a world. 2 = legacy 64-high namespace, 3 = tall. */
	version: 2 | 3;
	/** Authoritative for every array size. A v2 record is normalised to 64 on load. */
	height: WorldHeight;
	genVersion: number;
	/** Immutable identity. The seed is worldgen input only — two worlds may share one. */
	id: string;
	seed: number;
	name: string;
	createdAt: number;
	updatedAt: number;
	player: PlayerSave;
	chunks: RawChunk[]; // decoded on load, encoded by the adapter on save
	lights?: LightSave[];
	/** "Must mine to build". Fixed for the life of a world; absent = false. */
	mustMine?: boolean;
	/** GCS generation this copy was derived from; null when never synced. */
	lastSyncedGeneration?: string | null;
	/** Mod packs (spec §6): which are on in this world and their keyed storage. Absent = the world never had a pack on. */
	mods?: { enabled: string[]; storage: Record<string, Record<string, unknown>> };
};

/**
 * What DualAdapter.loadWorld returns. `localWon` is true only when the copies had
 * identical chunks, differed in player or mode, and the newer local copy was kept:
 * the cloud has not seen it yet, so the caller must schedule an upload
 * (`autosave.markDirty()`). Crafting spec §10.
 */
export type LoadedWorld = WorldSave & { localWon?: boolean };

export interface PersistenceAdapter {
	loadWorld(id: string): Promise<WorldSave | null>;
	saveWorld(save: WorldSave, pre?: EncodedChunk[]): Promise<SaveResult>;
	listWorlds(): Promise<WorldSummary[]>;
	deleteWorld(id: string): Promise<void>;
}
