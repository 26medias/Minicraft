import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { BLOCKS, BLOCK_BY_NAME } from '../data/blocks.data';
import { RECIPES } from '../data/recipes.data';
import { CORE_RESEARCH_RECIPES } from '../data/research.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { ACTIVE_PACKS } from '../mods/registry';
import { stripComments } from '../game/strip-comments.test-utils';
import { Inventory } from './inventory';
import { CRAFT_TAB_DEFS, worldCraftTabs } from './craft-model';
import { earnCraftSet } from './craft-view';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { QuestTracker } from './quest-tracker';

// U3: the info bubble hooks of the I screen (a fake DOM). Mouse enter shows it, mouse leave hides it; an earn world only.
const atlas = {
	pngUrl: 'atlas.png', size: 1024, tileSize: 16,
	tileRect: () => ({ u: 0, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
} as unknown as LoadedAtlas;
const HAND = { owned: [0], equipped: 0 };
const ROOTS = ['wood_strip', 'stone_cut', 'work_tools'];
const earn = earnCraftSet('earn');
const id = (n: string) => BLOCK_BY_NAME[n].id;

let undo: () => void;
beforeEach(() => { undo = installFakeDom(); });
afterEach(() => { undo(); vi.restoreAllMocks(); });

function rig(opts: { earn: boolean; inv?: Record<string, number>; research?: string[] } = { earn: true }) {
	const container = new FakeEl('div');
	const recipes = opts.earn ? [...RECIPES, ...earn.recipes, ...CORE_RESEARCH_RECIPES] : [...RECIPES];
	const tabs = opts.earn ? worldCraftTabs(ACTIVE_PACKS, earn.tabs) : CRAFT_TAB_DEFS;
	const inv = new Inventory(container as unknown as HTMLElement, atlas, BLOCKS, recipes, tabs);
	const root = container.children[0];
	if (opts.earn) inv.enableTabs({ research: true, quests: true });
	inv.setState({ inv: opts.inv ?? {}, tools: HAND, mustMine: opts.earn ? 'earn' : true, research: new Set(opts.earn ? (opts.research ?? ROOTS) : []) });
	inv.open();
	const q = (cls: string) => root.find((e) => e.has(cls));
	const bubbles = () => container.find((e) => e.has('info-bubble'));
	const shown = () => bubbles().filter((b) => b.style.display === 'block');
	const lines = () => shown().flatMap((b) => b.find((e) => e.has('ib-line')).map((l) => l.textContent));
	const name = () => shown().flatMap((b) => b.find((e) => e.has('ib-name')).map((l) => l.textContent));
	return { container, inv, root, q, bubbles, shown, lines, name, tile: (n: string) => q('inventory-tile').find((t) => t.dataset.block === n)! };
}

describe('the Blocks tab tiles', () => {
	it('earn world: mouse enter shows the bubble of the block, mouse leave hides it', () => {
		const h = rig();
		h.tile('granite').fire('mouseenter');
		expect(h.name()).toEqual(['Granite']);
		expect(h.lines()).toEqual(['You have none.', 'Mine it.', 'Deep underground.']);
		h.tile('granite').fire('mouseleave');
		expect(h.shown()).toEqual([]);
	});

	it('earn world: the tile has no title (one tooltip), but keeps its name for a screen reader', () => {
		const h = rig();
		expect(h.tile('granite').title).toBe('');
		expect(h.tile('granite').attrs['aria-label']).toBe('Granite');
	});

	it('earn world: setPacks after the state (main.ts order) rebuilds the tiles without a title', () => {
		const h = rig();
		h.inv.setPacks(BLOCKS, [...RECIPES, ...earn.recipes, ...CORE_RESEARCH_RECIPES], worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		expect(h.tile('granite').title).toBe('');
		h.tile('granite').fire('mouseenter');
		expect(h.name()).toEqual(['Granite']);
	});

	it('earn world: the bubble knows the count', () => {
		const h = rig({ earn: true, inv: { granite: 12 } });
		h.tile('granite').fire('mouseenter');
		expect(h.lines()[0]).toBe('You have 12.');
	});

	it('a world that is not an earn world keeps the title tooltip and builds no bubble', () => {
		const h = rig({ earn: false });
		expect(h.tile('granite').title).toBe('Granite');
		h.tile('granite').fire('mouseenter');
		expect(h.bubbles()).toEqual([]);
		expect(h.shown()).toEqual([]);
	});

	it('an earn world builds its bubble on the first hover only', () => {
		const h = rig();
		expect(h.bubbles()).toEqual([]);
		h.tile('granite').fire('mouseenter');
		expect(h.bubbles().length).toBe(1);
		h.tile('sand').fire('mouseenter');
		expect(h.bubbles().length).toBe(1);
	});

	it('the bubble is in the container (above the I screen), not inside the I screen root', () => {
		const h = rig();
		h.tile('granite').fire('mouseenter');
		expect(h.container.children).toContain(h.bubbles()[0]);
		expect(h.root.find((e) => e.has('info-bubble'))).toEqual([]);
	});
});

describe('the Craft card', () => {
	const card = (h: ReturnType<typeof rig>, output: string) => h.q('craft-card').find((c) => c.dataset.output === `block:${output}`)!;

	it('the output picture and the title show the bubble of the block it makes', () => {
		const h = rig();
		h.inv.pointAt({ tab: 'craft', id: 'e_crafting_table' });
		const c = card(h, 'crafting_table');
		c.find((e) => e.has('craft-pic'))[0].fire('mouseenter');
		expect(h.name()).toEqual(['Crafting Table']);
		expect(h.lines()).toEqual(['You have none.', 'Make it.', 'Missing: 4 Oak Planks.']);
		c.find((e) => e.has('craft-pic'))[0].fire('mouseleave');
		expect(h.shown()).toEqual([]);
		c.find((e) => e.has('craft-title'))[0].fire('mouseenter');
		expect(h.name()).toEqual(['Crafting Table']);
	});

	it('an ingredient chip shows the bubble of its FIRST accepted block, and has no title', () => {
		const h = rig();
		h.inv.pointAt({ tab: 'craft', id: 'e_crafting_table' });
		const chip = card(h, 'crafting_table').find((e) => e.has('craft-ing'))[0];
		expect(chip.title).toBe('');
		chip.fire('mouseenter');
		expect(h.name()).toEqual(['Oak Planks']); // the card accepts 5 kinds of planks: the first one
		expect(h.lines()[1]).toBe('Make it.');
		chip.fire('mouseleave');
		expect(h.shown()).toEqual([]);
	});

	it('a locked card: the dim picture shows the bubble with the card to learn', () => {
		const h = rig();
		h.inv.pointAt({ tab: 'craft', id: 'e_polished_granite' });
		const locked = h.q('craft-card').find((c) => c.dataset.recipe === 'e_polished_granite')!;
		expect(locked.has('locked')).toBe(true);
		locked.find((e) => e.has('craft-silhouette'))[0].fire('mouseenter');
		expect(h.lines()).toEqual(['You have none.', 'Make it.', 'Learn Shiny Stone to make it.']);
	});

	it('a world that is not an earn world: the chip keeps its title and no bubble is built', () => {
		const h = rig({ earn: false, inv: { oak_planks: 5 } });
		h.inv.setTab('craft');
		h.inv.setCraftTab('pickaxes');
		const chip = h.q('craft-ing')[0];
		expect(chip.title).not.toBe('');
		chip.fire('mouseenter');
		const pic = h.q('craft-card')[0].find((e) => e.has('craft-pic'))[0];
		pic.fire('mouseenter');
		expect(h.bubbles()).toEqual([]);
	});
});

describe('the Research tab', () => {
	function research() {
		const h = rig({ earn: true, inv: {}, research: ROOTS });
		h.inv.pointAt({ tab: 'research', id: 'stone_polish' });
		return h;
	}

	it('each cost chip shows the bubble of its block; granite, diorite and andesite say Mine it, where, and none held', () => {
		const h = research();
		const chips = h.q('rt-chip');
		expect(chips.length).toBe(4); // the table, granite, diorite, andesite
		const byLabel = (n: string) => chips.find((c) => (c.attrs['aria-label'] ?? '') === n)!;
		for (const n of ['Granite', 'Diorite', 'Andesite']) {
			byLabel(n).fire('mouseenter');
			expect(h.name(), n).toEqual([n]);
			expect(h.lines(), n).toEqual(['You have none.', 'Mine it.', 'Deep underground.']);
			byLabel(n).fire('mouseleave');
			expect(h.shown()).toEqual([]);
		}
	});

	it('a chip has no title (one tooltip)', () => {
		const h = research();
		for (const c of h.q('rt-chip')) expect(c.title).toBe('');
	});

	it('a tree card picture and the detail picture show the bubble of the card icon', () => {
		const h = research();
		const card = h.q('rt-card').find((c) => c.dataset.card === 'stone_polish')!;
		card.find((e) => e.has('rt-pic'))[0].fire('mouseenter');
		expect(h.name()).toEqual(['Polished Granite']);
		card.find((e) => e.has('rt-pic'))[0].fire('mouseleave');
		expect(h.shown()).toEqual([]);
		h.q('rt-detail-head')[0].find((e) => e.has('rt-pic'))[0].fire('mouseenter');
		expect(h.name()).toEqual(['Polished Granite']);
	});
});

describe('the hotbar strip', () => {
	it('a slot shows the bubble of its block; an empty slot shows nothing; the slot has no title in an earn world', () => {
		const h = rig();
		h.inv.setHotbar([id('grass_block'), 0, id('stone')], 0);
		const slots = h.q('hotbar-slot');
		expect(slots[0].title).toBe('');
		slots[0].fire('mouseenter');
		expect(h.name()).toEqual(['Grass']);
		expect(h.lines()).toEqual(['You have none.', 'Mine it.', 'Near the surface.']);
		slots[0].fire('mouseleave');
		slots[1].fire('mouseenter');
		expect(h.shown()).toEqual([]);
	});

	it('a world that is not an earn world keeps the slot title', () => {
		const h = rig({ earn: false });
		h.inv.setHotbar([id('grass_block')], 0);
		const slot = h.q('hotbar-slot')[0];
		expect(slot.title).toBe('Grass');
		slot.fire('mouseenter');
		expect(h.bubbles()).toEqual([]);
	});

	it('the title goes when the earn state arrives after the hotbar (main.ts sets the hotbar first)', () => {
		const container = new FakeEl('div');
		const inv = new Inventory(container as unknown as HTMLElement, atlas, BLOCKS, [...RECIPES, ...earn.recipes, ...CORE_RESEARCH_RECIPES], worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		inv.setHotbar([id('grass_block')], 0);
		const slot = container.children[0].find((e) => e.has('hotbar-slot'))[0];
		expect(slot.title).toBe('Grass');
		inv.setState({ inv: {}, tools: HAND, mustMine: 'earn', research: new Set(ROOTS) });
		expect(slot.title).toBe('');
	});
});

describe('the bubble goes away', () => {
	it('on a tab switch, on close, on a new state, and when the screen opens', () => {
		const h = rig();
		for (const away of [() => h.inv.setTab('craft'), () => h.inv.close(), () => h.inv.setState({ inv: { dirt: 1 }, tools: HAND, mustMine: 'earn', research: new Set(ROOTS) }), () => { h.tile('granite').fire('mouseenter'); h.inv.open(); }]) {
			h.inv.setTab('blocks');
			h.inv.open();
			h.tile('granite').fire('mouseenter');
			expect(h.shown().length).toBe(1);
			away();
			if (h.shown().length === 0) continue;
			throw new Error('the bubble stayed');
		}
	});

	it('Esc hides it before the screen closes', () => {
		const handlers: Array<(e: Record<string, unknown>) => void> = [];
		(globalThis as unknown as { window: unknown }).window = { addEventListener: (_t: string, fn: (e: Record<string, unknown>) => void) => handlers.push(fn) };
		const h = rig();
		let closed = 0;
		h.inv.onClose = () => { closed++; };
		h.tile('granite').fire('mouseenter');
		for (const fn of handlers) fn({ code: 'Escape', preventDefault() {} });
		expect(h.shown()).toEqual([]);
		expect(closed).toBe(1);
	});
});

describe('the quest tracker rows', () => {
	const pic = { kind: 'block' as const, id: id('oak_planks') };
	const view = {
		kind: 'quest' as const, id: 'ob_planks', label: 'Make 8 Planks', line: 'Make 8 Planks', picture: pic, done: false,
		rows: [{ picture: pic, label: 'Oak Planks', have: 5, need: 8, short: true }, { picture: { kind: 'icon' as const, name: 'wood_pickaxe' }, label: 'Wood Pickaxe', have: 0, need: 1, short: true }],
	};
	it('a row of a block tells onRowHover the block name on enter and null on leave; a pickaxe row has no hover', () => {
		const container = new FakeEl('div');
		const t = new QuestTracker(container as unknown as HTMLElement, atlas, null);
		const seen: Array<string | null> = [];
		t.onRowHover = (n) => { seen.push(n); };
		t.setView(view);
		const rows = (t.root as unknown as FakeEl).find((e) => e.has('qt-row'));
		expect(rows.length).toBe(2);
		rows[0].fire('mouseenter');
		rows[0].fire('mouseleave');
		rows[1].fire('mouseenter');
		expect(seen).toEqual(['oak_planks', null]);
	});

	it('main.ts wires the rows to the info bubble of the I screen', () => {
		const main = stripComments(readFileSync('src/main.ts', 'utf8'));
		expect(main).toMatch(/tracker\.onRowHover = \(name, el\) => \{\s*if \(name === null\) inventory\.hideInfo\(\);\s*else inventory\.showInfo\(name, el\);\s*\};/);
	});
});
