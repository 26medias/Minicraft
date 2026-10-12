import { describe, it, expect } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import pack from './pack';
import { siegeRefs } from './refs';
import { siegeRules } from './rules';
import { atlasMargin, checkPack, checkPacks, defaultContext } from '../../src/mods/check';
import { PENDING_PACKS } from '../../src/mods/pending';
import { ACTIVE_PACKS, packBlocks, packRecipes } from '../../src/mods/registry';
import { SHIPPED_ALL } from '../../src/mods/shipped';
import { definePack } from '../../src/mods/types';
import { normalizeCode } from '../../src/data/normalize-code';
import { WAVE_CODE_KEYS } from './rules/director';

const ctx = defaultContext();
const json = (f: string): Record<string, number> => JSON.parse(readFileSync(`mods/siege/${f}`, 'utf8'));

describe('the siege pack (spec B section 5)', () => {
	it('is the pack named siege: label, blurb, ids inside the shipped range, treasure on, shipped and not pending', () => {
		// Catches a pack that lost its name, its blurb, its range or its place in the shipped list (B5.2 moved it from pending to shipped).
		expect(pack.name).toBe('siege');
		expect(pack.label).toBe('Treasure Siege');
		expect(pack.blurb).toBe('Monsters walk to your Treasure Block. Build things that pop them.');
		expect(pack.idRange[0]).toBeGreaterThanOrEqual(1100);
		expect(pack.idRange[1]).toBeLessThanOrEqual(64999);
		expect(pack.usesTreasure).toBe(true);
		expect(SHIPPED_ALL).toContain(pack);
		expect(PENDING_PACKS).not.toContain(pack);
		expect(ACTIVE_PACKS).toContain(pack);
	});

	it('lists its test codes (the browser sends a multiplayer code only when it is one of these)', () => {
		// No switches (2026-10-12). Red on: a code added to the director and not to the pack (it would work in solo and be ignored in multiplayer),
		// a key that is not folded (it could never match what the browser folds), or the list emptied.
		expect(pack.codes).toEqual(['smallwave', 'mediumwave', 'bigwave', 'wavenow']);
		expect([...(pack.codes ?? [])]).toEqual([...WAVE_CODE_KEYS]);
		for (const k of pack.codes ?? []) expect(normalizeCode(k)).toBe(k);
	});

	it('tracks all five defences, the mine included', () => {
		// Catches pop_mine missing from the tracked index: the mine would never see a mob.
		expect([...pack.trackedBlocks!].sort()).toEqual(['arc_cannon', 'berry_turret', 'big_berry_turret', 'pebble_shooter', 'pop_mine']);
	});

	it('has four facing rows, one empty-only row and two plain item-only drops', () => {
		const forms = Object.fromEntries(pack.blocks.map((b) => [b.name, [b.form, b.itemOnly]]));
		expect(forms).toEqual({
			pebble_shooter: ['facing', false], berry_turret: ['facing', false], pop_mine: ['empty-only', false],
			arc_cannon: ['facing', false], big_berry_turret: ['facing', false], bone: ['plain', true], string: ['plain', true],
		});
	});

	it('draws 56 tiles, all named siege_, all on a real textured licensed PNG; every drawn picture is 8 x 7', () => {
		// 4 x 12 + 6 + 2 = 56 (spec 5.1). A tile on a missing or empty source would fail the atlas build.
		const rows = Object.entries(pack.derivedTextures);
		expect(rows).toHaveLength(56);
		for (const [name, row] of rows) {
			expect(name.startsWith('siege_'), name).toBe(true);
			expect(statSync(`src/assets/blocks/${row.source}.png`).size, row.source).toBeGreaterThan(200);
			const icon = row.over?.icon;
			if (icon && !name.includes('_top_') && !name.endsWith('_empty')) {
				expect(icon, name).toHaveLength(7);
				for (const line of icon) expect(line, name).toMatch(/^[.#]{8}$/);
			}
		}
		const named = ['siege_pebble_shooter_front', 'siege_pebble_shooter_front_empty', 'siege_pop_mine_front', 'siege_pop_mine_front_empty', 'siege_bone', 'siege_string'];
		for (const n of named) expect(pack.derivedTextures[n], n).toBeDefined();
	});

	it('uses a different source or tint for each defence, so they read apart on the hotbar', () => {
		const looks = ['pebble_shooter', 'berry_turret', 'pop_mine', 'arc_cannon', 'big_berry_turret'].map((n) => {
			const row = pack.derivedTextures[`siege_${n}_front`];
			return `${row.source}/${row.tint.join(',')}`;
		});
		expect(new Set(looks).size).toBe(5);
	});

	it('passes the pack check as a shipped pack, with the rules-data refs (models, looks, sounds)', () => {
		// Catches a bad row, an id outside the range, a model nobody uses, a look or sound that has no row.
		expect(checkPacks([pack], [], ctx, { siege: siegeRefs() })).toEqual([]);
		expect(checkPack(pack, ctx, { dev: false, refs: siegeRefs() })).toEqual([]);
	});

	it('the refs are not a formality: a missing model, look or sound row, or an unused model, fails the check', () => {
		// The mutation of the refs argument: each broken pack must be red, or the clean pass above proves nothing.
		const refs = siegeRefs();
		const msg = (p: typeof pack) => checkPack(p, ctx, { dev: false, refs }).join('\n');
		expect(msg(definePack({ ...pack, mobModels: pack.mobModels.filter((m) => m.name !== 'crawler') }))).toMatch(/uses mob model crawler/);
		expect(msg(definePack({ ...pack, projectiles: pack.projectiles.filter((m) => m.name !== 'ball') }))).toMatch(/projectile look ball/);
		expect(msg(definePack({ ...pack, sounds: pack.sounds.filter((m) => m.name !== 'treasure_lost') }))).toMatch(/plays sound treasure_lost/);
		expect(checkPack(pack, ctx, { dev: false, refs: { ...refs, models: refs.models.filter((m) => m !== 'gate') } }).join('\n')).toMatch(/mob model gate is not used/);
	});

	it('the atlas margin is positive with every compiled pack, and with the siege alone', () => {
		// Catches the pack outgrowing the 1024-tile atlas: 480 core + the test pack + 56 here.
		expect(atlasMargin([...ACTIVE_PACKS], ctx)).toBeGreaterThan(0);
		expect(atlasMargin([pack], ctx)).toBe(ctx.atlasCapacity - ctx.atlasCoreTileCount - 56);
		expect(atlasMargin([pack], ctx)).toBeGreaterThan(0);
	});

	it('draws the pack within the box budget: 20 x the biggest mob + 3 gates is at most 260', () => {
		const gate = pack.mobModels.find((m) => m.name === 'gate')!;
		const mobs = pack.mobModels.filter((m) => m.name !== 'gate');
		const total = 20 * Math.max(...mobs.map((m) => m.boxes.length)) + 3 * gate.boxes.length;
		expect(total).toBeLessThanOrEqual(260);
		expect(gate.boxes.length).toBeLessThanOrEqual(10);
	});
});

describe('the ids (the stub\'s throwaway ids must not survive)', () => {
	it('ids.json holds the real rows and no stub key', () => {
		// Catches the B0 stub ids staying in the append-only files: they would be frozen at the first release.
		const ids = json('ids.json');
		expect(Object.keys(ids).filter((k) => k.includes('stub'))).toEqual([]);
		expect(Object.keys(ids).sort()).toEqual(pack.blocks.map((b) => b.name).sort());
		expect(json('ids.lock.json')).toEqual(ids);
		expect(ids.pebble_shooter).toBe(1100);
	});

	it('every block of the pack has its ids inside the range and none is shared', () => {
		const defs = packBlocks([pack]);
		expect(defs).toHaveLength(4 * 8 + 2 + 2);
		expect(new Set(defs.map((d) => d.id)).size).toBe(defs.length);
		for (const d of defs) expect(d.id >= 1100 && d.id <= 1299, d.name).toBe(true);
	});
});

describe('the recipes and the craft tabs (spec 5.2)', () => {
	const recipes = packRecipes([pack]);
	const need = (id: string) => Object.fromEntries(recipes.find((r) => r.id === id)!.needs.map((n) => [n.anyOf[0], n.count]));

	it('the Defence tab lists the Berry Turret first, the Research tab holds the three research cards', () => {
		// Catches a re-ordered list: the first card a child sees on the Defence tab must be the one he can afford first.
		expect(pack.craftTabs.map((t) => t.id)).toEqual(['research', 'defence']);
		const defence = recipes.filter((r) => r.tab === 'siege:defence');
		expect(defence[0].id).toBe('siege_berry_turret');
		expect(defence.map((r) => r.id)).toEqual(['siege_berry_turret', 'siege_pebble_shooter', 'siege_pop_mine', 'siege_arc_cannon', 'siege_big_berry_turret']);
		expect(recipes.filter((r) => r.tab === 'siege:research').map((r) => r.id)).toEqual(['siege_shooters', 'siege_cannons', 'siege_big_berries']);
	});

	it('costs and outputs are those of the spec table', () => {
		expect(need('siege_pebble_shooter')).toEqual({ moss_block: 4, iron_ore: 2 });
		expect(need('siege_berry_turret')).toEqual({ moss_block: 6, iron_ore: 4 });
		expect(need('siege_pop_mine')).toEqual({ sand: 4, coal_ore: 2, bone: 1 });
		expect(need('siege_arc_cannon')).toEqual({ stone: 16, copper_ore: 6, bone: 2 });
		expect(need('siege_big_berry_turret')).toEqual({ moss_block: 8, gold_ore: 6, string: 2 });
		const out = (id: string) => recipes.find((r) => r.id === id)!.output;
		expect(out('siege_pebble_shooter')).toEqual({ kind: 'block', name: 'pebble_shooter', count: 2 });
		expect(out('siege_pop_mine')).toEqual({ kind: 'block', name: 'pop_mine', count: 3 });
		expect(out('siege_berry_turret')).toEqual({ kind: 'block', name: 'berry_turret', count: 1 });
		// Ores take the plain or the deepslate form.
		expect(recipes.find((r) => r.id === 'siege_berry_turret')!.needs[1].anyOf).toEqual(['iron_ore', 'deepslate_iron_ore']);
	});

	it('the research costs and texts are those of the spec table; Big Berries needs 3 string', () => {
		// Catches the v1 table (string 6): the reachability test also fails on it.
		const r = Object.fromEntries(pack.research.map((x) => [x.id, x]));
		expect(Object.keys(r)).toEqual(['siege_shooters', 'siege_cannons', 'siege_big_berries']);
		expect(pack.research.map((x) => x.tier)).toEqual([1, 2, 3]);
		expect(need('siege_shooters')).toEqual({ iron_ore: 8, stone: 24 });
		expect(need('siege_cannons')).toEqual({ iron_ore: 16, gold_ore: 4, bone: 6 });
		expect(need('siege_big_berries')).toEqual({ copper_ore: 16, gold_ore: 8, string: 3 });
		expect(r.siege_shooters.learnedText).toBe('New: Pebble Shooter, Berry Turret, Pop Mine!');
		expect(r.siege_cannons.learnedText).toBe('New: Arc Cannon!');
		expect(r.siege_big_berries.learnedText).toBe('New: Big Berry Turret!');
	});

	it('each defence needs the research that unlocks it', () => {
		const req = (id: string) => recipes.find((r) => r.id === id)!.requires;
		for (const id of ['siege_berry_turret', 'siege_pebble_shooter', 'siege_pop_mine']) expect(req(id)).toEqual(['siege_shooters']);
		expect(req('siege_arc_cannon')).toEqual(['siege_cannons']);
		expect(req('siege_big_berry_turret')).toEqual(['siege_big_berries']);
	});

	it('the first defence (the Berry Turret) costs at most 10 iron and at most 10 moss', () => {
		// Catches a first defence a child cannot afford before the first wave: iron and moss are what spawn offers.
		const n = need('siege_berry_turret');
		expect(n.iron_ore).toBeLessThanOrEqual(10);
		expect(n.moss_block).toBeLessThanOrEqual(10);
		expect(recipes.find((r) => r.id === 'siege_pebble_shooter')!.needs.find((x) => x.anyOf[0] === 'iron_ore')!.count).toBeLessThanOrEqual(10);
	});
});

describe('the rules', () => {
	it('the pack\'s rules are the composer of rules/index.ts, and asking for them builds nothing (init does the work)', () => {
		// The B3 stub pin ("init touches the API not at all") retired with the real rules in B4b: the siege is in rules/index.test.ts and the
		// simulation. What stays: the pack points at the composer, and `siegeRules()` itself is a plain object with an `init`.
		expect(pack.rules).toBe(siegeRules);
		expect(Object.keys(siegeRules())).toEqual(['init']);
	});
});
