/**
 * Research (spec B section 3). Three tiers, each a card on the Research tab. A tier's drop ingredient appears in waves of
 * the tier below it (`bone` from zombies at level 1, `string` from crawlers at level 2): a unit test walks the tree with
 * only drops that can already appear and counts the expected waves per tier.
 * `learnedText` is the toast when it is learned.
 */
import type { ResearchDef } from '../../src/mods/types';

function ore(name: string, count: number): { anyOf: string[]; count: number } {
	return { anyOf: [`${name}_ore`, `deepslate_${name}_ore`], count };
}

export function siegeResearch(): ResearchDef[] {
	return [
		{
			id: 'siege_shooters', label: 'Shooters', tier: 1, iconBlock: 'pebble_shooter',
			needs: [ore('iron', 8), { anyOf: ['stone'], count: 24 }],
			learnedText: 'New: Pebble Shooter, Berry Turret, Pop Mine!',
		},
		{
			id: 'siege_cannons', label: 'Cannons', tier: 2, iconBlock: 'arc_cannon', requires: ['siege_shooters'],
			needs: [ore('iron', 16), ore('gold', 4), { anyOf: ['bone'], count: 6 }],
			learnedText: 'New: Arc Cannon!',
		},
		{
			id: 'siege_big_berries', label: 'Big Berries', tier: 3, iconBlock: 'big_berry_turret', requires: ['siege_cannons'],
			needs: [ore('copper', 16), ore('gold', 8), { anyOf: ['string'], count: 3 }],
			learnedText: 'New: Big Berry Turret!',
		},
	];
}
