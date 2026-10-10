/**
 * Recipes and craft tabs (spec B 5.2). `ore(x, n)` = plain or deepslate. The Defence tab lists the Berry Turret FIRST
 * (the order of this list is the order of the cards): it is the first thing a child builds.
 */
import type { PackCraftTab, PackRecipe } from '../../src/mods/types';

function ore(name: string, count: number): { anyOf: string[]; count: number } {
	return { anyOf: [`${name}_ore`, `deepslate_${name}_ore`], count };
}
function one(name: string, count: number): { anyOf: string[]; count: number } {
	return { anyOf: [name], count };
}

export function siegeRecipes(): PackRecipe[] {
	return [
		{ id: 'siege_berry_turret', output: { kind: 'block', name: 'berry_turret', count: 1 }, needs: [one('moss_block', 6), ore('iron', 4)], tab: 'defence', requires: ['siege_shooters'] },
		{ id: 'siege_pebble_shooter', output: { kind: 'block', name: 'pebble_shooter', count: 2 }, needs: [one('moss_block', 4), ore('iron', 2)], tab: 'defence', requires: ['siege_shooters'] },
		{ id: 'siege_pop_mine', output: { kind: 'block', name: 'pop_mine', count: 3 }, needs: [one('sand', 4), ore('coal', 2), one('bone', 1)], tab: 'defence', requires: ['siege_shooters'] },
		{ id: 'siege_arc_cannon', output: { kind: 'block', name: 'arc_cannon', count: 1 }, needs: [one('stone', 16), ore('copper', 6), one('bone', 2)], tab: 'defence', requires: ['siege_cannons'] },
		{ id: 'siege_big_berry_turret', output: { kind: 'block', name: 'big_berry_turret', count: 1 }, needs: [one('moss_block', 8), ore('gold', 6), one('string', 2)], tab: 'defence', requires: ['siege_big_berries'] },
	];
}

export function siegeTabs(): PackCraftTab[] {
	return [
		{ id: 'research', title: 'Research', iconBlock: 'bone' },
		{ id: 'defence', title: 'Defence', iconBlock: 'berry_turret' },
	];
}
