import { describe, expect, it } from 'vitest';
import { blockNames } from 'minicraft-bot';
import { blueprintOf, byTags, def } from '../../src/build/library/registry.js';
import { FURNITURE, STYLE_FAMILIES, styleBlocksOf } from '../../src/build/library/styles.data.js';

import { reachable } from './walk-helpers.js';

const kinds = ['estate_mansion', 'palace_mansion', 'roman_villa', 'roman_temple', 'roman_port', 'roman_colosseum'];

describe('large library buildings', () => {
	it('offers separate families without changing city choices', () => {
		expect(byTags('mansion', []).map((d) => d.kind)).toEqual(kinds.slice(0, 2));
		expect(byTags('roman', []).map((d) => d.kind)).toEqual(kinds.slice(2));
		expect(byTags('city', []).some((d) => kinds.includes(d.kind))).toBe(false);
	});
	for (const kind of kinds) it(`${kind}: large, deterministic, safe materials and usable entrance`, () => {
		const entry = def(kind);
		expect(entry.describe.split(/\s+/).length).toBeLessThanOrEqual(6);
		const catalog = new Set(blockNames());
		for (const style of STYLE_FAMILIES[entry.family]) for (const seed of [1, 42]) {
			const bp = blueprintOf(kind, style, seed);
			expect(bp.cells).toEqual(blueprintOf(kind, style, seed).cells);
			expect(bp.kind).toBe(kind);
			expect(bp.w).toBeGreaterThanOrEqual(49);
			expect(bp.d).toBeGreaterThanOrEqual(49);
			expect(bp.box.y1).toBeLessThan(100);
			expect(bp.cells.size).toBeGreaterThan(4000);
			for (const block of new Set([...bp.cells.values(), ...styleBlocksOf(style)])) {
				expect(catalog.has(block), block).toBe(true);
				expect(['water', 'lava', 'tnt', 'sand', 'red_sand', 'gravel'].includes(block), block).toBe(false);
			}
			for (const y of [1, 2]) expect(bp.cells.has(`${bp.doorX},${y},0`)).toBe(false);
			for (const z of [-2, -1, 0]) expect(bp.cells.has(`${bp.doorX},0,${z}`)).toBe(true);
		}
	});
});


describe('large interiors and landmarks are accessible', () => {
	for (const kind of kinds) it(`${kind}: reaches rooms and landmark destinations`, () => {
		const entry = def(kind);
		for (const style of STYLE_FAMILIES[entry.family]) for (const seed of [1, 42]) {
			const bp = blueprintOf(kind, style, seed), r = reachable(bp);
			const canStand = (x: number, y: number, z: number) => expect(r.has(`${x},${y},${z}`), `${kind}: ${x},${y},${z}`).toBe(true);
			if (entry.multiStorey) {
				const n = kind === 'palace_mansion' ? 4 : kind === 'estate_mansion' ? 3 : 2;
				const mid = (bp.w - 1) / 2;
				for (let f = 0; f < n; f++) {
					// Every suite doorway and the rear landing, not merely one reachable cell per floor.
					for (let z = 1; z < bp.d - 9; z += 12) {
						const centre = Math.floor((z + Math.min(z + 11, bp.d - 10)) / 2);
						for (const side of [-1, 1]) canStand(kind === 'roman_villa' ? mid + side * 14 : mid + side * 4, f * 7 + 1, centre);
					}
					canStand(8, f * 7 + 1, bp.d - 3);
				}
			}
			if (entry.family === 'mansion') canStand((bp.w - 1) / 2, 8, -3);
			if (kind === 'roman_villa') canStand(18, 1, 24);
			if (kind === 'roman_temple') canStand(24, 4, 44);
			if (kind === 'roman_port') {
				for (const x of [20, 40, 60]) canStand(x, 2, 44);
				for (const x of [12, 40, 68]) canStand(x, 2, 58);
			}
			if (kind === 'roman_colosseum') {
				canStand(40, 1, 32);
				for (const x of [6, 74]) canStand(x, 12, 32);
			}
		}
	}, 30000);
});


it('mansions contain large furnished suites with high ceilings on every floor', () => {
	for (const kind of kinds.slice(0, 2)) {
		const bp = blueprintOf(kind, STYLE_FAMILIES.mansion[0], 42);
		const blocks = [...bp.cells.values()];
		for (const b of [FURNITURE.bedHead, FURNITURE.bedFoot, FURNITURE.shelf, FURNITURE.chest, FURNITURE.stove]) {
			expect(blocks.filter((v) => v === b).length, b).toBeGreaterThan(5);
		}
		for (let f = 0; f < (kind === 'estate_mansion' ? 3 : 4); f++) {
			// A 5x5 unfurnished patch inside the first suite has six blocks of headroom.
			for (let x = 5; x <= 9; x++) for (let z = 7; z <= 11; z++) {
				expect(bp.cells.has(`${x},${f * 7},${z}`)).toBe(true);
				for (let y = 1; y <= 6; y++) expect(bp.cells.has(`${x},${f * 7 + y},${z}`)).toBe(false);
			}
		}
	}
});
