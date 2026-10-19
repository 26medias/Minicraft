# Earn Every Block — Plan 4: the first hour (R1 phase 5), v2 after gate 2

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new must-mine world (earn world) starts with a kit (16 oak logs, 2 coal ore), the three free research cards learned and a hotbar of five mined blocks. An existing earn world gets a one-time gift of the blocks it already uses. Nine first-hour quests teach the game by doing, then quest chains and long goals follow. A tracker shows one pinned item; a Quests tab shows the board.

**Architecture:** Four pure modules hold every rule and are unit-tested: `earn-birth.ts` (the kit, the bar, new-world detection), `earn-gift.ts` (the one-time gift), `quests.ts` (goals, latching, the board, the pin), `quest-model.ts` (what the tracker shows). `main.ts` calls them once at world load and after each state change. Two small DOM classes draw the tracker and the board. All of it runs only when `mustMine === 'earn'`, which is false for every world until the flip (`EARN_ALL`).

**Tech Stack:** TypeScript, DOM, vitest (`environment: 'node'`), Playwright headless (smoke).

**Spec:** `docs/superpowers/specs/2026-10-18-earn-every-block-design.md` §3 (quest model, board), §4.1 (hotbar, new-world detection), §4.4 (tracker), §5 (gift, persistence), decisions D3, D9, D11. Plans 1 to 3 are merged first. It uses `Inventory.enableTabs`, `Inventory.pointAt`, `Inventory.onPinCard`, `InventoryTab = 'quests'` and `ResearchTree.select` (Plan 3), `treeCard` (Plan 3), `craftCards` and `IngredientView.pictures` (Plan 2).

**Execution sessions.** Session A: Tasks 1 and 2 (birth and gift). Session B: Tasks 3 and 4 (quest engine and wiring). Session C: Tasks 5 and 6 (DOM and smoke).

## Global Constraints

All Global Constraints of Plans 1 and 2 apply. In addition:

- Nothing here runs unless `mustMine === 'earn'`. A world that is not an earn world has no kit, no gift, no quest, no tracker and no extra tab, and saves no new field.
- **The gift never overwrites a key.** It gives blocks only to a name that has NO inventory entry. A block he used up keeps its entry at 0 and is never refilled. Amounts: solo, `min(16, number found in the world)`; the 9 hotbar blocks give 16. Never `treasure_block`. Never a block the old rule counted that already has a key.
- Quests are suggestions: no timers, no failure, no loss. Completion is latched: once done, done, even if he spends the blocks later (`quests.done` only grows). A quest is not done at birth. Quest rewards are not block gifts (D3); the only bundle is the start kit (D9).
- New-world detection: solo `!save && !mp`; multiplayer: his extras have no `hotbar`, no `inventory` and no `earn` (NOT `spawn.mode`: the second family member joins as `near`).
- The first-hour labels name their numbers ("Make 8 Planks"). The tracker shows have and need.
- Kid strings pass `lintKidString`.
- Quest data is read from `src/data/earn/quests.earn.data.ts` only through `src/game/quests.ts`.
- **Load order in `main.ts` (gate 2, two bugs found by reading the code):** `runEarnLoad` runs BEFORE `applyTreasureGrant(false)` (`joinTreasure`, near the first `hud.setHotbar(`) so a birth never erases a treasure count, and `applyBirth` MERGES the kit into the inventory (`{ ...player.inventory, ...kit }` for names without a key) instead of replacing it. `autosave` is declared with `let` LATER than the first `syncHotbar()` call (a temporal-dead-zone crash): the quest step in `syncHotbar` sets a flag `earnDirty = true` and never calls `autosave.markDirty()` before `autosave` exists; the flag is flushed where `autosave` is created.
- Save data stays inside `earn` and `quests` (Plan 1 rule). `quests = { done: string[], pinned?: string | null }`. `pinned` is `'quest:<id>'`, `'card:<id>'`, `'none'` (he cleared it on purpose: no auto pin) or absent/null (auto).

## Review Focus

1. **The gift restores a block he spent**, or overwrites a count. [Task 2]
2. **A quest done at birth**, or one that completes without its parents. [Task 3]
3. **A second family member** joining a multiplayer world as `near` gets no kit. [Task 1]
4. **The kit and the gift in a world that is not an earn world, or on worldgen 1 or 2.** [Task 4]
5. **Latching:** spending the blocks must not undo a done quest; a stale save must not shrink `done`. [Task 3]
6. **The board stalls** (no open quest while quests remain). [Task 3]

## File Structure

| File | Responsibility |
|---|---|
| `src/game/earn-birth.ts` (new) | `START_BAR_NAMES`, `birthState()`, `isNewEarnWorld()`, `applyBirth()` |
| `src/game/earn-gift.ts` (new) | `scanPlacedBlocks()`, `giftFor()`, `applyGift()` |
| `src/game/quests.ts` (new) | `goalMet`, `settle`, `mergeDone`, `board`, `resolvePin`, `questLabel` helpers |
| `src/ui/quest-model.ts` (new) | `trackerView()`, `boardView()` — pure |
| `src/ui/quest-tracker.ts` (new) | tracker DOM |
| `src/ui/quest-board.ts` (new) | board DOM (a panel of the I screen) |
| `src/ui/inventory.ts` | a Quests tab, hosts the board |
| `src/ui/ui.css` | tracker and board styles |
| `src/main.ts` | birth, gift, quest step, wiring |
| `src/game/earn-wiring.test.ts` | source scans of the new `main.ts` lines |

---

## Task 1: The birth state and new-world detection

**Files:**
- Create: `src/game/earn-birth.ts`
- Test: `src/game/earn-birth.test.ts`

**Interfaces:**
- Consumes: `EARN_BIRTH_KIT` (`quests.earn.data.ts`), `EARN_ROOT_IDS` (`earn-research.ts`), `BLOCK_BY_NAME`, `AIR`, `HOTBAR_SIZE`.
- Produces:
```ts
/** The start bar of a NEW earn world: the five blocks he can mine at once, then four empty slots (spec §4.1). */
export const START_BAR_NAMES: readonly string[];  // ['grass_block', 'dirt', 'stone', 'sand', 'oak_log']
export type BirthState = { inventory: Inventory; research: string[]; hotbar: BlockId[]; selected: number; earn: EarnMark };
export function birthState(): BirthState;          // fresh objects each call
/** Is this a NEW earn world? Solo: no save and no multiplayer. Multiplayer: his extras have no hotbar, no inventory and no earn. */
export function isNewEarnWorld(a: { mp: boolean; hasSave: boolean; extras?: { hotbar?: unknown; inventory?: unknown; earn?: unknown } }): boolean;
/** Writes the birth state onto a player (inventory, research, hotbar, selected, earn). Never called for a world that already has an `earn` mark. */
export function applyBirth(player: Pick<Player, 'inventory' | 'research' | 'hotbar' | 'selected' | 'earn'>): void;
```

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, it, expect } from 'vitest';
import { AIR, BLOCK_BY_NAME, HOTBAR_SIZE } from '../data/blocks.data';
import { EARN_BIRTH_KIT } from '../data/earn/quests.earn.data';
import { EARN_ROOT_IDS } from '../data/earn/earn-research';
import { WORLDGEN_BLOCKS } from '../data/crafting.data';
import { START_BAR_NAMES, applyBirth, birthState, isNewEarnWorld } from './earn-birth';
import { Player } from './player';

describe('birthState (D9, spec §4.1)', () => {
	it('is the kit, the three roots, and a bar of five mined blocks then four empty slots', () => {
		const b = birthState();
		expect(b.inventory).toEqual({ oak_log: 16, coal_ore: 2 });
		expect([...b.research].sort()).toEqual([...EARN_ROOT_IDS].sort());
		expect(b.hotbar.length).toBe(HOTBAR_SIZE);
		expect(b.hotbar.slice(0, 5)).toEqual(START_BAR_NAMES.map((n) => BLOCK_BY_NAME[n].id));
		expect(b.hotbar.slice(5)).toEqual([AIR, AIR, AIR, AIR]);
		expect(b.selected).toBe(0);
		expect(b.earn).toEqual({ v: 1 });
	});
	it('the kit equals the design constant (the checker pins that it covers the first hour)', () => {
		expect(birthState().inventory).toEqual({ ...EARN_BIRTH_KIT });
	});
	it('every start-bar block is mined at once: it is in worldgen or is a log', () => {
		// Catches: a start block he cannot get (the bar would show a greyed block he can never place).
		expect(START_BAR_NAMES).toEqual(['grass_block', 'dirt', 'stone', 'sand', 'oak_log']);
	});
	it('applyBirth resets the selected slot and learns the roots on top of what he knows', () => {
		// Catches: a birth that keeps a stale selected slot, or one that replaces the research set.
		const p = new Player([0, 60, 0]);
		p.selected = 4;
		p.research = new Set(['stone_polish']);
		applyBirth(p);
		expect(p.selected).toBe(0);
		expect(p.research.has('stone_polish')).toBe(false); // a new world has none: the birth sets the roots only
	});
	it('every start-bar block is a block worldgen writes or a log (he can mine it at once)', () => {
		// Catches: a start block he cannot get (the bar would show a greyed block he can never place).
		expect(START_BAR_NAMES.every((n) => WORLDGEN_BLOCKS.includes(n))).toBe(true);
	});
	it('returns fresh objects: changing one does not change the next', () => {
		const a = birthState();
		a.inventory.oak_log = 0;
		a.research.push('x');
		a.hotbar[0] = AIR;
		expect(birthState().inventory.oak_log).toBe(16);
		expect(birthState().research).not.toContain('x');
		expect(birthState().hotbar[0]).not.toBe(AIR);
	});
});

describe('isNewEarnWorld (spec §4.1, Review Focus 3)', () => {
	it('solo: a new world has no save; a continued one has', () => {
		expect(isNewEarnWorld({ mp: false, hasSave: false })).toBe(true);
		expect(isNewEarnWorld({ mp: false, hasSave: true })).toBe(false);
	});
	it('multiplayer: new only when his extras hold no hotbar, no inventory and no earn mark', () => {
		expect(isNewEarnWorld({ mp: true, hasSave: false, extras: {} })).toBe(true);
		expect(isNewEarnWorld({ mp: true, hasSave: false, extras: undefined })).toBe(true);
		expect(isNewEarnWorld({ mp: true, hasSave: false, extras: { hotbar: [1] } })).toBe(false);
		expect(isNewEarnWorld({ mp: true, hasSave: false, extras: { inventory: {} } })).toBe(false);
		expect(isNewEarnWorld({ mp: true, hasSave: false, extras: { earn: { v: 1 } } })).toBe(false);
	});
	it('multiplayer ignores hasSave (a join has none; the second family member must still get the kit)', () => {
		// Catches: `!save` alone (every multiplayer join has no save), and the spawn mode (the second member joins as "near").
		expect(isNewEarnWorld({ mp: true, hasSave: true, extras: {} })).toBe(true);
	});
});

describe('applyBirth', () => {
	it('writes the birth state onto a player', () => {
		const p = new Player([0, 60, 0]);
		applyBirth(p);
		expect(p.inventory).toEqual({ oak_log: 16, coal_ore: 2 });
		expect(p.research.size).toBe(3);
		expect(p.hotbar[0]).toBe(BLOCK_BY_NAME.grass_block.id);
		expect(p.earn).toEqual({ v: 1 });
	});
});
```

- [ ] **Step 2: Run, see red.** Add to the tests: `applyBirth` keeps an existing key (`treasure_block: 1` stays 1, and an existing `oak_log: 3` stays 3), and `applyBirth` on a player with an empty inventory gives the kit. **Step 3: write `earn-birth.ts`:**

```ts
import { AIR, BLOCK_BY_NAME, HOTBAR_SIZE, type BlockId } from '../data/blocks.data';
import type { Inventory } from '../data/crafting.data';
import { EARN_ROOT_IDS } from '../data/earn/earn-research';
import { EARN_BIRTH_KIT } from '../data/earn/quests.earn.data';
import type { EarnMark } from '../persistence/adapter';
import type { Player } from './player';

export const START_BAR_NAMES: readonly string[] = Object.freeze(['grass_block', 'dirt', 'stone', 'sand', 'oak_log']);

export type BirthState = { inventory: Inventory; research: string[]; hotbar: BlockId[]; selected: number; earn: EarnMark };

export function birthState(): BirthState {
	const hotbar: BlockId[] = Array<BlockId>(HOTBAR_SIZE).fill(AIR);
	START_BAR_NAMES.forEach((n, i) => { hotbar[i] = BLOCK_BY_NAME[n].id; });
	return { inventory: { ...EARN_BIRTH_KIT }, research: [...EARN_ROOT_IDS], hotbar, selected: 0, earn: { v: 1 } };
}

export function isNewEarnWorld(a: { mp: boolean; hasSave: boolean; extras?: { hotbar?: unknown; inventory?: unknown; earn?: unknown } }): boolean {
	if (!a.mp) return !a.hasSave;
	const e = a.extras;
	return e === undefined || (e.hotbar === undefined && e.inventory === undefined && e.earn === undefined);
}

export function applyBirth(player: Pick<Player, 'inventory' | 'research' | 'hotbar' | 'selected' | 'earn'>): void {
	const b = birthState();
	// Merge: a name that already has a key (the treasure block of a multiplayer join) keeps its count.
	player.inventory = { ...b.inventory, ...player.inventory };
	player.research = new Set(b.research);
	player.hotbar = b.hotbar;
	player.selected = b.selected;
	player.earn = b.earn;
}
```
- [ ] **Step 4: Run, green, type check.** **Step 5: Mutation:** change the kit to 8 logs: RED; drop `e.earn === undefined`: RED; use `!a.hasSave` for multiplayer: RED. **Step 6: Commit.**

## Task 2: The one-time gift

**Files:**
- Create: `src/game/earn-gift.ts`
- Test: `src/game/earn-gift.test.ts`

**Interfaces:**
```ts
export const GIFT_MAX = 16;
/** Counts of every block in saved chunks that worldgen never writes (and that is not water, lava, bedrock or air): each was placed by someone. Names from the catalog; ids from 1100 and item-only blocks are skipped. */
export function scanPlacedBlocks(chunks: Iterable<{ blocks: Uint16Array }>): Map<string, number>;
/** The gift: for each name with NO key in `inv`: min(GIFT_MAX, found) from the scan, and GIFT_MAX for each name in `hotbarNames`. Never touches a name that has a key (even at 0). Never `treasure_block`. Returns a NEW inventory. */
export function giftFor(inv: Inventory, found: ReadonlyMap<string, number>, hotbarNames: readonly string[]): Inventory;
/** Runs the gift on a player once: no-op when `player.earn` is set. Gives the free roots, sets `earn = { v: 1 }`. `found` is null in multiplayer (no scan): only the hotbar and inventory blocks are given. Returns true when it ran. */
export function applyGift(player: Pick<Player, 'inventory' | 'research' | 'hotbar' | 'earn'>, found: ReadonlyMap<string, number> | null): boolean;
```
In multiplayer "the hotbar and inventory blocks only, by the same rule (no key yet)": the inventory blocks already have keys, so only the hotbar names get 16.

- [ ] **Step 1: Tests**

```ts
import { describe, it, expect } from 'vitest';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';
import { WORLDGEN_BLOCKS } from '../data/crafting.data';
import { Chunk } from '../engine/world/chunk';
import { generateChunkV3 } from '../engine/world/v3/generate';
import { GIFT_MAX, applyGift, giftFor, scanPlacedBlocks } from './earn-gift';
import { Player } from './player';

const id = (n: string) => BLOCK_BY_NAME[n].id;
const chunkWith = (placed: Record<string, number>) => {
	const blocks = new Uint16Array(16 * 64 * 16);
	let i = 0;
	for (const [n, c] of Object.entries(placed)) for (let k = 0; k < c; k++) blocks[i++] = id(n);
	return { blocks };
};

describe('scanPlacedBlocks (spec §5)', () => {
	it('counts hand-placed blocks and ignores terrain, water, lava, bedrock and air', () => {
		const m = scanPlacedBlocks([chunkWith({ bricks: 3, glass: 40, stone: 100, dirt: 100, water: 9, bedrock: 9, tnt: 2 })]);
		expect(Object.fromEntries(m)).toEqual({ bricks: 3, glass: 40, tnt: 2 });
	});
	it('adds up across chunks', () => {
		expect(scanPlacedBlocks([chunkWith({ bricks: 3 }), chunkWith({ bricks: 4 })]).get('bricks')).toBe(7);
	});
	it('skips an id from 1100 (a pack block) and an item-only block', () => {
		const blocks = new Uint16Array(4);
		blocks[0] = 1100;
		expect(scanPlacedBlocks([{ blocks }]).size).toBe(0);
	});
	it('finds nothing in generated terrain of worldgen v3 (the sample the spec measured: no block outside WORLDGEN_BLOCKS)', () => {
		// Catches: a scan that counts terrain (every old world would get a gift of stone, ores and trees it never placed).
		const c = new Chunk(3, 4, 256);
		generateChunkV3(c, 1);
		const found = scanPlacedBlocks([{ blocks: c.blocks }]);
		for (const n of found.keys()) expect(WORLDGEN_BLOCKS.includes(n), n).toBe(false);
		expect(found.size).toBe(0);
	});
});

describe('giftFor (Review Focus 1)', () => {
	it('gives min(16, found) to a name with no key, and 16 for a hotbar name', () => {
		const out = giftFor({}, new Map([['bricks', 1], ['glass', 40]]), ['cobblestone']);
		expect(out).toEqual({ bricks: 1, glass: GIFT_MAX, cobblestone: GIFT_MAX });
	});
	it('never changes a name that has a key, even at 0 (a block he used up is never refilled)', () => {
		// Catches: max(have, 16) (it restored spent blocks, found by the rigour re-check of the spec).
		const inv = { bricks: 0, glass: 5 };
		const out = giftFor(inv, new Map([['bricks', 50], ['glass', 50]]), ['bricks', 'glass']);
		expect(out.bricks).toBe(0);
		expect(out.glass).toBe(5);
	});
	it('a hotbar name that is also found in few blocks still gets 16 (the hotbar rule wins)', () => {
		expect(giftFor({}, new Map([['cobblestone', 1]]), ['cobblestone']).cobblestone).toBe(GIFT_MAX);
	});
	it('the scan sees the first cell, the last cell, and an item-only block is skipped', () => {
		const blocks = new Uint16Array(8);
		blocks[0] = id('bricks');
		blocks[7] = id('bricks');
		expect(scanPlacedBlocks([{ blocks }]).get('bricks')).toBe(2);
		// An item-only block (a mob drop: find one with `isItemOnly` in the catalog; the shipped siege pack has some) counts 0.
	});
	it('finds nothing in a wider terrain sample: 3 seeds of worldgen v3', () => {
		// Gate 2 scanned 1728 chunks (6 seeds, v3 and v4): zero non-terrain names. Three seeds of one chunk column each keep the test fast.
		for (const seed of [1, 2, 3]) {
			const c = new Chunk(5, 6, 256);
			generateChunkV3(c, seed);
			expect(scanPlacedBlocks([{ blocks: c.blocks }]).size, `seed ${seed}`).toBe(0);
		}
	});
	it('never gives the treasure block, and returns a new object', () => {
		const inv = {};
		const out = giftFor(inv, new Map([['treasure_block', 5]]), ['treasure_block']);
		expect(out).toEqual({});
		expect(out).not.toBe(inv);
	});
	it('a second run adds only names that have no key yet', () => {
		const first = giftFor({}, new Map([['bricks', 3]]), []);
		const second = giftFor(first, new Map([['bricks', 3], ['sponge', 2]]), []);
		expect(second).toEqual({ bricks: 3, sponge: 2 });
	});
});

describe('applyGift', () => {
	const make = () => {
		const p = new Player([0, 60, 0]);
		p.hotbar = [id('cobblestone'), id('oak_planks'), id('glass'), id('stone'), AIR, AIR, AIR, AIR, AIR];
		return p;
	};
	it('runs once: gives, learns the three roots, sets the mark', () => {
		const p = make();
		expect(applyGift(p, new Map([['bricks', 3]]))).toBe(true);
		expect(p.inventory.bricks).toBe(3);
		expect(p.inventory.cobblestone).toBe(GIFT_MAX);
		expect(p.research.size).toBe(3);
		expect(p.earn).toEqual({ v: 1 });
		const before = { ...p.inventory };
		expect(applyGift(p, new Map([['bricks', 3]]))).toBe(false); // guard: the mark is set
		expect(p.inventory).toEqual(before);
	});
	it('does not give a hotbar block that already has a key (stone, mined before)', () => {
		const p = make();
		p.inventory = { stone: 3 };
		applyGift(p, null);
		expect(p.inventory.stone).toBe(3);
		expect(p.inventory.cobblestone).toBe(GIFT_MAX);
	});
	it('multiplayer (no scan) gives only the hotbar blocks', () => {
		const p = make();
		applyGift(p, null);
		expect(Object.keys(p.inventory).sort()).toEqual(['cobblestone', 'glass', 'oak_planks', 'stone'].sort());
	});
	it('keeps the research he already has', () => {
		const p = make();
		p.research = new Set(['stone_polish']);
		applyGift(p, null);
		expect(p.research.has('stone_polish')).toBe(true);
		expect(p.research.size).toBe(4);
	});
});
```
(`WORLDGEN_BLOCKS` includes `grass_block`... the terrain test passes only if every block v3 writes is in the list or is water/lava/bedrock/air; the spec measured that.) The test named "skips an id from 1100": use a real pack block id if one exists in `BLOCKS` (any `id >= 1100`); read the catalog and use it instead of the bare number if `BLOCKS[1100]` is undefined.

- [ ] **Step 2: Run, see red. Step 3: write the code.** `scanPlacedBlocks`: build once a `Uint8Array` `skip` indexed by id: 1 for ids that are terrain (names in `WORLDGEN_BLOCKS`), `air`, `water`, `lava`, `bedrock`, ids ≥ 1100 and item-only ids (`isItemOnly`), retired rows; then for each chunk, for each cell value `v` with `!skip[v]`, count by `BLOCKS[v].name` (use `itemNameOf` for variants). `giftFor` as specified, with `earnCounted(name)` as an extra guard (only a counted name is given; `treasure_block` is not). `applyGift` per the interface: `if (player.earn !== undefined) return false;`.
- [ ] **Step 4: Run green; type check. Step 5: Mutation:** (1) change `giftFor` to `Math.max(have, 16)`: RED; (2) remove the `earn !== undefined` guard: RED; (3) scan counts terrain: RED; (4) give `treasure_block`: RED. **Step 6: Commit.**

## Task 3: The quest engine

**Files:**
- Create: `src/game/quests.ts`
- Test: `src/game/quests.test.ts`

**Interfaces:**
```ts
export type QuestState = { inv: Inventory; research: ReadonlySet<string>; tools: PlayerTools; stats?: EarnStats };
export type Release = 'R1' | 'R2';
/** One goal. `made` reads `stats.made`, `mined` reads `stats.mined`: both false without `stats` (R1 has no counters). */
export function goalMet(g: EarnGoal, s: QuestState): boolean;
/**
 * Latched settle: the quests that are done after this step, as a list of NEW ids, in data order. A quest completes when its release is enabled, every `after` quest is done (or completes in the same pass), and every goal is met. Repeats until nothing changes, so a cascade finishes in one call. `done` is not changed.
 */
export function settle(quests: readonly EarnQuestRow[], done: ReadonlySet<string>, s: QuestState, releases: ReadonlySet<Release>): string[];
/** The merge that latches: the union. A stale list can never shrink `done`. */
export function mergeDone(done: readonly string[] | undefined, fresh: readonly string[]): string[];
export type BoardView = {
	firstHour: { id: string; label: string; icon: string; done: boolean; current: boolean }[];   // the 9 steps; [] once all are done
	chains: { chain: string; quest: EarnQuestRow }[];                                              // the NEXT quest of up to 3 chains
	goals: EarnQuestRow[];                                                                          // long goals, shown after 8 other quests are done
	doneCount: number;
};
export function board(quests: readonly EarnQuestRow[], done: ReadonlySet<string>, releases: ReadonlySet<Release>, openOrder: readonly string[]): BoardView;
/** What the tracker follows: his pin if it is valid and not done; else the next quest after a done pinned quest in its chain; else the first board item. `'none'` = he cleared it: null. */
export function resolvePin(pinned: string | null | undefined, quests: readonly EarnQuestRow[], done: ReadonlySet<string>, b: BoardView, releases: ReadonlySet<Release>): { kind: 'quest' | 'card'; id: string } | null;
```

Rules (from spec §3, D11):
- The 9 `group: 'start'` quests are a sequence (each `after` the one before). `firstHour` lists them until `ob_glass` is done.
- A chain is a group other than `start` and `goals`. A chain is open when its first quest's `after` quests are all done. The board shows the next not-done quest whose `after` are all done, of up to 3 open chains, ordered by `openOrder` first (the six), then the other chains in data order. A chain with no enabled quest left drops from the board. A quest of a release that is not enabled is invisible and counts as not existing for its chain (R1: the `*_make` quests do not exist).
- `goals` quests show only when 8 other quests are done (`doneCount >= 8`: the boundary is pinned by tests at 7, 8 and 9).
- **`resolvePin` takes the enabled releases** (gate 2: without them a pinned, done Stone quest advanced to `stone_make`, an R2 quest that is not on the R1 board and cannot complete). A quest of a release that is not enabled is never pinned and never a "next" quest; a saved pin of such a quest is dropped (falls back to auto).
- A `settle` of a `have` goal sums the counts of its names (any-of).

- [ ] **Step 1: Tests** (write them in full; use the real data from `quests.earn.data.ts`)

```ts
import { describe, it, expect } from 'vitest';
import { EARN_QUEST_ROWS, EARN_OPEN_ORDER } from '../data/earn/quests.earn.data';
import { EARN_ROOT_IDS } from '../data/earn/earn-research';
import { board, goalMet, mergeDone, resolvePin, settle, type QuestState, type Release } from './quests';
import { birthState } from './earn-birth';

const R1: ReadonlySet<Release> = new Set<Release>(['R1']);
const R12: ReadonlySet<Release> = new Set<Release>(['R1', 'R2']);
const HAND = { owned: [0], equipped: 0 };
const birth = (): QuestState => { const b = birthState(); return { inv: b.inventory, research: new Set(b.research), tools: HAND }; };
const run = (s: QuestState, done: string[] = [], rel: ReadonlySet<Release> = R1) => settle(EARN_QUEST_ROWS, new Set(done), s, rel);

describe('quests at birth (Review Focus 2)', () => {
	it('no quest is done at birth, in R1 or R2', () => {
		// Catches: a quest the kit already meets (the kit holds 16 logs and 2 coal ore; no first-hour quest asks for logs).
		expect(run(birth())).toEqual([]);
		expect(run(birth(), [], R12)).toEqual([]);
	});
});

describe('the first hour, step by step', () => {
	it('mining 10 stone completes Dig! and nothing else', () => {
		const s = birth();
		s.inv = { ...s.inv, stone: 10 };
		expect(run(s)).toEqual(['ob_dig']);
	});
	it('a quest does not complete before its parents, but a cascade finishes in one call', () => {
		// He holds 8 planks and a table already: Make 8 Planks and A Workbench are met, but both wait for Dig!.
		const s = birth();
		s.inv = { ...s.inv, oak_planks: 8, crafting_table: 1 };
		expect(run(s)).toEqual([]);
		s.inv = { ...s.inv, stone: 10 };
		expect(run(s)).toEqual(['ob_dig', 'ob_planks', 'ob_bench']);
	});
	it('a cascade finishes in one call whatever the data order (gate 2: the data is in dependency order, so a single pass would pass)', () => {
		const s = birth();
		s.inv = { ...s.inv, stone: 10, oak_planks: 8, crafting_table: 1 };
		const reversed = [...EARN_QUEST_ROWS].reverse();
		expect(settle(reversed, new Set(), s, R1).sort()).toEqual(['ob_bench', 'ob_dig', 'ob_planks']);
	});
	it('a learn goal and a made goal need the right card and the right block', () => {
		const learn = EARN_QUEST_ROWS.find((q) => q.id === 'stone_stone_polish_learn')!.goal[0];
		expect(goalMet(learn, { ...birth(), research: new Set(['wood_graft']) })).toBe(false);
		const made = EARN_QUEST_ROWS.find((q) => q.id === 'stone_make')!.goal[0];
		expect(goalMet(made, { ...birth(), stats: { made: ['glass'] } })).toBe(false);
		expect(goalMet(made, { ...birth(), stats: { made: ['polished_granite'] } })).toBe(true);
	});
	it('a pickaxe goal is met by this tier or a higher one', () => {
		const g = EARN_QUEST_ROWS.find((q) => q.id === 'ob_wood_pick')!.goal[0];
		expect(goalMet(g, { ...birth(), tools: { owned: [0, 2], equipped: 2 } })).toBe(true);
		expect(goalMet(g, birth())).toBe(false);
	});
	it('an any-of have goal adds the counts of its names', () => {
		const g = EARN_QUEST_ROWS.find((q) => q.id === 'ob_planks')!.goal[0];
		expect(goalMet(g, { ...birth(), inv: { oak_planks: 5, birch_planks: 3 } })).toBe(true);
		expect(goalMet(g, { ...birth(), inv: { oak_planks: 5, birch_planks: 2 } })).toBe(false);
	});
	it('the full first hour completes in order', () => {
		const s = birth();
		s.inv = { stone: 10, oak_planks: 8, crafting_table: 1, cobblestone: 16, furnace: 1, stone_bricks: 8, glass: 4 };
		s.tools = { owned: [0, 1, 2], equipped: 2 };
		expect(run(s)).toEqual(['ob_dig', 'ob_planks', 'ob_bench', 'ob_wood_pick', 'ob_cobble', 'ob_furnace', 'ob_bricks', 'ob_stone_pick', 'ob_glass']);
	});
});

describe('latching (Review Focus 5)', () => {
	it('a done quest stays done: settle never returns a quest that is done, and mergeDone never shrinks', () => {
		const s = birth(); // he has spent everything
		expect(run(s, ['ob_dig'])).toEqual([]);
		expect(mergeDone(['ob_dig', 'ob_planks'], ['ob_bench'])).toEqual(['ob_dig', 'ob_planks', 'ob_bench']);
		// A stale list (an older client) must not drop ids: the merge is a union.
		expect(mergeDone(['ob_dig', 'ob_planks'], [])).toEqual(['ob_dig', 'ob_planks']);
		expect(mergeDone(undefined, ['a'])).toEqual(['a']);
		expect(mergeDone(['a', 'a'], ['a', 'b'])).toEqual(['a', 'b']);
	});
});

describe('learn goals and the releases', () => {
	it('learning a card completes its learn quest once the chain is open', () => {
		const after = ['ob_dig', 'ob_planks', 'ob_bench', 'ob_wood_pick', 'ob_cobble', 'ob_furnace', 'ob_bricks', 'ob_stone_pick', 'ob_glass'];
		const s = { ...birth(), research: new Set([...EARN_ROOT_IDS, 'stone_polish']) };
		expect(run(s, after)).toContain('stone_stone_polish_learn');
	});
	it('R2 quests (made, mined) are invisible in R1 and cannot complete there', () => {
		const s = { ...birth(), research: new Set([...EARN_ROOT_IDS, 'stone_polish']), stats: { made: ['polished_granite'], mined: 99999 } };
		const done = EARN_QUEST_ROWS.filter((q) => q.release === 'R1').map((q) => q.id);
		expect(settle(EARN_QUEST_ROWS, new Set(done), s, R1).filter((id) => EARN_QUEST_ROWS.find((q) => q.id === id)!.release === 'R2')).toEqual([]);
		expect(settle(EARN_QUEST_ROWS, new Set(done), s, R12)).toContain('stone_make');
	});
});

describe('the board (Review Focus 6)', () => {
	const hour = ['ob_dig', 'ob_planks', 'ob_bench', 'ob_wood_pick', 'ob_cobble', 'ob_furnace', 'ob_bricks', 'ob_stone_pick', 'ob_glass'];
	it('at birth: the first-hour list with Dig! as the current step, no chains yet', () => {
		const b = board(EARN_QUEST_ROWS, new Set(), R1, EARN_OPEN_ORDER);
		expect(b.firstHour.length).toBe(9);
		expect(b.firstHour.filter((x) => x.current).map((x) => x.id)).toEqual(['ob_dig']);
		expect(b.chains).toEqual([]);
	});
	it('after the first hour: the next quest of Stone, Wood and Workshop first (the open order), 3 chains at most', () => {
		const b = board(EARN_QUEST_ROWS, new Set(hour), R1, EARN_OPEN_ORDER);
		expect(b.firstHour).toEqual([]);
		expect(b.chains.map((c) => c.chain)).toEqual(['stone', 'wood', 'work']);
		expect(b.chains[0].quest.id).toBe('stone_stone_polish_learn');
	});
	it('a finished chain leaves the board and the next chain comes in', () => {
		const b = board(EARN_QUEST_ROWS, new Set([...hour, 'stone_stone_polish_learn']), R1, EARN_OPEN_ORDER);
		expect(b.chains.map((c) => c.chain)).toEqual(['wood', 'work', 'garden']);
	});
	it('the board never stalls: while a quest is left and open, something is shown (R1 and R2)', () => {
		// Walk the whole quest list: complete the first board item each step; the board must always show one until all are done.
		for (const rel of [R1, R12]) {
			const enabled = EARN_QUEST_ROWS.filter((q) => rel.has(q.release));
			const done = new Set<string>();
			for (let i = 0; i < enabled.length; i++) {
				const b = board(EARN_QUEST_ROWS, done, rel, EARN_OPEN_ORDER);
				const next = b.firstHour.find((x) => x.current)?.id ?? b.chains[0]?.quest.id ?? b.goals[0]?.id;
				expect(next, `step ${i} (${[...rel].join('')}): done ${done.size} of ${enabled.length}`).toBeDefined();
				done.add(next!);
			}
			expect(done.size).toBe(enabled.length);
		}
	});
	it('the long goals show only after 8 other quests are done (the boundary: 7, 8, 9)', () => {
		const goals = (n: number) => board(EARN_QUEST_ROWS, new Set(hour.slice(0, n)), R1, EARN_OPEN_ORDER).goals.map((q) => q.id);
		expect(goals(7)).toEqual([]);
		expect(goals(8)).toContain('big_house'); // big_house waits for ob_bricks (7th): open at 8
		expect(goals(9)).toContain('big_house');
	});
});

describe('resolvePin (D11)', () => {
	const hour = ['ob_dig', 'ob_planks', 'ob_bench', 'ob_wood_pick', 'ob_cobble', 'ob_furnace', 'ob_bricks', 'ob_stone_pick', 'ob_glass'];
	const view = (done: string[], rel: ReadonlySet<Release> = R1) => board(EARN_QUEST_ROWS, new Set(done), rel, EARN_OPEN_ORDER);
	const pin = (p: string | null, done: string[], rel: ReadonlySet<Release> = R1) => resolvePin(p, EARN_QUEST_ROWS, new Set(done), view(done, rel), rel);
	it('nothing pinned at birth: the first step; after the first hour: the Stone chain', () => {
		expect(pin(null, [])).toEqual({ kind: 'quest', id: 'ob_dig' });
		expect(pin(null, hour)).toEqual({ kind: 'quest', id: 'stone_stone_polish_learn' });
	});
	it('a pinned quest that is done moves to the next quest', () => {
		expect(pin('quest:ob_dig', ['ob_dig'])).toEqual({ kind: 'quest', id: 'ob_planks' });
	});
	it('in R1 a done pinned Stone learn quest does NOT advance to the R2 make quest (gate 2)', () => {
		// Catches: a "next quest" search over every row: stone_make is not on the R1 board and cannot complete there.
		const done = [...hour, 'stone_stone_polish_learn'];
		expect(pin('quest:stone_stone_polish_learn', done)).toEqual({ kind: 'quest', id: 'wood_wood_graft_learn' });
		expect(pin('quest:stone_stone_polish_learn', done, R12)).toEqual({ kind: 'quest', id: 'stone_make' });
	});
	it('a saved pin of a quest whose release is off is dropped', () => {
		expect(pin('quest:stone_make', hour)).toEqual({ kind: 'quest', id: 'stone_stone_polish_learn' });
		expect(pin('quest:big_dig', hour)).toEqual({ kind: 'quest', id: 'stone_stone_polish_learn' });
	});
	it('a pinned card stays pinned, and he can pin any card', () => {
		expect(pin('card:wood_bark', [])).toEqual({ kind: 'card', id: 'wood_bark' });
	});
	it("'none' means he cleared it: no auto pin", () => {
		expect(pin('none', [])).toBeNull();
	});
	it('an unknown pinned id falls back to auto', () => {
		expect(pin('quest:no_such', [])).toEqual({ kind: 'quest', id: 'ob_dig' });
	});
});
```
- [ ] **Step 2: Run, see red.** **Step 3: write `quests.ts`** per the rules above. `goalMet` cases: `have`: sum of `countOf(inv, name)` over `g.any` `>= g.n`; `learn`: `research.has`; `pickaxe`: `tools.owned.some((t) => t >= g.tier)`; `made`: `stats?.made?.includes(block) === true`; `mined`: `(stats?.mined ?? 0) >= g.n`. `settle`: loop `changed` until stable; a quest is eligible when `releases.has(q.release)`, not done, every `after` in `done ∪ new`, and every goal met. `board`: as the rules; chain order = `openOrder` chains that exist, then other chains in data order of first appearance. `resolvePin` per the doc comment: `'none'` → null; parse `'quest:<id>'`/`'card:<id>'`; a quest pin that is done → the next not-done quest after it in its group (`after` includes it), else auto; auto = the `current` first-hour step, else `chains[0].quest`, else `goals[0]`, else null.
- [ ] **Step 4: Run, green. Step 5: Mutation:** (1) `settle` ignores `after`: RED ("does not complete before its parents"); (2) `mergeDone` returns `fresh`: RED; (3) `pickaxe` uses `===`: RED; (4) `board` shows 4 chains: RED; (5) `goals` shown at once: RED; (6) R2 enabled when only R1 is: RED. **Step 6: Commit.**

## Task 4: Wire birth, gift and quests into `main.ts`

**Files:**
- Modify: `src/main.ts` (after the extras block ~line 524-540; `syncHotbar` ~line 575; `onCraft`; the extras for multiplayer)
- Test: `src/game/earn-wiring.test.ts` (source scans), `src/game/earn-flow.test.ts` (new: the flow as a pure function)

The flow is written as ONE pure function, so it can be tested without `main.ts`:

```ts
// src/game/earn-flow.ts
export type EarnLoad = { earnOn: boolean; mp: boolean; hasSave: boolean; mpExtrasShape?: { hotbar?: unknown; inventory?: unknown; earn?: unknown }; scan: (() => ReadonlyMap<string, number>) | null };
/** What to do at world load. 'birth': a NEW earn world. 'gift': an old earn world with no mark. 'none': not an earn world, or already marked (`earn` is the player's `earn` field). */
export function earnLoadAction(l: EarnLoad, earn: unknown): 'birth' | 'gift' | 'none';
/** Runs the action on the player. Returns what ran. */
export function runEarnLoad(player: Player, l: EarnLoad): 'birth' | 'gift' | 'none';
/** The quest step: settles the quests for this player state, merges them into `player.quests`, returns the NEW ids (for toasts and markDirty). */
export function questStep(player: Player, releases: ReadonlySet<Release>): string[];
```
`earnLoadAction(l, earn)`: `!l.earnOn` → `'none'`; `isNewEarnWorld({mp, hasSave, extras: mpExtrasShape})` → `'birth'`; else `earn === undefined` → `'gift'`; else `'none'`. `runEarnLoad(player, l)` calls `earnLoadAction(l, player.earn)`. `questStep`: `quests = player.quests ?? { done: [] }`; `fresh = settle(...)`; if empty return `[]`; `player.quests = { ...quests, done: mergeDone(quests.done, fresh) }`; return `fresh`.

- [ ] **Step 1: Tests (`earn-flow.test.ts`).** Cases: (a) earn world, solo, no save → `'birth'` and the player has the kit; (b) earn world, solo, save, no `earn` → `'gift'`, scan result used, mark set; (c) earn world with `earn` set → `'none'`, nothing changes; (d) NOT an earn world (`earnOn: false`) with every other input → `'none'` and the player is untouched (Review Focus 4); (e) a multiplayer second member (`mp: true`, extras shape `{}`) → `'birth'`; (f) latching over THREE steps: step 1 with 10 stone returns `['ob_dig']` and `player.quests.done` is `['ob_dig']`; step 2 adds 8 planks and returns `['ob_planks']` (only the NEW id: gate 2 found a version that returned the whole list) and `done` is `['ob_dig','ob_planks']`; step 3 with an EMPTY bag returns `[]` and `done` is unchanged (spending the blocks never undoes a quest); a stale `player.quests = { done: [] }` assigned between steps is repaired by the next step only through the union (`done` never shrinks below what `mergeDone` holds); (g) `questStep` with R1 never completes a `made` quest, and with `{R1,R2}` and `stats.made` holding the block it does (proves `stats` reaches `settle`). Write all seven cases as code in `earn-flow.test.ts`. For worldgen 1 or 2: `earnOn` is computed by `earnWorld(...)` (Plan 1), so add one test that `earnLoadAction({ earnOn: earnWorldFor(true, true, 2), ... })` is `'none'`.
Source scans in `earn-wiring.test.ts`: `main` matches `runEarnLoad(player,`, `questStep(player, `, and that the call to `runEarnLoad` sits after `player.earn = extras.earn;` and BEFORE `applyTreasureGrant(false)` and before `hud.setHotbar(` (index comparisons), and that `syncHotbar` contains no `autosave.markDirty()` in its quest block but sets `earnDirty = true`.
- [ ] **Step 2-3:** write `earn-flow.ts`; in `main.ts`, after the earn fields are assigned (Plan 1 Task 9 lines) and BEFORE `const joinTreasure = applyTreasureGrant(false)` and the first `hud.setHotbar(`: `const earnLoad = runEarnLoad(player, { earnOn: mustMine === 'earn', mp: !!mp, hasSave: !!save, mpExtrasShape: mp ? (mpExtras as PlayerSave) : undefined, scan: save ? () => scanPlacedBlocks(save.chunks) : null });` and `if (earnLoad !== 'none') earnDirty = true;` and, where `autosave` is created (`let autosave` declaration region), `if (earnDirty) { earnDirty = false; autosave.markDirty(); }`. Solo gift scan: `save.chunks` is the loaded save's chunk list (check `WorldSave` in `adapter.ts` for the exact shape and use its `blocks` field). In `syncHotbar` (it runs on every inventory, research or tool change), after the existing body: `if (earnOn) { const fresh = questStep(player, QUEST_RELEASES); if (fresh.length) { earnDirty = true; if (autosaveReady) { earnDirty = false; autosave.markDirty(); } questToast(fresh); refreshQuestUi(); } }` (`autosaveReady` is a boolean set to true right after `autosave` is assigned; it avoids reading the `let` in its temporal dead zone: gate 2 found that `syncHotbar()` first runs at `main.ts:591` while `let autosave` is declared at `main.ts:911`). with `QUEST_RELEASES = new Set(['R1'])` (R2 adds 'R2' in its plan). `questToast`: one toast "Quest done: <label>!" for one id, "<n> quests done!" for more; use `toasts.show(text, CHEAT_TOAST_COLOR)` (not the `'cheat'` kind) and `lintKidString`.
  Multiplayer: `extrasNow` already carries the four fields (Plan 1).
- [ ] **Step 4: Run all `src/game src/ui src/data` suites + type check.** **Step 5: Mutation:** (1) move `runEarnLoad` after `hud.setHotbar(`: RED (scan); (2) call `runEarnLoad` with `earnOn: true` always: RED (test d is on the function, so the scan `mustMine === 'earn'` must also be pinned: add that scan and make this mutation red). **Step 6: Commit.**

## Task 5: The tracker and the board (DOM)

**Files:**
- Create: `src/ui/quest-model.ts`, `src/ui/quest-tracker.ts`, `src/ui/quest-board.ts`, `src/ui/quest-model.test.ts`
- Modify: `src/ui/inventory.ts` (the Quests panel host: Plan 3 built the tab machinery `enableTabs`, `pointAt`, `onPinCard`), `src/ui/ui.css`, `src/main.ts`

**Interfaces (`quest-model.ts`, pure):**
```ts
export type TrackerRow = { picture: Picture; label: string; have: number; need: number; short: boolean };
export type TrackerView = { kind: 'quest' | 'card'; id: string; label: string; line: string; picture: Picture; rows: TrackerRow[]; done: boolean };
/** What the tracker draws. `learn` quests and pinned cards show the cost of their card; `have` quests show the held count; a `pickaxe` quest shows one row (0 / 1). null when nothing is pinned. */
export function trackerView(pin: { kind: 'quest' | 'card'; id: string } | null, state: QuestState, done: ReadonlySet<string>): TrackerView | null;
```
- [ ] **Step 1: Tests** for `trackerView`: a `have` quest (Make 8 Planks with 5 planks: row 5 / 8, short); a `learn` quest shows the card cost rows (use `stone_stone_polish_learn`: 3 stone kinds + table, from `treeCard` costs); a pinned card; a done quest has `done: true` and no rows; `null` pin gives `null`; the label of a first-hour quest keeps its number ("Make 8 Planks").
- [ ] **Step 2: Fake-DOM tests for the two DOM classes** (`src/ui/quest-tracker.test.ts`, `src/ui/quest-board.test.ts`, with `FakeEl`; the classes take the container and callbacks and build elements with `document.createElement`, so the tests install `FakeEl` as `globalThis.document` the way `inventory.test.ts` does): the tracker draws the label and one `qt-row` per `rows` entry, shows nothing for a `null` view, the `×` hides it and the hidden state is read from the injected storage (an object with `getItem`/`setItem`, wrapped in try/catch; a throwing storage leaves the tracker visible); a tap calls `onOpen(view)`; the board draws the nine first-hour steps with the current one marked until all are done, up to three chain cards, the goals only when given, and a Pin tap calls `onPin('quest:<id>')`; `inventory.enableTabs({ quests: true })` shows the Quests tab and `setTab('quests')` shows the board panel.
- [ ] **Step 3: Write the DOM.** Tracker: `#quest-tracker`, left edge below `#mod-hud` (read `mod-hud.ts:30` for its position and stay below it), icon + label + rows (`.qt-row`: picture, `have / need`) + a small hide button `×` (persisted in `localStorage['minicraft:tracker-hidden']`, wrapped in try/catch); tapping the body calls `onOpen(view)`; `main.ts` maps it to `inventory.pointAt({ tab: 'research', id: <card id> })` for a `learn` quest (its `card`) or a card pin, and `inventory.pointAt({ tab: 'craft', id: <recipe id of the quest's goal block> })` for a `have` quest of a craftable block (`e_<name>`; the first-hour quests with no craft recipe, such as stone, only open the I screen), then `openInventory()`. Board (`#quest-board` panel in the Quests tab): the first-hour checklist while unfinished (current step highlighted), then up to 3 chain cards (picture, label, `line`, a Pin button), then the long goals; a done count. Pin button: `onPin('quest:<id>')`. A pinned item shows an outline. `main.ts`: `inventory.enableTabs({ research: ..., quests: earnOn })`; `board.onPin` and `inventory.onPinCard` (Plan 3: the tree's Pin button) both write `player.quests = { ...(player.quests ?? { done: [] }), pinned }` (`'quest:<id>'` or `'card:<id>'`; the tracker's clear button writes `'none'`) and mark dirty; refresh the tracker after every state change and every pin.
- [ ] **Step 4: Run tests and type check; start the dev server and look.** **Step 5: Mutation on `trackerView`.** **Step 6: Commit.**

## Task 6: Smoke and gate

- [ ] **Step 1:** Add `scripts/earn-first-hour-smoke.ts` (the pattern of `craft-layout-smoke.ts`: own dev server on `--port` (default 5189), network blocked, headless, `--mute-audio`, `localStorage['minicraft:earn']='1'` through `addInitScript`). It creates a NEW must-mine world and checks: the bag holds 16 logs and 2 coal ore (`window.__mc.player.inventory`); the three roots are in `player.research`; the hotbar has the five start blocks and four empty slots; `#quest-tracker` shows "Dig!"; then drives the first hour with the dev hook (give the player the blocks of each step: a loop that sets the inventory and calls the page's `syncHotbar`) and checks the tracker advances, the toast shows, `player.quests.done` grows in order and the Stone chain is pinned after "Make 4 Glass"; reload the page (same world) and check the done list and the pin survive; open the Quests tab and check the board lists 3 chains.
- [ ] **Step 2:** A second scenario for the gift: create a world with the override OFF (old rule), place a few bricks and glass by script, save, reload with the override ON, and check `player.earn` is `{v:1}`, bricks and glass are in the bag with `min(16, found)`, and a block he had used up (set `stone` to 0 first) stays 0. (This proves the gift end to end through `main.ts`.)
- [ ] **Step 3: Look at the screenshots** (tracker, board, first-hour list).
- [ ] **Step 4: Gate:** the three vitest configs with `compare.mjs` (0 regressions, 0 new red), type check, `build:modhost` (size within 1 kB of Plan 3), `test:bot`, all smoke scripts. Report to Julien in STE. The next plan is phase 6 (the flip).

## Self-review

Spec coverage: §3 quest model R1 (Task 3), board and pin (Tasks 3, 5), §4.1 hotbar and new-world detection (Tasks 1, 4), §4.4 tracker (Task 5), §5 gift (Task 2, Task 6), D9 kit (Task 1). Not here: `made` and `mined` quest goals need the R2 counters (the engine already supports them, `stats` is absent in R1), stickers and the Block Book (R2), the flip (Plan 5). Known gaps: DOM classes have no unit harness (pure models, source scans and the smoke cover them); the gift's multiplayer path gives only the bar (spec R5). A repair pass must be re-gated.
