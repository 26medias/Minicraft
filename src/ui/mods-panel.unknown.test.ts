// Mod system S8.4, Review Focus 1: a save whose `enabled` names a pack the build lacks, and a world holding a block id above every dev id
// (65500: `BLOCKS[65500]` is undefined in a production build). Nothing throws, the name stays in `enabled`, the row is greyed.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { makeLoop } from '../game/test-loop';
import { BLOCKS, BLOCK_BY_NAME } from '../data/blocks.data';
import { ACTIVE_PACKS, activePackNames, packOf } from '../mods/registry';
import { createHostFor, ModsStore, type HostDeps } from '../mods/host-browser';
import { buildModsPanel, modsPanelRows, MODS_TEXT } from './mods-panel';
import { GROUP_ORDER } from '../data/blocks.data';
import { inventoryRows } from './craft-model';
import { chunkIndex } from '../engine/world/coords';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';

const UNKNOWN = 65500;

let undo: () => void;
beforeEach(() => { undo = installFakeDom(); });
afterEach(() => undo());

/** The host over a real loop and world, with the mods record loaded from `saved` (what main.ts does at load). */
function loaded(saved: { enabled: string[]; storage: Record<string, Record<string, unknown>> }) {
	const h = makeLoop();
	const store = new ModsStore(saved);
	let dirty = 0;
	const deps: HostDeps = {
		world: h.world, loop: h.loop, seed: 1, player: h.player,
		give: () => true, toast: () => {}, clearToasts: () => {}, hud: { setLine: () => {}, setBar: () => {} },
		storage: store.io, markDirty: () => { dirty++; }, nowMs: () => 0, playerName: 'Player',
	};
	const host = createHostFor(deps, { mods: saved }, false)!;
	h.loop.modHost = host;
	const card = new FakeEl('div');
	const calls: Array<[string, boolean]> = [];
	buildModsPanel(card as unknown as HTMLElement, {
		packs: ACTIVE_PACKS, enabled: () => store.enabled(),
		setPackOn: (n, on) => { calls.push([n, on]); host.setPackEnabled(n, on); },
		treasure: () => ({ packOn: false, treasure: undefined, onBar: false, inBag: false, key: 'I' }),
		gate: async () => true, paintPicture: () => {},
	});
	return { h, host, store, card, calls, dirty: () => dirty };
}
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe('a save that names a pack the build lacks', () => {
	const saved = { enabled: ['siege-from-the-future', 'probe'], storage: { 'siege-from-the-future': { wave: 7 } } };

	it('loads: the host runs the pack it has, the unknown name stays in `enabled`, its storage is kept', () => {
		const { host, store, h } = loaded(saved);
		expect(host.enabledPacks()).toEqual(['probe']);
		expect(store.enabled()).toEqual(['siege-from-the-future', 'probe']);
		expect(store.get()?.storage['siege-from-the-future']).toEqual({ wave: 7 });
		for (let i = 0; i < 20; i++) h.tick(0.1);
	});

	it('the panel shows it greyed "Not in this version" and a press does nothing', async () => {
		const { card, store, calls } = loaded(saved);
		const row = (id: string) => card.children[0].find((e) => e.id === id)[0];
		expect(row('mods-switch-siege-from-the-future').disabled).toBe(true);
		expect(row('mods-switch-siege-from-the-future').children[1].children.map((c) => c.textContent)).toContain(MODS_TEXT.absent);
		row('mods-switch-siege-from-the-future').fire('click');
		await flush();
		expect(calls).toEqual([]);
		expect(store.enabled()).toEqual(['siege-from-the-future', 'probe']);
	});

	it('switching the real pack off and on again keeps the unknown name', async () => {
		const { card, store, host } = loaded(saved);
		const probeSwitch = () => card.children[0].find((e) => e.id === 'mods-switch-probe')[0];
		probeSwitch().fire('click'); // on -> off
		expect(store.enabled()).toEqual(['siege-from-the-future']);
		expect(host.enabledPacks()).toEqual([]);
		probeSwitch().fire('click'); // off -> on
		await flush();
		expect(store.enabled()).toEqual(['siege-from-the-future', 'probe']);
		expect(host.enabledPacks()).toEqual(['probe']);
	});

	it('the pure rows agree, and a build with no pack at all still lists the name greyed', () => {
		expect(modsPanelRows(ACTIVE_PACKS, saved.enabled, true).filter((r) => r.absent).map((r) => r.name)).toEqual(['siege-from-the-future']);
		expect(modsPanelRows([], saved.enabled, true).map((r) => [r.name, r.absent, r.disabled])).toEqual([['siege-from-the-future', true, true], ['probe', true, true]]);
	});

	it('activePackNames keeps the unknown name for the host to intersect, and gives [] in multiplayer', () => {
		expect(activePackNames({ mods: saved }, false)).toEqual(['siege-from-the-future', 'probe']);
		expect(activePackNames({ mods: saved }, true)).toEqual([]);
	});
});

describe('a world holding block id 65500 (no BLOCKS entry)', () => {
	it('is not in the catalog and belongs to no pack', () => {
		expect(BLOCKS[UNKNOWN]).toBeUndefined();
		expect(packOf(UNKNOWN)).toBeUndefined();
		expect(BLOCK_BY_NAME['probe_shooter'].id).toBeLessThan(UNKNOWN);
	});

	it('switching a pack on and off, ticking the loop and drawing the panel and the rows do not throw; the name is kept', async () => {
		const { h, host, store, card } = loaded({ enabled: [], storage: {} });
		h.world.setBlock(262, 25, 262, BLOCK_BY_NAME['probe_shooter'].id);
		h.world.getChunk(16, 16)!.set(1, 25, 1, UNKNOWN);
		h.world.getChunk(16, 16)!.modified = true;
		expect(() => {
			host.setPackEnabled('probe', true); // builds the tracked index over the modified chunks
			for (let i = 0; i < 30; i++) h.tick(0.1);
			host.setPackEnabled('probe', false);
			host.setPackEnabled('probe', true);
			for (const g of GROUP_ORDER) inventoryRows(BLOCKS, g);
		}).not.toThrow();
		expect(store.enabled()).toEqual(['probe']);
		expect(host.enabledPacks()).toEqual(['probe']);
		expect(h.world.getBlock(16 * 16 + 1, 25, 16 * 16 + 1)).toBe(UNKNOWN);
		expect(card.children[0].find((e) => e.id === 'mods-switch-probe')).toHaveLength(1);
	});

	it('a save that holds the id and a pack on loads and plays', () => {
		const h = makeLoop();
		h.world.getChunk(16, 16)!.set(1, 25, 1, UNKNOWN);
		h.world.getChunk(16, 16)!.modified = true;
		const store = new ModsStore({ enabled: ['probe'], storage: {} });
		const host = createHostFor({
			world: h.world, loop: h.loop, seed: 1, player: h.player,
			give: () => true, toast: () => {}, clearToasts: () => {}, hud: { setLine: () => {}, setBar: () => {} },
			storage: store.io, markDirty: () => {}, nowMs: () => 0, playerName: 'Player',
		}, { mods: { enabled: ['probe'] } }, false)!;
		h.loop.modHost = host;
		expect(() => { for (let i = 0; i < 30; i++) h.tick(0.1); }).not.toThrow();
		expect(h.meshes().has(chunkIndex(16, 16))).toBe(true); // the chunk with the unknown id was meshed (it draws nothing)
		expect(host.enabledPacks()).toEqual(['probe']);
	});
});
