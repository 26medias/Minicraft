/**
 * THE STUB of the Treasure Siege pack (spec B, slice B0). It exists so that two packs are compiled in from the start and the
 * tests that used to assume one pack are written (and proved) against two. It holds one row of each kind those tests key on:
 * a facing block, an empty-only block, an item-only drop, a research, a recipe with `requires`, and a craft tab.
 *
 * Slice B3 REPLACES this file with the real pack and resets `ids.json` and `ids.lock.json` to `{}` before regenerating them
 * (the stub's ids are throwaway and must not survive to a release: `mods/siege/pack.test.ts` pins that there is no `siege_stub` key).
 *
 * The pack is PENDING (`src/mods/pending.ts`): compiled in under the dev flag only, never in a production build. It keeps the
 * one-pure-function shape of the test pack's file (see the bundler rule there), which `check-dist` relies on.
 * Do not write the test pack's path in a comment of a pack file or of `pending.ts`: a source map quotes the source, and `check-dist` would flag it.
 */
import { emptyOnlyTiles, facingTiles, plainTile } from '../../src/mods/tiles';
import { definePack } from '../../src/mods/types';
import ids from './ids.json';

function buildPack() {
	const shooter = facingTiles('siege_stub_shooter', 'iron_block', [0xa0, 0xa0, 0xb0], [
		'..#.....', '..###...', '..#####.', '..#####.', '..###...', '..#.....', '........',
	]);
	const mine = emptyOnlyTiles('siege_stub_mine', 'cobblestone', [0xa0, 0x80, 0xb0], [
		'........', '...##...', '..####..', '.######.', '..####..', '...##...', '........',
	]);
	const bone = plainTile('siege_stub_bone', 'oak_planks', [0xe0, 0xe0, 0xd0], [
		'.######.', '#......#', '#.####.#', '#.####.#', '#.####.#', '#......#', '.######.',
	]);

	return /* @__PURE__ */ definePack({
		name: 'siege',
		label: 'Treasure Siege',
		blurb: 'Monsters walk to your Treasure Block. Build things that pop them.',
		idRange: [1100, 1199],
		ids,
		usesTreasure: true,
		blocks: [
			{ name: 'siege_stub_shooter', label: 'Stub Shooter', hardness: 1, form: 'facing', tiles: shooter.tiles },
			{ name: 'siege_stub_mine', label: 'Stub Mine', hardness: 0.5, form: 'empty-only', tiles: mine.tiles },
			{ name: 'siege_stub_bone', label: 'Stub Bone', form: 'plain', itemOnly: true, tiles: bone.tiles },
		],
		derivedTextures: { ...shooter.rows, ...mine.rows, ...bone.rows },
		research: [
			{ id: 'siege_stub_research', label: 'Stub Research', tier: 1, needs: [{ anyOf: ['dirt'], count: 4 }], iconBlock: 'siege_stub_bone' },
		],
		recipes: [
			{ id: 'siege_stub_shooter', output: { kind: 'block', name: 'siege_stub_shooter', count: 1 }, needs: [{ anyOf: ['siege_stub_bone'], count: 2 }, { anyOf: ['dirt'], count: 4 }], tab: 'defence', requires: ['siege_stub_research'] },
			{ id: 'siege_stub_mine', output: { kind: 'block', name: 'siege_stub_mine', count: 1 }, needs: [{ anyOf: ['dirt'], count: 2 }], tab: 'defence', requires: ['siege_stub_research'] },
		],
		craftTabs: [
			{ id: 'research', title: 'Research', iconBlock: 'siege_stub_bone' },
			{ id: 'defence', title: 'Defence', iconBlock: 'siege_stub_shooter' },
		],
		trackedBlocks: ['siege_stub_shooter'],
	});
}

export default /* @__PURE__ */ buildPack();
