import { describe, it, expect } from 'vitest';
import { AIR, BLOCKS, BLOCK_BY_NAME } from '../data/blocks.data';
import { ACTIVE_PACKS } from '../mods/registry';
import { packCountedNames } from '../data/crafting.data';
import { earnCountedNames } from '../data/earn/rule';
import { autoHotbar, canPlace, isCounted, isCountedIn, isCraftedOnly, needsCount, needsCountName, onPlaced, onPlacedMany, onRemoved, placeAllowance } from './inventory';

const id = (n: string) => BLOCK_BY_NAME[n].id;
const cobble = id('cobblestone'), stone = id('stone'), glass = id('glass'), water = id('water'), treasure = id('treasure_block');

describe("CountMode 'earn' (earn-every-block spec §2)", () => {
	it('cobblestone needs a count in earn mode, and is free in the old must-mine mode and in an unlimited world', () => {
		// Catches: an 'earn' that is treated as plain `true` (cobblestone would stay free).
		expect(needsCount(cobble, 'earn')).toBe(true);
		expect(needsCount(cobble, true)).toBe(false);
		expect(needsCount(cobble, false)).toBe(false);
	});

	it('an unlimited world never counts a counted block, only a crafted-only one', () => {
		expect(needsCount(stone, false)).toBe(false);
		expect(needsCount(id('big_tnt'), false)).toBe(true);
		expect(needsCount(treasure, false)).toBe(true); // the treasure block keeps its own rule in every mode
	});

	it('every earn-counted name needs a count in earn mode, and water, lava, bedrock and air do not', () => {
		for (const n of earnCountedNames()) expect(needsCountName(n, 'earn'), n).toBe(true);
		for (const n of ['water', 'lava', 'bedrock', 'air']) expect(needsCountName(n, 'earn'), n).toBe(false);
		expect(needsCountName('treasure_block', 'earn')).toBe(true); // crafted-only, so it still needs its grant
	});

	it('pack-counted names are counted in every must-mine mode', () => {
		// Catches: 'earn' dropping the pack rule (a pack block would become free).
		for (const n of packCountedNames(ACTIVE_PACKS)) {
			expect(isCountedIn(n, true), n).toBe(true);
			expect(isCountedIn(n, 'earn'), n).toBe(true);
			expect(isCountedIn(n, false), n).toBe(false);
		}
	});

	it('the boolean modes are exactly what they were (compat contract)', () => {
		// Catches: any change to what `true` and `false` mean.
		for (const b of BLOCKS) {
			if (!b) continue;
			expect(needsCountName(b.name, true), b.name).toBe(isCraftedOnly(b.name) || isCounted(b.name));
			expect(needsCountName(b.name, false), b.name).toBe(isCraftedOnly(b.name));
		}
	});

	it('canPlace, onPlaced and onPlacedMany follow the mode', () => {
		expect(canPlace({}, cobble, 'earn')).toBe(false);
		expect(canPlace({ cobblestone: 3 }, cobble, 'earn')).toBe(true);
		expect(canPlace({}, cobble, true)).toBe(true);
		expect(onPlaced({ cobblestone: 3 }, cobble, 'earn')).toEqual({ cobblestone: 2 });
		const free = {};
		expect(onPlaced(free, cobble, true)).toBe(free); // a free place returns the same object and writes no key
		expect(onPlacedMany({ cobblestone: 5 }, cobble, 'earn', 9)).toEqual({ cobblestone: 0 });
		expect(placeAllowance({ cobblestone: 5 }, cobble, 'earn')).toBe(5);
		expect(placeAllowance({ cobblestone: 5 }, cobble, true)).toBe(Infinity);
	});

	it('mining writes a key for any block, so a mined cobblestone becomes placeable in earn mode', () => {
		const { inv, rose } = onRemoved({}, [cobble]);
		expect(inv).toEqual({ cobblestone: 1 });
		expect(rose).toEqual([cobble]);
		expect(canPlace(inv, cobble, 'earn')).toBe(true);
	});

	it('autoHotbar puts a risen block that earn mode counts on the bar, and the old mode does not', () => {
		// Catches: autoHotbar keeping its own module-level `isCounted` (cobblestone would never reach the bar in an earn world).
		const bar = [stone, AIR, AIR, AIR, AIR, AIR, AIR, AIR, AIR];
		expect(autoHotbar(bar, 0, { cobblestone: 1 }, [cobble], 'earn')).toEqual([stone, cobble, AIR, AIR, AIR, AIR, AIR, AIR, AIR]);
		expect(autoHotbar(bar, 0, { cobblestone: 1 }, [cobble], true)).toBeNull();
		expect(autoHotbar(bar, 0, { glass: 1 }, [glass], 'earn')).not.toBeNull();
		expect(autoHotbar(bar, 0, { water: 1 }, [water], 'earn')).toBeNull();
	});
});
