// No-pack parity for the bot SDK's names (mod system spec §10): with no pack compiled, blockNames() and CRAFTED_ONLY are what they were.
import { describe, it, expect } from 'vitest';
import { BLOCKS } from '../data/blocks.data';
import { blockNames } from '../../packages/minicraft-bot/src/bot-world';
import { CRAFTED_ONLY } from '../../packages/minicraft-bot/src/index';
import golden from './nopack.golden.json';

describe('no-pack parity: the bot SDK names', () => {
	it('blockNames() is the golden list, in order, and has no retired slot', () => {
		expect(blockNames()).toEqual(golden.blockNames);
		expect(golden.blockNames.length).toBe(BLOCKS.filter((b) => !b.retired).length);
		expect(blockNames().some((n) => n.startsWith('retired_'))).toBe(false);
	});

	it('blockNames(65099) is the same list (no pack, so nothing above the core)', () => {
		expect(blockNames(65099)).toEqual(golden.blockNames);
	});

	it('CRAFTED_ONLY is the golden 10 core names, in order', () => {
		expect([...CRAFTED_ONLY]).toEqual(golden.craftedOnly);
	});
});
