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
			spawn: (model, x, y, z, opts) => { if (next > cap) return -1; log.push(`spawn ${model} ${x} ${y} ${z}${opts?.tint === undefined ? '' : ` ${opts.tint}`}`); return next++; },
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

describe('MobBook views (spec C section 9: one owner sees only his mobs)', () => {
	it('a mob added through a view belongs to its owner and wears his colour; a plain add is the solo owner 0 with no colour', () => {
		const { book, log } = stub();
		const a = book.view(1, () => '#ff8a00');
		const m = a.add(zombie, 1, 5, 6, 0, 1, 0)!;
		expect(m.owner).toBe(1);
		expect(log.at(-1)).toBe('spawn zombie 1 5 6 #ff8a00');
		const solo = book.add(zombie, 2, 5, 6, 0, 1, 0)!;
		expect(solo.owner).toBe(0);
		expect(log.at(-1)).toBe('spawn zombie 2 5 6');   // no tint: the model's own colours
		const late = book.view(2, () => undefined).add(zombie, 3, 5, 6, 0, 1, 0)!;
		expect(late.owner).toBe(2);
		expect(log.at(-1)).toBe('spawn zombie 3 5 6');
	});

	it('count, all and get see only the view\'s own mobs; the book itself and worldCount see every mob', () => {
		const { book } = stub();
		const a = book.view(1), b = book.view(2);
		const a1 = a.add(zombie, 1, 0, 0, 0, 1, 0)!, b1 = b.add(runner, 2, 0, 0, 0, 1, 0)!, a2 = a.add(zombie, 3, 0, 0, 0, 1, 0)!;
		expect(a.count()).toBe(2);
		expect(b.count()).toBe(1);
		expect(a.all().map((m) => m.id)).toEqual([a1.id, a2.id]);
		expect(b.all().map((m) => m.id)).toEqual([b1.id]);
		expect(a.get(b1.id)).toBeUndefined();
		expect(a.get(a1.id)).toBe(a1);
		expect(a.worldCount()).toBe(3);
		expect(book.count()).toBe(3);
		expect(book.worldCount()).toBe(3);
		expect(book.all().map((m) => m.id)).toEqual([a1.id, b1.id, a2.id]);
	});

	it('the list of a view follows the book (an add or a remove by anyone shows at once)', () => {
		const { book } = stub();
		const a = book.view(1), b = book.view(2);
		const a1 = a.add(zombie, 1, 0, 0, 0, 1, 0)!;
		expect(a.all()).toHaveLength(1);
		const a2 = a.add(zombie, 2, 0, 0, 0, 1, 0)!;
		expect(a.all()).toHaveLength(2);
		book.remove(a1.id, 'silent');   // removed through the world view
		expect(a.all().map((m) => m.id)).toEqual([a2.id]);
		b.add(zombie, 3, 0, 0, 0, 1, 0);
		expect(a.all().map((m) => m.id)).toEqual([a2.id]);
		expect(a.count()).toBe(1);
	});

	it('hurt and remove through a view touch only his own mobs', () => {
		const { book, log } = stub();
		const a = book.view(1), b = book.view(2);
		const mine = a.add(zombie, 1, 0, 0, 0, 1, 0)!, theirs = b.add(zombie, 2, 0, 0, 0, 1, 0)!;
		const before = log.length;
		expect(a.hurt(theirs.id, 1000)).toBeNull();
		a.remove(theirs.id, 'puff');
		expect(log.length).toBe(before);
		expect(b.get(theirs.id)).toBe(theirs);
		expect(a.hurt(mine.id, 1000)?.killed).toBe(true);
		expect(a.count()).toBe(0);
		expect(b.count()).toBe(1);
		// The world view (the defences) hurts any mob.
		expect(book.hurt(theirs.id, 1)?.killed).toBe(false);
	});

	it('clear through a view removes his mobs silently and leaves the others; the book clear takes every mob', () => {
		const { book, log } = stub();
		const a = book.view(1), b = book.view(2);
		a.add(zombie, 1, 0, 0, 0, 1, 0);
		a.add(zombie, 2, 0, 0, 0, 1, 0);
		const other = b.add(zombie, 3, 0, 0, 0, 1, 0)!;
		a.clear();
		expect(a.count()).toBe(0);
		expect(b.all().map((m) => m.id)).toEqual([other.id]);
		expect(log.filter((l) => l.startsWith('remove') && l.endsWith('silent'))).toHaveLength(2);
		expect(log).not.toContain('clear');   // the pack-wide clear of the engine would take his friend's mobs too
		book.clear();
		expect(b.count()).toBe(0);
		expect(book.worldCount()).toBe(0);
	});
});
