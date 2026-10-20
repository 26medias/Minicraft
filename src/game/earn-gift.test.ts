import { describe, it, expect } from 'vitest';
import { AIR, BLOCKS, BLOCK_BY_NAME } from '../data/blocks.data';
import { EARN_ROOT_IDS } from '../data/earn/earn-research';
import { WORLDGEN_BLOCKS } from '../data/crafting.data';
import { Chunk } from '../engine/world/chunk';
import { generateChunkV3 } from '../engine/world/v3/generate';
import { isItemOnly } from '../mods/variants';
import { GIFT_MAX, applyGift, giftFor, scanPlacedBlocks } from './earn-gift';
import { Player } from './player';

const id = (n: string) => BLOCK_BY_NAME[n].id;
const chunkWith = (placed: Record<string, number>) => {
	const blocks = new Uint16Array(16 * 64 * 16);
	let i = 0;
	for (const [n, c] of Object.entries(placed)) for (let k = 0; k < c; k++) blocks[i++] = id(n);
	return { blocks };
};

describe('scanPlacedBlocks (spec §5)', () => {
	it('counts hand-placed blocks and ignores terrain, water, lava, bedrock and air', () => {
		const m = scanPlacedBlocks([chunkWith({ bricks: 3, glass: 40, stone: 100, dirt: 100, water: 9, bedrock: 9, tnt: 2 })]);
		expect(Object.fromEntries(m)).toEqual({ bricks: 3, glass: 40, tnt: 2 });
	});
	it('adds up across chunks', () => {
		expect(scanPlacedBlocks([chunkWith({ bricks: 3 }), chunkWith({ bricks: 4 })]).get('bricks')).toBe(7);
	});
	it('skips an id from 1100 (a pack block): the first pack block of the real catalog', () => {
		// Catches: a scan that counts pack blocks (they follow the pack rules, not the earn rule).
		expect(BLOCKS[1100], 'a real pack block sits at id 1100').toBeDefined();
		const blocks = new Uint16Array(4);
		blocks[0] = 1100;
		expect(scanPlacedBlocks([{ blocks }]).size).toBe(0);
	});
	it('skips an item-only block (a mob drop) and an id that no block has', () => {
		const drop = BLOCKS.find((b) => b && isItemOnly(b.id));
		expect(drop, 'the root project has an item-only block (a mob drop)').toBeDefined();
		const blocks = new Uint16Array(4);
		blocks[0] = drop!.id;
		blocks[1] = 65535;
		expect(scanPlacedBlocks([{ blocks }]).size).toBe(0);
	});
	it('sees the first cell and the last cell of a chunk', () => {
		// Catches: a loop that starts at 1 or stops one short.
		const blocks = new Uint16Array(8);
		blocks[0] = id('bricks');
		blocks[7] = id('glass');
		const m = scanPlacedBlocks([{ blocks }]);
		expect(m.get('bricks')).toBe(1);
		expect(m.get('glass')).toBe(1);
	});
	it('finds nothing in generated terrain of worldgen v3 (the sample the spec measured: no block outside WORLDGEN_BLOCKS)', () => {
		// Catches: a scan that counts terrain (every old world would get a gift of stone, ores and trees it never placed).
		const c = new Chunk(3, 4, 256);
		generateChunkV3(c, 1);
		const found = scanPlacedBlocks([{ blocks: c.blocks }]);
		for (const n of found.keys()) expect(WORLDGEN_BLOCKS.includes(n), n).toBe(false);
		expect(found.size).toBe(0);
	});
	it('finds nothing in a wider terrain sample: 3 seeds of worldgen v3', () => {
		// Gate 2 scanned 1728 chunks (6 seeds, v3 and v4): zero non-terrain names. Three seeds of one chunk column each keep the test fast.
		for (const seed of [1, 2, 3]) {
			const c = new Chunk(5, 6, 256);
			generateChunkV3(c, seed);
			expect(scanPlacedBlocks([{ blocks: c.blocks }]).size, `seed ${seed}`).toBe(0);
		}
	});
	it('counts a block that is placed into generated terrain, and only that block', () => {
		// Catches: a scan that is right on a hand-made chunk and wrong on a real one.
		const c = new Chunk(3, 4, 256);
		generateChunkV3(c, 1);
		c.blocks[0] = id('bricks');
		c.blocks[c.blocks.length - 1] = id('bricks');
		expect(Object.fromEntries(scanPlacedBlocks([{ blocks: c.blocks }]))).toEqual({ bricks: 2 });
	});
});

describe('giftFor (Review Focus 1)', () => {
	it('gives min(16, found) to a name with no key, and 16 for a hotbar name', () => {
		const out = giftFor({}, new Map([['bricks', 1], ['glass', 40]]), ['cobblestone']);
		expect(out).toEqual({ bricks: 1, glass: GIFT_MAX, cobblestone: GIFT_MAX });
	});
	it('never changes a name that has a key, even at 0 (a block he used up is never refilled)', () => {
		// Catches: max(have, 16) (it restored spent blocks, found by the rigour re-check of the spec).
		const inv = { bricks: 0, glass: 5 };
		const out = giftFor(inv, new Map([['bricks', 50], ['glass', 50]]), ['bricks', 'glass']);
		expect(out.bricks).toBe(0);
		expect(out.glass).toBe(5);
	});
	it('a hotbar name that is also found in few blocks still gets 16 (the hotbar rule wins)', () => {
		expect(giftFor({}, new Map([['cobblestone', 1]]), ['cobblestone']).cobblestone).toBe(GIFT_MAX);
	});
	it('never gives the treasure block, and returns a new object', () => {
		const inv = {};
		const out = giftFor(inv, new Map([['treasure_block', 5]]), ['treasure_block']);
		expect(out).toEqual({});
		expect(out).not.toBe(inv);
	});
	it('does not change the inventory it is given', () => {
		const inv = { glass: 5 };
		giftFor(inv, new Map([['bricks', 3]]), ['cobblestone']);
		expect(inv).toEqual({ glass: 5 });
	});
	it('a second run adds only names that have no key yet', () => {
		const first = giftFor({}, new Map([['bricks', 3]]), []);
		const second = giftFor(first, new Map([['bricks', 3], ['sponge', 2]]), []);
		expect(second).toEqual({ bricks: 3, sponge: 2 });
	});
	it('never gives air, water, lava or bedrock, a name the catalog does not count, or a pack block', () => {
		// Catches: a gift of a name the earn rule does not count (a stray key in the bag).
		const out = giftFor({}, new Map([['water', 5], ['bedrock', 5], ['pebble_shooter', 5], ['no_such_block', 5]]), ['air', 'lava', 'no_such_hotbar']);
		expect(out).toEqual({});
	});
});

describe('applyGift', () => {
	const make = () => {
		const p = new Player([0, 60, 0]);
		p.hotbar = [id('cobblestone'), id('oak_planks'), id('glass'), id('stone'), AIR, AIR, AIR, AIR, AIR];
		return p;
	};
	it('runs once: gives, learns the three roots, sets the mark', () => {
		const p = make();
		expect(applyGift(p, new Map([['bricks', 3]]))).toBe(true);
		expect(p.inventory.bricks).toBe(3);
		expect(p.inventory.cobblestone).toBe(GIFT_MAX);
		expect(p.research.size).toBe(3);
		expect(p.earn).toEqual({ v: 1 });
		const before = { ...p.inventory };
		expect(applyGift(p, new Map([['bricks', 3]]))).toBe(false); // guard: the mark is set
		expect(p.inventory).toEqual(before);
	});
	it('does nothing to a player whose earn mark has a version', () => {
		// Catches: a guard that tests the presence of the object and not `v` (`earn: {}` is "not marked": engine review).
		for (const mark of [{ v: 1 }, { v: 0 }, { v: 2, futureKey: true }]) {
			const p = make();
			p.earn = mark;
			expect(applyGift(p, new Map([['bricks', 3]])), JSON.stringify(mark)).toBe(false);
			expect(p.inventory).toEqual({});
			expect(p.research.size).toBe(0);
			expect(p.earn).toBe(mark);
		}
	});
	it('an empty earn mark `{}` is NOT a mark: the gift runs and sets { v: 1 }', () => {
		// Catches: `earn !== undefined` for `earn?.v !== undefined`. A save with `earn: {}` (the API keeps an empty record) was never gifted and never marked.
		const p = make();
		p.earn = {};
		expect(applyGift(p, new Map([['bricks', 3]]))).toBe(true);
		expect(p.inventory.bricks).toBe(3);
		expect(p.inventory.cobblestone).toBe(GIFT_MAX);
		expect(p.research.size).toBe(3);
		expect(p.earn).toEqual({ v: 1 });
	});
	it('a mark with other keys but no `v` is not a mark either', () => {
		const p = make();
		p.earn = { futureKey: true };
		expect(applyGift(p, null)).toBe(true);
		expect(p.earn).toEqual({ v: 1 });
	});
	it('does not give a hotbar block that already has a key (stone, mined before)', () => {
		const p = make();
		p.inventory = { stone: 3 };
		applyGift(p, null);
		expect(p.inventory.stone).toBe(3);
		expect(p.inventory.cobblestone).toBe(GIFT_MAX);
	});
	it('multiplayer (no scan) gives only the hotbar blocks', () => {
		const p = make();
		applyGift(p, null);
		expect(Object.keys(p.inventory).sort()).toEqual(['cobblestone', 'glass', 'oak_planks', 'stone'].sort());
	});
	it('keeps the research he already has, and adds the three roots', () => {
		const p = make();
		p.research = new Set(['stone_polish']);
		applyGift(p, null);
		expect(p.research.has('stone_polish')).toBe(true);
		for (const r of EARN_ROOT_IDS) expect(p.research.has(r), r).toBe(true);
		expect(p.research.size).toBe(4);
	});
	it('a block he used up (a key at 0) stays 0 through the whole flow', () => {
		// Catches: Review Focus 1 end to end: the player path, not only giftFor.
		const p = make();
		p.inventory = { glass: 0 };
		applyGift(p, new Map([['glass', 50]]));
		expect(p.inventory.glass).toBe(0);
	});
});
