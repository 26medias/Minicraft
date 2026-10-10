import { describe, it, expect } from 'vitest';
import { MobBook, type BookApi } from './mob-book';
import { mobDefs } from '../mobs';
import { DEFAULT_TUNING } from '../tuning';

const [zombie, runner] = mobDefs(DEFAULT_TUNING);

/** A recording stand-in for the engine side: ids count up from 1; `cap` ids, then -1. */
function stub(cap = 100) {
	const log: string[] = [];
	let next = 1;
	const api: BookApi = {
		canonX: (x) => ((x % 512) + 512) % 512,
		mobs: {
			spawn: (model, x, y, z) => { if (next > cap) return -1; log.push(`spawn ${model} ${x} ${y} ${z}`); return next++; },
			move: (id, x, y, z, yaw) => { log.push(`move ${id} ${x} ${y} ${z} ${yaw}`); },
			hurt: (id) => { log.push(`hurt ${id}`); },
			remove: (id, how) => { log.push(`remove ${id} ${how}`); },
			clear: () => { log.push('clear'); },
		},
	};
	return { api, log, book: new MobBook(api) };
}

describe('MobBook', () => {
	it('add spawns with a canonical x and keeps the mob; a refused spawn gives null and keeps nothing', () => {
		const { book, log } = stub(1);
		const a = book.add(zombie, 513.5, 10, 4, 1, 2, 0)!;
		expect(a.x).toBe(1.5);
		expect(log[0]).toBe('spawn zombie 1.5 10 4');
		expect(a.hp).toBe(zombie.hp);
		expect(book.add(runner, 0, 0, 0, 0, 1, 0)).toBeNull();
		expect(book.count()).toBe(1);
		expect(book.get(a.id)).toBe(a);
	});

	it('all() lists live mobs in the order they were added and follows add and remove', () => {
		const { book } = stub();
		const a = book.add(zombie, 1, 0, 0, 0, 1, 0)!;
		const b = book.add(runner, 2, 0, 0, 0, 1, 0)!;
		expect(book.all().map((m) => m.id)).toEqual([a.id, b.id]);
		book.remove(a.id, 'silent');
		expect(book.all().map((m) => m.id)).toEqual([b.id]);
	});

	it('move writes the fields and tells the engine, with a canonical x', () => {
		const { book, log } = stub();
		const a = book.add(zombie, 1, 0, 0, 0, 1, 0)!;
		book.move(a, -1, 5, 6, 0.5);
		expect([a.x, a.y, a.z, a.yaw]).toEqual([511, 5, 6, 0.5]);
		expect(log.at(-1)).toBe(`move ${a.id} 511 5 6 0.5`);
	});

	it('hurt below zero hp flashes and keeps the mob; at zero hp it puffs, removes and says killed', () => {
		const { book, log } = stub();
		const a = book.add(zombie, 1, 0, 0, 0, 1, 0)!;
		const r1 = book.hurt(a.id, 1)!;
		expect(r1.killed).toBe(false);
		expect(a.hp).toBe(zombie.hp - 1);
		expect(log.at(-1)).toBe(`hurt ${a.id}`);
		const r2 = book.hurt(a.id, 1000)!;
		expect(r2.killed).toBe(true);
		expect(log.at(-1)).toBe(`remove ${a.id} puff`);
		expect(book.get(a.id)).toBeUndefined();
		expect(book.count()).toBe(0);
	});

	it('hurt and remove of an unknown id do nothing', () => {
		const { book, log } = stub();
		const before = log.length;
		expect(book.hurt(99, 1)).toBeNull();
		book.remove(99, 'puff');
		expect(log.length).toBe(before);
	});

	it('clear empties the book and the engine', () => {
		const { book, log } = stub();
		book.add(zombie, 1, 0, 0, 0, 1, 0);
		book.clear();
		expect(book.count()).toBe(0);
		expect(book.all()).toEqual([]);
		expect(log.at(-1)).toBe('clear');
	});
});
