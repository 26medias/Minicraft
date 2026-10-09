import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LocalStorageAdapter } from './localStorage';
import { CloudAdapter } from './cloud';
import { DualAdapter } from './dual';
import { AutoSave } from './autosave';
import type { PlayerSave, WorldSave } from './adapter';

// The three optional mod-system save fields (spec §6): WorldSave.mods, PlayerSave.research, PlayerSave.treasure.
// Omit rule: a field is sent once the world has EVER had a value and omitted only when undefined. `treasure: null`,
// `research: []` and `mods: { enabled: [], storage: {} }` are values and are never dropped or refilled.
// The "never had a pack" byte-identity lives in persistence.nopack.test.ts.

const ID = '11111111-1111-4111-8111-111111111111';
const BLOCKS_PER_CHUNK = 16 * 64 * 16;
const MODS = { enabled: ['probe'], storage: { probe: { best: 3, 'wave:1': [1, 2] } } };
const EMPTY_MODS = { enabled: [], storage: {} };
const AT = { x: 4, y: 70, z: -9 };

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

const META_KEY = `minicraft:v2:world:${ID}:meta`;

describe('LocalStorageAdapter: mods, research and treasure', () => {
	let storage: MemStorage;
	let local: LocalStorageAdapter;
	beforeEach(() => {
		storage = new MemStorage();
		local = new LocalStorageAdapter(storage as unknown as Storage);
	});

	for (const version of [2, 3] as const) {
		const tall: Partial<WorldSave> = version === 3 ? { version: 3, height: 256, genVersion: 4, chunks: [] } : {};
		const key = `minicraft:v${version}:world:${ID}:meta`;
		const raw = () => JSON.parse(storage.getItem(key)!);

		it(`v${version}: round-trips all three fields`, async () => {
			// Catches: the meta writer listing fields by hand and leaving `mods` out.
			await local.saveWorld(save({ ...tall, mods: MODS }, { research: ['probe_research'], treasure: AT }));
			const got = await local.loadWorld(ID);
			expect(got!.mods).toEqual(MODS);
			expect(got!.player.research).toEqual(['probe_research']);
			expect(got!.player.treasure).toEqual(AT);
			expect(raw().mods).toEqual(MODS);
		});

		it(`v${version}: a save from before the mod system loads with all three undefined`, async () => {
			await local.saveWorld(save(tall));
			const got = await local.loadWorld(ID);
			expect(got!.mods).toBeUndefined();
			expect(got!.player.research).toBeUndefined();
			expect(got!.player.treasure).toBeUndefined();
			expect('mods' in raw()).toBe(false);
		});

		it(`v${version}: treasure null is written and read back as null (granted, not placed)`, async () => {
			// Catches: dropping null as if it were undefined, which re-opens the one-time grant.
			await local.saveWorld(save(tall, { treasure: null }));
			expect(raw().player.treasure).toBeNull();
			expect((await local.loadWorld(ID))!.player.treasure).toBeNull();
		});

		it(`v${version}: a later save REPLACES stored values: last pack off, treasure mined back, research cleared`, async () => {
			// Catches (Review Focus 5): a writer that merges with the stored record or skips empty values.
			await local.saveWorld(save({ ...tall, mods: MODS }, { research: ['a'], treasure: AT }));
			await local.saveWorld(save({ ...tall, mods: EMPTY_MODS, updatedAt: 3000 }, { research: [], treasure: null }));
			const got = await local.loadWorld(ID);
			expect(got!.mods).toEqual(EMPTY_MODS);
			expect(got!.player.research).toEqual([]);
			expect(got!.player.treasure).toBeNull();
		});
	}

	it('keeps a mods record with an unknown pack and a storage value of any JSON shape', async () => {
		const mods = { enabled: ['gone_pack'], storage: { gone_pack: { k: { nested: [1, null, 'x'] } } } };
		await local.saveWorld(save({ mods }));
		expect((await local.loadWorld(ID))!.mods).toEqual(mods);
	});
});

describe('CloudAdapter: mods, research and treasure', () => {
	afterEach(() => vi.unstubAllGlobals());

	function stubFetch(...responses: unknown[]) {
		const calls: { url: string; init?: RequestInit }[] = [];
		let i = 0;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string, init?: RequestInit) => {
				calls.push({ url, init });
				return responses[Math.min(i++, responses.length - 1)];
			}),
		);
		return calls;
	}
	const res = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: { get: () => '7' }, json: async () => body });
	const bodyOf = (c: { init?: RequestInit }) => JSON.parse(String(c.init!.body));

	it('sends mods at the top level and research and treasure inside player', async () => {
		// Catches: a body list without `mods` (the cloud never learns the pack is on).
		const calls = stubFetch(res({ generation: '7' }));
		await new CloudAdapter('https://api.test').saveWorld(save({ mods: MODS }, { research: ['r'], treasure: AT }));
		const body = bodyOf(calls[0]);
		expect(body.mods).toEqual(MODS);
		expect(body.player.research).toEqual(['r']);
		expect(body.player.treasure).toEqual(AT);
	});

	it('sends treasure null, research [] and an empty mods record: they are values, not absences', async () => {
		// Catches: `if (save.mods?.enabled.length)` style tests, which would let the API guard resurrect the stored values.
		const calls = stubFetch(res({ generation: '7' }));
		await new CloudAdapter('https://api.test').saveWorld(save({ mods: EMPTY_MODS }, { research: [], treasure: null }));
		const body = bodyOf(calls[0]);
		expect(body.mods).toEqual(EMPTY_MODS);
		expect(body.player.research).toEqual([]);
		expect(body.player.treasure).toBeNull();
		expect('treasure' in body.player).toBe(true);
	});

	it('omits the keys when the save has none', async () => {
		const calls = stubFetch(res({ generation: '7' }));
		await new CloudAdapter('https://api.test').saveWorld(save());
		const body = bodyOf(calls[0]);
		expect('mods' in body).toBe(false);
		expect('research' in body.player).toBe(false);
		expect('treasure' in body.player).toBe(false);
	});

	for (const version of [2, 3] as const) {
		const wireBase = (extra: object) => ({
			version,
			...(version === 3 ? { height: 256, genVersion: 4 } : {}),
			id: ID,
			seed: 1,
			name: 'Castle',
			createdAt: 1,
			updatedAt: 2,
			player: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, hotbar: [], selected: 0, ...((extra as { player?: object }).player ?? {}) },
			chunks: [],
			...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'player')),
		});

		it(`v${version}: decodes mods, research and treasure from the wire`, async () => {
			// Catches: a decode list without `mods` (the pack is on in the cloud and off after the load).
			stubFetch(res(wireBase({ mods: MODS, player: { research: ['r'], treasure: AT } })));
			const got = await new CloudAdapter('https://api.test').loadWorld(ID);
			expect(got!.mods).toEqual(MODS);
			expect(got!.player.research).toEqual(['r']);
			expect(got!.player.treasure).toEqual(AT);
		});

		it(`v${version}: decodes empty values as they are, and an old body as undefined`, async () => {
			stubFetch(res(wireBase({ mods: EMPTY_MODS, player: { research: [], treasure: null } })));
			const a = await new CloudAdapter('https://api.test').loadWorld(ID);
			expect(a!.mods).toEqual(EMPTY_MODS);
			expect(a!.player.research).toEqual([]);
			expect(a!.player.treasure).toBeNull();
			stubFetch(res(wireBase({})));
			const b = await new CloudAdapter('https://api.test').loadWorld(ID);
			expect(b!.mods).toBeUndefined();
			expect('mods' in b!).toBe(false);
			expect(b!.player.research).toBeUndefined();
			expect(b!.player.treasure).toBeUndefined();
		});
	}
});

describe('AutoSave: the snapshot lists the mod fields', () => {
	beforeEach(() => {
		vi.stubGlobal('window', { addEventListener() {} });
		vi.stubGlobal('document', { addEventListener() {}, visibilityState: 'visible' });
	});
	afterEach(() => vi.unstubAllGlobals());

	function run(getPlayer: () => PlayerSave, getMods?: () => WorldSave['mods']) {
		const saved: WorldSave[] = [];
		const adapter = {
			saveWorld: async (s: WorldSave) => {
				saved.push(s);
				return { local: 'ok', cloud: 'skipped' } as const;
			},
			saveLocalSync: (s: WorldSave) => void saved.push(s),
			loadWorld: async () => null,
			listWorlds: async () => [],
			deleteWorld: async () => {},
		};
		const world = { seed: 1, height: 64, genVersion: 1, saveVersion: 2, modifiedChunks: () => [] };
		const auto = new AutoSave(adapter, world as never, getPlayer, { id: ID, name: 'w', createdAt: 0 }, () => {}, () => [], getMods);
		return { auto, saved };
	}
	const PLAYER: PlayerSave = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, hotbar: [], selected: 0 };

	it('takes mods from the getter and research and treasure from the player', async () => {
		// Catches: a snapshot that never asks for mods, or one that rebuilds the player and loses its extra fields.
		const { auto, saved } = run(() => ({ ...PLAYER, research: ['r'], treasure: AT }), () => MODS);
		auto.markDirty();
		await auto.flush();
		expect(saved[0].mods).toEqual(MODS);
		expect(saved[0].player.research).toEqual(['r']);
		expect(saved[0].player.treasure).toEqual(AT);
	});

	it('passes through empty values: an empty mods record, research [] and treasure null', async () => {
		// Catches: `getMods?.() || undefined` and similar, which would turn "last pack off" into "never had one".
		const { auto, saved } = run(() => ({ ...PLAYER, research: [], treasure: null }), () => EMPTY_MODS);
		auto.markDirty();
		await auto.flush();
		expect(saved[0].mods).toEqual(EMPTY_MODS);
		expect(saved[0].player.research).toEqual([]);
		expect(saved[0].player.treasure).toBeNull();
	});

	it('asks the getter at every save, so a switch-off between two saves shows', async () => {
		let mods: WorldSave['mods'] = MODS;
		const { auto, saved } = run(() => PLAYER, () => mods);
		auto.markDirty();
		await auto.flush();
		mods = EMPTY_MODS;
		auto.markDirty();
		await auto.flush();
		expect(saved.map((s) => s.mods)).toEqual([MODS, EMPTY_MODS]);
	});

	it('the pagehide write carries mods too', () => {
		const { auto, saved } = run(() => PLAYER, () => MODS);
		auto.markDirty();
		auto.flushLocalSync();
		expect(saved[0].mods).toEqual(MODS);
	});

	it('writes no mods key when the getter answers undefined', async () => {
		const { auto, saved } = run(() => PLAYER, () => undefined);
		auto.markDirty();
		await auto.flush();
		expect('mods' in saved[0]).toBe(false);
	});
});

describe('DualAdapter: the mod fields in the same-chunks arbitration', () => {
	let storage: MemStorage;
	let local: LocalStorageAdapter;
	beforeEach(() => {
		storage = new MemStorage();
		local = new LocalStorageAdapter(storage as unknown as Storage);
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

	it('a newer local copy that only switched a pack on wins and is flagged for upload', async () => {
		// Catches: a compare that ignores `mods`: the older cloud copy wins on reload and the pack is off again.
		const got = await load(newer({ mods: MODS }), older());
		expect(got!.localWon).toBe(true);
		expect(got!.mods).toEqual(MODS);
	});

	it('an older local copy loses to the cloud copy and its mods are the cloud ones', async () => {
		const got = await load(older({ mods: EMPTY_MODS }), newer({ mods: MODS }));
		expect(got!.localWon).toBeUndefined();
		expect(got!.mods).toEqual(MODS);
	});

	it('last pack off REPLACES the cloud value (Review Focus 5)', async () => {
		// Catches: fillMissingFrom treating an empty record as missing and refilling the old one from the cloud.
		const got = await load(newer({ mods: EMPTY_MODS }), older({ mods: MODS }));
		expect(got!.localWon).toBe(true);
		expect(got!.mods).toEqual(EMPTY_MODS);
	});

	it('mined-back treasure (null) REPLACES a cloud position (Review Focus 5)', async () => {
		const got = await load(newer({}, { treasure: null }), older({}, { treasure: AT }));
		expect(got!.localWon).toBe(true);
		expect(got!.player.treasure).toBeNull();
	});

	it('a placed treasure replaces a cloud null', async () => {
		const got = await load(newer({}, { treasure: AT }), older({}, { treasure: null }));
		expect(got!.localWon).toBe(true);
		expect(got!.player.treasure).toEqual(AT);
	});

	it('research [] replaces a cloud list; a longer local list wins over a shorter cloud one', async () => {
		const a = await load(newer({}, { research: [] }), older({}, { research: ['x'] }));
		expect(a!.localWon).toBe(true);
		expect(a!.player.research).toEqual([]);
		const b = await load(newer({}, { research: ['x', 'y'] }), older({}, { research: ['x'] }));
		expect(b!.localWon).toBe(true);
		expect(b!.player.research).toEqual(['x', 'y']);
	});

	it('undefined and the empty value differ: null / [] / empty mods against nothing', async () => {
		// Catches: a compare that normalises undefined to null / [] / {} (a first switch-off would look like no change).
		const t = await load(newer({}, { treasure: null }), older());
		expect(t!.localWon).toBe(true);
		expect(t!.player.treasure).toBeNull();
		const r = await load(newer({}, { research: [] }), older());
		expect(r!.localWon).toBe(true);
		expect(r!.player.research).toEqual([]);
		const m = await load(newer({ mods: EMPTY_MODS }), older());
		expect(m!.localWon).toBe(true);
		expect(m!.mods).toEqual(EMPTY_MODS);
	});

	it('an old client that stripped everything is refilled from the cloud', async () => {
		// The old bundle re-saved without the new fields but did walk (x differs), and its copy is newer.
		const cloud = older({ mods: MODS }, { research: ['r'], treasure: AT });
		const got = await load(newer({}, { x: 5 }), cloud);
		expect(got!.localWon).toBe(true);
		expect(got!.player.x).toBe(5);
		expect(got!.mods).toEqual(MODS);
		expect(got!.player.research).toEqual(['r']);
		expect(got!.player.treasure).toEqual(AT);
	});

	it('refills each stripped field on its own, and treasure null is kept as a value', async () => {
		const cloud = older({ mods: MODS }, { research: ['r'], treasure: AT });
		const got = await load(newer({}, { x: 5, treasure: null }), cloud);
		expect(got!.player.treasure).toBeNull();
		expect(got!.player.research).toEqual(['r']);
		expect(got!.mods).toEqual(MODS);
	});

	it('a stripped copy that changed nothing else is not a difference: the cloud copy is adopted whole', async () => {
		// Catches: comparing before filling, which would call a stripped copy "different" and let it win.
		const cloud = older({ mods: MODS }, { research: ['r'], treasure: AT });
		const got = await load(newer(), cloud);
		expect(got!.localWon).toBeUndefined();
		expect(got!.mods).toEqual(MODS);
		expect(got!.player.treasure).toEqual(AT);
	});

	it('equal mods in another key order are the same state', async () => {
		const a = { enabled: ['p', 'q'], storage: { p: { a: 1, b: 2 }, q: { c: [1, { d: 1, e: 2 }] } } };
		const b = { enabled: ['p', 'q'], storage: { q: { c: [1, { e: 2, d: 1 }] }, p: { b: 2, a: 1 } } };
		const got = await load(newer({ mods: a }), older({ mods: b }));
		expect(got!.localWon).toBeUndefined();
	});

	it('a changed storage value, a changed enabled list and a changed research order each differ', async () => {
		const storageChanged = { enabled: ['probe'], storage: { probe: { best: 4, 'wave:1': [1, 2] } } };
		expect((await load(newer({ mods: storageChanged }), older({ mods: MODS })))!.localWon).toBe(true);
		const enabledChanged = { enabled: ['probe', 'other'], storage: MODS.storage };
		expect((await load(newer({ mods: enabledChanged }), older({ mods: MODS })))!.localWon).toBe(true);
		expect((await load(newer({}, { research: ['b', 'a'] }), older({}, { research: ['a', 'b'] })))!.localWon).toBe(true);
		// A key added on either side is a difference (a compare that walks only one side's keys would miss it).
		const extra = { enabled: ['probe'], storage: { probe: { best: 3, 'wave:1': [1, 2], added: true } } };
		expect((await load(newer({ mods: MODS }), older({ mods: extra })))!.localWon).toBe(true);
		expect((await load(newer({ mods: extra }), older({ mods: MODS })))!.localWon).toBe(true);
	});

	it('treasure positions compare by value', async () => {
		const same = await load(newer({}, { treasure: { ...AT } }), older({}, { treasure: { ...AT } }));
		expect(same!.localWon).toBeUndefined();
		const moved = await load(newer({}, { treasure: { ...AT, y: AT.y + 1 } }), older({}, { treasure: AT }));
		expect(moved!.localWon).toBe(true);
	});

	it('copies that never had a pack stay equal: no localWon, nothing invented', async () => {
		const got = await load(newer(), older());
		expect(got!.localWon).toBeUndefined();
		expect('mods' in got!).toBe(false);
		expect('research' in got!.player).toBe(false);
		expect('treasure' in got!.player).toBe(false);
	});

	it('a save through the dual store reaches both legs with the fields (no stripping between them)', async () => {
		const bodies: WorldSave[] = [];
		const cloud = cloudHolding(save());
		(cloud as unknown as { saveWorld: (s: WorldSave) => Promise<unknown> }).saveWorld = async (s) => {
			bodies.push(s);
			return { local: 'ok', cloud: 'ok' };
		};
		await new DualAdapter(local, cloud).saveWorld(save({ mods: MODS }, { research: ['r'], treasure: null }));
		expect(bodies[0].mods).toEqual(MODS);
		expect(bodies[0].player.treasure).toBeNull();
		expect(JSON.parse(storage.getItem(META_KEY)!).mods).toEqual(MODS);
	});
});
