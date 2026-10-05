import { describe, expect, it } from 'vitest';
import { GeotagStore } from './geotags';
import type { GeoTag } from './protocol';

function tag(id: number, over: Partial<GeoTag> = {}): GeoTag {
	return {
		id,
		type: 'road',
		key: '',
		box: [10, 5, 10, 12, 5, 12],
		visible: true,
		label: '',
		tagger: 'bot',
		by: 'Bot',
		rev: 1,
		created: 1,
		updated: 1,
		data: {},
		...over,
	};
}

const ids = (s: GeotagStore) => s.all().map((t) => t.id);

describe('GeotagStore pages', () => {
	it('a single last page fills the store and marks it ready', () => {
		const s = new GeotagStore();
		expect(s.ready).toBe(false);
		s.applyPage([tag(1), tag(2)], true);
		expect(ids(s)).toEqual([1, 2]);
		expect(s.ready).toBe(true);
	});

	// Red on: applyPage that resets on every page (a join of 3 pages would keep only the last one).
	it('a join in several pages keeps every page and is ready only after the last', () => {
		const s = new GeotagStore();
		s.applyPage([tag(1)], false);
		expect(s.ready).toBe(false);
		s.applyPage([tag(2)], false);
		s.applyPage([tag(3)], true);
		expect(ids(s)).toEqual([1, 2, 3]);
		expect(s.ready).toBe(true);
	});

	// Red on: a store that merges a second join into the first (no reset after `last`): tag 1 stays as a ghost.
	it('a second join replaces the first: a tag removed while disconnected disappears', () => {
		const s = new GeotagStore();
		s.applyPage([tag(1), tag(2)], true);
		s.applyPage([tag(2, { rev: 2 }), tag(3)], true);
		expect(ids(s)).toEqual([2, 3]);
		expect(s.all().find((t) => t.id === 2)?.rev).toBe(2);
	});

	// Red on: skipping the reset when the new join's page is empty (`tags: []`, the spec's empty last page).
	it('an empty last page of a second join clears the list', () => {
		const s = new GeotagStore();
		s.applyPage([tag(1)], true);
		s.applyPage([], true);
		expect(ids(s)).toEqual([]);
		expect(s.ready).toBe(true);
	});

	// Red on: the join reset being applied to the rev guard too late (a lower rev in the new join would be dropped).
	it('a new join may carry a lower rev than the old one for the same id', () => {
		const s = new GeotagStore();
		s.applyPage([tag(1, { rev: 5 })], true);
		s.applyPage([tag(1, { rev: 1 })], true);
		expect(s.all()[0].rev).toBe(1);
	});

	// Red on: storing invisible tags (a player client must never draw one even if a server sent it).
	it('a page never stores an invisible tag', () => {
		const s = new GeotagStore();
		s.applyPage([tag(1), tag(2, { visible: false })], true);
		expect(ids(s)).toEqual([1]);
	});
});

describe('GeotagStore live updates', () => {
	it('upsert inserts and replaces in place (position kept)', () => {
		const s = new GeotagStore();
		s.applyPage([tag(1), tag(2)], true);
		s.upsert(tag(1, { rev: 2, label: 'New' }));
		expect(ids(s)).toEqual([1, 2]);
		expect(s.all()[0].label).toBe('New');
		s.upsert(tag(3));
		expect(ids(s)).toEqual([1, 2, 3]);
	});

	// Red on: last-write-wins without the rev check (a late duplicate of an older frame undoes an update).
	it('a lower rev is ignored, an equal rev is accepted', () => {
		const s = new GeotagStore();
		s.upsert(tag(1, { rev: 3, label: 'Three' }));
		s.upsert(tag(1, { rev: 2, label: 'Two' }));
		expect(s.all()[0].label).toBe('Three');
		s.upsert(tag(1, { rev: 3, label: 'Again' }));
		expect(s.all()[0].label).toBe('Again');
	});

	// Red on: upsert that stores a tag whose visible flipped to false (visible -> invisible must stop drawing).
	it('an upsert that turns a tag invisible removes it', () => {
		const s = new GeotagStore();
		s.applyPage([tag(1), tag(2)], true);
		s.upsert(tag(1, { rev: 2, visible: false }));
		expect(ids(s)).toEqual([2]);
	});

	it('remove drops one tag and ignores an unknown id', () => {
		const s = new GeotagStore();
		s.applyPage([tag(1), tag(2)], true);
		s.remove(99);
		expect(ids(s)).toEqual([1, 2]);
		s.remove(1);
		expect(ids(s)).toEqual([2]);
	});

	// Red on: forgetting to clear on reconnect/freeze (stale tags keep drawing under "Reconnecting"), or clear that
	// leaves `ready` true.
	it('clear empties the store and is not ready again until a last page', () => {
		const s = new GeotagStore();
		s.applyPage([tag(1)], true);
		s.clear();
		expect(ids(s)).toEqual([]);
		expect(s.ready).toBe(false);
		s.applyPage([tag(7)], false);
		expect(ids(s)).toEqual([7]);
	});

	// Red on: an all() that caches forever (returns the removed tag) or never caches (a new array every frame).
	it('all() is the same array until a change, then a fresh one', () => {
		const s = new GeotagStore();
		s.applyPage([tag(1), tag(2)], true);
		const a = s.all();
		expect(s.all()).toBe(a);
		s.remove(1);
		const b = s.all();
		expect(b).not.toBe(a);
		expect(b.map((t) => t.id)).toEqual([2]);
		expect(s.all()).toBe(b);
	});
});

describe('GeotagStore.apply (the main.ts route)', () => {
	// Red on: apply ignoring one of the three message types.
	it('routes tags, tag and tag-gone', () => {
		const s = new GeotagStore();
		s.apply({ t: 'tags', tags: [tag(1), tag(2)], last: true });
		expect(ids(s)).toEqual([1, 2]);
		s.apply({ t: 'tag', tag: tag(3) });
		expect(ids(s)).toEqual([1, 2, 3]);
		s.apply({ t: 'tag-gone', id: 2 });
		expect(ids(s)).toEqual([1, 3]);
	});
});
