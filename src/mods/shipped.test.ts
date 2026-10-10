// The no-ship guard of src/mods/shipped.ts (siege spec §10.2): SHIPPED_PACKS is empty when asked, and the list otherwise.
// While SHIPPED_ALL is empty these cannot go red; B5.2 (the flip) puts the siege in it and they are shown red with the guard off.
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.resetModules();
});

/** A fresh evaluation of shipped.ts: the guard is read once, when the module loads. */
async function load(): Promise<typeof import('./shipped')> {
	vi.resetModules();
	return import('./shipped');
}

describe('shipped.ts no-ship guard', () => {
	it('with nothing asked, SHIPPED_PACKS is the hand-edited list', async () => {
		// Catches a guard that is always on: no pack would ship in any build.
		vi.stubEnv('MC_NO_SHIPPED', '');
		const m = await load();
		expect(m.SHIPPED_PACKS).toBe(m.SHIPPED_ALL);
	});

	it('MC_NO_SHIPPED=1 in the environment empties it (the scripts that import the registry statically)', async () => {
		// Catches the env path removed: build-atlas and the golden capture would build a game with the shipped packs in it.
		const all = (await load()).SHIPPED_ALL.length;
		vi.stubEnv('MC_NO_SHIPPED', '1');
		const m = await load();
		expect(m.SHIPPED_PACKS).toEqual([]);
		expect(m.SHIPPED_ALL).toHaveLength(all);
	});

	it('__MC_NO_SHIPPED__ = true (a Vite define or a global) empties it', async () => {
		// Catches the define path removed: the dev server of the golden capture would show the shipped packs.
		vi.stubEnv('MC_NO_SHIPPED', '');
		vi.stubGlobal('__MC_NO_SHIPPED__', true);
		expect((await load()).SHIPPED_PACKS).toEqual([]);
	});

	it('only the exact value 1 and the exact flag true ask for it', async () => {
		vi.stubEnv('MC_NO_SHIPPED', '0');
		vi.stubGlobal('__MC_NO_SHIPPED__', false);
		const m = await load();
		expect(m.SHIPPED_PACKS).toBe(m.SHIPPED_ALL);
	});

	it('a page has no `process`: the module still loads and ships the list', async () => {
		// Catches the `typeof process` guard removed: a ReferenceError in every browser, before the first frame.
		vi.stubGlobal('process', undefined);
		const m = await load();
		expect(m.SHIPPED_PACKS).toBe(m.SHIPPED_ALL);
	});
});
