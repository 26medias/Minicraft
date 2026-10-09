// Mod system S5.2 (spec §7.3): every GameLoop write site labels its edits with the right kind. A loop that mislabels one
// site (or leaves a scope open) goes red here. The liquid scheduler labels `world` only for a write whose new id is neither
// liquid nor air.
import { describe, it, expect } from 'vitest';
import { makeLoop } from './test-loop';
import { EditQueue, EDIT_QUEUE_MAX, feedFromWorld } from '../mods/edit-queue';
import { AIR, BLOCK_BY_NAME, LAVA, OBSIDIAN, WATER } from '../data/blocks.data';
import type { EditKind } from '../engine/world/world';
import type { PickaxeTier } from '../data/crafting.data';

const id = (n: string) => BLOCK_BY_NAME[n].id;
const stone = id('stone'), glass = id('glass'), tnt = id('tnt'), sponge = id('sponge'), wetSponge = id('wet_sponge');
type Ev = { x: number; y: number; z: number; oldId: number; newId: number; kind: EditKind };
type Harness = ReturnType<typeof makeLoop>;
const hit = (x: number, y: number, z: number, face: 'py' | 'px' = 'py') => ({ x, y, z, face, distance: 0 });

/** The harness with a recorder on its world. Chunk (16,16) is cleared air (x, z 256..271), player at (264.5, 40, 270.5) looking -z. */
function rig(tier: PickaxeTier = 0): Harness & { events: Ev[] } {
	const h = makeLoop();
	h.player.flying = true;
	h.player.position = [264.5, 40, 270.5];
	h.player.tools = { owned: tier === 0 ? [0] : [0, tier], equipped: tier };
	const events: Ev[] = [];
	h.world.addEditListener((x, y, z, oldId, newId, kind) => events.push({ x, y, z, oldId, newId, kind }));
	return Object.assign(h, { events });
}
const kindsOf = (events: Ev[]) => [...new Set(events.map((e) => e.kind))];

describe('GameLoop kind labels (one test per site)', () => {
	it('updateMining, single block: mine', () => {
		const h = rig();
		h.world.setBlock(264, 41, 267, glass); // unlabelled setup write: not reported
		h.loop.setLeftMouseDown(true);
		for (let i = 0; i < 80 && h.world.getBlock(264, 41, 267) !== AIR; i++) h.tick(0.05);
		expect(h.events).toEqual([{ x: 264, y: 41, z: 267, oldId: glass, newId: AIR, kind: 'mine' }]);
	}, 30_000);

	it('updateMining, area tool: every cell is mine, never blast', () => {
		const h = rig(4);
		for (let x = 263; x <= 265; x++) for (let y = 40; y <= 42; y++) h.world.setBlock(x, y, 267, glass);
		h.loop.setLeftMouseDown(true);
		for (let i = 0; i < 80 && h.world.getBlock(264, 41, 267) !== AIR; i++) h.tick(0.05);
		expect(h.events).toHaveLength(9);
		expect(kindsOf(h.events)).toEqual(['mine']);
		expect(h.events.every((e) => e.oldId === glass && e.newId === AIR)).toBe(true);
	}, 30_000);

	it('removeBlocks: blast by default, mine when the caller says so', () => {
		const h = rig();
		for (let x = 260; x <= 262; x++) h.world.setBlock(x, 40, 260, stone);
		h.loop.removeBlocks([{ x: 260, y: 40, z: 260 }, { x: 261, y: 40, z: 260 }], { x: 260, y: 40, z: 260 });
		h.loop.removeBlocks([{ x: 262, y: 40, z: 260 }], { x: 262, y: 40, z: 260 }, 'mine');
		expect(h.events.map((e) => [e.x, e.kind])).toEqual([[260, 'blast'], [261, 'blast'], [262, 'mine']]);
	});

	it('a TNT detonation: the crater is blast', () => {
		const h = rig();
		h.world.setBlock(260, 40, 260, tnt);
		h.world.setBlock(261, 40, 260, stone);
		expect(h.loop.ignite(hit(260, 40, 260), 0)).toBe(true);
		h.loop.simulate(3);
		expect(h.world.getBlock(261, 40, 260)).toBe(AIR);
		expect(h.events.length).toBeGreaterThan(0);
		expect(kindsOf(h.events)).toEqual(['blast']);
		expect(h.events.some((e) => e.x === 261 && e.oldId === stone && e.newId === AIR)).toBe(true);
	});

	it('placeBlocks (dome, lake): blast', () => {
		const h = rig();
		const r = h.loop.placeBlocks([{ x: 258, y: 45, z: 258 }, { x: 259, y: 45, z: 258 }], glass, { x: 258, y: 45, z: 258 });
		expect(r.placed).toHaveLength(2);
		expect(h.events.map((e) => [e.newId, e.kind])).toEqual([[glass, 'blast'], [glass, 'blast']]);
	});

	it('placeBlock: place', () => {
		const h = rig();
		h.world.setBlock(262, 35, 262, stone);
		expect(h.loop.placeBlock(hit(262, 35, 262), glass, '#ffffff')).toBe(true);
		expect(h.events).toEqual([{ x: 262, y: 36, z: 262, oldId: AIR, newId: glass, kind: 'place' }]);
	});

	it('replaceBlock: replace', () => {
		const h = rig();
		h.world.setBlock(262, 35, 262, stone);
		expect(h.loop.replaceBlock(hit(262, 35, 262), glass, '#ffffff')).toBe(true);
		expect(h.events).toEqual([{ x: 262, y: 35, z: 262, oldId: stone, newId: glass, kind: 'replace' }]);
	});

	it('no scope stays open: a raw write after each site is not reported', () => {
		const h = rig();
		h.world.setBlock(262, 35, 262, stone);
		h.loop.placeBlock(hit(262, 35, 262), glass, '#ffffff');
		h.loop.replaceBlock(hit(262, 35, 262), glass, '#ffffff');
		h.loop.removeBlocks([{ x: 262, y: 35, z: 262 }], { x: 262, y: 35, z: 262 });
		h.loop.placeBlocks([{ x: 250 + 8, y: 50, z: 258 }], glass, { x: 258, y: 50, z: 258 });
		const n = h.events.length;
		h.world.setBlock(270, 50, 270, stone);
		h.world.setBlockFlow(270, 51, 270, WATER, 1);
		expect(h.events).toHaveLength(n);
	});
});

describe('liquid scheduler labels (spec §7.3): world only for a new id that is neither liquid nor air', () => {
	it('a sponge turning wet is world; the water it absorbs (written to air) is not reported', () => {
		const h = rig();
		for (let x = 259; x <= 262; x++) for (let z = 259; z <= 261; z++) h.world.setBlock(x, 29, z, stone);
		h.world.setBlock(260, 30, 260, WATER);
		h.world.setBlock(261, 30, 260, sponge);
		h.loop.simulate(0.6);
		expect(h.world.getBlock(261, 30, 260)).toBe(wetSponge);
		expect(h.events).toEqual([{ x: 261, y: 30, z: 260, oldId: sponge, newId: wetSponge, kind: 'world' }]);
	});

	it('lava meeting water becomes obsidian (world); the water that vanishes is not reported', () => {
		const h = rig();
		h.world.setBlock(264, 29, 264, stone); h.world.setBlock(265, 29, 264, stone);
		h.world.setBlock(264, 30, 264, WATER);
		h.world.setBlock(265, 30, 264, LAVA);
		h.loop.simulate(0.6);
		expect(h.world.getBlock(265, 30, 264)).toBe(OBSIDIAN);
		expect(h.world.getBlock(264, 30, 264)).toBe(AIR);
		// The lava also spreads and meets the water's own flow in the same tick: every obsidian is reported, nothing else is.
		expect(h.events).toContainEqual({ x: 265, y: 30, z: 264, oldId: LAVA, newId: OBSIDIAN, kind: 'world' });
		expect(h.events.every((e) => e.kind === 'world' && e.oldId === LAVA && e.newId === OBSIDIAN)).toBe(true);
	});

	it('flowing and draining water is never reported (no kind)', () => {
		const h = rig();
		for (let x = 258; x <= 266; x++) for (let z = 258; z <= 266; z++) h.world.setBlock(x, 29, z, stone);
		h.world.setBlock(262, 30, 262, WATER);
		for (let i = 0; i < 6; i++) h.loop.simulate(0.6);
		expect(h.world.getBlock(263, 30, 262)).toBe(WATER); // it did flow
		h.world.setBlock(262, 30, 262, AIR);                // the source goes: the flow drains
		for (let i = 0; i < 12; i++) h.loop.simulate(0.6);
		expect(h.world.getBlock(263, 30, 262)).toBe(AIR);   // it did drain
		expect(h.events).toEqual([]);
	});
});

describe('a thousands-of-cells blast with a pack on (Review Focus 4)', () => {
	it('a 5000-cell blast through GameLoop.removeBlocks queues 4096 blast edits and one overflow', () => {
		const h = makeLoop();
		const cells: Array<{ x: number; y: number; z: number }> = [];
		for (let y = 1; y <= 20; y++) for (let x = 256; x <= 271; x++) for (let z = 256; z <= 271; z++) cells.push({ x, y, z });
		for (const c of cells) h.world.setBlock(c.x, c.y, c.z, stone);
		const q = new EditQueue();
		feedFromWorld(h.world, q);
		const { removed } = h.loop.removeBlocks(cells.slice(0, 5000), { x: 256, y: 1, z: 256 });
		expect(removed).toHaveLength(5000);
		const out = q.drain();
		expect(out).toHaveLength(EDIT_QUEUE_MAX + 1);
		expect(out[EDIT_QUEUE_MAX]).toEqual({ kind: 'overflow' });
		expect(out.slice(0, EDIT_QUEUE_MAX).every((e) => e.kind === 'blast')).toBe(true);
	}, 60_000);

	it('with no listener the same blast queues nothing and builds no event', () => {
		const h = makeLoop();
		const cells = [{ x: 260, y: 5, z: 260 }, { x: 261, y: 5, z: 260 }];
		for (const c of cells) h.world.setBlock(c.x, c.y, c.z, stone);
		const q = new EditQueue();
		const off = feedFromWorld(h.world, q);
		off();
		h.loop.removeBlocks(cells, cells[0]);
		expect(q.drain()).toEqual([]);
	});
});
