// Mod system S8.4: the Esc menu's items are a pure function of "are packs compiled in" (ruling A8). With none the items equal the
// Playwright-captured golden; with packs a "Mods" entry follows Graphics. The DOM class uses the same function (fake DOM below).
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { modsEntryName, PauseMenu, pauseMenuItems } from './pause-menu';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import golden from '../mods/nopack.golden.json';

/** A FakeEl that finds descendants by `#id`, as PauseMenu's focus calls need. */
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

function renderCard(setup: (m: PauseMenu) => void = () => {}) {
	const container = new El('div');
	const menu = new PauseMenu(container as unknown as HTMLElement, () => []);
	setup(menu);
	menu.open('Paused');
	const card = container.children[0].children[0] as El;
	return { menu, card, buttons: card.find((e) => e.tag === 'button').map((b) => b.id), links: card.find((e) => e.tag === 'a').map((a) => a.id) };
}

const ONE = [{ label: 'Treasure Siege' }];
const TWO = [{ label: 'Treasure Siege' }, { label: 'Probe' }];

describe('pauseMenuItems (pure)', () => {
	it('with no pack it is the golden: five buttons, one link, no Mods', () => {
		const items = pauseMenuItems([]);
		expect(items.buttons).toEqual(golden.pauseMenuItems.buttons);
		expect(items.links).toEqual(golden.pauseMenuItems.links);
		expect(items.buttons.some((b) => /mods/i.test(b.text) || b.id === 'pause-mods')).toBe(false);
	});

	it('with two packs it is the golden plus a "Mods" entry right after Graphics', () => {
		const items = pauseMenuItems(TWO);
		expect(items.buttons.map((b) => b.id)).toEqual(['pause-resume', 'pause-controls', 'pause-audio', 'pause-graphics', 'pause-mods', 'pause-quit']);
		expect(items.buttons.find((b) => b.id === 'pause-mods')).toEqual({ id: 'pause-mods', text: 'Mods', disabled: false });
		expect(items.buttons.filter((b) => b.id !== 'pause-mods')).toEqual(golden.pauseMenuItems.buttons);
		expect(items.links).toEqual(golden.pauseMenuItems.links);
	});

	it('with exactly one pack the entry is named after the pack and keeps the id pause-mods (siege B10)', () => {
		// Catches the name hard-coded as "Mods" (the kid would see a word he does not know) or the id renamed (the e2e and the golden use it).
		const items = pauseMenuItems(ONE);
		expect(items.buttons.find((b) => b.id === 'pause-mods')).toEqual({ id: 'pause-mods', text: 'Treasure Siege', disabled: false });
		expect(items.buttons.map((b) => b.id)).toEqual(['pause-resume', 'pause-controls', 'pause-audio', 'pause-graphics', 'pause-mods', 'pause-quit']);
		expect(items.buttons.filter((b) => b.id !== 'pause-mods')).toEqual(golden.pauseMenuItems.buttons);
		expect(modsEntryName(ONE)).toBe('Treasure Siege');
		expect(modsEntryName(TWO)).toBe('Mods');
		expect(modsEntryName([])).toBe('Mods');
	});

	it('a call does not share state with the next one', () => {
		pauseMenuItems(TWO).buttons.pop();
		expect(pauseMenuItems(TWO).buttons).toHaveLength(6);
		expect(pauseMenuItems([]).buttons).toHaveLength(5);
	});
});

describe('PauseMenu draws the items of pauseMenuItems', () => {
	it('solo with the Mods panel wired (two packs are compiled in the root project): Mods sits after Graphics', () => {
		const { buttons } = renderCard((m) => { m.modsPanel = () => {}; });
		expect(buttons).toEqual(['pause-resume', 'pause-controls', 'pause-audio', 'pause-graphics', 'pause-mods', 'pause-quit']);
	});

	it('without the panel (multiplayer: no host) there is no Mods entry, and the card is the golden', () => {
		const { buttons, links } = renderCard();
		expect(buttons).toEqual(golden.pauseMenuItems.buttons.map((b) => b.id));
		expect(links).toEqual(['pause-credits']);
	});

	it('multiplayer extras keep their places: Leave this kingdom after Return, voice before Quit; still no Mods', () => {
		const { buttons } = renderCard((m) => {
			m.leaveKingdomItem = () => true;
			m.voiceItem = () => ({ label: 'Talk to friends', disabled: false });
		});
		expect(buttons).toEqual(['pause-resume', 'pause-leave-kingdom', 'pause-controls', 'pause-audio', 'pause-graphics', 'pause-voice', 'pause-quit']);
	});

	it('the Mods button opens the panel view with the panel builder and a Back button; Back returns to the card', () => {
		const built: string[] = [];
		const container = new El('div');
		const menu = new PauseMenu(container as unknown as HTMLElement, () => []);
		menu.modsPanel = (card) => { built.push('built'); const d = document.createElement('div'); d.id = 'mods-panel'; card.appendChild(d as unknown as HTMLElement); };
		menu.open('Paused');
		const mods = (container.find((e) => e.id === 'pause-mods')[0]);
		(mods as unknown as { onclick: () => void }).onclick();
		expect(built).toEqual(['built']);
		expect(menu.controlsShown).toBe(true); // a sub-view is up: Esc goes back to the card
		expect(container.find((e) => e.id === 'pause-title')[0].textContent).toBe('Mods');
		expect(container.find((e) => e.id === 'mods-panel')).toHaveLength(1);
		const back = container.find((e) => e.id === 'pause-back')[0];
		(back as unknown as { onclick: () => void }).onclick();
		expect(menu.controlsShown).toBe(false);
		expect(container.find((e) => e.id === 'mods-panel')).toHaveLength(0);
	});
});

describe('PauseMenu in multiplayer: the entry follows modsPacks, read each time the card draws', () => {
	it('an empty list leaves the entry out even with a panel; one pack names the entry after the pack and keeps the id', () => {
		let listed: { label: string }[] = [];
		const { menu, buttons } = renderCard((m) => { m.modsPanel = () => {}; m.modsPacks = () => listed; });
		expect(buttons).toEqual(golden.pauseMenuItems.buttons.map((b) => b.id));
		listed = ONE;
		menu.showCard();
		const container = (menu as unknown as { root: El }).root;
		expect(container.find((e) => e.id === 'pause-mods')[0].textContent).toBe('Treasure Siege');
	});

	it('a list with no panel builder gives no entry (the panel is what the entry opens)', () => {
		const { buttons } = renderCard((m) => { m.modsPacks = () => ONE; });
		expect(buttons).not.toContain('pause-mods');
	});

	it('without modsPacks (solo) the entry is made for every compiled pack, as before', () => {
		const { buttons } = renderCard((m) => { m.modsPanel = () => {}; });
		expect(buttons).toContain('pause-mods');
	});
});

describe('PauseMenu while quitting', () => {
	it('every button is disabled, Quit reads Saving…, and the credits link is gone (as before the Mods entry)', () => {
		const container = new El('div');
		const menu = new PauseMenu(container as unknown as HTMLElement, () => []);
		menu.modsPanel = () => {};
		menu.open('Paused');
		menu.setQuitting();
		const card = container.children[0].children[0] as El;
		const buttons = card.find((e) => e.tag === 'button');
		expect(buttons.every((b) => b.disabled)).toBe(true);
		expect(card.find((e) => e.id === 'pause-quit')[0].textContent).toBe('Saving…');
		expect(card.find((e) => e.tag === 'a')).toEqual([]);
	});
});
