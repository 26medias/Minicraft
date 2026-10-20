import { describe, it, expect } from 'vitest';
import { WHERE } from './where.data';
import { COMMON_PER_CHUNK, SURFACE_SHARE, UNDER_MEDIAN, classifyWhere } from './where';
import { measureWhere } from './where-measure';
import { earnCountedNames } from './rule';
import { generatedBlockNames } from './earn-world.test-util';

describe('the where table (U1): written by `npm run earn-where` from the real worldgen', () => {
	// At describe level, as coverage.test.ts does: the 1728-chunk sample takes longer than a test timeout, and it is cached for the process.
	const generated = generatedBlockNames();

	it('has a row for exactly the counted blocks that worldgen writes', () => {
		const want = earnCountedNames().filter((n) => generated.has(n)).sort();
		expect(Object.keys(WHERE).sort()).toEqual(want);
	});

	it('has no row for a block worldgen never writes (the four ores, and every crafted block)', () => {
		for (const n of ['redstone_ore', 'diamond_ore', 'deepslate_coal_ore', 'deepslate_emerald_ore', 'crafting_table', 'cobblestone', 'polished_granite']) expect(WHERE[n], n).toBeUndefined();
	});

	it('every row is well formed', () => {
		for (const [name, row] of Object.entries(WHERE)) {
			expect(['surface', 'under', 'deep'], name).toContain(row.where);
			expect(typeof row.rare, name).toBe('boolean');
			expect(typeof row.common, name).toBe('boolean');
			expect(row.common && row.rare, `${name}: a block cannot be common and rare`).toBe(false);
			expect(Object.keys(row).sort(), name).toEqual(['common', 'rare', 'where']);
		}
	});

	// Each spot check was read from the numbers `npm run earn-where` printed (the sample: 3 seeds, 24 x 24 chunks).
	it('spot checks, with the numbers they come from', () => {
		const w = (n: string) => `${WHERE[n].where}${WHERE[n].rare ? ' rare' : ''}${WHERE[n].common ? ' common' : ''}`;
		expect(w('grass_block')).toBe('surface'); // 83 % of the cells are within 3 of the surface, median 0
		expect(w('sand')).toBe('surface'); // 97 %
		expect(w('snow_block')).toBe('surface'); // 97 %
		expect(w('oak_log')).toBe('surface'); // 60 %, 2.29 cells per chunk (not rare)
		expect(w('deepslate_diamond_ore')).toBe('deep'); // median 115, 13.9 per chunk
		expect(w('deepslate_redstone_ore')).toBe('deep'); // median 113
		expect(w('granite')).toBe('deep'); // median 69, 0 % near the surface, 610 per chunk
		expect(w('diorite')).toBe('deep'); // median 71
		expect(w('andesite')).toBe('deep'); // median 71
		expect(w('coal_ore')).toBe('under'); // median 30: the edge of the `under` band
		expect(w('emerald_ore')).toBe('under'); // median 26
		expect(w('deepslate_copper_ore')).toBe('deep rare'); // 18 cells in 1728 chunks
		expect(w('acacia_log')).toBe('surface rare'); // 0.11 per chunk
		expect(w('stone')).toBe('deep common'); // median 45, 18093 per chunk
		expect(w('deepslate')).toBe('deep common'); // 7855 per chunk
	});

	it('the common blocks are exactly stone and deepslate (the numbers: tuff 1422, dirt 890, granite 610 and gravel 514 per chunk are below the 3000 line)', () => {
		expect(Object.keys(WHERE).filter((n) => WHERE[n].common).sort()).toEqual(['deepslate', 'stone']);
		for (const n of ['tuff', 'dirt', 'grass_block', 'gravel', 'clay', 'granite', 'diorite', 'andesite', 'coal_ore', 'deepslate_diamond_ore']) expect(WHERE[n].common, n).toBe(false);
	});

	it('still matches worldgen: a small fresh sample classifies the common blocks as the table does', () => {
		// Catches: a worldgen change that moves a block (the table is stale: run `npm run earn-where`). One seed, 8 x 8 chunks; only blocks with 30 or more cells per chunk (a rare block is too noisy here).
		const { chunks, stats } = measureWhere([1], 8);
		let checked = 0;
		for (const [name, s] of stats) {
			if (WHERE[name] === undefined || s.cells < chunks * 30) continue;
			// A block on an edge of the rule (median within 5 of the `under` limit, or a surface share within 10 points of one half) may flip with the sample: leave it out.
			if (Math.abs(s.median - UNDER_MEDIAN) <= 5 || Math.abs(s.near / s.cells - SURFACE_SHARE) <= 0.1) continue;
			expect(classifyWhere(s).where, name).toBe(WHERE[name].where);
			// The common flag has its own edge: a block within 30 percent of the line may flip.
			if (Math.abs(s.cells / chunks / COMMON_PER_CHUNK - 1) > 0.3) expect(classifyWhere(s).common, name).toBe(WHERE[name].common);
			checked++;
		}
		expect(checked).toBeGreaterThanOrEqual(15);
	});
});
