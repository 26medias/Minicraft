// The bot SDK's names with the test pack compiled in (mod system spec §5, §10). The SDK's own suites run WITHOUT the
// test pack (define false), so what hides a variant or an item-only drop is proved here, in the dev-flag project.
import { describe, it, expect } from 'vitest';
import { BLOCKS, BLOCK_BY_NAME } from '../data/blocks.data';
import { CRAFTED_ONLY as CORE_CRAFTED_ONLY } from '../data/crafting.data';
import { craftedOnlySet } from '../game/inventory';
import { blockId, blockNames, CORE_CATALOG_MAX } from '../../packages/minicraft-bot/src/bot-world';
import { CRAFTED_ONLY } from '../../packages/minicraft-bot/src/index';
import { ACTIVE_PACKS } from './registry';

const probe = ACTIVE_PACKS.find((p) => p.name === 'probe')!;
const variantNames = BLOCKS.filter((b) => b && !b.retired && b.variantOf !== undefined).map((b) => b.name);

describe('blockNames(catalogMax) with the test pack compiled in', () => {
	it('sets up: the pack has variants and an item-only block to hide', () => {
		expect(variantNames).toHaveLength(8); // shooter: 7, mine: 1
		expect(probe.blocks.some((b) => b.itemOnly)).toBe(true);
	});

	it('the default max is the core max: no pack name is listed, and the core max is the highest core id', () => {
		expect(CORE_CATALOG_MAX).toBe(1009);
		const coreTop = BLOCKS.reduce((m, b) => (b && !b.retired && b.id < 1100 ? Math.max(m, b.id) : m), 0);
		expect(coreTop).toBe(CORE_CATALOG_MAX);
		const names = blockNames();
		expect(names.some((n) => n.startsWith('probe_'))).toBe(false);
		for (const n of names) expect(blockId(n)!, n).toBeLessThanOrEqual(CORE_CATALOG_MAX);
	});

	it('a max that reaches the pack lists its base items and hides every variant and the item-only block', () => {
		const names = blockNames(65099);
		expect(names).toContain('probe_shooter');
		expect(names).toContain('probe_mine');
		for (const v of variantNames) expect(names, v).not.toContain(v);
		expect(names).not.toContain('probe_ingredient');
		// The core names are all still there.
		expect(names).toContain('stone');
		expect(names.length).toBe(blockNames().length + 2);
	});

	it('lists no id above the max', () => {
		const shooter = BLOCK_BY_NAME['probe_shooter'].id;
		const mine = BLOCK_BY_NAME['probe_mine'].id;
		expect(shooter).toBeLessThan(mine);
		const names = blockNames(shooter);
		expect(names).toContain('probe_shooter');
		expect(names).not.toContain('probe_mine');
		for (const n of names) expect(blockId(n)!, n).toBeLessThanOrEqual(shooter);
		expect(blockNames(5).every((n) => blockId(n)! <= 5)).toBe(true);
		expect(blockNames(5)).toContain('stone');
	});
});

describe('the SDK CRAFTED_ONLY with the test pack compiled in', () => {
	it('is the effective set: the core list plus the pack blocks, and nothing else', () => {
		expect([...CRAFTED_ONLY].sort()).toEqual([...craftedOnlySet(ACTIVE_PACKS)].sort());
		for (const n of CORE_CRAFTED_ONLY) expect(CRAFTED_ONLY, n).toContain(n);
		expect(CRAFTED_ONLY).toContain('probe_shooter');
		expect(CRAFTED_ONLY).toContain('probe_mine');
		expect(CRAFTED_ONLY.length).toBeGreaterThan(CORE_CRAFTED_ONLY.length);
	});

	it('the core export is untouched: still the 10 core names', () => {
		expect(CORE_CRAFTED_ONLY).toHaveLength(10);
		expect(CORE_CRAFTED_ONLY).not.toContain('probe_shooter');
	});
});
