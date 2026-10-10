import { describe, it, expect } from 'vitest';
import { BLOCKS, GROUP_ORDER } from '../data/blocks.data';
import { inventoryRows } from './craft-model';
import { ACTIVE_PACKS, packByName, packOf } from '../mods/registry';

const names = (group: string) => inventoryRows(BLOCKS, group).map((b) => b.name);

describe('inventoryRows: every ore sits in the ORE row (playtest: 10 deepslate diamonds showed 0 on the Diamond Ore tile)', () => {
	it('the ORE row holds every *_ore block, each deepslate or nether variant right after its plain ore (catches rows built from BlockDef.group, which files deepslate ores under DEEPSLATE)', () => {
		expect(names('ore')).toEqual([
			'coal_ore', 'deepslate_coal_ore',
			'copper_ore', 'deepslate_copper_ore',
			'diamond_ore', 'deepslate_diamond_ore',
			'emerald_ore', 'deepslate_emerald_ore',
			'gold_ore', 'deepslate_gold_ore', 'nether_gold_ore',
			'iron_ore', 'deepslate_iron_ore',
			'lapis_ore', 'deepslate_lapis_ore',
			'nether_quartz_ore',
			'redstone_ore', 'deepslate_redstone_ore',
			'raw_copper_block', 'raw_gold_block', 'raw_iron_block', // the rest of the catalog's ore group, after the ores
		]);
	});

	it('no other row lists an ore, and no block is lost or listed twice (catches copying ores into ORE without removing them from DEEPSLATE/NETHER)', () => {
		for (const g of GROUP_ORDER) if (g !== 'ore') expect(names(g).filter((n) => n.endsWith('_ore'))).toEqual([]);
		const all = GROUP_ORDER.flatMap((g) => names(g));
		expect(new Set(all).size).toBe(all.length);
		// A pack's variants (variantOf) and itemOnly drops have no row of their own: an item is listed once, by its base id.
		const itemOnly = new Set(ACTIVE_PACKS.flatMap((p) => p.blocks.filter((b) => b.itemOnly).map((b) => b.name)));
		expect(all.length).toBe(BLOCKS.filter((b) => b && b.id !== 0 && !b.retired && !b.variantOf && !itemOnly.has(b.name)).length);
	});

	it('BASICS keeps hand order and other rows stay sorted by label (catches a sort that reorders grass/dirt/stone)', () => {
		expect(names('basics').slice(0, 3)).toEqual(['grass_block', 'dirt', 'stone']);
		const labels = inventoryRows(BLOCKS, 'deepslate').map((b) => b.label);
		expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)));
	});
});

describe('inventoryRows with packs (mod system spec §4)', () => {
	const other = (isPackOn?: (pack: string) => boolean) => inventoryRows(BLOCKS, 'other', isPackOn).map((b) => b.name);

	it('lists a pack row once, by its base item: no variant, no itemOnly block (catches 8 tiles for one shooter and a mob drop that can be picked)', () => {
		const names = other();
		expect(names).toContain('probe_shooter');
		expect(names).toContain('probe_mine');
		expect(names.filter((n) => n.includes('__'))).toEqual([]);
		expect(names).not.toContain('probe_ingredient');
	});

	it('hides the blocks of a pack that is off in this world, and only those (each compiled pack on its own)', () => {
		// Catches an `isPackOn` that is never asked, one that hides the core blocks too, and one that hides another pack's blocks.
		const compiled = new Set(ACTIVE_PACKS.map((p) => p.name));
		expect(compiled.size).toBeGreaterThanOrEqual(2);
		for (const pack of ACTIVE_PACKS) {
			const listed = pack.blocks.filter((b) => !b.itemOnly).map((b) => b.name);
			const asked: string[] = [];
			const off = other((p) => { asked.push(p); return p !== pack.name; });
			expect(off.filter((n) => listed.includes(n)), pack.name).toEqual([]);
			expect(asked.length, pack.name).toBeGreaterThan(0);
			expect(asked.every((p) => compiled.has(p)), pack.name).toBe(true);
			expect(off.length, pack.name).toBe(other().length - listed.length);
			for (const n of ACTIVE_PACKS.filter((q) => q !== pack).flatMap((q) => q.blocks.filter((b) => !b.itemOnly).map((b) => b.name))) expect(off, n).toContain(n);
		}
		expect(inventoryRows(BLOCKS, 'basics', () => false).length).toBe(inventoryRows(BLOCKS, 'basics').length);
		expect(packOf(65003)?.name).toBe('probe');
		expect(packOf(packByName('siege').idRange[0])?.name).toBe('siege');
	});
});
