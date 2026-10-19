# Earn Every Block — Plan 6: the progress layer (R2): counters, stickers, Block Book

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In an earn world the game counts what he mines, places and crafts, awards 58 stickers for research, mining and crafting, shows them on a Stickers screen, shows a Block Book of the 376 blocks he can find, and enables the 13 quests that need counters (12 "make one" quests and Big Dig). All of it is built and tested, and ships DARK behind a flag (`EARN_R2 = false`) until Julien bumps the client version.

**Architecture:** Pure modules do the rules: `stats.ts` (counters), `progress.ts` (stickers), `sticker-toast.ts` (the queue). Counters hook into three existing seams (`applyRemoved`, the place success path, the craft success path). Stickers and the book are two more tabs of the I screen (Plan 3's tab machinery). Quests use the R2 release set that Plan 4's engine already supports. Everything runs only in an earn world with R2 on.

**Tech Stack:** TypeScript, DOM, vitest (`environment: 'node'`), Playwright headless (smoke).

**Spec:** `docs/superpowers/specs/2026-10-18-earn-every-block-design.md` §3 (quest model: `made`, `mined`), §4.4 (progress model), §5 (persistence, version), §7 (week one). Plans 1 to 5 are merged first. It uses `Inventory.enableTabs`, `InventoryTab` (Plan 3), `questStep`, `QuestState.stats` (Plan 4), the four save fields (Plan 1).

**Execution sessions.** Session A: Tasks 1, 2, 3. Session B: Tasks 4, 5, 6. Session C: Tasks 7, 8, 9.

## Global Constraints

All Global Constraints of Plans 1 to 5 apply. In addition:

- **R2 ships dark.** `EARN_R2` is `false` in `flag.ts` after this plan. R2 needs `CLIENT_VERSION` and `MC_MIN_CLIENT` 5/5 and a bot rebuild (spec §5, `server/README.md:103-116`): a stale version-4 multiplayer client rebuilds `player` from a fixed list (`src/game/player-extras.ts`) and would erase `stats` and `stickers`. **The version bump, the bot rebuild and the server restart are Julien's** and are NOT part of this plan. This plan only writes down, in `docs/earn-blocks.md`, the exact steps and the order.
- Counters, stickers and the book run only when `earnR2World(...)` is true: an earn world AND `EARN_R2`. A world that is not an R2 world saves no `stats` or `stickers` key and shows no extra tab.
- **Guardrails (CLAUDE.md, "Earn every block"):** no streaks, daily rewards, timers, leaderboards, random loot, currency; nothing is lost or missed; rewards are cosmetic; stickers never compare players. A friend cannot see his stickers (extras reach the owner only).
- **Counting rules (spec §4.4):** `mined` counts named, non-air, non-liquid blocks removed by his own actions (single mine, area mine, blasts); shift-replace counts 0 (it goes through `onReplaced`, not `applyRemoved`); a remote edit counts 0. `placed` counts one per block placed (a placing shape counts the cells written). `crafted` counts blocks crafted (quantity included); a research card does not count. `made` is the set of block names he CRAFTED at least once (a mined block, a gift and a friend's block never count).
- Counters and stickers are capped by the API field cap (32 KiB). `stats.made` has at most 380 names; the code never stores more than that.
- Stickers are latched: the list only grows (`mergeStickers` is a union).
- Cheat codes ("I am so rich") do not change `stats`; they may earn stickers (toast queue caps the noise).
- Kid strings pass `lintKidString`.

## Review Focus

1. **A `made` sticker or quest earned by mining, a gift, a cheat or a friend's block.** [Tasks 2, 3]
2. **A counter that counts liquids, air or a shift-replace**, or counts on a remote edit. [Task 2]
3. **A sticker that can never be earned** (the four never-generated ores) or is earned at birth. [Task 3]
4. **A stale list shrinking `stickers`** or `stats.made`. [Task 3]
5. **A burst of toasts** when an old world first loads (many stickers at once). [Task 4]
6. **The book total is not 376**, or shows a block that cannot be found. [Task 5]
7. **R2 data written in a world that is not an R2 world.** [Tasks 2, 6]

## File Structure

| File | Responsibility |
|---|---|
| `src/data/earn/flag.ts` | `EARN_R2`, `earnR2World`, dev override `minicraft:earn2` |
| `src/game/stats.ts` (new) | counters, pure |
| `src/game/progress.ts` (new) | stickers, merge |
| `src/game/sticker-toast.ts` (new) | the toast queue plan |
| `src/ui/sticker-model.ts`, `src/ui/book-model.ts` (new) | pure views |
| `src/ui/sticker-screen.ts`, `src/ui/book-screen.ts` (new) | DOM |
| `src/game/place.ts`, `src/main.ts` | counter hooks |
| `src/game/earn-flow.ts` | `questStep` with R2 |
| `docs/earn-blocks.md` | R2 section and the release steps |

---

## Task 1: The R2 flag and the stats helper

**Files:** modify `src/data/earn/flag.ts`, `src/data/earn/flag.test.ts`; create `src/game/stats.ts`, `src/game/stats.test.ts`.

**Interfaces:**
```ts
// flag.ts
export const EARN_R2 = false;
export function earnR2WorldFor(r2Flag: boolean, mustMine: boolean, genVersion: number): boolean; // earnWorldFor(r2Flag, ...)
export function devEarnR2Override(storage?): boolean;   // localStorage['minicraft:earn2'] === '1', DEV only
export function earnR2World(mustMine: boolean, genVersion: number): boolean; // (EARN_R2 || dev) && earnWorld(...)
// stats.ts (pure; every function returns NEW objects)
export const MADE_MAX = 380;
export function emptyStats(): Required<Pick<EarnStats, 'mined' | 'placed' | 'crafted' | 'made'>>;
export function bumpMined(s: EarnStats, ids: readonly BlockId[]): EarnStats;     // counts named, non-air, non-liquid ids (variants count under their item)
export function bumpPlaced(s: EarnStats, n: number): EarnStats;                   // n >= 1 integer; else unchanged
export function bumpCrafted(s: EarnStats, blockName: string, qty: number, count: number): EarnStats; // crafted += qty * count; made gains the name once (max MADE_MAX)
```

- [ ] **Step 1: Tests.** `flag.test.ts`: `EARN_R2` is false; `earnR2WorldFor` table (flag off/on × mustMine × worldgen 2/3); `devEarnR2Override` on only for `'1'` and false for a throwing storage. `stats.test.ts`: `emptyStats` has zero counters and `made: []`; `bumpMined` counts `[stone, stone, air, water, lava, oak_log]` as 3 (air and liquids skipped), a variant id counts once as its item, does not mutate its argument, handles `stats.mined` undefined (treated as 0); `bumpPlaced(s, 0)`, `(s, -3)`, `(s, 1.5)`, `(s, NaN)` leave `placed` unchanged, `(s, 4)` adds 4; `bumpCrafted(s, 'bricks', 3, 4)` adds 12 to `crafted` and puts `bricks` once in `made` (a second call adds the count but not a second name); `made` never exceeds `MADE_MAX`; a name that is not a block is ignored for `made` (Review Focus 1: only real blocks); unknown extra keys in `stats` are kept (the API keeps them).
- [ ] **Step 2-3: Write the code.** `bumpMined` uses `BLOCKS[id]`, `AIR`, `isLiquid(id)` (`blocks.data`), `itemNameOf`. Counters are integers; clamp each counter at 1e9.
- [ ] **Step 4: Run; type check. Step 5: Mutation:** count air: RED; count liquids: RED; add the name to `made` twice: RED; mutate the argument: RED. **Step 6: Commit.**

## Task 2: The counter hooks

**Files:** modify `src/game/place.ts` (`applyRemoved`), `src/game/player.ts` if `stats` typing needs it, `src/main.ts` (placed success path, `onCraft`, world load: `player.stats` initial value), `src/game/earn-flow.ts`; test `src/game/place.test.ts` (extend), `src/game/earn-flow.test.ts`, `src/game/earn-wiring.test.ts`.

Seams (spec §4.4, gate 2 corrected): `applyRemoved` (`src/game/place.ts`) is the one place that single mine, area mine and blasts reach (`main.ts` `countRemoved`). **Placed and crafted are counted inside the HEADLESS functions that already own the inventory write, not in the `main.ts` closures** (gate 2: the closures at `main.ts:703` and `:1892` cannot be called by a test, so a source scan cannot see a shape that counts +1 instead of N, or a shift-replace counted as a place): `tryPlace` (plain place `+1`; the shift-replace branch returns earlier and counts 0), `tryPlaceShape` (`+placed.length`), `applyCraft` (block outputs: `bumpCrafted(stats, name, qty, count)`; a research or a pickaxe counts 0). Each takes `player` with an optional `stats` field and bumps it only when it is defined. `onPlaced` ignores free blocks and shapes use `onPlacedMany`, so counting there would be wrong.

- [ ] **Step 1: Tests.**
  - `place.test.ts` (use its `fixture()` and `makeLoop`): `applyRemoved` with a player whose `stats` is defined bumps `stats.mined` by the number of named non-air non-liquid ids; with `stats` undefined it changes nothing and adds no `stats` key (Review Focus 7); a removed liquid counts 0 (Review Focus 2); **it counts even when the hotbar does not change** (gate 2: the function returns early when `autoHotbar` gives nothing, so the bump goes BEFORE `autoHotbar`). `tryPlace` plain place bumps `stats.placed` by 1; with `shift: true` (replace) `placed` and `mined` stay as they were (Review Focus 2); a refused place (no count, blocked) counts 0. `place-shape.test.ts`: a shape that writes 6 cells bumps `placed` by 6, a shape refused bumps 0. `craft-apply.test.ts`: `applyCraft` of a block recipe bumps `crafted` by `qty * count` and adds the block to `made`; a research card and a pickaxe bump nothing.
  - `earn-flow.test.ts`: `ensureStats(player, r2On)` creates `player.stats = emptyStats()` only when `r2On` and `player.stats` is undefined, and never replaces an existing one; `QUEST_RELEASES(r2On)` is `{'R1'}` or `{'R1','R2'}`.
  - A `made` quest completes from `stats.made` and NOT from the inventory: `settle` with `inv: { polished_granite: 5 }` and no `stats` leaves `stone_make` open (Review Focus 1); with `stats.made = ['polished_granite']` it completes. (Plan 4's tests cover `goalMet`; add the cases here for the release pair.)
  - `earn-wiring.test.ts` (source scans of `main.ts`, only for what a unit test cannot reach): `ensureStats(player` appears after `player.earn = extras.earn;`; `QUEST_RELEASES(` replaces the constant `new Set(['R1'])`.
- [ ] **Step 2-3: Code.** `applyRemoved(player, blockIds, mustMine, start?)`: widen the `player` parameter type with `stats?: EarnStats` (`Player.stats` already exists) and put `if (player.stats !== undefined) player.stats = bumpMined(player.stats, blockIds);` BEFORE the `autoHotbar` call (the function returns early when the bar does not change). `tryPlace`, `tryPlaceShape` and `applyCraft`: the same pattern, as described above. `main.ts`: after the earn fields are assigned and the load action ran: `ensureStats(player, earnR2On)` where `const earnR2On = earnR2World(extras.mustMine, world.genVersion);`. The callers already pass `player`. Counters and `made` reach the save through `playerSave` (Plan 1). Quests: `questStep(player, QUEST_RELEASES(earnR2On))`.
- [ ] **Step 4: Run; old suites** (`tnt-tiers.test.ts:16-22` and `toys-loop.test.ts:38` wire `onBlocksRemoved` by hand and stay green). **Step 5: Mutation:** drop the `stats !== undefined` guard (count always): RED; count in the shift branch of `tryPlace`: RED; a shape counts 1: RED; move `bumpMined` after `autoHotbar`: RED; remove the `bumpCrafted` line: RED; count a quest from the inventory: RED. **Step 6: Commit.**

## Task 3: The sticker engine

**Files:** create `src/game/progress.ts`, `src/game/progress.test.ts`.

**Interfaces:**
```ts
export type ProgressState = { inv: Inventory; research: ReadonlySet<string>; tools: PlayerTools; stats?: EarnStats };
/** The sticker ids newly earned in this state, in data order. `earned` is not changed. */
export function evaluateStickers(rows: readonly EarnAchievementRow[], research: readonly EarnResearchRow[], state: ProgressState, earned: ReadonlySet<string>): string[];
/** The union: a stale list can never shrink `stickers`. Unknown ids are kept. */
export function mergeStickers(existing: readonly string[] | undefined, fresh: readonly string[]): string[];
```
Rules (the seven kinds, spec §4.4): `pickaxe`: owns that tier or higher; `branch`: every PAID card of the branch learned (cards with `needs.length > 0`; the free roots do not count; the four Wide Placing cards and siege research are not counted); `scholar`: `n` paid cards learned, or `'all'` = every paid card; `collect`: every entry's inventory key exists (a key is touched when he held it once, even when its count is back at 0; an entry that is an array accepts any of its names); `variety`: the number of earn-counted names with a key is at least `n`; `counter`: `stats[stat] >= n`; `made`: `stats.made` includes the block.

- [ ] **Step 1: Tests** (use the real rows from `achievements.earn.data.ts` and `research.earn.data.ts`): for EACH of the 7 kinds one fixture that earns it and one that is one step short (pick a real sticker per kind from the data and use its numbers); "either ore variant": the diamond sticker is earned with only `deepslate_diamond_ore` AND with only `diamond_ore` in the inventory (each variant); a first-make sticker (`first_glass`) is NOT earned by `inv.glass = 4` alone or by `stats.mined`, only by `stats.made` containing `glass` (Review Focus 1); nothing is earned at birth (`birthState()` and empty stats: `[]`) (Review Focus 3); `scholar` counts only paid cards (learning the 3 roots and 4 shape cards earns nothing); every sticker's rule is satisfiable: a loop builds the state that meets each rule (a helper `stateFor(rule)` in the test) and checks `evaluateStickers` returns that id (this proves none is unreachable: Review Focus 3; the 4 never-generated names never appear alone in a rule); `mergeStickers(['a','b'], [])` keeps both and `mergeStickers(undefined, ['x'])` is `['x']`; `evaluateStickers` returns only NEW ids (an earned id is not returned again). Gate 2 ran 17 mutants against a first test set; three survived and these tests kill them: (1) a `collect` key at count 0 still counts; (2) `variety` ignores `water`, `lava` and names that are not earn-counted; (3) a higher pickaxe tier earns the lower tier stickers (`>=`, not `===`). The `stateFor` walk proves the evaluator can award each sticker; that a real world can REACH each block is proved by `coverage.test.ts` (Plan 1).
- [ ] **Step 2-3: Write `progress.ts`** with a `switch` over the rule kind and a failing `default` (`never`). **Step 4: Run; type check. Step 5: Mutation:** `>=` to `>` in `counter`: RED; `collect` uses `every` → `some`: RED; `made` reads the inventory: RED; `scholar` counts the roots: RED. **Step 6: Commit.**
- [ ] **Step 7: Wire it.** In `main.ts` `syncHotbar` (earn R2 only): `const fresh = evaluateStickers(...)`; when `fresh.length`: `player.stickers = mergeStickers(player.stickers, fresh)`; mark dirty (with the `earnDirty` flag pattern of Plan 4); hand `fresh` to the toast queue (Task 4). Run the stickers evaluation only when the inventory, research, tools or stats object changed since the last run (compare references; spec §4.4: measured stand-in cost 154 µs). Add a source scan.

## Task 4: The toast queue

**Files:** create `src/game/sticker-toast.ts`, `src/game/sticker-toast.test.ts`; modify `src/ui/toasts.ts` (a `'sticker'` kind), `src/main.ts`.

**Interfaces:**
```ts
export type StickerToastPlan = { show: { text: string; ids: string[] } | null; queue: string[] };
/** One sticker at a time. `fresh` joins the queue. When 3 or more are waiting at once (an old world loaded, a cheat code), they merge into one text: "3 new stickers!". */
export function planStickerToast(queue: readonly string[], fresh: readonly string[], busy: boolean, label: (id: string) => string): StickerToastPlan;
```
- [ ] **Step 1: Tests.** Rule (gate 2: define the busy case): `all = [...queue, ...fresh]`; if `busy` → show nothing, `queue = all`; else if `all.length >= 3` → show ONE merged toast `<n> new stickers!` and `queue = []`; else show the first of `all` and queue the rest. Cases: 1 fresh and not busy: show "<label>!"-style text (use `Sticker: <label>`; lint it); 2 fresh: show the first, queue the second; busy with 3 fresh: nothing shown, 3 queued, and the next call when not busy merges them; 3 or more at once and not busy: one merged toast `3 new stickers!` and an empty queue (Review Focus 5); 60 at once (a cheat) still one toast; text passes `lintKidString` for a long label. The existing toast cap test (`toasts.test.ts`): a `'sticker'` toast is never evicted by a cheat toast and does not evict it (it uses its own kind; the plan must not reuse `'cheat'`, which replaces the previous toast).
- [ ] **Step 2-3:** write the plan function; add `'sticker'` to `ToastKind` and make `nextToasts` keep it (`incoming.kind !== 'cheat'` path already appends; add a test); a small sparkle class on the toast and the existing craft chime (`playCraft`) for the sound. `main.ts`: a queue state, a timer that releases the next toast after `TOAST_MS`. **Step 4-5: Mutation** (merge threshold 3 → 4: RED; reuse `'cheat'` kind: RED). **Step 6: Commit.**

## Task 5: Stickers screen and Block Book

**Files:** create `src/ui/sticker-model.ts`, `src/ui/book-model.ts`, `src/ui/sticker-screen.ts`, `src/ui/book-screen.ts` and their tests; modify `src/ui/inventory.ts` (two more tabs: `'stickers'`, `'book'` in `InventoryTab`, `enableTabs({ stickers, book })`), `src/ui/ui.css`, `src/main.ts`.

**Interfaces (pure):**
```ts
// sticker-model.ts
export type StickerCard = { id: string; label: string; line: string; icon: string; group: string; earned: boolean };
export function stickerView(rows: readonly EarnAchievementRow[], groups: readonly { id: string; label: string; icon: string; blurb: string }[], earned: ReadonlySet<string>): { total: number; earned: number; groups: { id: string; label: string; blurb: string; cards: StickerCard[] }[] };
// book-model.ts
export const BOOK_TOTAL = 376;
export type BookEntry = { name: string; label: string; id: BlockId; held: boolean };
export function bookView(blocks: readonly BlockDef[], inv: Inventory): { total: number; held: number; families: { group: string; entries: BookEntry[] }[] };
```
Book rules: the entries are the earn-counted blocks (`earnCountedNames()`), minus the four never-generated names (`EARN_NEVER_GENERATED`): 380 - 4 = 376, so 100 % is reachable; grouped by the catalog `group` in `GROUP_ORDER`, sorted as `inventoryRows` sorts (BASICS in hand order, other groups by label); `held` = the inventory has a key for the name. A block never held shows as a dark cube (CSS filter on the same atlas picture; never the name). A held block shows its picture and its label on hover.

- [ ] **Step 1: Tests.** Sticker view: 58 cards in 5 groups, `earned` counts the set, every group non-empty, a card's `line` is its rule text, unearned cards have `earned: false`. Book view: `total === BOOK_TOTAL` (376, a literal pinned against `earnCountedNames().length - 4`); none of the four never-generated names is in any family (Review Focus 6); a block with a key `0` is held (he held it once); a block with no key is not; the families follow `GROUP_ORDER` and no family is empty; every entry resolves to a block id. Fake-DOM tests for both screens: the Stickers tab shows 58 cards and the count `n / 58`; the Book shows the held count `n / 376`; both tabs are hidden until `enableTabs({ stickers: true, book: true })`; a locked card does not show its name for a book entry (a dark cube has a `title` of `''`... only held entries have a title).
- [ ] **Step 2-3: Code. Step 4-5: Mutation** (count 380 not 376: RED; show the name of a never-held block: RED; show an earned sticker as unearned: RED). **Step 6: Commit.**

## Task 6: Enable the R2 quests, persistence and the dark flag

**Files:** modify `src/game/earn-flow.ts` (R2 releases), `src/main.ts` (`enableTabs`), `src/persistence`-side tests; `docs/earn-blocks.md` (R2 section).

- [ ] **Step 1: Tests.** `QUEST_RELEASES(true)` includes `'R2'`: with R2 on, the board shows the 12 make quests and Big Dig at their places and `board` never stalls (Plan 4's stall walk with `R12`); with R2 off no `stats` key is saved and no extra tab shows (Review Focus 7): an `earn-flow` test builds a player in an earn world with `r2On: false`, runs a mine, a craft and a place through the helpers, and `playerSave` has no `stats` and no `stickers`. Persistence round trip: a player with `stats` (380 `made` names, the measured late-game size) and `stickers` (58) is under the 32 KiB cap through `playerSave` and `resolvePlayerExtras` (the byte test of Plan 1 gives the bound; assert `jsonBytes(stats) < 8000`).
- [ ] **Step 2: `main.ts`:** `inventory.enableTabs({ research, quests, stickers: earnR2On, book: earnR2On })`.
- [ ] **Step 3: Docs.** In `docs/earn-blocks.md` add "R2: counters, stickers and the Block Book (built, dark)": what it does, the flag `EARN_R2` and the dev override `minicraft:earn2`, the guardrails, and the release steps for Julien in order: (1) set `EARN_R2 = true`; (2) bump `CLIENT_VERSION` to 5 (`src/net/`), build the site; (3) curl-verify the bare URL after Cloudflare; (4) rebuild the bots (they send `CLIENT_VERSION`); (5) edit `MC_MIN_CLIENT` to 5 in the server env file and restart the server; (6) rollback order (spec §5): lower `MC_MIN_CLIENT` and restart FIRST, then restore `index.html` and purge, then roll back the code. State plainly that none of these steps is done.
- [ ] **Step 4: Commit.**

## Task 7: Week-one numbers in the play log (client and API)

**Files:** `src/persistence/play-log.ts`, `api/src/sessions.ts`, tests; `docs/play-log.md`.

Spec §7: the play-log `beat` report today records time only. R2 adds `{mined, placed, crafted, cards, stickers, pinned}` so Julien can see how Noah is doing without a new screen.

- [ ] **Step 1: Read `src/persistence/play-log.ts`, `api/src/sessions.ts`, `api/src/sessions.test.ts` and `docs/play-log.md`.** `api/src/sessions.test.ts` does not load in this environment (it imports `geo.ts`, which imports the missing package `maxmind`). Gate 2 verified a way that works without it: `api/src/handlers.test.ts` loads and passes with `createApp`, `FakeBucket` and a STUB geo function; write the new route test there (or in a new `api/src/sessions.earn.test.ts` that builds the app the same way and never imports `geo.ts`). The real steps (gate 2: the first plan omitted them): (1) add `earn` to `playEventSchema` (`api/src/sessions.ts:14`, a zod object that STRIPS unknown keys: without this the field is dropped silently); (2) add `earn` to `PlayRecord`; (3) in `writeEvent` keep the LATEST `earn` (not first-wins like `endedAt`); (4) in `src/persistence/play-log.ts` `PlayLog.report` has no access to the player: add a `getEarn?: () => EarnReport | null` dependency and wire it in `main.ts`.
- [ ] **Step 2: Tests first.** The pure validator `cleanEarnReport(x: unknown): EarnReport | null` accepts an object of the six integer fields (`mined`, `placed`, `crafted`, `cards`, `stickers` each 0 to 1e9; `pinned` is 0 or 1), drops other keys, returns null for a non-object, a negative number, a float or a string. The client builds the report from the player (`cards` = paid research learned, `stickers` = count, `pinned` = whether a pin is set) in a pure function `earnReport(player)` that returns null when R2 is off. The `beat` and `end` bodies carry `earn` only when it is not null.
- [ ] **Step 3: Code, the doc table row, mutation checks, commit.** The API deploy is NOT done here (it is part of the release steps in `docs/earn-blocks.md`: the API goes before the site).

## Task 8: Smoke

- [ ] `scripts/earn-r2-smoke.ts` (the pattern of `earn-reload-smoke.ts`; headless; free port 5190; network blocked; override keys `minicraft:earn` and `minicraft:earn2`): new world; mine 3 blocks and check `stats.mined` rises by 3; place 2 and check `placed`; craft planks (research not needed) and check `crafted` and `made`; the Pickaxe sticker toast appears after a wood pickaxe; open the Stickers tab (58 cards) and the Book tab (376); reload and check `stats`, `stickers`, `made` survive; with the R2 override OFF check that none of it exists (no `stats` key in the saved world, no extra tabs).
- [ ] Look at screenshots: the Stickers screen and the Book.

## Task 9: Phase gate

- [ ] Three vitest configs with `compare.mjs` (0 regressions, 0 new red), type check, `build:modhost`, `test:bot`, all smoke scripts, the site `vite build` (record the chunk size).
- [ ] Report to Julien (STE): what is built, that it is dark, the exact release steps and who does them, the numbers.

## Self-review

Spec §4.4: counters and the three seams (Tasks 1, 2), `evaluate` and latching (Task 3), toast queue (Task 4), Stickers and Block Book (Task 5), tracker already in Plan 4. §3: `made` and `mined` quests (Tasks 2, 6). §5: version bump documented, not done (Task 6). §7: play-log fields (Task 7, conditional on a testable API). Not here: the art (Plan 7). Known gaps: the DOM classes use fake-DOM and smoke tests; Task 7 may be deferred if the API tests cannot run here. A repair pass must be re-gated.
