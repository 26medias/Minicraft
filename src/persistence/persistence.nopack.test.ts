import { describe, it, expect, vi, afterEach } from 'vitest';
import { LocalStorageAdapter } from './localStorage';
import { CloudAdapter } from './cloud';
import { DualAdapter } from './dual';
import { AutoSave } from './autosave';
import type { WorldSave } from './adapter';
import { DEVPACK } from '../mods/devpack';

// "No pack, nothing changes" for saves (mod system spec §10, Review Focus 6): a world that never had a pack writes a
// byte-identical meta record, cloud body and autosave snapshot, with no `mods`, `research` or `treasure` key (not even null).
// The expected strings below were captured from the code BEFORE the mod fields existed (S4 worktree, 2026-10-09).

const ID = '11111111-1111-4111-8111-111111111111';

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

/** A save as the game writes it today: no pack, so no mods, research or treasure. */
function neverPack(version: 2 | 3): WorldSave {
	return {
		version,
		height: version === 3 ? 256 : 64,
		genVersion: version === 3 ? 4 : 1,
		id: ID,
		seed: 7,
		name: 'Castle',
		createdAt: 1000,
		updatedAt: 2000,
		player: { x: 1.5, y: 60, z: -2, yaw: 0.5, pitch: -0.25, hotbar: [1, 2, 3], selected: 1, inventory: { stone: 3 }, tools: { owned: [0, 1], equipped: 1 } },
		chunks: [],
		lights: [{ x: 1, y: 2, z: 3, color: '#fff' }],
		mustMine: false,
	};
}

const META: Record<2 | 3, string> = {
	2: '{"version":2,"id":"11111111-1111-4111-8111-111111111111","seed":7,"name":"Castle","createdAt":1000,"updatedAt":2000,"player":{"x":1.5,"y":60,"z":-2,"yaw":0.5,"pitch":-0.25,"hotbar":[1,2,3],"selected":1,"inventory":{"stone":3},"tools":{"owned":[0,1],"equipped":1}},"lights":[{"x":1,"y":2,"z":3,"color":"#fff"}],"mustMine":false,"lastSyncedGeneration":null}',
	3: '{"version":3,"id":"11111111-1111-4111-8111-111111111111","seed":7,"name":"Castle","createdAt":1000,"updatedAt":2000,"player":{"x":1.5,"y":60,"z":-2,"yaw":0.5,"pitch":-0.25,"hotbar":[1,2,3],"selected":1,"inventory":{"stone":3},"tools":{"owned":[0,1],"equipped":1}},"lights":[{"x":1,"y":2,"z":3,"color":"#fff"}],"mustMine":false,"lastSyncedGeneration":null,"height":256,"genVersion":4}',
};
const BODY: Record<2 | 3, string> = {
	2: '{"version":2,"id":"11111111-1111-4111-8111-111111111111","seed":7,"name":"Castle","createdAt":1000,"updatedAt":2000,"player":{"x":1.5,"y":60,"z":-2,"yaw":0.5,"pitch":-0.25,"hotbar":[1,2,3],"selected":1,"inventory":{"stone":3},"tools":{"owned":[0,1],"equipped":1}},"chunks":[],"lights":[{"x":1,"y":2,"z":3,"color":"#fff"}],"mustMine":false}',
	3: '{"version":3,"height":256,"genVersion":4,"id":"11111111-1111-4111-8111-111111111111","seed":7,"name":"Castle","createdAt":1000,"updatedAt":2000,"player":{"x":1.5,"y":60,"z":-2,"yaw":0.5,"pitch":-0.25,"hotbar":[1,2,3],"selected":1,"inventory":{"stone":3},"tools":{"owned":[0,1],"equipped":1}},"chunks":[],"lights":[{"x":1,"y":2,"z":3,"color":"#fff"}],"mustMine":false}',
};
const SNAPSHOT: Record<2 | 3, string> = {
	2: '{"version":2,"height":64,"genVersion":1,"id":"11111111-1111-4111-8111-111111111111","seed":7,"name":"Castle","createdAt":1000,"updatedAt":5000,"player":{"x":1.5,"y":60,"z":-2,"yaw":0.5,"pitch":-0.25,"hotbar":[1,2,3],"selected":1,"inventory":{"stone":3},"tools":{"owned":[0,1],"equipped":1}},"chunks":[],"lights":[],"mustMine":false}',
	3: '{"version":3,"height":256,"genVersion":4,"id":"11111111-1111-4111-8111-111111111111","seed":7,"name":"Castle","createdAt":1000,"updatedAt":5000,"player":{"x":1.5,"y":60,"z":-2,"yaw":0.5,"pitch":-0.25,"hotbar":[1,2,3],"selected":1,"inventory":{"stone":3},"tools":{"owned":[0,1],"equipped":1}},"chunks":[],"lights":[],"mustMine":false}',
};

const metaKey = (v: 2 | 3) => `minicraft:v${v}:world:${ID}:meta`;

function stubFetchCapturingBody(): { body: () => string } {
	let body = '';
	vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
		body = String(init?.body);
		return { ok: true, status: 200, headers: { get: () => '5' }, json: async () => ({ generation: '5' }) };
	});
	return { body: () => body };
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('the saves of a world that never had a pack (production shape)', () => {
	it('the nopack project really has the flag off', () => {
		expect(DEVPACK).toBe(false);
	});

	for (const v of [2, 3] as const) {
		it(`v${v}: the localStorage meta record is byte-identical to the pre-mods one`, () => {
			// Catches: a `mods: undefined`-style key that JSON.stringify keeps as null, or any new key in the record.
			const storage = new MemStorage();
			new LocalStorageAdapter(storage as unknown as Storage).saveLocalSync(neverPack(v));
			expect(storage.getItem(metaKey(v))).toBe(META[v]);
		});

		it(`v${v}: the cloud PUT body is byte-identical to the pre-mods one`, async () => {
			// Catches: `mods: save.mods ?? null` (or any default) in the body.
			const cap = stubFetchCapturingBody();
			await new CloudAdapter('https://api.test').saveWorld(neverPack(v));
			expect(cap.body()).toBe(BODY[v]);
		});

		it(`v${v}: the dual store writes the same meta record and body`, async () => {
			const storage = new MemStorage();
			const cap = stubFetchCapturingBody();
			const dual = new DualAdapter(new LocalStorageAdapter(storage as unknown as Storage), new CloudAdapter('https://api.test'));
			await dual.saveWorld(neverPack(v));
			// The dual store stamps the cloud generation into the meta after the PUT; nothing else may differ.
			expect({ ...JSON.parse(storage.getItem(metaKey(v))!), lastSyncedGeneration: null }).toEqual(JSON.parse(META[v]));
			expect(Object.keys(JSON.parse(storage.getItem(metaKey(v))!))).toEqual(Object.keys(JSON.parse(META[v])));
			expect(cap.body()).toBe(BODY[v]);
		});

		it(`v${v}: the autosave snapshot is byte-identical and has no mods key, even with no getter or a getter returning undefined`, async () => {
			// Catches: the snapshot listing `mods: this.getMods?.()` (a present key holding undefined), and a snapshot
			// that gains `research` / `treasure` when the player has none.
			vi.useFakeTimers();
			vi.setSystemTime(5000);
			vi.stubGlobal('window', { addEventListener() {} });
			vi.stubGlobal('document', { addEventListener() {}, visibilityState: 'visible' });
			for (const getMods of [undefined, () => undefined]) {
				let snap: WorldSave | undefined;
				const adapter = {
					saveWorld: async (s: WorldSave) => {
						snap = s;
						return { local: 'ok', cloud: 'skipped' } as const;
					},
					loadWorld: async () => null,
					listWorlds: async () => [],
					deleteWorld: async () => {},
				};
				const world = { seed: 7, height: v === 3 ? 256 : 64, genVersion: v === 3 ? 4 : 1, saveVersion: v, modifiedChunks: () => [] };
				const auto = new AutoSave(adapter, world as never, () => neverPack(v).player, { id: ID, name: 'Castle', createdAt: 1000 }, () => {}, () => [], getMods);
				auto.markDirty();
				await auto.flush();
				expect(JSON.stringify(snap)).toBe(SNAPSHOT[v]);
				expect(Object.keys(snap!)).not.toContain('mods');
				expect('research' in snap!.player).toBe(false);
				expect('treasure' in snap!.player).toBe(false);
			}
		});
	}
});
