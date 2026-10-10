// The Esc menu in the "shipped, flag off" project (siege spec B10): exactly one pack ships, so the entry and its panel are named
// after it. The element id stays `pause-mods`. (The root project has two packs compiled and reads "Mods"; the nopack project has none.)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACTIVE_PACKS, packByName } from '../mods/registry';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { PauseMenu } from './pause-menu';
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

describe('the Esc menu with exactly one pack shipped', () => {
	it('one pack ships, so the entry reads like the pack and sits after Graphics with the id pause-mods', () => {
		// Catches the entry reading "Mods" (a word the child does not know) or losing its id (the e2e and the capture key on it).
		expect(ACTIVE_PACKS).toHaveLength(1);
		const container = new El('div');
		const menu = new PauseMenu(container as unknown as HTMLElement, () => []);
		menu.modsPanel = () => {};
		menu.open('Paused');
		const card = container.children[0].children[0] as El;
		const buttons = card.find((e) => e.tag === 'button').map((b) => ({ id: b.id, text: b.textContent }));
		expect(buttons.map((b) => b.id)).toEqual(['pause-resume', 'pause-controls', 'pause-audio', 'pause-graphics', 'pause-mods', 'pause-quit']);
		expect(buttons.find((b) => b.id === 'pause-mods')?.text).toBe(packByName('siege').label);
		expect(buttons.find((b) => b.id === 'pause-mods')?.text).toBe('Treasure Siege');
		expect(buttons.filter((b) => b.id !== 'pause-mods')).toEqual(golden.pauseMenuItems.buttons.map((b) => ({ id: b.id, text: b.text })));
	});

	it('the panel title follows the entry', () => {
		const container = new El('div');
		const menu = new PauseMenu(container as unknown as HTMLElement, () => []);
		menu.modsPanel = () => {};
		menu.open('Paused');
		(container.find((e) => e.id === 'pause-mods')[0] as unknown as { onclick: () => void }).onclick();
		expect(container.find((e) => e.id === 'pause-title')[0].textContent).toBe('Treasure Siege');
	});

	it('without the panel (multiplayer: no host) there is no entry at all', () => {
		const container = new El('div');
		const menu = new PauseMenu(container as unknown as HTMLElement, () => []);
		menu.open('Paused');
		const card = container.children[0].children[0] as El;
		expect(card.find((e) => e.tag === 'button').map((b) => b.id)).toEqual(golden.pauseMenuItems.buttons.map((b) => b.id));
	});
});
