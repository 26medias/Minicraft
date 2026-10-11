import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ACTIVE_PACKS, activePackNames, mpActivePacks, hasFacingBlocks, packBlocks, packByName, packRecipes, packTabs } from './registry';
import { fixturePack } from './pack-fixture';
import { definePack } from './types';

const pack = fixturePack();
const blocks = packBlocks([pack]);
const byId = (id: number) => blocks.find((b) => b.id === id)!;

describe('packBlocks (spec §3.2)', () => {
	it('expands 8 + 2 + 1 + 1 rows at the exact ids, base first, nothing else', () => {
		// Catches an id formula that is off (a saved variant id would turn into another block) and a lost row.
		expect(blocks.map((b) => b.id)).toEqual([5000, 5001, 5002, 5003, 5004, 5005, 5006, 5007, 5008, 5009, 5010, 5011]);
		expect(blocks.map((b) => b.name)).toEqual([
			'fix_gun', 'fix_gun__e', 'fix_gun__s', 'fix_gun__w', 'fix_gun__n_empty', 'fix_gun__e_empty', 'fix_gun__s_empty', 'fix_gun__w_empty',
			'fix_mine', 'fix_mine__empty', 'fix_plain', 'fix_item',
		]);
	});

	it('a facing id is base + facing + 4 × empty, with facing 0..3 = N, E, S, W', () => {
		for (let f = 0; f < 4; f++) {
			expect(byId(5000 + f).variant).toEqual({ facing: f, empty: false });
			expect(byId(5004 + f).variant).toEqual({ facing: f, empty: true });
		}
	});

	it('the front tile sits on nz for N, px for E, pz for S, nx for W; the top carries that facing\'s arrow; the bottom is the side tile', () => {
		// Catches a front on the wrong side: the block would face the player instead of away, or sideways.
		const t = { n: 'fix_gun_top_n', e: 'fix_gun_top_e', s: 'fix_gun_top_s', w: 'fix_gun_top_w' };
		const front: Array<['nz' | 'px' | 'pz' | 'nx', string]> = [['nz', t.n], ['px', t.e], ['pz', t.s], ['nx', t.w]];
		front.forEach(([face, top], f) => {
			const tex = byId(5000 + f).textures as Record<string, string>;
			expect(tex.kind).toBe('six');
			for (const k of ['px', 'nx', 'pz', 'nz']) expect(tex[k], `facing ${f} ${k}`).toBe(k === face ? 'fix_gun_front' : 'fix_gun_side');
			expect(tex.py).toBe(top);
			expect(tex.ny).toBe('fix_gun_side');
			const empty = byId(5004 + f).textures as Record<string, string>;
			for (const k of ['px', 'nx', 'pz', 'nz']) expect(empty[k], `empty facing ${f} ${k}`).toBe(k === face ? 'fix_gun_front_empty' : 'fix_gun_side_empty');
			expect(empty.py).toBe(`${top}_empty`);
			expect(empty.ny).toBe('fix_gun_side_empty');
		});
	});

	it('variants copy hardness, light, sound and label from the base; only non-base variants have variantOf', () => {
		for (let id = 5000; id <= 5007; id++) {
			const b = byId(id);
			expect([b.hardness, b.lightLevel, b.sound, b.label, b.lightFilter, b.solid]).toEqual([2, 3, 'wood', 'Fix Gun', 15, true]);
			expect(b.variantOf, String(id)).toBe(id === 5000 ? undefined : 'fix_gun');
		}
	});

	it('empty-only is two ids with facing null; plain and item rows are one id with no variant fields', () => {
		expect(byId(5008).variant).toEqual({ facing: null, empty: false });
		expect(byId(5009).variant).toEqual({ facing: null, empty: true });
		expect(byId(5008).variantOf).toBeUndefined();
		expect(byId(5009).variantOf).toBe('fix_mine');
		expect((byId(5009).textures as Record<string, string>).nz).toBe('fix_mine_front_empty');
		expect((byId(5008).textures as Record<string, string>).py).toBe('fix_mine_top');
		expect(byId(5008).textures).toEqual({ kind: 'six', px: 'fix_mine_side', nx: 'fix_mine_side', py: 'fix_mine_top', ny: 'fix_mine_side', pz: 'fix_mine_side', nz: 'fix_mine_front' });
		expect(byId(5009).textures).toEqual({ kind: 'six', px: 'fix_mine_side_empty', nx: 'fix_mine_side_empty', py: 'fix_mine_top_empty', ny: 'fix_mine_side_empty', pz: 'fix_mine_side_empty', nz: 'fix_mine_front_empty' });
		expect(byId(5010).variant).toBeUndefined();
		expect(byId(5010).textures).toEqual({ kind: 'uniform', all: 'fix_plain' });
		expect(byId(5011).variantOf).toBeUndefined();
	});

	it('defaults: solid, opaque, light filter 15, no liquid, group other; a transparent row filters 0', () => {
		expect(byId(5008)).toMatchObject({ solid: true, transparent: false, translucent: false, lightFilter: 15, lightLevel: 0, liquid: 'none', group: 'other', hardness: 1 });
		expect(byId(5010)).toMatchObject({ transparent: true, lightFilter: 0 });
	});

	it('a row with no id in ids.json is refused with the row name (the generator was not run)', () => {
		const bad = fixturePack({ ids: { fix_gun: 5000 } });
		expect(() => packBlocks([bad])).toThrow(/fix_mine/);
	});
});

describe('packRecipes and packTabs (spec §3.1, §5)', () => {
	const recipes = packRecipes([pack]);

	it('puts a pack recipe on the tab <pack>:<local id>, and turns each research into a recipe whose output is the research', () => {
		// Catches a local tab id leaking out unprefixed (two packs could then share a tab) and a research that is not a recipe.
		expect(recipes.map((r) => [r.id, r.tab])).toEqual([
			['fix_research', 'fix:research'], ['fix_plain', 'fix:defence'], ['fix_mine', 'fix:defence'], ['fix_gun', 'fix:defence'],
		]);
		const research = recipes[0];
		expect(research.output).toEqual({ kind: 'research', id: 'fix_research' });
		expect(research.needs).toEqual(pack.research[0].needs);
		expect(recipes[3].requires).toEqual(['fix_research']);
		expect(recipes[3].output).toEqual({ kind: 'block', name: 'fix_gun', count: 1 });
	});

	it('a research with requires keeps them on its recipe', () => {
		const p = fixturePack({ research: [{ id: 'a', label: 'A', tier: 1, needs: [], }, { id: 'b', label: 'B', tier: 2, needs: [], requires: ['a'] }] });
		const rs = packRecipes([p]);
		expect(rs.find((r) => r.id === 'b')!.requires).toEqual(['a']);
		expect(rs.find((r) => r.id === 'a')!.requires).toBeUndefined();
	});

	it('tabs are <pack>:<id> with title and iconBlock, in the order declared', () => {
		expect(packTabs([pack])).toEqual([
			{ id: 'fix:research', title: 'Research', iconBlock: 'fix_plain' },
			{ id: 'fix:defence', title: 'Defence', iconBlock: 'fix_gun' },
		]);
	});

	it('no packs, nothing', () => {
		expect(packBlocks([])).toEqual([]);
		expect(packRecipes([])).toEqual([]);
		expect(packTabs([])).toEqual([]);
	});
});

describe('activePackNames (ruling A2)', () => {
	it('is [] in multiplayer even with a pack on in the save, and the enabled names in solo', () => {
		// Catches a multiplayer world running solo packs: the server would see edits no other player can explain.
		const save = { mods: { enabled: ['probe', 'ghost'] } };
		expect(activePackNames(save, true)).toEqual([]);
		expect(activePackNames(save, false)).toEqual(['probe', 'ghost']);
	});
	it('is [] for a world that never had a pack, and returns a copy', () => {
		expect(activePackNames({}, false)).toEqual([]);
		const enabled = ['probe'];
		const out = activePackNames({ mods: { enabled } }, false);
		out.push('x');
		expect(enabled).toEqual(['probe']);
	});
});

describe('hasFacingBlocks', () => {
	it('is true for a pack with a facing row, false for packs without one and for none', () => {
		const plainOnly = definePack({ ...fixturePack(), blocks: fixturePack().blocks.filter((b) => b.form === 'plain') });
		expect(hasFacingBlocks([pack])).toBe(true);
		expect(hasFacingBlocks([plainOnly])).toBe(false);
		expect(hasFacingBlocks([])).toBe(false);
	});
	it('defaults to the compiled packs: the root project has the test pack, which has a facing row', () => {
		expect(packByName('probe').blocks.some((b) => b.form === 'facing')).toBe(true);
		expect(ACTIVE_PACKS.length).toBeGreaterThanOrEqual(2);
		expect(hasFacingBlocks()).toBe(true);
	});
});

describe('mpActivePacks (spec C section 8)', () => {
	const siege = packByName('siege'), probe = packByName('probe');
	const both = [siege, probe];

	it('a pack is on when the world lists it, this build knows it and the player switched it on', () => {
		expect(mpActivePacks(['siege'], { on: ['siege'] }, both)).toEqual(['siege']);
		expect(mpActivePacks(['siege', 'probe'], { on: ['probe', 'siege'] }, both)).toEqual(['siege', 'probe']);   // in pack order
	});

	it('the player switch off gives []: the world list alone turns nothing on', () => {
		// Catches packs taken from welcome.mods alone: a child who never switched it on would get the recipes and the rows.
		expect(mpActivePacks(['siege'], { on: [] }, both)).toEqual([]);
		expect(mpActivePacks(['siege'], undefined, both)).toEqual([]);
		expect(mpActivePacks(['siege'], { on: ['probe'] }, both)).toEqual([]);   // switched on, but not listed here
	});

	it('an old server (no welcome.mods) or an empty list gives []', () => {
		expect(mpActivePacks(undefined, { on: ['siege'] }, both)).toEqual([]);
		expect(mpActivePacks([], { on: ['siege'] }, both)).toEqual([]);
	});

	it('a name this build does not know is dropped, and a malformed switch reads as off', () => {
		expect(mpActivePacks(['nope'], { on: ['nope'] }, both)).toEqual([]);
		expect(mpActivePacks(['siege'], { on: 'siege' as unknown as string[] }, both)).toEqual([]);
		expect(mpActivePacks(['siege'], { on: null as unknown as string[] }, both)).toEqual([]);
	});

	it('defaults to the compiled packs', () => {
		expect(mpActivePacks(['siege'], { on: ['siege'] })).toEqual(['siege']);
	});

	it('activePackNames(save, true) stays [] for a solo save that lists packs, in multiplayer', () => {
		expect(activePackNames({ mods: { enabled: ['siege'] } }, true)).toEqual([]);
		expect(activePackNames({ mods: { enabled: ['siege'] } }, false)).toEqual(['siege']);
	});
});

/** Every .test.ts file under src/ and mods/. */
function testFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const p = join(dir, e.name);
		if (e.isDirectory()) return e.name === 'node_modules' ? [] : testFiles(p);
		return /\.test\.ts$/.test(p) ? [p] : [];
	});
}

describe('tests pick a compiled pack by name (the order differs between the pending and the shipped state)', () => {
	it('no test indexes ACTIVE_PACKS by position or counts it as one pack', () => {
		// Catches a new test written for the one-pack world: `[probe, siege]` becomes `[siege, probe]` when the siege ships, and it goes red then.
		const self = 'src/mods/registry.test.ts';
		const bad = [...testFiles('src'), ...testFiles('mods')].filter((f) => f !== self).flatMap((f) => {
			const src = readFileSync(f, 'utf8');
			return /ACTIVE_PACKS\[\d/.test(src) || /ACTIVE_PACKS\.length\)\.toBe\(1\)/.test(src) ? [f] : [];
		});
		expect(bad).toEqual([]);
	});
});
