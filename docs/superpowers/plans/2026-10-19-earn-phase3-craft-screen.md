# Earn Every Block — Plan 2: the Craft screen at scale (R1 phase 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In an earn world the Craft screen shows 11 branch tabs with all 322 recipes and 54 research cards, fits a 1024×600 screen, scrolls, shows locked cards as silhouettes, makes 1 or the maximum with one press, and never replaces the block in the player's hand when a crafted block has no free slot.

**Architecture:** The earn lists (Plan 1) join the Craft screen only when `mustMine === 'earn'`, which is false for every world until the flip (`EARN_ALL`), so nothing changes for a player. Tabs come from data (`EARN_TAB_DEFS`). The Craft model (`src/ui/craft-model.ts`) stays pure and unit-tested; the DOM class `Inventory` (`src/ui/inventory.ts`) only draws what the model says.

**Tech Stack:** TypeScript, DOM (no framework), vitest (`environment: 'node'`), Playwright (headless, for the layout smoke).

**Spec:** `docs/superpowers/specs/2026-10-18-earn-every-block-design.md` §4.1 (`craftedBlockSlot`, hotbar), §4.2 (Craft screen at scale). **Plan 1** (`2026-10-19-earn-every-block.md`) must be merged first: this plan uses `CountMode`, `earnWorld`, `devEarnOverride`, `EARN_RECIPES`, `EARN_RESEARCH_RECIPES`, `EARN_BRANCHES`, `earnTab`.

## Global Constraints

All of Plan 1's Global Constraints apply. In addition:

- `EARN_ALL` stays `false`. A world that is not an earn world must draw EXACTLY the Craft screen it draws today (same tabs, same cards, same CSS effect). The old tests that pin it stay green, except the ones this plan lists as updated on purpose.
- Core tabs keep their order: `pickaxes`, `boom`, `toys`, `build`. Branch tabs follow, then pack tabs.
- A tab id with a colon scrolls today (`inventory.ts:419`); from this plan ALL tabs scroll, with CSS, not inline style.
- No search box on the Craft screen (a 7-year-old cannot spell).
- Smoke scripts: headless Chromium with `--mute-audio`; a free port that is NOT 5173; every request to a host other than `localhost` or `127.0.0.1` aborts the run; the save API URL points at a dead local port. Stop a dev server with `fuser -k <port>/tcp`, never by name.
- Names a child reads are plain. Run `lintKidString` (`src/ui/kid-strings.ts`) on any new text.
- Dev override to see an earn world in a browser: `localStorage['minicraft:earn'] = '1'` (a dev build only; Plan 1, `flag.ts`).

## Review Focus

1. **A world that is not an earn world.** Tabs, cards and CSS must not change. [Task 1, Task 2, Task 4]
2. **`refreshPacks` drops the branch tabs.** Compiling the siege pack in re-sets the tab list; the branch tabs must survive. [Task 1]
3. **A craft that has no free hotbar slot.** The block in his hand must not be replaced, and the count must still be in the bag. [Task 5]
4. **Make max in the first hour.** Make max on planks turns all logs into planks: the count must be correct and never negative. [Task 4]
5. **17 tabs on a small screen.** No overlap with the hotbar strip at 1024×600 and 1280×720. [Task 2, Task 7]

## File Structure

| File | Change |
|---|---|
| `src/data/earn/branches.data.ts` | add `EARN_TAB_DEFS` |
| `src/ui/craft-model.ts` | `worldCraftTabs(packs, extra)`, `tabRowCount`, `locked.silhouette`, `maxQty`, `initialDots` |
| `src/ui/craft-view.ts` | `createCraftView(core, packs, extraTabs)` |
| `src/ui/inventory.ts` | scroll all tabs, locked silhouette, Make max button, no inline max height |
| `src/ui/ui.css` | wrapping tabs, card height, scrolling grid, silhouette, Make max |
| `src/game/crafting.ts` | `maxCraftQty`, `craft(..., qty)` |
| `src/game/craft-apply.ts` | `applyCraft(..., qty)`, `craftedBlockSlot` earn mode, `CraftOutcome.slot` may be -1 |
| `src/game/treasure-grant.ts` | `keepSelectedFallback` |
| `src/main.ts` | earn recipes and tabs, `onCraft(recipeId, qty)`, the toast, `syncHotbar(-1)` |
| `scripts/crafting-smoke.ts` | fix the 3-tab and 10-card checks; headless |
| `scripts/craft-layout-smoke.ts` | new: 17 tabs at two sizes |

---

## Task 1: Branch tabs in the Craft model and view

**Files:**
- Modify: `src/data/earn/branches.data.ts`, `src/ui/craft-model.ts` (`worldCraftTabs`, line ~137), `src/ui/craft-view.ts`, `src/main.ts` (lines ~570-573 and ~1062-1065)
- Test: `src/ui/craft-model.earn.test.ts` (new), `src/ui/craft-view.test.ts` (extend or create), `src/game/earn-wiring.test.ts` (extend)

**Interfaces:**
- Produces:
```ts
// branches.data.ts
export const EARN_TAB_DEFS: readonly CraftTabDef[];            // one per branch: { id: earnTab(b.id), title: b.label, iconBlock: b.icon }
// craft-model.ts
export function worldCraftTabs(packs: readonly PackDef[], extra?: readonly CraftTabDef[]): CraftTabDef[]; // core, then extra, then the packs' tabs
// craft-view.ts
export function createCraftView(core: readonly Recipe[], packs: readonly PackDef[], extraTabs?: readonly CraftTabDef[]);
```

- [ ] **Step 1: Write the failing tests**

`src/ui/craft-model.earn.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { CORE_TAB_DEFS, craftTabViews, visibleCraftTabs, worldCraftTabs } from './craft-model';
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

	it('core tabs first, then the extra tabs, then the pack tabs: 4 + 11 + the packs', () => {
		const ids = worldCraftTabs(ACTIVE_PACKS, EARN_TAB_DEFS).map((t) => t.id);
		expect(ids.slice(0, 4)).toEqual(['pickaxes', 'boom', 'toys', 'build']);
		expect(ids.slice(4, 15)).toEqual(EARN_TAB_DEFS.map((t) => t.id));
		expect(ids.length).toBe(15 + ACTIVE_PACKS.flatMap((p) => p.tabs ?? []).length);
	});

	it('every branch tab has cards, so none is hidden', () => {
		// Catches: a branch with no recipe or card (visibleCraftTabs hides an empty non-core tab).
		const all = [...RECIPES, ...CORE_RESEARCH_RECIPES, ...EARN_RECIPES, ...EARN_RESEARCH_RECIPES];
		const visible = visibleCraftTabs(all, worldCraftTabs([], EARN_TAB_DEFS)).map((t) => t.id);
		for (const t of EARN_TAB_DEFS) expect(visible, t.id).toContain(t.id);
		expect(craftTabViews(all, { lastReady: new Set(), dotted: new Set() }, 'pickaxes', worldCraftTabs([], EARN_TAB_DEFS)).length).toBe(15);
	});
});
```
(`PackDef.tabs` is the field `packTabs` reads: check `src/mods/registry.ts` `packTabs` and adjust the access. Do not weaken the assertion.)

`src/ui/craft-view.test.ts` (create if it does not exist; otherwise add the case):

```ts
import { describe, it, expect } from 'vitest';
import { createCraftView } from './craft-view';
import { RECIPES } from '../data/recipes.data';
import { EARN_TAB_DEFS } from '../data/earn/branches.data';
import { ACTIVE_PACKS } from '../mods/registry';

describe('createCraftView keeps the extra tabs (spec §4.2)', () => {
	it('set() returns the branch tabs every time, even when a pack is compiled in', () => {
		// Catches (Review Focus 2): refreshPacks -> inventory.setPacks replaces the tab list; without extraTabs the 11 branch tabs vanish.
		const view = createCraftView(RECIPES, ACTIVE_PACKS, EARN_TAB_DEFS);
		for (const running of [[], ACTIVE_PACKS.map((p) => p.name)]) {
			const ids = view.set(running).tabs.map((t) => t.id);
			for (const t of EARN_TAB_DEFS) expect(ids, t.id).toContain(t.id);
		}
	});

	it('without extra tabs the list is the old one', () => {
		const ids = createCraftView(RECIPES, ACTIVE_PACKS).set([]).tabs.map((t) => t.id);
		expect(ids).toEqual(['pickaxes', 'boom', 'toys', 'build']);
	});
});
```

Append to `src/game/earn-wiring.test.ts` (source scan of `main.ts`):

```ts
describe('main.ts wiring of the earn Craft screen', () => {
	it('the recipe list adds the earn recipes and cards only in an earn world', () => {
		expect(main).toMatch(/mustMine === 'earn'/);
		expect(main).toMatch(/EARN_TAB_DEFS/);
		expect(main).toMatch(/createCraftView\(recipes, ACTIVE_PACKS, earnTabs\)/);
	});
});
```

- [ ] **Step 2: Run and see them fail**

Run: `rtk proxy npx vitest run src/ui/craft-model.earn.test.ts src/ui/craft-view.test.ts src/game/earn-wiring.test.ts --reporter=verbose --silent=false 2>&1 | tail -20`
Expected: FAIL (`EARN_TAB_DEFS` does not exist; `worldCraftTabs` takes one argument).

- [ ] **Step 3: Write the code**

`src/data/earn/branches.data.ts`: add (and import the type `CraftTabDef` from `../recipes.data`):

```ts
/** The Craft tabs of the branches, in branch order. An earn world adds them after the core tabs. */
export const EARN_TAB_DEFS: readonly CraftTabDef[] = EARN_BRANCHES.map((b): CraftTabDef => ({ id: earnTab(b.id), title: b.label, iconBlock: b.icon }));
```

`src/ui/craft-model.ts`:

```ts
/** The tab list of a world: the core tabs, then `extra` (the branch tabs of an earn world), then the tabs of these packs (the packs that are on in the world). */
export function worldCraftTabs(packs: readonly PackDef[], extra: readonly CraftTabDef[] = []): CraftTabDef[] {
	return [...CORE_TAB_DEFS, ...extra, ...packTabs(packs)];
}
```

`src/ui/craft-view.ts`:

```ts
export function createCraftView(core: readonly Recipe[], packs: readonly PackDef[], extraTabs: readonly CraftTabDef[] = []) {
	let recipes = core;
	return {
		set(running: readonly string[]): CraftSet {
			const on = packs.filter((p) => running.includes(p.name));
			recipes = [...core, ...packRecipes(on)];
			return { recipes, tabs: worldCraftTabs(on, extraTabs), isPackOn: (pack) => on.some((p) => p.name === pack) };
		},
```
(keep `recipe(id)`; update the doc comment: the extra tabs survive `refreshPacks`.)

`src/main.ts` (lines ~570-573): replace

```ts
		const recipes: readonly Recipe[] = [...(mp ? catalogRecipes(RECIPES, mp.welcome.catalogMax, packRanges) : RECIPES), ...CORE_RESEARCH_RECIPES];
		const craftView = createCraftView(recipes, ACTIVE_PACKS);
		const inventory = new Inventory(app, atlas, blocks, recipes);
```
with
```ts
		// An earn world (spec §2) adds the earn recipes, the earn research cards and the 11 branch tabs. Multiplayer filters the recipes by the server's catalog.
		const earnOn = mustMine === 'earn';
		const earnRecipes: readonly Recipe[] = earnOn ? [...EARN_RECIPES, ...EARN_RESEARCH_RECIPES] : [];
		const earnTabs: readonly CraftTabDef[] = earnOn ? EARN_TAB_DEFS : [];
		const recipes: readonly Recipe[] = [
			...(mp ? catalogRecipes([...RECIPES, ...earnRecipes], mp.welcome.catalogMax, packRanges) : [...RECIPES, ...earnRecipes]),
			...CORE_RESEARCH_RECIPES,
		];
		const craftView = createCraftView(recipes, ACTIVE_PACKS, earnTabs);
		const inventory = new Inventory(app, atlas, blocks, recipes, worldCraftTabs([], earnTabs));
```
Add the imports (`EARN_RECIPES` from `./data/earn/earn`, `EARN_RESEARCH_RECIPES` from `./data/earn/earn-research`, `EARN_TAB_DEFS` from `./data/earn/branches.data`, `worldCraftTabs` from `./ui/craft-model`, `type CraftTabDef` from `./data/recipes.data`). Check `catalogRecipes`'s signature (`src/net/`): it takes a `readonly Recipe[]`; the earn research cards are not in its input because research has no server catalog id. Read the function before you edit. **Order of recipes:** a card's tab order inside a tab is the order of `recipes`; the earn cards come after the earn recipes, which is the order of the data (start recipes first).

- [ ] **Step 4: Run, and run the old suites**

```bash
rtk proxy npx vitest run src/ui src/game src/data src/mods --silent=false 2>&1 | tail -10
npm run typecheck 2>&1 | tail -3
```
Expected: new tests PASS; no old test is red (a world that is not an earn world is unchanged).

- [ ] **Step 5: Mutation check**

1. In `worldCraftTabs` put `extra` after the pack tabs. Expected RED: "core tabs first, then the extra tabs".
2. In `createCraftView.set` call `worldCraftTabs(on)` without `extraTabs`. Expected RED: "set() returns the branch tabs every time".
3. In `main.ts` change `createCraftView(recipes, ACTIVE_PACKS, earnTabs)` to `createCraftView(recipes, ACTIVE_PACKS)`. Expected RED: the source scan.
Restore each.

- [ ] **Step 6: Commit** (explicit paths; branch check; STE message).

## Task 2: Layout at scale — wrapping tabs, scrolling grid, no inline height

**Files:**
- Modify: `src/ui/ui.css` (`.inventory-card` line 212, `.craft-grid` line 364, `.craft-panel` line 371, `.craft-tabs` line 379), `src/ui/inventory.ts` (`renderCraft`, lines ~417-421), `src/ui/craft-model.ts` (add `tabRowCount`)
- Test: `src/ui/craft-model.earn.test.ts` (extend), `src/ui/inventory.layout.test.ts` (new, a source scan of the CSS and of `renderCraft`)

**Interfaces:**
- Produces: `tabRowCount(tabCount: number, availableWidthPx: number, buttonPx = 56, gapPx = 8): number` (pure).

Measured in the spec (real class, real CSS, headless Chromium): at 1280×720 17 tabs just fit (1126 px in 1126); at 1024×600 they are 1083 px wide in 942 px. The fix that fitted both: `.craft-tabs{flex-wrap:wrap}`, `.inventory-card{max-height:calc(100vh - 24px)}`, `.craft-panel{min-height:0;flex:1}`, `.craft-grid{overflow-y:auto;min-height:0}`. Scrolling is on for ALL tabs. The inline `maxHeight: calc(100vh - 280px)` at `inventory.ts:419-421` must go: it overrides the new CSS.

- [ ] **Step 1: Write the failing tests**

Append to `src/ui/craft-model.earn.test.ts`:

```ts
import { tabRowCount } from './craft-model';

describe('tabRowCount (17 tabs on a small screen)', () => {
	it('17 tabs need two rows at 942 px and one row at 1130 px', () => {
		expect(tabRowCount(17, 942)).toBe(2);
		expect(tabRowCount(17, 1130)).toBe(1);
	});
	it('6 tabs (today) are one row at any width of 400 px or more', () => {
		// Catches: a formula that wraps the old screen.
		expect(tabRowCount(6, 400)).toBe(1);
	});
	it('a width below one button still gives one tab per row, never zero rows or a division by zero', () => {
		expect(tabRowCount(3, 10)).toBe(3);
		expect(tabRowCount(0, 500)).toBe(0);
	});
});
```

`src/ui/inventory.layout.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync('src/ui/ui.css', 'utf8');
const ts = readFileSync('src/ui/inventory.ts', 'utf8');
const rule = (sel: string): string => new RegExp(`${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('Craft layout rules (spec §4.2, a source scan: the unit tests have no layout engine; the layout smoke script measures it)', () => {
	it('the tab strip wraps', () => expect(rule('.craft-tabs')).toMatch(/flex-wrap:\s*wrap/));
	it('the card is as tall as the screen, less a margin', () => expect(rule('.inventory-card')).toMatch(/max-height:\s*calc\(100vh - 24px\)/));
	it('the panel can shrink and the grid scrolls', () => {
		expect(rule('.craft-panel')).toMatch(/min-height:\s*0/);
		expect(rule('.craft-grid')).toMatch(/overflow-y:\s*auto/);
		expect(rule('.craft-grid')).toMatch(/min-height:\s*0/);
	});
	it('renderCraft sets no inline max height (it would override the CSS)', () => {
		// Catches: the old `craftGrid.style.maxHeight = scrolls ? ... : ''` line.
		expect(ts).not.toMatch(/craftGrid\.style\.maxHeight/);
		expect(ts).not.toMatch(/craftGrid\.style\.overflowY/);
	});
});
```

- [ ] **Step 2: Run and see them fail.** Expected: FAIL (`tabRowCount` is undefined; the CSS has none of the rules; the inline lines exist).

- [ ] **Step 3: Write the code**

`craft-model.ts`:

```ts
/** How many rows the Craft tab strip needs at this width: as many buttons per row as fit (a button is 56 px, the gap 8 px), at least one per row. */
export function tabRowCount(tabCount: number, availableWidthPx: number, buttonPx = 56, gapPx = 8): number {
	if (tabCount <= 0) return 0;
	const perRow = Math.max(1, Math.floor((availableWidthPx + gapPx) / (buttonPx + gapPx)));
	return Math.ceil(tabCount / perRow);
}
```

`ui.css`:
- `.inventory-card`: add `max-height: calc(100vh - 24px);`.
- `.craft-grid`: add `overflow-y: auto; min-height: 0;` (keep `grid-template-columns: repeat(5, 1fr)` and the `width`).
- `.craft-panel`: add `min-height: 0; flex: 1;`.
- `.craft-tabs`: add `flex-wrap: wrap;`.
Check the effect on the Blocks tab: `.inventory-grid` keeps its own `max-height`. Do not touch it.

`inventory.ts` `renderCraft`: delete the three lines

```ts
		const scrolls = this.craftTab.includes(':');
		this.craftGrid.style.maxHeight = scrolls ? 'calc(100vh - 280px)' : '';
		this.craftGrid.style.overflowY = scrolls ? 'auto' : '';
```
and the comment above them; add one line: `// Every tab scrolls (CSS: .craft-grid): an earn branch holds many cards. A tab switch starts at the top.` and set `this.craftGrid.scrollTop = 0;` after `replaceChildren()` ONLY when the tab changed since the last render (add a field `private renderedCraftTab = ''` and compare), so a craft inside a long tab does not jump to the top.

- [ ] **Step 4: Run, and run the old suites.** `rtk proxy npx vitest run src/ui --silent=false 2>&1 | tail -8`. The old `inventory.test.ts` tests stay green.

- [ ] **Step 5: Mutation check.** Remove `flex-wrap: wrap`: RED. Put the inline `maxHeight` back: RED. Change `tabRowCount` to `Math.floor`: RED.

- [ ] **Step 6: Commit.**

## Task 3: Locked cards are silhouettes

**Files:**
- Modify: `src/ui/craft-model.ts` (`CraftCardView.locked`, `craftCards`), `src/ui/inventory.ts` (`buildLockedCard`), `src/ui/ui.css`
- Test: `src/ui/craft-model.test.ts` (update the two tests that pin `locked`: lines ~256 and ~278), `src/ui/craft-model.earn.test.ts` (extend)

**Interfaces:**
- `CraftCardView.locked` becomes `{ researchId: string; picture: Picture; tab: string; silhouette: Picture }` where `silhouette` is the picture of the OUTPUT block (`outputPicture(recipe)`). The existing three fields keep their meaning, so a pack's locked card still jumps to its research.

- [ ] **Step 1: Update and write the tests**

In `craft-model.test.ts` the test "a gated recipe with its research missing is locked" does `expect(c.locked).toEqual({ researchId: 'probe_research', picture: pic('probe_ingredient'), tab: 'probe:research' })`. Change it to also expect `silhouette: pic('probe_shooter')` (the output block of that recipe; read the test to get the right name). Do the same for the "two requires" test: `silhouette` is the output of that recipe, the blank picture is still the research picture.

Add to `craft-model.earn.test.ts`:

```ts
describe('locked earn cards (spec §4.2)', () => {
	it('a locked earn recipe shows the output block as a silhouette and the research icon of its card', () => {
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
(imports: `craftCards`, `BLOCK_BY_NAME`, `EARN_RECIPES`, `earnTab`.)

- [ ] **Step 2: Run, see red.** Then **Step 3: code.**
`craftCards`: in the `state === 'locked'` branch: `card.locked = { researchId, picture: researchPicture(researchId), tab: found ? researchTabOf(found) : '', silhouette: outputPicture(recipe) };`.
`inventory.ts` `buildLockedCard`: replace the single research `pic` by two layers: a `craft-pic craft-silhouette` painted with `locked.silhouette` (CSS `filter: brightness(0)`), a small `craft-pic craft-research-icon` (24 px) painted with `locked.picture` at the bottom-right, and the lock. Keep the click behaviour and the `data-recipe`/`data-output` attributes. Do NOT use `card.style.opacity` inline; move it to CSS `.craft-card.locked`.
`ui.css`: `.craft-silhouette { filter: brightness(0); opacity: 0.55; }`, `.craft-research-icon { position: absolute; right: 6px; bottom: 6px; width: 24px; height: 24px; }`, and the locked card rules from `buildLockedCard`'s inline styles.

- [ ] **Step 4: Run and run old suites.** **Step 5: Mutation:** drop `silhouette` from `craftCards`: RED; paint the research picture in the silhouette layer: caught by the model test only if it reads `silhouette`: add a source scan in `inventory.layout.test.ts`: `expect(ts).toMatch(/paintPicture\(.*locked\.silhouette/)` and make it go red by mutation.
**Step 6: Commit.**

## Task 4: Make 1 and Make max

**Files:**
- Modify: `src/game/crafting.ts`, `src/game/craft-apply.ts` (`applyCraft`), `src/ui/craft-model.ts` (`CraftCardView.maxQty`), `src/ui/inventory.ts` (`onCraft` signature, a second button), `src/ui/ui.css`, `src/main.ts` (`inventory.onCraft`)
- Test: `src/game/crafting.qty.test.ts` (new), `src/game/craft-apply.test.ts` (extend), `src/ui/craft-model.earn.test.ts` (extend)

**Interfaces:**
```ts
// crafting.ts
export function maxCraftQty(recipe: Recipe, inv: Inventory, tools: PlayerTools, research?: ReadonlySet<string>, start?: number): number; // 0 when canCraft is false; else the most times he can craft it; pickaxe and research outputs: 1
export function craft(recipe, inv, tools, start?, research?, qty?: number): { inv; tools; research? }   // qty defaults to 1; a block output adds qty * count
// craft-apply.ts
export function applyCraft(player, recipe, mustMine: CountMode, markDirty, qty?: number): CraftOutcome
// craft-model.ts: CraftCardView gains `maxQty: number` (0 unless state is 'ready'; 1 for a pickaxe or a research)
// inventory.ts: onCraft: ((recipeId: string, qty: number) => boolean) | null
```
No recipe or cost uses one name in two `needs` (spec §4.2), so `floor(have / need)` per need is safe: the checker of Plan 1 can pin this (add the assertion to `earn.data.test.ts`: for every recipe, `needs` names are disjoint across needs).

- [ ] **Step 1: Write the failing tests**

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
		const r: Recipe = { ...planks, needs: [one('stone', 4), one('sand', 3)] };
		expect(maxCraftQty(r, { stone: 9, sand: 8 }, HAND)).toBe(2);
		expect(maxCraftQty(r, { stone: 9, sand: 2 }, HAND)).toBe(0);
	});
	it('an any-of need adds the counts of its names', () => {
		expect(maxCraftQty(planks, { oak_log: 3, birch_log: 2 }, HAND)).toBe(5);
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
	it('a pickaxe and a research are always 1', () => {
		const pick: Recipe = { id: 'w', output: { kind: 'pickaxe', tier: 1 }, needs: [one('oak_log', 8)], tab: 'pickaxes' };
		expect(maxCraftQty(pick, { oak_log: 99 }, HAND)).toBe(1);
		const card: Recipe = { id: 'c', output: { kind: 'research', id: 'x' }, needs: [one('stone', 1)], tab: 'earn:stone' };
		expect(maxCraftQty(card, { stone: 99 }, HAND)).toBe(1);
	});
	it('a recipe that is not ready has max 0, and qty 1 behaves as before', () => {
		expect(maxCraftQty(planks, {}, HAND)).toBe(0);
		const a = craft(planks, { oak_log: 1 }, HAND);
		const b = craft(planks, { oak_log: 1 }, HAND, 0, new Set(), 1);
		expect(a).toEqual(b);
	});
	it('no earn recipe uses one name in two needs, so floor(have / need) per need is exact', () => {
		for (const r of EARN_RECIPES) {
			const names = r.needs.flatMap((n) => n.anyOf);
			expect(new Set(names).size, r.id).toBe(names.length);
		}
	});
});
```

Add to `craft-apply.test.ts` a case: `applyCraft(player, planksRecipe, true, () => {}, 5)` with 5 logs gives `inventory.oak_planks === 20` and `{ ok: true, kind: 'block' }`; and `qty` 1 is the old behaviour. Add to `craft-model.earn.test.ts`: `craftCards` gives `maxQty` 3 for a ready block recipe with enough for 3, 0 for `short`, 1 for a ready pickaxe card.

- [ ] **Step 2: Run, see red. Step 3: code.**

`crafting.ts`:

```ts
/** How many times a recipe can be crafted at once: the smallest floor(have / need) over its needs. 0 when it is not ready; 1 for a pickaxe or a research. */
export function maxCraftQty(recipe: Recipe, inv: Inventory, tools: PlayerTools, research: ReadonlySet<string> = NO_RESEARCH, start: number = STARTING_COUNT): number {
	if (!canCraft(recipe, inv, tools, start, research)) return 0;
	if (recipe.output.kind !== 'block') return 1;
	return Math.min(...recipe.needs.map((ing) => Math.floor(haveOf(ing, inv, start) / ing.count)));
}
```
`craft(...)`: add the parameter `qty = 1`. When `qty > 1`: if `qty > maxCraftQty(...)` return the inputs unchanged; take each ingredient `ing.count * qty` (the existing loop with `left = ing.count * qty`); add `recipe.output.count * qty` for a block. A pickaxe or a research ignores `qty` (treat as 1).
`applyCraft(..., qty = 1)`: pass `qty` to `craft`. `canCraft` check stays on qty 1 first, then `craft` returns unchanged inputs when `qty` is too big: detect "nothing happened" by `out.inv === player.inventory` and return `{ ok: false }`.
`craftCards`: `maxQty: state === 'ready' ? maxCraftQty(recipe, inv, tools, research) : 0`.
`inventory.ts`: `onCraft: ((recipeId: string, qty: number) => boolean) | null`; in `buildCard` for a `ready` block card with `c.maxQty >= 2` add a second button `craft-button craft-max` with text `×${c.maxQty}`; its click calls `onCraft(c.recipeId, c.maxQty)`; the first button calls `onCraft(c.recipeId, 1)`. Cap the label at `×99`.
`main.ts`: `inventory.onCraft = (recipeId, qty) => { ... applyCraft(player, recipe, mustMine, () => autosave.markDirty(), qty) ...`. Send the multiplayer craft frame for PACK recipes only: wrap `mpModLink?.sendCraft(recipeId, out.kind)` in `if (!isEarnRecipeId(recipeId))` where `isEarnRecipeId` is `(id) => id.startsWith('e_')` or a Set built from `EARN_RECIPES` (use the Set). The host and `modHost?.notifyCraft` still hear it.

- [ ] **Step 4: Run, old suites, type check. Step 5: Mutation:** `Math.min` to `Math.max`: RED; `qty` ignored in `craft`: RED; the partial-craft guard removed: RED. **Step 6: Commit.**

## Task 5: `craftedBlockSlot` never replaces the block in his hand (earn worlds)

**Files:**
- Modify: `src/game/craft-apply.ts` (`craftedBlockSlot`, `CraftOutcome`), `src/game/treasure-grant.ts` (lines 60-70), `src/main.ts` (`onCraft`, `syncHotbar`)
- Test: `src/game/craft-apply.test.ts` (extend), `src/game/treasure-grant.test.ts` or `solo-treasure.test.ts` (extend)

Spec §4.1: in an earn world every block is counted. `craftedBlockSlot`'s steps are: the slot that holds it; the first empty slot; the first other slot whose block needs a count and is at 0 (greyed); else the SELECTED slot. In an earn world the last fallback would replace the block in his hand on the first craft of each block. Drop it for earn worlds: `slot` is `-1`, the count stays in the inventory (the Blocks tab lists it), and the toast says so. A "lowest count" rule is NOT used (it would evict a block he holds 40 of). The treasure block keeps the old behaviour through an explicit parameter.

**Interfaces:**
```ts
export function craftedBlockSlot(hotbar: BlockId[], selected: number, id: BlockId, inv: Inventory, mustMine: CountMode, keepSelectedFallback?: boolean): number; // default: keepSelectedFallback = mustMine !== 'earn'
// CraftOutcome: { ok: true; kind: 'block'; slot: number } where slot may be -1: the block is in the bag, not on the bar
// grantMpTreasure passes keepSelectedFallback = true
```

- [ ] **Step 1: Write the failing tests.** Extend `src/game/craft-apply.test.ts` (it already has `id`, `enough`, `player`, `AIR`, `applyCraft`, `craftedBlockSlot`; add the imports `EARN_RECIPES` from `../data/earn/earn`):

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
		// Catches: a change that breaks the old tests above and the toys.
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
});
```

For the treasure block: find the existing test of `grantMpTreasure` (`grep -rn "grantMpTreasure(" src --include=*.test.ts`), copy its first case that fills the bar, and run it with `'earn'` as the last argument: expect the treasure block on the selected slot, exactly as with `true`.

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
`applyCraft`: `if (slot >= 0) player.hotbar = player.hotbar.map(...)`; `result = { ok: true, kind: 'block', slot }`. `grantMpTreasure`: `craftedBlockSlot(..., mustMine, true)` and guard `slot >= 0`.
`main.ts` `onCraft`: `syncHotbar(out.kind === 'block' && out.slot >= 0 ? out.slot : undefined)`; when `out.kind === 'block' && out.slot < 0` call `toasts.show('It is in your bag.', CHEAT_TOAST_COLOR)` (check `lintKidString`; `CHEAT_TOAST_COLOR` is the colour used for research toasts: reuse it; do not use the `'cheat'` kind, which replaces the previous toast).
Check the other callers of `craftedBlockSlot` and `CraftOutcome.slot` (`grep -rn "craftedBlockSlot\|\.slot" src`): none may index an array with -1.

- [ ] **Step 4: old suites. Step 5: Mutation:** put the old fallback back in earn mode: RED; remove `keepSelectedFallback` from `grantMpTreasure`: RED. **Step 6: Commit.**

## Task 6: Dots at session start

**Files:** Modify `src/ui/craft-model.ts` (`initialDots`), `src/ui/inventory.ts` (`refreshDots` first call). Test: `src/ui/craft-model.earn.test.ts`.

Spec §4.2: `stepDots` would dot many tabs at session start (everything craftable counts as new). Show the start dot only on the tab he last used and on research cards.

**Interfaces:** `initialDots(recipes, ready, lastTab): CraftDots` — `lastReady` is `ready` (nothing is new), `dotted` is the ready recipes that sit on `lastTab` or whose output is a research card.

- [ ] **Step 1: Test.**

```ts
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
(imports: `initialDots`, `stepDots` from `./craft-model`; `EARN_RECIPES`, `EARN_RESEARCH_RECIPES`.)

- [ ] **Step 2-4:** write `initialDots`; in `Inventory`, make the dot field start as `null`; the FIRST `refreshDots` call builds `initialDots(...)` instead of `stepDots(NO_DOTS, ...)`; later calls use `stepDots`. `setPacks` resets to `null` too (it re-seeds from the new list). Old tests in `inventory.test.ts` that pin "the first step dots everything already craftable" (`NO_DOTS` comment at `craft-model.ts`): update on purpose, listing them in the commit body.
- [ ] **Step 5: Mutation:** drop the research condition: RED. **Step 6: Commit.**

## Task 7: Smoke scripts

**Files:** Modify `scripts/crafting-smoke.ts`; create `scripts/craft-layout-smoke.ts`; add `"smoke:craft-layout": "tsx scripts/craft-layout-smoke.ts"` to `package.json`.

The existing `smoke:crafting` already fails at baseline: "three craft tabs in order" expects `["pickaxes","boom","toys"]` and finds 4 core tabs plus the siege tabs (`scripts/crafting-smoke.ts:171`); lines 178-180 (at most 10 cards per tab, no page scroll) are false for a tab that scrolls. Also its header says "headed Chromium": it must run headless with `--mute-audio` (project rule).

- [ ] **Step 1: Fix `crafting-smoke.ts`.** Read the whole file first. (a) `chromium.launch({ headless: true, args: ['--mute-audio'] })`. (b) The expected tab list: compute it from `worldCraftTabs(ACTIVE_PACKS)` filtered by `visibleCraftTabs(recipes, ...)` instead of a literal. (c) The card checks apply only to the core tabs `pickaxes`, `boom`, `toys` (they keep ≤ 10 cards and no page scroll); the `build` tab and pack tabs are checked for "inside the card, the grid scrolls". Run it: `npm run smoke:crafting -- --port 5188`. Expected: exit 0.
- [ ] **Step 2: Write `craft-layout-smoke.ts`** on the pattern of `crafting-smoke.ts` (own Vite dev server on `--port`, default 5188, `--strictPort`; the dead API port; every non-localhost request aborts with exit 2; headless; `--mute-audio`; `fuser -k` to stop). It does:
  1. `context.addInitScript(() => localStorage.setItem('minicraft:earn', '1'))`.
  2. Creates a new must-mine world (copy the steps of `crafting-smoke.ts`), opens I, then Craft.
  3. For each size in `[1280×720, 1024×600]` (`page.setViewportSize`): assert the tab list has 15 buttons (4 core + 11 branch; the siege tabs add 2 only if their recipes exist), none is `display:none`; every tab button box is inside the viewport; the hotbar strip box (`.inventory-strip`) does not overlap any tab button box (`bottom of last tab row <= top of strip`); the card (`.inventory-card`) box is inside the viewport; click every branch tab and assert the grid either fits or is scrollable (`scrollHeight > clientHeight` means `overflow-y: auto` is in effect), the first card is visible, and no card is wider than the grid.
  4. Takes a screenshot per size to `smoke-out/<timestamp>/`.
  5. Exit 0 if every check passed, 1 if not.
- [ ] **Step 3: Run it twice (both sizes) and read the screenshots** (look at them: the strip, the wrap, a locked silhouette, a Make max button). Fix CSS if a check fails. Put the measured numbers in the commit body.
- [ ] **Step 4: Mutation:** remove `flex-wrap: wrap` from the CSS: the layout smoke must exit 1 at 1024×600. Restore.
- [ ] **Step 5: Commit** (script, package.json, the CSS fix if any).

## Task 8: Phase gate

- [ ] Run the three vitest configs and compare with the Plan 1 baselines using `compare.mjs`; `npm run typecheck`; `npm run build:modhost` (size within 1 kB of Plan 1's result: this plan changes no mod-host file); `npm run test:bot`; both smoke scripts.
- [ ] Read the flag chain: `grep -n "earnOn\|mustMine === 'earn'" src/main.ts` shows the uses of Task 1 only.
- [ ] Report to Julien (STE): what merged, the numbers, screenshots paths, known gaps. The next plan is phase 4 (the research tree view).

## Self-review

- Spec §4.2 items: tabs (Task 1, 2), scrolling all tabs (Task 2), `refreshPacks` (Task 1), tab switch resets scroll (Task 2), locked silhouette (Task 3), dots (Task 6), Make 1 / Make max (Task 4), multiplayer craft frame for pack recipes only (Task 4), no search box (constraint), layout test (Task 7). §4.1: `craftedBlockSlot` (Task 5). The start hotbar for a NEW earn world is NOT here: it is Plan 4 (first hour).
- Known gaps: the DOM class `Inventory` has no unit harness; Task 3's and Task 4's DOM changes are pinned by source scans and by the layout smoke. A repair pass must be re-gated.
