// Quest design. Quests are suggestions: no timers, no failure, no loss, completion is latched (spending blocks later never undoes it).
// A quest has `after` (quest ids that must be done first) and `goal` conditions (all must hold at one moment):
//   have   { any:[names], n }   he holds at least n at this moment
//   learn  { research }         the card is learned
//   pickaxe{ tier }             owns the tier
//   mined  { n }                stats.mined >= n  (NEW counter)
import { LOGS, PLANKS } from './recipes.mjs';

export function buildQuests(nodes) {
	const Q = [];
	const add = (q) => Q.push(q);
	const have = (any, n) => ({ kind: 'have', any: Array.isArray(any) ? any : [any], n });
	// ---- onboarding: the first hour, taught by doing (no text screens)
	const ob = [
		['ob_dig', 'Dig!', 'dirt', [{ kind: 'mined', n: 10 }]],
		['ob_logs', 'Get Wood', 'oak_log', [have(LOGS, 8)]],
		['ob_planks', 'Make Planks', 'oak_planks', [have(PLANKS, 8)]],
		['ob_bench', 'A Workbench', 'crafting_table', [have('crafting_table', 1)]],
		['ob_wood_pick', 'Wood Pickaxe', 'oak_planks', [{ kind: 'pickaxe', tier: 1 }]],
		['ob_cobble', 'Cobble Up', 'cobblestone', [have('cobblestone', 16)]],
		['ob_furnace', 'A Furnace', 'furnace', [have('furnace', 1)]],
		['ob_bricks', 'Stone Bricks', 'stone_bricks', [have('stone_bricks', 8)]],
		['ob_stone_pick', 'Stone Pickaxe', 'cobblestone', [{ kind: 'pickaxe', tier: 2 }]],
		['ob_glass', 'See-Through', 'glass', [have('glass', 4)]],
	];
	ob.forEach(([id, label, icon, goal], i) => add({ id, label, icon, group: 'start', after: i ? [ob[i - 1][0]] : [], goal, line: label }));
	// ---- chains: for each research card, gather its cost then learn it; the chain ends with making 8 of a signature block.
	// `after` names the quest that must be done first (a chain never starts before the cards it needs are learned).
	const CHAINS = [
		['wood', 'ob_bricks', ['wood_graft'], 'jungle_log'],
		['stone', 'ob_bricks', ['stone_polish'], 'polished_granite'],
		['work', 'ob_bricks', ['work_books'], 'bookshelf'],
		['garden', 'ob_bricks', ['garden_grow'], 'pumpkin'],
		['ice', 'ob_bricks', ['ice_work'], 'blue_ice'],
		['metal', 'ob_bricks', ['metal_smelt'], 'iron_block'],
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
			add({ id: `${chain}_${nid}_gather`, label: `Gather for ${n.label}`, icon: n.icon, group: chain, after: [prev], goal: n.needs.map((x) => have(x.any, x.n)), line: `Collect what ${n.label} needs.` });
			add({ id: `${chain}_${nid}_learn`, label: `Learn ${n.label}`, icon: n.icon, group: chain, after: [`${chain}_${nid}_gather`], goal: [{ kind: 'learn', research: nid }], line: n.line });
			prev = `${chain}_${nid}_learn`;
		}
		add({ id: `${chain}_make`, label: `Make ${sig.replace(/_/g, ' ')}`, icon: sig, group: chain, after: [prev], goal: [have(sig, 8)], line: 'Craft 8.' });
	}
	// ---- long goals
	add({ id: 'big_dig', label: 'Big Dig', icon: 'stone', group: 'goals', after: ['ob_stone_pick'], goal: [{ kind: 'mined', n: 5000 }], line: 'Mine 5,000 blocks.' });
	add({ id: 'big_house', label: 'A Big Palette', icon: 'bricks', group: 'goals', after: ['ob_bricks'], goal: [have('stone_bricks', 100)], line: 'Hold 100 stone bricks.' });
	return Q;
}
