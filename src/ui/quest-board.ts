import type { LoadedAtlas } from '../engine/render/atlas';
import { paintPicture } from './picture-paint';
import type { BoardItem, BoardPanelView } from './quest-model';

const PIC_PX = 40;

/**
 * The Quests board (earn-every-block spec §3, D11): a panel of the I screen. The first-hour checklist while it is unfinished (the current step
 * is marked), then up to three chain cards, then the long goals, and a done count. Every open item has a Pin button; the pinned item shows an
 * outline and an Unpin button. It draws a `BoardPanelView` and builds its DOM with `createElement`. The class names are the contract of the smoke script.
 */
export class QuestBoard {
	readonly root: HTMLDivElement;
	/** The Pin button: `quest:<id>`, or `none` for the Unpin button of the pinned item. */
	onPin: ((pin: string) => void) | null = null;
	/** A tap on a step or a card (anywhere but the Pin button): the quest id. The screen opens the thing to do. */
	onOpen: ((questId: string) => void) | null = null;
	private drawn: string | null = null;

	constructor(container: HTMLElement, private readonly atlas: LoadedAtlas) {
		this.root = document.createElement('div');
		this.root.id = 'quest-board';
		this.root.className = 'quest-board';
		container.appendChild(this.root);
	}

	setView(view: BoardPanelView): void {
		const key = JSON.stringify(view);
		if (key === this.drawn) return;
		this.drawn = key;
		const count = document.createElement('div');
		count.className = 'qb-count';
		count.textContent = `${view.doneCount} of ${view.total} quests done`;
		const children: HTMLElement[] = [count];
		if (view.firstHour.length > 0) {
			children.push(this.heading('First hour'));
			for (const s of view.firstHour) children.push(this.item(s, 'qb-step', s.current, s.done));
		}
		if (view.chains.length > 0) {
			children.push(this.heading('Next up'));
			for (const c of view.chains) children.push(this.item(c, 'qb-card', true, false));
		}
		if (view.goals.length > 0) {
			children.push(this.heading('Big goals'));
			for (const g of view.goals) children.push(this.item(g, 'qb-card', true, false));
		}
		this.root.replaceChildren(...children);
	}

	private heading(text: string): HTMLElement {
		const h = document.createElement('div');
		h.className = 'qb-heading';
		h.textContent = text;
		return h;
	}

	/** One quest. `pinnable`: it gets a Pin button (a step that is not the current one, or is done, has none). */
	private item(q: BoardItem, cls: string, pinnable: boolean, done: boolean): HTMLElement {
		const el = document.createElement('div');
		el.className = [cls, done ? 'done' : '', cls === 'qb-step' && pinnable ? 'current' : '', q.pinned ? 'pinned' : ''].filter(Boolean).join(' ');
		el.dataset.quest = q.id;
		el.setAttribute('role', 'button');
		el.tabIndex = -1;
		el.addEventListener('click', (e) => {
			e.stopPropagation();
			this.onOpen?.(q.id);
		});
		const pic = document.createElement('div');
		pic.className = 'qb-pic';
		paintPicture(pic, this.atlas, q.picture, PIC_PX);
		const text = document.createElement('div');
		text.className = 'qb-text';
		const label = document.createElement('div');
		label.className = 'qb-label';
		label.textContent = done ? `${q.label} ✓` : q.label;
		text.appendChild(label);
		if (cls === 'qb-card' && q.line !== '') {
			const line = document.createElement('div');
			line.className = 'qb-line';
			line.textContent = q.line;
			text.appendChild(line);
		}
		el.append(pic, text);
		if (pinnable && !done) {
			const pin = document.createElement('button');
			pin.className = 'qb-pin';
			pin.textContent = q.pinned ? 'Unpin' : 'Pin';
			pin.tabIndex = -1;
			pin.addEventListener('click', (e) => {
				e.stopPropagation();
				pin.blur();
				this.onPin?.(q.pinned ? 'none' : q.pin);
			});
			el.appendChild(pin);
		}
		return el;
	}
}
