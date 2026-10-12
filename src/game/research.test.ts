import { describe, it, expect, vi } from 'vitest';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';
import type { Inventory, PlayerTools } from '../data/crafting.data';
import type { Recipe } from '../data/recipes.data';
import { ACTIVE_PACKS, packByName, packRecipes } from '../mods/registry';
import { fixturePack } from '../mods/pack-fixture';
import { canCraft, craft, craftState, missingResearch } from './crafting';
import { applyCraft } from './craft-apply';
import { learnedToast, researchDef, researchLabel, researchLevel, researchTab, researchTabOf } from './research';
import { CORE_RESEARCH_RECIPES } from '../data/research.data';
import { Player } from './player';
import { playerSave, resolvePlayerExtras } from './player-extras';
import type { PlayerSave } from '../persistence/adapter';

// Mod system spec §5: research is player.research, never an inventory block.
const recipes = packRecipes(ACTIVE_PACKS);
const R = (id: string): Recipe => recipes.find((r) => r.id === id)!;
const research = R('probe_research'), shooter = R('probe_shooter'), mine = R('probe_mine');
const hand: PlayerTools = { owned: [0], equipped: 0 };
const OWNED = new Set(['probe_research']);
const NONE = new Set<string>();
/** Exactly enough for a recipe, every ingredient on its first name. */
function enough(r: Recipe, extra = 0): Inventory {
	const inv: Inventory = {};
	for (const n of r.needs) inv[n.anyOf[0]] = (inv[n.anyOf[0]] ?? 0) + n.count + extra;
	return inv;
}

describe('the test pack\'s recipes (what the rest of this file leans on)', () => {
	it('probe_research is a research recipe on probe:research; the shooter and the mine need it', () => {
		expect(research.output).toEqual({ kind: 'research', id: 'probe_research' });
		expect(research.tab).toBe(researchTab(packByName('probe')));
		expect(shooter.requires).toEqual(['probe_research']);
		expect(mine.requires).toEqual(['probe_research']);
	});
});

describe('canCraft with research (spec §5)', () => {
	it('a research with its ingredients can be learned once; owned, short and (when it requires another) locked are refused', () => {
		// Catches a research that can be bought twice (the ingredients are burned for nothing), a short count that passes, and a ladder step taken out of order.
		expect(canCraft(research, enough(research), hand, 0, NONE)).toBe(true);
		expect(canCraft(research, enough(research), hand, 0, OWNED)).toBe(false);
		expect(canCraft(research, { dirt: 3 }, hand, 0, NONE)).toBe(false);
		const step2: Recipe = { id: 'r2', output: { kind: 'research', id: 'r2' }, needs: [{ anyOf: ['dirt'], count: 1 }], tab: 'probe:research', requires: ['probe_research'] };
		expect(canCraft(step2, { dirt: 1 }, hand, 0, NONE)).toBe(false);
		expect(canCraft(step2, { dirt: 1 }, hand, 0, OWNED)).toBe(true);
	});

	it('a recipe with `requires` is refused until every required research is owned, even with every ingredient', () => {
		// Catches a gate that checks the ingredients only: the shooter would be craftable on day one.
		const inv = enough(shooter);
		expect(canCraft(shooter, inv, hand, 0, NONE)).toBe(false);
		expect(canCraft(shooter, inv, hand, 0, OWNED)).toBe(true);
		expect(canCraft(shooter, { ...inv, probe_ingredient: 7 }, hand, 0, OWNED)).toBe(false); // owned but short by one
	});

	it('without a research argument a gated recipe is locked (a caller that does not know research cannot bypass the gate)', () => {
		expect(canCraft(shooter, enough(shooter), hand)).toBe(false);
	});

	it('core recipes are unaffected by research (no `requires`)', () => {
		const wood: Recipe = { id: 'wood_pickaxe', output: { kind: 'pickaxe', tier: 1 }, needs: [{ anyOf: ['oak_log'], count: 8 }], tab: 'pickaxes' };
		expect(canCraft(wood, { oak_log: 8 }, hand)).toBe(true);
		expect(canCraft(wood, { oak_log: 8 }, hand, 0, OWNED)).toBe(true);
	});

	it('missingResearch lists the unmet `requires` in order, so the first one is what the card shows', () => {
		const two: Recipe = { ...shooter, requires: ['a', 'b', 'c'] };
		expect(missingResearch(two, new Set(['b']))).toEqual(['a', 'c']);
		expect(missingResearch(two, new Set(['a', 'b', 'c']))).toEqual([]);
		expect(missingResearch(R('probe_research'), NONE)).toEqual([]);
	});

	it('craftState: owned beats locked beats short beats ready', () => {
		expect(craftState(research, enough(research), hand, NONE)).toBe('ready');
		expect(craftState(research, {}, hand, NONE)).toBe('short');
		expect(craftState(research, enough(research), hand, OWNED)).toBe('owned');
		expect(craftState(shooter, enough(shooter), hand, NONE)).toBe('locked');
		expect(craftState(shooter, {}, hand, NONE)).toBe('locked');
		expect(craftState(shooter, enough(shooter), hand, OWNED)).toBe('ready');
		expect(craftState(shooter, {}, hand, OWNED)).toBe('short');
		const wood: Recipe = { id: 'w', output: { kind: 'pickaxe', tier: 1 }, needs: [], tab: 'pickaxes' };
		expect(craftState(wood, {}, { owned: [0, 1], equipped: 1 }, NONE)).toBe('owned');
	});
});

describe('craft with research (spec §5)', () => {
	it('learning spends the ingredients, adds the id, and writes no inventory key for it', () => {
		// Catches research stored as a count ("probe_research": 1) and ingredients that are not spent.
		const inv = { dirt: 6, stone: 2 };
		const out = craft(research, inv, hand, 0, NONE);
		expect(out.inv).toEqual({ dirt: 2, stone: 2 });
		expect([...out.research!]).toEqual(['probe_research']);
		expect(out.tools).toBe(hand);
		expect(Object.keys(out.inv).some((k) => k.includes('research'))).toBe(false);
		expect(inv).toEqual({ dirt: 6, stone: 2 }); // pure
		expect(NONE.size).toBe(0);
	});

	it('keeps the research already owned; a refused craft returns its inputs unchanged', () => {
		const out = craft(research, enough(research), hand, 0, new Set(['x']));
		expect([...out.research!].sort()).toEqual(['probe_research', 'x']);
		const inv = { dirt: 1 };
		expect(craft(research, inv, hand, 0, NONE)).toEqual({ inv, tools: hand });
		expect(craft(research, enough(research), hand, 0, OWNED)).toEqual({ inv: enough(research), tools: hand });
		expect(craft(shooter, enough(shooter), hand, 0, NONE).inv).toEqual(enough(shooter)); // locked
	});

	it('a gated block recipe makes the block once the research is owned', () => {
		const out = craft(shooter, enough(shooter, 1), hand, 0, OWNED);
		expect(out.inv).toEqual({ probe_ingredient: 1, dirt: 1, probe_shooter: 1 });
		expect(out.research).toBeUndefined();
	});
});

describe('applyCraft with a research recipe (spec §5)', () => {
	type P = { inventory: Inventory; tools: PlayerTools; hotbar: number[]; selected: number; research: Set<string> };
	const player = (inventory: Inventory): P => ({ inventory, tools: { owned: [0], equipped: 0 }, hotbar: [3, 4, AIR, AIR, AIR, AIR, AIR, AIR, AIR], selected: 1, research: new Set() });

	it('returns the research outcome, adds the id to the player, never touches the bar, marks the save dirty once', () => {
		// Catches the research routed through the block path (a BLOCK_BY_NAME lookup that throws) and a bar that changes.
		const p = player({ ...enough(research), stone: 4 });
		const dirty = vi.fn();
		const bar = [...p.hotbar];
		const out = applyCraft(p, research, true, dirty);
		expect(out).toEqual({ ok: true, kind: 'research', id: 'probe_research', label: 'Probe Research' });
		expect([...p.research]).toEqual(['probe_research']);
		expect(p.hotbar).toEqual(bar);
		expect(p.inventory).toEqual({ dirt: 0, stone: 4 });
		expect(dirty).toHaveBeenCalledTimes(1);
	});

	it('an owned research is refused and changes nothing', () => {
		const p = player(enough(research));
		p.research.add('probe_research');
		const dirty = vi.fn();
		expect(applyCraft(p, research, true, dirty)).toEqual({ ok: false });
		expect(p.inventory).toEqual(enough(research));
		expect(dirty).not.toHaveBeenCalled();
	});

	it('a gated block is refused while locked and crafted after the research; the block lands on the bar like any crafted block', () => {
		const p = player(enough(shooter));
		expect(applyCraft(p, shooter, true, () => {})).toEqual({ ok: false });
		p.research.add('probe_research');
		const out = applyCraft(p, shooter, true, () => {});
		expect(out).toEqual({ ok: true, kind: 'block', slot: 2 });
		expect(p.hotbar[2]).toBe(BLOCK_BY_NAME['probe_shooter'].id);
		expect(p.inventory.probe_shooter).toBe(1);
	});

	it('a player object with no `research` field (an old caller) still learns: the set is created', () => {
		const p = { inventory: enough(research), tools: { owned: [0], equipped: 0 }, hotbar: [AIR], selected: 0 } as unknown as P;
		expect(applyCraft(p, research, true, () => {})).toMatchObject({ ok: true, kind: 'research' });
		expect([...p.research]).toEqual(['probe_research']);
	});
});

describe('research lookups and researchLevel (spec §5)', () => {
	it('the label and definition come from the compiled packs; an unknown id falls back to the id', () => {
		expect(researchLabel('probe_research')).toBe('Probe Research');
		expect(researchDef('probe_research')?.def.tier).toBe(1);
		expect(researchDef('probe_research')?.pack?.name).toBe('probe');
		expect(researchDef('nope')).toBeUndefined();
		expect(researchLabel('nope')).toBe('nope');
		expect(researchDef('constructor')).toBeUndefined();
	});

	it('the toast when a research is learned is the pack\'s learnedText, else "You learned <label>!"', () => {
		// The probe pack has a learnedText, and so does the siege: the new blocks, in the pack's words. An id no pack has reads "You learned …!".
		expect(researchDef('probe_research')?.def.learnedText).toBe('New: Probe Shooter!');
		expect(learnedToast('probe_research')).toBe('New: Probe Shooter!');
		expect(researchDef('siege_shooters')?.def.learnedText).toBe('New: Pebble Shooter, Berry Turret, Pop Mine!');
		expect(learnedToast('siege_shooters')).toBe('New: Pebble Shooter, Berry Turret, Pop Mine!');
		expect(learnedToast('siege_cannons')).toBe('New: Arc Cannon!');
		expect(learnedToast('nope')).toBe('You learned nope!');
	});

	it('researchLevel is the highest tier owned among the given definitions, 0 when none, tiers need not be consecutive', () => {
		const defs = fixturePack({ research: [
			{ id: 'a', label: 'A', tier: 1, needs: [] }, { id: 'b', label: 'B', tier: 4, needs: [], requires: ['a'] }, { id: 'c', label: 'C', tier: 2, needs: [] },
		] }).research;
		expect(researchLevel(new Set(), defs)).toBe(0);
		expect(researchLevel(new Set(['a']), defs)).toBe(1);
		expect(researchLevel(new Set(['c']), defs)).toBe(2);
		expect(researchLevel(new Set(['a', 'b', 'c']), defs)).toBe(4);
		expect(researchLevel(new Set(['zzz', 'b']), defs)).toBe(4);
		expect(researchLevel(new Set(['a']), [])).toBe(0);
		// Another pack's research of a higher tier does not count for this pack.
		expect(researchLevel(new Set(['other_pack_research']), defs)).toBe(0);
	});
});

describe('Player.research and Player.treasure (spec §5, §8)', () => {
	it('a new player has no research and a treasure of undefined ("never granted")', () => {
		const p = new Player([0, 70, 0]);
		expect(p.research).toBeInstanceOf(Set);
		expect(p.research.size).toBe(0);
		expect(p.treasure).toBeUndefined();
		expect(new Player([0, 70, 0]).research).not.toBe(p.research);
	});
});

describe('research and treasure in the player save (spec §5, §6)', () => {
	const BASE: PlayerSave = { x: 0, y: 60, z: 0, yaw: 0, pitch: 0, hotbar: [1], selected: 0 };
	const junk = (extra: Record<string, unknown>): PlayerSave => ({ ...BASE, ...extra }) as unknown as PlayerSave;

	it('a save with neither field resolves with neither key, and a player with neither saves neither key', () => {
		// Catches the omit rule: a world that never had a pack must write a byte-identical player.
		const r = resolvePlayerExtras(BASE, undefined);
		expect('research' in r).toBe(false);
		expect('treasure' in r).toBe(false);
		const snap = playerSave(new Player([0, 70, 0]), 0, 0);
		expect('research' in snap).toBe(false);
		expect('treasure' in snap).toBe(false);
		expect(Object.keys(snap).sort()).toEqual(['hotbar', 'inventory', 'pitch', 'selected', 'tools', 'x', 'y', 'yaw', 'z']);
	});

	it('keeps strings only, de-duplicated, each at most 64 characters, at most 512, and unknown ids too', () => {
		// Catches a filter against the compiled packs: a pack removed from the build would lose its research (spec A4: unknown ids are kept).
		const long = 'x'.repeat(65), ok = 'y'.repeat(64);
		const many = Array.from({ length: 600 }, (_, i) => `r${i}`);
		expect(resolvePlayerExtras(junk({ research: ['probe_research', 'removed_pack_research', 'probe_research', 7, null, long, ok, '', { a: 1 }] }), false).research)
			.toEqual(['probe_research', 'removed_pack_research', ok]);
		const capped = resolvePlayerExtras(junk({ research: many }), false).research!;
		expect(capped).toHaveLength(512);
		expect(capped[0]).toBe('r0');
		expect(capped[511]).toBe('r511');
		for (const research of ['probe_research', 7, null, { a: 1 }]) expect(resolvePlayerExtras(junk({ research }), false).research, String(research)).toBeUndefined();
	});

	it('an unknown research id survives load → save', () => {
		const loaded = resolvePlayerExtras(junk({ research: ['probe_research', 'gone_pack_research'] }), false);
		const p = new Player([0, 70, 0]);
		p.research = new Set(loaded.research);
		expect(playerSave(p, 0, 0).research).toEqual(['probe_research', 'gone_pack_research']);
	});

	it('research that was learned is saved as a copy (the live set keeps changing while a save is in flight)', () => {
		const p = new Player([0, 70, 0]);
		p.research.add('a');
		const snap = playerSave(p, 0, 0);
		p.research.add('b');
		expect(snap.research).toEqual(['a']);
	});

	it('treasure: integers xyz or null are kept (null = granted, not placed); anything else resolves to undefined', () => {
		// Catches `treasure || undefined` (null would become "never granted" and the grant would repeat) and floats from a corrupt save.
		expect(resolvePlayerExtras(junk({ treasure: null }), false).treasure).toBeNull();
		expect('treasure' in resolvePlayerExtras(junk({ treasure: null }), false)).toBe(true);
		expect(resolvePlayerExtras(junk({ treasure: { x: 1, y: 2, z: -3 } }), false).treasure).toEqual({ x: 1, y: 2, z: -3 });
		for (const treasure of [undefined, 0, 'a', [1, 2, 3], {}, { x: 1, y: 2 }, { x: 1.5, y: 2, z: 3 }, { x: 1, y: 'a', z: 3 }, { x: NaN, y: 2, z: 3 }, { x: 1, y: 2, z: Infinity }]) {
			expect(resolvePlayerExtras(junk({ treasure }), false).treasure, JSON.stringify(treasure)).toBeUndefined();
		}
	});

	it('the resolved treasure is a copy with exactly x, y, z', () => {
		const raw = { x: 1, y: 2, z: 3, extra: 'no' };
		const t = resolvePlayerExtras(junk({ treasure: raw }), false).treasure!;
		expect(t).toEqual({ x: 1, y: 2, z: 3 });
		expect(t).not.toBe(raw);
	});

	it('treasure null is saved as null, a position as a copy, undefined is not saved', () => {
		// Catches a snapshot that drops null: "granted, not placed" would turn into "never granted" and the block would be granted again.
		const p = new Player([0, 70, 0]);
		p.treasure = null;
		expect(playerSave(p, 0, 0).treasure).toBeNull();
		expect('treasure' in playerSave(p, 0, 0)).toBe(true);
		p.treasure = { x: 4, y: 5, z: 6 };
		const snap = playerSave(p, 0, 0);
		expect(snap.treasure).toEqual({ x: 4, y: 5, z: 6 });
		expect(snap.treasure).not.toBe(p.treasure);
		p.treasure = undefined;
		expect('treasure' in playerSave(p, 0, 0)).toBe(false);
	});
});

describe('core research (the Build tab): a mechanic of the game, not of a pack', () => {
	const recipe = (id: string) => CORE_RESEARCH_RECIPES.find((r) => r.id === id)!;
	const player = (inventory: Record<string, number>, research: string[] = []) => ({
		inventory, tools: { owned: [0], equipped: 0 }, hotbar: [0], selected: 0, research: new Set(research),
	});

	it('is found by researchDef with no pack, filed on the Build tab, and its toast is its own text', () => {
		const found = researchDef('shape_2x4');
		expect(found?.pack).toBeNull();
		expect(found?.def.tier).toBe(1);
		expect(researchTabOf(found!)).toBe('build');
		expect(researchLabel('shape_4x4')).toBe('Wide Placing 4x4');
		expect(learnedToast('shape_2x4')).toBe('New: place 2x4 blocks! Press T.');
	});

	it('is learned by the Craft button like any research: the ingredients go, the id joins player.research', () => {
		const p = player({ stone: 30, copper_ore: 5 });
		const out = applyCraft(p, recipe('shape_2x4'), true, () => undefined);
		expect(out).toMatchObject({ ok: true, kind: 'research', id: 'shape_2x4' });
		expect(p.research.has('shape_2x4')).toBe(true);
		expect(p.inventory['stone']).toBe(6);
		expect(p.inventory['copper_ore']).toBe(1);
	});

	it('the next shape stays locked until the one before it is learned, even with every ingredient', () => {
		const rich = { stone: 999, iron_ore: 99, copper_ore: 99, gold_ore: 99, diamond_ore: 99 };
		const locked = player({ ...rich });
		expect(applyCraft(locked, recipe('shape_4x4'), true, () => undefined)).toEqual({ ok: false });
		expect(locked.research.size).toBe(0);
		const opened = player({ ...rich }, ['shape_2x4']);
		expect(applyCraft(opened, recipe('shape_4x4'), true, () => undefined)).toMatchObject({ ok: true });
	});

	it('is refused when an ingredient is short, and learned only once', () => {
		const p = player({ stone: 30, copper_ore: 3 });
		expect(applyCraft(p, recipe('shape_2x4'), true, () => undefined)).toEqual({ ok: false });
		const q = player({ stone: 99, copper_ore: 99 }, ['shape_2x4']);
		expect(applyCraft(q, recipe('shape_2x4'), true, () => undefined)).toEqual({ ok: false });
	});
});
