// Kingdoms spec §6.2 / §6.4 and plan T3: the client game rules (hand, area, blast, red target) through a real World and
// GameLoop. Every test but the World's own editGuard test runs with `world.editGuard` unset, so the backstop cannot hide
// a missing check, and every refusal has a positive control one cell outside the box.
import { describe, it, expect, vi } from 'vitest';
import { makeLoop } from './test-loop';
import { tryPlace } from './place';
import { AIR, BLOCK_BY_NAME, type BlockId } from '../data/blocks.data';
import { KingdomStore } from '../net/kingdoms';
import { kingdomBox, TREASURE_ID } from '../net/kingdom-box';
import type { GeoBox } from '../net/geotag-box';
import type { Kingdom, Op } from '../net/protocol';
import { ChunkOverlay } from '../engine/world/overlay';
import type { FaceHighlight } from '../engine/render/face-highlight';
import type { VoxelHit } from '../engine/input/raycast';
import type { PickaxeTier } from '../data/crafting.data';
import type { BlockBrokenEvent } from './loop';
import type { LiquidScheduler } from './liquid-scheduler';

const stone = BLOCK_BY_NAME['stone'].id, tnt = BLOCK_BY_NAME['tnt'].id;
const HEIGHT = 64; // makeLoop's default v1 world

function kingdom(owner: string, x: number, y: number, z: number): Kingdom {
	return { owner, name: owner.toUpperCase(), skin: 'steve', x, y, z, box: kingdomBox(x, y, z, HEIGHT), created: 0 };
}
/** A's kingdom: box x 249…279, y 26…56, z 237…267. Its south face is z 267; z 268 is just outside. */
const A = kingdom('a', 264, 41, 252);

type Harness = ReturnType<typeof makeLoop> & { store: KingdomStore; denied: () => number };

/**
 * Player B in the cleared chunk (16,16), flying, yaw 0: the ray runs −z at y 41 along x 264, so it hits (264, 41, 268)
 * first, else (264, 41, 267), just inside A's box. `you` is the local player's key; `list` the kingdoms.
 */
function fixture(opts: { tier?: PickaxeTier; list?: Kingdom[]; you?: string; highlight?: FaceHighlight | null } = {}): Harness {
	const h = makeLoop({ highlight: opts.highlight ?? null });
	h.player.flying = true;
	h.player.position = [264.5, 40, 270.5];
	const tier = opts.tier ?? 0;
	h.player.tools = { owned: tier === 0 ? [0] : [0, tier], equipped: tier };
	const store = new KingdomStore(HEIGHT);
	store.reset(opts.list ?? [A], opts.you ?? 'b');
	h.loop.kingdoms = store;
	let denied = 0;
	h.loop.onDenied = () => { denied++; };
	return { ...h, store, denied: () => denied };
}
function fill(h: Harness, xs: [number, number], ys: [number, number], zs: [number, number], block: BlockId) {
	for (let x = xs[0]; x <= xs[1]; x++) for (let y = ys[0]; y <= ys[1]; y++) for (let z = zs[0]; z <= zs[1]; z++) h.world.setBlock(x, y, z, block);
}
/** Hold the button for `seconds` of 0.05 s ticks. */
function hold(h: Harness, seconds: number) {
	h.loop.setLeftMouseDown(true);
	for (let t = 0; t < seconds; t += 0.05) h.tick(0.05);
}
const hit = (x: number, y: number, z: number, face: VoxelHit['face']): VoxelHit => ({ x, y, z, face, distance: 2 });

describe('place and replace (kingdoms spec §6.2.1)', () => {
	function placing(you = 'b') {
		const h = fixture({ you });
		h.player.hotbar = [stone];
		h.player.selected = 0;
		h.player.inventory = { stone: 1 };
		let writes = 0;
		h.world.onLocalWrite = () => { writes++; };
		const place = (at: VoxelHit, shift = false) => tryPlace({ loop: h.loop, world: h.world, player: h.player, hit: at, shift, mustMine: true, lampColor: '#ffffff' });
		return { h, place, writes: () => writes };
	}

	it('a place into a foreign cell is refused with reason kingdom: cell, count and onLocalWrite untouched; one cell outside it succeeds', () => {
		const { h, place, writes } = placing();
		// Built against the −z face of (264, 41, 268): the target is (264, 41, 267), inside A.
		expect(place(hit(264, 41, 268, 'nz'))).toEqual({ ok: false, reason: 'kingdom' });
		expect(h.world.getBlock(264, 41, 267)).toBe(AIR);
		expect(h.player.inventory).toEqual({ stone: 1 });
		expect(writes()).toBe(0);
		// Positive control: the target (264, 41, 268) is outside.
		expect(place(hit(264, 41, 269, 'nz'))).toEqual({ ok: true });
		expect(h.world.getBlock(264, 41, 268)).toBe(stone);
		expect(h.player.inventory).toEqual({ stone: 0 });
		expect(writes()).toBe(1);
	}, 30_000);

	it('a shift-replace of a foreign cell is refused with reason kingdom; the same replace just outside succeeds', () => {
		const { h, place } = placing();
		h.world.setBlock(264, 41, 267, BLOCK_BY_NAME['dirt'].id);
		h.world.setBlock(264, 41, 268, BLOCK_BY_NAME['dirt'].id);
		let writes = 0;
		h.world.onLocalWrite = () => { writes++; };
		expect(place(hit(264, 41, 267, 'pz'), true)).toEqual({ ok: false, reason: 'kingdom' });
		expect(h.world.getBlock(264, 41, 267)).toBe(BLOCK_BY_NAME['dirt'].id);
		expect(h.player.inventory).toEqual({ stone: 1 });
		expect(writes).toBe(0);
		expect(place(hit(264, 41, 268, 'pz'), true)).toEqual({ ok: true });
		expect(h.world.getBlock(264, 41, 268)).toBe(stone);
	}, 30_000);

	it('the owner places inside his own kingdom', () => {
		const { h, place } = placing('a');
		expect(place(hit(264, 41, 268, 'nz'))).toEqual({ ok: true });
		expect(h.world.getBlock(264, 41, 267)).toBe(stone);
	}, 30_000);

	it('a treasure whose box would overlap A is refused (count stays 1); with A gone the same place succeeds', () => {
		const h = fixture();
		h.player.hotbar = [TREASURE_ID];
		h.player.selected = 0;
		h.player.inventory = { treasure_block: 1 };
		const place = () => tryPlace({ loop: h.loop, world: h.world, player: h.player, hit: hit(264, 41, 269, 'nz'), shift: false, mustMine: false, lampColor: '#ffffff' });
		// The target (264, 41, 268) is outside A, but its box (z 253…283) overlaps A's (z 237…267).
		expect(h.store.treasureRefusal(264, 41, 268)).toBe('overlap');
		expect(place()).toEqual({ ok: false, reason: 'kingdom' });
		expect(h.world.getBlock(264, 41, 268)).toBe(AIR);
		expect(h.player.inventory).toEqual({ treasure_block: 1 });
		h.store.reset([], 'b');
		expect(place()).toEqual({ ok: true });
		expect(h.world.getBlock(264, 41, 268)).toBe(TREASURE_ID);
		expect(h.player.inventory).toEqual({ treasure_block: 0 });
	}, 30_000);

	it('a treasure is refused while I already own a kingdom (already-own)', () => {
		const h = fixture({ list: [kingdom('b', 300, 41, 300)] });
		h.player.hotbar = [TREASURE_ID];
		h.player.selected = 0;
		h.player.inventory = { treasure_block: 1 };
		expect(tryPlace({ loop: h.loop, world: h.world, player: h.player, hit: hit(264, 41, 269, 'nz'), shift: false, mustMine: false, lampColor: '#ffffff' })).toEqual({ ok: false, reason: 'kingdom' });
		expect(h.world.getBlock(264, 41, 268)).toBe(AIR);
	}, 30_000);
});

describe('mining (kingdoms spec §6.2.2)', () => {
	it('mining a foreign cell for longer than its mine time changes nothing: no event, no crack, one nope; the cell just outside is mined', () => {
		const h = fixture();
		h.world.setBlock(264, 41, 267, stone);
		const events: unknown[] = [];
		h.loop.onBlockBroken = (e) => events.push(e);
		h.loop.onBlocksRemoved = (r) => events.push(r);
		hold(h, 4); // stone by hand is 1.5 s
		expect(h.world.getBlock(264, 41, 267)).toBe(stone);
		expect(events).toEqual([]);
		expect(h.loop.miningInfo()).toBeNull();
		expect(h.loop.miningProgress()).toBe(0);
		expect(h.denied()).toBe(1); // once per click, not once per tick
		h.loop.setLeftMouseDown(false);
		h.loop.setLeftMouseDown(true);
		h.tick(0.05);
		expect(h.denied()).toBe(2); // a new click is a new nope

		// Positive control: the same hold on (264, 41, 268), one cell outside the box.
		h.loop.setLeftMouseDown(false);
		h.world.setBlock(264, 41, 268, stone);
		hold(h, 4);
		expect(h.world.getBlock(264, 41, 268)).toBe(AIR);
		expect(events).toEqual([{ x: 264, y: 41, z: 268, blockId: stone }]);
	}, 30_000);

	it('the owner holding a tier 6 pickaxe mines his own treasure: only that cell goes, reported once as 1009', () => {
		// B's kingdom is centred on the aimed cell (264, 41, 268), its treasure.
		const h = fixture({ tier: 6, list: [kingdom('b', 264, 41, 268)], you: 'b' });
		h.world.setBlock(264, 41, 268, TREASURE_ID);
		fill(h, [263, 265], [40, 42], [266, 267], stone); // the rest of the diamond area (3 × 3 × 3) behind it
		h.world.setBlock(263, 41, 268, stone);
		h.world.setBlock(265, 41, 268, stone);
		const broken: BlockBrokenEvent[] = [];
		const removed: BlockBrokenEvent[][] = [];
		h.loop.onBlockBroken = (e) => broken.push(e);
		h.loop.onBlocksRemoved = (r) => removed.push(r);
		h.loop.setLeftMouseDown(true);
		for (let i = 0; i < 60 && h.world.getBlock(264, 41, 268) !== AIR; i++) h.tick(0.05);
		h.loop.setLeftMouseDown(false); // before the next swing reaches the stone behind it
		expect(h.world.getBlock(264, 41, 268)).toBe(AIR);
		expect(broken).toEqual([{ x: 264, y: 41, z: 268, blockId: TREASURE_ID }]);
		expect(removed).toEqual([]);
		expect(h.world.getBlock(263, 41, 268)).toBe(stone);
		expect(h.world.getBlock(265, 41, 268)).toBe(stone);
		for (let x = 263; x <= 265; x++) for (let y = 40; y <= 42; y++) for (let z = 266; z <= 267; z++) expect(h.world.getBlock(x, y, z)).toBe(stone);
	}, 30_000);

	it('a tier 6 area mine next to his own treasure leaves the treasure (an extra area cell) and removes the rest', () => {
		const h = fixture({ tier: 6, list: [kingdom('b', 265, 41, 268)], you: 'b' });
		fill(h, [263, 265], [40, 42], [266, 268], stone);
		h.world.setBlock(265, 41, 268, TREASURE_ID);
		const removed: BlockBrokenEvent[] = [];
		h.loop.onBlocksRemoved = (r) => removed.push(...r);
		hold(h, 1);
		expect(h.world.getBlock(264, 41, 268)).toBe(AIR); // the aimed cell went
		expect(h.world.getBlock(265, 41, 268)).toBe(TREASURE_ID);
		expect(removed.map((r) => r.blockId)).not.toContain(TREASURE_ID);
		expect(removed).toHaveLength(26); // positive control: the other 26 cells went
	}, 30_000);

	it('a tier 6 area mine at a foreign kingdom\'s face removes only the cells outside it', () => {
		const h = fixture({ tier: 6 });
		fill(h, [263, 265], [40, 42], [266, 268], stone); // depth runs z 268 (outside), 267 and 266 (inside A)
		const removed: BlockBrokenEvent[] = [];
		h.loop.onBlocksRemoved = (r) => removed.push(...r);
		hold(h, 1);
		for (let x = 263; x <= 265; x++) for (let y = 40; y <= 42; y++) {
			expect(h.world.getBlock(x, y, 268)).toBe(AIR);
			expect(h.world.getBlock(x, y, 267)).toBe(stone);
			expect(h.world.getBlock(x, y, 266)).toBe(stone);
		}
		expect(removed).toHaveLength(9);
	}, 30_000);

	it('the area highlight never glows a foreign cell or a treasure', () => {
		const glows: string[][] = [];
		const stub = {
			show: () => {}, hide: () => {}, setDenied: () => {},
			setCells: (cells: ReadonlyArray<{ x: number; y: number; z: number }>) => { glows.push(cells.map((c) => `${c.x},${c.y},${c.z}`)); },
		} as unknown as FaceHighlight;
		const h = fixture({ tier: 6, highlight: stub });
		fill(h, [263, 265], [40, 42], [266, 268], stone);
		h.world.setBlock(263, 41, 268, TREASURE_ID);
		h.tick(0.01);
		const last = glows.at(-1)!;
		expect(last).toHaveLength(8);
		for (const k of last) expect(k.endsWith(',268')).toBe(true);
		expect(last).not.toContain('263,41,268');
	}, 30_000);
});

describe('ignite and TNT (kingdoms spec §6.2.3–4)', () => {
	it('a TNT inside a foreign kingdom cannot be lit (one nope); the same TNT just outside can', () => {
		const h = fixture();
		h.world.setBlock(264, 41, 267, tnt);
		h.world.setBlock(264, 41, 268, tnt);
		const primed = () => (h.loop as unknown as { primedTnt: Map<string, unknown> }).primedTnt.size;
		expect(h.loop.ignite(hit(264, 41, 267, 'pz'), 0)).toBe(false);
		expect(primed()).toBe(0);
		expect(h.denied()).toBe(1);
		expect(h.loop.ignite(hit(264, 41, 268, 'pz'), 0)).toBe(true);
		expect(primed()).toBe(1);
	}, 30_000);

	/** Chunks 14..18 cleared; K is a kingdom on (264, 30, 264) with its treasure: box x 249…279, y 15…45, z 249…279. */
	function blastFixture(you: string) {
		const K = kingdom('a', 264, 30, 264);
		const h = fixture({ list: [K], you });
		for (let cx = 14; cx <= 18; cx++) for (let cz = 14; cz <= 18; cz++) {
			const c = h.world.ensureChunk(cx, cz);
			c.blocks.fill(AIR);
			c.lights.fill(0);
			c.liquidFrontier.clear();
		}
		h.player.position = [240.5, 50, 240.5]; // out of every blast
		h.world.setBlock(264, 30, 264, TREASURE_ID);
		const removed: BlockBrokenEvent[] = [];
		h.loop.onBlocksRemoved = (r) => removed.push(...r);
		return { h, removed };
	}

	it('the owner\'s TNT next to his treasure: the treasure stays and is not reported; the stone beside it goes', () => {
		const { h, removed } = blastFixture('a');
		h.world.setBlock(266, 30, 264, tnt);
		h.world.setBlock(267, 30, 264, stone);
		h.world.setBlock(265, 31, 264, stone);
		expect(h.loop.ignite(hit(266, 30, 264, 'py'), 0)).toBe(true);
		h.loop.simulate(3);
		expect(h.world.getBlock(266, 30, 264)).toBe(AIR); // it went off
		expect(h.world.getBlock(264, 30, 264)).toBe(TREASURE_ID);
		expect(h.world.getBlock(267, 30, 264)).toBe(AIR);
		expect(h.world.getBlock(265, 31, 264)).toBe(AIR);
		expect(removed.map((r) => r.blockId)).not.toContain(TREASURE_ID);
		expect(removed).toHaveLength(2);
	}, 30_000);

	it('a foreign igniter\'s TNT at the box face changes nothing inside it and removes what is outside', () => {
		const { h, removed } = blastFixture('b');
		h.world.setBlock(281, 30, 264, tnt); // x 280 is the first column outside the box
		for (const x of [278, 279, 280, 282]) h.world.setBlock(x, 30, 264, stone);
		h.world.setBlock(279, 30, 263, tnt); // inside: never chain-primed
		expect(h.loop.ignite(hit(281, 30, 264, 'py'), 0)).toBe(true);
		h.loop.simulate(3);
		// The blast itself filtered (detonateAt passes mayEdit): the TNT inside was never chain-primed.
		expect((h.loop as unknown as { primedTnt: Map<string, unknown> }).primedTnt.size).toBe(0);
		for (let i = 0; i < 5; i++) h.loop.simulate(0.2);
		expect(h.world.getBlock(278, 30, 264)).toBe(stone);
		expect(h.world.getBlock(279, 30, 264)).toBe(stone);
		expect(h.world.getBlock(279, 30, 263)).toBe(tnt);
		expect(h.world.getBlock(280, 30, 264)).toBe(AIR);
		expect(h.world.getBlock(282, 30, 264)).toBe(AIR);
		expect(h.world.getBlock(264, 30, 264)).toBe(TREASURE_ID);
		expect(removed.map((r) => `${r.x},${r.y},${r.z}`).sort()).toEqual(['280,30,264', '282,30,264']);
	}, 30_000);

	it('a treasure with no kingdom (an orphan cell) still survives a blast next to it', () => {
		const { h, removed } = blastFixture('b');
		h.store.reset([], 'b');
		h.world.setBlock(266, 30, 264, tnt);
		h.world.setBlock(267, 30, 264, stone);
		h.loop.ignite(hit(266, 30, 264, 'py'), 0);
		h.loop.simulate(3);
		expect(h.world.getBlock(264, 30, 264)).toBe(TREASURE_ID);
		expect(h.world.getBlock(267, 30, 264)).toBe(AIR);
		expect(removed.map((r) => r.blockId)).not.toContain(TREASURE_ID);
	}, 30_000);
});

describe('the red target (kingdoms spec §6.4)', () => {
	function highlighted(list: Kingdom[] = [A]) {
		const denied: boolean[] = [];
		const stub = {
			show: () => {}, hide: () => {}, setCells: () => {},
			setDenied: (d: boolean) => { denied.push(d); },
		} as unknown as FaceHighlight;
		const h = fixture({ highlight: stub, list });
		h.player.hotbar = [stone, TREASURE_ID];
		h.player.selected = 0;
		return { h, last: () => denied.at(-1) ?? false, calls: denied };
	}

	it('red on a foreign aimed cell, back to plain on a free one', () => {
		const { h, last, calls } = highlighted();
		h.world.setBlock(264, 41, 267, stone); // inside A
		h.tick(0.01);
		expect(last()).toBe(true);
		h.world.setBlock(264, 41, 268, stone); // the aim moves to the cell just outside
		h.tick(0.01);
		expect(calls.at(-1)).toBe(false);
	}, 30_000);

	it('red when the cell a place would fill is foreign, though the aimed cell is free', () => {
		// C's box is z 269…299: the aimed (264, 41, 268) is outside, its +z place cell (264, 41, 269) inside.
		const { h, last } = highlighted([kingdom('c', 264, 41, 284)]);
		h.world.setBlock(264, 41, 268, stone);
		h.tick(0.01);
		expect(last()).toBe(true);
		h.player.hotbar = [AIR];
		h.tick(0.01);
		expect(last()).toBe(false); // nothing to place: only the aimed cell counts
	}, 30_000);

	it('holding the treasure where its box would overlap A is red; holding stone there is not', () => {
		const { h, last } = highlighted();
		h.world.setBlock(264, 41, 268, stone); // free, and its place cell (264, 41, 269) is free too
		h.tick(0.01);
		expect(last()).toBe(false);
		h.player.selected = 1; // the treasure: kingdomBox(264, 41, 269) is z 254…284, overlapping A
		h.tick(0.01);
		expect(last()).toBe(true);
		h.store.reset([], 'b');
		h.tick(0.01);
		expect(last()).toBe(false);
	}, 30_000);
});

describe('restoreRemote (kingdoms spec §6.3)', () => {
	it('applies the op without writing the overlay; enqueueRemote of the same op does write it', () => {
		const h = fixture();
		const overlay = new ChunkOverlay();
		h.loop.mp = { overlay };
		const op: Op = [264, 41, 268, stone, 0, 0];
		h.loop.restoreRemote([op]);
		h.tick(0.01);
		expect(h.world.getBlock(264, 41, 268)).toBe(stone);
		expect(overlay.get(264, 41, 268)).toBeUndefined();
		// Positive control: the ordinary remote path writes the overlay.
		h.loop.enqueueRemote([[264, 41, 266, stone, 0, 0]]);
		h.tick(0.01);
		expect(h.world.getBlock(264, 41, 266)).toBe(stone);
		expect(overlay.get(264, 41, 266)).toEqual([stone, 0, 0]);
	}, 30_000);
});

describe('GameLoop.kingdoms wires the liquid scheduler (plan T3/T4)', () => {
	it('sets scheduler.kingdoms, reseeds each changed box, and a second set unsubscribes the first store', () => {
		const h = makeLoop();
		const sched = (h.loop as unknown as { scheduler: LiquidScheduler }).scheduler;
		const seen: GeoBox[] = [];
		const spy = vi.fn((b: GeoBox) => { seen.push(b); });
		sched.reseedBox = spy;
		const s1 = new KingdomStore(HEIGHT);
		s1.reset([], 'b');
		h.loop.kingdoms = s1;
		expect(h.loop.kingdoms).toBe(s1);
		expect(sched.kingdoms).toBe(s1);
		s1.upsert(A);
		expect(seen).toEqual([A.box]);
		const s2 = new KingdomStore(HEIGHT);
		h.loop.kingdoms = s2;
		expect(sched.kingdoms).toBe(s2);
		s1.remove('a');
		expect(spy).toHaveBeenCalledTimes(1);
		h.loop.kingdoms = null;
		expect(sched.kingdoms).toBeNull();
	});
});
