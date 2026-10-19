import { describe, it, expect } from 'vitest';
import { BRANCH_DIMS, MAP_DIMS, TREE_BRANCHES, layoutBranch, layoutMap, treeCard, treeRows, type TreeLayout, type TreeNode } from './research-tree-model';
import { lintKidString } from './kid-strings';

const rows = treeRows();
const overlap = (a: TreeNode, b: TreeNode): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const noOverlap = (l: TreeLayout): string[] => {
	const bad: string[] = [];
	for (let i = 0; i < l.nodes.length; i++) for (let j = i + 1; j < l.nodes.length; j++) if (overlap(l.nodes[i], l.nodes[j])) bad.push(`${l.nodes[i].id} / ${l.nodes[j].id}`);
	return bad;
};
const HAND = { owned: [0], equipped: 0 };

describe('treeRows and branches (spec §4.3)', () => {
	it('58 cards: the 54 earn cards and the 4 Wide Placing cards, in 12 branches', () => {
		expect(rows.length).toBe(58);
		expect(TREE_BRANCHES.length).toBe(12);
		expect(rows.filter((r) => r.branch === 'build').map((r) => r.id)).toEqual(['shape_2x4', 'shape_4x4', 'shape_4x10', 'shape_10x10']);
		for (const r of rows) expect(TREE_BRANCHES.some((b) => b.id === r.branch), r.id).toBe(true);
	});
	it('each branch holds 1 to 14 cards (Review Focus 2)', () => {
		for (const b of TREE_BRANCHES) {
			const n = rows.filter((r) => r.branch === b.id).length;
			expect(n, b.id).toBeGreaterThanOrEqual(1);
			expect(n, b.id).toBeLessThanOrEqual(14);
		}
	});
	it('every card has a label and a line a child can read', () => {
		for (const r of rows) for (const s of [r.label, r.line]) expect(lintKidString(s), `${r.id}: ${s}`).toEqual([]);
	});
});

describe('layoutBranch (Review Focus 1)', () => {
	for (const b of TREE_BRANCHES) {
		it(`${b.id}: only its cards, no overlap, every card inside the box, children right of their parents`, () => {
			const l = layoutBranch(rows, b.id);
			const ids = rows.filter((r) => r.branch === b.id).map((r) => r.id).sort();
			expect(l.nodes.map((n) => n.id).sort()).toEqual(ids);
			expect(noOverlap(l)).toEqual([]);
			for (const n of l.nodes) {
				expect(n.x).toBeGreaterThanOrEqual(0);
				expect(n.y).toBeGreaterThanOrEqual(0);
				expect(n.x + n.w).toBeLessThanOrEqual(l.width);
				expect(n.y + n.h).toBeLessThanOrEqual(l.height);
			}
			const byId = new Map(l.nodes.map((n) => [n.id, n]));
			for (const e of l.edges) {
				expect(byId.has(e.from) && byId.has(e.to), `${e.from} > ${e.to}`).toBe(true);
				expect(byId.get(e.to)!.col, `${e.from} > ${e.to}`).toBeGreaterThan(byId.get(e.from)!.col);
			}
		});
	}
	it('a branch view has no edge to a card of another branch', () => {
		// Catches: a line that leaves the box (Metal Netherite has three parents in other branches).
		const l = layoutBranch(rows, 'metal');
		const ids = new Set(l.nodes.map((n) => n.id));
		for (const e of l.edges) expect(ids.has(e.from) && ids.has(e.to)).toBe(true);
	});
	it('the default dimensions are BRANCH_DIMS (270 x 88, gap 60 x 10, pad 14)', () => {
		expect(BRANCH_DIMS).toEqual({ cardW: 270, cardH: 88, gapX: 60, gapY: 10, pad: 14 });
		expect(layoutBranch(rows, 'stone')).toEqual(layoutBranch(rows, 'stone', BRANCH_DIMS));
	});
	it('uses the given dimensions, and a card sits where the algorithm says (gate 2: positions were untested)', () => {
		const d = { cardW: 100, cardH: 40, gapX: 30, gapY: 7, pad: 5 };
		const l = layoutBranch(rows, 'stone', d);
		expect(l.nodes.every((n) => n.w === 100 && n.h === 40)).toBe(true);
		for (const n of l.nodes) {
			expect(n.x, n.id).toBe(d.pad + n.col * (d.cardW + d.gapX));
			expect(n.y, n.id).toBe(d.pad + n.row * (d.cardH + d.gapY));
		}
		const maxCol = Math.max(...l.nodes.map((n) => n.col));
		expect(l.width).toBe(d.pad * 2 + (maxCol + 1) * d.cardW + maxCol * d.gapX);
		expect(Math.min(...l.nodes.map((n) => n.col))).toBe(0);
	});
});

describe('layoutMap', () => {
	it('places all 58 cards with no overlap, inside the box, and has an edge for every requires', () => {
		const l = layoutMap(rows, MAP_DIMS);
		expect(l.nodes.length).toBe(58);
		expect(noOverlap(l)).toEqual([]);
		for (const n of l.nodes) {
			expect(n.x).toBeGreaterThanOrEqual(0);
			expect(n.y).toBeGreaterThanOrEqual(0);
			expect(n.x + n.w).toBeLessThanOrEqual(l.width);
			expect(n.y + n.h).toBeLessThanOrEqual(l.height);
		}
		expect(l.width).toBeGreaterThan(0);
		expect(l.height).toBeGreaterThan(0);
		const want = rows.reduce((n, r) => n + r.requires.length, 0);
		expect(l.edges.length).toBe(want);
	});
	it('follows the dimensions it is given, and lanes are separated by at least gapY', () => {
		const d = { cardW: 50, cardH: 20, gapX: 9, gapY: 6, pad: 3 };
		const l = layoutMap(rows, d);
		expect(l.nodes.every((n) => n.w === 50 && n.h === 20)).toBe(true);
		const byBranch = new Map<string, TreeNode[]>();
		for (const r of rows) byBranch.set(r.branch, [...(byBranch.get(r.branch) ?? []), l.nodes.find((n) => n.id === r.id)!]);
		const lanes = [...byBranch.values()].map((ns) => ({ top: Math.min(...ns.map((n) => n.y)), bottom: Math.max(...ns.map((n) => n.y + n.h)) })).sort((a, b) => a.top - b.top);
		for (let i = 1; i < lanes.length; i++) expect(lanes[i].top - lanes[i - 1].bottom).toBeGreaterThanOrEqual(d.gapY);
	});
});

describe('treeCard (Review Focus 3, 5)', () => {
	const polish = rows.find((r) => r.id === 'stone_polish')!;
	const enough = { crafting_table: 1, granite: 6, diorite: 6, andesite: 6 };
	it('learned when he has it, with no cost chips', () => {
		const c = treeCard(polish, rows, new Set(['stone_cut', 'stone_polish']), {}, HAND);
		expect(c.state).toBe('learned');
		expect(c.costs).toEqual([]);
	});
	it('locked when a parent is not learned, even with the full cost in the bag, and it names the parent', () => {
		// Catches (Review Focus 3): a card that glows while its parent is missing.
		const c = treeCard(polish, rows, new Set(), enough, HAND);
		expect(c.state).toBe('locked');
		expect(c.missingParents).toEqual([{ id: 'stone_cut', label: rows.find((r) => r.id === 'stone_cut')!.label }]);
	});
	it('ready when the parent is learned and the cost is met; short when it is not', () => {
		const learned = new Set(['stone_cut']);
		expect(treeCard(polish, rows, learned, enough, HAND).state).toBe('ready');
		const c = treeCard(polish, rows, learned, { ...enough, granite: 5 }, HAND);
		expect(c.state).toBe('short');
		expect(c.costs.find((i) => i.label.toLowerCase().includes('granite'))).toMatchObject({ have: 5, need: 6, short: true });
	});
	it('names a parent that sits in another branch as "also needs"', () => {
		const net = rows.find((r) => r.id === 'metal_netherite')!;
		const c = treeCard(net, rows, new Set(), {}, HAND);
		expect(c.alsoNeeds.map((p) => p.id).sort()).toEqual(['nether_ore', 'stone_obsidian']); // metal_gems is in the same branch
		expect(c.alsoNeeds.every((p) => p.branch !== 'metal')).toBe(true);
		expect(c.missingParents.map((p) => p.id).sort()).toEqual(['metal_gems', 'nether_ore', 'stone_obsidian']);
	});
	it('a parent that is learned leaves the missing list (gate 2: a card that lists every parent stayed green)', () => {
		const net = rows.find((r) => r.id === 'metal_netherite')!;
		const c = treeCard(net, rows, new Set(['metal_gems']), {}, HAND);
		expect(c.missingParents.map((p) => p.id).sort()).toEqual(['nether_ore', 'stone_obsidian']);
	});
	it('a free root card is `short` or `ready` (it has no cost, so `ready`), and recipeId is the research recipe', () => {
		const root = rows.find((r) => r.id === 'stone_cut')!;
		const c = treeCard(root, rows, new Set(), {}, HAND);
		expect(c.recipeId).toBe('stone_cut');
		expect(c.state).toBe('ready');
		expect(c.costs).toEqual([]);
	});
	it('a Wide Placing card works too (branch build): the first is open, the second waits for it', () => {
		const first = treeCard(rows.find((r) => r.id === 'shape_2x4')!, rows, new Set(), {}, HAND);
		expect(first.state).toBe('short');
		const second = treeCard(rows.find((r) => r.id === 'shape_4x4')!, rows, new Set(), {}, HAND);
		expect(second.state).toBe('locked');
		expect(second.missingParents.map((p) => p.id)).toEqual(['shape_2x4']);
	});
});
