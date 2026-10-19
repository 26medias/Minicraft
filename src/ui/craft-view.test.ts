// The Craft screen's view of the packs that run: recipes, tabs and block rows follow the running list (the Inventory is the real one).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ACTIVE_PACKS } from '../mods/registry';
import { createCraftView } from './craft-view';
import { BLOCKS } from '../data/blocks.data';
import { RECIPES } from '../data/recipes.data';
import { EARN_TAB_DEFS } from '../data/earn/branches.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { Inventory } from './inventory';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';

let undo: () => void;
beforeEach(() => { undo = installFakeDom(); });
afterEach(() => undo());

describe('createCraftView with a real Inventory (the Craft screen follows the running list)', () => {
	const atlas = {
		pngUrl: 'atlas.png', size: 1024, tileSize: 16,
		tileRect: () => ({ u: 0, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
	} as unknown as LoadedAtlas;

	function rig() {
		const view = createCraftView(RECIPES, ACTIVE_PACKS);
		const container = new FakeEl('div');
		const inv = new Inventory(container as unknown as HTMLElement, atlas, BLOCKS, RECIPES);
		const root = container.children[0];
		const apply = (running: string[]) => { const c = view.set(running); inv.setPacks(BLOCKS, c.recipes, c.tabs, c.isPackOn); };
		return {
			view, apply, inv,
			tabs: () => root.find((e) => e.has('craft-tab')).filter((b) => b.style.display !== 'none').map((b) => b.dataset.craftTab),
			tiles: () => root.find((e) => e.has('inventory-tile')).map((t) => t.dataset.block),
		};
	}

	it('pack on: its recipes resolve, its tabs show and its block rows list; the core ones stay', () => {
		const r = rig();
		r.apply(['probe']);
		expect(r.view.recipe('probe_shooter')?.id).toBe('probe_shooter');
		expect(r.view.recipe('probe_research')?.output).toEqual({ kind: 'research', id: 'probe_research' });
		expect(r.view.recipe(RECIPES[0].id)).toBe(RECIPES[0]);
		expect(r.tabs()).toEqual(expect.arrayContaining(['pickaxes', 'boom', 'toys', 'probe:research']));
		expect(r.tiles()).toContain('probe_shooter');
	});

	it('pack off again: its recipes no longer resolve, its tabs and rows go, the core ones stay', () => {
		const r = rig();
		r.apply(['probe']);
		r.apply([]);
		expect(r.view.recipe('probe_shooter')).toBeUndefined();
		expect(r.view.recipe(RECIPES[0].id)).toBe(RECIPES[0]);
		expect(r.tabs().some((t) => t!.startsWith('probe:'))).toBe(false);
		expect(r.tabs()).toEqual(expect.arrayContaining(['pickaxes', 'boom', 'toys']));
		expect(r.tiles()).not.toContain('probe_shooter');
	});

	it('before any pack runs the view is the core recipes only (the production shape)', () => {
		const view = createCraftView(RECIPES, ACTIVE_PACKS);
		expect(view.recipe('probe_shooter')).toBeUndefined();
		expect(view.recipe(RECIPES[0].id)).toBe(RECIPES[0]);
	});

	it('a name that is not a compiled pack changes nothing', () => {
		const r = rig();
		r.apply(['ghost']);
		expect(r.view.recipe('probe_shooter')).toBeUndefined();
		expect(r.tabs().some((t) => t!.startsWith('probe:'))).toBe(false);
	});
});

describe('createCraftView keeps the extra tabs (spec §4.2, Review Focus 2)', () => {
	it('set() returns the branch tabs every time, even when a pack is compiled in', () => {
		// Catches: refreshPacks -> inventory.setPacks replaces the tab list; without extraTabs the 11 branch tabs vanish.
		const view = createCraftView(RECIPES, ACTIVE_PACKS, EARN_TAB_DEFS);
		for (const running of [[], ACTIVE_PACKS.map((p) => p.name)]) {
			const ids = view.set(running).tabs.map((t) => t.id);
			for (const t of EARN_TAB_DEFS) expect(ids, t.id).toContain(t.id);
		}
	});
	it('without extra tabs the list is the old one', () => {
		expect(createCraftView(RECIPES, ACTIVE_PACKS).set([]).tabs.map((t) => t.id)).toEqual(['pickaxes', 'boom', 'toys', 'build']);
	});
});
