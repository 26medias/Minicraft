// Quest design. Quests are suggestions: no timers, no failure, no loss. Completion is latched (spending blocks later never undoes it).
// A quest has `after` (quest ids that must be done first) and `goal` conditions (all must hold at one moment):
//   have    { any:[names], n }   he holds at least n now (cheap blocks only)
//   made    { block }            the block is in stats.made (a set of names written when he CRAFTS a block; mining or a friend's block does not count)
//   learn   { research }         the card is learned
//   pickaxe { tier }             owns this tier or a higher one
//   mined   { n }                stats.mined >= n  (counter)
// Release: R1 quests use only state the game already saves (have, learn, pickaxe). Quests with `made` or `mined` need the new counters: R2.
// A `learn` quest also names its card (`card`): the tracker shows the card's cost as progress rows. He can pin ANY card, not only a quest.
import { PLANKS } from './recipes.mjs';

export const GOAL_KINDS = ['have', 'made', 'learn', 'pickaxe', 'mined'];
/** What a NEW must-mine world starts with (D9): enough logs for planks (2), a wood pickaxe (8) and a stone pickaxe (4), and coal for glass. */
export const BIRTH_KIT = { oak_log: 16, coal_ore: 2 };
/** After the first hour the board opens one chain at a time, in this order. The first one is pinned for him. `goals` quests wait until 8 others are done. */
export const OPEN_ORDER = ['stone', 'wood', 'work', 'garden', 'ice', 'metal'];
/** A first-hour quest must be reachable with a wood or stone pickaxe. */
export const STARTER_MAX_TIER = 2;
/** A first-hour `have` goal may name only blocks a new player can reach with a wood or stone pickaxe, or craft from them. */
export const START_HAVE_OK = new Set(['stone', 'oak_planks', 'birch_planks', 'spruce_planks', 'acacia_planks', 'cherry_planks', 'crafting_table', 'cobblestone', 'furnace', 'stone_bricks', 'glass', 'oak_log']);
/** The first hour needs this many logs: 8 planks (2 logs) + wood pickaxe (8) + stone pickaxe (4). The kit must cover it. */
export const FIRST_HOUR_LOGS = 14;

export function buildQuests(nodes) {
	const Q = [];
	const add = (q) => Q.push(q);
	const have = (any, n) => ({ kind: 'have', any: Array.isArray(any) ? any : [any], n });
	// ---- onboarding: the first hour, taught by doing (R1: state only)
	const ob = [
		['ob_dig', 'Dig!', 'stone', [have('stone', 10)]],
		['ob_planks', 'Make 8 Planks', 'oak_planks', [have(PLANKS, 8)]],
		['ob_bench', 'A Workbench', 'crafting_table', [have('crafting_table', 1)]],
		['ob_wood_pick', 'Wood Pickaxe', 'oak_planks', [{ kind: 'pickaxe', tier: 1 }]],
		['ob_cobble', 'Get 16 Cobblestone', 'cobblestone', [have('cobblestone', 16)]],
		['ob_furnace', 'A Furnace', 'furnace', [have('furnace', 1)]],
		['ob_bricks', 'Make 8 Stone Bricks', 'stone_bricks', [have('stone_bricks', 8)]],
		['ob_stone_pick', 'Stone Pickaxe', 'cobblestone', [{ kind: 'pickaxe', tier: 2 }]],
		['ob_glass', 'Make 4 Glass', 'glass', [have('glass', 4)]],
	];
	ob.forEach(([id, label, icon, goal], i) => add({ id, label, icon, group: 'start', after: i ? [ob[i - 1][0]] : [], goal, line: label, release: 'R1' }));
	// ---- chains: learn a card, then make its signature block once. A chain starts only when the cards it needs are learned.
	const CHAINS = [
		['stone', 'ob_glass', ['stone_polish'], 'polished_granite'],
		['wood', 'ob_glass', ['wood_graft'], 'jungle_log'],
		['work', 'ob_glass', ['work_books'], 'bookshelf'],
		['garden', 'ob_glass', ['garden_grow'], 'pumpkin'],
		['ice', 'ob_glass', ['ice_work'], 'blue_ice'],
		['metal', 'ob_glass', ['metal_smelt'], 'iron_block'],
		['color', 'ob_glass', ['color_weave', 'color_mix'], 'purple_wool'],
		['gold', 'metal_metal_smelt_learn', ['metal_precious'], 'gold_block'],
		['nether', 'metal_metal_smelt_learn', ['nether_forge'], 'netherrack'],
		['end', 'stone_stone_polish_learn', ['stone_deep', 'stone_obsidian', 'end_edge'], 'purpur_block'],
		['light', 'gold_metal_precious_learn', ['light_red'], 'redstone_lamp'],
		['ocean', 'color_color_mix_learn', ['ocean_reef'], 'brain_coral_block'],
	];
	for (const [chain, start, nids, sig] of CHAINS) {
		let prev = start;
		for (const nid of nids) {
			const n = nodes.find((x) => x.id === nid);
			add({ id: `${chain}_${nid}_learn`, label: `Learn ${n.label}`, icon: n.icon, group: chain, after: [prev], goal: [{ kind: 'learn', research: nid }], card: nid, line: n.line, release: 'R1' });
			prev = `${chain}_${nid}_learn`;
		}
		add({ id: `${chain}_make`, label: `Make ${sig.replace(/_/g, ' ')}`, icon: sig, group: chain, after: [prev], goal: [{ kind: 'made', block: sig }], line: 'Craft one.', release: 'R2' });
	}
	// ---- long goals (after 8 other quests are done)
	add({ id: 'big_dig', label: 'Big Dig', icon: 'stone', group: 'goals', after: ['ob_stone_pick'], goal: [{ kind: 'mined', n: 5000 }], line: 'Mine 5,000 blocks.', release: 'R2' });
	add({ id: 'big_house', label: 'A Big Palette', icon: 'bricks', group: 'goals', after: ['ob_bricks'], goal: [have('stone_bricks', 100)], line: 'Hold 100 stone bricks.', release: 'R1' });
	return Q;
}
