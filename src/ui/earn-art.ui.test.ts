import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BLOCKS, BLOCK_BY_NAME } from '../data/blocks.data';
import { EARN_ACHIEVEMENT_GROUPS, EARN_ACHIEVEMENT_ROWS } from '../data/earn/achievements.earn.data';
import { EARN_RESEARCH, EARN_RESEARCH_RECIPES } from '../data/earn/earn-research';
import { QUESTS } from '../game/quests';
import { RECIPES } from '../data/recipes.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { ACTIVE_PACKS } from '../mods/registry';
import { earnCraftSet } from './craft-view';
import { worldCraftTabs } from './craft-model';
import { researchArtUrl, setArtLookupForTests, stickerArtUrl } from './earn-art';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { Inventory } from './inventory';
import { QuestTracker } from './quest-tracker';
import { trackerView, type TrackerView } from './quest-model';
import { ResearchTree } from './research-tree';
import { treeRows } from './research-tree-model';
import { StickerScreen } from './sticker-screen';
import { stickerView } from './sticker-model';

// Plan 7, Task 3: the four places that show the art draw it when the loader has it, and draw the block icon as before when it has not.
// The atlas tells the block by its rectangle: u = id * 16, so an icon element names the block it shows.
const atlas = {
	pngUrl: 'atlas.png', size: 4096, tileSize: 16,
	tileRect: (id: number) => ({ u: id * 16, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
} as unknown as LoadedAtlas;
const bg = (id: number, px: number): string => `-${id * 16 * (px / 16)}px -0px`;
const HAND = { owned: [0], equipped: 0 };
/** The block icon of a research card (its `iconBlock`). */
const iconOf = (id: string): string => EARN_RESEARCH.find((r) => r.id === id)!.iconBlock!;
const NOTHING = { sticker: () => undefined, research: () => undefined };

let undo: () => void;
beforeEach(() => { undo = installFakeDom(); });
afterEach(() => { setArtLookupForTests(null); undo(); });

/** An element that shows art: the URL, smooth drawing, contain, no repeat, centred. */
function expectArt(el: FakeEl, url: string | undefined): void {
	expect(url).toBeTruthy();
	expect(el.style.backgroundImage).toBe(`url(${url})`);
	expect(el.has('earn-art')).toBe(true);
	expect(el.style.backgroundSize).toBe('contain');
	expect(el.style.backgroundRepeat).toBe('no-repeat');
	expect(el.style.backgroundPosition).toBe('center');
}
/** An element that shows a block icon: the atlas, the rectangle of the block, and no `earn-art` class. */
function expectIcon(el: FakeEl, blockName: string, px: number): void {
	expect(el.style.backgroundImage).toBe('url(atlas.png)');
	expect(el.style.backgroundPosition).toBe(bg(BLOCK_BY_NAME[blockName].id, px));
	expect(el.has('earn-art')).toBe(false);
}

describe('every card of the tree has an emblem (Review Focus 4, from the screen side)', () => {
	it('the tree rows and the emblems are the same set', () => {
		for (const r of treeRows()) expect(researchArtUrl(r.id), r.id).toMatch(/\.webp/);
	});
	it('every sticker row has a badge', () => {
		for (const r of EARN_ACHIEVEMENT_ROWS) expect(stickerArtUrl(r.id), r.id).toMatch(/\.webp/);
	});
});

describe('the research tree', () => {
	function build() {
		const container = new FakeEl('div');
		const tree = new ResearchTree(container as unknown as HTMLElement, atlas);
		const root = tree.root as unknown as FakeEl;
		const q = (cls: string) => root.find((e) => e.has(cls));
		const card = (id: string) => q('rt-card').find((c) => c.dataset.card === id)!;
		return { tree, q, card, pic: (id: string) => card(id).find((e) => e.has('rt-pic'))[0] };
	}
	const open = (h: ReturnType<typeof build>, branch: string) => {
		h.tree.setState({ inv: {}, tools: HAND, research: new Set() });
		h.tree.show(branch);
	};

	it('a card draws its emblem, and the map draws it too', () => {
		// Catches: a card that keeps the block icon (the emblem is never shown), an emblem of another card.
		const h = build();
		open(h, 'wood');
		expectArt(h.pic('wood_strip'), researchArtUrl('wood_strip'));
		expectArt(h.pic('wood_bark'), researchArtUrl('wood_bark'));
		expect(h.pic('wood_strip').style.backgroundImage).not.toBe(h.pic('wood_bark').style.backgroundImage);
		h.tree.show(null);
		expectArt(h.pic('wood_strip'), researchArtUrl('wood_strip'));
	});
	it('the detail of the picked card draws the emblem at its head', () => {
		const h = build();
		open(h, 'stone');
		h.tree.select('stone_cut');
		const head = h.q('rt-detail-head')[0];
		expectArt(head.find((e) => e.has('rt-pic'))[0], researchArtUrl('stone_cut'));
	});
	it('a Wide Placing card (branch build) draws its emblem', () => {
		const h = build();
		open(h, 'build');
		for (const id of ['shape_2x4', 'shape_4x4', 'shape_4x10', 'shape_10x10']) expectArt(h.pic(id), researchArtUrl(id));
	});
	it('with no art the cards and the detail draw the block icon as before, and nothing throws', () => {
		// Catches: a missing image that throws or leaves a blank card (Review Focus 1).
		setArtLookupForTests(NOTHING);
		const h = build();
		expect(() => open(h, 'wood')).not.toThrow();
		expectIcon(h.pic('wood_strip'), iconOf('wood_strip'), 40);
		expect(() => h.tree.select('wood_strip')).not.toThrow();
		expectIcon(h.q('rt-detail-head')[0].find((e) => e.has('rt-pic'))[0], iconOf('wood_strip'), 40);
		expect(() => h.tree.show(null)).not.toThrow();
		expect(h.q('rt-card').every((c) => c.find((e) => e.has('rt-pic'))[0].style.backgroundImage === 'url(atlas.png)')).toBe(true);
	});
	it('the small block icons (branch buttons, "also needs" tags, cost chips) stay block icons', () => {
		const h = build();
		open(h, 'stone');
		h.tree.select('stone_polish');
		for (const cls of ['rt-branch-pic', 'rt-tag-pic', 'rt-chip-icon']) {
			const els = h.q(cls);
			expect(els.length, cls).toBeGreaterThan(0);
			for (const e of els) expect(e.has('earn-art'), cls).toBe(false);
		}
	});
});

describe('the Craft tab', () => {
	const earn = earnCraftSet('earn');
	const recipes = [...RECIPES, ...earn.recipes, ...EARN_RESEARCH_RECIPES];
	function rig() {
		const container = new FakeEl('div');
		const inv = new Inventory(container as unknown as HTMLElement, atlas, BLOCKS, recipes, worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		const root = container.children[0];
		inv.open();
		inv.setTab('craft');
		return { inv, root, cards: () => root.find((e) => e.has('craft-card')) };
	}
	const state = (research: string[] = [], inv: Record<string, number> = {}) => ({ inv, tools: HAND, mustMine: 'earn' as const, research: new Set(research) });
	const headPic = (c: FakeEl) => c.find((e) => e.has('craft-pic'))[0];

	// The three free root cards are learned at birth; the block recipes behind them sit on the Start tab, so the wood tab shows block cards only behind the next cards.
	const ROOTS = ['wood_strip', 'stone_cut', 'work_tools'];
	function showWood(h: ReturnType<typeof rig>, st = state(ROOTS)) {
		h.inv.setState(st);
		h.inv.setCraftTab('earn:wood');
	}

	it('a research card draws its emblem; a block card and the research of a locked card keep their block icons', () => {
		// Catches: an emblem on a block recipe card (Task 3 mutation), a research card that keeps the icon.
		const h = rig();
		showWood(h);
		const research = h.cards().find((c) => c.dataset.output === 'research:wood_strip')!;
		expect(research).toBeDefined();
		expectArt(headPic(research), researchArtUrl('wood_strip'));
		const blocks = h.cards().filter((c) => c.dataset.output!.startsWith('block:'));
		expect(blocks.length).toBeGreaterThan(0);
		for (const c of blocks) {
			for (const p of c.find((e) => e.has('craft-pic'))) expect(p.has('earn-art'), c.dataset.output).toBe(false);
		}
	});
	it('a locked block card draws no emblem anywhere, not even for the research that it needs', () => {
		const h = rig();
		showWood(h);
		const locked = h.cards().filter((c) => c.has('locked') && c.dataset.output!.startsWith('block:'));
		expect(locked.length).toBeGreaterThan(0);
		for (const c of locked) {
			for (const e of c.find((x) => x.style.backgroundImage !== undefined && x.style.backgroundImage !== '')) expect(e.has('earn-art'), c.dataset.output).toBe(false);
		}
	});
	it('a locked research card draws a dim emblem as its output picture', () => {
		const h = rig();
		showWood(h);
		const lockedResearch = h.cards().filter((c) => c.has('locked') && c.dataset.output!.startsWith('research:'));
		expect(lockedResearch.length).toBeGreaterThan(0);
		const c = lockedResearch[0];
		const sil = c.find((e) => e.has('craft-silhouette'))[0];
		expectArt(sil, researchArtUrl(c.dataset.output!.slice('research:'.length)));
	});
	it('with no art a research card draws its block icon as before, and nothing throws', () => {
		setArtLookupForTests(NOTHING);
		const h = rig();
		expect(() => showWood(h)).not.toThrow();
		const research = h.cards().find((c) => c.dataset.output === 'research:wood_strip')!;
		expectIcon(headPic(research), iconOf('wood_strip'), 40);
	});
});

describe('the quest tracker', () => {
	const pic = { kind: 'block' as const, id: BLOCK_BY_NAME.oak_planks.id };
	const learnQuest = QUESTS.find((q) => q.goal.some((g) => g.kind === 'learn'))!;
	const learnCard = learnQuest.goal.find((g) => g.kind === 'learn')!;
	const state = { inv: {}, tools: HAND, research: new Set<string>() };
	const learnView = (): TrackerView => trackerView({ kind: 'quest', id: learnQuest.id }, state, new Set())!;
	function build() {
		const container = new FakeEl('div');
		const tracker = new QuestTracker(container as unknown as HTMLElement, atlas, null);
		const root = tracker.root as unknown as FakeEl;
		return { tracker, q: (cls: string) => root.find((e) => e.has(cls)) };
	}

	it('a learn quest draws the emblem of the card it asks for', () => {
		// Catches: the block icon of the quest in place of the emblem; the emblem of another card.
		const h = build();
		h.tracker.setView(learnView());
		expect(learnCard.kind).toBe('learn');
		expectArt(h.q('qt-pic')[0], researchArtUrl((learnCard as { research: string }).research));
	});
	it('a pinned card draws its emblem', () => {
		const h = build();
		h.tracker.setView(trackerView({ kind: 'card', id: 'stone_cut' }, state, new Set()));
		expectArt(h.q('qt-pic')[0], researchArtUrl('stone_cut'));
	});
	it('a quest that is not a learn quest keeps its block icon; the cost rows stay block icons', () => {
		const h = build();
		const view = trackerView({ kind: 'quest', id: QUESTS.find((q) => q.goal.every((g) => g.kind === 'have'))!.id }, state, new Set())!;
		h.tracker.setView(view);
		expect(h.q('qt-pic')[0].has('earn-art')).toBe(false);
		h.tracker.setView(learnView());
		for (const r of h.q('qt-row-pic')) expect(r.has('earn-art')).toBe(false);
		h.tracker.setView({ kind: 'quest', id: 'x', label: 'x', line: 'x', picture: pic, rows: [], done: false });
		expectIcon(h.q('qt-pic')[0], 'oak_planks', 32);
	});
	it('with no art a learn quest and a pinned card draw their block icon as before, and nothing throws', () => {
		setArtLookupForTests(NOTHING);
		const h = build();
		expect(() => h.tracker.setView(learnView())).not.toThrow();
		expect(h.q('qt-pic')[0].style.backgroundImage).toBe('url(atlas.png)');
		expect(h.q('qt-pic')[0].has('earn-art')).toBe(false);
		expect(() => h.tracker.setView(trackerView({ kind: 'card', id: 'stone_cut' }, state, new Set()))).not.toThrow();
		expect(h.q('qt-pic')[0].style.backgroundImage).toBe('url(atlas.png)');
	});
});

describe('the Stickers screen', () => {
	const view = (earned: string[] = []) => stickerView(EARN_ACHIEVEMENT_ROWS, EARN_ACHIEVEMENT_GROUPS, new Set(earned));
	function build() {
		const container = new FakeEl('div');
		const screen = new StickerScreen(container as unknown as HTMLElement, atlas);
		const root = screen.root as unknown as FakeEl;
		const pic = (id: string) => root.find((e) => e.has('ss-card')).find((c) => c.dataset.sticker === id)!.find((e) => e.has('ss-pic'))[0];
		return { screen, root, pic };
	}

	it('an earned sticker draws its badge as it is; a sticker that is not earned draws the same badge, dim', () => {
		// Catches: an earned badge that is dim (Plan 6 mutation), a locked badge that is bright, a badge of another sticker.
		const h = build();
		h.screen.setView(view(['pick_1']));
		expectArt(h.pic('pick_1'), stickerArtUrl('pick_1'));
		expect(h.pic('pick_1').style.filter ?? '').toBe('');
		expectArt(h.pic('pick_2'), stickerArtUrl('pick_2'));
		expect(h.pic('pick_2').style.filter).toBe('grayscale(1) brightness(0.4)');
		expect(h.pic('pick_1').style.backgroundImage).not.toBe(h.pic('pick_2').style.backgroundImage);
	});
	it('earning a sticker takes the dim off', () => {
		const h = build();
		h.screen.setView(view());
		expect(h.pic('pick_1').style.filter).toBe('grayscale(1) brightness(0.4)');
		h.screen.setView(view(['pick_1']));
		expect(h.pic('pick_1').style.filter ?? '').toBe('');
	});
	it('all 58 stickers draw a badge', () => {
		const h = build();
		h.screen.setView(view());
		for (const r of EARN_ACHIEVEMENT_ROWS) expect(h.pic(r.id).has('earn-art'), r.id).toBe(true);
	});
	it('with no art a sticker draws the block icon of its row as before, and nothing throws', () => {
		setArtLookupForTests(NOTHING);
		const h = build();
		expect(() => h.screen.setView(view(['pick_1']))).not.toThrow();
		expectIcon(h.pic('pick_1'), 'oak_planks', 40);
		expect(h.pic('pick_2').style.filter ?? '').toBe(''); // the dim of a locked block icon is the CSS (`.ss-card.locked .ss-pic`)
		for (const r of EARN_ACHIEVEMENT_ROWS) expect(h.pic(r.id).has('earn-art'), r.id).toBe(false);
	});
	it('the group icons stay block icons', () => {
		const h = build();
		h.screen.setView(view());
		const groups = h.root.find((e) => e.has('ss-group-pic'));
		expect(groups).toHaveLength(5);
		for (const g of groups) expect(g.has('earn-art')).toBe(false);
	});
});

describe('the CSS class `earn-art`', () => {
	it('is the last image-rendering rule of ui.css and sets it to auto (smooth art, not pixelated)', async () => {
		const { readFileSync } = await import('node:fs');
		const css = readFileSync('src/ui/ui.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
		const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /image-rendering/.test(m[2]));
		const last = rules[rules.length - 1];
		expect(last[1].trim()).toBe('.earn-art');
		expect(last[2]).toMatch(/image-rendering:\s*auto/);
		// Every other rule that sets it names one class and comes earlier, so the cascade gives the last one to `.earn-art`.
		for (const m of rules.slice(0, -1)) expect(m[1].trim(), m[1]).toMatch(/^(#?[\w-]+|\.[\w-]+(\s*,\s*\.[\w-]+)*)$/);
	});
});
