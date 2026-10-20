import { AIR, BLOCK_BY_NAME, type BlockId } from '../data/blocks.data';
import type { Inventory, PlayerTools } from '../data/crafting.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import type { Picture } from './craft-model';
import { artOrIcon, paintArt, researchArtUrl } from './earn-art';
import {
	BRANCH_DIMS, MAP_DIMS, TREE_BRANCHES, layoutBranch, layoutMap, treeCard, treeRows,
	type TreeCardView, type TreeNode, type TreeRow,
} from './research-tree-model';

/**
 * The research tree (spec 4.3): one branch at a time as big cards joined by lines, and a map of all branches. The model
 * (`research-tree-model.ts`) says where each card sits and what state it has; this class only draws it. It builds its DOM with
 * `createElement` (no innerHTML). The class names are the contract of the smoke script (`scripts/craft-layout-smoke.ts`).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const ROWS: readonly TreeRow[] = treeRows();
const BRANCH_BY_ID = new Map(TREE_BRANCHES.map((b) => [b.id, b]));
/** A pointer that moves more than this many pixels is a drag, not a tap. */
export const DRAG_PX = 5;

/** The CSS classes of a card: `rt-card` and its state (`learned`, `ready` glows, `short`, `locked` is dimmed). */
export function cardClass(view: TreeCardView): string {
	return `rt-card ${view.state}`;
}

/** The branch to show first: the first branch that has a `ready` card, else the first branch that has any card. */
export function defaultBranch(rows: readonly TreeRow[], research: ReadonlySet<string>, inv: Inventory, tools: PlayerTools): string {
	const withCards = TREE_BRANCHES.filter((b) => rows.some((r) => r.branch === b.id));
	const ready = withCards.find((b) => rows.some((r) => r.branch === b.id && treeCard(r, rows, research, inv, tools).state === 'ready'));
	return (ready ?? withCards[0] ?? TREE_BRANCHES[0]).id;
}

/** The SVG path of a line from the right edge of `a` to the left edge of `b`. A child left of its parent (a line between lanes of the map) still leaves to the right and arrives from the left. */
export function lineCurve(a: TreeNode, b: TreeNode): string {
	const x1 = a.x + a.w;
	const y1 = a.y + a.h / 2;
	const x2 = b.x;
	const y2 = b.y + b.h / 2;
	const dx = Math.max(40, Math.abs(x2 - x1) / 2);
	return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

/** True when a pointer moved far enough to be a drag. */
export function isDrag(dx: number, dy: number): boolean {
	return Math.hypot(dx, dy) > DRAG_PX;
}

/**
 * What a mouse wheel does over the scroll box: `x` turns it into a sideways scroll (the box is wider than its content shows and
 * cannot scroll further up or down in that direction); `native` leaves it alone.
 */
export function wheelAction(m: { scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number; scrollTop: number; deltaY: number }): 'x' | 'native' {
	if (m.deltaY === 0 || m.scrollWidth <= m.clientWidth) return 'native';
	const canScrollY = m.deltaY > 0 ? m.scrollTop + m.clientHeight < m.scrollHeight - 1 : m.scrollTop > 0;
	return canScrollY ? 'native' : 'x';
}

/** The block a card picture shows: the block of that name, or none. */
export function iconBlockId(name: string): BlockId {
	return BLOCK_BY_NAME[name]?.id ?? AIR;
}

type TreeState = { inv: Inventory; tools: PlayerTools; research: ReadonlySet<string> };

export class ResearchTree {
	readonly root: HTMLDivElement;
	/** Returns true when the learn happened. */
	onLearn: ((recipeId: string) => boolean) | null = null;
	/** A callback only: the tracker is a later plan. */
	onPin: ((id: string) => void) | null = null;
	/** A hover over a block picture (a cost chip, a card picture): the block name and the element; the name is null when the mouse leaves. The I screen shows the info bubble. */
	onInfo: ((name: string | null, el: HTMLElement) => void) | null = null;
	/** A tap on a cost chip: the block name and the chip. The I screen opens the recipe, the card that unlocks it, or the info bubble. */
	onChipTap: ((name: string, el: HTMLElement) => void) | null = null;

	private state: TreeState = { inv: {}, tools: { owned: [0], equipped: 0 }, research: new Set() };
	private shownBranch: string | null = null;
	private pickedId: string | null = null;
	/** False until a branch was chosen (by `show(branch)` or `select`): then `show()` picks the default branch. */
	private chosen = false;
	private visible = false;
	private suppressClick = false;
	private readonly branchButtons = new Map<string, HTMLButtonElement>();
	private readonly mapButton: HTMLButtonElement;
	private readonly scroll: HTMLDivElement;
	private readonly canvas: HTMLDivElement;
	private readonly detail: HTMLDivElement;
	private cardEls = new Map<string, HTMLElement>();

	constructor(container: HTMLElement, private atlas: LoadedAtlas) {
		this.root = document.createElement('div');
		this.root.className = 'rt-root';

		const branches = document.createElement('div');
		branches.className = 'rt-branches';
		for (const b of TREE_BRANCHES) {
			const btn = document.createElement('button');
			btn.className = 'rt-branch';
			btn.dataset.branch = b.id;
			btn.title = b.label;
			btn.tabIndex = -1;
			const pic = document.createElement('div');
			pic.className = 'rt-branch-pic';
			this.paint(pic, { kind: 'block', id: iconBlockId(b.icon) }, 32);
			const dot = document.createElement('span');
			dot.className = 'rt-dot';
			btn.append(pic, dot);
			btn.addEventListener('click', (e) => {
				e.stopPropagation();
				btn.blur();
				this.show(b.id);
			});
			branches.appendChild(btn);
			this.branchButtons.set(b.id, btn);
		}
		this.mapButton = document.createElement('button');
		this.mapButton.className = 'rt-map-button';
		this.mapButton.textContent = 'Map';
		this.mapButton.tabIndex = -1;
		this.mapButton.addEventListener('click', (e) => {
			e.stopPropagation();
			this.mapButton.blur();
			this.show(null);
		});
		branches.appendChild(this.mapButton);

		this.scroll = document.createElement('div');
		this.scroll.className = 'rt-scroll';
		this.canvas = document.createElement('div');
		this.canvas.className = 'rt-canvas';
		this.scroll.appendChild(this.canvas);
		this.wireScroll();

		this.detail = document.createElement('div');
		this.detail.className = 'rt-detail';

		this.root.append(branches, this.scroll, this.detail);
		container.appendChild(this.root);
	}

	/** The branch shown; null is the map. */
	get branch(): string | null {
		return this.shownBranch;
	}

	/** The id of the selected card. */
	get selected(): string | null {
		return this.pickedId;
	}

	/** New counts, tools and learned set. Re-renders only while shown. */
	setState(state: TreeState): void {
		this.state = state;
		this.render();
	}

	/** Show one branch; `null` shows the map; no argument keeps the branch he chose, else the first branch that has a ready card. Starts drawing. */
	show(branch?: string | null): void {
		if (branch !== undefined) {
			if (branch !== null && !BRANCH_BY_ID.has(branch)) return;
			if (branch !== this.shownBranch) this.resetScroll();
			this.shownBranch = branch;
			this.chosen = true;
			if (this.pickedId !== null && branch !== null && ROWS.find((r) => r.id === this.pickedId)?.branch !== branch) this.pickedId = null;
		} else if (!this.chosen) {
			this.shownBranch = defaultBranch(ROWS, this.state.research, this.state.inv, this.state.tools);
			this.chosen = true;
		}
		this.visible = true;
		this.render();
	}

	/** Stop or start drawing (the I screen closed, or another tab is open). Turning it on draws at once. */
	setVisible(on: boolean): void {
		this.visible = on;
		if (on) {
			if (!this.chosen) this.show();
			else this.render();
		}
	}

	/** Show the branch of this card and select it (the "also needs" tags, the tracker and a locked Craft card). Unknown id: nothing. */
	select(id: string): void {
		const row = ROWS.find((r) => r.id === id);
		if (row === undefined) return;
		if (this.shownBranch !== row.branch) this.resetScroll();
		this.shownBranch = row.branch;
		this.chosen = true;
		this.pickedId = id;
		this.render();
		this.cardEls.get(id)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
	}

	private resetScroll(): void {
		this.scroll.scrollLeft = 0;
		this.scroll.scrollTop = 0;
	}

	private wireScroll(): void {
		const scroll = this.scroll;
		scroll.addEventListener('wheel', (e) => {
			if (wheelAction({ scrollWidth: scroll.scrollWidth, clientWidth: scroll.clientWidth, scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight, scrollTop: scroll.scrollTop, deltaY: e.deltaY }) !== 'x') return;
			e.preventDefault();
			scroll.scrollLeft += e.deltaY;
		}, { passive: false });
		let drag: { x: number; y: number; left: number; top: number; moved: boolean } | null = null;
		scroll.addEventListener('pointerdown', (e) => {
			this.suppressClick = false;
			if (e.pointerType !== 'mouse' || e.button !== 0) return; // a finger scrolls the box by itself
			drag = { x: e.clientX, y: e.clientY, left: scroll.scrollLeft, top: scroll.scrollTop, moved: false };
		});
		scroll.addEventListener('pointermove', (e) => {
			if (drag === null) return;
			const dx = e.clientX - drag.x;
			const dy = e.clientY - drag.y;
			if (!drag.moved && isDrag(dx, dy)) {
				drag.moved = true;
				this.suppressClick = true; // the click that follows a drag selects nothing
				scroll.setPointerCapture?.(e.pointerId);
			}
			if (drag.moved) {
				scroll.scrollLeft = drag.left - dx;
				scroll.scrollTop = drag.top - dy;
			}
		});
		const end = (e: PointerEvent): void => {
			if (drag?.moved) scroll.releasePointerCapture?.(e.pointerId);
			drag = null;
		};
		scroll.addEventListener('pointerup', end);
		scroll.addEventListener('pointercancel', end);
	}

	private paint(el: HTMLElement, p: Picture, px: number): void {
		const rect = p.kind === 'block' ? (p.id === AIR ? null : this.atlas.tileRect(p.id, 'nz')) : this.atlas.tileRectByName(p.name);
		if (!rect) {
			el.style.backgroundImage = '';
			return;
		}
		const scale = px / this.atlas.tileSize;
		el.style.backgroundImage = `url(${this.atlas.pngUrl})`;
		el.style.backgroundSize = `${this.atlas.size * scale}px ${this.atlas.size * scale}px`;
		el.style.backgroundPosition = `-${rect.u * scale}px -${rect.v * scale}px`;
	}

	private pic(cls: string, name: string, px: number): HTMLDivElement {
		const el = document.createElement('div');
		el.className = cls;
		this.paint(el, { kind: 'block', id: iconBlockId(name) }, px);
		return el;
	}

	/** The picture of a research card: its emblem, or the block icon when the emblem is missing. `id` is the card id. */
	private cardPic(id: string, icon: string, px: number): HTMLDivElement {
		const art = artOrIcon(researchArtUrl(id));
		if (art.kind === 'icon') return this.pic('rt-pic', icon, px);
		const el = document.createElement('div');
		el.className = 'rt-pic';
		paintArt(el, art.url);
		return el;
	}

	/** Mouse enter tells `onInfo` the block `name`, mouse leave tells it null. */
	private hookInfo(el: HTMLElement, name: string): void {
		el.addEventListener('mouseenter', () => this.onInfo?.(name, el));
		el.addEventListener('mouseleave', () => this.onInfo?.(null, el));
	}

	private pick(id: string): void {
		if (this.suppressClick) return;
		this.pickedId = id;
		this.render();
	}

	private render(): void {
		if (!this.visible) return;
		const { inv, tools, research } = this.state;
		const views = new Map(ROWS.map((r) => [r.id, treeCard(r, ROWS, research, inv, tools)]));
		const inMap = this.shownBranch === null;

		for (const [id, btn] of this.branchButtons) {
			btn.classList.toggle('active', id === this.shownBranch);
			btn.classList.toggle('has-ready', ROWS.some((r) => r.branch === id && views.get(r.id)?.state === 'ready'));
		}
		this.mapButton.classList.toggle('active', inMap);

		const layout = this.shownBranch === null ? layoutMap(ROWS, MAP_DIMS) : layoutBranch(ROWS, this.shownBranch, BRANCH_DIMS);
		const nodes = new Map(layout.nodes.map((n) => [n.id, n]));
		this.canvas.style.width = `${layout.width}px`;
		this.canvas.style.height = `${layout.height}px`;

		const svg = document.createElementNS(SVG_NS, 'svg');
		svg.setAttribute('class', 'rt-lines');
		svg.setAttribute('width', String(layout.width));
		svg.setAttribute('height', String(layout.height));
		for (const e of layout.edges) {
			const a = nodes.get(e.from);
			const b = nodes.get(e.to);
			const child = views.get(e.to);
			if (a === undefined || b === undefined || child === undefined) continue;
			const path = document.createElementNS(SVG_NS, 'path');
			path.setAttribute('d', lineCurve(a, b));
			path.setAttribute('fill', 'none');
			path.setAttribute('stroke', BRANCH_BY_ID.get(child.branch)?.color ?? '#999');
			path.setAttribute('stroke-width', '4');
			path.setAttribute('opacity', child.state === 'locked' ? '0.3' : '0.9');
			svg.appendChild(path);
		}

		this.cardEls = new Map();
		const cards: HTMLElement[] = [];
		for (const n of layout.nodes) {
			const view = views.get(n.id);
			if (view !== undefined) {
				const el = this.buildCard(view, n, inMap, research);
				this.cardEls.set(n.id, el);
				cards.push(el);
			}
		}
		this.canvas.replaceChildren(svg as unknown as HTMLElement, ...cards);

		const picked = this.pickedId === null ? undefined : views.get(this.pickedId);
		this.buildDetail(picked, research);
	}

	private buildCard(view: TreeCardView, n: TreeNode, inMap: boolean, research: ReadonlySet<string>): HTMLDivElement {
		const el = document.createElement('div');
		el.className = cardClass(view);
		el.classList.toggle('selected', view.id === this.pickedId);
		el.classList.toggle('map', inMap);
		el.dataset.card = view.id;
		if (inMap) el.title = view.label; // the map shows pictures only, so the browser tooltip names the card; a branch card prints its name and its picture has the info bubble
		el.style.left = `${n.x}px`;
		el.style.top = `${n.y}px`;
		el.style.width = `${n.w}px`;
		el.style.height = `${n.h}px`;
		el.addEventListener('click', (e) => {
			e.stopPropagation();
			this.pick(view.id);
		});
		const pic = this.cardPic(view.id, view.icon, 40);
		if (!inMap) this.hookInfo(pic, view.icon);
		el.appendChild(pic);
		if (inMap) return el;

		const name = document.createElement('div');
		name.className = 'rt-name';
		name.textContent = view.label;
		el.appendChild(name);
		if (view.state === 'learned') {
			const check = document.createElement('div');
			check.className = 'rt-check';
			check.textContent = '✔';
			el.appendChild(check);
		}
		if (view.alsoNeeds.length > 0) {
			const tags = document.createElement('div');
			tags.className = 'rt-tags';
			for (const p of view.alsoNeeds) tags.appendChild(this.alsoTag(p, research, false));
			el.appendChild(tags);
		}
		return el;
	}

	/** The "also needs" button: a tap shows the parent, in its own branch. On a card it is a small picture; in the detail it holds the full text. */
	private alsoTag(p: { id: string; label: string; branch: string }, research: ReadonlySet<string>, withText: boolean): HTMLButtonElement {
		const row = ROWS.find((r) => r.id === p.id);
		const text = `Also needs: ${p.label} (${BRANCH_BY_ID.get(p.branch)?.label ?? p.branch})`;
		const tag = document.createElement('button');
		tag.className = withText ? 'rt-also-tag' : 'rt-tag';
		tag.classList.toggle('done', research.has(p.id));
		tag.dataset.parent = p.id;
		tag.title = text;
		tag.tabIndex = -1;
		if (row !== undefined) tag.appendChild(this.pic('rt-tag-pic', row.icon, 20));
		if (withText) {
			const t = document.createElement('span');
			t.textContent = text;
			tag.appendChild(t);
		}
		tag.addEventListener('click', (e) => {
			e.stopPropagation();
			tag.blur();
			this.select(p.id);
		});
		return tag;
	}

	private buildDetail(view: TreeCardView | undefined, research: ReadonlySet<string>): void {
		if (view === undefined) {
			const hint = document.createElement('div');
			hint.className = 'rt-hint';
			hint.textContent = 'Tap a card.';
			this.detail.replaceChildren(hint);
			return;
		}
		const head = document.createElement('div');
		head.className = 'rt-detail-head';
		const name = document.createElement('div');
		name.className = 'rt-detail-name';
		name.textContent = view.label;
		const headPic = this.cardPic(view.id, view.icon, 40);
		this.hookInfo(headPic, view.icon);
		head.append(headPic, name);

		const line = document.createElement('div');
		line.className = 'rt-line';
		line.textContent = view.line;

		const costs = document.createElement('div');
		costs.className = 'rt-costs';
		for (const c of view.costs) {
			const chip = document.createElement('div');
			chip.className = 'rt-chip';
			chip.classList.toggle('short', c.short);
			chip.setAttribute('aria-label', c.title); // no `title`: the info bubble is the one tooltip
			this.hookInfo(chip, c.name);
			chip.addEventListener('click', (e) => {
				e.stopPropagation();
				this.onChipTap?.(c.name, chip);
			});
			const icons = document.createElement('div');
			icons.className = 'rt-chip-icons';
			for (const p of c.pictures) {
				const icon = document.createElement('div');
				icon.className = 'rt-chip-icon';
				this.paint(icon, p, 24);
				icons.appendChild(icon);
			}
			const count = document.createElement('span');
			count.className = 'rt-chip-count';
			count.textContent = `${c.have} / ${c.need}`;
			chip.append(icons, count);
			costs.appendChild(chip);
		}

		const info = document.createElement('div');
		info.className = 'rt-info';
		info.append(head, line, costs);
		if (view.alsoNeeds.length > 0) {
			const also = document.createElement('div');
			also.className = 'rt-also';
			for (const p of view.alsoNeeds) also.appendChild(this.alsoTag(p, research, true));
			info.appendChild(also);
		}

		const actions = document.createElement('div');
		actions.className = 'rt-actions';
		if (view.state === 'learned') {
			const done = document.createElement('div');
			done.className = 'rt-learned';
			done.textContent = '✔ Learned';
			actions.appendChild(done);
		} else {
			const learn = document.createElement('button');
			learn.className = 'rt-learn';
			learn.textContent = 'Learn';
			learn.disabled = view.state !== 'ready';
			learn.tabIndex = -1;
			learn.addEventListener('click', (e) => {
				e.stopPropagation();
				learn.blur();
				if (learn.disabled) return;
				if (this.onLearn?.(view.recipeId)) this.render();
			});
			actions.appendChild(learn);
		}
		const pin = document.createElement('button');
		pin.className = 'rt-pin';
		pin.textContent = 'Pin';
		pin.tabIndex = -1;
		pin.addEventListener('click', (e) => {
			e.stopPropagation();
			pin.blur();
			this.onPin?.(view.id);
		});
		actions.appendChild(pin);

		this.detail.replaceChildren(info, actions);
	}
}
