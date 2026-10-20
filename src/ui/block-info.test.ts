import { describe, it, expect } from 'vitest';
import { blockInfo, blockInfoLines, firstAccepted, mainRecipeOf, missingText, whereText, type InfoCtx } from './block-info';
import { lintKidString } from './kid-strings';
import { earnCountedNames, EARN_NEVER_GENERATED } from '../data/earn/rule';
import { EARN_RECIPES } from '../data/earn/earn';
import { RECIPES } from '../data/recipes.data';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import { WHERE } from '../data/earn/where.data';

const NONE = new Set<string>();
const ctx = (inv: Record<string, number> = {}, research: ReadonlySet<string> = NONE): InfoCtx => ({ inv, tools: { owned: [0], equipped: 0 }, research });
const lines = (name: string, c: InfoCtx = ctx()) => blockInfoLines(blockInfo(name, c));

describe('blockInfo: what the info bubble says about a block (U2)', () => {
	it('granite: mined, no recipe, deep underground (from the where table)', () => {
		const i = blockInfo('granite', ctx());
		expect(i.source).toBe('mine');
		expect(i.craft).toBeUndefined();
		expect(i.where).toEqual({ kind: 'deep', rare: false, common: false });
		expect(WHERE['granite'].where).toBe('deep');
		expect(lines('granite')).toEqual(['You have none.', 'Mine it.', 'Deep underground.']);
	});

	it('stone: very common, so it says Easy to find and Dig down, never Deep underground (median depth 45 is true, and misleading)', () => {
		expect(WHERE['stone']).toEqual({ where: 'deep', rare: false, common: true });
		expect(blockInfo('stone', ctx()).where).toEqual({ kind: 'deep', rare: false, common: true });
		const l = lines('stone');
		expect(l.slice(0, 2)).toEqual(['You have none.', 'Mine it.']);
		expect(l[2]).toBe('Easy to find. Dig down.');
		expect(l.join(' ')).not.toMatch(/Deep underground|Under the ground|Rare/);
	});

	it('deepslate: common and deep, the same words as stone', () => {
		expect(lines('deepslate').slice(0, 3)).toEqual(['You have none.', 'Mine it.', 'Easy to find. Dig down.']);
	});

	it('whereText: a common surface block says only Easy to find; under and deep add Dig down; a common tree block is still From trees', () => {
		expect(whereText({ kind: 'surface', rare: false, common: true })).toBe('Easy to find.');
		expect(whereText({ kind: 'under', rare: false, common: true })).toBe('Easy to find. Dig down.');
		expect(whereText({ kind: 'deep', rare: false, common: true })).toBe('Easy to find. Dig down.');
		expect(whereText({ kind: 'trees', rare: false, common: true })).toBe('From trees.');
		expect(whereText({ kind: 'deep', rare: false, common: false })).toBe('Deep underground.');
		expect(whereText({ kind: 'deep', rare: true, common: false })).toBe('Deep underground. Rare.');
		expect(whereText({ kind: 'surface', rare: false, common: false })).toBe('Near the surface.');
	});

	it('every common block gives lines that pass the kid lint, and dirt, gravel and granite do not say Easy to find', () => {
		for (const [n, row] of Object.entries(WHERE)) if (row.common) for (const s of lines(n)) expect(lintKidString(s), `${n}: ${s}`).toEqual([]);
		for (const n of ['dirt', 'gravel', 'granite', 'tuff']) expect(lines(n).join(' '), n).not.toContain('Easy to find');
	});

	it('diorite and andesite say the same as granite', () => {
		expect(lines('diorite')).toEqual(['You have none.', 'Mine it.', 'Deep underground.']);
		expect(lines('andesite')).toEqual(['You have none.', 'Mine it.', 'Deep underground.']);
	});

	it('polished granite: made; locked until Shiny Stone is learned', () => {
		const i = blockInfo('polished_granite', ctx());
		expect(i.source).toBe('make');
		expect(i.craft).toMatchObject({ state: 'locked', recipeId: 'e_polished_granite', researchId: 'stone_polish', researchLabel: 'Shiny Stone' });
		expect(lines('polished_granite')).toEqual(['You have none.', 'Make it.', 'Learn Shiny Stone to make it.']);
	});

	it('polished granite after Shiny Stone: Missing lists the shortfall only', () => {
		const learned = new Set(['stone_cut', 'stone_polish']);
		expect(lines('polished_granite', ctx({}, learned))).toEqual(['You have none.', 'Make it.', 'Missing: 4 Granite.']);
		const i = blockInfo('polished_granite', ctx({ granite: 3 }, learned));
		expect(i.craft?.missing).toEqual([{ name: 'granite', label: 'Granite', have: 3, need: 4 }]);
		expect(blockInfoLines(i)).toEqual(['You have none.', 'Make it.', 'Missing: 1 Granite.']);
	});

	it('polished granite with the stock: ready', () => {
		const learned = new Set(['stone_cut', 'stone_polish']);
		const i = blockInfo('polished_granite', ctx({ granite: 4 }, learned));
		expect(i.craft?.state).toBe('ready');
		expect(i.craft?.missing).toEqual([]);
		expect(blockInfoLines(i)).toEqual(['You have none.', 'Make it.', 'You can make it now.']);
	});

	it('crafting table: made on the Start tab (no card), missing planks', () => {
		expect(lines('crafting_table')).toEqual(['You have none.', 'Make it.', 'Missing: 4 Oak Planks.']);
		expect(lines('crafting_table', ctx({ oak_planks: 4 }))[2]).toBe('You can make it now.');
		expect(blockInfo('crafting_table', ctx()).craft?.researchId).toBeUndefined();
	});

	it('cobblestone: a recipe from stone, and the data says it is not mined', () => {
		expect(WHERE['cobblestone']).toBeUndefined();
		expect(lines('cobblestone')).toEqual(['You have none.', 'Make it.', 'Missing: 1 Stone.']);
	});

	it('oak log: mined, from trees', () => {
		expect(lines('oak_log')).toEqual(['You have none.', 'Mine it.', 'From trees.']);
	});

	it('a rare tree block says Rare', () => {
		expect(WHERE['acacia_log'].rare).toBe(true);
		expect(lines('acacia_log')).toEqual(['You have none.', 'Mine it.', 'From trees. Rare.']);
	});

	it('the four blocks worldgen never writes point to the kind that exists', () => {
		const want: Record<string, string> = { redstone_ore: 'Deepslate Redstone Ore', diamond_ore: 'Deepslate Diamond Ore', deepslate_coal_ore: 'Coal Ore', deepslate_emerald_ore: 'Emerald Ore' };
		expect(Object.keys(want).sort()).toEqual([...EARN_NEVER_GENERATED].sort());
		for (const [name, kind] of Object.entries(want)) {
			expect(lines(name), name).toEqual(['You have none.', `You cannot find this one. Look for ${kind}.`]);
			expect(blockInfo(name, ctx()).source, name).toBe('none');
		}
	});

	it('deepslate diamond ore: mined, deep, not rare, not common', () => {
		expect(lines('deepslate_diamond_ore')).toEqual(['You have none.', 'Mine it.', 'Deep underground.']);
	});

	it('a rare deep ore still says Deep underground. Rare.', () => {
		expect(WHERE['deepslate_copper_ore']).toEqual({ where: 'deep', rare: true, common: false });
		expect(lines('deepslate_copper_ore')).toEqual(['You have none.', 'Mine it.', 'Deep underground. Rare.']);
	});

	it('a block that is both mined and made says so (red sand)', () => {
		const i = blockInfo('red_sand', ctx());
		expect(i.source).toBe('both');
		expect(lines('red_sand').slice(0, 3)).toEqual(['You have none.', 'Mine it or make it.', 'Near the surface.']);
		expect(i.craft).toBeDefined();
	});

	it('water and lava are free', () => {
		expect(lines('water')).toEqual(['Free: place it any time.']);
		expect(lines('lava')).toEqual(['Free: place it any time.']);
	});

	it('the count line: You have 5. and You have none. (a zero key too)', () => {
		expect(lines('dirt', ctx({ dirt: 5 }))[0]).toBe('You have 5.');
		expect(lines('dirt', ctx({ dirt: 0 }))[0]).toBe('You have none.');
		expect(lines('dirt', ctx())[0]).toBe('You have none.');
		expect(blockInfo('dirt', ctx({ dirt: 12 })).count).toBe(12);
		expect(lines('dirt', ctx({ dirt: 12 }))[0]).toBe('You have 12.');
		expect(lines('dirt', ctx({ dirt: 1 }))[0]).toBe('You have 1.');
	});

	it('Missing leaves out a need that is met (only the shortfall)', () => {
		expect(lines('tnt', ctx({ sand: 5 }))[2]).toBe('Missing: 4 Coal Ore.');
		expect(lines('tnt', ctx({ sand: 2, coal_ore: 1 }))[2]).toBe('Missing: 3 Sand, 3 Coal Ore.');
		expect(lines('tnt', ctx({ sand: 5, deepslate_coal_ore: 4 }))[2]).toBe('You can make it now.');
	});

	it('mainRecipeOf: the main earn recipe or an old core recipe, never a backup row', () => {
		expect(mainRecipeOf('polished_granite')?.id).toBe('e_polished_granite');
		expect(mainRecipeOf('tnt')?.id).toBe('tnt');
		expect(mainRecipeOf('red_sand')).toBeUndefined(); // only a backup row exists
		expect(mainRecipeOf('granite')).toBeUndefined();
	});

	it('tnt (an old core recipe): made; missing sand and coal', () => {
		const i = blockInfo('tnt', ctx());
		expect(i.source).toBe('make');
		expect(i.craft?.recipeId).toBe('tnt');
		expect(lines('tnt')).toEqual(['You have none.', 'Make it.', 'Missing: 5 Sand, 4 Coal Ore.']);
	});

	it('a block that is not counted and not free gives no lines (a bar slot, a pack block, bedrock)', () => {
		expect(blockInfo('bedrock', ctx()).kind).toBe('other');
		expect(lines('bedrock')).toEqual([]);
		expect(lines('no_such_block')).toEqual([]);
	});

	it('the missing list names the first accepted block, and never a block worldgen does not write when another is accepted', () => {
		expect(firstAccepted(['redstone_ore', 'deepslate_redstone_ore'])).toBe('deepslate_redstone_ore');
		expect(firstAccepted(['oak_planks', 'birch_planks'])).toBe('oak_planks');
		expect(firstAccepted(['diamond_ore'])).toBe('diamond_ore');
		for (const r of [...EARN_RECIPES, ...RECIPES]) {
			if (r.output.kind !== 'block') continue;
			for (const n of r.needs) {
				const first = firstAccepted(n.anyOf);
				if (n.anyOf.some((x) => !EARN_NEVER_GENERATED.includes(x))) expect(EARN_NEVER_GENERATED.includes(first), `${r.id}: ${n.anyOf.join(',')}`).toBe(false);
			}
		}
	});

	it('a long Missing list keeps what fits in 12 words and ends with "and more"', () => {
		// e_crafter needs 4 iron ore, 3 redstone ore, a crafting table and a dropper: 13 words with the labels, so the list is cut.
		const l = lines('crafter', ctx({}, new Set(['work_machine'])));
		expect(l[2]).toBe('Missing: 4 Iron Ore, 3 Deepslate Redstone Ore, and more.');
		expect(lintKidString(l[2])).toEqual([]);
		// the full list is still in the model
		expect(blockInfo('crafter', ctx({}, new Set(['work_machine']))).craft?.missing.map((m) => m.name)).toEqual(['iron_ore', 'deepslate_redstone_ore', 'crafting_table', 'dropper']);
		// a list that fits is not cut
		expect(missingText([{ name: 'a', label: 'Granite', have: 0, need: 3 }, { name: 'b', label: 'Sand', have: 0, need: 2 }])).toBe('Missing: 3 Granite, 2 Sand.');
	});

	it('EVERY counted block gives lines that pass the kid lint, and at least one source line', () => {
		const sources = new Set(['Mine it.', 'Make it.', 'Mine it or make it.']);
		for (const name of earnCountedNames()) {
			const l = lines(name);
			expect(l.length, name).toBeGreaterThanOrEqual(2);
			for (const s of l) expect(lintKidString(s), `${name}: ${s}`).toEqual([]);
			const hasSource = l.some((s) => sources.has(s) || s.startsWith('You cannot find this one.'));
			expect(hasSource, `${name}: ${l.join(' | ')}`).toBe(true);
		}
	});

	it('every state of every recipe passes the kid lint (locked, short, ready)', () => {
		const everything = new Set(['stone_cut', 'stone_polish']);
		for (const r of EARN_RECIPES) {
			if (r.output.kind !== 'block') continue;
			const name = r.output.name;
			const stocked: Record<string, number> = {};
			for (const n of r.needs) stocked[n.anyOf[0]] = n.count;
			for (const c of [ctx(), ctx({}, new Set(r.requires ?? [])), ctx(stocked, new Set(r.requires ?? [])), ctx(stocked, everything)]) for (const s of lines(name, c)) expect(lintKidString(s), `${name}: ${s}`).toEqual([]);
		}
	});

	it('the label comes from the catalog', () => {
		expect(blockInfo('polished_granite', ctx()).label).toBe(BLOCK_BY_NAME['polished_granite'].label);
	});
});
