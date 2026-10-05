// Geotags spec §3.7 / §3.8: the standard-type builders, isOpenRoadEnd, and the public surface of the built SDK.
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PKG_ROOT } from '../vite.config';
import { doorTag, intersectionTag, isOpenRoadEnd, linkTag, roadEndTag, roadTag } from '../src/geotag-types';
import { GeotagStore } from '../src/geotags';
import { geoTag } from './fixtures';
import type { GeoBox } from '../../../src/net/geotag-box';

const BOX: GeoBox = [10, 64, 10, 20, 64, 12];

/** The spec §3.8 table, written out independently of the builders: type → required data fields. */
const REQUIRED: Record<string, string[]> = {
	road: ['segment', 'dir', 'half'],
	intersection: ['segments'],
	'road-end': ['segment', 'dir', 'approach', 'open'],
	door: ['facing', 'approach', 'building'],
	link: ['refs'],
};

describe('builders', () => {
	const built = {
		road: roadTag({ box: BOX, segment: 's1', dir: 'e', half: 2, key: 't1/s1/road' }),
		intersection: intersectionTag({ box: BOX, segments: ['s1', 's2'] }),
		'road-end': roadEndTag({ box: BOX, segment: 's1', dir: 'w', approach: [9, 64, 11], open: true }),
		door: doorTag({ box: BOX, facing: 'n', approach: [15, 64, 9], building: 'b1' }),
		link: linkTag({ box: BOX, refs: [3, 4] }),
	};

	it('each builder sets its type and every required data field of the §3.8 table', () => {
		for (const [type, tag] of Object.entries(built)) {
			expect(tag.type).toBe(type);
			expect(Object.keys(tag.data ?? {}).sort()).toEqual([...REQUIRED[type]].sort());
			expect(tag.box).toEqual(BOX);
		}
		expect(built.road.key).toBe('t1/s1/road');
		expect(built.road.data).toEqual({ segment: 's1', dir: 'e', half: 2 });
		expect(built['road-end'].data).toEqual({ segment: 's1', dir: 'w', approach: [9, 64, 11], open: true });
	});
	// Red on: a builder dropping a required field (approach, open, building…), a wrong type string, or a renamed
	// field (`facing` vs `dir`): the REQUIRED table is the spec's, not the builder's.

	it('carries key, label, visible and extra data; required fields win over extras; omitted options stay omitted', () => {
		const t = roadTag({ box: BOX, segment: 's1', dir: 'n', half: 1, label: 'Main St', visible: true, data: { note: 'x', dir: 'bogus' } });
		expect(t).toEqual({ type: 'road', box: BOX, label: 'Main St', visible: true, data: { note: 'x', segment: 's1', dir: 'n', half: 1 } });
		const bare = linkTag({ box: BOX, refs: [1] });
		expect('visible' in bare).toBe(false);
		expect('key' in bare).toBe(false);
		expect('label' in bare).toBe(false);
	});
	// Red on: extras spread after the required fields (dir would be 'bogus'); defaulting visible to false.

	it('rejects bad input with a RangeError that names the function and field', () => {
		const bad: Array<[() => unknown, RegExp]> = [
			[() => roadTag({ box: BOX, segment: 's1', dir: 'x' as never, half: 2 }), /roadTag.*dir/],
			[() => roadTag({ box: BOX, segment: 's1', dir: 'n', half: -1 }), /roadTag.*half/],
			[() => roadTag({ box: BOX, segment: '', dir: 'n', half: 1 }), /roadTag.*segment/],
			[() => roadTag({ box: [1, 2, 3] as never, segment: 's', dir: 'n', half: 1 }), /roadTag.*box/],
			[() => roadTag({ box: [20, 64, 10, 10, 64, 12], segment: 's', dir: 'n', half: 1 }), /seam|box/],
			[() => roadTag({ box: [0, 64, 0, 300, 64, 0], segment: 's', dir: 'n', half: 1 }), /roadTag.*box/],
			[() => roadTag({ box: BOX, segment: 's', dir: 'n', half: 1, key: 'has space' }), /roadTag.*key/],
			[() => roadTag({ box: BOX, segment: 's', dir: 'n', half: 1, label: 'bad\u{1F600}' }), /roadTag.*label/],
			[() => roadTag({ box: BOX, segment: 's', dir: 'n', half: 1, label: 'x'.repeat(33) }), /roadTag.*label/],
			[() => intersectionTag({ box: BOX, segments: [] }), /intersectionTag.*segments/],
			[() => roadEndTag({ box: BOX, segment: 's', dir: 'n', approach: [1.5, 64, 1], open: true }), /roadEndTag.*approach/],
			[() => roadEndTag({ box: BOX, segment: 's', dir: 'n', approach: [1, 64, 1], open: 'yes' as never }), /roadEndTag.*open/],
			[() => doorTag({ box: BOX, facing: 'up' as never, approach: [1, 64, 1], building: 'b' }), /doorTag.*facing/],
			[() => doorTag({ box: BOX, facing: 'n', approach: [1, 64, 1], building: undefined as never }), /doorTag.*building/],
			[() => linkTag({ box: BOX, refs: [] }), /linkTag.*refs/],
			[() => linkTag({ box: BOX, refs: [1.5] }), /linkTag.*refs/],
			[() => linkTag({ box: BOX, refs: [0] }), /linkTag.*refs/],
			[() => linkTag({ box: BOX, refs: [1], data: { blob: 'x'.repeat(5000) } }), /linkTag.*data/],
		];
		for (const [fn, re] of bad) {
			expect(fn).toThrow(RangeError);
			expect(fn).toThrow(re);
		}
	});
	// Red on: any single validation removed (its row stops throwing); the box check using a stricter height than
	// the server's, or none (a malformed box reaches the server as bad-box mid-build); the 4 KiB check dropped.

	it('accepts a seam box and a 256-block box', () => {
		expect(() => roadTag({ box: [505, 64, 10, 6, 64, 12], segment: 's', dir: 'e', half: 1 })).not.toThrow();
		expect(() => roadTag({ box: [0, 64, 0, 255, 64, 0], segment: 's', dir: 'e', half: 1 })).not.toThrow();
	});
	// Red on: validating the box as a plain interval (x0 > x1 rejected): the city at the planet seam then fails to tag.
});

describe('isOpenRoadEnd (spec §3.7)', () => {
	function world(tags: ReturnType<typeof geoTag>[]) {
		const s = new GeotagStore();
		s.beginSync(true);
		s.page(tags, true);
		return { geotags: s.view };
	}
	const end = geoTag({ id: 1, type: 'road-end', data: { open: true, segment: 's1' } });

	it('open: true with no link referencing it is open', () => {
		expect(isOpenRoadEnd(world([end]), end)).toBe(true);
	});

	it('open: false is closed', () => {
		const closed = geoTag({ id: 1, type: 'road-end', data: { open: false } });
		expect(isOpenRoadEnd(world([closed]), closed)).toBe(false);
	});
	// Red on: ignoring data.open (every end counts as open until linked); treating a missing open as open
	// (try an end with data {}: must be false, asserted below).

	it('a missing or non-boolean open is closed', () => {
		const none = geoTag({ id: 1, type: 'road-end', data: {} });
		const truthy = geoTag({ id: 1, type: 'road-end', data: { open: 'true' } });
		expect(isOpenRoadEnd(world([none]), none)).toBe(false);
		expect(isOpenRoadEnd(world([truthy]), truthy)).toBe(false);
	});

	it('a link that references the end closes it; a link that does not, or another type that does, does not', () => {
		const link = geoTag({ id: 2, type: 'link', data: { refs: [1, 9] } });
		expect(isOpenRoadEnd(world([end, link]), end)).toBe(false);
		const elsewhere = geoTag({ id: 3, type: 'link', data: { refs: [7, 9] } });
		expect(isOpenRoadEnd(world([end, elsewhere]), end)).toBe(true);
		const door = geoTag({ id: 4, type: 'door', data: { refs: [1] } });
		expect(isOpenRoadEnd(world([end, door]), end)).toBe(true);
	});
	// Red on: counting any referencing tag (the door line), ignoring links (the first line), or matching a link by
	// substring / by box instead of data.refs.

	it('a tag that is not a road-end is never an open road end', () => {
		const door = geoTag({ id: 5, type: 'door', data: { open: true } });
		expect(isOpenRoadEnd(world([door]), door)).toBe(false);
	});
	// Red on: dropping the type check.

	it('removing the link makes the end open again (the answer is not cached)', () => {
		const link = geoTag({ id: 2, type: 'link', data: { refs: [1] } });
		const s = new GeotagStore();
		s.beginSync(true);
		s.page([end, link], true);
		expect(isOpenRoadEnd({ geotags: s.view }, end)).toBe(false);
		s.gone(2);
		expect(isOpenRoadEnd({ geotags: s.view }, end)).toBe(true);
	});
	// Red on: caching the link answer on the end.
});

describe('the built SDK exposes the geotag surface', () => {
	it('dist/index.js exports the builders, the box helpers and TagError', async () => {
		const DIST = join(PKG_ROOT, 'dist/index.js');
		if (!existsSync(DIST)) throw new Error(`${DIST} is missing: run npm run build:bot`);
		const sdk = (await import(pathToFileURL(DIST).href)) as Record<string, unknown>;
		for (const name of ['roadTag', 'intersectionTag', 'roadEndTag', 'doorTag', 'linkTag', 'isOpenRoadEnd', 'boxOf', 'boxContains', 'boxOverlaps', 'boxSpanX', 'boxCentreX', 'boxError', 'TagError']) {
			expect(typeof sdk[name], name).toBe('function');
		}
		const e = new (sdk.TagError as new (c: string) => Error & { err: string })('full');
		expect(e).toBeInstanceOf(Error);
		expect(e.err).toBe('full');
		const roadTagFn = sdk.roadTag as typeof roadTag;
		expect(roadTagFn({ box: BOX, segment: 's', dir: 'n', half: 1 }).type).toBe('road');
	});
	// Red on: an export missing from index.ts (the source tests above still pass; only the bundle the bots import
	// shows it), or a builder tree-shaken out; `npm run build:bot` also fails if geotag-box.ts imports an engine module (GUARD).
});
