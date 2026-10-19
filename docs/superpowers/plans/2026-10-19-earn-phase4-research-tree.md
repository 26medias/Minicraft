# Earn Every Block — Plan 3: the research tree view (R1 phase 4), v2 after gate 2

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In an earn world the I screen has a third tab, Research. It shows one branch of the research tree at a time as big cards joined by lines, with a map of all branches as a second view. A card shows its picture and name; a tapped card shows its cost as icon chips and a Learn button; a learnable card glows. Until the art arrives (R3), cards use block icons.

**Architecture:** A pure model (`src/ui/research-tree-model.ts`) does the layout and the card states, and is unit-tested (no overlap, one branch at a time, parents named when they sit in another branch). A DOM class (`src/ui/research-tree.ts`) draws what the model says, in a scrollable box. `Inventory` hosts it as a tab. Learning a card goes through the existing Craft path (the research card is a recipe with output `research`), so `applyCraft` and the toast are reused.

**Tech Stack:** TypeScript, DOM + one SVG layer for the lines, vitest (`environment: 'node'`), Playwright headless for the smoke.

**Spec:** `docs/superpowers/specs/2026-10-18-earn-every-block-design.md` §4.3. Plans 1 and 2 are merged first: this plan uses `EARN_RESEARCH_ROWS`, `EARN_BRANCHES`, `EARN_RESEARCH_RECIPES`, `earnTab`, `CountMode`, `craftCards`, `craftState`, `EARN_TAB_DEFS`, `IngredientView.pictures` and `chipPictures` (Plan 2, Task 3), `onCraft(recipeId, qty)` (Plan 2, Task 4), and the fake DOM helper `src/ui/fake-dom.test-utils.ts` (`FakeEl`).

**Execution sessions.** Session A: Tasks 1 and 2. Session B: Tasks 3 and 4.

## Global Constraints

All of Plan 1's and Plan 2's Global Constraints apply. In addition:

- The Research tab exists only when `mustMine === 'earn'`. A world that is not an earn world draws exactly the I screen it draws today.
- Branch view by default (kid lens): one branch at a time, 1 to 14 big cards (the data has branches of 1, 3 and 12 cards: the test pins 1 to 14). A parent in another branch is named on the card as "also needs". The map of all branches is a second view, reached by a button.
- Icon-first: a card shows the picture and a short name; the one-line text (`line`) shows only on the selected card. Cost chips (icon, have / need) show only on the selected card.
- No new progression system, no timers, nothing lost. Pinning to the tracker is a callback only in this plan (`ResearchTree.onPin` -> `Inventory.onPinCard`); the tracker and the stored pin are Plan 4.
- **The hotbar strip must stay on screen.** The Research panel is a flex column (`display:flex; flex-direction:column; flex:1; min-height:0`), the scroll box is `flex:1; min-height:0`, the detail panel has a fixed maximum height. Gate 2 mocked the first version (`max-height: calc(100vh - 290px)` plus a detail panel): the strip ended at y=795 in a 720 px viewport.
- Cards use block icons from the atlas (`paintBlock` style of `inventory.ts`). No image files: R3 adds art.
- Every kid string passes `lintKidString` (`src/ui/kid-strings.ts`).
- Smoke: headless, `--mute-audio`, a free port that is not 5173, network blocked (the pattern of Plan 2 Task 7).

## Review Focus

1. **A card hidden behind another.** The layout must never place two cards on the same spot, in a branch view or in the map. [Task 1]
2. **A branch with too many cards** (more than 14) or none. [Task 1]
3. **A learnable card that cannot be learned** (a parent missing but the card glows), and the reverse. [Task 1]
4. **The Research tab in a world that is not an earn world.** [Task 3]
5. **A cross-branch parent that is invisible.** Metal Netherite needs cards of three other branches: the child must see which, and be able to tap it. [Task 1, Task 2]
6. **The hotbar strip pushed off screen** by the Research panel, at 1024×600. [Task 2, Task 4]
7. **A wide branch that cannot be scrolled with a mouse wheel.** The Stone branch is 1618×508 px at the branch card size. [Task 2]

## File Structure

| File | Responsibility |
|---|---|
| `src/ui/research-tree-model.ts` (new) | `TREE_BRANCHES`, `treeRows()`, `layoutBranch`, `layoutMap`, `treeCard`, `branchOf` — pure |
| `src/ui/research-tree.ts` (new) | `ResearchTree` DOM class |
| `src/ui/research-tree.test.ts`, `src/ui/research-tree-model.test.ts` (new) | tests |
| `src/ui/inventory.ts` | third tab, hosts `ResearchTree` |
| `src/ui/ui.css` | tree styles |
| `src/main.ts` | wires `onLearn`, passes state, enables the tab |
| `scripts/craft-layout-smoke.ts` | extend: the Research tab at two sizes |

---

## Task 1: The pure model

**Files:**
- Create: `src/ui/research-tree-model.ts`
- Test: `src/ui/research-tree-model.test.ts`

**Interfaces:**
- Consumes: `EARN_RESEARCH_ROWS` (`src/data/earn/research.earn.data.ts`), `EARN_BRANCHES`, `CORE_RESEARCH` (the 4 Wide Placing cards), `craftState`, `haveOf` (`src/game/crafting.ts`), `EARN_RESEARCH_RECIPES`, the `IngredientView` type of `craft-model.ts`.
- Produces:

```ts
export type TreeBranch = { id: string; label: string; color: string; icon: string };
/** The 11 earn branches plus `build` (the 4 existing Wide Placing cards). */
export const TREE_BRANCHES: readonly TreeBranch[];
export type TreeRow = { id: string; label: string; branch: string; requires: string[]; needs: Ingredient[]; icon: string; line: string };
/** The 54 earn rows plus the 4 Wide Placing rows (branch 'build', icon 'bricks'). */
export function treeRows(): TreeRow[];

export type TreeDims = { cardW: number; cardH: number; gapX: number; gapY: number; pad: number };
export const BRANCH_DIMS: TreeDims;   // { cardW: 270, cardH: 88, gapX: 60, gapY: 10, pad: 14 }
export const MAP_DIMS: TreeDims;      // { cardW: 214, cardH: 66, gapX: 40, gapY: 10, pad: 14 }
export type TreeNode = { id: string; x: number; y: number; w: number; h: number; col: number; row: number };
export type TreeEdge = { from: string; to: string };
export type TreeLayout = { nodes: TreeNode[]; edges: TreeEdge[]; width: number; height: number };
/** One branch: column = depth counted over the parents IN this branch; row = order inside the column. Edges only between cards of the branch. */
export function layoutBranch(rows: readonly TreeRow[], branch: string, dims?: TreeDims): TreeLayout;
/** Every branch as a lane, stacked in `TREE_BRANCHES` order; edges between ALL cards (also across lanes). */
export function layoutMap(rows: readonly TreeRow[], dims?: TreeDims): TreeLayout;

export type TreeCardState = 'learned' | 'ready' | 'short' | 'locked';
export type TreeCardView = {
	id: string; label: string; line: string; branch: string; icon: string;
	state: TreeCardState;            // learned = he has it; ready = the cost is met and the parents are learned (glows); short = parents learned, cost not met; locked = a parent is not learned
	costs: IngredientView[];          // have / need chips; [] when learned
	alsoNeeds: { id: string; label: string; branch: string }[];   // parents that sit in ANOTHER branch
	missingParents: { id: string; label: string }[];              // parents not learned yet
	recipeId: string;                 // the research recipe he presses to learn it
};
export function treeCard(row: TreeRow, rows: readonly TreeRow[], research: ReadonlySet<string>, inv: Inventory, tools: PlayerTools): TreeCardView;
```

Card state uses `craftState` of the card's research recipe: `owned` = learned, `locked` = a parent is missing, `ready`, `short`.

- [ ] **Step 1: Write the failing tests**

`src/ui/research-tree-model.test.ts`:

```ts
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
```

- [ ] **Step 2: Run and see them fail** (`./research-tree-model` does not exist).

- [ ] **Step 3: Write the model.**

Layout algorithm (the one of the proposal page, `earn-blocks-draft/site.mjs` lines 336-350):
- depth of a card inside a branch = 0 if it has no parent in the same branch, else 1 + the max depth of its in-branch parents (memoised; the checker proves there is no cycle).
- column = depth; row = the order of the card among the cards of the same depth (data order).
- `x = pad + col * (cardW + gapX)`, `y = pad + row * (cardH + gapY)`; `width = pad * 2 + (maxCol + 1) * cardW + maxCol * gapX`; `height = pad * 2 + maxRow * cardH + (maxRow - 1) * gapY` where `maxRow` is the largest count of cards in one column.
- `layoutMap`: lanes in `TREE_BRANCHES` order. In a lane the depth counts the in-branch parents only (as `layoutBranch`). A lane's height is its tallest column; lanes stack with a `gapY` gap and one extra `pad`; `edges` has one entry per `requires` pair of all cards (a cross-lane edge is drawn as a line between lanes).
- `treeRows()`: `EARN_RESEARCH_ROWS` mapped to `TreeRow`, plus `CORE_RESEARCH` mapped: `{ id, label, branch: 'build', requires: r.requires ?? [], needs: r.needs, icon: 'bricks', line: <the line below> }` with lines `'Place 2x4 blocks. Press T.'`, `'Place 4x4 blocks.'`, `'Place 4x10 blocks.'`, `'Place 10x10 blocks.'` (from `BUILD_EXISTING` in the design source).
- `TREE_BRANCHES`: `EARN_BRANCHES` plus `{ id: 'build', label: 'Build', color: '#7aa0c8', icon: 'bricks' }`.
- `treeCard`: `recipe = [...EARN_RESEARCH_RECIPES, ...CORE_RESEARCH_RECIPES].find((r) => r.id === row.id)`; `state` from `craftState(recipe, inv, tools, research)` (`owned` -> `learned`); `costs` from the `IngredientView` rows of `craftCards([recipe], inv, tools, research)[0]` but built from `recipe.needs` even when the card is locked (the card view hides ingredients for a locked card; the tree wants them when selected): reuse the chip construction by exporting a small helper `ingredientViews(recipe, inv)` from `craft-model.ts` (extract it from `craftCards`; `craftCards` must produce exactly the same output as before: the old tests pin it).
- `alsoNeeds` and `missingParents` from `row.requires` and `rows`.

- [ ] **Step 4: Run, see green; run `src/ui` old suites.**
- [ ] **Step 5: Mutation check.** (1) layout: `x = pad + col * cardW` (no gap): RED (overlap or edge test). (2) `depth` counts parents of other branches: RED (`children right of parents` or the box test). (3) `treeCard` ignores `missingParents` for `state` (uses only `short`): RED. (4) drop the `build` branch rows: RED. Restore each.
- [ ] **Step 6: Commit** (explicit paths, branch check, STE message).

## Task 2: The DOM class `ResearchTree`

**Files:**
- Create: `src/ui/research-tree.ts`, `src/ui/research-tree.test.ts`
- Modify: `src/ui/ui.css`

**Interfaces:**
```ts
export class ResearchTree {
	constructor(container: HTMLElement, atlas: LoadedAtlas);
	readonly root: HTMLDivElement;
	/** New counts, tools and learned set. Re-renders only while shown. */
	setState(state: { inv: Inventory; tools: PlayerTools; research: ReadonlySet<string> }): void;
	/** Show one branch (default: the first branch that has a ready card, else the first). `null` shows the map. */
	show(branch: string | null): void;
	onLearn: ((recipeId: string) => boolean) | null;     // true when the learn happened
	onPin: ((id: string) => void) | null;                // callback only in this plan
	readonly branch: string | null;                      // the branch shown, null = map
	readonly selected: string | null;
	/** Show the branch of this card and select it (used by the "also needs" tags, the tracker and a locked Craft card). Unknown id: nothing. */
	select(id: string): void;
}
```
DOM (class names are the contract of the smoke script):
- `.rt-root` is `display:flex; flex-direction:column; min-height:0; flex:1`. It holds: `.rt-branches` (12 icon buttons `.rt-branch[data-branch=...]`, a `.rt-map-button`), `.rt-scroll` (overflow auto) containing `.rt-canvas` (position relative, sized to the layout) with an `<svg class="rt-lines">` and the cards `.rt-card[data-card=<id>]` absolutely positioned; `.rt-detail` below (the selected card: name, `line`, cost chips `.rt-chip`, the "also needs" row `.rt-also`, `.rt-learn` button, `.rt-pin` button).
- The "also needs" tag on a card and in the detail is a BUTTON: a tap calls `select(parentId)` (it shows the parent's branch and selects the parent). Gate 2: 19 of the 54 cards have a parent in another branch.
- The scroll box converts the mouse wheel to a horizontal scroll when the canvas is wider than the box and not taller (`wheel` handler: `scrollLeft += deltaY`), and scrolls by dragging (pointer down, move, up; a drag of more than 5 px does not select a card). Both are small and use native `scrollLeft`/`scrollTop`.
- Cost chips draw `IngredientView.pictures` (up to 3 accepted blocks, never a never-generated block first: Plan 2, Task 3), as the Craft cards do.
- A card draws the picture (atlas block icon, 40 px), the label, and a state class: `learned`, `ready` (glow), `short`, `locked` (dimmed). A card in the map view is smaller (`MAP_DIMS`) and shows the picture only.
- A branch button shows the branch icon and a dot when the branch has a `ready` card.
- Click a card: select it (the detail updates; the card gets an outline). Click `.rt-learn` (enabled only when `ready`): `onLearn(recipeId)`; on `true` the card is re-rendered as learned.
- Lines: SVG `<path>` from the right edge of the parent to the left edge of the child (cubic curve), colour of the branch, dimmed when the child is locked.
- "also needs" text: `Also needs: <label> (<branch label>)` for each cross-branch parent, shown on the card as a small tag with the parent's picture AND in the detail.

- [ ] **Step 1: Tests.** The unit tests have no DOM (`environment: 'node'`). Test what can be tested without a DOM: export from `research-tree.ts` the pure helpers it uses and test them: `cardClass(view: TreeCardView): string` (the CSS class list), `defaultBranch(rows, research, inv, tools): string` (the first branch with a ready card, else the first branch, never a branch with no cards), `lineCurve(a: TreeNode, b: TreeNode): string` (the SVG path). Tests: `cardClass` for the four states; `defaultBranch` picks the ready branch and falls back; `lineCurve` starts at `a.x + a.w, a.y + a.h/2` and ends at `b.x, b.y + b.h/2`. The DOM itself is covered by the smoke script (Task 4) and a source scan that `research-tree.ts` has no `innerHTML` (the repo style builds DOM with `createElement`).
- [ ] **Step 2-4:** write the class, the CSS (`.rt-*` rules: the glow is `box-shadow: 0 0 12px 3px #ffe066` on `.rt-card.ready`; `locked` is `opacity: 0.55`; the scroll box is `max-height: calc(100vh - 290px)`, like the Blocks grid), run tests and `npm run typecheck`.
- [ ] **Step 5: Mutation check** on the three helpers. **Step 6: Commit.**

## Task 3: The Research tab in the I screen

**Files:**
- Modify: `src/ui/inventory.ts`, `src/ui/craft-model.ts` (`InventoryTab`, `resolveInventoryTab`), `src/ui/ui.css`, `src/main.ts`
- Test: `src/ui/inventory.test.ts` (fake DOM), `src/ui/craft-model.earn.test.ts` (extend), `src/game/earn-wiring.test.ts` (extend)

**Interfaces:**
- `InventoryTab = 'blocks' | 'craft' | 'research' | 'quests'` (Plan 4 uses `'quests'`; this plan defines the type and the tab machinery for both).
- `Inventory.enableTabs(tabs: { research?: boolean; quests?: boolean }): void` — shows or hides the extra tab buttons; both off by default. (This replaces a single-purpose `enableResearchTab`: gate 2 found that Plan 4 needed a second tab.)
- `resolveInventoryTab(tab: InventoryTab, enabled: { research: boolean; quests: boolean }): InventoryTab` (pure, in `craft-model.ts`) — a disabled extra tab resolves to `'blocks'`.
- `Inventory.onLearn: ((recipeId: string) => boolean) | null` — set by `main.ts` to `onCraft` with `qty` 1.
- `Inventory.onPinCard: ((id: string) => void) | null` — wired from `ResearchTree.onPin`.
- `Inventory.pointAt(target: { tab: 'craft' | 'research'; id: string }): void` — opens the I screen's tab and shows the card: for `'research'` it calls `tree.select(id)`; for `'craft'` it sets `highlight = id`, switches to the tab of the recipe `id` (`this.recipes.find`), and scrolls it into view (the existing locked-card jump logic). Plan 4's tracker and Plan 2's locked-card tap use it.
- `Inventory.setState` pushes `{ inv, tools, research }` to the tree.

- [ ] **Step 1: Tests (fake DOM and the model).** `inventory.test.ts` (fake DOM; stub `ResearchTree` with a small fake by injecting the class through the constructor option `researchTreeFactory?: (container, atlas) => { root: FakeEl; ... }`, or build the real one if it works with `FakeEl`): (a) by default the tab strip has two buttons (`blocks`, `craft`) and no `research` or `quests` (Review Focus 4); (b) after `enableTabs({ research: true })` there are three; after `{ research: true, quests: true }` four; (c) `setTab('research')` while disabled leaves `blocks` active; (d) `pointAt({ tab: 'research', id: 'stone_polish' })` opens the research tab and the tree reports `selected === 'stone_polish'`; (e) `pointAt({ tab: 'craft', id: <an earn recipe id> })` switches to that recipe's tab and highlights it; (f) a card pin tap calls `onPinCard(id)`. `craft-model.earn.test.ts`: `resolveInventoryTab` for each of the four tabs, enabled and disabled. `earn-wiring.test.ts`: `main` matches `inventory.enableTabs(` and `inventory.onLearn = `.
- [ ] **Step 2-3:** build the extra tab buttons like the others but hidden when off; a `researchPanel` `div.inventory-panel` holding `tree.root` (and, for Plan 4, a `questsPanel` that stays empty here); `setTab` toggles the panels and calls `tree.show(...)` the first time the research tab opens. `Esc` and `I` close as today. Focus: the search box takes focus only on the Blocks tab (unchanged). `main.ts`: after `inventory` is built: `inventory.enableTabs({ research: earn.recipes.length > 0 });` (Plan 4 adds `quests`), `inventory.onLearn = (id) => inventory.onCraft?.(id, 1) ?? false;`, `inventory.onPinCard = () => {};` (Plan 4 wires it).
- [ ] **Step 4: Run, old suites, type check.** **Step 5: Mutation:** show the research tab by default: RED. Make `resolveInventoryTab` ignore the enabled set: RED. **Step 6: Commit.**

## Task 4: Smoke, screenshots, gate

- [ ] **Step 1:** Extend `scripts/craft-layout-smoke.ts` (Plan 2, Task 7): at both sizes open the Research tab; **the hotbar strip bottom is inside the viewport and does not overlap the detail panel (Review Focus 6: gate 2 mocked a strip at y=795 in a 720 px viewport)**; the wheel scrolls a wide branch sideways; for each of the 12 branches click `.rt-branch[data-branch=...]`: every `.rt-card` box is inside the `.rt-canvas` box; no two card boxes overlap (compute from `getBoundingClientRect`); `.rt-scroll` is scrollable when the canvas is larger; the detail panel is visible and inside the I card; click the first card and check the detail shows its name; click the map button and check 58 cards. Seed the bag so one card is `ready` (use the dev hook `window.__mc` as `crafting-smoke.ts` does; give the player the cost of `stone_polish` and learn `stone_cut` first) and check `.rt-card.ready` exists and `.rt-learn` is enabled; click it and check the card becomes `.learned` and `player.research` holds it.
- [ ] **Step 2: Run the smoke twice and LOOK at the screenshots** (a branch view, the map, a selected card with chips). Fix what looks wrong: a 7-year-old must read the picture first.
- [ ] **Step 3: Gate:** the three vitest configs with `compare.mjs` against the Plan 1 baselines (0 regressions, 0 new red), `npm run typecheck`, `npm run build:modhost` (size unchanged from Plan 2), `npm run test:bot`, both smoke scripts. Report to Julien in STE. The next plan is phase 5 (the first hour).

## Self-review

Spec §4.3 items: branch view default and the map (Tasks 1-3), "also needs" (Tasks 1-2), glow for learnable (Task 2), pin callback (Task 2; the tracker is Plan 4), block icons until R3 (Task 2), layout with the drag code of the world map: this plan uses native scroll instead (`overflow: auto`), which is simpler and works with touch and wheel; Julien may ask for drag later. Known gaps: the DOM class has no unit harness (pure helpers, a source scan and the smoke cover it). A repair pass must be re-gated.
