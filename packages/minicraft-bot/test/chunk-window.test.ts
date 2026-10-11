// Spec C section 7.4 (C19): the light-free chunk windows of the Node mod host.
import { describe, it, expect, vi } from 'vitest';
import { World } from '../../../src/engine/world/world';
import { ChunkWindows } from '../src/chunk-window';
import { createReader, worldReads } from '../../../src/mods/api';

const world = () => new World(741281, { height: 256, genVersion: 4, saveVersion: 3 });

describe('ChunkWindows', () => {
	it('starts no chunk after the 6 ms budget, and at least one per tick', () => {
		let t = 0;
		const w = world();
		const real = w.ensureChunkBare.bind(w);
		vi.spyOn(w, 'ensureChunkBare').mockImplementation((cx, cz) => { t += 5; return real(cx, cz); });
		const win = new ChunkWindows(w, { now: () => t });
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
		expect(win.pump(t)).toBe(2);        // 5 ms, then 10 ms >= 6 ms: stop
		t += 100;
		expect(win.pump(t)).toBe(2);
	});

	it('starts a chunk while the tick has used less than the budget: 5 ms gone, one more', () => {
		let t = 0;
		const w = world();
		const real = w.ensureChunkBare.bind(w);
		vi.spyOn(w, 'ensureChunkBare').mockImplementation((cx, cz) => { t += 1; return real(cx, cz); });
		const win = new ChunkWindows(w, { now: () => t });
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
		expect(win.pump(0)).toBe(6);        // 1 ms each: stop when 6 ms are used
	});

	it('a window crosses the east-west seam', () => {
		const w = world();
		const win = new ChunkWindows(w, { budgetMs: 1e9 });
		win.setAnchors(new Map([['noah', { x: 505, z: 256 }]]));
		win.pump(0);
		expect(w.getChunk(31, 16)).toBeDefined();
		expect(w.getChunk(2, 16)).toBeDefined();   // x 32-47, within 80 blocks of 505 across the seam
		expect(w.getChunk(16, 16)).toBeUndefined(); // the far side of the world
		expect(win.complete('noah')).toBe(true);
	});

	it('builds one chunk even when the budget is already gone', () => {
		const w = world();
		const win = new ChunkWindows(w, { now: () => 7 });          // 7 ms elapsed since the tick started at 0
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
		expect(win.pump(0)).toBe(1);
	});

	it('builds the chunk of the anchor first, and a window holds about 100 chunks', () => {
		const w = world();
		const real = w.ensureChunkBare.bind(w);
		const order: string[] = [];
		vi.spyOn(w, 'ensureChunkBare').mockImplementation((cx, cz) => { order.push(`${cx},${cz}`); return real(cx, cz); });
		const win = new ChunkWindows(w, { budgetMs: 1e9 });
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
		expect(win.complete('noah')).toBe(false);
		win.pump(0);
		expect(order[0]).toBe('16,16');
		expect(w.chunkCount).toBeGreaterThanOrEqual(80);
		expect(w.chunkCount).toBeLessThanOrEqual(121);
		expect(win.complete('noah')).toBe(true);
		expect(win.complete('nobody')).toBe(false);
	});

	it('does not build a chunk outside the world on a non-wrap edge', () => {
		const w = new World(741281, { height: 256, genVersion: 2, saveVersion: 3 });   // gen 2 does not wrap
		const win = new ChunkWindows(w, { budgetMs: 1e9 });
		win.setAnchors(new Map([['noah', { x: 4, z: 4 }]]));
		win.pump(0);
		expect(w.getChunk(0, 0)).toBeDefined();
		expect(w.getChunk(31, 0)).toBeUndefined();     // no wrap: the far side is not in the window
		expect(win.complete('noah')).toBe(true);
	});

	it('two overlapping windows share chunks: dropping one keeps the shared chunks and frees the rest', () => {
		let t = 0;
		const w = world();
		const win = new ChunkWindows(w, { budgetMs: 1e9, now: () => t });
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }], ['ben', { x: 280, z: 256 }]]));   // 24 blocks apart
		win.pump(0);
		win.setAnchors(new Map([['ben', { x: 280, z: 256 }]]));                                    // noah leaves
		t = 60_000; win.pump(t);
		expect(w.getChunk(16, 16)).toBeDefined();     // x 256-271: in both windows, ben still needs it
		expect(w.getChunk(11, 16)).toBeUndefined();   // x 176-191: only noah's window reached it
	});

	it('rule reads never build a chunk: the chunk count stays flat', () => {
		const w = world();
		const win = new ChunkWindows(w, { budgetMs: 1e9 });
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
		win.pump(0);
		const n = w.chunkCount;
		const r = createReader(worldReads(w));
		for (let i = 0; i < 500; i++) expect(typeof r.block(100 + (i % 400), 64, 256 + ((i * 7) % 300))).toBe('number');
		expect(w.chunkCount).toBe(n);
	});

	it('drops a window 60 s after its owner leaves, not before', () => {
		let t = 0;
		const w = world();
		const win = new ChunkWindows(w, { budgetMs: 1e9, now: () => t });
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
		win.pump(0);
		win.setAnchors(new Map());
		t = 59_999; win.pump(t);
		expect(w.getChunk(16, 16)).toBeDefined();
		t = 60_000; win.pump(t);
		expect(w.getChunk(16, 16)).toBeUndefined();
	});

	it('an owner who comes back before the 60 s keeps the window', () => {
		let t = 0;
		const w = world();
		const win = new ChunkWindows(w, { budgetMs: 1e9, now: () => t });
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
		win.pump(0);
		win.setAnchors(new Map());
		t = 30_000;
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
		t = 90_000; win.pump(t);
		expect(w.getChunk(16, 16)).toBeDefined();
	});

	it('a treasure that moves frees the chunks of the old place after the move', () => {
		const w = world();
		const win = new ChunkWindows(w, { budgetMs: 1e9 });
		win.setAnchors(new Map([['noah', { x: 100, z: 100 }]]));
		win.pump(0);
		expect(w.getChunk(6, 6)).toBeDefined();
		win.setAnchors(new Map([['noah', { x: 400, z: 400 }]]));
		win.pump(0);
		expect(w.getChunk(6, 6)).toBeUndefined();
		expect(w.getChunk(25, 25)).toBeDefined();
	});

	it('does not drop a chunk that it did not build', () => {
		const w = world();
		const own = w.ensureChunk(16, 16);       // built by someone else, with light
		const win = new ChunkWindows(w, { budgetMs: 1e9 });
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
		win.pump(0);
		win.dispose();
		expect(w.getChunk(16, 16)).toBe(own);
		expect(w.getChunk(15, 16)).toBeUndefined();
	});

	it('a window drop keeps a chunk that was in the world before the window', () => {
		let t = 0;
		const w = world();
		const own = w.ensureChunk(16, 16);
		const win = new ChunkWindows(w, { budgetMs: 1e9, now: () => t });
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
		win.pump(0);
		win.setAnchors(new Map());
		t = 60_000; win.pump(t);
		expect(w.getChunk(16, 16)).toBe(own);
		expect(w.getChunk(15, 15)).toBeUndefined();
	});

	it('dispose drops every chunk it built', () => {
		const w = world();
		const win = new ChunkWindows(w, { budgetMs: 1e9 });
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }], ['ben', { x: 100, z: 400 }]]));
		win.pump(0);
		expect(w.chunkCount).toBeGreaterThan(100);
		win.dispose();
		expect(w.chunkCount).toBe(0);
	});

	it('covers says whether a cell lies in some window, built or not, across the seam too', () => {
		const w = world();
		const win = new ChunkWindows(w, { budgetMs: 0 });
		expect(win.covers(256, 256)).toBe(false);
		win.setAnchors(new Map([['noah', { x: 505, z: 256 }]]));
		expect(win.covers(505, 256)).toBe(true);        // not built yet: still covered
		expect(win.covers(40, 256)).toBe(true);         // x 40 is 47 blocks east of 505 across the seam
		expect(win.covers(256, 256)).toBe(false);
		expect(win.covers(505, 400)).toBe(false);
		win.setAnchors(new Map());
		expect(win.covers(505, 256)).toBe(true);        // the window lives 60 s after the owner leaves
	});

	it('builds 100 real chunks with p95 under 40 ms each (seed 741281)', () => {
		// Wall-clock time: the best p95 of three fresh worlds (a stall of a busy machine moves one run, a slow builder moves all three).
		let best = Infinity;
		for (let attempt = 0; attempt < 3 && !(best < 40); attempt++) {
			const w = world();
			const real = w.ensureChunkBare.bind(w);
			const ms: number[] = [];
			vi.spyOn(w, 'ensureChunkBare').mockImplementation((cx, cz) => {
				const t0 = performance.now();
				const c = real(cx, cz);
				ms.push(performance.now() - t0);
				return c;
			});
			const win = new ChunkWindows(w, { budgetMs: 1e9 });
			win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
			win.pump(0);
			expect(ms.length).toBeGreaterThanOrEqual(80);
			ms.sort((a, b) => a - b);
			best = Math.min(best, ms[Math.floor(ms.length * 0.95)]);
		}
		expect(best).toBeLessThan(40);
	});
});
