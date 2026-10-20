import { BLOCK_BY_NAME } from '../data/blocks.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { blockInfoRows, type BlockInfo } from './block-info';
import { paintPicture } from './picture-paint';

/**
 * The info bubble (earn world): a small floating card that says what a block is for him: how many he has, how he gets it, where to mine it,
 * what is missing. `placeBubble` is the pure part (where it goes); `InfoBubble` is the element. It never takes the mouse (`pointer-events: none`),
 * so it cannot flicker under the pointer. The class names are the contract of the smoke script (`scripts/earn-discover-smoke.ts`).
 */

export type Rect = { left: number; top: number; width: number; height: number };
export type Size = { width: number; height: number };

/** The space the bubble keeps from every edge of the window. */
export const BUBBLE_MARGIN = 8;
/** The space between the bubble and what it describes. */
export const BUBBLE_GAP = 6;
/** The widest bubble. */
export const BUBBLE_MAX_WIDTH = 280;
/** A tap on a chip keeps the bubble open this long (ms). */
export const BUBBLE_HOLD_MS = 4000;

/** The widest the bubble may be in a window `viewportWidth` wide: 280 px, and never more than the window minus the two margins (the owner's window is about 470 px). */
export function bubbleMaxWidth(viewportWidth: number): number {
	return Math.max(0, Math.min(BUBBLE_MAX_WIDTH, viewportWidth - 2 * BUBBLE_MARGIN));
}

export type Placement = { left: number; top: number; width: number; maxHeight: number; side: 'below' | 'above' };

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * Where the bubble goes. `bubble` is its natural size (measured with its max width). Below the anchor when it fits, else above; centred on the
 * anchor, then moved to stay 8 px inside the window; cut in width and height to fit. When neither side has room the bubble is clamped and may cover the anchor.
 */
export function placeBubble(anchor: Rect, bubble: Size, viewport: Size): Placement {
	const width = Math.min(bubble.width, bubbleMaxWidth(viewport.width));
	const maxHeight = Math.max(0, viewport.height - 2 * BUBBLE_MARGIN);
	const height = Math.min(bubble.height, maxHeight);
	const left = clamp(anchor.left + anchor.width / 2 - width / 2, BUBBLE_MARGIN, Math.max(BUBBLE_MARGIN, viewport.width - BUBBLE_MARGIN - width));
	const below = anchor.top + anchor.height + BUBBLE_GAP;
	const above = anchor.top - BUBBLE_GAP - height;
	const fitsBelow = below + height <= viewport.height - BUBBLE_MARGIN;
	const fitsAbove = above >= BUBBLE_MARGIN;
	const roomBelow = viewport.height - BUBBLE_MARGIN - below;
	const roomAbove = anchor.top - BUBBLE_GAP - BUBBLE_MARGIN;
	const side: 'below' | 'above' = fitsBelow ? 'below' : fitsAbove ? 'above' : roomBelow >= roomAbove ? 'below' : 'above';
	const top = clamp(side === 'below' ? below : above, BUBBLE_MARGIN, Math.max(BUBBLE_MARGIN, viewport.height - BUBBLE_MARGIN - height));
	return { left, top, width, maxHeight, side };
}

const PIC_PX = 32;

function windowSize(): Size {
	return { width: window.innerWidth, height: window.innerHeight };
}

export class InfoBubble {
	readonly root: HTMLDivElement;
	private timer: ReturnType<typeof setTimeout> | undefined;
	private shown = false;

	constructor(container: HTMLElement, private readonly atlas: LoadedAtlas, private readonly viewport: () => Size = windowSize) {
		this.root = document.createElement('div');
		this.root.className = 'info-bubble';
		this.root.setAttribute('role', 'tooltip');
		this.root.style.display = 'none';
		container.appendChild(this.root);
	}

	get isShown(): boolean {
		return this.shown;
	}

	/** Shows the bubble for `info` next to `anchor`. `holdMs` (a tap) closes it by itself after that long; any later show or hide cancels the timer. */
	show(info: BlockInfo, anchor: Rect, holdMs?: number): void {
		clearTimeout(this.timer);
		this.timer = undefined;
		const rows = blockInfoRows(info);
		if (rows.length === 0) {
			this.hide();
			return;
		}
		const head = document.createElement('div');
		head.className = 'ib-head';
		const pic = document.createElement('div');
		pic.className = 'ib-pic';
		const block = BLOCK_BY_NAME[info.name];
		if (block !== undefined) paintPicture(pic, this.atlas, { kind: 'block', id: block.id }, PIC_PX);
		const name = document.createElement('div');
		name.className = 'ib-name';
		name.textContent = info.label;
		head.append(pic, name);
		const lines = rows.map((r) => {
			const line = document.createElement('div');
			line.className = r.tone === undefined ? `ib-line ib-${r.kind}` : `ib-line ib-${r.kind} ib-${r.tone}`;
			line.textContent = r.text;
			return line;
		});
		this.root.replaceChildren(head, ...lines);

		// Measure at the largest width the window allows, then place. Hidden while it is measured, so it never flashes at the old place.
		const vp = this.viewport();
		this.root.style.maxWidth = `${bubbleMaxWidth(vp.width)}px`;
		this.root.style.maxHeight = '';
		this.root.style.visibility = 'hidden';
		this.root.style.display = 'block';
		this.root.style.left = '0px';
		this.root.style.top = '0px';
		const p = placeBubble(anchor, { width: this.root.offsetWidth, height: this.root.offsetHeight }, vp);
		this.root.style.left = `${Math.round(p.left)}px`;
		this.root.style.top = `${Math.round(p.top)}px`;
		this.root.style.maxHeight = `${p.maxHeight}px`;
		this.root.dataset.side = p.side;
		this.root.style.visibility = 'visible';
		this.shown = true;
		if (holdMs !== undefined) this.timer = setTimeout(() => this.hide(), holdMs);
	}

	hide(): void {
		clearTimeout(this.timer);
		this.timer = undefined;
		if (!this.shown) return;
		this.shown = false;
		this.root.style.display = 'none';
	}
}
