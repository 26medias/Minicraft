import type { LoadedAtlas } from '../engine/render/atlas';
import { BLOCKS } from '../data/blocks.data';
import { artOrIcon, paintArt, researchArtUrl } from './earn-art';
import { paintPicture } from './picture-paint';
import { trackerTarget, type TrackerView } from './quest-model';

/** The key that remembers a hidden tracker. Wrapped in try/catch everywhere: a private window or blocked site data throws. */
export const TRACKER_HIDDEN_KEY = 'minicraft:tracker-hidden';
export type TrackerStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };

const PIC_PX = 32;
const ROW_PX = 22;

/**
 * The quest tracker (earn-every-block spec §4.4, D11): one pinned item at the left edge, under the mods' HUD. It draws a `TrackerView` (the model
 * says what), and builds its DOM with `createElement`. A tap on the body calls `onOpen(view)`. The `×` hides it, and the choice persists in
 * the injected storage. The class names are the contract of the smoke script (`scripts/earn-first-hour-smoke.ts`).
 */
export class QuestTracker {
	readonly root: HTMLDivElement;
	/** A tap on the body (not on the `×`). */
	onOpen: ((view: TrackerView) => void) | null = null;
	/** The mouse is over a row of a block (the name), or left it (null). main.ts shows the info bubble. A pickaxe row has no block, so no hover. */
	onRowHover: ((name: string | null, el: HTMLElement) => void) | null = null;
	private view: TrackerView | null = null;
	private hidden: boolean;
	/** The view that is drawn, as text: an unchanged view costs no DOM work. */
	private drawn: string | null = null;

	constructor(container: HTMLElement, private readonly atlas: LoadedAtlas, private readonly storage: TrackerStorage | null) {
		this.hidden = this.readHidden();
		this.root = document.createElement('div');
		this.root.id = 'quest-tracker';
		this.root.className = 'quest-tracker';
		this.root.addEventListener('click', (e) => {
			e.stopPropagation();
			if (this.view !== null) this.onOpen?.(this.view);
		});
		container.appendChild(this.root);
		this.draw();
	}

	get isHidden(): boolean {
		return this.hidden;
	}

	/** True while something is on screen. */
	get isShown(): boolean {
		return this.view !== null && !this.hidden;
	}

	setView(view: TrackerView | null): void {
		this.view = view;
		this.draw();
	}

	/** Hides (or shows) the tracker and remembers it. A storage that throws leaves the choice for this page only. */
	setHidden(hidden: boolean): void {
		this.hidden = hidden;
		try {
			this.storage?.setItem(TRACKER_HIDDEN_KEY, hidden ? '1' : '0');
		} catch {
			// no storage: the choice lasts until the page closes
		}
		this.draw();
	}

	private readHidden(): boolean {
		try {
			return this.storage?.getItem(TRACKER_HIDDEN_KEY) === '1';
		} catch {
			return false;
		}
	}

	private draw(): void {
		const key = this.hidden || this.view === null ? '' : JSON.stringify(this.view);
		if (key === this.drawn) return;
		this.drawn = key;
		const view = this.view;
		if (this.hidden || view === null) {
			this.root.style.display = 'none';
			this.root.replaceChildren();
			return;
		}
		this.root.style.display = '';
		this.root.className = view.done ? 'quest-tracker qt-done' : 'quest-tracker';

		const hide = document.createElement('button');
		hide.className = 'qt-hide';
		hide.textContent = '×';
		hide.title = 'Hide';
		hide.tabIndex = -1;
		hide.addEventListener('click', (e) => {
			e.stopPropagation();
			hide.blur();
			this.setHidden(true);
		});

		const head = document.createElement('div');
		head.className = 'qt-head';
		const pic = document.createElement('div');
		pic.className = 'qt-pic';
		// A pinned card and a learn quest show the emblem of the card (`trackerTarget` names it); every other item keeps its block icon.
		const target = trackerTarget(view);
		const art = artOrIcon(target?.tab === 'research' ? researchArtUrl(target.id) : undefined);
		if (art.kind === 'art') paintArt(pic, art.url);
		else paintPicture(pic, this.atlas, view.picture, PIC_PX);
		const text = document.createElement('div');
		text.className = 'qt-text';
		const label = document.createElement('div');
		label.className = 'qt-label';
		label.textContent = view.done ? `${view.label} ✓` : view.label;
		text.appendChild(label);
		if (view.line !== '' && view.line !== view.label) {
			const line = document.createElement('div');
			line.className = 'qt-line';
			line.textContent = view.line;
			text.appendChild(line);
		}
		head.append(pic, text);

		this.root.replaceChildren(hide, head, ...view.rows.map((r) => {
			const row = document.createElement('div');
			row.className = r.short ? 'qt-row short' : 'qt-row';
			const rp = document.createElement('div');
			rp.className = 'qt-row-pic';
			paintPicture(rp, this.atlas, r.picture, ROW_PX);
			const name = document.createElement('span');
			name.className = 'qt-row-name';
			name.textContent = r.label;
			const count = document.createElement('span');
			count.className = 'qt-row-count';
			count.textContent = `${r.have} / ${r.need}`;
			row.append(rp, name, count);
			const block = r.picture.kind === 'block' ? BLOCKS[r.picture.id]?.name : undefined;
			if (block !== undefined && block !== 'air') {
				row.addEventListener('mouseenter', () => this.onRowHover?.(block, row));
				row.addEventListener('mouseleave', () => this.onRowHover?.(null, row));
			}
			return row;
		}));
	}
}
