import { describe, it, expect } from 'vitest';
import { atlasMargin, checkPack, checkPacks, defaultContext, type CheckContext } from './check';
import { ACTIVE_PACKS, isDevPack } from './registry';
import { SHIPPED_PACKS } from './shipped';
import { fixturePack } from './pack-fixture';
import { facingTiles, plainTile } from './tiles';
import { definePack, type PackDef } from './types';
import { one } from '../data/recipes.data';

/** A context where the fixture's inputs are known: the real core data, plus 'dirt' counted and an atlas with room. */
const real = defaultContext();
const ctx: CheckContext = { ...real, isCounted: (n) => n === 'dirt' || real.isCounted(n) };
const problems = (pack: PackDef, dev = false, context: CheckContext = ctx): string => checkPack(pack, context, { dev }).join('\n');

describe('checkPack: the valid fixture', () => {
	it('has no problem as a shipped pack', () => {
		expect(checkPack(fixturePack(), ctx, { dev: false })).toEqual([]);
	});
});

describe('checkPack: ids and ranges (spec §3.4)', () => {
	it('an id outside the pack range is refused (ids.json edited by hand or the range shrunk)', () => {
		expect(problems(fixturePack({ ids: { fix_gun: 1300, fix_mine: 1108, fix_plain: 1110, fix_item: 1111 } }))).toMatch(/fix_gun__.* id 130\d is outside the range 1100-1199/);
		expect(problems(fixturePack({ idRange: [1100, 1105] }))).toMatch(/is outside the range 1100-1105/);
	});

	it('a facing row that runs into the next row is refused (dense() would crash the site at load)', () => {
		expect(problems(fixturePack({ ids: { fix_gun: 1100, fix_mine: 1104, fix_plain: 1110, fix_item: 1111 } }))).toMatch(/id 1104 is used by both/);
	});

	it('a shipped range must sit inside 1100-64999, a dev range inside 65000-65099', () => {
		expect(problems(fixturePack({ idRange: [1000, 1199] }))).toMatch(/shipped range .* must be inside 1100-64999/);
		expect(problems(fixturePack({ idRange: [1100, 70000] }))).toMatch(/shipped range .* must be inside 1100-64999/);
		expect(problems(fixturePack(), true)).toMatch(/dev range .* must be inside 65000-65099/);
	});

	it('a row with no id in ids.json is named', () => {
		expect(problems(fixturePack({ ids: { fix_gun: 1100 } }))).toMatch(/fix_mine has no id in ids.json/);
	});

	it('two packs may not share ids (ranges disjoint)', () => {
		const other = fixturePack({ name: 'fox' });
		expect(checkPacks([fixturePack(), other], [], ctx).join('\n')).toMatch(/ranges of fix and fox overlap/);
	});
});

describe('checkPack: names (spec §3.4)', () => {
	it('a block named like a core block is refused', () => {
		const p = fixturePack({ blocks: [{ ...fixturePack().blocks[2], name: 'dirt' }], ids: { dirt: 1110 }, trackedBlocks: [], recipes: [], research: [], craftTabs: [] });
		expect(problems(p)).toMatch(/block name dirt is already a core block/);
	});

	it('a generated variant name that another row already owns is refused', () => {
		const rows = fixturePack().blocks;
		const clash = { ...rows[2], name: 'fix_gun__e' };
		expect(problems(fixturePack({ blocks: [rows[0], clash], ids: { fix_gun: 1100, fix_gun__e: 1110 }, recipes: [], research: [], trackedBlocks: [], craftTabs: [] }))).toMatch(/block name fix_gun__e is used twice/);
	});

	it('a pack name that cannot be a storage key is refused', () => {
		expect(problems(fixturePack({ name: 'constructor' }))).toMatch(/pack name constructor is not a valid storage key/);
	});

	it('two packs may not share a block name', () => {
		const a = fixturePack(), b = fixturePack({ name: 'fox', idRange: [1200, 1299], ids: { fix_gun: 1200, fix_mine: 1208, fix_plain: 1210, fix_item: 1211 } });
		expect(checkPacks([a, b], [], ctx).join('\n')).toMatch(/block name fix_gun is used by both fix and fox/);
	});

	it('a pack tile must start with <pack>_', () => {
		const rows = fixturePack();
		const bad = facingTiles('gun', 'iron_block', [1, 2, 3], ['#']);
		const p = fixturePack({ blocks: [{ ...rows.blocks[0], tiles: bad.tiles }], ids: { fix_gun: 1100 }, derivedTextures: bad.rows, recipes: [], research: [], trackedBlocks: [], craftTabs: [] });
		expect(problems(p)).toMatch(/tile gun_front must start with fix_/);
	});

	it('a pack tile may not be a core tile name (it would shadow it in DERIVED_TEXTURES)', () => {
		const clashing: CheckContext = { ...ctx, coreTiles: new Set([...ctx.coreTiles, 'fix_plain']) };
		expect(problems(fixturePack(), false, clashing)).toMatch(/tile fix_plain is a core tile name/);
	});
});

describe('checkPack: recipes and research (spec §3.4)', () => {
	const withRecipes = (recipes: PackDef['recipes']) => fixturePack({ recipes });
	const tab = 'defence';

	it('a recipe input must be a counted block or a block of this pack', () => {
		const p = withRecipes([{ id: 'r1', output: { kind: 'block', name: 'fix_plain', count: 1 }, needs: [one('stone_stairs_nonexistent', 1)], tab }]);
		expect(problems(p)).toMatch(/recipe r1: input stone_stairs_nonexistent is not a counted block/);
		// ... and the pack's own blocks, even the item-only one, are fine.
		const ok = withRecipes([{ id: 'fix_plain', output: { kind: 'block', name: 'fix_plain', count: 1 }, needs: [one('fix_item', 1)], tab }]);
		expect(problems(ok)).not.toMatch(/input/);
	});

	it('a research input must be a counted block or a block of this pack, like a recipe input', () => {
		const p = fixturePack({ research: [{ id: 'a', label: 'A', tier: 1, needs: [one('stone_stairs_nonexistent', 1)] }] });
		expect(problems(p)).toMatch(/research a: input stone_stairs_nonexistent is not a counted block/);
	});

	it('another pack\'s recipe input does not count as a core counted block (isCounted includes pack inputs; the check must use the core set)', () => {
		// probe_ingredient is an input of the test pack's recipe, so game/inventory.isCounted() is true for it; a different pack may not rely on that.
		const p = withRecipes([{ id: 'r2', output: { kind: 'block', name: 'fix_plain', count: 1 }, needs: [one('probe_ingredient', 1)], tab }]);
		expect(problems(p, false, defaultContext())).toMatch(/recipe r2: input probe_ingredient is not a counted block/);
	});

	it('a recipe output must be a block of this pack', () => {
		expect(problems(withRecipes([{ id: 'fix_plain', output: { kind: 'block', name: 'nope', count: 1 }, needs: [one('dirt', 1)], tab }]))).toMatch(/recipe fix_plain: output nope is not a block of this pack/);
	});

	it('every requires must be a research of this pack', () => {
		const p = withRecipes([{ id: 'fix_plain', output: { kind: 'block', name: 'fix_plain', count: 1 }, needs: [one('dirt', 1)], tab, requires: ['ghost'] }]);
		expect(problems(p)).toMatch(/recipe fix_plain: requires ghost, which is not a research of this pack/);
		const r = fixturePack({ research: [{ id: 'a', label: 'A', tier: 1, needs: [one('dirt', 1)], requires: ['ghost'] }] });
		expect(problems(r)).toMatch(/research a: requires ghost, which is not a research of this pack/);
	});

	it('recipe and research ids are unique across core, this pack and other packs', () => {
		const dupCore = withRecipes([{ id: 'tnt', output: { kind: 'block', name: 'fix_plain', count: 1 }, needs: [one('dirt', 1)], tab }]);
		expect(problems(dupCore)).toMatch(/id tnt is already used by a core recipe/);
		const dupSelf = fixturePack({ research: [{ id: 'fix_plain', label: 'A', tier: 1, needs: [one('dirt', 1)] }] });
		expect(problems(dupSelf)).toMatch(/id fix_plain is used twice/);
		const a = fixturePack(), b = fixturePack({ name: 'fox', idRange: [1200, 1299], ids: { fix_gun: 1200, fix_mine: 1208, fix_plain: 1210, fix_item: 1211 } });
		expect(checkPacks([a, b], [], ctx).join('\n')).toMatch(/recipe or research id fix_research is used by both fix and fox/);
	});

	it('a research cycle is refused', () => {
		const p = fixturePack({ research: [
			{ id: 'a', label: 'A', tier: 1, needs: [one('dirt', 1)], requires: ['b'] },
			{ id: 'b', label: 'B', tier: 2, needs: [one('dirt', 1)], requires: ['a'] },
		] });
		expect(problems(p)).toMatch(/research cycle: a -> b -> a/);
	});

	it('a research id longer than 64 characters is refused', () => {
		const long = 'x'.repeat(65);
		expect(problems(fixturePack({ research: [{ id: long, label: 'L', tier: 1, needs: [one('dirt', 1)] }] }))).toMatch(/research id .* is 65 characters; the limit is 64/);
	});

	it('a recipe on a tab the pack did not declare is refused; research needs a tab named research', () => {
		expect(problems(withRecipes([{ id: 'fix_plain', output: { kind: 'block', name: 'fix_plain', count: 1 }, needs: [one('dirt', 1)], tab: 'nowhere' }]))).toMatch(/recipe fix_plain: tab nowhere is not declared/);
		expect(problems(fixturePack({ craftTabs: [{ id: 'defence', title: 'Defence', iconBlock: 'fix_gun' }] }))).toMatch(/has research but declares no research tab/);
	});

	it('a tab icon must be a block of the pack or the core', () => {
		expect(problems(fixturePack({ craftTabs: [{ id: 'research', title: 'R', iconBlock: 'nope' }, { id: 'defence', title: 'D', iconBlock: 'fix_gun' }] }))).toMatch(/tab research: iconBlock nope is not a block/);
	});

	it('every craftedOnly block that is not item-only must be the output of a recipe; an item-only block need not', () => {
		const p = fixturePack({ recipes: fixturePack().recipes.filter((r) => r.id !== 'fix_mine') });
		expect(problems(p)).toMatch(/block fix_mine is craftedOnly but no recipe makes it/);
		expect(problems(fixturePack())).not.toMatch(/fix_item is craftedOnly/);
	});

	it('an item-only block must be a plain row', () => {
		const rows = fixturePack().blocks;
		const bad = { ...rows[0], itemOnly: true };
		expect(problems(fixturePack({ blocks: [bad, ...rows.slice(1)] }))).toMatch(/block fix_gun is itemOnly but is not a plain row/);
	});

	it('every trackedBlocks name must be a row of the pack', () => {
		expect(problems(fixturePack({ trackedBlocks: ['fix_gun', 'ghost'] }))).toMatch(/trackedBlocks: ghost is not a row of this pack/);
	});
});

describe('checkPack: tiles and the atlas budget (spec §3.3, §3.4)', () => {
	it('a block tile with no derived row is refused', () => {
		const p = fixturePack();
		const rows = { ...p.derivedTextures };
		delete rows.fix_plain;
		expect(problems(fixturePack({ derivedTextures: rows }))).toMatch(/tile fix_plain has no row in derivedTextures/);
	});

	it('a derived row whose source is not a real PNG in src/assets/blocks is refused (derived-from-derived is not supported)', () => {
		const p = fixturePack();
		expect(problems(fixturePack({ derivedTextures: { ...p.derivedTextures, fix_plain: { source: 'fix_item', tint: [1, 2, 3] } } }))).toMatch(/tile fix_plain: source fix_item is not a PNG in src\/assets\/blocks/);
		expect(problems(fixturePack({ derivedTextures: { ...p.derivedTextures, fix_plain: { source: 'no_such_png', tint: [1, 2, 3] } } }))).toMatch(/source no_such_png is not a PNG/);
	});

	it('a derived row that no block uses is refused (it would cost an atlas tile for nothing)', () => {
		const p = fixturePack();
		expect(problems(fixturePack({ derivedTextures: { ...p.derivedTextures, fix_spare: { source: 'stone', tint: [1, 2, 3] } } }))).toMatch(/tile fix_spare is in derivedTextures but no block uses it/);
	});

	it('core + all compiled packs must fit the 1024-tile atlas', () => {
		const tight: CheckContext = { ...ctx, atlasCoreTileCount: 1024 - 5 };
		const bad = checkPacks([fixturePack()], [], tight).join('\n');
		expect(bad).toMatch(/atlas over budget: 1019 core tiles \+ \d+ pack tiles > 1024/);
		expect(checkPacks([fixturePack()], [], { ...ctx, atlasCoreTileCount: 1024 - 40 }).join('\n')).not.toMatch(/atlas/);
	});

	it('atlasMargin counts a tile once, however many blocks use it, and the core is the same count as the built atlas', () => {
		const p = fixturePack();
		expect(atlasMargin([p], ctx)).toBe(1024 - ctx.atlasCoreTileCount - Object.keys(p.derivedTextures).length);
		// Two packs that use one extra tile name each add two.
		const q = definePack({ ...p, name: 'fox', derivedTextures: { fox_plain: { source: 'stone', tint: [1, 2, 3] } }, blocks: [{ ...p.blocks[2], name: 'fox_plain', tiles: plainTile('fox_plain', 'stone', [1, 2, 3]).tiles }] });
		expect(atlasMargin([q], ctx)).toBe(1024 - ctx.atlasCoreTileCount - 1);
	});
});

describe('the compiled packs pass the check', () => {
	it('ACTIVE_PACKS (the test pack under the dev flag) have no problem', () => {
		// Catches a bad row in a real pack: the same function that runs the fixtures runs over what the game compiles.
		const shipped = ACTIVE_PACKS.filter((p) => !isDevPack(p)), dev = ACTIVE_PACKS.filter(isDevPack);
		expect(shipped).toEqual([...SHIPPED_PACKS]);
		expect(dev.map((p) => p.name)).toEqual(['probe']);
		expect(checkPacks(shipped, dev, real)).toEqual([]);
	});

	it('the atlas has room: the margin is positive and printed', () => {
		const margin = atlasMargin([...ACTIVE_PACKS], real);
		expect(margin).toBeGreaterThan(0);
		console.log(`atlas margin with the compiled packs: ${margin} tiles of 1024`);
	});
});
