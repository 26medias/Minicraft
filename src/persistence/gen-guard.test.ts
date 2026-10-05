import { describe, it, expect } from 'vitest';
import { DualAdapter } from './dual';
import { LocalStorageAdapter } from './localStorage';
import type { CloudAdapter } from './cloud';
import type { WorldSave } from './adapter';
import { SaveTooNew } from './errors';
import { NEWER_GAME_MESSAGE } from './gen-guard';
import { resolveContinue } from '../game/continue-policy';

const ID = '22222222-2222-4222-8222-222222222222';
class MemStorage {
	store = new Map<string, string>();
	getItem(k: string) { return this.store.get(k) ?? null; }
	setItem(k: string, v: string) { this.store.set(k, v); }
	removeItem(k: string) { this.store.delete(k); }
	key(i: number) { return [...this.store.keys()][i] ?? null; }
	get length() { return this.store.size; }
}
function v3(gen: number, over: Partial<WorldSave> = {}): WorldSave {
	const blocks = new Uint16Array(16 * 256 * 16); blocks[0] = 3;
	return { version: 3, height: 256, genVersion: gen, id: ID, seed: 1, name: 'Planet', createdAt: 1, updatedAt: 2000,
		player: { x: 260.5, y: 200, z: 260.5, yaw: 0, pitch: 0, hotbar: [1], selected: 0 }, chunks: [{ cx: 16, cz: 16, blocks }], ...over };
}
/** A cloud leg that records every write. */
function recordingCloud(copy: WorldSave | null, writes: string[]): CloudAdapter {
	return {
		loadWorld: async () => copy,
		saveWorld: async (s: WorldSave) => { writes.push(`PUT ${s.id}`); return { local: 'ok', cloud: 'ok' }; },
		listWorlds: async () => [],
		markUnsynced: () => {}, generationFor: () => '9',
		encode: (s: WorldSave) => new LocalStorageAdapter(new MemStorage() as unknown as Storage).encode(s),
	} as unknown as CloudAdapter;
}

// Spec §A6 / §7 test 10. Red on main: gen 99 is returned as a loadable world (the RangeError only comes later, in
// the game), and the diverging fixture forks (a new local world + a PUT) first. Red on the mutant "refuse after
// arbitration": the diverging and the cloud-stamped fixtures write before the refusal.
describe('unknown generator versions fail closed before anything is written', () => {
	const cases: Array<{ name: string; local: WorldSave | null; cloud: WorldSave | null }> = [
		{ name: 'local only', local: v3(99), cloud: null },
		{ name: 'cloud only', local: null, cloud: v3(99) },
		{ name: 'both, same chunks', local: v3(99), cloud: v3(99, { updatedAt: 1000 }) },
		// Gate 2: DualAdapter.adopt stamps the local copy only when the cloud copy carries a generation. Red on the
		// mutant "refuse after arbitration": the stamp changes the local meta key before the refusal.
		{ name: 'both, same chunks, cloud stamped', local: v3(99), cloud: v3(99, { updatedAt: 1000, lastSyncedGeneration: '7' }) },
		{ name: 'both, diverging, no stamp', local: v3(99, { chunks: [{ cx: 16, cz: 16, blocks: new Uint16Array(65536).fill(1) }] }), cloud: v3(99, { lastSyncedGeneration: '7' }) },
		{ name: 'zero chunks local', local: v3(99, { chunks: [] }), cloud: null },
		{ name: 'zero chunks cloud', local: null, cloud: v3(99, { chunks: [] }) },
	];
	for (const c of cases) {
		it(c.name, async () => {
			const storage = new MemStorage();
			const local = new LocalStorageAdapter(storage as unknown as Storage);
			if (c.local) local.saveLocalSync(c.local);
			const before = new Map(storage.store);
			const writes: string[] = [];
			const dual = new DualAdapter(local, recordingCloud(c.cloud, writes));
			await expect(dual.loadWorld(ID)).rejects.toBeInstanceOf(SaveTooNew);
			expect(writes).toEqual([]);
			expect(new Map(storage.store)).toEqual(before);
		});
	}
	it('a known generator (4) still loads', async () => {
		const local = new LocalStorageAdapter(new MemStorage() as unknown as Storage);
		local.saveLocalSync(v3(4));
		const dual = new DualAdapter(local, recordingCloud(null, []));
		expect((await dual.loadWorld(ID))?.genVersion).toBe(4);
	});
	it('the menu shows the one-sentence message', () => {
		const d = resolveContinue({ error: new SaveTooNew('gen 99') }, 'Planet');
		expect(d).toEqual({ ok: false, notice: NEWER_GAME_MESSAGE });
	});
});
