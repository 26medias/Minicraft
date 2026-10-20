import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { AIR } from '../data/blocks.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { lintKidString } from './kid-strings';
import { DRAG_PX, ResearchTree, cardClass, defaultBranch, iconBlockId, isDrag, lineCurve, wheelAction } from './research-tree';
import { TREE_BRANCHES, treeCard, treeRows, type TreeCardState, type TreeNode } from './research-tree-model';

const rows = treeRows();
const HAND = { owned: [0], equipped: 0 };
const POLISH_COST = { crafting_table: 1, granite: 6, diorite: 6, andesite: 6 };
const view = (id: string, research: string[] = [], inv: Record<string, number> = {}) => treeCard(rows.find((r) => r.id === id)!, rows, new Set(research), inv, HAND);

describe('cardClass', () => {
	it('is `rt-card` plus the state, one class per state', () => {
		const states: TreeCardState[] = ['learned', 'ready', 'short', 'locked'];
		const base = view('stone_cut');
		const classes = states.map((state) => cardClass({ ...base, state }));
		expect(classes).toEqual(['rt-card learned', 'rt-card ready', 'rt-card short', 'rt-card locked']);
	});
	it('follows the real state of a card', () => {
		expect(cardClass(view('stone_polish', ['stone_cut'], POLISH_COST))).toBe('rt-card ready');
		expect(cardClass(view('stone_polish'))).toBe('rt-card locked');
	});
});

describe('defaultBranch', () => {
	it('is the first branch that has a ready card, not the first branch', () => {
		// Nothing learned: the free root cards are ready, the first in branch order is wood (wood_strip).
		expect(defaultBranch(rows, new Set(), {}, HAND)).toBe('wood');
		// wood_strip is learned, so no wood card is ready; the next ready card is stone_cut.
		expect(defaultBranch(rows, new Set(['wood_strip']), {}, HAND)).toBe('stone');
		// Stone is learned too: the Workshop root (branch `work`) is ready, and no branch before it is.
		expect(defaultBranch(rows, new Set(['wood_strip', 'stone_cut']), {}, HAND)).toBe('work');
	});
	it('falls back to the first branch when no card is ready', () => {
		const all = new Set(rows.filter((r) => r.needs.length === 0).map((r) => r.id));
		expect(defaultBranch(rows, all, {}, HAND)).toBe(TREE_BRANCHES[0].id);
	});
	it('never answers a branch that has no cards', () => {
		const onlyStone = rows.filter((r) => r.branch === 'stone');
		expect(defaultBranch(onlyStone, new Set(['stone_cut']), {}, HAND)).toBe('stone'); // nothing ready: the first branch WITH cards
		expect(defaultBranch(onlyStone, new Set(), {}, HAND)).toBe('stone');
	});
});

describe('lineCurve', () => {
	const a: TreeNode = { id: 'a', x: 10, y: 20, w: 100, h: 40, col: 0, row: 0 };
	const b: TreeNode = { id: 'b', x: 300, y: 200, w: 100, h: 40, col: 1, row: 3 };
	it('starts at the right edge of the parent, in the middle, and ends at the left edge of the child', () => {
		const d = lineCurve(a, b);
		expect(d.startsWith('M 110 40 C ')).toBe(true);
		expect(d.endsWith(', 300 220')).toBe(true);
	});
	it('leaves to the right and arrives from the left, also for a child that sits left of its parent', () => {
		const back: TreeNode = { id: 'c', x: 0, y: 500, w: 100, h: 40, col: 0, row: 0 };
		const m = /^M (\S+) (\S+) C (\S+) (\S+), (\S+) (\S+), (\S+) (\S+)$/.exec(lineCurve(a, back))!;
		expect(Number(m[3])).toBeGreaterThan(Number(m[1]));
		expect(Number(m[5])).toBeLessThan(Number(m[7]));
	});
});

describe('isDrag and wheelAction', () => {
	it('a move of 5 px or less is a tap, more is a drag', () => {
		expect(DRAG_PX).toBe(5);
		expect(isDrag(3, 4)).toBe(false);
		expect(isDrag(0, 0)).toBe(false);
		expect(isDrag(4, 4)).toBe(true);
		expect(isDrag(-6, 0)).toBe(true);
	});
	const box = { scrollWidth: 1600, clientWidth: 800, scrollHeight: 500, clientHeight: 500, scrollTop: 0, deltaY: 100 };
	it('a wide box that cannot scroll down turns the wheel sideways (Review Focus 7)', () => {
		expect(wheelAction(box)).toBe('x');
		expect(wheelAction({ ...box, deltaY: -100 })).toBe('x');
	});
	it('a box that fits sideways, or a zero wheel, is left alone', () => {
		expect(wheelAction({ ...box, scrollWidth: 800 })).toBe('native');
		expect(wheelAction({ ...box, deltaY: 0 })).toBe('native');
	});
	it('a wide AND tall box scrolls up and down first, and sideways at the end of that direction', () => {
		const tall = { ...box, scrollHeight: 900, clientHeight: 300 };
		expect(wheelAction({ ...tall, scrollTop: 0 })).toBe('native'); // down: there is room
		expect(wheelAction({ ...tall, scrollTop: 600 })).toBe('x'); // at the bottom
		expect(wheelAction({ ...tall, scrollTop: 600, deltaY: -100 })).toBe('native'); // up: there is room
		expect(wheelAction({ ...tall, scrollTop: 0, deltaY: -100 })).toBe('x'); // at the top
	});
});

describe('pictures', () => {
	it('every card icon and every branch icon is a block the atlas can draw', () => {
		for (const r of rows) expect(iconBlockId(r.icon), `${r.id}: ${r.icon}`).not.toBe(AIR);
		for (const b of TREE_BRANCHES) expect(iconBlockId(b.icon), `${b.id}: ${b.icon}`).not.toBe(AIR);
		expect(iconBlockId('no_such_block')).toBe(AIR);
	});
});

describe('source', () => {
	it('builds its DOM with createElement: no innerHTML', () => {
		// Comments are cut first: the header comment names the rule.
		const src = readFileSync('src/ui/research-tree.ts', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
		expect(src).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
	});
});

describe('Research panel layout rules (Review Focus 6; the smoke measures the real layout)', () => {
	const css = readFileSync('src/ui/ui.css', 'utf8');
	const rule = (sel: string): string => new RegExp(`${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
	it('the panel is a flex column that can shrink', () => {
		expect(rule('.rt-root')).toMatch(/display:\s*flex/);
		expect(rule('.rt-root')).toMatch(/flex-direction:\s*column/);
		expect(rule('.rt-root')).toMatch(/min-height:\s*0/);
		expect(rule('.rt-root')).toMatch(/flex:\s*1/);
	});
	it('the scroll box takes the height that is left and scrolls, with no viewport-sum height (gate 2: calc(100vh - 290px) pushed the strip off screen)', () => {
		const r = rule('.rt-scroll');
		expect(r).toMatch(/flex:\s*1/);
		expect(r).toMatch(/min-height:\s*0/);
		expect(r).toMatch(/overflow:\s*auto/);
		expect(r).not.toMatch(/100vh/);
	});
	it('the detail panel keeps its size and has a maximum height', () => {
		expect(rule('.rt-detail')).toMatch(/flex:\s*none/);
		expect(rule('.rt-detail')).toMatch(/max-height:\s*\d+px/);
	});
	it('a ready card glows, a locked card is dimmed', () => {
		expect(rule('.rt-card.ready')).toMatch(/box-shadow:\s*0 0 12px 3px #ffe066/);
		expect(rule('.rt-card.locked')).toMatch(/opacity:\s*0\.55/);
	});
	it('a card is placed by the model: absolute, inside a relative canvas', () => {
		expect(rule('.rt-card')).toMatch(/position:\s*absolute/);
		expect(rule('.rt-canvas')).toMatch(/position:\s*relative/);
	});
});

// The class itself, through the fake DOM (it has no layout: positions are the model's numbers, scroll is a plain field).
const atlas = {
	pngUrl: 'atlas.png', size: 1024, tileSize: 16,
	tileRect: () => ({ u: 0, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
} as unknown as LoadedAtlas;

let undo: () => void;
beforeEach(() => { undo = installFakeDom(); });
afterEach(() => undo());

function build() {
	const container = new FakeEl('div');
	const tree = new ResearchTree(container as unknown as HTMLElement, atlas);
	const root = tree.root as unknown as FakeEl;
	const q = (cls: string) => root.find((e) => e.has(cls));
	return {
		tree, root, q,
		branchButtons: () => q('rt-branch'),
		mapButton: () => q('rt-map-button')[0],
		scroll: () => q('rt-scroll')[0],
		canvas: () => q('rt-canvas')[0],
		cards: () => q('rt-card'),
		card: (id: string) => q('rt-card').find((c) => c.dataset.card === id)!,
		lines: () => root.find((e) => e.tag === 'path'),
		detail: () => q('rt-detail')[0],
		learn: () => q('rt-learn')[0],
		pin: () => q('rt-pin')[0],
	};
}
const st = (inv: Record<string, number> = {}, research: string[] = []) => ({ inv, tools: HAND, research: new Set(research) });
const textOf = (e: FakeEl): string => [e.textContent, ...e.children.map(textOf)].join(' ');

describe('ResearchTree: structure', () => {
	it('has a button for each of the 12 branches and a map button, and draws nothing before it is shown', () => {
		const h = build();
		expect(h.root.has('rt-root')).toBe(true);
		expect(h.branchButtons().map((b) => b.dataset.branch)).toEqual(TREE_BRANCHES.map((b) => b.id));
		expect(h.mapButton()).toBeDefined();
		h.tree.setState(st());
		expect(h.cards()).toEqual([]);
		expect(h.tree.branch).toBeNull();
	});
	it('show(branch) draws the cards of that branch only, with the lines between them', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('stone');
		const ids = rows.filter((r) => r.branch === 'stone').map((r) => r.id);
		expect(h.cards().map((c) => c.dataset.card).sort()).toEqual([...ids].sort());
		expect(h.tree.branch).toBe('stone');
		const inBranch = rows.filter((r) => r.branch === 'stone').reduce((n, r) => n + r.requires.filter((p) => ids.includes(p)).length, 0);
		expect(h.lines().length).toBe(inBranch);
		expect(h.branchButtons().filter((b) => b.has('active')).map((b) => b.dataset.branch)).toEqual(['stone']);
	});
	it('show(null) draws the map: all 58 cards, a line for every requires, picture only', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show(null);
		expect(h.tree.branch).toBeNull();
		expect(h.cards().length).toBe(58);
		expect(h.lines().length).toBe(rows.reduce((n, r) => n + r.requires.length, 0));
		expect(h.cards().every((c) => c.has('map'))).toBe(true);
		expect(h.cards().some((c) => c.find((e) => e.has('rt-name')).length > 0)).toBe(false);
		expect(h.mapButton().has('active')).toBe(true);
	});
	it('show() with no argument opens the first branch with a ready card, then keeps the branch he chose', () => {
		const h = build();
		h.tree.setState(st({}, ['wood_strip']));
		h.tree.show();
		expect(h.tree.branch).toBe('stone');
		h.tree.show('metal');
		h.tree.show();
		expect(h.tree.branch).toBe('metal');
	});
	it('an unknown branch changes nothing', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('stone');
		h.tree.show('nope');
		expect(h.tree.branch).toBe('stone');
	});
	it('a card shows its picture and name, the lines of text show nowhere but in the detail of the selected card', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('stone');
		const card = h.card('stone_polish');
		expect(card.find((e) => e.has('rt-pic')).length).toBe(1);
		expect(card.find((e) => e.has('rt-name'))[0].textContent).toBe('Shiny Stone');
		expect(textOf(h.root)).not.toContain('Shiny granite, diorite and andesite.');
		h.tree.select('stone_polish');
		expect(textOf(h.detail())).toContain('Shiny granite, diorite and andesite.');
		expect(h.cards().filter((c) => textOf(c).includes('Shiny granite'))).toEqual([]);
	});
	it('a card is placed where the model says', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('stone');
		const cut = h.card('stone_cut');
		const polish = h.card('stone_polish');
		expect(cut.style.left).toBe('14px');
		expect(Number.parseInt(polish.style.left, 10)).toBeGreaterThan(Number.parseInt(cut.style.left, 10));
		expect(h.canvas().style.width).toMatch(/^\d+px$/);
	});
});

describe('ResearchTree: states and the glow (Review Focus 3)', () => {
	it('draws the four states from the state it is given', () => {
		const h = build();
		h.tree.setState(st(POLISH_COST, ['stone_cut']));
		h.tree.show('stone');
		expect(h.card('stone_cut').has('learned')).toBe(true);
		expect(h.card('stone_cut').find((e) => e.has('rt-check')).length).toBe(1);
		expect(h.card('stone_polish').has('ready')).toBe(true);
		expect(h.card('stone_kiln').has('short')).toBe(true);
		expect(h.card('stone_quartz').has('locked')).toBe(true);
	});
	it('a locked card never glows, even with the whole cost in the bag', () => {
		const h = build();
		h.tree.setState(st(POLISH_COST, []));
		h.tree.show('stone');
		expect(h.card('stone_polish').has('locked')).toBe(true);
		expect(h.card('stone_polish').has('ready')).toBe(false);
	});
	it('a branch button has the ready dot class only when a card of the branch is ready', () => {
		const h = build();
		h.tree.setState(st({}, ['wood_strip', 'stone_cut']));
		h.tree.show('metal');
		expect(h.branchButtons().filter((b) => b.has('has-ready')).map((b) => b.dataset.branch)).toEqual(['work']);
	});
	it('setState draws again only while shown, and redraws the classes', () => {
		const h = build();
		h.tree.show('stone');
		expect(h.card('stone_polish').has('locked')).toBe(true);
		h.tree.setState(st(POLISH_COST, ['stone_cut']));
		expect(h.card('stone_polish').has('ready')).toBe(true);
		h.tree.setVisible(false);
		h.tree.setState(st(POLISH_COST, ['stone_cut', 'stone_polish']));
		expect(h.card('stone_polish').has('ready')).toBe(true); // not drawn again while hidden
		h.tree.setVisible(true);
		expect(h.card('stone_polish').has('learned')).toBe(true);
	});
});

describe('ResearchTree: select, detail, learn, pin', () => {
	it('a tap on a card selects it and fills the detail with the name, the line and the cost chips', () => {
		const h = build();
		h.tree.setState(st({ ...POLISH_COST, granite: 5 }, ['stone_cut']));
		h.tree.show('stone');
		expect(textOf(h.detail())).toContain('Tap a card.');
		h.card('stone_polish').fire('click');
		expect(h.tree.selected).toBe('stone_polish');
		expect(h.card('stone_polish').has('selected')).toBe(true);
		const d = h.detail();
		expect(d.find((e) => e.has('rt-detail-name'))[0].textContent).toBe('Shiny Stone');
		const chips = d.find((e) => e.has('rt-chip'));
		expect(chips.length).toBe(4);
		const granite = chips.find((c) => (c.attrs['aria-label'] ?? '').includes('Granite'))!; // a chip has no title (the info bubble is the one tooltip); its aria-label keeps the old text
		expect(textOf(granite)).toContain('5 / 6');
		expect(granite.has('short')).toBe(true);
		expect(chips.filter((c) => c.has('short')).length).toBe(1);
		expect(granite.find((e) => e.has('rt-chip-icon')).length).toBeGreaterThan(0);
	});
	it('Learn is enabled only for a ready card, and presses the research recipe', () => {
		const h = build();
		const asked: string[] = [];
		h.tree.onLearn = (id) => { asked.push(id); return true; };
		h.tree.setState(st(POLISH_COST, ['stone_cut']));
		h.tree.show('stone');
		h.card('stone_quartz').fire('click'); // locked
		expect(h.learn().disabled).toBe(true);
		h.learn().fire('click');
		expect(asked).toEqual([]);
		h.card('stone_polish').fire('click'); // ready
		expect(h.learn().disabled).toBe(false);
		h.learn().fire('click');
		expect(asked).toEqual(['stone_polish']);
	});
	it('a short card has a disabled Learn button that does nothing (parents learned, cost not met)', () => {
		const h = build();
		const asked: string[] = [];
		h.tree.onLearn = (id) => { asked.push(id); return true; };
		h.tree.setState(st({ ...POLISH_COST, granite: 5 }, ['stone_cut']));
		h.tree.show('stone');
		h.card('stone_polish').fire('click');
		expect(h.card('stone_polish').has('short')).toBe(true);
		expect(h.learn().disabled).toBe(true);
		h.learn().fire('click');
		expect(asked).toEqual([]);
	});
	it('a learned card shows a check and no Learn button; the cost chips are gone', () => {
		const h = build();
		h.tree.setState(st({}, ['stone_cut']));
		h.tree.show('stone');
		h.card('stone_cut').fire('click');
		expect(h.learn()).toBeUndefined();
		expect(textOf(h.detail())).toContain('Learned');
		expect(h.detail().find((e) => e.has('rt-chip'))).toEqual([]);
	});
	it('after a learn that worked, a new state draws the card as learned', () => {
		const h = build();
		let research = ['stone_cut'];
		h.tree.onLearn = () => { research = [...research, 'stone_polish']; h.tree.setState(st({}, research)); return true; };
		h.tree.setState(st(POLISH_COST, research));
		h.tree.show('stone');
		h.card('stone_polish').fire('click');
		h.learn().fire('click');
		expect(h.card('stone_polish').has('learned')).toBe(true);
	});
	it('a learn that did not happen leaves the card as it was', () => {
		const h = build();
		h.tree.onLearn = () => false;
		h.tree.setState(st(POLISH_COST, ['stone_cut']));
		h.tree.show('stone');
		h.card('stone_polish').fire('click');
		h.learn().fire('click');
		expect(h.card('stone_polish').has('ready')).toBe(true);
	});
	it('Pin calls onPin with the id of the selected card', () => {
		const h = build();
		const pinned: string[] = [];
		h.tree.onPin = (id) => pinned.push(id);
		h.tree.setState(st());
		h.tree.show('stone');
		h.card('stone_kiln').fire('click');
		h.pin().fire('click');
		expect(pinned).toEqual(['stone_kiln']);
	});
	it('select(id) shows the branch of the card and selects it; an unknown id does nothing', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('stone');
		h.tree.select('metal_gems');
		expect(h.tree.branch).toBe('metal');
		expect(h.tree.selected).toBe('metal_gems');
		expect(h.card('metal_gems').has('selected')).toBe(true);
		h.tree.select('nope');
		expect(h.tree.branch).toBe('metal');
		expect(h.tree.selected).toBe('metal_gems');
	});
	it('a branch button leaves the selected card behind when that card is in another branch', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.select('metal_gems');
		h.branchButtons().find((b) => b.dataset.branch === 'stone')!.fire('click');
		expect(h.tree.branch).toBe('stone');
		expect(h.tree.selected).toBeNull();
	});
	it('the map button shows the map', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('stone');
		h.mapButton().fire('click');
		expect(h.tree.branch).toBeNull();
		expect(h.cards().length).toBe(58);
	});
});

describe('ResearchTree: "also needs" (Review Focus 5)', () => {
	it('Netherite shows a tag for each parent of another branch, on the card and in the detail, and a tap goes to that parent', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('metal');
		const tags = h.card('metal_netherite').find((e) => e.has('rt-tag'));
		expect(tags.map((t) => t.dataset.parent).sort()).toEqual(['nether_ore', 'stone_obsidian']);
		expect(tags.every((t) => t.tag === 'button' && t.find((e) => e.has('rt-tag-pic')).length === 1)).toBe(true);
		h.card('metal_netherite').fire('click');
		const inDetail = h.detail().find((e) => e.has('rt-also-tag'));
		expect(inDetail.map((t) => textOf(t).trim()).sort()).toEqual(['Also needs: Nether Ores (Nether)', 'Also needs: Obsidian (Stone)']);
		inDetail.find((t) => t.dataset.parent === 'nether_ore')!.fire('click');
		expect(h.tree.branch).toBe('nether');
		expect(h.tree.selected).toBe('nether_ore');
	});
	it('a tag on a card goes to its parent too', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('metal');
		h.card('metal_netherite').find((e) => e.has('rt-tag')).find((t) => t.dataset.parent === 'stone_obsidian')!.fire('click');
		expect(h.tree.branch).toBe('stone');
		expect(h.tree.selected).toBe('stone_obsidian');
	});
	it('a card with all its parents in its own branch has no tag', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('metal');
		expect(h.card('metal_gems').find((e) => e.has('rt-tag'))).toEqual([]);
	});
});

describe('ResearchTree: drag and scroll', () => {
	const press = (h: ReturnType<typeof build>, x: number, y: number) => h.scroll().fire('pointerdown', { pointerType: 'mouse', button: 0, clientX: x, clientY: y, pointerId: 1 });
	it('a drag of more than 5 px scrolls the box and selects no card', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('stone');
		h.scroll().scrollLeft = 300;
		press(h, 100, 100);
		h.scroll().fire('pointermove', { clientX: 60, clientY: 100, pointerId: 1 });
		h.scroll().fire('pointerup', { pointerId: 1 });
		expect(h.scroll().scrollLeft).toBe(340);
		h.card('stone_cut').fire('click'); // the click that follows the drag
		expect(h.tree.selected).toBeNull();
	});
	it('a press that moves 5 px or less is a tap: it selects, and the box does not move', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('stone');
		press(h, 100, 100);
		h.scroll().fire('pointermove', { clientX: 103, clientY: 104, pointerId: 1 });
		h.scroll().fire('pointerup', { pointerId: 1 });
		expect(h.scroll().scrollLeft).toBe(0);
		h.card('stone_cut').fire('click');
		expect(h.tree.selected).toBe('stone_cut');
	});
	it('after a drag, the next tap selects again', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('stone');
		press(h, 100, 100);
		h.scroll().fire('pointermove', { clientX: 10, clientY: 100, pointerId: 1 });
		h.scroll().fire('pointerup', { pointerId: 1 });
		press(h, 100, 100);
		h.scroll().fire('pointerup', { pointerId: 1 });
		h.card('stone_cut').fire('click');
		expect(h.tree.selected).toBe('stone_cut');
	});
	it('a finger does not start a drag (the browser scrolls by itself)', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('stone');
		h.scroll().fire('pointerdown', { pointerType: 'touch', button: 0, clientX: 100, clientY: 100, pointerId: 2 });
		h.scroll().fire('pointermove', { clientX: 10, clientY: 100, pointerId: 2 });
		expect(h.scroll().scrollLeft).toBe(0);
	});
	it('the wheel of a wide box that cannot scroll down moves it sideways, and the page does not scroll', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('stone');
		Object.assign(h.scroll(), { scrollWidth: 1600, clientWidth: 800, scrollHeight: 500, clientHeight: 500 });
		let prevented = false;
		h.scroll().fire('wheel', { deltaY: 120, preventDefault: () => { prevented = true; } });
		expect(h.scroll().scrollLeft).toBe(120);
		expect(prevented).toBe(true);
	});
	it('the wheel of a box that fits is left to the browser', () => {
		const h = build();
		h.tree.setState(st());
		h.tree.show('stone');
		Object.assign(h.scroll(), { scrollWidth: 800, clientWidth: 800, scrollHeight: 500, clientHeight: 500 });
		let prevented = false;
		h.scroll().fire('wheel', { deltaY: 120, preventDefault: () => { prevented = true; } });
		expect(h.scroll().scrollLeft).toBe(0);
		expect(prevented).toBe(false);
	});
});

describe('ResearchTree: kid strings (earn plan 3, Task 3)', () => {
	// The tree's own strings (Map, Learn, Pin, Tap a card., Learned, Also needs) were not linted in Task 2. Every text and every title the DOM draws
	// is linted ONE element at a time (the lint counts the words of a sentence). The card labels and lines come from the data and are linted there.
	// A cost chip's title is the hover text `IngredientView.title` of the Craft cards ("Oak Log or Birch Log or ...", 14 words for 5 accepted blocks); it is shared with the Craft screen and is not the tree's own string.
	const strings = (e: FakeEl): string[] => [e.textContent, e.has('rt-chip') ? '' : e.title, ...e.children.flatMap(strings)].filter((t) => t !== '');
	it('every text and title of every card, in every state, passes lintKidString', () => {
		const seen = new Set<string>();
		const allRows = treeRows();
		for (const research of [new Set<string>(), new Set(allRows.map((r) => r.id))]) {
			const h = build();
			h.tree.setState({ inv: {}, tools: HAND, research });
			h.tree.show(null);
			for (const t of strings(h.root)) seen.add(t); // nothing selected: the hint
			for (const r of allRows) {
				h.tree.select(r.id);
				for (const t of strings(h.root)) seen.add(t);
			}
		}
		for (const word of ['Map', 'Learn', 'Pin', 'Tap a card.', '✔ Learned']) expect([...seen]).toContain(word);
		expect([...seen].some((t) => t.startsWith('Also needs: '))).toBe(true);
		const bad = [...seen].flatMap((t) => lintKidString(t));
		expect(bad).toEqual([]);
	});
});
