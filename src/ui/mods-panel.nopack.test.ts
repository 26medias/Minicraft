// No-pack parity for the Esc menu (mod system S8.4; flag OFF, production's shape): the items are the Playwright-captured golden, with
// no Mods entry, even when a Mods panel builder is wired (hasPacks = ACTIVE_PACKS.length > 0, ruling A8).
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { ACTIVE_PACKS } from '../mods/registry';
import { PauseMenu, pauseMenuItems } from './pause-menu';
import { RECIPES } from '../data/recipes.data';
import { createCraftView, modsPanelRows } from './mods-panel';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import golden from '../mods/nopack.golden.json';

class El extends FakeEl {
	querySelector<T = El>(sel: string): T | null {
		const id = sel.slice(1);
		return (this.find((e) => e.id === id)[0] ?? null) as unknown as T | null;
	}
	set innerHTML(_v: string) { this.children = []; }
}

let undo: () => void;
beforeEach(() => {
	undo = installFakeDom();
	(globalThis as unknown as { document: { createElement(t: string): El } }).document.createElement = (t) => new El(t);
});
afterEach(() => undo());

describe('no-pack parity: the Esc menu', () => {
	it('no pack is compiled in', () => {
		expect(ACTIVE_PACKS).toHaveLength(0);
	});

	it('pauseMenuItems(ACTIVE_PACKS.length > 0) is the golden', () => {
		const items = pauseMenuItems(ACTIVE_PACKS.length > 0);
		expect(items.buttons).toEqual(golden.pauseMenuItems.buttons);
		expect(items.links).toEqual(golden.pauseMenuItems.links);
	});

	it('the drawn card has exactly the golden buttons and link, even with a Mods panel wired', () => {
		const container = new El('div');
		const menu = new PauseMenu(container as unknown as HTMLElement, () => []);
		menu.modsPanel = () => {};
		menu.open(golden.pauseMenuItems.title);
		const card = container.children[0].children[0] as El;
		expect(card.find((e) => e.tag === 'button').map((b) => ({ id: b.id, text: b.textContent, disabled: b.disabled }))).toEqual(golden.pauseMenuItems.buttons);
		expect(card.find((e) => e.tag === 'a').map((a) => a.id)).toEqual(['pause-credits']);
	});
});

describe('no-pack parity: the Mods panel pieces', () => {
	it('with no pack compiled there is no row for an empty save', () => {
		expect(modsPanelRows(ACTIVE_PACKS, [], true)).toEqual([]);
	});

	it('the Craft view for any name is the golden recipes and the three golden tabs', () => {
		const view = createCraftView(RECIPES, ACTIVE_PACKS);
		for (const running of [[], ['probe']]) {
			const set = view.set(running);
			expect(set.recipes.map((r) => ({ id: r.id, tab: r.tab }))).toEqual(golden.recipes);
			expect(set.tabs.map((t) => ({ tab: t.id, title: t.title }))).toEqual(golden.craftTabs);
			expect(set.isPackOn('probe')).toBe(false);
		}
	});
});
