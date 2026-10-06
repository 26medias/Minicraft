import { describe, expect, it, vi } from 'vitest';
import type { GeoBox } from '../net/geotag-box';

// splitSeam is where the full test starts allocating (a range array per half, then a rectangle per half), so a
// counting wrapper around the real one shows whether a tag got past the cheap test.
vi.mock('../net/geotag-box', async (orig) => {
	const real = await orig<typeof import('../net/geotag-box')>();
	return { ...real, splitSeam: vi.fn(real.splitSeam) };
});

import { splitSeam } from '../net/geotag-box';
import { MIN_TAG_PX_MAP, tagFootprints, tagMayShow, tagOnScreen, worldToScreen, type MapView } from './world-map-model';

const view = { cx: 100, cz: 100, scale: 2 }; // on a 200 x 200 screen: x and z 0 .. 200
const calls = () => vi.mocked(splitSeam).mock.calls.length;

// The oracle: the old tagOnScreen loop (every footprint, grown to MIN_TAG_PX_MAP, tested against the four screen
// edges) with NO pre-cull. It must stay a copy of that loop and never call tagMayShow or tagOnScreen: it is what
// the cheap test is judged against.
function full(v: MapView, w: number, h: number, box: GeoBox): boolean {
	for (const f of tagFootprints(box)) {
		const p = worldToScreen(v, w, h, f.x0, f.z0);
		let rw = (f.x1 - f.x0) * v.scale;
		let rh = (f.z1 - f.z0) * v.scale;
		let x = p.x;
		let y = p.y;
		if (rw < MIN_TAG_PX_MAP) {
			x -= (MIN_TAG_PX_MAP - rw) / 2;
			rw = MIN_TAG_PX_MAP;
		}
		if (rh < MIN_TAG_PX_MAP) {
			y -= (MIN_TAG_PX_MAP - rh) / 2;
			rh = MIN_TAG_PX_MAP;
		}
		if (!(x >= w || x + rw <= 0 || y >= h || y + rh <= 0)) return true;
	}
	return false;
}

describe('M map: an off-screen tag is culled before any rectangle is built', () => {
	// Red on: tagOnScreen without the tagMayShow early return (4,000 tags x 60 fps then allocate ~6 objects each);
	// the z cull dropped from tagMayShow, or `if (box[0] <= box[3]) return true` (the far tags below reach splitSeam).
	it('a far tag never reaches splitSeam, an on-screen one does', () => {
		vi.mocked(splitSeam).mockClear();
		expect(tagOnScreen(view, 200, 200, [400, 5, 100, 410, 5, 110])).toBeNull(); // far east
		expect(tagOnScreen(view, 200, 200, [100, 5, 400, 110, 5, 410])).toBeNull(); // far south
		expect(tagOnScreen(view, 200, 200, [10, 5, 10, 20, 5, 20])).toBeNull(); // north-west of the screen
		expect(tagOnScreen(view, 200, 200, [505, 5, 400, 6, 5, 410])).toBeNull(); // a seam box, far south
		expect(calls()).toBe(0);
		expect(tagOnScreen(view, 200, 200, [100, 5, 100, 110, 5, 110])).not.toBeNull();
		expect(calls()).toBe(1);
	});

	// Red on: a seam box tested on one half only (the east half [x0, 512) or the west half [0, x1 + 1) dropped): from
	// just east of the seam only the west half is on screen, from just west of it only the east half.
	it('a seam box may show from either side of the seam, and not from the middle of the world', () => {
		const seam: GeoBox = [505, 5, 100, 6, 5, 110];
		expect(tagMayShow({ cx: 3, cz: 105, scale: 6 }, 300, 200, seam)).toBe(true);
		expect(tagMayShow({ cx: 508, cz: 105, scale: 6 }, 300, 200, seam)).toBe(true);
		expect(tagMayShow({ cx: 256, cz: 105, scale: 6 }, 300, 200, seam)).toBe(false);
	});

	// Red on: padding (the growth of a tiny tag to MIN_TAG_PX_MAP) set to 0: a one-block tag whose edge is exactly on
	// the screen edge still shows 1.5 px of its 4 px chip, and the cheap test would drop it.
	it('a one-block tag on the screen edge keeps its minimum-size chip', () => {
		const v = { cx: 100, cz: 100, scale: 1 }; // on a 200 x 200 screen, world x = 200 is the right edge
		const box: GeoBox = [200, 5, 100, 200, 5, 100];
		expect(tagOnScreen(v, 200, 200, box)).not.toBeNull();
		expect(tagMayShow(v, 200, 200, box)).toBe(true);
	});

	// Red on: padding smaller than the growth of a tiny tag (pad 1 or 1.5). At scale 0.5 a one-block tag is 0.5 px
	// wide and its chip grows 1.75 px past each edge: here the block ends 0.5 px left of the screen (x -2 .. -1.5)
	// but its 4 px chip reaches x = 0.25. Any pad of 1.75 or more is correct (so 2, 3 and the real 4 are all fine:
	// a pad above the growth is slack, not a defect).
	it('the padding covers the growth of a half-pixel tag past the screen edge', () => {
		const v = { cx: 204, cz: 100, scale: 0.5 }; // on a 200 x 200 screen the block x = 0 spans screen x -2 .. -1.5
		const box: GeoBox = [0, 5, 100, 0, 5, 100];
		expect(tagOnScreen(v, 200, 200, box)).not.toBeNull();
		expect(tagMayShow(v, 200, 200, box)).toBe(true);
	});

	// Red on: any tagMayShow that says false for a tag the full test draws (the z cull loosened or dropped, `x1 + 1`
	// written `x1`, one seam half dropped, a pad below 1.75), judged by the independent oracle `full`, not by
	// tagOnScreen (which calls tagMayShow first).
	it('never says false for a tag the full test would draw (a sweep over boxes and views)', () => {
		let seed = 12345;
		const rnd = (n: number) => {
			seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
			return seed % n;
		};
		let shown = 0;
		for (let i = 0; i < 4000; i++) {
			const x0 = 470 * Number(rnd(4) === 0) + rnd(42); // a quarter of the boxes start near the east edge
			const seam = x0 > 460 && rnd(2) === 0;
			const x1 = seam ? rnd(40) : Math.min(511, x0 + rnd(40));
			const z0 = rnd(512);
			const box: GeoBox = [x0, 0, z0, x1, 5, Math.min(511, z0 + rnd(40))];
			const v = { cx: rnd(512), cz: rnd(512), scale: [0.5, 1, 2, 6, 16][rnd(5)] };
			if (full(v, 300, 200, box)) {
				shown++;
				expect(tagMayShow(v, 300, 200, box), JSON.stringify([box, v])).toBe(true);
				expect(tagOnScreen(v, 300, 200, box), JSON.stringify([box, v])).not.toBeNull();
			}
		}
		expect(shown).toBeGreaterThan(100); // the sweep really exercises on-screen tags
	});

	// The random sweep almost never lands a box edge within a few pixels of a screen edge, which is the only place
	// where a one-block slip (`x1` for `x1 + 1`) or a pad below the growth matters. This sweep puts each edge of each
	// box on each screen edge, 24 px either side in half-pixel steps, at every zoom.
	// Red on: `x1 + 1` written `x1`; a pad below 1.75; either seam half dropped; a z test shifted by a few px.
	it('never says false for a tag the full test would draw, with each box edge placed on each screen edge', () => {
		const w = 300;
		const h = 200;
		const boxes: GeoBox[] = [
			[200, 5, 100, 200, 5, 100], // one block
			[200, 5, 100, 203, 5, 104],
			[300, 5, 300, 330, 5, 340],
			[505, 5, 100, 6, 5, 110], // a seam box
		];
		let shown = 0;
		for (const scale of [0.5, 1, 2, 6, 16]) {
			for (const box of boxes) {
				const [x0, , z0, x1, , z1] = box;
				const xEdges = x0 <= x1 ? [x1 + 1, x0] : [x1 + 1, x0, 512, 0];
				const midX = x0 <= x1 ? (x0 + x1 + 1) / 2 : x0;
				const midZ = (z0 + z1 + 1) / 2;
				for (let off = -24; off <= 24; off += 0.5) {
					const views: MapView[] = [];
					for (const X of xEdges) {
						views.push({ cx: X - (off - w / 2) / scale, cz: midZ, scale }); // the edge near the left screen edge
						views.push({ cx: X - (w + off - w / 2) / scale, cz: midZ, scale }); // near the right one
					}
					for (const Z of [z0, z1 + 1]) {
						views.push({ cx: midX, cz: Z - (off - h / 2) / scale, scale }); // near the top
						views.push({ cx: midX, cz: Z - (h + off - h / 2) / scale, scale }); // near the bottom
					}
					for (const v of views) {
						if (!full(v, w, h, box)) continue;
						shown++;
						expect(tagMayShow(v, w, h, box), JSON.stringify([box, v])).toBe(true);
					}
				}
			}
		}
		expect(shown).toBeGreaterThan(500);
	});
});
