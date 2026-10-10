// No-pack parity for the mod hosts (mod system S6; runs with the dev flag OFF, as production does today): with no pack compiled in
// there is no host, the loop carries none, no World listener exists, and the mods record stays absent.
import { describe, it, expect } from 'vitest';
import { makeLoop } from '../game/test-loop';
import { ACTIVE_PACKS, activePackNames } from './registry';
import { createHostFor, ModsStore, type HostDeps } from './host-browser';
import { createFakeHost } from './host-fake';
import { Stepper } from './api';

describe('no-pack parity: the mod hosts', () => {
	it('no pack is compiled in', () => {
		expect(ACTIVE_PACKS).toEqual([]);
	});

	it('createHostFor gives no host, even for a save that names a pack and for a solo world', () => {
		const h = makeLoop();
		const deps = { world: h.world, loop: h.loop, player: h.player } as unknown as HostDeps;
		expect(createHostFor(deps, {}, false)).toBeNull();
		expect(createHostFor(deps, { mods: { enabled: ['probe'] } }, false)).toBeNull();
		expect(createHostFor(deps, { mods: { enabled: ['probe'] } }, true)).toBeNull();
		expect(activePackNames({ mods: { enabled: ['probe'] } }, true)).toEqual([]);
	});

	it('the loop carries no host, ticks fine, and the world has no edit listener or kind work', () => {
		const h = makeLoop();
		expect(h.loop.modHost).toBeNull();
		let listeners = 0;
		const add = h.world.addEditListener.bind(h.world);
		h.world.addEditListener = (fn) => { listeners++; return add(fn); };
		for (let i = 0; i < 20; i++) h.tick(0.1);
		expect(listeners).toBe(0);
	});

	it('a world that never had a pack has no mods record (AutoSave then writes no `mods` key)', () => {
		expect(new ModsStore().get()).toBeUndefined();
		expect(new ModsStore(undefined).get()).toBeUndefined();
	});

	it('a fake host with no pack compiled does nothing per frame', () => {
		const fake = createFakeHost({});
		fake.step(10);
		expect(fake.listenerCount()).toBe(0);
		expect(fake.core.inspect()).toEqual({ queue: false, running: [] });
		fake.setPackEnabled('probe', true); // not in this build: ignored
		expect(fake.core.inspect()).toEqual({ queue: false, running: [] });
		expect(fake.mods.get()).toBeUndefined();
	});

	it('the fixed step is the same code', () => {
		let n = 0;
		const s = new Stepper(() => { n++; });
		for (let i = 0; i < 6000; i++) s.step(1 / 60);
		expect(n).toBe(1000);
	});
});
