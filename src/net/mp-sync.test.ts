// Multiplayer plan task C4: MpSync — T7 (echo rule, end to end), T15 (lamp colour read at flush), T16 (extras).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { World } from '../engine/world/world';
import { AIR } from '../data/blocks.data';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import { MpSync, cleanExtras, extrasModsOn, extrasResearch, EXTRAS_STASH_KEY, type StorageLike } from './mp-sync';
import { colorToInt, MAX_OPS_PER_EDIT, type EditMsg, type EditOut, type Op } from './protocol';

const STONE = BLOCK_BY_NAME['stone'].id;
const DIRT = BLOCK_BY_NAME['dirt'].id;
const LAMP = BLOCK_BY_NAME['lamp'].id;

class MemStorage implements StorageLike {
	m = new Map<string, string>();
	getItem(k: string): string | null { return this.m.get(k) ?? null; }
	setItem(k: string, v: string): void { this.m.set(k, v); }
	removeItem(k: string): void { this.m.delete(k); }
}

/** A minimal lamp registry: MpSync only reads colours. */
class LightsStub {
	private c = new Map<string, string>();
	add(x: number, y: number, z: number, hex: string): void { this.c.set(`${x},${y},${z}`, hex); }
	getColor(x: number, y: number, z: number): string | null { return this.c.get(`${x},${y},${z}`) ?? null; }
}

function setup(lights: LightsStub | null = null) {
	const world = World.create(3);
	world.ensureChunk(0, 0);
	const sent: Array<{ t: string; [k: string]: unknown }> = [];
	const applied: Op[][] = [];
	const storage = new MemStorage();
	let extras: unknown = { inventory: { 1: 3 } };
	const sync = new MpSync(world, lights, (m) => sent.push(m as { t: string }), () => extras, storage, (ops) => applied.push(ops), 'world-a');
	world.onLocalWrite = (x, y, z) => sync.record(x, y, z);
	return { world, sent, applied, storage, sync, setExtras: (e: unknown) => { extras = e; } };
}

const Y = 70;

afterEach(() => { vi.useRealTimers(); });

describe('MpSync.flushFrame', () => {
	it('sends one edit per frame with the cells as they are at flush time', () => {
		const { world, sent, sync } = setup();
		world.setBlock(1, Y, 1, STONE);
		world.setBlock(1, Y, 1, DIRT);
		world.setBlock(2, Y, 1, STONE);
		sync.flushFrame();
		expect(sent).toHaveLength(1);
		const m = sent[0] as unknown as EditMsg;
		expect(m.t).toBe('edit');
		expect(m.cid).toBe(1);
		expect(m.ops).toEqual([[1, Y, 1, DIRT, 0, 0], [2, Y, 1, STONE, 0, 0]]);
		sync.flushFrame();
		expect(sent).toHaveLength(1);
	});

	it('sends the fluid meta of flowing liquid', () => {
		const { world, sent, sync } = setup();
		world.setBlockFlow(3, Y, 3, BLOCK_BY_NAME['water'].id, 2);
		sync.flushFrame();
		expect((sent[0] as unknown as EditMsg).ops[0][4]).toBe(0x82);
	});

	it(`splits a frame into messages of at most ${MAX_OPS_PER_EDIT} ops, each with its own cid`, () => {
		const { world, sent, sync } = setup();
		for (let i = 0; i < 4500; i++) world.setBlock(i % 16, 60 + Math.floor(i / 256), Math.floor(i / 16) % 16, STONE);
		sync.flushFrame();
		expect(sent.map((m) => (m as unknown as EditMsg).ops.length)).toEqual([2000, 2000, 500]);
		expect(sent.map((m) => (m as unknown as EditMsg).cid)).toEqual([1, 2, 3]);
	});
	it('a cell whose chunk is evicted before the flush is still sent, with the id and fluid it was written with', () => {
		const { world, sent, sync } = setup();
		world.setBlockFlow(1, Y, 2, BLOCK_BY_NAME['water'].id, 3);
		world.setBlock(2, Y, 2, STONE);
		expect(world.dropChunk(0, 0)).toBe(true);
		sync.flushFrame();
		expect((sent[0] as unknown as EditMsg).ops).toEqual([[1, Y, 2, BLOCK_BY_NAME['water'].id, 0x83, 0], [2, Y, 2, STONE, 0, 0]]);
	});
});

describe('T7: echo rule end to end (spec §6)', () => {
	function run() {
		const s = setup();
		const { world, sync, applied } = s;
		const you = 7;
		// Place, flush (cid 1); mine, flush (cid 2).
		world.setBlock(5, Y, 5, STONE);
		sync.flushFrame();
		world.setBlock(5, Y, 5, AIR);
		sync.flushFrame();
		const echo1: EditOut = { t: 'edit', seq: 1, by: you, cid: 1, ops: [[5, Y, 5, STONE, 0, 0]] };
		const foreign: EditOut = { t: 'edit', seq: 2, by: 9, ops: [[5, Y, 5, DIRT, 0, 0]] };
		const echo2: EditOut = { t: 'edit', seq: 3, by: you, cid: 2, ops: [[5, Y, 5, AIR, 0, 0]] };
		for (const m of [echo1, foreign, echo2]) sync.onEdit(m, you);
		// The final value is the last op applied to the cell (what the loop's drain would leave).
		let final: number | null = null;
		for (const ops of applied) for (const op of ops) if (op[0] === 5 && op[1] === Y && op[2] === 5) final = op[3];
		return { applied, final };
	}

	it('never applies the stale stone echo (no flicker)', () => {
		const { applied } = run();
		const stone = applied.flat().filter((op) => op[3] === STONE);
		expect(stone).toEqual([]);
	});

	it('ends at the highest-seq op (the author\'s mine) despite a foreign op in between', () => {
		const { final } = run();
		expect(final).toBe(AIR);
	});

	it('applies foreign ops, and own echoes when nothing newer is pending', () => {
		const { world, sync, applied } = setup();
		world.setBlock(6, Y, 6, STONE);
		sync.flushFrame();
		sync.onEdit({ t: 'edit', seq: 1, by: 2, ops: [[9, Y, 9, DIRT, 0, 0]] }, 1);
		sync.onEdit({ t: 'edit', seq: 2, by: 1, cid: 1, ops: [[6, Y, 6, STONE, 0, 0]] }, 1);
		expect(applied).toEqual([[[9, Y, 9, DIRT, 0, 0]], [[6, Y, 6, STONE, 0, 0]]]);
	});

	it('does not call apply for a batch whose ops were all skipped', () => {
		const { world, sync, applied } = setup();
		world.setBlock(6, Y, 6, STONE);
		sync.flushFrame();
		world.setBlock(6, Y, 6, AIR);
		sync.flushFrame();
		sync.onEdit({ t: 'edit', seq: 1, by: 1, cid: 1, ops: [[6, Y, 6, STONE, 0, 0]] }, 1);
		expect(applied).toEqual([]);
	});
});

describe('T15: lamp colour is read at flush, not in the hook (spec §7.1)', () => {
	it('placeBlock ordering (setBlock, then lights.add) still sends the colour', () => {
		const lights = new LightsStub();
		const { world, sent, sync } = setup(lights);
		world.setBlock(4, Y, 4, LAMP);
		lights.add(4, Y, 4, '#FF8A99');
		sync.flushFrame();
		const op = (sent[0] as unknown as EditMsg).ops[0];
		expect(op[3]).toBe(LAMP);
		expect(op[5]).toBe(colorToInt('#FF8A99'));
	});

	it('a cell with no lamp colour sends 0', () => {
		const { world, sent, sync } = setup(new LightsStub());
		world.setBlock(4, Y, 4, STONE);
		sync.flushFrame();
		expect((sent[0] as unknown as EditMsg).ops[0][5]).toBe(0);
	});
});

describe('T16: extras (spec §7.1)', () => {
	it('markDirty sends one extras message 5 s later, however often it is called', () => {
		vi.useFakeTimers();
		const { sent, sync, setExtras } = setup();
		sync.markDirty();
		vi.advanceTimersByTime(2000);
		setExtras({ inventory: { 1: 4 } });
		sync.markDirty();
		vi.advanceTimersByTime(2999);
		expect(sent).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(sent).toEqual([{ t: 'extras', data: { inventory: { 1: 4 } } }]);
		vi.advanceTimersByTime(10_000);
		expect(sent).toHaveLength(1);
	});

	it('markDirty mirrors the extras to storage on every call', () => {
		const { storage, sync, setExtras } = setup();
		sync.markDirty();
		setExtras({ inventory: { 2: 1 } });
		sync.markDirty();
		expect(MpSync.readStash(storage, 'world-a')).toEqual({ inventory: { 2: 1 } });
		expect(MpSync.readStash(storage, 'world-b')).toBeNull();
	});

	it('flush sends extras now and cancels the pending debounce', async () => {
		vi.useFakeTimers();
		const { sent, sync } = setup();
		sync.markDirty();
		await sync.flush();
		expect(sent).toEqual([{ t: 'extras', data: { inventory: { 1: 3 } } }]);
		vi.advanceTimersByTime(10_000);
		expect(sent).toHaveLength(1);
	});

	it('a new MpSync re-sends the stash after welcome, then clears it', () => {
		const a = setup();
		a.sync.markDirty();
		const world = World.create(3);
		const sent: unknown[] = [];
		const b = new MpSync(world, null, (m) => sent.push(m), () => ({ inventory: {} }), a.storage, () => {}, 'world-a');
		b.resendStashed();
		expect(sent).toEqual([{ t: 'extras', data: { inventory: { 1: 3 } } }]);
		expect(a.storage.getItem('mp:extras')).toBeNull();
		b.resendStashed();
		expect(sent).toHaveLength(1);
	});

	it('a stash from another world is dropped, never sent', () => {
		const a = setup();
		a.sync.markDirty();
		const sent: unknown[] = [];
		const b = new MpSync(World.create(3), null, (m) => sent.push(m), () => ({}), a.storage, () => {}, 'world-b');
		b.resendStashed();
		expect(sent).toEqual([]);
		expect(a.storage.getItem('mp:extras')).toBeNull();
	});
});

describe('kingdoms: deny support (kingdoms spec §6.3)', () => {
	it('hasNewerWrite: a pending write with a newer cid counts, the denied cid itself does not', () => {
		const { world, sync } = setup();
		world.setBlock(5, Y, 5, STONE);
		sync.flushFrame(); // cid 1
		expect(sync.hasNewerWrite(5, Y, 5, 1)).toBe(false);
		world.setBlock(5, Y, 5, DIRT);
		sync.flushFrame(); // cid 2
		expect(sync.hasNewerWrite(5, Y, 5, 1)).toBe(true);
		expect(sync.hasNewerWrite(5, Y, 5, 2)).toBe(false);
		expect(sync.hasNewerWrite(6, Y, 6, 1)).toBe(false);
	});

	it('hasNewerWrite: an unsent write still waiting in touched counts as newer', () => {
		const { world, sync } = setup();
		world.setBlock(5, Y, 5, STONE);
		sync.flushFrame(); // cid 1
		world.setBlock(5, Y, 5, DIRT); // not flushed
		expect(sync.hasNewerWrite(5, Y, 5, 1)).toBe(true);
		// A cell that is only touched (never sent) counts too.
		world.setBlock(7, Y, 7, STONE);
		expect(sync.hasNewerWrite(7, Y, 7, 1)).toBe(true);
	});

	it('hasNewerWrite wraps x like record does', () => {
		const { world, sync } = setup();
		world.setBlock(5, Y, 5, STONE);
		sync.flushFrame(); // cid 1
		world.setBlock(5, Y, 5, DIRT);
		sync.flushFrame(); // cid 2
		expect(sync.hasNewerWrite(5 + 512, Y, 5, 1)).toBe(true);
	});

	it('clearPending forgets the cell only at that cid', () => {
		const { world, sync } = setup();
		world.setBlock(5, Y, 5, STONE);
		world.setBlock(6, Y, 6, STONE);
		sync.flushFrame(); // cid 1: both cells
		world.setBlock(6, Y, 6, DIRT);
		sync.flushFrame(); // cid 2: (6,Y,6)
		sync.clearPending(5, Y, 5, 1);
		sync.clearPending(6, Y, 6, 1); // (6,Y,6) is pending at cid 2: kept
		expect([...sync.pendingCells()]).toEqual([[6, Y, 6]]);
		sync.clearPending(6, Y, 6, 2);
		expect([...sync.pendingCells()]).toEqual([]);
	});

	it('pendingCells lists sent, unechoed cells and the unsent ones, once each', () => {
		const { world, sync } = setup();
		world.setBlock(5, Y, 5, STONE);
		world.setBlock(6, Y, 6, STONE);
		sync.flushFrame(); // cid 1
		sync.onEdit({ t: 'edit', seq: 1, by: 1, cid: 1, ops: [[6, Y, 6, STONE, 0, 0]] }, 1); // echo: (6,Y,6) settled
		world.setBlock(5, Y, 5, DIRT); // touched and pending
		world.setBlock(8, Y, 8, STONE); // touched only
		const cells = [...sync.pendingCells()].map((c) => c.join(',')).sort();
		expect(cells).toEqual([`5,${Y},5`, `8,${Y},8`]);
	});

	it('onSent reports the cid and cells of every batch sent, split batches included', () => {
		const { world, sync } = setup();
		const seen: Array<[number, number]> = [];
		const first: Array<[number, number, number]>[] = [];
		sync.onSent = (cid, cells) => {
			seen.push([cid, cells.length]);
			first.push(cells.slice(0, 1));
		};
		world.setBlock(1, Y, 2, STONE);
		sync.flushFrame();
		for (let i = 0; i < MAX_OPS_PER_EDIT + 3; i++) world.setBlock(i % 16, 60 + Math.floor(i / 256), Math.floor(i / 16) % 16, STONE);
		sync.flushFrame();
		expect(seen).toEqual([[1, 1], [2, MAX_OPS_PER_EDIT], [3, 3]]);
		expect(first[0]).toEqual([[1, Y, 2]]);
	});
});

// Spec C section 8: the extras carry the player's research and his own mod switch. An old stash without them still parses.
describe('MpSync: research and mods in the extras', () => {
	const siegeExtras = { inventory: { 1: 3 }, research: ['siege_shooters'], mods: { on: ['siege'] } };

	it('the extras message and the stash carry research and mods', async () => {
		const { sync, sent, storage, setExtras } = setup();
		setExtras(siegeExtras);
		await sync.flush();
		expect(sent.at(-1)).toEqual({ t: 'extras', data: siegeExtras });
		expect(MpSync.readStash(storage, 'world-a')).toEqual(siegeExtras);
	});

	it('a stash from before this build (no research, no mods) still parses, and reads as no research and no packs on', () => {
		const { storage } = setup();
		storage.setItem(EXTRAS_STASH_KEY, JSON.stringify({ tag: 'world-a', data: { inventory: { 1: 3 }, hotbar: [1, 2, 3] } }));
		const old = MpSync.readStash(storage, 'world-a');
		expect(old).toEqual({ inventory: { 1: 3 }, hotbar: [1, 2, 3] });
		expect(extrasResearch(old)).toEqual([]);
		expect(extrasModsOn(old)).toEqual([]);
	});

	it('a stash with a malformed research or mods loses just those fields', () => {
		const { storage } = setup();
		storage.setItem(EXTRAS_STASH_KEY, JSON.stringify({ tag: 'world-a', data: { inventory: { 1: 3 }, research: 'x', mods: { on: 'siege' } } }));
		expect(MpSync.readStash(storage, 'world-a')).toEqual({ inventory: { 1: 3 } });
	});

	it('cleanExtras keeps the strings of a research list and of the switch, and drops the rest', () => {
		expect(cleanExtras({ research: ['a', 7 as unknown as string, 'b'], mods: { on: ['siege', null as unknown as string] } })).toEqual({ research: ['a', 'b'], mods: { on: ['siege'] } });
		expect(cleanExtras({ mods: 5 as unknown as { on: string[] } })).toEqual({});
		expect(cleanExtras({ inventory: { 1: 2 } })).toEqual({ inventory: { 1: 2 } });
	});

	it('extrasResearch and extrasModsOn read a welcome extras the same way, and undefined or null as empty', () => {
		expect(extrasResearch(siegeExtras)).toEqual(['siege_shooters']);
		expect(extrasModsOn(siegeExtras)).toEqual(['siege']);
		for (const none of [undefined, null, {}]) {
			expect(extrasResearch(none)).toEqual([]);
			expect(extrasModsOn(none)).toEqual([]);
		}
	});
});
