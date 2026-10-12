import { describe, it, expect } from 'vitest';
import { atlasMargin, checkCompiled, checkPack, checkPacks, defaultContext, type CheckContext } from './check';
import { ACTIVE_PACKS, packByName } from './registry';
import { PENDING_PACKS } from './pending';
import { fixturePack } from './pack-fixture';
import { facingTiles, plainTile } from './tiles';
import { definePack, type MobBox, type MobModelDef, type PackDef, type SoundDef } from './types';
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
		expect(problems(fixturePack({ ids: { fix_gun: 5300, fix_mine: 5008, fix_plain: 5010, fix_item: 5011 } }))).toMatch(/fix_gun__.* id 530\d is outside the range 5000-5099/);
		expect(problems(fixturePack({ idRange: [5000, 5005] }))).toMatch(/is outside the range 5000-5005/);
	});

	it('a facing row that runs into the next row is refused (dense() would crash the site at load)', () => {
		expect(problems(fixturePack({ ids: { fix_gun: 5000, fix_mine: 5004, fix_plain: 5010, fix_item: 5011 } }))).toMatch(/id 5004 is used by both/);
	});

	it('a shipped range must sit inside 1100-64999, a dev range inside 65000-65099', () => {
		expect(problems(fixturePack({ idRange: [1000, 1199] }))).toMatch(/shipped range .* must be inside 1100-64999/);
		expect(problems(fixturePack({ idRange: [1100, 70000] }))).toMatch(/shipped range .* must be inside 1100-64999/);
		expect(problems(fixturePack(), true)).toMatch(/dev range .* must be inside 65000-65099/);
	});

	it('a row with no id in ids.json is named', () => {
		expect(problems(fixturePack({ ids: { fix_gun: 5000 } }))).toMatch(/fix_mine has no id in ids.json/);
	});

	it('two packs may not share ids (ranges disjoint)', () => {
		const other = fixturePack({ name: 'fox' });
		expect(checkPacks([fixturePack(), other], [], ctx).join('\n')).toMatch(/ranges of fix and fox overlap/);
	});
});

describe('checkPack: names (spec §3.4)', () => {
	it('a block named like a core block is refused', () => {
		const p = fixturePack({ blocks: [{ ...fixturePack().blocks[2], name: 'dirt' }], ids: { dirt: 5010 }, trackedBlocks: [], recipes: [], research: [], craftTabs: [] });
		expect(problems(p)).toMatch(/block name dirt is already a core block/);
	});

	it('a generated variant name that another row already owns is refused', () => {
		const rows = fixturePack().blocks;
		const clash = { ...rows[2], name: 'fix_gun__e' };
		expect(problems(fixturePack({ blocks: [rows[0], clash], ids: { fix_gun: 5000, fix_gun__e: 5010 }, recipes: [], research: [], trackedBlocks: [], craftTabs: [] }))).toMatch(/block name fix_gun__e is used twice/);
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
		const p = fixturePack({ blocks: [{ ...rows.blocks[0], tiles: bad.tiles }], ids: { fix_gun: 5000 }, derivedTextures: bad.rows, recipes: [], research: [], trackedBlocks: [], craftTabs: [] });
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
		const dupShape = fixturePack({ research: [{ id: 'shape_2x4', label: 'A', tier: 1, needs: [one('dirt', 1)] }] });
		expect(problems(dupShape)).toMatch(/id shape_2x4 is already used by a core recipe/); // the core research of the Build tab counts too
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
	it('ACTIVE_PACKS (the test pack and the pending packs under the dev flag) have no problem', () => {
		// Catches a bad row in a real pack: the same function that runs the fixtures runs over what the game compiles.
		expect(ACTIVE_PACKS.map((p) => p.name)).toContain('probe');
		for (const p of PENDING_PACKS) expect(ACTIVE_PACKS).toContain(p);
		expect(checkCompiled(ACTIVE_PACKS, real)).toEqual([]);
	});

	it('the dev range 65000-65099 belongs to the test pack alone: a pending (or shipped) pack there is refused, the test pack outside it is refused', () => {
		// Catches pending packs being checked as dev packs (their ids would pass in the dev range and then break at release).
		const siege = packByName('siege'), probe = packByName('probe');
		expect(checkCompiled([probe, siege], real)).toEqual([]);
		const inDevRange = definePack({ ...siege, idRange: [65010, 65099], ids: Object.fromEntries(siege.blocks.map((b, i) => [b.name, 65010 + 8 * i])) });
		expect(checkCompiled([inDevRange], real).join('\n')).toMatch(/shipped range 65010-65099 must be inside 1100-64999/);
		const probeLow = definePack({ ...probe, idRange: [1200, 1299], ids: { probe_shooter: 1200, probe_mine: 1208, probe_ingredient: 1210 } });
		expect(checkCompiled([probeLow], real).join('\n')).toMatch(/dev range 1200-1299 must be inside 65000-65099/);
	});

	it('a pending pack is checked as a shipped pack, and the fixture sits clear of its range', () => {
		const siege = packByName('siege');
		expect(checkPack(siege, real, { dev: false })).toEqual([]);
		expect(checkPack(siege, real, { dev: true }).join('\n')).toMatch(/dev range/);
		const fix = fixturePack();
		expect(fix.idRange[0] > siege.idRange[1] || fix.idRange[1] < siege.idRange[0]).toBe(true);
	});

	it('the atlas has room: the margin is positive and printed', () => {
		const margin = atlasMargin([...ACTIVE_PACKS], real);
		expect(margin).toBeGreaterThan(0);
		console.log(`atlas margin with the compiled packs: ${margin} tiles of 1024`);
	});
});

describe('checkPack: the Mod API v2 rows (spec B §4)', () => {
	const box = (over: Partial<MobBox> = {}): MobBox => ({ role: 'body', size: [8, 12, 4], pos: [0, 12, 0], color: 0x40a040, ...over });
	const model = (name: string, n = 4, over: Partial<MobModelDef> = {}): MobModelDef => ({ name, scale: 1, boxes: Array.from({ length: n }, () => box()), ...over });
	const sound = (over: Partial<SoundDef['segments'][number]> = {}, name = 'pop'): SoundDef => ({ name, segments: [{ wave: 'sine', f0: 200, dur: 0.2, gain: 0.5, ...over }] });
	const good = (over: Partial<PackDef> = {}): PackDef => fixturePack({
		mobModels: [model('zed', 6), model('gate', 4, { fog: false })],
		projectiles: [{ name: 'pebble', size: 0.12, color: 0x888888 }],
		sounds: [sound(), sound({ wave: 'noise' }, 'hiss')],
		...over,
	});
	const refs = { models: ['zed', 'gate'], looks: ['pebble'], sounds: ['pop', 'hiss', 'tnt'] };
	const errs = (pack: PackDef, r?: typeof refs): string => checkPack(pack, ctx, { dev: false, refs: r }).join('\n');

	it('a valid set of rows passes, with and without the references from the rules data', () => {
		expect(checkPack(good(), ctx, { dev: false })).toEqual([]);
		expect(checkPack(good(), ctx, { dev: false, refs })).toEqual([]);
	});

	it('names are unique per kind and well formed', () => {
		expect(errs(good({ mobModels: [model('zed'), model('zed')] }))).toMatch(/mob model name zed is used twice/);
		expect(errs(good({ projectiles: [{ name: 'a', size: 0.1, color: 1 }, { name: 'a', size: 0.1, color: 1 }] }))).toMatch(/projectile name a is used twice/);
		expect(errs(good({ sounds: [sound({}, 'pop'), sound({}, 'pop')] }))).toMatch(/sound name pop is used twice/);
		expect(errs(good({ mobModels: [model('Big Zed')] }))).toMatch(/mob model name Big Zed must match/);
		expect(errs(good({ sounds: [sound({}, 'tnt')] }))).toMatch(/sound tnt is an engine sound/);
	});

	it('a box has a valid role, whole-number sizes in 1..512, whole positions, and colours inside 0..0xffffff', () => {
		const one = (b: Partial<MobBox>) => errs(good({ mobModels: [{ name: 'zed', scale: 1, boxes: [box(b)] }] }));
		expect(one({ role: 'tail' as never })).toMatch(/box 0: role tail is not one of/);
		expect(one({ size: [8.5, 12, 4] })).toMatch(/box 0: size must be three whole numbers/);
		expect(one({ size: [0, 12, 4] })).toMatch(/box 0: size must be three whole numbers/);
		expect(one({ size: [8, 600, 4] })).toMatch(/box 0: size must be three whole numbers/);
		expect(one({ pos: [0, 1.5, 0] })).toMatch(/box 0: pos must be three whole numbers/);
		expect(one({ pivot: [0, 0] as never })).toMatch(/box 0: pivot must be three whole numbers/);
		expect(one({ color: -1 })).toMatch(/box 0: color must be a whole number/);
		expect(one({ accent: 0x1000000 })).toMatch(/box 0: accent must be a whole number/);
		expect(one({ marks: [{ face: 'bottom' as never, rect: [0, 0, 1, 1], color: 1 }] })).toMatch(/mark face bottom/);
		expect(one({ marks: [{ face: 'front', rect: [0, 0, 1] as never, color: 1 }] })).toMatch(/mark rect must be four whole numbers/);
		expect(one({ marks: [{ face: 'top', rect: [0, 0, 1, 1], color: 1.5 }] })).toMatch(/mark color must be a whole number/);
		expect(one({})).toBe('');
	});

	it('a model needs a sane scale and at least one box', () => {
		expect(errs(good({ mobModels: [model('zed', 0)] }))).toMatch(/needs at least one box/);
		expect(errs(good({ mobModels: [model('zed', 2, { scale: 0 })] }))).toMatch(/scale 0 must be between/);
		expect(errs(good({ mobModels: [model('zed', 2, { scale: 9 })] }))).toMatch(/scale 9 must be between/);
	});

	it('a projectile has a size and a colour in range', () => {
		expect(errs(good({ projectiles: [{ name: 'pebble', size: 3, color: 1 }] }))).toMatch(/projectile pebble: size 3 must be between/);
		expect(errs(good({ projectiles: [{ name: 'pebble', size: 0.1, color: 0x1000000 }] }))).toMatch(/projectile pebble: color/);
	});

	it('sound parameters are in range: wave, frequencies, duration, gain, delay, total length, segment count', () => {
		const one = (s: Partial<SoundDef['segments'][number]>) => errs(good({ sounds: [sound(s)] }));
		expect(one({ wave: 'triangle' as never })).toMatch(/wave triangle must be/);
		expect(one({ f0: 5 })).toMatch(/f0 5 must be between 20 and 8000/);
		expect(one({ f0: 9000 })).toMatch(/f0 9000/);
		expect(one({ f1: 10 })).toMatch(/f1 10 must be between/);
		expect(one({ dur: 0 })).toMatch(/dur 0 must be between/);
		expect(one({ dur: 5 })).toMatch(/dur 5 must be between/);
		expect(one({ gain: 1.5 })).toMatch(/gain 1.5 must be between 0 and 1/);
		expect(one({ gain: -0.1 })).toMatch(/gain -0.1/);
		expect(one({ delay: 3 })).toMatch(/delay 3 must be between 0 and 2/);
		expect(one({ delay: 2, dur: 2 })).toMatch(/delay \+ dur is over 3 seconds/);
		expect(one({ f1: 100, delay: 0.5 })).toBe('');
		expect(errs(good({ sounds: [{ name: 'pop', segments: [] }] }))).toMatch(/needs 1 to 8 segments/);
		expect(errs(good({ sounds: [{ name: 'pop', segments: Array.from({ length: 9 }, () => sound().segments[0]) }] }))).toMatch(/needs 1 to 8 segments/);
	});

	it('the draw budget: 20 x the biggest mob model + 3 x the gate model must fit in 260 boxes; the gate has 10 boxes at most', () => {
		// 20 x 12 + 3 x 6 = 258: fits. 20 x 13 = 260 + 3 x 1 = 263: does not.
		expect(errs(good({ mobModels: [model('zed', 12), model('gate', 6)] }))).toBe('');
		expect(errs(good({ mobModels: [model('zed', 12), model('gate', 7)] }))).toMatch(/box budget: 20 x 12 \+ 3 x 7 = 261 is over the cap of 260/);
		expect(errs(good({ mobModels: [model('zed', 13), model('gate', 1)] }))).toMatch(/box budget: 20 x 13 \+ 3 x 1 = 263/);
		expect(errs(good({ mobModels: [model('zed', 4), model('gate', 11)] }))).toMatch(/mob model gate: 11 boxes; the limit is 10/);
		// The gate does not count as a mob in the maximum, and a pack with no gate budgets the mobs alone.
		expect(errs(good({ mobModels: [model('zed', 13)] }))).toBe('');
		expect(errs(good({ mobModels: [model('zed', 14)] }))).toMatch(/20 x 14 \+ 3 x 0 = 280/);
	});

	it('a single model is capped at 260 boxes', () => {
		expect(errs(good({ mobModels: [model('gate', 261)] }))).toMatch(/gate: 261 boxes is over the cap of 260/);
	});

	it('what the rules data points at must exist: models, projectile looks and sounds (tnt is the engine\'s)', () => {
		expect(errs(good(), { ...refs, models: ['zed', 'gate', 'ghost'] })).toMatch(/rules data uses mob model ghost, which is not a row of this pack/);
		expect(errs(good(), { ...refs, looks: ['pebble', 'cannonball'] })).toMatch(/rules data uses projectile look cannonball/);
		expect(errs(good(), { ...refs, sounds: ['pop', 'roar'] })).toMatch(/rules data plays sound roar/);
		expect(errs(good(), { ...refs, sounds: ['tnt'] })).toBe('');
	});

	it('a model that no rules data uses is named (only when the references are given)', () => {
		expect(errs(good(), { ...refs, models: ['zed'] })).toMatch(/mob model gate is not used by any rules data/);
		expect(errs(good())).toBe('');
	});

	it('checkPacks hands each pack its own references by name', () => {
		const p = good();
		expect(checkPacks([p], [], ctx, { fix: { ...refs, models: ['zed'] } }).join('\n')).toMatch(/mob model gate is not used/);
		expect(checkPacks([p], [], ctx, { other: { ...refs, models: [] } }).join('\n')).toBe('');
	});

	it('research learnedText is a short text', () => {
		const r = (learnedText: string) => errs(fixturePack({ research: [{ ...fixturePack().research[0], learnedText }] }));
		expect(r('New: Pebble Shooter!')).toBe('');
		expect(r('')).toMatch(/learnedText must be 1 to 120 characters/);
		expect(r('x'.repeat(121))).toMatch(/learnedText must be 1 to 120 characters/);
	});
});

describe('checkPack: multiplayer packs (spec C C26)', () => {
	it('a multiplayer pack has at most 16 research rows with ids of at most 32 characters', () => {
		const rows = (n: number, id = (i: number) => `r${i}`) => Array.from({ length: n }, (_, i) => ({ id: id(i), label: 'R', tier: 1, needs: [one('dirt', 1)] }));
		const base = fixturePack({ multiplayer: true });
		expect(checkPack({ ...base, research: rows(17) }, ctx, { dev: false }).join('\n')).toMatch(/at most 16 research rows/);
		expect(checkPack({ ...base, research: rows(2, () => 'x'.repeat(33)) }, ctx, { dev: false }).join('\n')).toMatch(/ids of at most 32 characters/);
		expect(checkPack({ ...base, research: rows(17), multiplayer: false }, ctx, { dev: false }).join('\n')).not.toMatch(/at most 16/);
	});
	it('the limits are exact: 16 rows and a 32 character id pass', () => {
		const rows = (n: number, id = (i: number) => `r${i}`) => Array.from({ length: n }, (_, i) => ({ id: id(i), label: 'R', tier: 1, needs: [one('dirt', 1)] }));
		const base = fixturePack({ multiplayer: true });
		expect(checkPack({ ...base, research: rows(16), recipes: [] }, ctx, { dev: false }).join('\n')).not.toMatch(/at most 16/);
		expect(checkPack({ ...base, research: rows(1, () => 'x'.repeat(32)) }, ctx, { dev: false }).join('\n')).not.toMatch(/at most 32/);
	});
	it('the block recipes share the 16 ids with the research rows (a block craft leaves its recipe id in the research list), and their ids are at most 32 characters', () => {
		const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, label: 'R', tier: 1, needs: [one('dirt', 1)] }));
		const base = fixturePack({ multiplayer: true });
		const blockRecipe = (id: string) => ({ id, output: { kind: 'block' as const, name: base.blocks[0].name, count: 1 }, needs: [one('dirt', 1)], tab: 'research' });
		const together = (n: number, m: number, id = (i: number) => `b${i}`) =>
			checkPack({ ...base, research: rows(n), recipes: Array.from({ length: m }, (_, i) => blockRecipe(id(i))) }, ctx, { dev: false }).join('\n');
		expect(together(10, 6)).not.toMatch(/research rows and block recipes/);     // 16 in all: exact
		expect(together(10, 7)).toMatch(/at most 16 research rows and block recipes together/);
		expect(together(0, 17)).toMatch(/at most 16 research rows and block recipes together/);
		expect(together(0, 1, () => 'x'.repeat(33))).toMatch(/block recipe ids of at most 32 characters/);
		expect(together(0, 1, () => 'x'.repeat(32))).not.toMatch(/block recipe ids of at most 32/);
		// not a multiplayer pack: no limit
		expect(checkPack({ ...base, multiplayer: false, research: rows(10), recipes: Array.from({ length: 7 }, (_, i) => blockRecipe(`b${i}`)) }, ctx, { dev: false }).join('\n')).not.toMatch(/research rows and block recipes/);
	});
	it('a pack is not multiplayer unless it says so, and the siege pack says so', () => {
		expect(fixturePack().multiplayer).toBe(false);
		expect(packByName('siege').multiplayer).toBe(true);
	});
});
