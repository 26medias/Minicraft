import { describe, it, expect } from 'vitest';
import { LocalStorageAdapter } from './localStorage';
import { DualAdapter } from './dual';
import type { CloudAdapter } from './cloud';
import type { WorldSave } from './adapter';
import { checkSnapshot, canonicalPlayer } from './save-guard';

const ID = '33333333-3333-4333-8333-333333333333';
class MemStorage {
	store = new Map<string, string>();
	getItem(k: string) { return this.store.get(k) ?? null; }
	setItem(k: string, v: string) { this.store.set(k, v); }
	removeItem(k: string) { this.store.delete(k); }
	key(i: number) { return [...this.store.keys()][i] ?? null; }
	get length() { return this.store.size; }
}
const chunk = (cx: number, cz: number) => ({ cx, cz, blocks: new Uint16Array(16 * 256 * 16).fill(1) });
function save(chunks = [chunk(16, 16)], x = 260.5): WorldSave {
	return { version: 3, height: 256, genVersion: 4, id: ID, seed: 1, name: 'P', createdAt: 1, updatedAt: 2,
		player: { x, y: 200, z: 260.5, yaw: 0, pitch: 0, hotbar: [1], selected: 0 }, chunks };
}

// Spec §A7 / §7 test 11. Red on main: saveLocalSync writes ":chunk:32:16", after which applySave refuses the
// whole world (SaveCorrupt) — a local-only world is bricked.
describe('saves refuse non-canonical chunks', () => {
	it('checkSnapshot names the bad chunk', () => {
		expect(checkSnapshot(save(), true)).toBeNull();
		expect(checkSnapshot(save([chunk(32, 16)]), true)).toMatch(/32,16/);
		expect(checkSnapshot(save([chunk(-1, 16)]), true)).toMatch(/-1,16/);
		expect(checkSnapshot(save([{ cx: 1, cz: 1, blocks: new Uint16Array(10) }]), true)).toMatch(/length/);
	});
	for (const bad of [32, -1]) {
		it(`saveLocalSync refuses a cx = ${bad} chunk and leaves every key untouched`, () => {
			const storage = new MemStorage();
			const local = new LocalStorageAdapter(storage as unknown as Storage);
			local.saveLocalSync(save());
			const before = new Map(storage.store);
			expect(() => local.saveLocalSync(save([chunk(16, 16), chunk(bad, 16)]))).toThrow('NON_CANONICAL_SNAPSHOT');
			expect(new Map(storage.store)).toEqual(before);
		});
	}
	it('DualAdapter.saveWorld reports an error, writes neither leg', async () => {
		const storage = new MemStorage();
		const local = new LocalStorageAdapter(storage as unknown as Storage);
		local.saveLocalSync(save());
		const before = new Map(storage.store);
		let puts = 0;
		const cloud = { saveWorld: async () => { puts++; }, generationFor: () => undefined, markUnsynced: () => {},
			encode: (s: WorldSave) => local.encode(s) } as unknown as CloudAdapter;
		const r = await new DualAdapter(local, cloud).saveWorld(save([chunk(32, 16)]));
		expect(r).toEqual({ local: 'error', cloud: 'skipped' });
		expect(puts).toBe(0);
		expect(new Map(storage.store)).toEqual(before);
	});
	it('canonicalPlayer wraps x on wrap worlds only (deviation: normalise, never refuse)', () => {
		expect(canonicalPlayer(save(undefined, 512.25), true).player.x).toBe(0.25);
		expect(canonicalPlayer(save(undefined, 512.25), false).player.x).toBe(512.25);
	});
});
