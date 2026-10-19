import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { QuestTracker, TRACKER_HIDDEN_KEY, type TrackerStorage } from './quest-tracker';
import type { TrackerView } from './quest-model';

const atlas = {
	pngUrl: 'atlas.png', size: 1024, tileSize: 16,
	tileRect: () => ({ u: 16, v: 32, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
} as unknown as LoadedAtlas;

let undo: () => void;
beforeEach(() => { undo = installFakeDom(); });
afterEach(() => undo());

const pic = { kind: 'block' as const, id: BLOCK_BY_NAME.oak_planks.id };
const planks: TrackerView = {
	kind: 'quest', id: 'ob_planks', label: 'Make 8 Planks', line: 'Make 8 Planks', picture: pic, done: false,
	rows: [{ picture: pic, label: 'Oak Planks', have: 5, need: 8, short: true }],
};
const memory = (start: Record<string, string> = {}): TrackerStorage & { data: Record<string, string> } => {
	const data = { ...start };
	return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
};
const throwing: TrackerStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };

function build(storage: TrackerStorage | null = memory()) {
	const container = new FakeEl('div');
	const tracker = new QuestTracker(container as unknown as HTMLElement, atlas, storage);
	const root = tracker.root as unknown as FakeEl;
	const q = (cls: string) => root.find((e) => e.has(cls));
	return { tracker, root, q, container };
}

describe('QuestTracker', () => {
	it('is #quest-tracker, a child of the container, and draws nothing for a null view', () => {
		const h = build();
		expect(h.root.id).toBe('quest-tracker');
		expect(h.container.children).toContain(h.root);
		expect(h.root.style.display).toBe('none');
		expect(h.root.children).toHaveLength(0);
		h.tracker.setView(null);
		expect(h.root.style.display).toBe('none');
	});
	it('draws the label and one qt-row per row, with the have / need text', () => {
		// Catches: a label that is missing, a row count that does not follow the view, a lost count.
		const h = build();
		h.tracker.setView(planks);
		expect(h.root.style.display).toBe('');
		expect(h.q('qt-label')[0].textContent).toBe('Make 8 Planks');
		expect(h.q('qt-line')).toHaveLength(0); // the line repeats the label: not drawn twice
		expect(h.q('qt-row')).toHaveLength(1);
		expect(h.q('qt-row-count')[0].textContent).toBe('5 / 8');
		expect(h.q('qt-row-name')[0].textContent).toBe('Oak Planks');
		expect(h.q('qt-row')[0].has('short')).toBe(true);
		h.tracker.setView({ ...planks, rows: [{ ...planks.rows[0] }, { ...planks.rows[0], label: 'Stone', have: 9, need: 4, short: false }] });
		expect(h.q('qt-row')).toHaveLength(2);
		expect(h.q('qt-row')[1].has('short')).toBe(false);
		h.tracker.setView(null);
		expect(h.root.children).toHaveLength(0);
	});
	it('a line that differs from the label is drawn under it; a done view has a check and no row', () => {
		const h = build();
		h.tracker.setView({ ...planks, label: 'Learn Shiny Stone', line: 'Shiny granite, diorite and andesite.' });
		expect(h.q('qt-line')[0].textContent).toBe('Shiny granite, diorite and andesite.');
		h.tracker.setView({ ...planks, done: true, rows: [] });
		expect(h.q('qt-label')[0].textContent).toContain('✓');
		expect(h.q('qt-row')).toHaveLength(0);
		expect(h.root.has('qt-done')).toBe(true);
	});
	it('paints the picture of the view from the atlas', () => {
		const h = build();
		h.tracker.setView(planks);
		expect(h.q('qt-pic')[0].style.backgroundImage).toBe('url(atlas.png)');
		expect(h.q('qt-row-pic')[0].style.backgroundImage).toBe('url(atlas.png)');
	});
	it('a tap on the body calls onOpen with the view; a tap on nothing (null view) calls nothing', () => {
		// Catches: no tap handler, a handler that sends the wrong view.
		const h = build();
		const opened: TrackerView[] = [];
		h.tracker.onOpen = (v) => opened.push(v);
		h.root.fire('click');
		expect(opened).toEqual([]);
		h.tracker.setView(planks);
		h.root.fire('click');
		expect(opened).toEqual([planks]);
	});
	it('the × hides the tracker, remembers it, and does not open the I screen', () => {
		// Catches: a × that bubbles into onOpen, a hide that is not saved.
		const storage = memory();
		const h = build(storage);
		const opened: TrackerView[] = [];
		h.tracker.onOpen = (v) => opened.push(v);
		h.tracker.setView(planks);
		let stopped = 0;
		h.q('qt-hide')[0].fire('click', { stopPropagation: () => { stopped++; } }); // the fake DOM does not bubble: the stop is what keeps the tap off the body
		expect(stopped).toBe(1);
		expect(opened).toEqual([]);
		expect(h.tracker.isHidden).toBe(true);
		expect(h.root.style.display).toBe('none');
		expect(storage.data[TRACKER_HIDDEN_KEY]).toBe('1');
		h.tracker.setView({ ...planks, rows: [] }); // a new view while hidden stays hidden
		expect(h.root.style.display).toBe('none');
		h.tracker.setHidden(false);
		expect(h.root.style.display).toBe('');
		expect(storage.data[TRACKER_HIDDEN_KEY]).toBe('0');
	});
	it('reads the hidden state from the storage at start', () => {
		// Catches: a tracker that comes back after every reload.
		const h = build(memory({ [TRACKER_HIDDEN_KEY]: '1' }));
		h.tracker.setView(planks);
		expect(h.tracker.isHidden).toBe(true);
		expect(h.root.style.display).toBe('none');
		expect(build(memory({ [TRACKER_HIDDEN_KEY]: '0' })).tracker.isHidden).toBe(false);
	});
	it('a storage that throws leaves the tracker visible, and hiding still works for this page', () => {
		// Catches: an uncaught throw from localStorage (a private window) that stops the game.
		const h = build(throwing);
		h.tracker.setView(planks);
		expect(h.tracker.isHidden).toBe(false);
		expect(h.root.style.display).toBe('');
		h.q('qt-hide')[0].fire('click');
		expect(h.tracker.isHidden).toBe(true);
		expect(build(null).tracker.isHidden).toBe(false);
	});
	it('an unchanged view does not rebuild the DOM', () => {
		const h = build();
		h.tracker.setView(planks);
		const first = h.q('qt-label')[0];
		h.tracker.setView({ ...planks });
		expect(h.q('qt-label')[0]).toBe(first);
	});
});

describe('the tracker style', () => {
	const css = readFileSync(new URL('./ui.css', import.meta.url), 'utf8');
	/** The body of the first rule with exactly this selector. */
	const rule = (sel: string) => new RegExp(`${sel.replace(/[.#]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
	it('sits fixed at the left edge, under the mods HUD (top 48px), above nothing of the HUD and under the I screen (15)', () => {
		const r = rule('#quest-tracker');
		expect(r).toMatch(/position:\s*fixed/);
		expect(r).toMatch(/left:\s*12px/);
		const top = /top:\s*(\d+)px/.exec(r);
		expect(top).not.toBeNull();
		expect(Number(top![1])).toBeGreaterThanOrEqual(120); // 48 + room for the world name and a few mod rows
		expect(Number(/z-index:\s*(\d+)/.exec(r)![1])).toBeLessThan(15);
	});
});
