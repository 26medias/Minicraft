import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import type { Picture } from './craft-model';
import { artOrIcon, paintArt, stickerArtUrl } from './earn-art';
import { paintPicture } from './picture-paint';
import type { StickerCard, StickerGroupView, StickerView } from './sticker-model';

const PIC_PX = 40;
/** The dim of a badge that is not earned yet. */
export const LOCKED_FILTER = 'grayscale(1) brightness(0.4)';

/** The picture of a sticker or group icon: the north face of that block, or a blank tile for a name with no block. */
function iconPicture(name: string): Picture {
	return { kind: 'block', id: BLOCK_BY_NAME[name]?.id ?? AIR };
}

/**
 * The Stickers tab (earn-every-block plan 6, Task 5): a panel of the I screen. The count `n / 58`, then the five groups, each with its blurb and its
 * cards. An earned card has a check; a locked card is dimmed but still shows its rule, so a child sees what to do. It draws a `StickerView` and
 * builds its DOM with `createElement`. The class names are the contract of the smoke script. A sticker shows its badge (`earn-art.ts`, plan 7; dimmed
 * until it is earned), or the block icon of the atlas when the badge is missing.
 */
export class StickerScreen {
	readonly root: HTMLDivElement;
	private drawn: string | null = null;

	constructor(container: HTMLElement, private readonly atlas: LoadedAtlas) {
		this.root = document.createElement('div');
		this.root.id = 'sticker-screen';
		this.root.className = 'sticker-screen';
		container.appendChild(this.root);
	}

	setView(view: StickerView): void {
		const key = JSON.stringify(view);
		if (key === this.drawn) return;
		this.drawn = key;
		const count = document.createElement('div');
		count.className = 'ss-count';
		count.textContent = `${view.earned} / ${view.total}`;
		this.root.replaceChildren(count, ...view.groups.map((g) => this.group(g)));
	}

	private group(g: StickerGroupView): HTMLElement {
		const el = document.createElement('div');
		el.className = 'ss-group';
		el.dataset.group = g.id;
		const head = document.createElement('div');
		head.className = 'ss-head';
		const pic = document.createElement('div');
		pic.className = 'ss-group-pic';
		paintPicture(pic, this.atlas, iconPicture(g.icon), 28);
		const heading = document.createElement('div');
		heading.className = 'ss-heading';
		heading.textContent = g.label;
		const blurb = document.createElement('div');
		blurb.className = 'ss-blurb';
		blurb.textContent = g.blurb;
		head.append(pic, heading, blurb);
		const cards = document.createElement('div');
		cards.className = 'ss-cards';
		cards.append(...g.cards.map((c) => this.card(c)));
		el.append(head, cards);
		return el;
	}

	private card(c: StickerCard): HTMLElement {
		const el = document.createElement('div');
		el.className = `ss-card ${c.earned ? 'earned' : 'locked'}`;
		el.dataset.sticker = c.id;
		const pic = document.createElement('div');
		pic.className = 'ss-pic';
		const art = artOrIcon(stickerArtUrl(c.id));
		if (art.kind === 'art') {
			paintArt(pic, art.url);
			// The same badge, dim, until the sticker is earned. (A block icon keeps the dim of `.ss-card.locked .ss-pic`.)
			if (!c.earned) pic.style.filter = LOCKED_FILTER;
		} else {
			paintPicture(pic, this.atlas, iconPicture(c.icon), PIC_PX);
		}
		const text = document.createElement('div');
		text.className = 'ss-text';
		const label = document.createElement('div');
		label.className = 'ss-label';
		label.textContent = c.label;
		const line = document.createElement('div');
		line.className = 'ss-line';
		line.textContent = c.line;
		text.append(label, line);
		el.append(pic, text);
		if (c.earned) {
			const check = document.createElement('div');
			check.className = 'ss-check';
			check.textContent = '✓';
			el.appendChild(check);
		}
		return el;
	}
}
