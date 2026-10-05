// Geotags spec §5: the SDK's tag store, driven directly (no socket): pages, queries, the seam, references, events.
import { describe, expect, it, vi } from 'vitest';
import { GeotagStore } from '../src/geotags';
import { geoTag } from './fixtures';
import type { GeoTag } from '../../../src/net/protocol';

/** A store that has received `tags` as one complete list. */
function loaded(tags: GeoTag[]): GeotagStore {
	const s = new GeotagStore();
	s.beginSync(true);
	s.page(tags, true);
	return s;
}
const ids = (r: GeoTag[]): number[] => r.map((t) => t.id);

describe('pages and ready', () => {
	it('ready stays pending and the store stays empty until the last page, then resolves', async () => {
		const s = new GeotagStore();
		s.beginSync(true);
		let ready = false;
		void s.view.ready.then(() => (ready = true));
		s.page([geoTag({ id: 1 }), geoTag({ id: 2 })], false);
		await Promise.resolve();
		expect(ready).toBe(false);
		expect(s.view.loaded).toBe(false);
		expect(s.view.get(1)).toBeNull();
		s.page([geoTag({ id: 3 })], true);
		await s.view.ready;
		expect(ready).toBe(true);
		expect(s.view.loaded).toBe(true);
		expect(ids(s.view.query())).toEqual([1, 2, 3]);
	});
	// Red on: resolving ready (or applying tags) on the first page instead of at `last: true`; this is the
	// "a bot reads half a world and thinks it has all of it" bug.

	it('an empty last page resolves ready with an empty store', async () => {
		const s = new GeotagStore();
		s.beginSync(true);
		s.page([], true);
		await s.view.ready;
		expect(s.view.query()).toEqual([]);
		expect(s.view.supported).toBe(true);
	});
	// Red on: `if (tags.length === 0) return` style early-outs in page() (ready never resolves on a world with no tags).

	it('without welcome.tags the store is loaded at once, empty, supported false', async () => {
		const s = new GeotagStore();
		s.beginSync(false);
		await s.view.ready;
		expect(s.view.loaded).toBe(true);
		expect(s.view.supported).toBe(false);
	});
	// Red on: beginSync(false) arming a pending ready (a producer awaiting ready hangs forever against an old server).

	it('a read before the first complete list warns once; after it, never', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const s = new GeotagStore();
		s.beginSync(true);
		s.view.query();
		s.view.get(1);
		expect(warn).toHaveBeenCalledTimes(1);
		s.page([], true);
		s.view.query();
		expect(warn).toHaveBeenCalledTimes(1);
		warn.mockRestore();
	});
	// Red on: no warning (a partial answer is silent), a warning on every read, or a warning after `last`.
});

describe('query', () => {
	const A = geoTag({ id: 1, type: 'road', tagger: 'robo', visible: true, key: 'town1/s1/seg', box: [10, 64, 10, 20, 64, 12] });
	const B = geoTag({ id: 2, type: 'door', tagger: 'robo', visible: false, key: 'town1/d1/door', box: [30, 64, 10, 30, 65, 10] });
	const C = geoTag({ id: 3, type: 'road', tagger: 'mayor', visible: false, key: 'town2/s1/seg', box: [40, 64, 10, 50, 64, 12] });
	const s = loaded([C, A, B]);

	it('returns ascending ids and filters by type, tagger, visible, key and keyPrefix', () => {
		expect(ids(s.view.query())).toEqual([1, 2, 3]);
		expect(ids(s.view.query({ type: 'road' }))).toEqual([1, 3]);
		expect(ids(s.view.query({ tagger: 'mayor' }))).toEqual([3]);
		expect(ids(s.view.query({ visible: true }))).toEqual([1]);
		expect(ids(s.view.query({ visible: false }))).toEqual([2, 3]);
		expect(ids(s.view.query({ key: 'town1/d1/door' }))).toEqual([2]);
		expect(ids(s.view.query({ keyPrefix: 'town1/' }))).toEqual([1, 2]);
		expect(ids(s.view.query({ type: 'road', tagger: 'robo', keyPrefix: 'town' }))).toEqual([1]);
		expect(ids(s.view.query({ keyPrefix: 'seg' }))).toEqual([]);
		expect(ids(s.view.query({ type: 'nope' }))).toEqual([]);
	});
	// Red on: any single filter ignored (each assertion above selects a set that differs from "all"); `visible: false`
	// treated as "no filter" (a falsy check instead of !== undefined); keyPrefix as a substring match.

	it('get returns the stored tag or null', () => {
		expect(s.view.get(2)).toEqual(B);
		expect(s.view.get(99)).toBeNull();
	});
});

describe('within and near are seam-aware (a box at x 505..6 is one box across the seam)', () => {
	const SEAM = geoTag({ id: 1, type: 'road', box: [505, 64, 10, 6, 64, 12] });
	const PLAIN = geoTag({ id: 2, type: 'road', box: [100, 64, 10, 104, 64, 12] });
	const s = loaded([SEAM, PLAIN]);

	it('within: a seam box matches a query on either side of the seam, and the gap between is a miss', () => {
		expect(ids(s.view.query({ within: [2, 0, 0, 3, 255, 20] }))).toEqual([1]);
		expect(ids(s.view.query({ within: [508, 0, 0, 509, 255, 20] }))).toEqual([1]);
		expect(ids(s.view.query({ within: [100, 0, 0, 101, 255, 20] }))).toEqual([2]);
		expect(ids(s.view.query({ within: [7, 0, 0, 504, 255, 20] }))).toEqual([2]);
		expect(ids(s.view.query({ within: [510, 0, 0, 3, 255, 20] }))).toEqual([1]);
		expect(ids(s.view.query({ within: [200, 0, 0, 210, 255, 20] }))).toEqual([]);
	});
	// Red on: a plain interval test (x0 <= b.x1 && b.x0 <= x1) instead of boxOverlaps: the first, second and fifth
	// lines then miss the seam box (the planet-world bug the maps and the SDK must both avoid); an off-by-one on
	// the exclusive end makes the fourth line (7..504, next to 6 and 505) return 1.

	it('within is 3D: a query above or beside the box misses', () => {
		expect(ids(s.view.query({ within: [2, 100, 0, 3, 255, 20] }))).toEqual([]);
		expect(ids(s.view.query({ within: [2, 0, 40, 3, 255, 50] }))).toEqual([]);
	});
	// Red on: ignoring y or z in the overlap.

	it('near: distance is Euclidean in cells and goes the short way across the seam', () => {
		const T = geoTag({ id: 4, box: [500, 64, 10, 505, 64, 10] });
		const w = loaded([T]);
		expect(ids(w.view.query({ near: { x: 2, y: 64, z: 10, r: 9 } }))).toEqual([4]);
		expect(ids(w.view.query({ near: { x: 2, y: 64, z: 10, r: 8 } }))).toEqual([]);
		// 9 across the seam, 4 up, 3 along: sqrt(81 + 16 + 9) = 10.3
		expect(ids(w.view.query({ near: { x: 2, y: 68, z: 13, r: 10 } }))).toEqual([]);
		expect(ids(w.view.query({ near: { x: 2, y: 68, z: 13, r: 11 } }))).toEqual([4]);
		// inside the box is distance 0, fractional positions floor to their cell
		expect(ids(w.view.query({ near: { x: 502.9, y: 64.5, z: 10.2, r: 0 } }))).toEqual([4]);
	});
	// Red on: no wrap (distance 497, the first line returns []); Manhattan or Chebyshev distance instead of Euclid
	// (lines 3 and 4); r compared as r² against sqrt, or `<` instead of `<=` (line 1: exactly 9 must match).

	it('nearest picks the closest across the seam, honours the filter, breaks ties by lowest id, and is null when none', () => {
		const door = geoTag({ id: 7, type: 'door', box: [200, 64, 10, 200, 64, 10] });
		const far = geoTag({ id: 5, type: 'road', box: [20, 64, 10, 20, 64, 10] });
		const wrapNear = geoTag({ id: 6, type: 'road', box: [506, 64, 10, 506, 64, 10] });
		const w = loaded([far, wrapNear, door]);
		expect(w.view.nearest({ x: 2, y: 64, z: 10 })?.id).toBe(6);
		expect(w.view.nearest({ x: 2, y: 64, z: 10 }, { type: 'door' })?.id).toBe(7);
		expect(w.view.nearest({ x: 2, y: 64, z: 10 }, { type: 'nope' })).toBeNull();
		const t = loaded([geoTag({ id: 9, box: [12, 64, 10, 12, 64, 10] }), geoTag({ id: 8, box: [504, 64, 10, 504, 64, 10] })]);
		expect(t.view.nearest({ x: 2, y: 64, z: 10 })?.id).toBe(8);
		expect(loaded([]).view.nearest({ x: 0, y: 0, z: 0 })).toBeNull();
	});
	// Red on: nearest by raw |dx| (picks 5, 20 away, over 6, 8 away across the seam); filter ignored; ties broken by
	// insertion order instead of id (the 12 / 504 pair is equidistant, 10 each).
});

describe('referencing', () => {
	it('follows data.refs through replace and remove', () => {
		const a = geoTag({ id: 1, type: 'road-end', data: { open: true } });
		const b = geoTag({ id: 2, type: 'door', data: { refs: [1] } });
		const c = geoTag({ id: 3, type: 'link', data: { refs: [1, 2] } });
		const s = loaded([c, a, b]);
		expect(ids(s.view.referencing(1))).toEqual([2, 3]);
		expect(ids(s.view.referencing(2))).toEqual([3]);
		expect(s.view.referencing(3)).toEqual([]);
		s.upsert(geoTag({ id: 2, rev: 2, type: 'door', data: { refs: [] } }));
		expect(ids(s.view.referencing(1))).toEqual([3]);
		s.gone(3);
		expect(s.view.referencing(1)).toEqual([]);
		expect(s.view.referencing(2)).toEqual([]);
	});
	// Red on: the ref index not updated on replace (id 2 still listed) or on remove (id 3 listed after its removal);
	// refs read from outside `data`; non-integer refs (a string "1") counted.

	it('ignores a refs that is not an array of ids', () => {
		const s = loaded([geoTag({ id: 1, data: {} }), geoTag({ id: 2, data: { refs: 'x' } }), geoTag({ id: 3, data: { refs: ['1', null, 1.5] } })]);
		expect(s.view.referencing(1)).toEqual([]);
		expect(s.view.referencing(1.5)).toEqual([]);
	});
	// Red on: Array.isArray / Number.isInteger guards removed (a malformed data.refs throws inside a bot's query).
});

describe('live updates and events', () => {
	it('upsert dedupes by (id, rev): the same rev is silent, a newer rev fires set with the previous tag, an older rev is ignored', () => {
		const s = loaded([]);
		const sets: Array<[number, number | null]> = [];
		s.view.on('set', (t, prev) => sets.push([t.rev, prev?.rev ?? null]));
		s.upsert(geoTag({ id: 1, rev: 1 }));
		s.upsert(geoTag({ id: 1, rev: 1 }));
		s.upsert(geoTag({ id: 1, rev: 3, label: 'new' }));
		s.upsert(geoTag({ id: 1, rev: 2, label: 'old' }));
		expect(sets).toEqual([[1, null], [3, 1]]);
		expect(s.view.get(1)?.label).toBe('new');
	});
	// Red on: no dedupe (a second set for the same rev: the ack plus the broadcast would fire every producer twice);
	// `>=` instead of `>` (same rev fires); no rev check at all (the stale rev 2 overwrites rev 3).

	it('gone fires remove once with the last known tag, and is silent for an unknown id', () => {
		const s = loaded([geoTag({ id: 4, label: 'x' })]);
		const removed: GeoTag[] = [];
		s.view.on('remove', (t) => removed.push(t));
		s.gone(99);
		s.gone(4);
		s.gone(4);
		expect(removed.map((t) => t.label)).toEqual(['x']);
		expect(s.view.get(4)).toBeNull();
	});
	// Red on: firing remove for an unknown id, firing twice, or passing only the id.

	it('a throwing listener does not stop the others; unsubscribe stops delivery', () => {
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		const s = loaded([]);
		const seen: number[] = [];
		s.view.on('set', () => {
			throw new Error('boom');
		});
		const off = s.view.on('set', (t) => seen.push(t.id));
		s.upsert(geoTag({ id: 1 }));
		off();
		s.upsert(geoTag({ id: 2 }));
		expect(seen).toEqual([1]);
		expect(err).toHaveBeenCalled();
		err.mockRestore();
	});
	// Red on: no try/catch around listeners (the second never runs); unsubscribe returning a no-op.

	it('a live tag or tag-gone that arrives while a sync is buffering lands in the fresh list, not the old one', () => {
		const s = loaded([geoTag({ id: 1 })]);
		s.beginSync(true);
		s.page([geoTag({ id: 1 }), geoTag({ id: 2 })], false);
		s.upsert(geoTag({ id: 3 }));
		s.gone(2);
		expect(ids(s.view.query())).toEqual([1]);
		s.page([], true);
		expect(ids(s.view.query())).toEqual([1, 3]);
	});
	// Red on: upsert/gone writing to the live map during a sync (id 3 visible early, or lost at the swap).
});

describe('a sync replaces the list and reports the difference', () => {
	it('fires set for new and changed tags and remove for vanished ones, nothing for unchanged, and swaps only at last', async () => {
		const t1 = geoTag({ id: 1, rev: 1, updated: 10 });
		const t2 = geoTag({ id: 2, rev: 1, updated: 10, label: 'a' });
		const t3 = geoTag({ id: 3, rev: 1, updated: 10 });
		const s = loaded([t1, t2, t3]);
		const log: string[] = [];
		s.view.on('set', (t) => log.push(`set ${t.id} r${t.rev}`));
		s.view.on('remove', (t) => log.push(`remove ${t.id}`));
		s.beginSync(true);
		const fresh = s.view.ready;
		s.page([geoTag({ id: 1, rev: 1, updated: 10 }), geoTag({ id: 2, rev: 2, updated: 20, label: 'b' })], false);
		expect(log).toEqual([]);
		expect(ids(s.view.query())).toEqual([1, 2, 3]);
		s.page([geoTag({ id: 4, rev: 1, updated: 30 })], true);
		await fresh;
		expect(log).toEqual(['remove 3', 'set 2 r2', 'set 4 r1']);
		expect(ids(s.view.query())).toEqual([1, 2, 4]);
		expect(s.view.get(1)).toBe(t1);
		expect(s.view.get(2)?.label).toBe('b');
	});
	// Red on: merging the fresh pages into the old map (id 3 survives: the ghost the spec forbids); diffing by id only
	// (no `set 2`); firing set for the unchanged id 1; swapping before `last` (the first expect on the old list).

	it('a changed tag with the same rev but another `updated` still counts (a server that lost its revs)', () => {
		const s = loaded([geoTag({ id: 1, rev: 1, updated: 10 })]);
		const sets: number[] = [];
		s.view.on('set', (t) => sets.push(t.updated));
		s.beginSync(true);
		s.page([geoTag({ id: 1, rev: 1, updated: 99 })], true);
		expect(sets).toEqual([99]);
	});
	// Red on: comparing rev only.

	it('a sync that is aborted before its last page discards the buffered pages and keeps the old list', () => {
		const s = loaded([geoTag({ id: 1 })]);
		s.beginSync(true);
		s.page([geoTag({ id: 9 })], false);
		s.abortSync();
		s.page([geoTag({ id: 10 })], true);
		expect(ids(s.view.query())).toEqual([1]);
		s.beginSync(true);
		s.page([geoTag({ id: 1 })], true);
		expect(ids(s.view.query())).toEqual([1]);
	});
	// Red on: abortSync not clearing the buffer (id 9 leaks into the next sync); a page() with no sync open being applied.

	it('the same ready promise survives an aborted first sync and resolves on the next complete one', async () => {
		const s = new GeotagStore();
		s.beginSync(true);
		const p = s.view.ready;
		s.page([geoTag({ id: 1 })], false);
		s.abortSync();
		s.beginSync(true);
		expect(s.view.ready).toBe(p);
		s.page([geoTag({ id: 1 })], true);
		await p;
		expect(ids(s.view.query())).toEqual([1]);
	});
	// Red on: beginSync always creating a new promise (a caller holding the first one waits forever).

	it('a server that no longer supports tags empties the list with remove events and resolves ready', async () => {
		const s = loaded([geoTag({ id: 1 }), geoTag({ id: 2 })]);
		const removed: number[] = [];
		s.view.on('remove', (t) => removed.push(t.id));
		s.beginSync(false);
		await s.view.ready;
		expect(removed).toEqual([1, 2]);
		expect(s.view.query()).toEqual([]);
		expect(s.view.supported).toBe(false);
	});
	// Red on: beginSync(false) leaving the old tags in place (a rolled-back server leaves ghosts).
});
