import type { Inventory, PlayerTools } from '../data/crafting.data';
import type { Ingredient } from '../data/recipes.data';
import { EARN_BRANCHES } from '../data/earn/branches.data';
import { EARN_RESEARCH_RECIPES } from '../data/earn/earn-research';
import { EARN_RESEARCH_ROWS } from '../data/earn/research.earn.data';
import { CORE_RESEARCH, CORE_RESEARCH_RECIPES } from '../data/research.data';
import { craftState } from '../game/crafting';
import { ingredientViews, type IngredientView } from './craft-model';

/** The research tree view (spec 4.3): a pure model. The layout and the card states live here; `research-tree.ts` only draws them. */

export type TreeBranch = { id: string; label: string; color: string; icon: string };

/** The id of the branch that holds the 4 Wide Placing cards. */
const BUILD_BRANCH = 'build';

/** The 11 earn branches plus `build` (the 4 existing Wide Placing cards). */
export const TREE_BRANCHES: readonly TreeBranch[] = Object.freeze([
	...EARN_BRANCHES.map((b): TreeBranch => ({ id: b.id, label: b.label, color: b.color, icon: b.icon })),
	{ id: BUILD_BRANCH, label: 'Build', color: '#7aa0c8', icon: 'bricks' },
]);

export type TreeRow = { id: string; label: string; branch: string; requires: string[]; needs: Ingredient[]; icon: string; line: string };

/** The one-line text of each Wide Placing card (from BUILD_EXISTING in the design source). */
const BUILD_LINES: Readonly<Record<string, string>> = {
	shape_2x4: 'Place 2x4 blocks. Press T.',
	shape_4x4: 'Place 4x4 blocks.',
	shape_4x10: 'Place 4x10 blocks.',
	shape_10x10: 'Place 10x10 blocks.',
};

/** The 54 earn rows plus the 4 Wide Placing rows (branch 'build', icon 'bricks'). */
export function treeRows(): TreeRow[] {
	const earn = EARN_RESEARCH_ROWS.map((r): TreeRow => ({ id: r.id, label: r.label, branch: r.branch, requires: [...r.requires], needs: r.needs.map((n) => ({ anyOf: [...n.anyOf], count: n.count })), icon: r.icon, line: r.line }));
	const build = CORE_RESEARCH.map((r): TreeRow => ({
		id: r.id,
		label: r.label,
		branch: BUILD_BRANCH,
		requires: [...(r.requires ?? [])],
		needs: r.needs.map((n) => ({ anyOf: [...n.anyOf], count: n.count })),
		icon: 'bricks',
		line: BUILD_LINES[r.id] ?? '',
	}));
	return [...earn, ...build];
}

export type TreeDims = { cardW: number; cardH: number; gapX: number; gapY: number; pad: number };
export const BRANCH_DIMS: TreeDims = Object.freeze({ cardW: 270, cardH: 88, gapX: 60, gapY: 10, pad: 14 });
export const MAP_DIMS: TreeDims = Object.freeze({ cardW: 214, cardH: 66, gapX: 40, gapY: 10, pad: 14 });

export type TreeNode = { id: string; x: number; y: number; w: number; h: number; col: number; row: number };
export type TreeEdge = { from: string; to: string };
export type TreeLayout = { nodes: TreeNode[]; edges: TreeEdge[]; width: number; height: number };

/** The column and the row of each card of one branch. Column = depth over the parents in this branch; row = the order among the cards of the same depth (data order). */
function gridOf(rows: readonly TreeRow[], branch: string): { id: string; col: number; row: number }[] {
	const mine = rows.filter((r) => r.branch === branch);
	const ids = new Set(mine.map((r) => r.id));
	const byId = new Map(mine.map((r) => [r.id, r]));
	const memo = new Map<string, number>();
	const depth = (id: string): number => {
		const hit = memo.get(id);
		if (hit !== undefined) return hit;
		const parents = byId.get(id)!.requires.filter((p) => ids.has(p));
		const d = parents.length === 0 ? 0 : 1 + Math.max(...parents.map(depth));
		memo.set(id, d);
		return d;
	};
	const seen = new Map<number, number>();
	return mine.map((r) => {
		const col = depth(r.id);
		const row = seen.get(col) ?? 0;
		seen.set(col, row + 1);
		return { id: r.id, col, row };
	});
}

/** The tallest column of a grid, in cards. */
function tallest(grid: readonly { row: number }[]): number {
	return grid.length === 0 ? 0 : Math.max(...grid.map((g) => g.row)) + 1;
}

/** The pixel width of `cols` columns. */
function widthOf(cols: number, d: TreeDims): number {
	return d.pad * 2 + cols * d.cardW + Math.max(0, cols - 1) * d.gapX;
}

/** One branch: column = depth counted over the parents IN this branch; row = order inside the column. Edges only between cards of the branch. */
export function layoutBranch(rows: readonly TreeRow[], branch: string, dims: TreeDims = BRANCH_DIMS): TreeLayout {
	const grid = gridOf(rows, branch);
	const ids = new Set(grid.map((g) => g.id));
	const nodes = grid.map((g): TreeNode => ({
		id: g.id,
		x: dims.pad + g.col * (dims.cardW + dims.gapX),
		y: dims.pad + g.row * (dims.cardH + dims.gapY),
		w: dims.cardW,
		h: dims.cardH,
		col: g.col,
		row: g.row,
	}));
	const edges: TreeEdge[] = [];
	for (const r of rows) if (ids.has(r.id)) for (const p of r.requires) if (ids.has(p)) edges.push({ from: p, to: r.id });
	const cols = grid.length === 0 ? 0 : Math.max(...grid.map((g) => g.col)) + 1;
	const n = tallest(grid);
	return { nodes, edges, width: widthOf(cols, dims), height: dims.pad * 2 + n * dims.cardH + Math.max(0, n - 1) * dims.gapY };
}

/**
 * Every branch as a lane, stacked in `TREE_BRANCHES` order; edges between ALL cards (also across lanes).
 * In a node, `col` is the depth inside the lane and `row` the row inside the lane; `y` is absolute.
 */
export function layoutMap(rows: readonly TreeRow[], dims: TreeDims = MAP_DIMS): TreeLayout {
	const nodes: TreeNode[] = [];
	let top = dims.pad;
	let maxCols = 0;
	for (const b of TREE_BRANCHES) {
		const grid = gridOf(rows, b.id);
		if (grid.length === 0) continue;
		for (const g of grid) {
			nodes.push({
				id: g.id,
				x: dims.pad + g.col * (dims.cardW + dims.gapX),
				y: top + g.row * (dims.cardH + dims.gapY),
				w: dims.cardW,
				h: dims.cardH,
				col: g.col,
				row: g.row,
			});
		}
		maxCols = Math.max(maxCols, Math.max(...grid.map((g) => g.col)) + 1);
		const n = tallest(grid);
		top += n * dims.cardH + (n - 1) * dims.gapY + dims.gapY + dims.pad;
	}
	const edges: TreeEdge[] = [];
	for (const r of rows) for (const p of r.requires) edges.push({ from: p, to: r.id });
	// `top` ends one lane gap plus one pad below the last lane: the bottom pad is already there.
	return { nodes, edges, width: widthOf(maxCols, dims), height: Math.max(dims.pad * 2, top - dims.gapY) };
}

export type TreeCardState = 'learned' | 'ready' | 'short' | 'locked';
export type TreeCardView = {
	id: string; label: string; line: string; branch: string; icon: string;
	/** learned = he has it; ready = the cost is met and the parents are learned (glows); short = parents learned, cost not met; locked = a parent is not learned. */
	state: TreeCardState;
	/** have / need chips; [] when learned. */
	costs: IngredientView[];
	/** Parents that sit in ANOTHER branch. */
	alsoNeeds: { id: string; label: string; branch: string }[];
	/** Parents not learned yet. */
	missingParents: { id: string; label: string }[];
	/** The research recipe he presses to learn it. */
	recipeId: string;
};

const RESEARCH_RECIPES = [...EARN_RESEARCH_RECIPES, ...CORE_RESEARCH_RECIPES];

export function treeCard(row: TreeRow, rows: readonly TreeRow[], research: ReadonlySet<string>, inv: Inventory, tools: PlayerTools): TreeCardView {
	const recipe = RESEARCH_RECIPES.find((r) => r.id === row.id);
	if (recipe === undefined) throw new Error(`no research recipe for card ${row.id}`);
	const crafted = craftState(recipe, inv, tools, research);
	const state: TreeCardState = crafted === 'owned' ? 'learned' : crafted;
	const parents = row.requires.map((id) => rows.find((r) => r.id === id)).filter((r): r is TreeRow => r !== undefined);
	return {
		id: row.id,
		label: row.label,
		line: row.line,
		branch: row.branch,
		icon: row.icon,
		state,
		costs: state === 'learned' ? [] : ingredientViews(recipe, inv),
		alsoNeeds: parents.filter((p) => p.branch !== row.branch).map((p) => ({ id: p.id, label: p.label, branch: p.branch })),
		missingParents: parents.filter((p) => !research.has(p.id)).map((p) => ({ id: p.id, label: p.label })),
		recipeId: recipe.id,
	};
}
