import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { LoadedAtlas } from '../engine/render/atlas';
import { QUESTS, type Release } from '../game/quests';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { boardView } from './quest-model';
import { QuestBoard } from './quest-board';

const atlas = {
	pngUrl: 'atlas.png', size: 1024, tileSize: 16,
	tileRect: () => ({ u: 0, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
} as unknown as LoadedAtlas;
const R1: ReadonlySet<Release> = new Set<Release>(['R1']);
const START = QUESTS.filter((q) => q.group === 'start').map((q) => q.id);

let undo: () => void;
beforeEach(() => { undo = installFakeDom(); });
afterEach(() => undo());

function build() {
	const container = new FakeEl('div');
	const board = new QuestBoard(container as unknown as HTMLElement, atlas);
	const root = board.root as unknown as FakeEl;
	const q = (cls: string) => root.find((e) => e.has(cls));
	return { board, root, q, container };
}

describe('QuestBoard', () => {
	it('draws the nine first-hour steps, the current one marked, until all are done', () => {
		// Catches: a missing step, no mark on the current one, a mark on a done one.
		const h = build();
		h.board.setView(boardView(new Set(['ob_dig', 'ob_planks']), R1, null));
		expect(h.root.id).toBe('quest-board');
		expect(h.q('qb-step')).toHaveLength(9);
		expect(h.q('qb-step').filter((e) => e.has('current')).map((e) => e.dataset.quest)).toEqual(['ob_bench']);
		expect(h.q('qb-step').filter((e) => e.has('done')).map((e) => e.dataset.quest)).toEqual(['ob_dig', 'ob_planks']);
		expect(h.q('qb-count')[0].textContent).toBe(`2 of ${QUESTS.filter((x) => x.release === 'R1').length} quests done`);
		h.board.setView(boardView(new Set(START), R1, null));
		expect(h.q('qb-step')).toHaveLength(0);
	});
	it('draws up to three chain cards with label and line, and the goals only when given', () => {
		const h = build();
		h.board.setView(boardView(new Set(START.slice(0, 7)), R1, null));
		expect(h.q('qb-card')).toHaveLength(0); // the first hour is not over
		h.board.setView(boardView(new Set(START), R1, null));
		const cards = h.q('qb-card');
		expect(cards.map((c) => c.dataset.quest)).toEqual(['stone_stone_polish_learn', 'wood_wood_graft_learn', 'work_work_books_learn', 'big_house']);
		expect(cards[0].find((e) => e.has('qb-label'))[0].textContent).toBe('Learn Shiny Stone');
		expect(cards[0].find((e) => e.has('qb-line'))[0].textContent).toBe('Shiny granite, diorite and andesite.');
		const headings = h.q('qb-heading').map((e) => e.textContent);
		expect(headings).toEqual(['Next up', 'Big goals']);
	});
	it('a Pin tap on a card calls onPin with quest:<id>', () => {
		// Catches: a Pin that sends the label, a button that bubbles, a button that is missing.
		const h = build();
		const pins: string[] = [];
		h.board.onPin = (p) => pins.push(p);
		h.board.setView(boardView(new Set(START), R1, null));
		const card = h.q('qb-card')[1];
		card.find((e) => e.has('qb-pin'))[0].fire('click');
		expect(pins).toEqual(['quest:wood_wood_graft_learn']);
	});
	it('the current first-hour step has a Pin button; a future step and a done step have none', () => {
		const h = build();
		const pins: string[] = [];
		h.board.onPin = (p) => pins.push(p);
		h.board.setView(boardView(new Set(['ob_dig']), R1, null));
		const withPin = h.q('qb-step').filter((e) => e.find((c) => c.has('qb-pin')).length > 0).map((e) => e.dataset.quest);
		expect(withPin).toEqual(['ob_planks']);
		h.q('qb-pin')[0].fire('click');
		expect(pins).toEqual(['quest:ob_planks']);
	});
	it('the pinned item has an outline and an Unpin button that sends none', () => {
		const h = build();
		const pins: string[] = [];
		h.board.onPin = (p) => pins.push(p);
		h.board.setView(boardView(new Set(START), R1, { kind: 'quest', id: 'wood_wood_graft_learn' }));
		const pinned = h.q('pinned');
		expect(pinned.map((e) => e.dataset.quest)).toEqual(['wood_wood_graft_learn']);
		const btn = pinned[0].find((e) => e.has('qb-pin'))[0];
		expect(btn.textContent).toBe('Unpin');
		btn.fire('click');
		expect(pins).toEqual(['none']);
		expect(h.q('qb-pin').filter((b) => b.textContent === 'Pin').length).toBeGreaterThan(0);
	});
	it('a view that is unchanged does not rebuild the DOM; a changed one does', () => {
		const h = build();
		h.board.setView(boardView(new Set(START), R1, null));
		const first = h.q('qb-card')[0];
		h.board.setView(boardView(new Set(START), R1, null));
		expect(h.q('qb-card')[0]).toBe(first);
		h.board.setView(boardView(new Set(START), R1, { kind: 'quest', id: 'stone_stone_polish_learn' }));
		expect(h.q('qb-card')[0]).not.toBe(first);
	});
});
