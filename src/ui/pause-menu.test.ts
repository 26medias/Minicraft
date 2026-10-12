// The Esc menu's items equal the Playwright-captured golden in every build: there is no Mods entry (no switches, 2026-10-12).
// The DOM class uses the same function (fake DOM below).
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { PauseMenu, pauseMenuItems } from './pause-menu';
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

describe('pauseMenuItems (pure)', () => {
	it('is the golden: five buttons, one link, and no Mods entry in any build (no switches, 2026-10-12)', () => {
		// Red on: a Mods entry coming back (a pack count or a flag adds a button) or a renamed id.
		const items = pauseMenuItems();
		expect(items.buttons).toEqual(golden.pauseMenuItems.buttons);
		expect(items.links).toEqual(golden.pauseMenuItems.links);
		expect(items.buttons.some((b) => /mods|siege/i.test(b.text) || b.id === 'pause-mods')).toBe(false);
	});

	it('a call does not share state with the next one', () => {
		pauseMenuItems().buttons.pop();
		expect(pauseMenuItems().buttons).toHaveLength(5);
	});
});

describe('PauseMenu draws the items of pauseMenuItems', () => {
	it('the card is the golden, with no Mods entry', () => {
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
});

describe('PauseMenu while quitting', () => {
	it('every button is disabled, Quit reads Saving…, and the credits link is gone (as before the Mods entry)', () => {
		const container = new El('div');
		const menu = new PauseMenu(container as unknown as HTMLElement, () => []);
		menu.open('Paused');
		menu.setQuitting();
		const card = container.children[0].children[0] as El;
		const buttons = card.find((e) => e.tag === 'button');
		expect(buttons.every((b) => b.disabled)).toBe(true);
		expect(card.find((e) => e.id === 'pause-quit')[0].textContent).toBe('Saving…');
		expect(card.find((e) => e.tag === 'a')).toEqual([]);
	});
});
