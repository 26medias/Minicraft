import { describe, it, expect } from 'vitest';
import { catalogBlocks, catalogHotbar, catalogRecipes, listedPackRanges } from './catalog-filter';
import { AIR, BLOCKS, BLOCK_BY_NAME, DEFAULT_HOTBAR } from '../data/blocks.data';
import { packByName, packRecipes } from '../mods/registry';
import { RECIPES } from '../data/recipes.data';
import { resolveHotbar } from '../game/hotbar';
import { inventoryRows } from '../ui/craft-model';

// Spec §5 `catalogMax`: block ids above the server's maximum are removed from the hotbar and hidden
// from the inventory's Blocks tab for this session.

const MAX = 40;
const HIGH = BLOCKS.findIndex((b, i) => i > MAX && b && !b.retired);

describe('catalog filter', () => {
	it('a hotbar id above the maximum is replaced by the default for that slot', () => {
		expect(HIGH).toBeGreaterThan(MAX);
		const saved = [...DEFAULT_HOTBAR];
		saved[4] = HIGH;
		saved[7] = 12;
		const out = catalogHotbar(saved, MAX)!;
		expect(out[4]).toBe(DEFAULT_HOTBAR[4]);
		expect(out[7]).toBe(12);
		// Through the real resolver with the filtered catalog, the slot keeps the default.
		const r = resolveHotbar(out, 4, catalogBlocks(BLOCKS, MAX));
		expect(r.hotbar[4]).toBe(DEFAULT_HOTBAR[4]);
		expect(r.hotbar.every((id) => id <= MAX)).toBe(true);
	});

	it('a default above the maximum becomes an empty slot', () => {
		const out = catalogHotbar([...DEFAULT_HOTBAR], 3)!;
		expect(out.slice(0, 3)).toEqual(DEFAULT_HOTBAR.slice(0, 3));
		expect(out.slice(3).every((id) => id === AIR)).toBe(true);
	});

	it('undefined (no saved bar) stays undefined, so the resolver uses its own default', () => {
		expect(catalogHotbar(undefined, MAX)).toBeUndefined();
	});

	it('ids above the maximum are hidden from the Blocks tab, and ids stay aligned', () => {
		const blocks = catalogBlocks(BLOCKS, MAX);
		expect(blocks.length).toBe(BLOCKS.length);
		for (let i = 0; i < blocks.length; i++) {
			if (!BLOCKS[i]) continue;
			expect(blocks[i].id).toBe(BLOCKS[i].id);
			if (i > MAX) expect(blocks[i].retired).toBe(true);
			else expect(blocks[i]).toBe(BLOCKS[i]);
		}
		const groups = new Set(BLOCKS.filter(Boolean).map((b) => b.group));
		const shown = [...groups].flatMap((g) => inventoryRows(blocks, g));
		expect(shown.length).toBeGreaterThan(0);
		expect(shown.every((b) => b.id <= MAX)).toBe(true);
	});

	it('a maximum at or above the catalog changes nothing', () => {
		expect(catalogBlocks(BLOCKS, BLOCKS.length)).toBe(BLOCKS);
	});
});

describe('catalog filter: recipes (review of I1)', () => {
	it('a recipe whose block output is above the maximum is dropped; pickaxes and others stay', () => {
		const tnt = BLOCK_BY_NAME['tnt'].id;
		const launch = BLOCK_BY_NAME['launch_pad'].id;
		// A maximum between TNT and the launch pad: TNT stays craftable, the launch pad does not.
		const max = Math.max(tnt, BLOCK_BY_NAME['slime_pad'].id);
		expect(launch).toBeGreaterThan(max);
		const ids = catalogRecipes(RECIPES, max).map((r) => r.id);
		expect(ids).toContain('tnt');
		expect(ids).toContain('wood_pickaxe');
		expect(ids).not.toContain('launch_pad');
		for (const r of catalogRecipes(RECIPES, max)) {
			if (r.output.kind === 'block') expect(BLOCK_BY_NAME[r.output.name].id).toBeLessThanOrEqual(max);
		}
		// At or above the whole catalog, nothing is dropped.
		expect(catalogRecipes(RECIPES, 1e9)).toHaveLength(RECIPES.length);
	});
});

// Spec C section 8 (plan C3a.3): the ids of the packs a world lists are legal besides `catalogMax`, which stays 1009 on the wire.
describe('catalog filter: the packs the world lists', () => {
	const siege = packByName('siege');
	const TURRET = BLOCK_BY_NAME['berry_turret'].id;

	it('a listed pack range keeps its blocks, its hotbar ids and its recipes', () => {
		const ranges = listedPackRanges(['siege'], [siege]);
		expect(ranges).toEqual([[1100, 1299]]);
		expect(TURRET).toBeGreaterThanOrEqual(1100);
		expect(catalogBlocks(BLOCKS, 1009, ranges)[TURRET].retired).not.toBe(true);
		expect(catalogBlocks(BLOCKS, 1009)[TURRET].retired).toBe(true);             // no pack listed: today's behaviour
		expect(catalogHotbar([1, 2, TURRET], 1009, ranges)).toEqual([1, 2, TURRET]);
		expect(catalogHotbar([1, 2, TURRET], 1009)![2]).not.toBe(TURRET);
		const turret = packRecipes([siege]).find((r) => r.output.kind === 'block' && r.output.name === 'berry_turret')!;
		expect(turret).toBeDefined();
		expect(catalogRecipes([turret], 1009, ranges)).toHaveLength(1);
		expect(catalogRecipes([turret], 1009)).toHaveLength(0);
		expect(listedPackRanges(undefined, [siege])).toEqual([]);                  // an old server
		expect(listedPackRanges(['nope'], [siege])).toEqual([]);
	});

	it('an id in the gap above the core and outside every listed range is replaced in a saved bar', () => {
		expect(catalogHotbar([1050], 1009, [[1100, 1299]])![0]).not.toBe(1050);
	});

	it('the blocks of the range are kept one by one, and the gap and the ids above the range stay retired', () => {
		const ranges = listedPackRanges(['siege'], [siege]);
		const blocks = catalogBlocks(BLOCKS, 1009, ranges);
		expect(blocks.length).toBe(BLOCKS.length);
		let inRange = 0;
		for (let i = 0; i < blocks.length; i++) {
			if (!BLOCKS[i]) continue;
			expect(blocks[i].id).toBe(BLOCKS[i].id);
			const legal = i <= 1009 || (i >= 1100 && i <= 1299);
			if (legal) expect(blocks[i]).toBe(BLOCKS[i]);                           // untouched, the same object
			else expect(blocks[i].retired).toBe(true);
			if (i >= 1100 && i <= 1299) inRange++;
		}
		expect(inRange).toBeGreaterThan(5);
	});

	it('an empty range list is the same as no ranges, and a catalog with no id above the maximum is returned as it is', () => {
		expect(catalogBlocks(BLOCKS, 1009, [])).toEqual(catalogBlocks(BLOCKS, 1009));
		expect(catalogBlocks(BLOCKS, BLOCKS.length, [[1100, 1299]])).toBe(BLOCKS);
		expect(catalogHotbar(undefined, 1009, [[1100, 1299]])).toBeUndefined();
	});

	it('only the ranges of the listed packs count; a recipe of a pack that is not listed is still dropped', () => {
		const turret = packRecipes([siege]).find((r) => r.output.kind === 'block' && r.output.name === 'berry_turret')!;
		expect(listedPackRanges(['siege', 'siege'], [siege])).toEqual([[1100, 1299]]);
		expect(catalogRecipes([turret], 1009, listedPackRanges([], [siege]))).toHaveLength(0);
		expect(catalogRecipes([turret], 1009, [[1000, 1050]])).toHaveLength(0);     // a range that does not hold the output
	});
});
