// Mod system S5.1 (spec §7.3, Review Focus 4): the World edit funnel. A listener hears setBlock and setBlockFlow writes made
// inside a kind scope; with no listener (or no kind) the write path does no funnel work at all.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { World, type EditKind } from './world';
import { Chunk } from './chunk';
import { AIR, BLOCK_BY_NAME } from '../../data/blocks.data';

const stone = BLOCK_BY_NAME['stone'].id, dirt = BLOCK_BY_NAME['dirt'].id, water = BLOCK_BY_NAME['water'].id;
type Ev = [number, number, number, number, number, EditKind];

function flatWorld(): World {
	const w = new World(1);
	const c = w.ensureChunk(2, 2);
	c.blocks.fill(AIR);
	c.liquidFrontier.clear();
	return w;
}
// An interior cell of chunk (2,2): all six neighbours are in the same chunk.
const X = 38, Y = 10, Z = 38;

afterEach(() => vi.restoreAllMocks());

describe('World.addEditListener / withKind', () => {
	it('tells a listener (x, y, z, oldId, newId, kind) after a setBlock made inside withKind', () => {
		const w = flatWorld();
		const seen: Ev[] = [];
		w.addEditListener((...e) => seen.push(e));
		w.withKind('place', () => w.setBlock(X, Y, Z, stone));
		w.withKind('mine', () => w.setBlock(X, Y, Z, AIR));
		expect(seen).toEqual([[X, Y, Z, AIR, stone, 'place'], [X, Y, Z, stone, AIR, 'mine']]);
	});

	it('fires after the write: the listener reads the new id', () => {
		const w = flatWorld();
		let read = -1;
		w.addEditListener((x, y, z) => { read = w.getBlock(x, y, z); });
		w.withKind('mod', () => w.setBlock(X, Y, Z, stone));
		expect(read).toBe(stone);
	});

	it('fires for setBlockFlow too, with the old and new ids', () => {
		const w = flatWorld();
		const seen: Ev[] = [];
		w.addEditListener((...e) => seen.push(e));
		w.withKind('world', () => w.setBlockFlow(X, Y, Z, water, 3));
		expect(seen).toEqual([[X, Y, Z, AIR, water, 'world']]);
	});

	it('drops a write that has no kind: the listener is not called', () => {
		const w = flatWorld();
		const fn = vi.fn();
		w.addEditListener(fn);
		w.setBlock(X, Y, Z, stone);
		w.setBlockFlow(X, Y + 1, Z, water, 1);
		expect(fn).not.toHaveBeenCalled();
	});

	it('does not fire for a write that changes nothing', () => {
		const w = flatWorld();
		w.setBlock(X, Y, Z, stone);
		const fn = vi.fn();
		w.addEditListener(fn);
		w.withKind('mod', () => w.setBlock(X, Y, Z, stone));
		expect(fn).not.toHaveBeenCalled();
	});

	it('canonicalises x on a wrap world (the event carries the canonical cell)', () => {
		const w = World.create(5);
		w.ensureChunk(0, 8);
		const seen: Ev[] = [];
		w.addEditListener((...e) => seen.push(e));
		w.withKind('mod', () => w.setBlock(-2, 250, 130, stone));
		expect(seen).toHaveLength(1);
		expect(seen[0][0]).toBe(w.canonX(-2));
		expect(seen[0][0]).toBeGreaterThan(0);
	});

	it('does not fire when editGuard refuses, and not for writeRemote', () => {
		const w = flatWorld();
		const fn = vi.fn();
		w.addEditListener(fn);
		w.editGuard = () => false;
		w.withKind('mod', () => w.setBlock(X, Y, Z, stone));
		w.editGuard = null;
		w.withKind('mod', () => w.writeRemote(X, Y, Z, stone, 0));
		expect(fn).not.toHaveBeenCalled();
	});

	it('keeps onLocalWrite as it was: called once per write, kind or not', () => {
		const w = flatWorld();
		const local = vi.fn();
		w.onLocalWrite = local;
		w.addEditListener(() => {});
		w.setBlock(X, Y, Z, stone);
		w.withKind('place', () => w.setBlock(X, Y + 1, Z, stone));
		expect(local).toHaveBeenCalledTimes(2);
	});

	it('unsubscribes with the returned function, also from inside a listener', () => {
		const w = flatWorld();
		const a = vi.fn(), b = vi.fn();
		const offA = w.addEditListener(() => { a(); offA(); });
		w.addEditListener(b);
		w.withKind('mod', () => { w.setBlock(X, Y, Z, stone); w.setBlock(X, Y + 1, Z, stone); });
		expect(a).toHaveBeenCalledTimes(1);
		expect(b).toHaveBeenCalledTimes(2);
	});

	it('a listener that throws does not undo the write or silence the others', () => {
		const w = flatWorld();
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		const after = vi.fn();
		w.addEditListener(() => { throw new Error('boom'); });
		w.addEditListener(after);
		w.withKind('mod', () => w.setBlock(X, Y, Z, stone));
		expect(w.getBlock(X, Y, Z)).toBe(stone);
		expect(after).toHaveBeenCalledTimes(1);
		expect(err).toHaveBeenCalled();
	});

	it('a listener added inside a kind scope hears the rest of that scope; one removed there hears nothing more', () => {
		const w = flatWorld();
		const late = vi.fn(), early = vi.fn();
		w.withKind('mod', () => {
			w.setBlock(X, Y, Z, stone);
			w.addEditListener(late);
			const off = w.addEditListener(early);
			w.setBlock(X, Y + 1, Z, stone);
			off();
			w.setBlock(X, Y + 2, Z, stone);
		});
		expect(late).toHaveBeenCalledTimes(2);
		expect(early).toHaveBeenCalledTimes(1);
	});

	it('after an inner scope ends inside an outer one, writes are still reported with the outer kind', () => {
		const w = flatWorld();
		const kinds: EditKind[] = [];
		w.addEditListener((_x, _y, _z, _o, _n, k) => kinds.push(k));
		w.withKind('blast', () => { w.withKind('world', () => {}); w.setBlock(X, Y, Z, stone); });
		expect(kinds).toEqual(['blast']);
	});

	it('withKind returns the value of fn', () => {
		const w = flatWorld();
		expect(w.withKind('mod', () => 42)).toBe(42);
	});

	it('withKind restores the previous kind after a nested scope, so later events keep the outer kind', () => {
		const w = flatWorld();
		const kinds: EditKind[] = [];
		w.addEditListener((_x, _y, _z, _o, _n, k) => kinds.push(k));
		w.withKind('mine', () => {
			w.withKind('world', () => w.setBlock(X, Y, Z, stone));
			w.setBlock(X, Y + 1, Z, stone);
		});
		w.setBlock(X, Y + 2, Z, stone); // outside every scope: no kind, no event
		expect(kinds).toEqual(['world', 'mine']);
	});

	it('withKind restores the previous kind when fn throws', () => {
		const w = flatWorld();
		const kinds: EditKind[] = [];
		w.addEditListener((_x, _y, _z, _o, _n, k) => kinds.push(k));
		expect(() => w.withKind('mod', () => { throw new Error('x'); })).toThrow('x');
		w.setBlock(X, Y, Z, stone);
		expect(kinds).toEqual([]);
		w.withKind('place', () => {
			try { w.withKind('mod', () => { throw new Error('y'); }); } catch { /* the scope must still unwind */ }
			w.setBlock(X, Y + 1, Z, stone);
		});
		expect(kinds).toEqual(['place']);
	});
});

describe('the funnel costs nothing without a listener (Review Focus 4)', () => {
	// markLiquidFrontier reads the 7 cells around the write with Chunk.get; the old id would be one read more.
	const GETS_WITHOUT_FUNNEL = 7;
	function getsDuring(_w: World, f: () => void): number {
		const spy = vi.spyOn(Chunk.prototype, 'get');
		f();
		const n = spy.mock.calls.length;
		spy.mockRestore();
		return n;
	}

	it('World.setBlock and setBlockFlow read no old id with no listener, even inside a kind scope', () => {
		const w = flatWorld();
		expect(getsDuring(w, () => w.setBlock(X, Y, Z, stone))).toBe(GETS_WITHOUT_FUNNEL);
		expect(getsDuring(w, () => w.withKind('place', () => w.setBlock(X, Y + 1, Z, stone)))).toBe(GETS_WITHOUT_FUNNEL);
		expect(getsDuring(w, () => w.withKind('world', () => w.setBlockFlow(X, Y + 2, Z, water, 2)))).toBe(GETS_WITHOUT_FUNNEL);
	});

	it('with a listener but no kind it still reads no old id', () => {
		const w = flatWorld();
		w.addEditListener(() => {});
		expect(getsDuring(w, () => w.setBlock(X, Y, Z, stone))).toBe(GETS_WITHOUT_FUNNEL);
		expect(getsDuring(w, () => w.setBlockFlow(X, Y + 1, Z, water, 2))).toBe(GETS_WITHOUT_FUNNEL);
	});

	it('with a listener and a kind it reads the old id exactly once', () => {
		const w = flatWorld();
		w.addEditListener(() => {});
		expect(getsDuring(w, () => w.withKind('mod', () => w.setBlock(X, Y, Z, stone)))).toBe(GETS_WITHOUT_FUNNEL + 1);
		expect(getsDuring(w, () => w.withKind('mod', () => w.setBlockFlow(X, Y + 1, Z, water, 2)))).toBe(GETS_WITHOUT_FUNNEL + 1);
	});

	it('removing the last listener inside a kind scope stops the old-id read at once', () => {
		const w = flatWorld();
		const off = w.addEditListener(() => {});
		expect(getsDuring(w, () => w.withKind('mod', () => { off(); w.setBlock(X, Y, Z, stone); }))).toBe(GETS_WITHOUT_FUNNEL);
	});

	it('after the last listener is removed the old id is not read again', () => {
		const w = flatWorld();
		const off = w.addEditListener(() => {});
		off();
		expect(getsDuring(w, () => w.withKind('mod', () => w.setBlock(X, Y, Z, dirt)))).toBe(GETS_WITHOUT_FUNNEL);
	});
});
