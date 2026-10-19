# Earn Every Block — Plan 2: the Craft screen at scale (R1 phase 3), v2 after gate 2

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In an earn world the Craft screen shows 11 branch tabs with all 322 recipes and 54 research cards, fits a 1024×600 screen, scrolls, shows locked cards as dim pictures of the block, shows up to 3 accepted blocks in a cost chip, makes 1 or the maximum with one press (after the first hour), and never replaces the block in the player's hand when a crafted block has no free slot.

**Architecture:** The earn lists (Plan 1) join the Craft screen only when `mustMine === 'earn'` (false for every world until the flip). One pure function, `earnCraftSet(mustMine)`, decides which recipes and tabs an earn world adds. The Craft model (`src/ui/craft-model.ts`) stays pure and unit-tested. The DOM class `Inventory` draws what the model says; it HAS a unit harness (`src/ui/fake-dom.test-utils.ts`, `FakeEl`): use it for DOM behaviour, not source scans.

**Tech Stack:** TypeScript, DOM, vitest (`environment: 'node'`), Playwright headless (smoke).

**Spec:** `docs/superpowers/specs/2026-10-18-earn-every-block-design.md` §3 rule 6 (cost chips), §4.1 (`craftedBlockSlot`), §4.2 (Craft screen at scale). Plan 1 is merged first.

**Execution sessions (the plan is big; split it).** Session A: Tasks 1, 2, 3. Session B: Tasks 4, 5. Session C: Tasks 6, 7, 8. Each session starts from the last commit of the one before.

## Global Constraints

All of Plan 1's Global Constraints apply. In addition:

- `EARN_ALL` stays `false`. **Everything that changes what a player sees is gated on an earn world** (`mustMine === 'earn'`), with these ONE exceptions that are pure layout robustness, apply to every world, and are decided here: wrapping tab strip, a scrolling card grid, and `box-sizing: border-box` on the card (Task 2). The old test `inventory.test.ts` "a pack tab gets a scrolling grid, a core tab is untouched" (line ~75) pins the inline style this plan removes: UPDATE it on purpose (it now asserts the CSS class and that no inline `maxHeight` is set). Every other old test stays green.
- Core tabs keep their order: `pickaxes`, `boom`, `toys`, `build`. Branch tabs follow them, then pack tabs. (Spec §4.2 said "core, pack, extra"; a child should see the branches before the siege tabs. Update the spec sentence in Task 1.)
- No search box on the Craft screen.
- Smoke scripts: headless Chromium with `--mute-audio`; a free port that is NOT 5173 (use 5188 and 5189); the save API URL points at a dead local port; every request to a host other than `localhost` or `127.0.0.1` aborts the run; start with `buildNormalAtlas()` (`src/mods/package-scripts.test.ts:55-65` requires it in every script that spawns vite); stop a dev server with `fuser -k <port>/tcp`.
- Kid strings pass `lintKidString` (`src/ui/kid-strings.ts`): test them.
- Dev override to see an earn world in a browser: `localStorage['minicraft:earn'] = '1'` (dev build only).

## Review Focus

1. **A world that is not an earn world.** Tabs, cards, Make max, silhouettes and dots must not change (the layout exceptions above aside). [Tasks 1, 3, 4, 6]
2. **`refreshPacks` drops the branch tabs.** [Task 1]
3. **A craft with no free hotbar slot** must not replace the block in his hand. [Task 5]
4. **Make max in the first hour:** all 16 start logs must not turn into planks before he makes the pickaxes. [Task 4]
5. **17 tabs on a small screen:** no overlap with the hotbar strip at 1024×600 and 1280×720. [Tasks 2, 7]
6. **A cost chip that shows only a rare block** (the first name of `anyOf` can be a block worldgen never writes). [Task 3]

## File Structure

| File | Change |
|---|---|
| `src/data/earn/branches.data.ts` | add `EARN_TAB_DEFS` |
| `src/data/earn/rule.ts` | add `EARN_NEVER_GENERATED` |
| `src/ui/craft-model.ts` | `worldCraftTabs(packs, extra)`, `tabRowCount`, `locked.silhouette`, `IngredientView.pictures`, `maxQty`, `initialDots` |
| `src/ui/craft-view.ts` | `createCraftView(core, packs, extraTabs)`, `earnCraftSet(mustMine)` |
| `src/ui/inventory.ts` | scroll all tabs (CSS), dim locked card, chip pictures, Make max button (earn only), dots seed, tab title line |
| `src/ui/ui.css` | wrapping tabs, card height, scrolling grid, dim picture, Make max |
| `src/game/crafting.ts` | `maxCraftQty`, `craft(..., qty)` |
| `src/game/craft-apply.ts` | `applyCraft(..., qty)`, `craftedBlockSlot` earn mode, `CraftOutcome.slot` may be -1 |
| `src/game/treasure-grant.ts` | `keepSelectedFallback`, `MpTreasureEnv` unchanged |
| `src/main.ts` | `earnCraftSet`, `onCraft(recipeId, qty)`, the toast |
| `scripts/crafting-smoke.ts` | fix the tab list check |
| `scripts/craft-layout-smoke.ts` | new |

---

## Task 1: Branch tabs and the earn craft set

**Files:**
- Modify: `src/data/earn/branches.data.ts`, `src/ui/craft-model.ts` (`worldCraftTabs`, line ~139), `src/ui/craft-view.ts`, `src/main.ts`, `docs/superpowers/specs/2026-10-18-earn-every-block-design.md` (§4.2 sentence about tab order)
- Test: `src/ui/craft-model.earn.test.ts` (new), `src/ui/craft-view.test.ts` (extend; it exists and uses the fake DOM helpers), `src/game/earn-wiring.test.ts` (extend)

**Interfaces:**
```ts
// branches.data.ts
export const EARN_TAB_DEFS: readonly CraftTabDef[];  // one per branch: { id: earnTab(b.id), title: b.label, iconBlock: b.icon }
// craft-model.ts
export function worldCraftTabs(packs: readonly PackDef[], extra?: readonly CraftTabDef[]): CraftTabDef[]; // core, then extra, then the packs' tabs
// craft-view.ts
export function createCraftView(core: readonly Recipe[], packs: readonly PackDef[], extraTabs?: readonly CraftTabDef[]);
/** What an earn world adds to the Craft screen. Research cards come FIRST (the way forward must not sit at the bottom of a 100-card tab); a world that is not an earn world adds nothing. */
export function earnCraftSet(mustMine: CountMode): { recipes: readonly Recipe[]; tabs: readonly CraftTabDef[] };
```

- [ ] **Step 1: Write the failing tests**

`src/ui/craft-model.earn.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { CORE_TAB_DEFS, craftTabViews, visibleCraftTabs, worldCraftTabs } from './craft-model';
import { earnCraftSet } from './craft-view';
import { EARN_BRANCHES, EARN_TAB_DEFS, earnTab } from '../data/earn/branches.data';
import { EARN_RECIPES } from '../data/earn/earn';
import { EARN_RESEARCH_RECIPES } from '../data/earn/earn-research';
import { ACTIVE_PACKS } from '../mods/registry';
import { RECIPES } from '../data/recipes.data';
import { CORE_RESEARCH_RECIPES } from '../data/research.data';

describe('Craft tabs of an earn world (spec §4.2)', () => {
	it('EARN_TAB_DEFS is one tab per branch, with the branch icon', () => {
		expect(EARN_TAB_DEFS.map((t) => t.id)).toEqual(EARN_BRANCHES.map((b) => earnTab(b.id)));
		expect(EARN_TAB_DEFS.every((t) => t.iconBlock !== undefined && t.title.length > 0)).toBe(true);
	});

	it('worldCraftTabs without extra tabs is exactly what it was (a world that is not an earn world)', () => {
		// Catches: a change in the default list (every old world would show new tabs).
		expect(worldCraftTabs([]).map((t) => t.id)).toEqual(CORE_TAB_DEFS.map((t) => t.id));
	});

	it('core tabs first, then the extra tabs, then the pack tabs', () => {
		const ids = worldCraftTabs(ACTIVE_PACKS, EARN_TAB_DEFS).map((t) => t.id);
		expect(ids.slice(0, 4)).toEqual(['pickaxes', 'boom', 'toys', 'build']);
		expect(ids.slice(4, 15)).toEqual(EARN_TAB_DEFS.map((t) => t.id));
		expect(ids.length).toBe(15 + ACTIVE_PACKS.flatMap((p) => p.craftTabs ?? []).length);
	});

	it('every branch tab has cards, so none is hidden', () => {
		// Catches: a branch with no recipe or card (visibleCraftTabs hides an empty non-core tab).
		const all = [...RECIPES, ...CORE_RESEARCH_RECIPES, ...earnCraftSet('earn').recipes];
		const visible = visibleCraftTabs(all, worldCraftTabs([], EARN_TAB_DEFS)).map((t) => t.id);
		for (const t of EARN_TAB_DEFS) expect(visible, t.id).toContain(t.id);
		expect(craftTabViews(all, { lastReady: new Set(), dotted: new Set() }, 'pickaxes', worldCraftTabs([], EARN_TAB_DEFS)).length).toBe(15);
	});
});

describe('earnCraftSet (Review Focus 1)', () => {
	it('adds nothing in any world that is not an earn world', () => {
		// Catches: `earnOn = true` (every world would show 376 new cards).
		for (const m of [false, true] as const) expect(earnCraftSet(m)).toEqual({ recipes: [], tabs: [] });
	});
	it('in an earn world: 54 cards first, then the 322 recipes, and the 11 branch tabs', () => {
		const s = earnCraftSet('earn');
		expect(s.recipes.length).toBe(376);
		expect(s.recipes.slice(0, 54)).toEqual(EARN_RESEARCH_RECIPES);
		expect(s.recipes.slice(54)).toEqual(EARN_RECIPES);
		expect(s.tabs).toEqual(EARN_TAB_DEFS);
	});
});
```

Append to `src/ui/craft-view.test.ts` (it already imports `createCraftView`; add what is missing):

```ts
describe('createCraftView keeps the extra tabs (spec §4.2, Review Focus 2)', () => {
	it('set() returns the branch tabs every time, even when a pack is compiled in', () => {
		// Catches: refreshPacks -> inventory.setPacks replaces the tab list; without extraTabs the 11 branch tabs vanish.
		const view = createCraftView(RECIPES, ACTIVE_PACKS, EARN_TAB_DEFS);
		for (const running of [[], ACTIVE_PACKS.map((p) => p.name)]) {
			const ids = view.set(running).tabs.map((t) => t.id);
			for (const t of EARN_TAB_DEFS) expect(ids, t.id).toContain(t.id);
		}
	});
	it('without extra tabs the list is the old one', () => {
		expect(createCraftView(RECIPES, ACTIVE_PACKS).set([]).tabs.map((t) => t.id)).toEqual(['pickaxes', 'boom', 'toys', 'build']);
	});
});
```
(imports: `EARN_TAB_DEFS`, `ACTIVE_PACKS`, `RECIPES` as needed.)

Append to `src/game/earn-wiring.test.ts` (source scan: `main.ts` has no unit harness; the pure function above carries the logic, the scan pins that `main.ts` uses it):

```ts
describe('main.ts wiring of the earn Craft screen', () => {
	it('builds the craft lists and tabs from earnCraftSet(mustMine), and passes the tabs to the view and to Inventory', () => {
		expect(main).toMatch(/const earn = earnCraftSet\(mustMine\);/);
		expect(main).toMatch(/createCraftView\(recipes, ACTIVE_PACKS, earn\.tabs\)/);
		expect(main).toMatch(/new Inventory\(app, atlas, blocks, recipes, worldCraftTabs\(ACTIVE_PACKS, earn\.tabs\)\)/);
		expect(main).toMatch(/catalogRecipes\(\[\.\.\.RECIPES, \.\.\.earn\.recipes\]/);
	});
});
```

- [ ] **Step 2: Run and see them fail.** `rtk proxy npx vitest run src/ui/craft-model.earn.test.ts src/ui/craft-view.test.ts src/game/earn-wiring.test.ts --reporter=verbose --silent=false 2>&1 | tail -20`. Expected: FAIL (`EARN_TAB_DEFS`, `earnCraftSet` do not exist).

- [ ] **Step 3: Write the code**

`branches.data.ts` (import `type CraftTabDef` from `../recipes.data`):

```ts
/** The Craft tabs of the branches, in branch order. An earn world adds them after the core tabs. */
export const EARN_TAB_DEFS: readonly CraftTabDef[] = EARN_BRANCHES.map((b): CraftTabDef => ({ id: earnTab(b.id), title: b.label, iconBlock: b.icon }));
```

`craft-model.ts`:

```ts
/** The tab list of a world: the core tabs, then `extra` (the branch tabs of an earn world), then the tabs of these packs (the packs that are on in the world). */
export function worldCraftTabs(packs: readonly PackDef[], extra: readonly CraftTabDef[] = []): CraftTabDef[] {
	return [...CORE_TAB_DEFS, ...extra, ...packTabs(packs)];
}
```

`craft-view.ts`: add the third parameter (`extraTabs: readonly CraftTabDef[] = []`), call `worldCraftTabs(on, extraTabs)` in `set`, and add

```ts
import type { CountMode } from '../game/inventory';
import { EARN_RECIPES } from '../data/earn/earn';
import { EARN_RESEARCH_RECIPES } from '../data/earn/earn-research';
import { EARN_TAB_DEFS } from '../data/earn/branches.data';

export function earnCraftSet(mustMine: CountMode): { recipes: readonly Recipe[]; tabs: readonly CraftTabDef[] } {
	return mustMine === 'earn' ? { recipes: [...EARN_RESEARCH_RECIPES, ...EARN_RECIPES], tabs: EARN_TAB_DEFS } : { recipes: [], tabs: [] };
}
```
Update the doc comment of `createCraftView`: the extra tabs survive `refreshPacks`.

`main.ts` (find the lines by their content, not by number: `const recipes: readonly Recipe[] = [...(mp ? catalogRecipes(RECIPES, ...`, `const craftView = createCraftView(recipes, ACTIVE_PACKS);`, `const inventory = new Inventory(app, atlas, blocks, recipes);`; a doc comment sits between the first two): replace the three statements with

```ts
		// An earn world (spec §2) adds the earn research cards, the earn recipes and the 11 branch tabs (earnCraftSet). Multiplayer filters recipes by the server's catalog.
		const earn = earnCraftSet(mustMine);
		const recipes: readonly Recipe[] = [
			...(mp ? catalogRecipes([...RECIPES, ...earn.recipes], mp.welcome.catalogMax, packRanges) : [...RECIPES, ...earn.recipes]),
			...CORE_RESEARCH_RECIPES,
		];
```
then the existing doc comment, then
```ts
		const craftView = createCraftView(recipes, ACTIVE_PACKS, earn.tabs);
		const inventory = new Inventory(app, atlas, blocks, recipes, worldCraftTabs(ACTIVE_PACKS, earn.tabs));
```
`catalogRecipes` (`src/net/catalog-filter.ts:45`) filters recipes whose block output id is above the server's catalog: research cards have no block output and pass through; read it before you edit. Add imports: `earnCraftSet` from `./ui/craft-view` (it already imports `createCraftView`), `worldCraftTabs` from `./ui/craft-model`.

Spec: in §4.2 change "`createCraftView(core, packs, extraTabs)` returns `[...worldCraftTabs(on), ...extraTabs]`" to "returns `worldCraftTabs(on, extraTabs)`: core tabs, the branch tabs, then the pack tabs".

- [ ] **Step 4: Run, and run the old suites.** `rtk proxy npx vitest run src/ui src/game src/data src/mods --silent=false 2>&1 | tail -10; npm run typecheck 2>&1 | tail -3`. Expected: new tests PASS; no old test is red.
- [ ] **Step 5: Mutation check.** (1) put `extra` after the pack tabs in `worldCraftTabs`: RED. (2) `createCraftView.set` calls `worldCraftTabs(on)`: RED. (3) `earnCraftSet` returns the lists for `true`: RED. (4) in `main.ts` replace `earnCraftSet(mustMine)` by `earnCraftSet('earn')`: RED (source scan). Restore each.
- [ ] **Step 6: Commit** (explicit paths, branch check, STE message).

## Task 2: Layout at scale — wrapping tabs, scrolling grid, no inline height

**Files:**
- Modify: `src/ui/ui.css` (`.inventory-card` ~212, `.craft-grid` ~364, `.craft-panel` ~371, `.craft-tabs` ~379), `src/ui/inventory.ts` (`renderCraft`, the `scrolls` lines near 420), `src/ui/craft-model.ts` (`tabRowCount`), `src/ui/inventory.test.ts` (update one test on purpose)
- Test: `src/ui/craft-model.earn.test.ts` (extend), `src/ui/inventory.test.ts` (updated and new cases), `src/ui/inventory.layout.test.ts` (new, CSS source scan)

**Interfaces:** `tabRowCount(tabCount: number, availableWidthPx: number, buttonPx = 56, gapPx = 8): number` (pure).

Measured at gate 2 (real class, real CSS, headless): 17 tabs fit one row at 1280×720 and wrap to two rows at 1024×600 with no overlap on the strip; the Stone tab holds 64 cards, the grid scrolls (`scrollHeight` 1632 against `clientHeight` 485/301). The fix: `.craft-tabs{flex-wrap:wrap}`, `.inventory-card{max-height:calc(100vh - 24px); box-sizing:border-box}`, `.craft-panel{min-height:0; flex:1}`, `.craft-grid{overflow-y:auto; min-height:0}`. (Without `box-sizing: border-box` the card is flush with both screen edges: gate 2 measured top 0, bottom 720.)

- [ ] **Step 1: Write the failing tests**

Append to `craft-model.earn.test.ts`:

```ts
import { tabRowCount } from './craft-model';

describe('tabRowCount (17 tabs on a small screen)', () => {
	it('17 tabs need two rows at 942 px and one row at 1130 px', () => {
		expect(tabRowCount(17, 942)).toBe(2);
		expect(tabRowCount(17, 1130)).toBe(1);
	});
	it('6 tabs (today) are one row at any width of 400 px or more', () => {
		expect(tabRowCount(6, 400)).toBe(1);
	});
	it('a width below one button still gives one tab per row, never zero rows or a division by zero', () => {
		expect(tabRowCount(3, 10)).toBe(3);
		expect(tabRowCount(0, 500)).toBe(0);
	});
});
```

`src/ui/inventory.layout.test.ts` (CSS rules cannot be tested with the fake DOM; a source scan of the CSS is the honest instrument, and Task 7 measures the real layout):

```ts
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync('src/ui/ui.css', 'utf8');
const rule = (sel: string): string => new RegExp(`${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('Craft layout rules (spec §4.2; Task 7 measures the real layout)', () => {
	it('the tab strip wraps', () => expect(rule('.craft-tabs')).toMatch(/flex-wrap:\s*wrap/));
	it('the card is as tall as the screen less a margin, and counts its padding', () => {
		expect(rule('.inventory-card')).toMatch(/max-height:\s*calc\(100vh - 24px\)/);
		expect(rule('.inventory-card')).toMatch(/box-sizing:\s*border-box/);
	});
	it('the panel can shrink and the grid scrolls', () => {
		expect(rule('.craft-panel')).toMatch(/min-height:\s*0/);
		expect(rule('.craft-grid')).toMatch(/overflow-y:\s*auto/);
		expect(rule('.craft-grid')).toMatch(/min-height:\s*0/);
	});
});
```

In `inventory.test.ts` (line ~75, "a pack tab gets a scrolling grid, a core tab is untouched"): READ it, then rewrite its claim: after `renderCraft` on a pack tab AND on a core tab, `craftGrid.style.maxHeight` is `''` and `overflowY` is `''` (the CSS scrolls every tab now). List this change in the commit body as "updated on purpose". Add two new cases with the fake DOM (use the file's existing fixture):
(a) **Scroll reset on a tab switch only:** render the Craft tab, set the grid element's `scrollTop = 120`, call a re-render caused by `setState` (a craft): `scrollTop` stays 120; call `setCraftTab(other)`: `scrollTop` is 0. (`FakeEl` has no `scrollTop`: add `scrollTop = 0;` to `FakeEl` in `fake-dom.test-utils.ts`.)
(b) **The active tab title:** after `setCraftTab('boom')` the `.inventory-name` element's `textContent` is `'Boom'`; after `setCraftTab('earn:stone')` (an earn-world fixture with the branch tabs) it is the branch label (consumer finding: the 17 icon tabs look alike, so the active tab is named).

- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Write the code.**
`craft-model.ts`:
```ts
/** How many rows the Craft tab strip needs at this width: as many buttons per row as fit (a button is 56 px, the gap 8 px), at least one per row. */
export function tabRowCount(tabCount: number, availableWidthPx: number, buttonPx = 56, gapPx = 8): number {
	if (tabCount <= 0) return 0;
	const perRow = Math.max(1, Math.floor((availableWidthPx + gapPx) / (buttonPx + gapPx)));
	return Math.ceil(tabCount / perRow);
}
```
`ui.css`: `.inventory-card` gets `max-height: calc(100vh - 24px); box-sizing: border-box;`; `.craft-grid` gets `overflow-y: auto; min-height: 0;`; `.craft-panel` gets `min-height: 0; flex: 1;`; `.craft-tabs` gets `flex-wrap: wrap;`.
`inventory.ts` `renderCraft`: delete the three `scrolls` lines and their comment; add a field `private renderedCraftTab = ''`; after `this.craftGrid.replaceChildren()` do `if (this.renderedCraftTab !== this.craftTab) { this.craftGrid.scrollTop = 0; this.renderedCraftTab = this.craftTab; }`. Set `this.nameEl.textContent = <title of the active craft tab>` in `renderCraft` (find it in `this.tabDefs`).
- [ ] **Step 4: Run; old suites.** **Step 5: Mutation:** remove `flex-wrap`: RED. Put the inline `maxHeight` back: RED (updated old test). Reset the scroll on every render: RED (a). Do not set the name: RED (b). `Math.floor` to `Math.ceil` in `tabRowCount`: RED. **Step 6: Commit.**

## Task 3: Locked cards are dim pictures, cost chips show up to 3 blocks

**Files:**
- Modify: `src/data/earn/rule.ts` (`EARN_NEVER_GENERATED`), `src/ui/craft-model.ts` (`CraftCardView.locked`, `IngredientView`, `craftCards`), `src/ui/inventory.ts` (`buildLockedCard`, `buildCard`), `src/ui/ui.css`
- Test: `src/ui/craft-model.test.ts` (update the two tests that pin `locked`, lines ~256 and ~278), `src/ui/craft-model.earn.test.ts`, `src/ui/inventory.test.ts` (fake DOM), `src/data/earn/rule.test.ts`

**Interfaces:**
```ts
// rule.ts: the four names worldgen lists but never writes (pinned in coverage.test.ts). A cost chip never leads with one of them.
export const EARN_NEVER_GENERATED: readonly string[]; // ['redstone_ore','diamond_ore','deepslate_coal_ore','deepslate_emerald_ore']
// craft-model.ts
export type IngredientView = { ...existing...; pictures: Picture[] };  // up to 3 accepted blocks, never-generated names last; `picture` stays the first
CraftCardView.locked = { researchId: string; picture: Picture; tab: string; silhouette: Picture }  // silhouette = the OUTPUT picture
export function chipPictures(anyOf: readonly string[]): Picture[];
```
Spec §3 rule 6: a cost chip shows up to 3 accepted blocks, never only the rare one. 167 of the 386 recipes and cards have an any-of need; 15 chips would lead with `redstone_ore`, which worldgen never writes.

Silhouette decision (gate 2 measured 293 of 322 outputs are fully opaque squares, so `brightness(0)` gives identical black squares): the locked card paints the OUTPUT block with `filter: grayscale(1) brightness(0.35)` (a dim, grey picture: the block can be told apart) plus the small research icon and a lock. It applies only in an earn world; a pack's locked card keeps the old look.

- [ ] **Step 1: Tests**

`rule.test.ts`: `EARN_NEVER_GENERATED` equals the four names, and every one is a core block that `earnCounted` counts. (The coverage test already pins that they are never generated.)

`craft-model.earn.test.ts`:
```ts
import { chipPictures, craftCards } from './craft-model';
import { BLOCK_BY_NAME } from '../data/blocks.data';

describe('chip pictures (spec §3 rule 6, Review Focus 6)', () => {
	it('shows up to 3 names, and a never-generated name goes last', () => {
		const pics = chipPictures(['redstone_ore', 'deepslate_redstone_ore', 'granite', 'red_sand']);
		expect(pics.length).toBe(3);
		expect(pics[0]).toEqual({ kind: 'block', id: BLOCK_BY_NAME['deepslate_redstone_ore'].id });
		expect(pics.some((p) => p.kind === 'block' && p.id === BLOCK_BY_NAME['redstone_ore'].id)).toBe(false);
	});
	it('a need of one block has one picture; a need of only never-generated names still shows them', () => {
		expect(chipPictures(['stone']).length).toBe(1);
		expect(chipPictures(['diamond_ore']).length).toBe(1);
	});
	it('IngredientView carries the pictures and keeps the first as `picture`', () => {
		const recipe = EARN_RECIPES.find((r) => r.needs.some((n) => n.anyOf.length > 1))!;
		const card = craftCards([recipe], {}, { owned: [0], equipped: 0 }, new Set(recipe.requires))[0];
		for (const i of card.ingredients) expect(i.pictures.length).toBeGreaterThanOrEqual(1);
		expect(card.ingredients[0].picture).toEqual({ kind: 'block', id: BLOCK_BY_NAME[recipe.needs[0].anyOf[0]].id });
	});
});

describe('locked earn cards (spec §4.2)', () => {
	it('a locked earn recipe carries the output picture as `silhouette`, and its card tab', () => {
		// Catches: a locked card that shows only the lock (the child cannot see WHAT is locked) or the wrong research.
		const recipe = EARN_RECIPES.find((r) => r.id === 'e_polished_granite')!;
		const [card] = craftCards([recipe], {}, { owned: [0], equipped: 0 }, new Set());
		expect(card.state).toBe('locked');
		expect(card.locked?.silhouette).toEqual({ kind: 'block', id: BLOCK_BY_NAME['polished_granite'].id });
		expect(card.locked?.researchId).toBe('stone_polish');
		expect(card.locked?.tab).toBe(earnTab('stone'));
	});
});
```
In `craft-model.test.ts` change the two `expect(c.locked).toEqual({...})` assertions to include `silhouette: <the output picture of that recipe>` (read both tests; the first is the Probe Shooter recipe).

`inventory.test.ts` (fake DOM): (a) in an earn state (`mustMine: 'earn'`) a locked card element contains one child with class `craft-silhouette` whose painted picture is the OUTPUT block and one with class `craft-research-icon` painted with the research picture; (b) in a NON-earn state (`mustMine: true`) the locked card has neither (old look: Review Focus 1); (c) a card with an any-of need draws one `craft-ing-icon` per picture (up to 3).

- [ ] **Step 2: Run, see red. Step 3: code.**
`rule.ts`: `export const EARN_NEVER_GENERATED: readonly string[] = Object.freeze(['redstone_ore', 'diamond_ore', 'deepslate_coal_ore', 'deepslate_emerald_ore']);`
`craft-model.ts`: `chipPictures(anyOf)`: `const sorted = [...anyOf].sort((a, b) => Number(EARN_NEVER_GENERATED.includes(a)) - Number(EARN_NEVER_GENERATED.includes(b)))` (stable: the original order otherwise), take 3, map to `{ kind: 'block', id: BLOCK_BY_NAME[n].id }` (skip a name with no block). `ingredient view`: `pictures: chipPictures(n.anyOf)`; keep `picture` = the first of `anyOf` as today (the old tests pin it). `craftCards` locked branch: add `silhouette: outputPicture(recipe)`.
`inventory.ts`: `buildLockedCard`: when `this.state.mustMine === 'earn'` use the two-layer look (`craft-pic craft-silhouette` painted with `locked.silhouette`, `craft-pic craft-research-icon` painted with `locked.picture` at 24 px, and the lock); otherwise the old single research picture. Move `card.style.opacity`/`cursor` to CSS (`.craft-card.locked`). `buildCard`: for each ingredient draw `i.pictures` as up to 3 `craft-ing-icon` elements (24 px each, overlapping slightly via CSS); the tooltip stays `i.title`.
`ui.css`: `.craft-silhouette { filter: grayscale(1) brightness(0.35); }`, `.craft-research-icon { position: absolute; right: 6px; bottom: 6px; width: 24px; height: 24px; }`, `.craft-card.locked { opacity: 0.75; cursor: pointer; }`, `.craft-ing-icon + .craft-ing-icon { margin-left: -8px; }`.
- [ ] **Step 4: Run; old suites; type check.** **Step 5: Mutation:** drop `silhouette` from `craftCards`: RED. Paint the research picture in the silhouette layer: RED (a). Draw the new look when `mustMine` is `true`: RED (b). Sort never-generated names FIRST: RED. **Step 6: Commit.**

## Task 4: Make 1 and Make max (earn worlds, after the first hour)

**Files:**
- Modify: `src/game/crafting.ts`, `src/game/craft-apply.ts` (`applyCraft`), `src/ui/craft-model.ts` (`CraftCardView.maxQty`), `src/ui/inventory.ts` (`onCraft` signature, a second button), `src/ui/ui.css`, `src/main.ts` (`inventory.onCraft`)
- Test: `src/game/crafting.qty.test.ts` (new), `src/game/craft-apply.test.ts` (extend), `src/ui/craft-model.earn.test.ts` (extend), `src/ui/inventory.test.ts` (fake DOM)

**Interfaces:**
```ts
// crafting.ts
export function maxCraftQty(recipe: Recipe, inv: Inventory, tools: PlayerTools, research?: ReadonlySet<string>, start?: number): number; // 0 when not ready; 1 for a pickaxe or a research; else min(floor(have / need)) over the needs, at most 99
export function craft(recipe, inv, tools, start?, research?, qty?: number): { inv; tools; research? }   // qty: integer >= 1 (floored, clamped to 1 minimum); a block adds qty * count; qty above the maximum crafts nothing
// craft-apply.ts
export function applyCraft(player, recipe, mustMine: CountMode, markDirty, qty?: number): CraftOutcome
// craft-model.ts: CraftCardView gains `maxQty: number`
// inventory.ts: onCraft: ((recipeId: string, qty: number) => boolean) | null
```
No recipe or cost uses one name in two `needs` (gate 2 ran the check: none overlap), so `floor(have / need)` per need is exact; the test below pins it.

**When the button shows (gate 2, consumer lens):** only in an earn world AND only after he owns the stone pickaxe (`tools.owned.includes(2)`). In the first hour Make max on planks would turn all 16 start logs into 64 planks and leave none for the pickaxes (8 logs for wood, 4 for stone). The label is the output picture and the TOTAL blocks he gets (`×${qty * count}`), capped with the click (both use `min(maxQty, 99)`); the card title keeps its own `×4`.

- [ ] **Step 1: Tests**

`src/game/crafting.qty.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { craft, maxCraftQty } from './crafting';
import { one, type Recipe } from '../data/recipes.data';
import { EARN_RECIPES } from '../data/earn/earn';

const planks: Recipe = { id: 'p', output: { kind: 'block', name: 'oak_planks', count: 4 }, needs: [{ anyOf: ['oak_log', 'birch_log'], count: 1 }], tab: 'earn:wood' };
const HAND = { owned: [0], equipped: 0 };

describe('craft quantity (spec §4.2)', () => {
	it('maxCraftQty is the smallest floor(have / need) over the needs', () => {
		// Stock chosen so that min and max differ (9 / 4 = 2, 12 / 3 = 4): gate 2 found the first stock (8 / 3 = 2) made them agree.
		const r: Recipe = { ...planks, needs: [one('stone', 4), one('sand', 3)] };
		expect(maxCraftQty(r, { stone: 9, sand: 12 }, HAND)).toBe(2);
		expect(maxCraftQty(r, { stone: 40, sand: 5 }, HAND)).toBe(1);
		expect(maxCraftQty(r, { stone: 9, sand: 2 }, HAND)).toBe(0);
	});
	it('an any-of need adds the counts of its names', () => {
		expect(maxCraftQty(planks, { oak_log: 3, birch_log: 2 }, HAND)).toBe(5);
	});
	it('is at most 99', () => {
		expect(maxCraftQty(planks, { oak_log: 5000 }, HAND)).toBe(99);
	});
	it('crafting qty 5 takes 5 logs and adds 20 planks (Review Focus 4: never negative)', () => {
		const out = craft(planks, { oak_log: 3, birch_log: 2 }, HAND, 0, new Set(), 5);
		expect(out.inv.oak_planks).toBe(20);
		expect(out.inv.oak_log).toBe(0);
		expect(out.inv.birch_log).toBe(0);
		expect(Object.values(out.inv).every((n) => n >= 0)).toBe(true);
	});
	it('qty above the maximum crafts nothing', () => {
		// Catches: a partial craft that takes ingredients and gives less.
		const inv = { oak_log: 2 };
		expect(craft(planks, inv, HAND, 0, new Set(), 3).inv).toBe(inv);
	});
	it('a zero, negative or fractional qty is treated as 1 (gate 2: qty -2 gave negative planks)', () => {
		for (const q of [0, -2, 0.4, Number.NaN]) {
			const out = craft(planks, { oak_log: 3 }, HAND, 0, new Set(), q);
			expect(out.inv.oak_planks, `qty ${q}`).toBe(4);
			expect(out.inv.oak_log, `qty ${q}`).toBe(2);
		}
	});
	it('a pickaxe and a research are always 1', () => {
		const pick: Recipe = { id: 'w', output: { kind: 'pickaxe', tier: 1 }, needs: [one('oak_log', 8)], tab: 'pickaxes' };
		expect(maxCraftQty(pick, { oak_log: 99 }, HAND)).toBe(1);
		const card: Recipe = { id: 'c', output: { kind: 'research', id: 'x' }, needs: [one('stone', 1)], tab: 'earn:stone' };
		expect(maxCraftQty(card, { stone: 99 }, HAND)).toBe(1);
	});
	it('a recipe that is not ready has max 0, and qty 1 behaves as before', () => {
		expect(maxCraftQty(planks, {}, HAND)).toBe(0);
		expect(craft(planks, { oak_log: 1 }, HAND)).toEqual(craft(planks, { oak_log: 1 }, HAND, 0, new Set(), 1));
	});
	it('no earn recipe uses one name in two needs, so floor(have / need) per need is exact', () => {
		for (const r of EARN_RECIPES) {
			const names = r.needs.flatMap((n) => n.anyOf);
			expect(new Set(names).size, r.id).toBe(names.length);
		}
	});
});
```

`craft-apply.test.ts` (reuse its `player`, `enough`, `applyCraft`): `applyCraft(p, planksRecipe, true, () => {}, 5)` with 5 oak logs gives `inventory.oak_planks === 20` and `{ ok: true, kind: 'block' }`; qty 1 is the old behaviour (the existing tests stay as they are).

`craft-model.earn.test.ts`: `craftCards` gives `maxQty` 3 for a ready block recipe with stock for 3, 0 for `short`, 1 for a ready pickaxe card.

`inventory.test.ts` (fake DOM): in an earn state (`mustMine: 'earn'`) with `tools.owned` including 2 and a ready block card with `maxQty` ≥ 2: the card holds a `craft-max` button; clicking it calls `onCraft(recipeId, min(maxQty, 99))`, clicking the first button calls `onCraft(recipeId, 1)`; its text is `×` plus the total blocks. With `tools.owned = [0, 1]` (no stone pickaxe): NO `craft-max` button (Review Focus 4). With `mustMine: true`: no `craft-max` button (Review Focus 1).

- [ ] **Step 2: Run, see red. Step 3: code.**
`crafting.ts`:
```ts
const MAX_QTY = 99;
/** How many times a recipe can be crafted at once: the smallest floor(have / need) over its needs, at most 99. 0 when it is not ready; 1 for a pickaxe or a research. */
export function maxCraftQty(recipe: Recipe, inv: Inventory, tools: PlayerTools, research: ReadonlySet<string> = NO_RESEARCH, start: number = STARTING_COUNT): number {
	if (!canCraft(recipe, inv, tools, start, research)) return 0;
	if (recipe.output.kind !== 'block') return 1;
	return Math.min(MAX_QTY, ...recipe.needs.map((ing) => Math.floor(haveOf(ing, inv, start) / ing.count)));
}
```
`craft(...)`: add `qty = 1`; `const q = Number.isFinite(qty) ? Math.max(1, Math.floor(qty)) : 1;` for a block output: if `q > maxCraftQty(...)` return `{ inv, tools }` unchanged; take `ing.count * q` per ingredient (the existing loop with `left = ing.count * q`); add `recipe.output.count * q`. A pickaxe or a research ignores `q`.
`applyCraft(..., qty = 1)`: pass `qty` to `craft`; when `craft` returned the same `inv` object, return `{ ok: false }`.
`craftCards`: `maxQty: state === 'ready' ? maxCraftQty(recipe, inv, tools, research) : 0`.
`inventory.ts`: `onCraft: ((recipeId: string, qty: number) => boolean) | null`; first button calls `onCraft(c.recipeId, 1)`; in `buildCard`, for `ready` block cards: `if (this.state.mustMine === 'earn' && this.state.tools.owned.includes(2) && c.maxQty >= 2)` add a second button `craft-button craft-max` (output picture + text `×${Math.min(c.maxQty, 99) * outputCount}`) that calls `onCraft(c.recipeId, Math.min(c.maxQty, 99))`. Get `outputCount` from `c.countLabel` or add `outputCount: number` to `CraftCardView` (do that: simpler and testable).
`main.ts`: `inventory.onCraft = (recipeId, qty) => { ... applyCraft(player, recipe, mustMine, () => autosave.markDirty(), qty) ...`; send the multiplayer frame for PACK recipes only: wrap `mpModLink?.sendCraft(recipeId, out.kind)` in `if (!EARN_RECIPE_IDS.has(recipeId))` where `EARN_RECIPE_IDS = new Set([...EARN_RECIPES, ...EARN_RESEARCH_RECIPES].map((r) => r.id))` (the server limit is 4 frames a second; the frame carries no quantity). `modHost?.notifyCraft` still hears it (once per press). Add a source scan for this guard in `earn-wiring.test.ts` (gate 2: no test pinned it).
`ui.css`: `.craft-max` next to the craft button (same size, a different border colour).
- [ ] **Step 4: Run; old suites; type check.** **Step 5: Mutation:** `Math.min` to `Math.max` in `maxCraftQty`: RED (the new stock). Ignore `qty` in the take: RED. Ignore it in the add: RED. Remove the `q` clamp: RED. Show the button in every world: RED. Show it without the pickaxe: RED. Remove the multiplayer guard: RED (scan). **Step 6: Commit.**

## Task 5: `craftedBlockSlot` never replaces the block in his hand (earn worlds)

**Files:**
- Modify: `src/game/craft-apply.ts` (`craftedBlockSlot`, `CraftOutcome`), `src/game/treasure-grant.ts` (line ~66), `src/main.ts` (`onCraft`)
- Test: `src/game/craft-apply.test.ts` (extend), `src/game/mp-treasure.test.ts` or `solo-treasure.test.ts` (extend), `src/ui/craft-model.earn.test.ts` (the toast text)

Spec §4.1: in an earn world every block is counted. `craftedBlockSlot`'s steps: the slot that holds it; the first empty slot; the first other slot whose block needs a count and is at 0 (greyed); else the SELECTED slot. In an earn world the last fallback would replace the block in his hand on the first craft of each block. Drop it for earn worlds: `slot` is `-1`, the count stays in the inventory (the Blocks tab lists it), and a toast tells him where it is. A "lowest count" rule is NOT used (it would evict a block he holds 40 of). The treasure block keeps the old behaviour through an explicit parameter.

**Interfaces:**
```ts
export function craftedBlockSlot(hotbar: BlockId[], selected: number, id: BlockId, inv: Inventory, mustMine: CountMode, keepSelectedFallback?: boolean): number; // default keepSelectedFallback = mustMine !== 'earn'
// CraftOutcome: { ok: true; kind: 'block'; slot: number } where slot may be -1 (the block is in the bag, not on the bar)
export const BAG_TOAST = 'Made it! Find it in Blocks.';   // craft-apply.ts, one text, linted in a test
// grantMpTreasure passes keepSelectedFallback = true
```
Gate 2: `out.slot` is read in one place only (`main.ts` `onCraft`: `syncHotbar(out.kind === 'block' ? out.slot : undefined)`); `inventory.setHotbar` compares `i === flashSlot`, so -1 is harmless, but the plan guards it.

- [ ] **Step 1: Tests**

Extend `src/game/craft-apply.test.ts` (it has `id`, `enough`, `player`, `AIR`, `applyCraft`, `craftedBlockSlot`; add the imports `EARN_RECIPES` and `BAG_TOAST`):

```ts
describe('craftedBlockSlot in an earn world (spec §4.1, Review Focus 3)', () => {
	const names = ['stone', 'dirt', 'sand', 'oak_planks', 'glass', 'oak_log', 'cobblestone', 'bricks', 'lamp'];
	const full = names.map(id);
	const held: Inventory = Object.fromEntries(names.map((n) => [n, 5]));
	const iron = id('iron_block');

	it('returns -1 and keeps the held block when the bar is full and no slot is greyed', () => {
		// Catches: the selected-slot fallback (the block in his hand would be replaced on the first craft of each block).
		expect(craftedBlockSlot(full, 2, iron, held, 'earn')).toBe(-1);
	});
	it('still takes the slot that holds it, an empty slot, then a greyed slot', () => {
		expect(craftedBlockSlot(full, 2, id('cobblestone'), held, 'earn')).toBe(6);
		expect(craftedBlockSlot([full[0], AIR, ...full.slice(2)], 0, iron, held, 'earn')).toBe(1);
		expect(craftedBlockSlot(full, 0, iron, { ...held, bricks: 0 }, 'earn')).toBe(7);
	});
	it('the old modes keep the selected-slot fallback (unlimited and the old must-mine rule)', () => {
		expect(craftedBlockSlot(full, 2, iron, {}, false)).toBe(2);
		expect(craftedBlockSlot(full, 2, iron, held, true)).toBe(2);
	});
	it('keepSelectedFallback = true forces the old behaviour in an earn world (the treasure block)', () => {
		expect(craftedBlockSlot(full, 2, iron, held, 'earn', true)).toBe(2);
	});
	it('applyCraft with slot -1 leaves the bar alone and the count in the inventory', () => {
		const recipe = EARN_RECIPES.find((r) => r.output.kind === 'block' && r.output.name === 'iron_block')!;
		const p = { ...player({ hotbar: [...full], selected: 2, inventory: { ...held, ...enough(recipe) } }), research: new Set(recipe.requires) };
		const before = [...p.hotbar];
		const out = applyCraft(p, recipe, 'earn', () => {});
		expect(out).toEqual({ ok: true, kind: 'block', slot: -1 });
		expect(p.hotbar).toEqual(before);
		expect(p.inventory.iron_block).toBe((recipe.output as { count: number }).count);
	});
	it('the toast is plain words that pass the kid-text lint', () => {
		expect(lintKidString(BAG_TOAST)).toEqual([]);
	});
});
```
(import `lintKidString` from `../ui/kid-strings`.)

Treasure test (gate 2 found the plan's first version wrong: with an empty inventory every slot is "greyed" in earn mode, so slot 0 wins and `keepSelectedFallback` never decides). In the existing test file for `grantMpTreasure` (`grep -rn "grantMpTreasure(" src --include=*.test.ts`) add a case: a bar of nine counted blocks, an inventory with a count above 0 for EVERY one of them, selected slot 3, `mustMine` `'earn'`: the treasure block lands on slot 3 (as with `true`). Mutation: remove the `true` argument: the case goes red (the grant would take `-1` and the block never reaches the bar).

- [ ] **Step 2: Run, see red. Step 3: code.**
```ts
export function craftedBlockSlot(hotbar: BlockId[], selected: number, id: BlockId, inv: Inventory, mustMine: CountMode, keepSelectedFallback: boolean = mustMine !== 'earn'): number {
	const holding = hotbar.indexOf(id);
	if (holding >= 0) return holding;
	const empty = hotbar.indexOf(AIR);
	if (empty >= 0) return empty;
	const greyed = hotbar.findIndex((b, i) => i !== selected && needsCount(b, mustMine) && countOf(inv, itemNameOf(b)) === 0);
	if (greyed >= 0) return greyed;
	return keepSelectedFallback ? selected : -1;
}
```
`applyCraft`: `if (slot >= 0) player.hotbar = player.hotbar.map(...)`; `result = { ok: true, kind: 'block', slot }`. `grantMpTreasure`: `craftedBlockSlot(player.hotbar, player.selected, TREASURE_ID, player.inventory, mustMine, true)`. `main.ts` `onCraft`: `syncHotbar(out.kind === 'block' && out.slot >= 0 ? out.slot : undefined);` and `if (out.kind === 'block' && out.slot < 0) toasts.show(BAG_TOAST, CHEAT_TOAST_COLOR);` (not the `'cheat'` kind: it replaces the previous toast). Add `BAG_TOAST` to the import from `./game/craft-apply`. Check every other use of `CraftOutcome.slot` (`grep -rn "\.slot" src --include=*.ts | grep -v test`): none may index with -1.
- [ ] **Step 4: Run; old suites** (the old `craftedBlockSlot` tests stay green). **Step 5: Mutation:** put the old fallback back in earn mode: RED; remove `true` in `grantMpTreasure`: RED. **Step 6: Commit.**

## Task 6: Dots at session start (earn worlds)

**Files:** Modify `src/ui/craft-model.ts` (`initialDots`), `src/ui/inventory.ts` (`setState`, `setPacks`). Test: `src/ui/craft-model.earn.test.ts`, `src/ui/inventory.test.ts` (fake DOM).

Spec §4.2: `stepDots` would dot many tabs at session start (everything craftable counts as new). Show the start dot only on the tab he last used and on research cards. Gate 2 found two traps: (1) the first `refreshDots` call is in the constructor (through `setTab('blocks')`) with an empty state, so "the first call seeds" does nothing; seed on the first `setState`. (2) `lastTab` is never saved: it is `this.craftTab`, which is `'pickaxes'` at session start. Earn worlds only: a world that is not an earn world keeps `stepDots` from the start (Review Focus 1).

**Interfaces:** `initialDots(recipes, ready, lastTab): CraftDots` — `lastReady` is `ready` (nothing is new); `dotted` is the ready recipes that sit on `lastTab` or whose output is a research card.

- [ ] **Step 1: Tests**

```ts
import { initialDots, stepDots } from './craft-model';

describe('initialDots (spec §4.2)', () => {
	const stoneRecipe = EARN_RECIPES.find((r) => r.id === 'e_cobblestone')!; // tab earn:stone
	const woodRecipe = EARN_RECIPES.find((r) => r.id === 'e_oak_planks')!; // tab earn:wood
	const card = EARN_RESEARCH_RECIPES.find((r) => r.id === 'wood_bark')!; // a research card, tab earn:wood
	const recipes = [stoneRecipe, woodRecipe, card];

	it('dots only the last used tab and the research cards; everything else is "already seen"', () => {
		const ready = new Set([stoneRecipe.id, woodRecipe.id, card.id]);
		const d = initialDots(recipes, ready, 'earn:stone');
		expect([...d.dotted].sort()).toEqual([card.id, stoneRecipe.id].sort());
		expect(d.lastReady).toBe(ready);
	});
	it('a later step dots only what turns craftable after the start', () => {
		const d = initialDots(recipes, new Set([stoneRecipe.id]), 'earn:stone');
		const next = stepDots(d, recipes, new Set([stoneRecipe.id, woodRecipe.id]), null);
		expect([...next.dotted].sort()).toEqual([stoneRecipe.id, woodRecipe.id].sort());
	});
});
```
`inventory.test.ts` (fake DOM, earn fixture with the earn recipes): after the FIRST `setState` with a bag that makes recipes on three branch tabs ready, only the tab `pickaxes`-or-last-used and the tabs holding a ready research card carry the `dot` class (no `setPacks` call: gate 2's probe showed the dots seeded wrongly without one); a later `setState` that makes one more recipe ready dots its tab. With `mustMine: true` and the old fixture the first `setState` dots every ready tab, exactly as before (an old test pins this: keep it green).

- [ ] **Step 2-4:** write `initialDots`. In `Inventory`: a field `private dotsSeeded = false`. In `setState`: `if (state.mustMine === 'earn' && !this.dotsSeeded) { this.dotsSeeded = true; this.dots = initialDots(this.recipes, readyRecipeIds(...state...), this.craftTab); this.updateTabButtons(); } else this.refreshDots();`. In `setPacks`: reset `this.dotsSeeded = false` only when the state is earn (it re-seeds on the next `setState`). Run, old suites, type check.
- [ ] **Step 5: Mutation:** drop the research condition: RED. Seed in the constructor instead of `setState`: RED (the fake-DOM test). **Step 6: Commit.**

## Task 7: Smoke scripts

**Files:** Modify `scripts/crafting-smoke.ts`; create `scripts/craft-layout-smoke.ts`; add `"smoke:craft-layout": "tsx scripts/craft-layout-smoke.ts"` to `package.json`.

`smoke:crafting` already fails at baseline: its check "three craft tabs in order" (line ~171) expects `["pickaxes","boom","toys"]` and finds the 4 core tabs plus the siege tabs. (Gate 2: the script is already headless with `--mute-audio` at line ~126; only its header comment at line 7 says "headed": fix the comment. The card loop at lines ~174-182 covers only `pickaxes`, `boom` and `toys`, which do not scroll: leave it.)

- [ ] **Step 1: Fix `crafting-smoke.ts`.** Read the whole file first. Compute the expected tab list from the model instead of a literal: `visibleCraftTabs([...RECIPES, ...CORE_RESEARCH_RECIPES, ...packRecipes(ACTIVE_PACKS)], worldCraftTabs(ACTIVE_PACKS)).map((t) => t.id)` (gate 2: under `tsx` this gives `pickaxes,boom,toys,build,siege:research,siege:defence`). Run `npm run smoke:crafting -- --port 5188`. Expected exit 0.
- [ ] **Step 2: Write `craft-layout-smoke.ts`** on the pattern of `crafting-smoke.ts`: own Vite dev server on `--port` (default 5189, `--strictPort`), start with `buildNormalAtlas()`, the dead API port, every non-localhost request aborts with exit 2, headless with `--mute-audio`, `fuser -k` to stop. Steps: `addInitScript(() => localStorage.setItem('minicraft:earn', '1'))`; create a new must-mine world (copy the steps of `crafting-smoke.ts`); open I, then Craft. For each size in `[1280×720, 1024×600]` (`page.setViewportSize`): the expected tab count is computed in the script as `visibleCraftTabs(...)` over the earn recipe set and `worldCraftTabs(ACTIVE_PACKS, EARN_TAB_DEFS)` (17 at gate 2: 4 core, 11 branch, 2 siege), and equals the number of `.craft-tab` buttons with `display != none`; every tab button box is inside the viewport; the strip `.inventory-strip` does not overlap any tab button (last tab row bottom <= strip top); the `.inventory-card` box is inside the viewport with at least 8 px of margin; click every branch tab: the first card is visible, the grid is scrollable when `scrollHeight > clientHeight` and the grid's own box is inside the card; the first research card of the tab is among the first cards (Task 1: cards first); no card is wider than the grid; the active tab title is in `.inventory-name`. Take a screenshot per size to `smoke-out/<timestamp>/`. Exit 0 if every check passed, 1 if not.
- [ ] **Step 3: Run it twice (both sizes) and LOOK at the screenshots** (the strip, the wrap, a locked dim card, a chip with 3 blocks, a Make max button after seeding a stone pickaxe through the dev hook). Fix the CSS if a check fails. Put the measured numbers in the commit body.
- [ ] **Step 4: Mutation:** remove `flex-wrap: wrap` from the CSS: the layout smoke must exit 1 at 1024×600. Restore.
- [ ] **Step 5: Commit** (scripts, package.json, the CSS fix if any).

## Task 8: Phase gate

- [ ] Run the three vitest configs with `compare.mjs` against the baselines of Plan 1 (`$B` JSON files; 0 regressions, 0 new red; the updated old test is listed), `npm run typecheck`, `npm run build:modhost` (size within 1 kB of Plan 1's: this plan changes no mod-host file; `craft-model.ts` and `rule.ts` are not in the mod-host graph, check), `npm run test:bot`, both smoke scripts.
- [ ] Read the earn chain: `grep -n "earnCraftSet\|mustMine === 'earn'" src/main.ts src/ui/*.ts` shows only the uses of Tasks 1, 3, 4, 6.
- [ ] Report to Julien (STE): what merged, the numbers, screenshot paths, known gaps. The next plan is phase 4 (the research tree view).

## Self-review

Spec §4.2 items: tabs (Tasks 1, 2), scrolling all tabs (Task 2), `refreshPacks` (Task 1), tab switch resets scroll (Task 2), locked cards (Task 3, with the dim-picture decision), dots (Task 6), Make 1 / Make max (Task 4), multiplayer craft frame for pack recipes only (Task 4), no search box (constraint), layout test (Task 7), §3 rule 6 chips (Task 3). §4.1: `craftedBlockSlot` (Task 5). The start hotbar for a NEW earn world is Plan 4. Gate-2 changes: Make max only in earn worlds after the stone pickaxe; the dim picture instead of a black square; research cards first; the earn set as a tested pure function; the layout exceptions named; the FakeEl harness used; the treasure test fixed; sessions A, B, C. Known gaps: CSS has no unit test (source scan + the layout smoke measure it). A repair pass must be re-gated.
