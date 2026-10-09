// Mod system S5.3 (spec §7.3, Review Focus 4): the capped edit queue both hosts share.
import { describe, it, expect, vi } from 'vitest';
import { EditQueue, EDIT_QUEUE_MAX, feedFromWorld, dispatchQueue, type QueueItem } from './edit-queue';
import { World } from '../engine/world/world';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';

const stone = BLOCK_BY_NAME['stone'].id;
const edit = (i: number): QueueItem => ({ x: i, y: 1, z: 1, oldId: 0, newId: 1, kind: 'blast' });

describe('EditQueue', () => {
	it('caps at 4096 items and ends with exactly one overflow; the rest are dropped', () => {
		const q = new EditQueue();
		for (let i = 0; i < 5000; i++) q.push(edit(i));
		const out = q.drain();
		expect(EDIT_QUEUE_MAX).toBe(4096);
		expect(out).toHaveLength(EDIT_QUEUE_MAX + 1);
		expect(out[0]).toMatchObject({ x: 0 });
		expect(out[EDIT_QUEUE_MAX - 1]).toMatchObject({ x: EDIT_QUEUE_MAX - 1 });
		expect(out[EDIT_QUEUE_MAX]).toEqual({ kind: 'overflow' });
		expect(out.filter((e) => e.kind === 'overflow')).toHaveLength(1);
	});

	it('holds exactly 4096 items without an overflow', () => {
		const q = new EditQueue();
		for (let i = 0; i < EDIT_QUEUE_MAX; i++) q.push(edit(i));
		const out = q.drain();
		expect(out).toHaveLength(EDIT_QUEUE_MAX);
		expect(out.some((e) => e.kind === 'overflow')).toBe(false);
	});

	it('drain empties the queue and clears the overflow, so the next batch starts fresh', () => {
		const q = new EditQueue();
		for (let i = 0; i < 5000; i++) q.push(edit(i));
		q.drain();
		expect(q.size).toBe(0);
		q.push(edit(7));
		expect(q.drain()).toEqual([edit(7)]);
		expect(q.drain()).toEqual([]);
	});

	it('keeps order and a custom cap', () => {
		const q = new EditQueue(3);
		for (let i = 0; i < 5; i++) q.push(edit(i));
		expect(q.drain().map((e) => ('x' in e ? e.x : -1))).toEqual([0, 1, 2, -1]);
	});

	it('is full when it holds the cap, and then a push builds nothing (feed checks full first)', () => {
		const q = new EditQueue(2);
		expect(q.full).toBe(false);
		q.push(edit(0)); q.push(edit(1));
		expect(q.full).toBe(true);
	});
});

describe('feedFromWorld', () => {
	function flat(): World {
		const w = new World(1);
		const c = w.ensureChunk(2, 2);
		c.blocks.fill(AIR);
		c.liquidFrontier.clear();
		return w;
	}

	it('queues labelled world writes as BlockEdits and returns an unsubscribe', () => {
		const w = flat(), q = new EditQueue();
		const off = feedFromWorld(w, q);
		w.withKind('place', () => w.setBlock(40, 5, 40, stone));
		w.setBlock(41, 5, 40, stone); // no kind: not queued
		expect(q.drain()).toEqual([{ x: 40, y: 5, z: 40, oldId: AIR, newId: stone, kind: 'place' }]);
		off();
		w.withKind('place', () => w.setBlock(42, 5, 40, stone));
		expect(q.drain()).toEqual([]);
	});

	it('builds no event object once the queue is full (5000 writes: 4096 items + 1 overflow)', () => {
		const w = flat(), q = new EditQueue();
		const push = vi.spyOn(q, 'push');
		feedFromWorld(w, q);
		w.withKind('blast', () => {
			for (let i = 0; i < 5000; i++) w.setBlock(32 + (i & 15), 1 + (i >> 8), 32 + ((i >> 4) & 15), stone);
		});
		expect(push).toHaveBeenCalledTimes(EDIT_QUEUE_MAX); // the 904 writes past the cap built nothing and pushed nothing
		const out = q.drain();
		expect(out).toHaveLength(EDIT_QUEUE_MAX + 1);
		expect(out[EDIT_QUEUE_MAX]).toEqual({ kind: 'overflow' });
		expect(out.slice(0, EDIT_QUEUE_MAX).every((e) => e.kind === 'blast')).toBe(true);
	});
});

describe('dispatchQueue', () => {
	it('sends block edits and overflow to onBlockEdit and tracked items to onTracked (without the row)', () => {
		const got: unknown[] = [];
		const items: QueueItem[] = [
			edit(1),
			{ kind: 'tracked', row: 'probe_shooter', x: 1, y: 2, z: 3, id: 65000, added: true },
			{ kind: 'overflow' },
		];
		dispatchQueue(items, { onBlockEdit: (e) => got.push(['edit', e]), onTracked: (e) => got.push(['tracked', e]) });
		expect(got).toEqual([
			['edit', edit(1)],
			['tracked', { x: 1, y: 2, z: 3, id: 65000, added: true }],
			['edit', { kind: 'overflow' }],
		]);
	});

	it('skips hooks a mod does not have', () => {
		expect(() => dispatchQueue([edit(1), { kind: 'overflow' }], {})).not.toThrow();
	});
});
