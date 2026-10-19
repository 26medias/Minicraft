# Earn Every Block — design

Status: DRAFT for gate 1 (four-lens review). Nothing is built. Branch `earn-blocks`.
Author: Claude, for Julien. Date: 2026-10-18.

Reviewable proposal pages (private artifacts, made from the draft data in `docs/superpowers/specs/earn-blocks-draft/`):
overview `claude.ai/artifact/P2MS8ikC7LQJFd3wXkeppw`, research tree `.../CPegEiAQFZaThSFS3YgKSU`,
recipes `.../QsnBw8GC1NncWbxvj6jAJ9`, stickers and quests `.../Gvv7Y8hz2rdPTqTQfwsUxo`.

## 1. Goal

In a "Must mine blocks to build" world, a block can be placed only if the player earned it: by mining it, by crafting it, or by a research that unlocks the recipe.
Today this holds for 67 of 381 placeable blocks. The other 314 are free by design (`docs/crafting.md`, pinned by `inventory.test.ts`:
"non-counted blocks are always placeable"). Julien (2026-10-18): that is a gap. "If the code does not do that yet, it should."

The kid (7 years old) plays these worlds. The change must stay fun for him: icon-first screens, quiet rewards, nothing that can be lost.

### Decisions by Julien (2026-10-18)

| # | Decision | Answer |
|---|---|---|
| D1 | Scope | Earn all 314 free blocks |
| D2 | Old must-mine worlds | The rule applies, with a one-time gift |
| D3 | Quest rewards | No block gifts, except one small first-hour bundle |
| D4 | Block Book (silhouette page of all blocks) | Yes |
| D5 | CLAUDE.md non-goals | Replace "Achievements, quests" and "Do not add other core research" (done in this spec's commit) |
| D6 | Study blocks | Julien had no preference. Kept for now. Each research card drops it with one line. Re-check after watching Noah. |
| D7 | Achievements and quests | Allowed. Julien asked for achievements for research, mining and crafting, and for quests. |
| D8 | Art | Generated art (OpenAI `gpt-image-2.5-flare`) for 58 stickers and 58 research cards |

### Non-goals (still)

Survival, combat, health, hunger, leaderboards, streaks, daily rewards, timers, losing progress, random loot, any currency that buys blocks.
Multiplayer stays a private two-family feature. No new server rules.

## 2. The rule

- **Counted blocks** (need a count to place in a must-mine world): every block with `retired === false` except `air`, `water`, `lava`, `bedrock`, `treasure_block` (it keeps its own rule, `docs/kingdoms.md`), and `itemOnly` pack blocks (never placed).
  Implementation: one rule function replaces the list in `inventory.ts` `CORE_COUNTED`. A constant `EARN_ALL` can switch it, so content can land before the rule flips (section 9).
- Unlimited worlds (checkbox off) do not change: every block stays free.
- **Stickers, quests and the Block Book exist only in must-mine worlds.** Reason: in an unlimited world he can place any block without holding it, so "hold every wool" cannot mean anything there (verified: a free place writes no inventory key, `inventory.ts:91-96`).
- Every counted block must have a source: it is mined (a worldgen block), or it has a main recipe. A unit test proves this for the whole catalog (section 8).

## 3. Content (data)

All numbers below come from the draft generator and checker in `earn-blocks-draft/` (recipes.mjs, research.mjs, achievements.mjs, quests.mjs, build.mjs).
They become TypeScript data under `src/data/earn/` and the checker becomes unit tests with seeded-fault tests.

| Data | Count | Notes |
|---|---|---|
| Recipes | 322 (314 main, 8 backups for biome-only blocks) | Output 1 to 8 blocks. Median 1.5 mined blocks per block made. Longest chain 6 steps. |
| Start recipes | 10 | cobblestone, five planks, crafting table, furnace, glass, lamp |
| Research cards | 54 new + 4 existing | 11 branches. 3 start learned (Stone Cutting, Axe Work, Workshop Tools): 27 recipes known at the start. |
| Stickers (achievements) | 58 | 5 groups. 9 need three new counters. |
| Quests | 54 | 10-step first hour, then one chain per branch. |
| Art | 116 images | 58 stickers, 58 research emblems. 1024 px originals, ship about 128 px WebP. |

Design rules (the checker enforces the first four):
1. Every one of the 314 blocks has exactly one main recipe.
2. A recipe works for a player who has only its own research and the research before it.
3. A research cost can be paid with the research before it. A study block never comes from the research that needs it.
4. No cycles in recipes, research or quests. A quest never asks for a block before its research is learned.
5. Research costs ask for 3 to 5 kinds of block in small counts. Area pickaxes break 9 to 125 blocks per swing (`docs/crafting.md`, `tools.ts:100-106`), so bulk of one common block is free after the iron pickaxe.
6. Wood recipes accept any log. Pigments accept several common blocks. Logs are scarce in worldgen (about 1 to 3 per chunk, 3 seeds × 576 chunks sampled).
7. One constant, `RESEARCH_COST_SCALE`, scales every research cost, so Julien can tune after watching Noah.

New research ids go into `CORE_RESEARCH` (`src/data/research.data.ts`). Reason (verified, `research.ts:50-56`): any research id not in `CORE_RESEARCH_IDS` counts as "pack research" and would confuse the siege hints; the mod-up state frame (1 KiB cap, `mods.go:118`) filters core ids out.

## 4. Engine changes

### 4.1 Counting
- New rule from section 2. `needsCount`, `canPlace`, `isCounted` read it. `isCoreCounted` (pack recipe check) follows it.
- `onPlaced` writes an inventory key only for counted blocks (`inventory.ts:91-96`). Under the new rule that means every placed block in a must-mine world writes a key. Good: "held once" becomes true for placed and crafted blocks.
- **Hotbar.** The default bar is ids 1 to 9 (`blocks.base.data.ts:127`). Four of them (cobblestone, oak planks, glass, white wool) are free today and would be unplaceable at 0. For NEW must-mine worlds the start bar is the five mined blocks (grass, dirt, stone, sand, oak log) and four empty slots. Old saves keep their bar. `autoHotbar` already fills untouched slots first (`inventory.ts:125`).
- **Water and lava** stay free. Obsidian made by water meeting lava is mined for +1: accepted (it needs lava).
- **Block Bomb** builds a glass dome (hundreds of blocks) with no count, and mining those blocks gives +1 glass each (`loop.ts:1293`, `blast-shapes.ts:218`). Under the new rule this is a glass faucet for 2 TNT and 8 sand. Open question for gate 1: leave it (it is a toy, and fun) or give dome blocks no count when mined.

### 4.2 Craft screen at scale
The screen is DOM (`ui/inventory.ts`), tabs are a no-wrap flex row, the card grid is 5 columns, and only pack tabs scroll (`inventory.ts:419-421`). The 10-card limit is a convention only.
- Tabs: Pickaxes, Boom, Toys, Build, then one tab per branch that has block recipes (Wood, Stone, Colors, Ice and Glass, Metal, Nether, End, Light, Garden, Ocean, Workshop). About 15 tabs, about 840 px, fits at 1280 px.
- All tabs scroll. Re-rendering rebuilds every card on each count change; with 100 cards it needs a smaller update (only changed cards).
- **Locked cards** show a dark silhouette of the output block (CSS `filter: brightness(0)` on the atlas picture, `inventory.ts:265-274`) and the research icon. Update `craft-model.test.ts:256,278`.
- **Make 1 / Make max** on every block card. Needs a `qty` argument in `craft()` and `applyCraft` and a `maxQty` field on `CraftCardView`. Pickaxe and research outputs stay at 1. The multiplayer craft report sends only the recipe id (`main.ts:694`): NOT TRACED how the server accounts for a quantity. Keep one report per craft click, with the id only.
- A search box on the Craft tabs is not planned (a 7-year-old cannot spell). Pictures and tabs carry the load.

### 4.3 Research tree screen
A new view inside the I screen, SVG or DOM, with the drag code pattern of the world map (`world-map.ts:269-295`). 58 nodes, 12 lanes (see the proposal page). Node = emblem, name, cost chips. A learnable card glows. Click selects and shows cost, parents and unlocks. The Research tab today is a card list; the tree replaces it for core research. Pack research (siege) keeps its card tab.

### 4.4 Progress model (stickers, quests, Block Book)
- `src/game/progress.ts`, a pure function `evaluate(state) -> { stickers: string[], quests: string[], book: string[] }` over `{ inventory, research, tools, stats, earned stickers, done quests, mustMine }`. It returns only NEW ids. Everything is latched.
- It runs from `syncHotbar` (`main.ts:575`), the existing funnel for place, craft, cheat, give and treasure. Cost is small (about 13 µs for 421 keys and 200 goals in a synthetic probe; NOT measured with the real function). Run only when the inventory, research or stats object changed (compare references).
- **Counters** `stats.{mined, placed, crafted}`, summed into one small object:
  - mined: in `countRemoved` (`main.ts:1197`), `+ids.length`. It is the one funnel for single mine, area mine and blasts. Shift-replace is correctly excluded.
  - placed: at `placed.ok` (`main.ts:1874`), `+1`, or `+placed` for a placing shape. Not in `onPlaced`: it ignores free blocks and shapes use `onPlacedMany`.
  - crafted: in the `out.ok` branch of `onCraft` (`main.ts:693`). A research card does not count as a craft.
  - Remote edits never reach a count (verified path `mp-sync.ts:162` to `loop.ts:961-981`), so another player's TNT does not add to mine.
- **Toast queue.** Toasts are a stack with no queue (`toasts.ts`, 6 s). Add a small queue for stickers: one at a time, 2.5 s apart, a sparkle and a chime. Kind `cheat` replaces the previous toast, so do not reuse it.
- **Quest tracker.** One pinned quest, chosen by him. Left edge below `#mod-hud` is free (`mod-hud.ts:30`). It can be hidden. A finished quest shows a check and offers the next one.
- **Stickers screen and Block Book** are tabs of the I screen. The Block Book groups the 381 blocks by family and shows a dark cube silhouette for blocks never held.
- Sticker and quest rules (kinds): pickaxe tier owned; every card of a branch learned; N cards learned; every block of a set held once; N different blocks held; a counter reached; hold at least n of a block now (quests only); learn a card.

## 5. Persistence and multiplayer (the hard part)

Facts (file:line from the tracing agents; items marked ✓ I checked myself):
- ✓ The cloud API strips unknown keys of `player` silently and answers 200 (`api/src/schema.ts:77-92`, non-strict object). A probe by the agent showed `stats`, `stickers`, `quests` sent in and not returned.
- ✓ The v3 save is `.strict()` at the top level (`schema.ts:150`): a new top-level key is rejected with 400. So all new data goes INSIDE `player`.
- The client writes top-level fields by an explicit list (`localStorage.ts:174-185`, `cloud.ts:161-178`), and `player` whole.
- `keepStoredExtras` (`api/src/handlers.ts:444-470`) needs a carry-over rule for each new field, or an older client saves over it.
- `dual.ts:59-74` `samePlayerAndMode` ignores new fields: same chunks with changed stats can lose to the cloud copy. It needs the new fields in the compare.
- Multiplayer: the server stores `extras` as raw JSON, cap 256 KiB, over-size is ignored silently (`proto.go:20`, `world.go:538`). `extrasNow` is a whitelist (`main.ts:907-915`) and must add each field. Our extra size is about 3.5 KB (arithmetic, not measured).
- Multiplayer extras are replaced whole (`world.go:539`). A stale client (`CLIENT_VERSION` 4) would wipe the new fields. Only a bump to `CLIENT_VERSION` 5 and `MC_MIN_CLIENT` 5 prevents it. **Decision for Julien at rollout** (he merges and deploys; CLAUDE.md says `CLIENT_VERSION` is 4 and `MC_MIN_CLIENT` stays 3).

Design:
- New `player` fields (all optional): `stats`, `stickers`, `quests {done, pinned}`, `earn {v: 1}`. `earn.v` is the migration flag (no save version field exists today).
- **API first.** Add the fields to the `player` schema and to `keepStoredExtras`, deploy the API (`./deploy.sh`, pre-authorised for the API only), THEN the site (by hand, Julien). Otherwise the cloud strips the flag and a cloud copy adopted at `dual.ts:293` can grant the gift twice.
- **One-time gift** for existing must-mine worlds: at world start, in `main.ts` after `resolvePlayerExtras` (`main.ts:517-530`), guarded by `mustMine && !earn`. Then set `earn.v = 1`.
  - Solo: scan the saved chunks for block names that worldgen never writes (`WORLDGEN_BLOCKS`, pinned by the seed-1 sample test, plus water, lava, bedrock). Such a block was placed by someone. Give 16 of each distinct block, plus the 9 blocks on the hotbar.
  - Multiplayer: the client does not hold all chunks. Give only the hotbar blocks and the blocks in the inventory. NOT TRACED: counting placed blocks cleanly. Gate 1 should test the scan idea.
  - The gift never runs twice: it is guarded by `earn.v`, which rides in `player`/extras.
- Old worlds get fewer stickers at first, because the game kept no record of what he held before. Stickers award retroactively only from state that exists.

## 6. Assets and credits

- 116 images go through Vite as hashed assets (`import.meta.glob(... ?url)`, the pattern of skins and sounds). No size budget exists today (`dist/assets` is 12 MB). Ship about 128 px WebP, about 10 KB each. Do not commit the 1024 px originals (67 MB).
- Add `docs/ai-art.md` that records model, prompts, date and file list (the pattern of `SOURCES.md` for sound). The block textures stay CC BY-SA and are listed in `CREDITS.md`. The legal question for generated images is Julien's.
- The Block Book uses the existing block textures (the atlas has 536 of 1024 cells used).

## 7. Documentation

Update `docs/crafting.md`, `docs/inventory.md`, `docs/multiplayer.md` (new extras fields), `docs/protocol.md` (extras fields, version decision), `README.md`, and add `docs/earn-blocks.md` (the rule, the data files, how to add a recipe, a research, a sticker, a quest). `crafting-docs.test.ts` pins parts of the docs.

## 8. Tests (every new test must be able to go red)

Baseline today (agent run, unmodified): root 4263 tests: 4259 pass, 3 skipped, 1 fails; two other root files fail. The failures are not ours:
`api/src/sessions.test.ts` (missing package `maxmind`), `mods/siege/siege.sim.test.ts:736` (a wall-time test, 8.77 ms vs 8 ms, passes alone). `npm run smoke:crafting` already fails: "three craft tabs in order" expects 3 tabs, finds 6.

Tests that WILL go red under the new rule, and are updated on purpose (agent mutation run):
`inventory.test.ts:16,41,72,117,128,133`; `counted.test.ts:13`; `place.test.ts:58`; `craft-model.test.ts:47,73`; `craft-apply.test.ts:36,46`; `base-items.test.ts:65,79,104,127`; `craft.pack-off.test.ts`; `recipes.nopack.test.ts`; `crafting.nopack.test.ts`; `craft.nopack.test.ts` (2); `parity.shipped.test.ts` (2). The golden file `src/mods/nopack.golden.json` pins 66 counted names and 17 recipes and must be regenerated on purpose.

New tests (pattern: run the mutant, keep a hand-typed witness set, "catches X" comments):
1. **Coverage.** Every counted block has a main recipe or is mined. Witness: a hand-typed list of 20 blocks across all groups. Mutant: delete one recipe, the test must go red.
2. **Graph.** No cycles; every recipe works with its own ancestors; every research cost works with its ancestors; study blocks come from earlier research. Mutants: the five seeded faults from the draft checker (missing recipe, loom needing wool, cycle, late-research cost, bad research id).
3. **Quests.** Order and cycle checks. Mutants: a chain starting before its research, a cycle.
4. **Stickers.** Each rule kind has a fixture that earns it, and a fixture one step short that does not. Latching: spend the blocks, the sticker stays.
5. **Counters.** A test that wires the REAL `countRemoved`, not a hand-wired `onBlocksRemoved` (`tnt-tiers.test.ts:16-22` and `toys-loop.test.ts:38` stay green if `main.ts` is not wired). Shape place counts N. Remote edit counts 0. Shift-replace mines 0.
6. **Persistence.** API round trip keeps `player.stats/stickers/quests/earn`; `keepStoredExtras` carries them over from an old client; `samePlayerAndMode` sees them; MP `cleanExtras` and `extrasNow` keep them. Mutant: remove one field from the schema.
7. **Gift.** Runs once; does not run in unlimited worlds; does not run when `earn.v` is set; scan finds a placed brick and ignores terrain.
8. **UI view-models.** Locked card shows a silhouette; Make max equals the min of floor(have/need); tab count; tree layout has no node overlap.
9. Update `smoke:crafting` for the new tabs and scrolling. Run headless with `--mute-audio` on a free port, never 5173.

## 9. Phases (for the plan; each phase merges green)

1. Data: recipes, research, achievements, quests, art manifest, and the data tests. Rule off (`EARN_ALL = false`).
2. Craft screen at scale: scrolling tabs, silhouettes, Make max, partial rebuild.
3. Research tree screen.
4. Counters, `evaluate`, toast queue, Stickers screen, Block Book.
5. Quests, tracker, first-hour bundle.
6. Persistence: API schema, `keepStoredExtras`, `dual.ts`, `extrasNow`, gift and `earn.v`. Deploy order notes.
7. Flip `EARN_ALL = true`, update the tests listed in section 8, update new-world hotbar, docs, CLAUDE.md.
8. Art: 116 images, `docs/ai-art.md`, credits.

Rollout is Julien's: API deploy is pre-authorised; the site, the server version bump and any live-server step are not. No live data is touched by tests.

## 10. Risks and open questions for gate 1

- R1 Pace is unmeasured. Costs are reasoned from block counts. A time simulation was tried and thrown away (wrong for surface blocks). `RESEARCH_COST_SCALE` is the knob. Target, unchecked: each of the first three paid cards takes about 10 minutes.
- R2 Complexity for a 7-year-old: 58 cards, 322 recipes, stickers, quests, a book. Mitigation: icon-first screens, quests as the tutorial, branches can merge (Garden, Ocean, End), study blocks can go.
- R3 Block Bomb glass faucet (section 4.1).
- R4 Stale clients wipe the new extras unless the version bumps (section 5).
- R5 Gift in multiplayer is weak (hotbar and inventory only).
- R6 `evaluate` cost is estimated from a probe, not measured with the real function.
- R7 Many toasts at once on first load of an old world. The queue and a cap (for example, "3 new stickers") handle it.
- R8 Atlas has room (536 of 1024 cells) but NOT TRACED: whether any of the 322 outputs is missing from the catalog or atlas.
- R9 The build bots are not affected (they place with `free: true`, `bots/src/builder/builder.ts:71`). The brain bot keeps its own inventory and gains counts only for `WORLDGEN_BLOCKS`. Not affected unless those exports change.
- NOT TRACED: bots' own tests; multiplayer craft accounting; cheat codes in multiplayer; localStorage quota in a real browser; `docs/persistence.md`; git history of past `CLIENT_VERSION` bumps.
