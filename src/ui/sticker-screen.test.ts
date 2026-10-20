import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { LoadedAtlas } from '../engine/render/atlas';
import { EARN_ACHIEVEMENT_GROUPS, EARN_ACHIEVEMENT_ROWS } from '../data/earn/achievements.earn.data';
import { setArtLookupForTests } from './earn-art';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { stickerView } from './sticker-model';
import { StickerScreen } from './sticker-screen';

const atlas = {
	pngUrl: 'atlas.png', size: 1024, tileSize: 16,
	tileRect: () => ({ u: 0, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
} as unknown as LoadedAtlas;

let undo: () => void;
beforeEach(() => { undo = installFakeDom(); });
afterEach(() => undo());

const view = (earned: string[] = []) => stickerView(EARN_ACHIEVEMENT_ROWS, EARN_ACHIEVEMENT_GROUPS, new Set(earned));
function build() {
	const container = new FakeEl('div');
	const screen = new StickerScreen(container as unknown as HTMLElement, atlas);
	const root = screen.root as unknown as FakeEl;
	const q = (cls: string) => root.find((e) => e.has(cls));
	return { screen, root, q, container };
}

describe('StickerScreen', () => {
	it('draws 58 cards in 5 groups, and the count "0 / 58"', () => {
		// Catches: a missing card, a group that is not drawn, a wrong total.
		const h = build();
		h.screen.setView(view());
		expect(h.root.id).toBe('sticker-screen');
		expect(h.q('ss-card')).toHaveLength(58);
		expect(h.q('ss-group')).toHaveLength(5);
		expect(h.q('ss-count')[0].textContent).toBe('0 / 58');
	});
	it('the count follows the earned stickers', () => {
		const h = build();
		h.screen.setView(view(['pick_1', 'mined_1', 'crafted_1']));
		expect(h.q('ss-count')[0].textContent).toBe('3 / 58');
	});
	it('an earned card is marked earned with a check, a locked card is marked locked', () => {
		// Catches: an earned sticker that looks locked (Task 5 mutation), and the reverse.
		const h = build();
		h.screen.setView(view(['pick_1']));
		const cards = h.q('ss-card');
		expect(cards.filter((c) => c.has('earned')).map((c) => c.dataset.sticker)).toEqual(['pick_1']);
		expect(cards.filter((c) => c.has('locked'))).toHaveLength(57);
		expect(cards.find((c) => c.dataset.sticker === 'pick_1')!.find((e) => e.has('ss-check'))).toHaveLength(1);
		expect(cards.find((c) => c.dataset.sticker === 'pick_2')!.find((e) => e.has('ss-check'))).toHaveLength(0);
	});
	it('a card shows its label and its rule line, locked or not', () => {
		const h = build();
		h.screen.setView(view(['pick_1']));
		for (const id of ['pick_1', 'pick_2']) {
			const card = h.q('ss-card').find((c) => c.dataset.sticker === id)!;
			const row = EARN_ACHIEVEMENT_ROWS.find((r) => r.id === id)!;
			expect(card.find((e) => e.has('ss-label'))[0].textContent).toBe(row.label);
			expect(card.find((e) => e.has('ss-line'))[0].textContent).toBe(row.line);
		}
	});
	it('a group shows its label and its blurb, and the groups keep the data order', () => {
		const h = build();
		h.screen.setView(view());
		expect(h.q('ss-heading').map((e) => e.textContent)).toEqual(EARN_ACHIEVEMENT_GROUPS.map((g) => g.label));
		expect(h.q('ss-blurb').map((e) => e.textContent)).toEqual(EARN_ACHIEVEMENT_GROUPS.map((g) => g.blurb));
	});
	it('every card has a picture', () => {
		// The badge; or the block icon of the atlas when the badge is missing.
		const h = build();
		h.screen.setView(view());
		for (const c of h.q('ss-card')) expect(c.find((e) => e.has('ss-pic'))[0].style.backgroundImage, c.dataset.sticker).toMatch(/^url\(.+\.webp\)$/);
		setArtLookupForTests({ sticker: () => undefined, research: () => undefined });
		try {
			h.screen.setView(view(['pick_1']));
			for (const c of h.q('ss-card')) expect(c.find((e) => e.has('ss-pic'))[0].style.backgroundImage, c.dataset.sticker).toContain('atlas.png');
		} finally {
			setArtLookupForTests(null);
		}
	});
	it('a view that is unchanged does not rebuild the DOM; a changed one does', () => {
		const h = build();
		h.screen.setView(view(['pick_1']));
		const first = h.q('ss-card')[0];
		h.screen.setView(view(['pick_1']));
		expect(h.q('ss-card')[0]).toBe(first);
		h.screen.setView(view(['pick_1', 'pick_2']));
		expect(h.q('ss-card')[0]).not.toBe(first);
		expect(h.q('ss-card').filter((c) => c.has('earned'))).toHaveLength(2);
	});
});
