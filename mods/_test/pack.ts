/**
 * The test pack (mod system spec §3.1): folder `_test`, `PackDef.name` `probe`, dev ids 65000–65099, tiles `probe_*`.
 * It exists only under the dev flag: `src/mods/registry.ts` adds it to ACTIVE_PACKS behind `DEVPACK`.
 *
 * Bundler rule: Rollup keeps any top-level statement it cannot prove harmless, and reading a property of a call's
 * result (`shooter.tiles`) or spreading it counts as harmful. So the whole pack is built inside ONE function and
 * the module's only top-level statement is `export default` of a call to buildPack() marked pure: a pure call with no
 * arguments is dropped, body and all, when nothing uses the pack. `definePack` is marked pure too.
 *
 * Rows only: the ids come from `ids.json` (written by `npm run gen-mod-ids`, append-only), imported here and nowhere else.
 */
import { emptyOnlyTiles, facingTiles, plainTile } from '../../src/mods/tiles';
import { definePack } from '../../src/mods/types';
import ids from './ids.json';
import { probeRules } from './rules';

function buildPack() {
	const shooter = facingTiles('probe_shooter', 'iron_block', [0x60, 0x90, 0xe0], [
		'..#.....', '..###...', '..#####.', '..#####.', '..###...', '..#.....', '........',
	]);
	const mine = emptyOnlyTiles('probe_mine', 'cobblestone', [0xe0, 0x90, 0x60], [
		'........', '...##...', '..####..', '.######.', '..####..', '...##...', '........',
	]);
	const ingredient = plainTile('probe_ingredient', 'oak_planks', [0xe0, 0xd0, 0x40], [
		'.######.', '#......#', '#.####.#', '#.####.#', '#.####.#', '#......#', '.######.',
	]);

	return /* @__PURE__ */ definePack({
		name: 'probe',
		label: 'Probe',
		blurb: 'A pack for tests. It is never in the real game.',
		idRange: [65000, 65099],
		ids,
		usesTreasure: true,
		blocks: [
			{ name: 'probe_shooter', label: 'Probe Shooter', hardness: 1, form: 'facing', needsTurn: true, tiles: shooter.tiles },
			{ name: 'probe_mine', label: 'Probe Mine', hardness: 0.5, form: 'empty-only', tiles: mine.tiles },
			{ name: 'probe_ingredient', label: 'Probe Ingredient', form: 'plain', itemOnly: true, tiles: ingredient.tiles },
		],
		derivedTextures: { ...shooter.rows, ...mine.rows, ...ingredient.rows },
		research: [
			{ id: 'probe_research', label: 'Probe Research', tier: 1, needs: [{ anyOf: ['dirt'], count: 4 }], iconBlock: 'probe_ingredient', learnedText: 'New: Probe Shooter!' },
		],
		recipes: [
			// The shooter needs the research and uses the item as an input; dirt is cheap to mine, so an end-to-end run can afford it.
			{ id: 'probe_shooter', output: { kind: 'block', name: 'probe_shooter', count: 1 }, needs: [{ anyOf: ['probe_ingredient'], count: 8 }, { anyOf: ['dirt'], count: 4 }], tab: 'defence', requires: ['probe_research'] },
			{ id: 'probe_mine', output: { kind: 'block', name: 'probe_mine', count: 1 }, needs: [{ anyOf: ['dirt'], count: 2 }], tab: 'defence', requires: ['probe_research'] },
		],
		craftTabs: [
			{ id: 'research', title: 'Research', iconBlock: 'probe_ingredient' },
			{ id: 'defence', title: 'Defence', iconBlock: 'probe_shooter' },
		],
		trackedBlocks: ['probe_shooter'],
		rules: probeRules,
	});
}

export default /* @__PURE__ */ buildPack();
