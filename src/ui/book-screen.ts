import type { LoadedAtlas } from '../engine/render/atlas';
import type { BookEntry, BookFamily, BookView } from './book-model';
import { paintPicture } from './picture-paint';

const TILE_PX = 40;

/**
 * The Block Book tab (earn-every-block plan 6, Task 5): a panel of the I screen. The count `n / 376`, then one grid per family. A block he held once
 * shows its picture, and its label as the hover title. A block he never held is a dark cube: the same atlas picture under a CSS filter, with NO
 * title, no name and no data attribute (a dark cube must not say what it is). It draws a `BookView` and builds its DOM with `createElement`.
 * The class names are the contract of the smoke script.
 */
export class BookScreen {
	readonly root: HTMLDivElement;
	private drawn: string | null = null;

	constructor(container: HTMLElement, private readonly atlas: LoadedAtlas) {
		this.root = document.createElement('div');
		this.root.id = 'block-book';
		this.root.className = 'block-book';
		container.appendChild(this.root);
	}

	setView(view: BookView): void {
		// A signature that is cheap to build: the family names and one flag per entry (376 entries; the view itself would cost a full stringify).
		const key = view.families.map((f) => `${f.group}:${f.entries.map((e) => `${e.id}${e.held ? '+' : '-'}`).join(',')}`).join('|');
		if (key === this.drawn) return;
		this.drawn = key;
		const count = document.createElement('div');
		count.className = 'bk-count';
		count.textContent = `${view.held} / ${view.total}`;
		this.root.replaceChildren(count, ...view.families.map((f) => this.family(f)));
	}

	private family(f: BookFamily): HTMLElement {
		const el = document.createElement('div');
		el.className = 'bk-family';
		const heading = document.createElement('div');
		heading.className = 'bk-heading';
		heading.textContent = f.group.toUpperCase();
		const grid = document.createElement('div');
		grid.className = 'bk-grid';
		grid.append(...f.entries.map((e) => this.tile(e)));
		el.append(heading, grid);
		return el;
	}

	private tile(e: BookEntry): HTMLElement {
		const el = document.createElement('div');
		el.className = e.held ? 'bk-tile held' : 'bk-tile unknown';
		paintPicture(el, this.atlas, { kind: 'block', id: e.id }, TILE_PX);
		if (e.held) {
			el.title = e.label;
			el.dataset.block = e.name;
		} else {
			el.title = '';
		}
		return el;
	}
}
