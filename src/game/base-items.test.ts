import { describe, it, expect } from 'vitest';
import { AIR, BLOCK_BY_NAME, BLOCKS, type BlockId } from '../data/blocks.data';
import type { BlockDef } from '../data/blocks.base.data';
import type { Inventory } from '../data/crafting.data';
import { blockSound, soundByName } from '../audio/block-sounds';
import { blockTileView, hotbarBadges } from '../ui/craft-model';
import { makeLoop } from './test-loop';
import { applyRemoved } from './place';
import { craftedBlockSlot } from './craft-apply';
import { autoHotbar, canPlace, needsCount, onPlaced, onRemoved, onReplaced } from './inventory';

// Mod system spec §4, Review Focus 2: every id that becomes an inventory item goes through the row's base item.
const id = (n: string) => BLOCK_BY_NAME[n].id;
const SHOOTER = 65000, MINE = 65008;
/** All ten placed ids of the two rows that can be mined: the 8 shooters then the 2 mines. */
const VARIANTS = [...Array.from({ length: 8 }, (_, i) => SHOOTER + i), MINE, MINE + 1];
const stone = id('stone'), dirt = id('dirt'), sand = id('sand'), oak = id('oak_log');
const cobble = id('cobblestone'), glass = id('glass'), planks = id('oak_planks'), lamp = id('lamp');
const baseOf = (v: number) => (v >= MINE ? MINE : SHOOTER);
const nameOfBase = (v: number) => (v >= MINE ? 'probe_mine' : 'probe_shooter');

type P = { inventory: Inventory; hotbar: BlockId[]; selected: number };
const player = (hotbar: BlockId[], selected: number, inventory: Inventory = {}): P => ({ inventory, hotbar, selected });
/** Nine slots that cannot be replaced: free blocks (never auto-assigned over) and counted blocks with a count. */
const FULL = [cobble, glass, planks, lamp, stone, dirt, sand, oak, cobble];
const FULL_COUNTS: Inventory = { stone: 5, dirt: 5, sand: 5, oak_log: 5 };

describe('mining a variant gives the base item (counts, rose)', () => {
	it('each of the 10 ids counts under the row\'s name and reports the BASE id as risen', () => {
		// Catches nameOf reading BLOCKS[id].name: a count under "probe_shooter__e", and a variant id handed to the auto-hotbar.
		for (const v of VARIANTS) {
			const out = onRemoved({}, [v]);
			expect(out.inv, `id ${v}`).toEqual({ [nameOfBase(v)]: 1 });
			expect(out.rose, `id ${v}`).toEqual([baseOf(v)]);
		}
	});

	it('a blast of mixed variants adds up on one key and lists the base id once, in first-seen order', () => {
		const out = onRemoved({}, [SHOOTER + 6, stone, SHOOTER + 1, MINE + 1, SHOOTER]);
		expect(out.inv).toEqual({ probe_shooter: 3, stone: 1, probe_mine: 1 });
		expect(out.rose).toEqual([SHOOTER, stone, MINE]);
	});

	it('an id no block has (65500, from a build with more packs) is skipped without a throw', () => {
		expect(BLOCKS[65500]).toBeUndefined();
		expect(onRemoved({ stone: 2 }, [65500, AIR])).toEqual({ inv: { stone: 2 }, rose: [] });
	});

	it('place and replace spend and refund the base count whatever variant is involved', () => {
		// Catches a count taken from the variant's own key: the base count would never go down.
		expect(needsCount(SHOOTER + 5, false)).toBe(true); // crafted-only: every world
		expect(canPlace({ probe_shooter: 0 }, SHOOTER + 5, false)).toBe(false);
		expect(canPlace({ probe_shooter: 1 }, SHOOTER + 5, false)).toBe(true);
		expect(onPlaced({ probe_shooter: 2 }, SHOOTER + 2, false)).toEqual({ probe_shooter: 1 });
		expect(onReplaced({ probe_shooter: 1 }, SHOOTER + 3, SHOOTER + 6, false)).toEqual({ probe_shooter: 1 });
		expect(onReplaced({ probe_shooter: 1 }, SHOOTER, id('dirt'), false)).toEqual({ probe_shooter: 0, dirt: 1 });
	});
});

describe('Review Focus 2: a full hotbar in a must-mine world, mining all variants', () => {
	it('a hotbar with no free slot stays exactly as it is, and the count lands on the base name', () => {
		// Catches a variant id written over a slot, and a key per variant name.
		for (const v of VARIANTS) {
			const p = player([...FULL], 4, { ...FULL_COUNTS });
			expect(applyRemoved(p, [v], true), `id ${v}`).toBe(false);
			expect(p.hotbar, `id ${v}`).toEqual(FULL);
			expect(p.inventory, `id ${v}`).toEqual({ ...FULL_COUNTS, [nameOfBase(v)]: 1 });
		}
	});

	it('with one greyed slot the BASE id goes there; the held block is never overwritten; no variant id is ever on the bar', () => {
		// Held (selected) slot is also greyed (a counted block at 0), so a taker that ignores `selected` would hit it first.
		for (const v of VARIANTS) {
			// Slot 2 is held and greyed (oak, no count); slot 6 is the only other greyed slot (dirt, no count). Free blocks and stocked blocks fill the rest.
			const bar = [cobble, glass, oak, lamp, stone, sand, dirt, planks, cobble];
			const p = player(bar, 2, { stone: 5, sand: 5 });
			expect(applyRemoved(p, [v], true), `id ${v}`).toBe(true);
			expect(p.hotbar[2], `held, id ${v}`).toBe(oak);
			expect(p.hotbar[6], `id ${v}`).toBe(baseOf(v));
			for (const slot of p.hotbar) expect(slot === AIR || BLOCKS[slot].variantOf === undefined, `variant on the bar, id ${v}`).toBe(true);
			expect(p.hotbar.filter((_, i) => i !== 6)).toEqual(bar.filter((_, i) => i !== 6));
		}
	});

	it('a base id already on the bar is not added a second time when a variant of it is mined', () => {
		const bar = [...FULL];
		bar[0] = SHOOTER;
		const p = player(bar, 4, { ...FULL_COUNTS, probe_shooter: 0 });
		expect(applyRemoved(p, [SHOOTER + 5], true)).toBe(false);
		expect(p.hotbar).toEqual(bar);
		expect(p.inventory.probe_shooter).toBe(1);
	});

	it('a non-must-mine world writes the count and never touches the bar', () => {
		const p = player([...FULL], 4);
		expect(applyRemoved(p, [SHOOTER + 7], false)).toBe(false);
		expect(p.hotbar).toEqual(FULL);
		expect(p.inventory).toEqual({ probe_shooter: 1 });
	});

	it('autoHotbar given a variant id in `rose` (a caller that skipped the base rule) still writes only the base id', () => {
		// Two layers hold the rule: onRemoved reports the base, and the taker would turn a variant into its base anyway.
		const bar = [cobble, glass, oak, lamp, stone, sand, dirt, planks, cobble];
		expect(autoHotbar(bar, 2, { stone: 5, sand: 5 }, [SHOOTER + 3], true)).toEqual([cobble, glass, oak, lamp, stone, sand, SHOOTER, planks, cobble]);
		const withBase = [...bar];
		withBase[0] = SHOOTER;
		expect(autoHotbar(withBase, 2, { stone: 5, sand: 5 }, [SHOOTER + 3], true)).toBeNull();
	});

	it('through the real loop: mining each variant with a full hotbar leaves base-named counts and an untouched bar', () => {
		// Catches the whole chain: the loop reports the variant id it broke, applyRemoved turns it into an item.
		const { loop, world, player: pl, tick } = makeLoop();
		pl.flying = true;
		pl.position = [264.5, 40, 270.5];
		pl.hotbar = [...FULL];
		pl.selected = 4;
		pl.inventory = { ...FULL_COUNTS };
		loop.onBlockBroken = (ev) => { applyRemoved(pl, [ev.blockId], true); };
		for (const v of VARIANTS) {
			world.setBlock(264, 41, 267, v); // under the crosshair
			loop.setLeftMouseDown(true);
			for (let i = 0; i < 120 && world.getBlock(264, 41, 267) !== AIR; i++) tick(0.05);
			loop.setLeftMouseDown(false);
			expect(world.getBlock(264, 41, 267), `id ${v} mined`).toBe(AIR);
		}
		expect(pl.inventory).toEqual({ ...FULL_COUNTS, probe_shooter: 8, probe_mine: 2 });
		expect(pl.hotbar).toEqual(FULL);
		expect(pl.selected).toBe(4);
	}, 60_000);
});

describe('the other id → item conversions use the base item too', () => {
	it('craftedBlockSlot reads the count of the BASE item for a variant on the bar (it is not greyed when the base has a count)', () => {
		// Catches BLOCKS[b].name: the variant's own key is absent, so a slot with 5 in stock would read as greyed (0) and be overwritten.
		const bar = [SHOOTER + 3, stone, stone, stone, stone, stone, stone, stone, stone];
		const inv = { probe_shooter: 5, stone: 1 };
		expect(craftedBlockSlot(bar, 4, id('big_tnt'), inv, false)).toBe(4); // nothing empty, nothing greyed: the selected slot
		expect(craftedBlockSlot(bar, 4, id('big_tnt'), { probe_shooter: 0, stone: 1 }, false)).toBe(0); // the base is at 0: greyed
	});

	it('hotbar badges show the base count and grey at 0 for any id of the row', () => {
		expect(hotbarBadges([SHOOTER + 2], { probe_shooter: 3 }, false)).toEqual([{ text: '3', grey: false }]);
		expect(hotbarBadges([SHOOTER + 6], { probe_shooter: 0 }, false)).toEqual([{ text: '0', grey: true }]);
		expect(hotbarBadges([MINE + 1], { probe_mine: 7 }, false)).toEqual([{ text: '7', grey: false }]);
	});

	it('a Blocks-tab tile for a variant shows the base count (no tile is built for a variant, but the rule is by item)', () => {
		expect(blockTileView(BLOCKS[SHOOTER + 4], { probe_shooter: 3 }, true).badge).toBe('3');
		expect(blockTileView(BLOCKS[SHOOTER], { probe_shooter: 3 }, true).badge).toBe('3');
	});

	it('every variant sounds like its base block', () => {
		for (let i = 0; i < 8; i++) expect(blockSound(BLOCKS[SHOOTER + i]), `shooter +${i}`).toBe(blockSound(BLOCKS[SHOOTER]));
		expect(blockSound(BLOCKS[MINE + 1])).toBe(blockSound(BLOCKS[MINE]));
	});

	it('a variant with no sound of its own takes the sound rules from its ROW name, not its own', () => {
		// The registry names variants "<row>__e" etc., which today happens to carry the row's tokens; a def with another name must still follow the row.
		const base = BLOCKS[SHOOTER];
		const odd: BlockDef = { ...base, id: 99_001, name: 'zzz', variantOf: 'oak_log', variant: { facing: 1, empty: false } };
		delete odd.sound;
		expect(soundByName('oak_log')).toBe('wood');
		expect(blockSound(odd)).toBe('wood');
	});
});
