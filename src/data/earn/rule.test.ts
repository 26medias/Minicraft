import { describe, it, expect } from 'vitest';
import { BLOCKS, type BlockDef } from '../blocks.data';
import { WORLDGEN_BLOCKS } from '../crafting.data';
import { isCoreCounted } from '../../game/inventory';
import { SHIPPED_RANGE } from '../../mods/check';
import { CORE_ID_LIMIT, EARN_EXCLUDED, EARN_NEVER_GENERATED, earnCounted, earnCountedFrom, earnCountedNames } from './rule';

describe('earnCounted (earn-every-block spec §2)', () => {
	it('counts 380 core blocks', () => {
		// Catches: "every row with retired === false" (it would add the pack rows), or a missed exclusion.
		expect(earnCountedNames().length).toBe(380);
	});

	it('never counts air, water, lava, bedrock or the treasure block', () => {
		for (const n of ['air', 'water', 'lava', 'bedrock', 'treasure_block']) expect(earnCounted(n), n).toBe(false);
		expect([...EARN_EXCLUDED].sort()).toEqual(['air', 'bedrock', 'lava', 'treasure_block', 'water']);
	});

	it('never counts a pack row, whatever its id', () => {
		// Catches: a rule built from names only. The siege rows and the dev test pack must stay out of the earn set.
		for (const b of BLOCKS) if (b && b.id >= CORE_ID_LIMIT) expect(earnCounted(b.name), b.name).toBe(false);
	});

	it('skips a variant row, an item-only row, a retired row, an excluded name and an id from 1100 (fake rows)', () => {
		// Catches: a dropped clause. The real core catalog has no variant or item-only row, so only fake rows can see these.
		const row = (id: number, name: string, extra: Partial<BlockDef> = {}) => ({ ...BLOCKS[1], id, name, ...extra }) as BlockDef;
		const rows = [row(2, 'a'), row(3, 'b', { variantOf: 'a' }), row(4, 'c'), row(5, 'd', { retired: true }), row(1100, 'e'), row(6, 'water'), undefined];
		expect(earnCountedFrom(rows, (id) => id === 4)).toEqual(['a']);
	});

	it('is a superset of the 66 blocks counted today', () => {
		// Catches: the earn rule dropping a block the old rule counts (it would become free).
		let old = 0;
		for (const b of BLOCKS) {
			if (!b || b.id >= CORE_ID_LIMIT || !isCoreCounted(b.name)) continue;
			old++;
			expect(earnCounted(b.name), b.name).toBe(true);
		}
		expect(old).toBe(66);
	});

	it('counts these blocks that are free today (hand-typed witnesses)', () => {
		for (const n of ['cobblestone', 'oak_planks', 'glass', 'white_wool', 'bricks', 'polished_granite', 'netherite_block', 'sponge']) expect(earnCounted(n), n).toBe(true);
	});

	it('CORE_ID_LIMIT is where the shipped packs start', () => {
		expect(CORE_ID_LIMIT).toBe(SHIPPED_RANGE[0]);
	});

	it('every worldgen block is counted', () => {
		for (const n of WORLDGEN_BLOCKS) expect(earnCounted(n), n).toBe(true);
	});
});

describe('EARN_NEVER_GENERATED (a cost chip never leads with one of these)', () => {
	it('is the four names worldgen lists but never writes, and each is a counted core block', () => {
		// The coverage test pins that they are never generated; this pins that the list a chip reads is the same four.
		expect([...EARN_NEVER_GENERATED].sort()).toEqual(['deepslate_coal_ore', 'deepslate_emerald_ore', 'diamond_ore', 'redstone_ore']);
		for (const n of EARN_NEVER_GENERATED) expect(earnCounted(n), n).toBe(true);
	});
});
