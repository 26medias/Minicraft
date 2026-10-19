import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BLOCKS } from '../data/blocks.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { bookView } from './book-model';
import { BookScreen } from './book-screen';

const atlas = {
	pngUrl: 'atlas.png', size: 1024, tileSize: 16,
	tileRect: () => ({ u: 0, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
} as unknown as LoadedAtlas;

let undo: () => void;
beforeEach(() => { undo = installFakeDom(); });
afterEach(() => undo());

function build() {
	const container = new FakeEl('div');
	const screen = new BookScreen(container as unknown as HTMLElement, atlas);
	const root = screen.root as unknown as FakeEl;
	const q = (cls: string) => root.find((e) => e.has(cls));
	return { screen, root, q, container };
}

describe('BookScreen', () => {
	it('draws 376 tiles and the count "0 / 376"', () => {
		// Catches: a book that draws 380 tiles (the four ores nobody can find), a wrong total.
		const h = build();
		h.screen.setView(bookView(BLOCKS, {}));
		expect(h.root.id).toBe('block-book');
		expect(h.q('bk-tile')).toHaveLength(376);
		expect(h.q('bk-count')[0].textContent).toBe('0 / 376');
	});
	it('the count follows the held blocks', () => {
		const h = build();
		h.screen.setView(bookView(BLOCKS, { stone: 0, dirt: 4, glass: 1 }));
		expect(h.q('bk-count')[0].textContent).toBe('3 / 376');
		expect(h.q('bk-tile').filter((t) => t.has('held'))).toHaveLength(3);
		expect(h.q('bk-tile').filter((t) => t.has('unknown'))).toHaveLength(373);
	});
	it('a held block shows its picture and its label as the title; a block never held has no title and no name anywhere', () => {
		// Catches: the name of a block he never held (the title, the data attribute or the text) — a dark cube must not say what it is.
		const h = build();
		h.screen.setView(bookView(BLOCKS, { stone: 1 }));
		const held = h.q('bk-tile').filter((t) => t.has('held'));
		expect(held).toHaveLength(1);
		expect(held[0].title).toBe('Stone');
		expect(held[0].dataset.block).toBe('stone');
		for (const t of h.q('bk-tile').filter((x) => x.has('unknown'))) {
			expect(t.title).toBe('');
			expect(t.dataset.block).toBeUndefined();
			expect(Object.keys(t.dataset)).toEqual([]);
			expect(t.textContent).toBe('');
			expect(t.attrs).toEqual({});
		}
	});
	it('a tile never held is a dark cube: it has a picture (the same atlas tile) and the unknown class, so the CSS filter makes it dark', () => {
		const h = build();
		h.screen.setView(bookView(BLOCKS, {}));
		for (const t of h.q('bk-tile').slice(0, 10)) {
			expect(t.has('unknown')).toBe(true);
			expect(t.style.backgroundImage).toContain('atlas.png');
		}
	});
	it('the families follow the view: a heading per family and no empty family', () => {
		const h = build();
		const view = bookView(BLOCKS, {});
		h.screen.setView(view);
		expect(h.q('bk-heading').map((e) => e.textContent)).toEqual(view.families.map((f) => f.group.toUpperCase()));
		for (const f of h.q('bk-family')) expect(f.find((e) => e.has('bk-tile')).length).toBeGreaterThan(0);
	});
	it('a view that is unchanged does not rebuild the DOM; a changed one does', () => {
		const h = build();
		h.screen.setView(bookView(BLOCKS, { stone: 1 }));
		const first = h.q('bk-tile')[0];
		h.screen.setView(bookView(BLOCKS, { stone: 1 }));
		expect(h.q('bk-tile')[0]).toBe(first);
		h.screen.setView(bookView(BLOCKS, { stone: 1, dirt: 1 }));
		expect(h.q('bk-tile')[0]).not.toBe(first);
		expect(h.q('bk-count')[0].textContent).toBe('2 / 376');
	});
	it('a block that goes from unheld to held in a new view shows its name then', () => {
		const h = build();
		h.screen.setView(bookView(BLOCKS, {}));
		expect(h.q('bk-tile').find((t) => t.dataset.block === 'glass')).toBeUndefined();
		h.screen.setView(bookView(BLOCKS, { glass: 2 }));
		expect(h.q('bk-tile').find((t) => t.dataset.block === 'glass')!.title).toBe('Glass');
	});
});

describe('the CSS of the Block Book', () => {
	it('a block never held is a dark cube: the unknown tile has a brightness(0) filter in ui.css', () => {
		// Catches: a CSS that forgets the filter, so every tile shows its colour and gives its name away.
		const css = readFileSync('src/ui/ui.css', 'utf8');
		const rule = /\.bk-tile\.unknown\s*\{([^}]*)\}/.exec(css);
		expect(rule, 'ui.css holds a .bk-tile.unknown rule').not.toBeNull();
		expect(rule![1]).toMatch(/filter:\s*brightness\(0\)/);
	});
});
