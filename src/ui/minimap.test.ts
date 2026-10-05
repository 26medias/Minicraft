import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Minimap } from './minimap';
import { MAP_CELLS } from './minimap-model';
import type { GeoTag } from '../net/protocol';

/** A canvas 2D context that records every method call in order (property writes are kept, never recorded). */
function recorder(): { ctx: unknown; names: string[] } {
	const names: string[] = [];
	const props: Record<string, unknown> = {};
	const ctx = new Proxy(props, {
		get(target, prop: string) {
			if (prop === 'createImageData') return () => ({ data: new Uint8ClampedArray(MAP_CELLS * MAP_CELLS * 4) });
			if (prop in target) return target[prop];
			return () => {
				names.push(prop);
			};
		},
		set(target, prop: string, value) {
			target[prop] = value;
			return true;
		},
	});
	return { ctx, names };
}

function tag(id: number, box: GeoTag['box']): GeoTag {
	return { id, type: 'road', key: '', box, visible: true, label: '', tagger: 'bot', by: 'Bot', rev: 1, created: 1, updated: 1, data: {} };
}

let rec: ReturnType<typeof recorder>;

beforeEach(() => {
	rec = recorder();
	vi.stubGlobal('window', { devicePixelRatio: 1 });
	vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, id: '', getContext: () => rec.ctx, remove: () => {} }) });
});
afterEach(() => vi.unstubAllGlobals());

/** A minimap over a world with no chunks (the terrain is dark grey: only the call order matters here). */
function draw(tags?: readonly GeoTag[]): string[] {
	const map = new Minimap({ appendChild: () => {} } as unknown as HTMLElement, new Uint8Array(0), true);
	map.update(1000, { getChunk: () => undefined }, { position: [100, 64, 100] }, 0, [], tags);
	return rec.names;
}

describe('Minimap draws geotags inside the clipped, rotated frame', () => {
	const visible = [tag(1, [100, 5, 100, 102, 5, 101]), tag(2, [95, 5, 95, 95, 5, 95])];
	const far = tag(3, [300, 5, 300, 305, 5, 305]);

	// Red on: the tag draw moved after the first ctx.restore() (the chips would then be neither clipped to the circle
	// nor turned with the terrain), or before the terrain drawImage (the terrain would paint over them).
	it('order: clip, translate, rotate, drawImage, then every tag rectangle, then the first restore', () => {
		const names = draw([...visible, far]);
		const at = (n: string) => names.indexOf(n);
		expect(at('clip')).toBeGreaterThan(-1);
		expect(at('clip')).toBeLessThan(at('translate'));
		expect(at('translate')).toBeLessThan(at('rotate'));
		expect(at('rotate')).toBeLessThan(at('drawImage'));
		const rects = names.flatMap((n, i) => (n === 'fillRect' || n === 'strokeRect' ? [i] : []));
		expect(rects.length).toBe(4); // two drawn tags, a fill and a stroke each; `far` is culled
		const firstRestore = at('restore');
		for (const i of rects) {
			expect(i).toBeGreaterThan(at('drawImage'));
			expect(i).toBeLessThan(firstRestore);
		}
	});

	// Red on: the `tags` argument not reaching drawTags (no rectangles), or a draw that ignores the cull (a far tag
	// would add two more).
	it('draws one fill and one stroke per tag that can touch the map, and nothing for a far one', () => {
		const names = draw([far]);
		expect(names.filter((n) => n === 'fillRect' || n === 'strokeRect')).toEqual([]);
		rec.names.length = 0;
		expect(draw(visible).filter((n) => n === 'fillRect')).toHaveLength(2);
	});

	// Red on: a `tags` default that is not empty, or drawTags run without a list.
	it('without tags it draws no rectangles at all (the player self arrow and dots use paths, not rects)', () => {
		expect(draw().filter((n) => n === 'fillRect' || n === 'strokeRect')).toEqual([]);
	});
});

describe('Minimap passes its wraps flag to the footprint', () => {
	it('a seam box is drawn from x = 500 on a wrapping world and not on a flat one', () => {
		const seam = [tag(9, [505, 5, 100, 6, 5, 101])];
		const run = (wraps: boolean) => {
			rec.names.length = 0;
			const map = new Minimap({ appendChild: () => {} } as unknown as HTMLElement, new Uint8Array(0), wraps);
			map.update(1000, { getChunk: () => undefined }, { position: [500, 64, 100] }, 0, [], seam);
			return rec.names.filter((n) => n === 'fillRect').length;
		};
		expect(run(true)).toBe(1);
		expect(run(false)).toBe(0);
	});
});
