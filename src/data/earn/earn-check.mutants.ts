import type { EarnDesign, EarnWorldInput } from './earn-check';
import type { EarnAchievementRow, EarnQuestRow, EarnRecipeRow, EarnResearchRow } from './types';

type Ingredient = { anyOf: string[]; count: number };
export type Mutant = { name: string; expect: string; edit: (d: EarnDesign, w: EarnWorldInput) => void };

const one = (b: string, count: number): Ingredient => ({ anyOf: [b], count });
const any = (list: string[], count: number): Ingredient => ({ anyOf: list, count });
const CT = one('crafting_table', 1);
const have = (anyNames: string[], n: number) => ({ kind: 'have' as const, any: anyNames, n });

const rec = (d: EarnDesign, out: string): EarnRecipeRow => d.recipes.find((r) => r.out === out && !r.alt)!;
const node = (d: EarnDesign, id: string): EarnResearchRow => d.research.find((n) => n.id === id)!;
const quest = (d: EarnDesign, id: string): EarnQuestRow => d.quests.find((q) => q.id === id)!;
const ach = (d: EarnDesign, f: (a: EarnAchievementRow) => boolean): EarnAchievementRow => d.achievements.find(f)!;
const row = (out: string, count: number, needs: Ingredient[], research: string | null, alt = false): EarnRecipeRow => ({ id: `zz_${out}_${d_count++}`, out, count, needs, research, branch: 'stone', ...(alt ? { alt: true as const } : {}) });
let d_count = 0;

export const MUTANTS: Mutant[] = [
	{ name: 'recipe output count 0', expect: 'output count', edit: (d) => { rec(d, 'lamp').count = 0; } },
	{ name: 'ingredient count 0', expect: 'need count 0', edit: (d) => { rec(d, 'stone_bricks').needs[0].count = 0; } },
	{ name: 'recipe with no needs (free block)', expect: 'needs is empty', edit: (d) => { rec(d, 'crafting_table').needs = []; } },
	{ name: 'treasure block as ingredient', expect: 'can never be an ingredient', edit: (d) => { rec(d, 'lamp').needs[1] = one('treasure_block', 1); } },
	{ name: 'backup recipe makes a stone loop', expect: 'free copy loop', edit: (d) => { d.recipes.push(row('stone', 2, [one('cobblestone', 1)], null, true)); } },
	{ name: 'missing recipe', expect: 'no recipe for', edit: (d) => { d.recipes = d.recipes.filter((r) => r.out !== 'lodestone'); } },
	{ name: 'two main recipes for one block', expect: 'more than one primary', edit: (d) => { d.recipes.push(row('cobblestone', 3, [one('stone', 1)], null)); } },
	{ name: 'ingredient is a retired block', expect: 'is not a block', edit: (d) => { rec(d, 'bricks').needs[0] = one('retired_5', 4); } },
	{ name: 'recipe cycle', expect: 'recipe cycle', edit: (d) => { rec(d, 'quartz_block').needs = [one('quartz_bricks', 1)]; } },
	{ name: 'study block needs a later research (loom needs wool)', expect: 'is not makeable from its', edit: (d) => { rec(d, 'loom').needs[1] = one('white_wool', 2); } },
	{ name: 'unknown research id on a recipe', expect: 'unknown research', edit: (d) => { d.recipes.find((r) => r.research === 'ocean_dead')!.research = 'ocean_deadx'; } },
	{ name: 'research cost count 0', expect: 'need count 0', edit: (d) => { node(d, 'stone_polish').needs.find((n) => n.anyOf[0] === 'granite')!.count = 0; } },
	{ name: 'research that unlocks nothing', expect: 'unlocks no recipe', edit: (d) => { d.research.unshift({ id: 'zz_test', label: 'Zz', branch: 'wood', requires: ['wood_strip'], needs: [CT], icon: 'oak_log', line: 'x' }); } },
	{ name: 'research cycle', expect: 'research cycle', edit: (d) => { const n = node(d, 'wood_strip'); n.requires = ['wood_bark']; n.needs = [CT]; } },
	{ name: 'research cost from a later card', expect: 'is not makeable from its ancestors', edit: (d) => { node(d, 'stone_kiln').needs[2] = one('obsidian', 1); } },
	{ name: 'sticker for plain diamond only', expect: 'can be had', edit: (d) => { ach(d, (a) => a.line === 'Mine your first diamond.').rule = { kind: 'collect', blocks: ['diamond_ore'] }; } },
	{ name: 'sticker rule kind typo', expect: 'unknown rule kind', edit: (d) => { (ach(d, (a) => a.rule.kind === 'pickaxe').rule as { kind: string }).kind = 'pickax'; } },
	{ name: 'pickaxe tier 9', expect: 'pickaxe tier 9', edit: (d) => { (ach(d, (a) => a.rule.kind === 'pickaxe').rule as { tier: number }).tier = 9; } },
	{ name: 'scholar n too big', expect: 'scholar n 99', edit: (d) => { (ach(d, (a) => a.rule.kind === 'scholar' && a.rule.n === 25).rule as { n: number }).n = 99; } },
	{ name: 'counter stat typo', expect: 'counter placd', edit: (d) => { (ach(d, (a) => a.rule.kind === 'counter' && a.rule.stat === 'placed').rule as { stat: string }).stat = 'placd'; } },
	{ name: 'variety larger than the catalog', expect: 'variety 4000', edit: (d) => { (ach(d, (a) => a.rule.kind === 'variety' && a.rule.n === 300).rule as { n: number }).n = 4000; } },
	{ name: 'quest have n 0', expect: 'have n 0', edit: (d) => { (quest(d, 'ob_bench').goal[0] as { n: number }).n = 0; } },
	{ name: 'quest after an unknown id', expect: 'unknown after', edit: (d) => { quest(d, 'wood_wood_graft_learn').after = ['ob_glassx']; } },
	{ name: 'quest cycle', expect: 'quest cycle', edit: (d) => { quest(d, 'ob_dig').after = ['ob_glass']; } },
	{ name: 'chain starts before its research is learned', expect: 'are not learned before it', edit: (d) => { quest(d, 'nether_nether_forge_learn').after = ['ob_glass']; } },
	{ name: 'make quest for a mined block', expect: 'is not crafted', edit: (d) => { (quest(d, 'wood_make').goal[0] as { block: string }).block = 'stone'; } },
	{ name: 'color chain stops before Color Mixing', expect: 'is not makeable with the research', edit: (d) => { d.quests = d.quests.filter((q) => q.id !== 'color_color_mix_learn'); quest(d, 'color_make').after = ['color_color_weave_learn']; } },
	{ name: 'quest goal kind typo', expect: 'unknown goal kind', edit: (d) => { (quest(d, 'wood_make').goal[0] as { kind: string }).kind = 'mdae'; } },
	// ---- added after the second review
	{ name: 'backup recipe loops through an any-of need', expect: 'free copy loop', edit: (d) => { d.recipes.push(row('stone', 2, [any(['cobblestone', 'cobbled_deepslate'], 1)], null, true)); } },
	{ name: 'first-hour quest needs pickaxe tier 7', expect: 'first-hour pickaxe tier', edit: (d) => { (quest(d, 'ob_stone_pick').goal[0] as { tier: number }).tier = 7; } },
	{ name: 'worldgen starts to write plain redstone ore (pinned list drifts)', expect: 'never-written list changed', edit: (_d, w) => { (w.generated as Set<string>).add('redstone_ore'); } },
	{ name: 'a fourth free root card', expect: 'free root cards changed', edit: (d) => { const n = node(d, 'ice_work'); n.requires = []; n.needs = []; } },
	{ name: 'a quest already true at birth (start kit holds 16 logs)', expect: 'already true at birth', edit: (d) => { quest(d, 'ob_bench').goal = [have(['oak_log'], 8)]; } },
	{ name: 'a learn quest for a free root card', expect: 'free root card', edit: (d) => {
		d.quests.push({ id: 'stone_stone_cut_learn', label: 'Learn Stone Cutting', icon: 'stone_bricks', group: 'stone', after: ['ob_glass'], goal: [{ kind: 'learn', research: 'stone_cut' }], card: 'stone_cut', line: 'x', release: 'R1' });
		quest(d, 'stone_stone_polish_learn').after = ['stone_stone_cut_learn'];
	} },
	{ name: 'a quest card that does not match its learn goal', expect: 'does not match its learn goal', edit: (d) => { quest(d, 'wood_wood_graft_learn').card = 'stone_cut'; } },
	{ name: 'a paid card that unlocks only a backup recipe', expect: 'unlocks no recipe', edit: (d) => {
		d.research.unshift({ id: 'zz_alt', label: 'Zz', branch: 'wood', requires: ['wood_strip'], needs: [CT], icon: 'oak_log', line: 'x' });
		d.recipes.push(row('gravel', 2, [one('sand', 1)], 'zz_alt', true));
	} },
	{ name: 'a made sticker for a mined block', expect: 'is not crafted', edit: (d) => { (ach(d, (a) => a.rule.kind === 'made' && a.rule.block === 'glass').rule as { block: string }).block = 'stone'; } },
	{ name: 'a sticker group of two never-written names', expect: 'can be had', edit: (d) => { ach(d, (a) => a.line === 'Mine your first diamond.').rule = { kind: 'collect', blocks: [['diamond_ore', 'redstone_ore']] }; } },
	{ name: 'the board opens a chain that does not exist', expect: 'no chain called ghost', edit: (d) => { d.openOrder = ['ghost', ...d.openOrder]; } },
	// ---- added after the third check
	{ name: 'an R1 quest waits for an R2 make quest (the board stalls)', expect: 'would stall in R1', edit: (d) => { quest(d, 'color_color_weave_learn').after = ['work_make']; } },
	{ name: 'the start kit shrinks to 8 logs', expect: 'start kit holds', edit: (d) => { d.birthKit.oak_log = 8; } },
	{ name: 'an any-of goal the kit meets only as a sum', expect: 'already true at birth', edit: (d) => { quest(d, 'ob_planks').goal = [have(['oak_log', 'coal_ore'], 18)]; } },
	{ name: 'a first-hour sticker goes back to a held key', expect: 'not made', edit: (d) => { ach(d, (a) => a.rule.kind === 'made' && a.rule.block === 'glass').rule = { kind: 'collect', blocks: ['glass'] }; } },
	{ name: 'a make quest is tagged R1', expect: 'uses a counter goal but is tagged', edit: (d) => { quest(d, 'wood_make').release = 'R1'; } },
	{ name: 'the board opens Wood before Stone', expect: 'OPEN_ORDER changed', edit: (d) => { d.openOrder = ['wood', 'stone', ...d.openOrder.slice(2)]; } },
	{ name: 'the board drops the Metal chain', expect: 'OPEN_ORDER changed', edit: (d) => { d.openOrder = d.openOrder.filter((c) => c !== 'metal'); } },
	{ name: 'the board lists a chain twice', expect: 'OPEN_ORDER changed', edit: (d) => { d.openOrder = [...d.openOrder.slice(0, -1), 'ice', 'metal']; } },
	{ name: 'two research cards with one id', expect: 'duplicate research ids', edit: (d) => { d.research.unshift({ id: 'stone_cut', label: 'Dup', branch: 'stone', requires: [], needs: [], icon: 'stone', line: 'x' }); } },
	{ name: 'a backup loop through an any-of in a middle step', expect: 'any-of step', edit: (d) => { rec(d, 'cobblestone').needs = [any(['stone', 'deepslate'], 1)]; d.recipes.push(row('stone', 2, [one('cobblestone', 1)], null, true)); } },
	{ name: 'a first-hour goal for a deep ore', expect: 'cannot reach', edit: (d) => { quest(d, 'ob_dig').goal = [have(['deepslate_diamond_ore'], 10)]; } },
	// ---- added at the second gate of the plan: faults that passed the old checker too
	{ name: 'a typo in the start kit (a name that is not a block)', expect: 'start kit names', edit: (d) => { delete d.birthKit.coal_ore; d.birthKit.coal_orr = 2; } },
	{ name: 'a research need of 9999', expect: 'is above 64', edit: (d) => { node(d, 'stone_polish').needs[1].count = 9999; } },
	{ name: 'a recipe output of 65', expect: 'output count 65 is above 64', edit: (d) => { rec(d, 'lamp').count = 65; } },
	{ name: 'a mined goal of a billion', expect: 'is above 1000000', edit: (d) => { (quest(d, 'big_dig').goal[0] as { n: number }).n = 1e9; } },
	{ name: 'a recipe on a branch that does not exist', expect: 'bad branch nowhere', edit: (d) => { rec(d, 'lamp').branch = 'nowhere'; } },
	{ name: 'two recipes with one id', expect: 'duplicate id', edit: (d) => { rec(d, 'lamp').id = rec(d, 'glass').id; } },
	{ name: 'a research card with no label', expect: 'empty label or line', edit: (d) => { node(d, 'stone_polish').label = ''; } },
	// ---- added while the five new faults of Task 6 Step 8 were tried: they passed the port, so each got a check
	{ name: 'a start recipe whose research is an empty string', expect: 'recipe lamp: unknown research', edit: (d) => { (rec(d, 'lamp') as { research: string | null }).research = ''; } },
	{ name: 'two branches with one id', expect: 'duplicate branch ids', edit: (d) => { d.branches.push({ ...d.branches[0] }); } },
	{ name: 'a branch with no research card (an empty tab)', expect: 'has no research card', edit: (d) => { d.branches.push({ id: 'empty', label: 'Empty', color: '#ffffff', icon: 'stone' }); } },
	{ name: 'a sticker in a group that does not exist', expect: 'unknown group ghost_group', edit: (d) => { d.achievements[0].group = 'ghost_group'; } },
	{ name: 'a quest in a chain that does not exist', expect: 'quest wood_make: unknown group', edit: (d) => { quest(d, 'wood_make').group = ''; } },
	{ name: 'a card that lists the same need twice', expect: 'the same need twice', edit: (d) => { const n = node(d, 'stone_polish'); n.needs.push({ ...n.needs[0], anyOf: [...n.needs[0].anyOf] }); } },
	{ name: 'a research card whose label is only spaces', expect: 'empty label or line', edit: (d) => { node(d, 'stone_polish').label = '   '; } },
];
