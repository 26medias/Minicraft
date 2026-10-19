// Quest design. Quests are suggestions: no timers, no failure, no loss. Completion is latched (spending blocks later never undoes it).
// A quest has `after` (quest ids that must be done first) and `goal` conditions (all must hold at one moment):
//   have    { any:[names], n }   he holds at least n at this moment (cheap blocks only, onboarding)
//   made    { block }            the block was made by crafting at least once (its inventory key exists; see docs: crafted-only blocks)
//   learn   { research }         the card is learned
//   pickaxe { tier }             owns the tier
//   mined   { n }                stats.mined >= n  (NEW counter)
// A `learn` quest also names its card (`card`): the tracker shows the card's cost as progress rows. He can pin ANY card, not only a quest.
import { LOGS, PLANKS } from './recipes.mjs';

export const GOAL_KINDS = ['have', 'made', 'learn', 'pickaxe', 'mined'];

export function buildQuests(nodes) {
	const Q = [];
	const add = (q) => Q.push(q);
	const have = (any, n) => ({ kind: 'have', any: Array.isArray(any) ? any : [any], n });
	// ---- onboarding: the first hour, taught by doing. A new must-mine world starts with a small kit (8 oak logs, 2 coal ore), so he is never stuck without a tree.
	const ob = [
		['ob_dig', 'Dig!', 'dirt', [{ kind: 'mined', n: 10 }]],
		['ob_planks', 'Make Planks', 'oak_planks', [have(PLANKS, 8)]],
		['ob_bench', 'A Workbench', 'crafting_table', [have('crafting_table', 1)]],
		['ob_wood_pick', 'Wood Pickaxe', 'oak_planks', [{ kind: 'pickaxe', tier: 1 }]],
		['ob_cobble', 'Get Cobblestone', 'cobblestone', [have('cobblestone', 16)]],
		['ob_furnace', 'A Furnace', 'furnace', [have('furnace', 1)]],
		['ob_bricks', 'Stone Bricks', 'stone_bricks', [have('stone_bricks', 8)]],
		['ob_stone_pick', 'Stone Pickaxe', 'cobblestone', [{ kind: 'pickaxe', tier: 2 }]],
		['ob_glass', 'See-Through', 'glass', [have('glass', 4)]],
	];
	ob.forEach(([id, label, icon, goal], i) => add({ id, label, icon, group: 'start', after: i ? [ob[i - 1][0]] : [], goal, line: label }));
	// ---- chains: learn a card, then make its signature block once. A chain starts only when the cards it needs are learned.
	const CHAINS = [
		['wood', 'ob_glass', ['wood_graft'], 'jungle_log'],
		['stone', 'ob_glass', ['stone_polish'], 'polished_granite'],
		['work', 'ob_glass', ['work_books'], 'bookshelf'],
		['garden', 'ob_glass', ['garden_grow'], 'pumpkin'],
		['ice', 'ob_glass', ['ice_work'], 'blue_ice'],
		['metal', 'ob_glass', ['metal_smelt'], 'iron_block'],
		['color', 'work_make', ['color_weave', 'color_mix'], 'purple_wool'],
		['gold', 'metal_make', ['metal_precious'], 'gold_block'],
		['nether', 'metal_make', ['nether_forge'], 'netherrack'],
		['end', 'stone_make', ['stone_deep', 'stone_obsidian', 'end_edge'], 'purpur_block'],
		['light', 'gold_make', ['light_red'], 'redstone_lamp'],
		['ocean', 'color_make', ['ocean_reef'], 'brain_coral_block'],
	];
	for (const [chain, start, nids, sig] of CHAINS) {
		let prev = start;
		for (const nid of nids) {
			const n = nodes.find((x) => x.id === nid);
			add({ id: `${chain}_${nid}_learn`, label: `Learn ${n.label}`, icon: n.icon, group: chain, after: [prev], goal: [{ kind: 'learn', research: nid }], card: nid, line: n.line });
			prev = `${chain}_${nid}_learn`;
		}
		add({ id: `${chain}_make`, label: `Make ${sig.replace(/_/g, ' ')}`, icon: sig, group: chain, after: [prev], goal: [{ kind: 'made', block: sig }], line: 'Craft one.' });
	}
	// ---- long goals
	add({ id: 'big_dig', label: 'Big Dig', icon: 'stone', group: 'goals', after: ['ob_stone_pick'], goal: [{ kind: 'mined', n: 5000 }], line: 'Mine 5,000 blocks.' });
	add({ id: 'big_house', label: 'A Big Palette', icon: 'bricks', group: 'goals', after: ['ob_bricks'], goal: [have('stone_bricks', 100)], line: 'Hold 100 stone bricks.' });
	return Q;
}
