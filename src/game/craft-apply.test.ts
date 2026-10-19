import { describe, it, expect, vi } from 'vitest';
import { AIR, BLOCK_BY_NAME, type BlockId } from '../data/blocks.data';
import type { Inventory, PlayerTools } from '../data/crafting.data';
import { RECIPES, type Recipe } from '../data/recipes.data';
import { applyCraft, craftedBlockSlot, BAG_TOAST } from './craft-apply';
import { lintKidString } from '../ui/kid-strings';
import { playerSave } from './player-extras';
import { EARN_RECIPES } from '../data/earn/earn';
import { EARN_RESEARCH_RECIPES } from '../data/earn/earn-research';
import { emptyStats } from './stats';

const id = (name: string) => BLOCK_BY_NAME[name].id;
const recipeOf = (pred: (r: Recipe) => boolean) => RECIPES.find(pred)!;
const tntRecipe = recipeOf((r) => r.output.kind === 'block' && r.output.name === 'tnt');
const woodRecipe = recipeOf((r) => r.output.kind === 'pickaxe' && r.output.tier === 1);
/** Exactly enough of every ingredient, all on the first anyOf name. */
function enough(r: Recipe): Inventory {
	const inv: Inventory = {};
	for (const n of r.needs) inv[n.anyOf[0]] = (inv[n.anyOf[0]] ?? 0) + n.count;
	return inv;
}
type P = { inventory: Inventory; tools: PlayerTools; hotbar: BlockId[]; selected: number; position: [number, number, number] };
function player(over: Partial<P>): P {
	return { inventory: {}, tools: { owned: [0], equipped: 0 }, hotbar: Array(9).fill(AIR), selected: 0, position: [0, 0, 0], ...over };
}

describe('craftedBlockSlot (spec §9)', () => {
	const bar = [id('stone'), id('dirt'), AIR, id('tnt'), AIR, id('sand'), id('glass'), id('oak_log'), id('cobblestone')];
	it('goes to the slot already holding the block', () => {
		// Catches always using the first empty slot (he would get two TNT slots).
		expect(craftedBlockSlot(bar, 6, id('tnt'), {}, false)).toBe(3);
	});
	it('else the first empty slot, never the selected one while an empty slot exists', () => {
		// Catches overwriting the selected slot (his building block) when there is room.
		expect(craftedBlockSlot(bar, 6, id('big_tnt'), {}, false)).toBe(2);
	});
	it('else the selected slot', () => {
		// Catches "no room → do nothing" (the crafted TNT would be unreachable) and slot 0.
		const full = bar.map((b) => (b === AIR ? id('glass') : b));
		expect(craftedBlockSlot(full, 5, id('big_tnt'), { stone: 3, dirt: 3, tnt: 1, sand: 3, oak_log: 3 }, true)).toBe(5); // every counted slot has a count
	});

	it('else a greyed slot (needs a count, at 0) before the selected slot, never the selected one', () => {
		// Catches the spec-rev-5 rule (straight to the selected slot): in a must-mine world the bar starts
		// full of greyed blocks, so every craft would replace the block in his hand. Also catches taking a
		// slot whose block still has a count, and taking a free (uncounted) block's slot.
		const full = bar.map((b) => (b === AIR ? id('glass') : b)); // glass and cobblestone are free
		const inv = { stone: 4, dirt: 0, tnt: 1, sand: 0, oak_log: 2 }; // counted at 0: dirt (slot 1) and sand (slot 5)
		expect(craftedBlockSlot(full, 5, id('big_tnt'), inv, true)).toBe(1); // dirt at 0; sand (slot 5) is selected
		expect(craftedBlockSlot(full, 1, id('big_tnt'), inv, true)).toBe(5); // dirt selected → the next greyed, sand
		expect(craftedBlockSlot(full, 5, id('big_tnt'), inv, false)).toBe(5); // unlimited: nothing is greyed
	});
});

describe('applyCraft — the Craft button (spec §3, §9, §11)', () => {
	it('crafting does not go through the auto-hotbar: in an unlimited world crafted TNT still lands on the bar', () => {
		// Catches a handler that feeds the output through applyRemoved/autoHotbar (count 0 → 2 "rose"):
		// auto-hotbar is a no-op in unlimited worlds, so the TNT would never reach the bar.
		const bar = [id('cobblestone'), id('oak_planks'), id('glass'), id('stone'), id('white_wool'), id('red_wool'), id('blue_wool'), id('lamp'), id('green_wool')];
		const p = player({ hotbar: bar, selected: 5, inventory: { ...enough(tntRecipe), stone: 0 } });
		const out = applyCraft(p, tntRecipe, false, () => {});
		expect(out).toEqual({ ok: true, kind: 'block', slot: 5 });
		expect(p.hotbar[3]).toBe(id('stone'));
		expect(p.hotbar[5]).toBe(id('tnt'));
		expect(p.inventory.tnt).toBe(2);
	});

	it('crafting a pickaxe never touches the hotbar', () => {
		// Catches a handler that runs the block-slot rule for every recipe.
		const bar = [id('stone'), AIR, AIR, AIR, AIR, AIR, AIR, AIR, AIR];
		const p = player({ hotbar: [...bar], inventory: enough(woodRecipe) });
		expect(applyCraft(p, woodRecipe, true, () => {})).toEqual({ ok: true, kind: 'pickaxe', tier: 1 });
		expect(p.hotbar).toEqual(bar);
	});

	it('crafting then snapshot: the snapshot contains the tool, equipped, and the save was marked dirty', () => {
		// Catches a handler that computes craft() but never assigns tools/inventory back to the player
		// (the snapshot would miss the pickaxe) and one that forgets markDirty (nothing would upload).
		const p = player({ inventory: enough(woodRecipe) });
		const dirty = vi.fn();
		applyCraft(p, woodRecipe, true, dirty);
		expect(dirty).toHaveBeenCalledTimes(1);
		const snap = playerSave(p, 0, 0);
		expect(snap.tools).toEqual({ owned: [0, 1], equipped: 1 });
		for (const n of woodRecipe.needs) expect(snap.inventory![n.anyOf[0]]).toBe(0);
	});

	it('a refused craft changes nothing and does not mark dirty', () => {
		// Catches a handler that trusts the (possibly stale) button state and spends ingredients anyway.
		const inv = enough(woodRecipe);
		inv[woodRecipe.needs[0].anyOf[0]] -= 1;
		const p = player({ inventory: { ...inv } });
		const dirty = vi.fn();
		expect(applyCraft(p, woodRecipe, true, dirty)).toEqual({ ok: false });
		expect(p.inventory).toEqual(inv);
		expect(p.tools).toEqual({ owned: [0], equipped: 0 });
		expect(dirty).not.toHaveBeenCalled();
	});
});

describe('applyCraft with a quantity (spec §4.2)', () => {
	const planksRecipe = EARN_RECIPES.find((r) => r.id === 'e_oak_planks')!;
	it('qty 5 takes 5 logs and adds 20 planks', () => {
		// Catches: a quantity that the button sends but applyCraft drops (one press would still make 4 planks).
		const p = player({ inventory: { oak_log: 5 } });
		const out = applyCraft(p, planksRecipe, true, () => {}, 5);
		expect(out).toMatchObject({ ok: true, kind: 'block' });
		expect(p.inventory.oak_planks).toBe(20);
		expect(p.inventory.oak_log).toBe(0);
	});
	it('a quantity above the maximum is refused: nothing changes and the save is not marked dirty', () => {
		const p = player({ inventory: { oak_log: 2 } });
		const dirty = vi.fn();
		expect(applyCraft(p, planksRecipe, true, dirty, 3)).toEqual({ ok: false });
		expect(p.inventory).toEqual({ oak_log: 2 });
		expect(dirty).not.toHaveBeenCalled();
	});
	it('qty 1 is the old behaviour', () => {
		const p = player({ inventory: { oak_log: 5 } });
		expect(applyCraft(p, planksRecipe, true, () => {})).toMatchObject({ ok: true, kind: 'block' });
		expect(p.inventory.oak_planks).toBe(4);
		expect(p.inventory.oak_log).toBe(4);
	});
});

describe('craftedBlockSlot in an earn world (spec §4.1, Review Focus 3)', () => {
	const names = ['stone', 'dirt', 'sand', 'oak_planks', 'glass', 'oak_log', 'cobblestone', 'bricks', 'lamp'];
	const full = names.map(id);
	const held: Inventory = Object.fromEntries(names.map((n) => [n, 5]));
	const iron = id('iron_block');

	it('returns -1 and keeps the held block when the bar is full and no slot is greyed', () => {
		// Catches: the selected-slot fallback (the block in his hand would be replaced on the first craft of each block).
		expect(craftedBlockSlot(full, 2, iron, held, 'earn')).toBe(-1);
	});
	it('still takes the slot that holds it, an empty slot, then a greyed slot', () => {
		expect(craftedBlockSlot(full, 2, id('cobblestone'), held, 'earn')).toBe(6);
		expect(craftedBlockSlot([full[0], AIR, ...full.slice(2)], 0, iron, held, 'earn')).toBe(1);
		expect(craftedBlockSlot(full, 0, iron, { ...held, bricks: 0 }, 'earn')).toBe(7);
	});
	it('the old modes keep the selected-slot fallback (unlimited and the old must-mine rule)', () => {
		expect(craftedBlockSlot(full, 2, iron, {}, false)).toBe(2);
		expect(craftedBlockSlot(full, 2, iron, held, true)).toBe(2);
	});
	it('keepSelectedFallback = true forces the old behaviour in an earn world (the treasure block)', () => {
		expect(craftedBlockSlot(full, 2, iron, held, 'earn', true)).toBe(2);
	});
	it('applyCraft with slot -1 leaves the bar alone and the count in the inventory', () => {
		const recipe = EARN_RECIPES.find((r) => r.output.kind === 'block' && r.output.name === 'iron_block')!;
		const p = { ...player({ hotbar: [...full], selected: 2, inventory: { ...held, ...enough(recipe) } }), research: new Set(recipe.requires) };
		const before = [...p.hotbar];
		const bar = p.hotbar;
		const out = applyCraft(p, recipe, 'earn', () => {});
		expect(out).toEqual({ ok: true, kind: 'block', slot: -1 });
		expect(p.hotbar).toEqual(before);
		expect(p.hotbar).toBe(bar); // the same array: nothing was rewritten (a slot of -1 is not a slot)
		expect(p.inventory.iron_block).toBe((recipe.output as { count: number }).count);
	});
	it('the toast is plain words that pass the kid-text lint', () => {
		expect(lintKidString(BAG_TOAST)).toEqual([]);
	});
});

describe('applyCraft counts crafted blocks in the stats (earn plan 6, Task 2)', () => {
	const planksRecipe = EARN_RECIPES.find((r) => r.id === 'e_oak_planks')!;
	const withStats = (inventory: Inventory) => ({ ...player({ inventory }), stats: emptyStats() as ReturnType<typeof emptyStats> | undefined });
	it('a block recipe adds qty * count to crafted and puts the block in made', () => {
		const p = withStats({ oak_log: 5 });
		expect(applyCraft(p, planksRecipe, 'earn', () => {}, 3)).toMatchObject({ ok: true, kind: 'block' });
		expect(planksRecipe.output.kind === 'block' && planksRecipe.output.count).toBe(4);
		expect(p.stats).toMatchObject({ crafted: 12, made: ['oak_planks'], mined: 0, placed: 0 });
	});
	it('a second craft adds the count and does not add the name twice', () => {
		const p = withStats({ oak_log: 5 });
		applyCraft(p, planksRecipe, 'earn', () => {}, 1);
		applyCraft(p, planksRecipe, 'earn', () => {}, 2);
		expect(p.stats).toMatchObject({ crafted: 12, made: ['oak_planks'] });
	});
	it('a quantity that is not a whole number counts what craft() really made', () => {
		// Catches: counting the raw qty (2.7 or NaN) while craft() floors it (NaN makes 1).
		const a = withStats({ oak_log: 5 });
		applyCraft(a, planksRecipe, 'earn', () => {}, 2.7);
		expect(a.inventory.oak_planks).toBe(8);
		expect(a.stats!.crafted).toBe(8);
		const b = withStats({ oak_log: 5 });
		applyCraft(b, planksRecipe, 'earn', () => {}, Number.NaN);
		expect(b.inventory.oak_planks).toBe(4);
		expect(b.stats!.crafted).toBe(4);
	});
	it('a research card and a pickaxe bump nothing (Review Focus 1)', () => {
		const card = EARN_RESEARCH_RECIPES.find((r) => r.needs.length === 0)!;
		const a = withStats({});
		expect(applyCraft(a, card, 'earn', () => {})).toMatchObject({ ok: true, kind: 'research' });
		expect(a.stats).toEqual(emptyStats());
		const b = withStats(enough(woodRecipe));
		expect(applyCraft(b, woodRecipe, 'earn', () => {})).toMatchObject({ ok: true, kind: 'pickaxe' });
		expect(b.stats).toEqual(emptyStats());
	});
	it('a refused craft bumps nothing', () => {
		const p = withStats({ oak_log: 0 });
		expect(applyCraft(p, planksRecipe, 'earn', () => {})).toEqual({ ok: false });
		expect(p.stats).toEqual(emptyStats());
		const q = withStats({ oak_log: 2 });
		expect(applyCraft(q, planksRecipe, 'earn', () => {}, 3)).toEqual({ ok: false }); // above the maximum
		expect(q.stats).toEqual(emptyStats());
	});
	it('with no stats a craft adds no stats key (Review Focus 7)', () => {
		const p = withStats({ oak_log: 5 });
		p.stats = undefined;
		expect(applyCraft(p, planksRecipe, 'earn', () => {})).toMatchObject({ ok: true });
		expect(p.stats).toBeUndefined();
		const bare = player({ inventory: { oak_log: 5 } });
		applyCraft(bare, planksRecipe, 'earn', () => {});
		expect('stats' in bare).toBe(false);
	});
});
