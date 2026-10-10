/**
 * A small valid pack for tests (registry, check, ids tooling). NOT a real pack and never imported by game code:
 * its ids sit in the shipped range (5000-5099, clear of every real pack's range) only so the range rules can be exercised. Overrides replace whole fields.
 */
import { one } from '../data/recipes.data';
import { emptyOnlyTiles, facingTiles, plainTile } from './tiles';
import { definePack, type PackDef } from './types';

const gun = facingTiles('fix_gun', 'iron_block', [0x60, 0x90, 0xe0], ['#......#', '.#....#.', '..#..#..', '........', '..#..#..', '.#....#.', '#......#']);
const mine = emptyOnlyTiles('fix_mine', 'cobblestone', [0xe0, 0x90, 0x60], ['..####..', '.#....#.', '#......#', '#......#', '#......#', '.#....#.', '..####..']);
const plain = plainTile('fix_plain', 'oak_planks', [0xd0, 0xd0, 0x40]);
const item = plainTile('fix_item', 'dirt', [0xc0, 0xc0, 0xc0]);

export function fixturePack(over: Partial<PackDef> = {}): PackDef {
	return definePack({
		name: 'fix', label: 'Fixture', blurb: 'A pack for tests.',
		idRange: [5000, 5099],
		ids: { fix_gun: 5000, fix_mine: 5008, fix_plain: 5010, fix_item: 5011 },
		blocks: [
			{ name: 'fix_gun', label: 'Fix Gun', form: 'facing', tiles: gun.tiles, hardness: 2, lightLevel: 3, sound: 'wood' },
			{ name: 'fix_mine', label: 'Fix Mine', form: 'empty-only', tiles: mine.tiles },
			{ name: 'fix_plain', label: 'Fix Plain', form: 'plain', tiles: plain.tiles, transparent: true },
			{ name: 'fix_item', label: 'Fix Item', form: 'plain', tiles: item.tiles, itemOnly: true },
		],
		derivedTextures: { ...gun.rows, ...mine.rows, ...plain.rows, ...item.rows },
		research: [{ id: 'fix_research', label: 'Fix Research', tier: 2, needs: [one('dirt', 4)], iconBlock: 'fix_plain' }],
		recipes: [
			{ id: 'fix_plain', output: { kind: 'block', name: 'fix_plain', count: 4 }, needs: [one('dirt', 4), one('fix_item', 1)], tab: 'defence' },
			{ id: 'fix_mine', output: { kind: 'block', name: 'fix_mine', count: 1 }, needs: [one('fix_plain', 2)], tab: 'defence', requires: ['fix_research'] },
			{ id: 'fix_gun', output: { kind: 'block', name: 'fix_gun', count: 1 }, needs: [one('fix_plain', 2), one('dirt', 4)], tab: 'defence', requires: ['fix_research'] },
		],
		craftTabs: [{ id: 'research', title: 'Research', iconBlock: 'fix_plain' }, { id: 'defence', title: 'Defence', iconBlock: 'fix_gun' }],
		trackedBlocks: ['fix_gun'],
		...over,
	});
}
