import { describe, it, expect, beforeEach } from 'vitest';
import { LocalStorageAdapter } from './localStorage';
import { CloudAdapter } from './cloud';
import { DualAdapter } from './dual';
import type { PlayerSave, WorldSave } from './adapter';

// The four optional earn save fields (earn-every-block spec §5). Omit rule: a field is sent once the world has EVER had a value and omitted
// only when undefined. `{}` and `[]` are values and are never dropped or refilled.

const ID = '11111111-1111-4111-8111-111111111111';
const BLOCKS_PER_CHUNK = 16 * 64 * 16;
const FIELDS = ['stats', 'stickers', 'quests', 'earn'] as const;
const VALUE: Required<Pick<PlayerSave, (typeof FIELDS)[number]>> = {
	stats: { mined: 12, made: ['glass'], futureKey: 1 },
	stickers: ['pick_1'],
	quests: { done: ['ob_dig'], pinned: null },
	earn: { v: 1 },
};
const EMPTY: Required<Pick<PlayerSave, (typeof FIELDS)[number]>> = { stats: {}, stickers: [], quests: {}, earn: {} };

class MemStorage {
	private store = new Map<string, string>();
	getItem(k: string) {
		return this.store.get(k) ?? null;
	}
	setItem(k: string, v: string) {
		this.store.set(k, v);
	}
	removeItem(k: string) {
		this.store.delete(k);
	}
	key(i: number) {
		return [...this.store.keys()][i] ?? null;
	}
	get length() {
		return this.store.size;
	}
}

function save(over: Partial<WorldSave> = {}, player: Partial<PlayerSave> = {}): WorldSave {
	const blocks = new Uint16Array(BLOCKS_PER_CHUNK);
	blocks[0] = 3;
	return {
		version: 2,
		height: 64,
		genVersion: 1,
		id: ID,
		seed: 1,
		name: 'Castle',
		createdAt: 1000,
		updatedAt: 2000,
		player: { x: 0, y: 60, z: 0, yaw: 0, pitch: 0, hotbar: [1], selected: 0, ...player },
		chunks: [{ cx: 0, cz: 0, blocks }],
		...over,
	};
}

describe('LocalStorageAdapter: earn fields', () => {
	for (const version of [2, 3] as const) {
		it(`v${version}: all four fields survive a save and a load`, async () => {
			// Catches: the adapter whitelisting player fields (it stores `player` whole today).
			const local = new LocalStorageAdapter(new MemStorage() as unknown as Storage);
			const tall: Partial<WorldSave> = version === 3 ? { version: 3, height: 256, genVersion: 4, chunks: [] } : {};
			await local.saveWorld(save(tall, { ...VALUE }));
			const got = await local.loadWorld(ID);
			for (const f of FIELDS) expect(got!.player[f], f).toEqual(VALUE[f]);
		});
	}
});

describe('DualAdapter: the earn fields in the same-chunks arbitration', () => {
	let local: LocalStorageAdapter;
	beforeEach(() => {
		local = new LocalStorageAdapter(new MemStorage() as unknown as Storage);
	});

	const cloudHolding = (copy: WorldSave): CloudAdapter =>
		({
			loadWorld: async () => ({ ...copy, lastSyncedGeneration: '9' }),
			saveWorld: async () => ({ local: 'ok', cloud: 'ok' }),
			listWorlds: async () => [],
			deleteWorld: async () => {},
			markUnsynced: () => {},
			generationFor: () => undefined,
			encode: (s: WorldSave) => local.encode(s),
		}) as unknown as CloudAdapter;

	/** Local copy written at `localAt`, cloud copy at 2000 (same chunks, other stamp: the arbitration branch). */
	async function load(localCopy: WorldSave, cloudCopy: WorldSave) {
		await local.saveWorld(localCopy);
		return new DualAdapter(local, cloudHolding(cloudCopy)).loadWorld(ID);
	}
	const newer = (over: Partial<WorldSave> = {}, player: Partial<PlayerSave> = {}) => save({ updatedAt: 3000, ...over }, player);
	const older = (over: Partial<WorldSave> = {}, player: Partial<PlayerSave> = {}) => save({ updatedAt: 2000, ...over }, player);

	for (const f of FIELDS) {
		it(`a newer local copy that only gained ${f} wins (samePlayerAndMode sees it)`, async () => {
			// Catches: a compare that ignores the field: the older cloud copy wins on reload and the progress is gone.
			const got = await load(newer({}, { [f]: VALUE[f] }), older());
			expect(got!.localWon).toBe(true);
			expect(got!.player[f]).toEqual(VALUE[f]);
		});

		it(`a local copy from an old bundle (no ${f}) is refilled from the cloud (fillMissingFrom)`, async () => {
			// Catches: a mirror of the API guard that forgets the field: an old bundle's autosave would erase it.
			const got = await load(newer({}, { x: 5 }), older({}, { [f]: VALUE[f] }));
			expect(got!.localWon).toBe(true);
			expect(got!.player[f]).toEqual(VALUE[f]);
		});

		it(`an empty ${f} on the local copy REPLACES the cloud value`, async () => {
			// Catches: fillMissingFrom treating {} or [] as missing (Review Focus 1).
			const got = await load(newer({}, { [f]: EMPTY[f] }), older({}, { [f]: VALUE[f] }));
			expect(got!.localWon).toBe(true);
			expect(got!.player[f]).toEqual(EMPTY[f]);
		});
	}
});
