import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { blockInfo } from './block-info';
import { BUBBLE_GAP, BUBBLE_HOLD_MS, BUBBLE_MARGIN, BUBBLE_MAX_WIDTH, InfoBubble, bubbleMaxWidth, placeBubble } from './info-bubble';

const VP = { width: 1280, height: 720 };

describe('placeBubble (U3): below the anchor when there is room, else above, always inside the viewport', () => {
	it('the numbers of the brief: 8 px margin, 280 px wide at most', () => {
		expect([BUBBLE_MARGIN, BUBBLE_MAX_WIDTH]).toEqual([8, 280]);
		expect(bubbleMaxWidth(1280)).toBe(280);
		expect(bubbleMaxWidth(470)).toBe(280);
		expect(bubbleMaxWidth(250)).toBe(234); // never wider than the viewport minus 16
	});

	it('below the anchor, centred on it', () => {
		const p = placeBubble({ left: 600, top: 100, width: 40, height: 40 }, { width: 200, height: 100 }, VP);
		expect(p.side).toBe('below');
		expect(p.top).toBe(100 + 40 + BUBBLE_GAP);
		expect(p.left).toBe(600 + 20 - 100);
		expect(p.width).toBe(200);
	});

	it('above the anchor when it does not fit below', () => {
		const p = placeBubble({ left: 600, top: 640, width: 40, height: 40 }, { width: 200, height: 100 }, VP);
		expect(p.side).toBe('above');
		expect(p.top).toBe(640 - BUBBLE_GAP - 100);
	});

	it('clamps to the left and to the right edge with the margin', () => {
		const l = placeBubble({ left: 0, top: 100, width: 40, height: 40 }, { width: 200, height: 100 }, VP);
		expect(l.left).toBe(BUBBLE_MARGIN);
		const r = placeBubble({ left: 1270, top: 100, width: 40, height: 40 }, { width: 200, height: 100 }, VP);
		expect(r.left + r.width).toBe(1280 - BUBBLE_MARGIN);
	});

	it('is never wider than the viewport minus 16: the width is cut', () => {
		const p = placeBubble({ left: 10, top: 10, width: 40, height: 40 }, { width: 400, height: 100 }, { width: 300, height: 600 });
		expect(p.width).toBe(280);
		const q = placeBubble({ left: 10, top: 10, width: 40, height: 40 }, { width: 400, height: 100 }, { width: 200, height: 600 });
		expect(q.width).toBe(184);
		expect(q.left).toBe(8);
	});

	it('a bubble taller than the viewport is cut and sits at the top margin', () => {
		const p = placeBubble({ left: 100, top: 100, width: 40, height: 40 }, { width: 200, height: 900 }, { width: 800, height: 400 });
		expect(p.maxHeight).toBe(400 - 16);
		expect(p.top).toBe(BUBBLE_MARGIN);
	});

	it('the owner window (470 wide): every anchor gives a bubble inside the viewport', () => {
		for (const vp of [{ width: 470, height: 800 }, { width: 480, height: 800 }, { width: 1024, height: 600 }, { width: 1280, height: 720 }, { width: 320, height: 480 }]) {
			for (let ax = -20; ax <= vp.width + 20; ax += 37) {
				for (let ay = -20; ay <= vp.height + 20; ay += 29) {
					for (const size of [{ width: 120, height: 60 }, { width: 280, height: 190 }, { width: 400, height: 300 }]) {
						const p = placeBubble({ left: ax, top: ay, width: 44, height: 44 }, size, vp);
						const tag = `${vp.width}x${vp.height} anchor ${ax},${ay} size ${size.width}x${size.height}`;
						expect(p.left, tag).toBeGreaterThanOrEqual(BUBBLE_MARGIN);
						expect(p.left + p.width, tag).toBeLessThanOrEqual(vp.width - BUBBLE_MARGIN);
						expect(p.top, tag).toBeGreaterThanOrEqual(BUBBLE_MARGIN);
						expect(p.top + Math.min(size.height, p.maxHeight), tag).toBeLessThanOrEqual(vp.height - BUBBLE_MARGIN);
						expect(p.width, tag).toBeLessThanOrEqual(280);
					}
				}
			}
		}
	});

	it('does not cover the anchor when there is room on one side (the sweep: 1280x720 and 470x800)', () => {
		for (const vp of [{ width: 1280, height: 720 }, { width: 470, height: 800 }]) {
			for (let ax = 0; ax <= vp.width - 44; ax += 41) {
				for (let ay = 60; ay <= vp.height - 104; ay += 31) {
					const a = { left: ax, top: ay, width: 44, height: 44 };
					const p = placeBubble(a, { width: 260, height: 150 }, vp);
					const overlapY = Math.min(a.top + a.height, p.top + 150) - Math.max(a.top, p.top);
					const overlapX = Math.min(a.left + a.width, p.left + p.width) - Math.max(a.left, p.left);
					expect(overlapX > 0 && overlapY > 0, `${vp.width}x${vp.height} anchor ${ax},${ay}`).toBe(false);
				}
			}
		}
	});
});

// ---- the element (a fake DOM) ----
const atlas = {
	pngUrl: 'atlas.png', size: 1024, tileSize: 16,
	tileRect: () => ({ u: 16, v: 32, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
} as unknown as LoadedAtlas;

describe('InfoBubble (the element)', () => {
	let undo: () => void;
	beforeEach(() => { undo = installFakeDom(); vi.useFakeTimers(); });
	afterEach(() => { undo(); vi.useRealTimers(); });

	const ctx = (inv: Record<string, number> = {}) => ({ inv, tools: { owned: [0], equipped: 0 }, research: new Set<string>() });
	const build = (vp = { width: 470, height: 800 }) => {
		const container = new FakeEl('div');
		const b = new InfoBubble(container as unknown as HTMLElement, atlas, () => vp);
		const root = b.root as unknown as FakeEl;
		root.offsetWidth = 240;
		root.offsetHeight = 150;
		return { b, root, container, texts: () => root.children.slice(1).map((c) => c.textContent) };
	};

	it('is a hidden child of the container with no pointer events of its own to take (class info-bubble, role tooltip)', () => {
		const h = build();
		expect(h.container.children).toContain(h.root);
		expect(h.root.className).toBe('info-bubble');
		expect(h.root.attrs.role).toBe('tooltip');
		expect(h.root.style.display).toBe('none');
		expect(h.b.isShown).toBe(false);
	});

	it('show: the name, the picture and the lines of the block; placed inside the window', () => {
		const h = build();
		h.b.show(blockInfo('granite', ctx()), { left: 100, top: 100, width: 40, height: 40 });
		expect(h.b.isShown).toBe(true);
		expect(h.root.style.display).toBe('block');
		expect(h.root.style.visibility).toBe('visible');
		expect(h.root.find((e) => e.has('ib-name'))[0].textContent).toBe(BLOCK_BY_NAME['granite'].label);
		expect(h.root.find((e) => e.has('ib-pic'))[0].style.backgroundImage).toContain('atlas.png');
		expect(h.texts()).toEqual(['You have none.', 'Mine it.', 'Deep underground.']);
		expect(h.root.style.maxWidth).toBe('280px');
		expect(h.root.style.top).toBe(`${100 + 40 + 6}px`);
		expect(h.root.dataset.side).toBe('below');
	});

	it('the width limit follows the window (470 wide: 280; 250 wide: 234)', () => {
		const h = build({ width: 250, height: 800 });
		h.b.show(blockInfo('granite', ctx()), { left: 0, top: 0, width: 40, height: 40 });
		expect(h.root.style.maxWidth).toBe('234px');
	});

	it('the craft line has a tone class (short, locked, ok)', () => {
		const h = build();
		h.b.show(blockInfo('crafting_table', ctx()), { left: 0, top: 0, width: 40, height: 40 });
		expect(h.root.find((e) => e.has('ib-craft'))[0].has('ib-short')).toBe(true);
		h.b.show(blockInfo('crafting_table', ctx({ oak_planks: 4 })), { left: 0, top: 0, width: 40, height: 40 });
		expect(h.root.find((e) => e.has('ib-craft'))[0].has('ib-ok')).toBe(true);
		h.b.show(blockInfo('polished_granite', ctx()), { left: 0, top: 0, width: 40, height: 40 });
		expect(h.root.find((e) => e.has('ib-craft'))[0].has('ib-locked')).toBe(true);
	});

	it('hide hides, and a block with no lines (bedrock) shows nothing', () => {
		const h = build();
		h.b.show(blockInfo('granite', ctx()), { left: 0, top: 0, width: 40, height: 40 });
		h.b.hide();
		expect(h.b.isShown).toBe(false);
		expect(h.root.style.display).toBe('none');
		h.b.show(blockInfo('granite', ctx()), { left: 0, top: 0, width: 40, height: 40 });
		h.b.show(blockInfo('bedrock', ctx()), { left: 0, top: 0, width: 40, height: 40 });
		expect(h.b.isShown).toBe(false);
	});

	it('a held bubble (a tap) closes after 4 seconds, and any other show or hide cancels the timer', () => {
		expect(BUBBLE_HOLD_MS).toBe(4000);
		const h = build();
		const a = { left: 0, top: 0, width: 40, height: 40 };
		h.b.show(blockInfo('granite', ctx()), a, BUBBLE_HOLD_MS);
		vi.advanceTimersByTime(3999);
		expect(h.b.isShown).toBe(true);
		vi.advanceTimersByTime(1);
		expect(h.b.isShown).toBe(false);
		// a plain show after a held one: the old timer must not close it
		h.b.show(blockInfo('granite', ctx()), a, BUBBLE_HOLD_MS);
		vi.advanceTimersByTime(2000);
		h.b.show(blockInfo('sand', ctx()), a);
		vi.advanceTimersByTime(10_000);
		expect(h.b.isShown).toBe(true);
		// hide cancels too: a later show is not closed by the old timer
		h.b.show(blockInfo('granite', ctx()), a, BUBBLE_HOLD_MS);
		h.b.hide();
		h.b.show(blockInfo('sand', ctx()), a);
		vi.advanceTimersByTime(10_000);
		expect(h.b.isShown).toBe(true);
	});
});
