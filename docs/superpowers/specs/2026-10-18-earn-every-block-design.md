# Earn Every Block — design (v4, after three review rounds)

Status: v4. Nothing is built. Branch `earn-blocks`. Author: Claude, for Julien. Date: 2026-10-18 (v3 and v4: 2026-10-19).

v1 was reviewed by four lenses (rigour, engine, order of work, the kid and the maintainer). v2 repaired that. The same four lenses re-checked the repair and found new problems that the repair had caused (round 2). v3 repaired those, and a narrow third check (rigour and engine) found a few more (round 3). v4 repairs those. Section 11 lists all three rounds. Each round found fewer and smaller problems, and the last round's findings were mostly gaps in the checker and in the text, not in the design.
Proposal pages (private artifacts, made from the design source in `earn-blocks-draft/`): overview `claude.ai/artifact/P2MS8ikC7LQJFd3wXkeppw`, research tree `.../CPegEiAQFZaThSFS3YgKSU`, recipes `.../QsnBw8GC1NncWbxvj6jAJ9`, stickers and quests `.../Gvv7Y8hz2rdPTqTQfwsUxo`.

## 1. Goal

In a "Must mine blocks to build" world, a block can be placed only if the player earned it: by mining it, by crafting it, or by a research that unlocks the recipe.
Today this holds for 66 of 380 placeable core blocks. The other 314 are free by design (`docs/crafting.md`, pinned by `inventory.test.ts`).
Julien (2026-10-18): that is a gap. "If the code does not do that yet, it should."

The kid (7 years old) plays these worlds. The change must stay fun for him: icon-first screens, quiet rewards, nothing that can be lost.

### Decisions by Julien (2026-10-18)

| # | Decision | Answer |
|---|---|---|
| D1 | Scope | Earn all 314 free blocks |
| D2 | Old must-mine worlds | The rule applies, with a one-time gift |
| D3 | Quest rewards | No block gifts, except one small first-hour bundle (D9) |
| D4 | Block Book (silhouette page of all blocks) | Yes |
| D5 | CLAUDE.md non-goals | Replaced (done in the v1 commit) |
| D6 | Study blocks | No preference. Kept for now. A card drops its study block with one line. Re-check after watching Noah. |
| D7 | Achievements and quests | Allowed, for research, mining and crafting |
| D8 | Art | Generated (OpenAI `gpt-image-2.5-flare`): 58 stickers, 58 research cards |

Defaults chosen by Claude after review (Julien can object):

| # | Default |
|---|---|
| D9 | The first-hour bundle is a start kit in a NEW must-mine world: **16 oak logs and 2 coal ore**. The first hour needs 14 logs (planks 2, wood pickaxe 8, stone pickaxe 4). A tree is 9 to 49 blocks away on 8 sampled seeds. |
| D10 | The earn rule applies only to worlds made with worldgen 3 or newer. Worldgen 1 and 2 write only grass, dirt, stone, sand, water and bedrock (verified for generators v1 to v4, by two reviewers): no logs, no coal, so planks would be impossible. Julien: do any such must-mine worlds exist? |
| D11 | The tracker pins any research card or any quest, chosen by him. After the first hour the Stone chain is pinned for him. The board shows 3 open quests (section 3). Hiding the tracker persists. |

### Non-goals (still)

Survival, combat, health, hunger, leaderboards, streaks, daily rewards, timers, losing progress, random loot, any currency that buys blocks.
Multiplayer stays a private two-family feature. No new server rules.

## 2. The rule

- **One predicate.** `earnWorld(mustMine, genVersion)` is true for a must-mine world made with worldgen 3 or newer. The rule, the gift, the start kit, the branch tabs, the counters, the stickers and the quests all use it. Nothing else decides "is this an earn world".
- **Counted block** in an earn world: a core catalog block (`id < 1100`) that is not a pack variant row, not `retired`, not `itemOnly`, and not `air`, `water`, `lava`, `bedrock` or `treasure_block` (which keeps its own rule, `docs/kingdoms.md`). This is 380 blocks (engine reviewer: 385 core rows, 36 siege rows of which 29 are variants and 2 are `itemOnly`).
  Do NOT use "every row with `retired === false`": it would count the 29 variant rows and break `isCoreCounted('probe_shooter') === false` (`inventory.test.ts:26`).
  **The counted set is built from the catalog only.** `inventory.ts` never imports earn data (it is on the mod-host and bot SDK allow-list). The 66 blocks counted today are a subset of the 380.
- **How the world reaches the rule (prototyped by the engine reviewer, tsc clean, 1410 tests green, `build:modhost` green).** Keep the parameter name `mustMine` (a test matches that source text, `mp-treasure.test.ts:261`) and widen its type: `type CountMode = boolean | 'earn'`, in `inventory.ts`, `craft-apply`, `place`, `place-shape`, `treasure-grant`, `craft-model` and `InventoryState`. A leaf `isCountedIn(name, mode)` replaces the module-level `isCounted` in `autoHotbar`. In `main.ts` split two names: `mustMineSaved = extras.mustMine` (a boolean, for AutoSave at `main.ts:925`) and `mustMine: CountMode`. `tsc` fails at every site that is missed. About 14 call sites change (`place.ts:29,36,40,57`, `place-shape.ts:20,29`, `craft-apply.ts:20`, `craft-model.ts:226-237`, `main.ts:990`).
- **Generator version** is at hand at that moment: `World.genVersion` (`world.ts:24`, built before `main.ts:518`). Solo save field `genVersion`, `1` for older saves (`localStorage.ts:88,96`); cloud `cloud.ts:100-106`, default 1; multiplayer `welcome.world.gen` (`main.ts:404`).
- Unlimited worlds (checkbox off) do not change: every block stays free, and branch tabs, stickers, quests and the Block Book do not show there. Reason: with all blocks free he can place any block without holding it, so "hold every wool" means nothing (a free place writes no key, `inventory.ts:91-96`).
- Worlds made with worldgen 1 or 2 keep the old rule (D10).
- **Mined means really written by worldgen.** `WORLDGEN_BLOCKS` lists four names that worldgen never writes: `redstone_ore`, `diamond_ore`, `deepslate_coal_ore`, `deepslate_emerald_ore` (measured: 3 seeds × 576 chunks; the rigour reviewer found the same with 5 seeds × 256 chunks). They stay unobtainable and are hidden from the Block Book. The list is PINNED: if worldgen starts to write one, or stops writing another, a test fails and a person decides. Stickers and quests name an ore as "either variant".
- Every other counted block has a source: it is mined, or it has a main recipe. A test proves this over the whole catalog (section 8).

## 3. Content (data)

All numbers come from the design source in `earn-blocks-draft/` (recipes.mjs, research.mjs, achievements.mjs, quests.mjs, build.mjs, mutants.mjs, data/). It becomes TypeScript under `src/data/earn/`. The checker becomes unit tests, and the mutation runner becomes test cases.

| Data | Count | Notes |
|---|---|---|
| Recipes | 322 (314 main, 8 backups for biome-only blocks) | Output 1 to 8 blocks. Median 1.5 mined blocks per block made. Longest chain 6. |
| Start recipes | 10 | cobblestone, five planks, crafting table, furnace, glass, lamp |
| Research cards | 54 new + 4 existing. 51 of the new cards cost something. | 11 branches. 3 start learned (Stone Cutting, Axe Work, Workshop Tools): 27 recipes known at the start. The three are pinned by a test. |
| Stickers (achievements) | 58 | 5 groups. 9 need three new counters, 4 need the crafted list. Research stickers count the 51 paid cards only (not the 4 shape cards, not siege research). |
| Quests | 38 | 9-step first hour, then learn and make chains (27), 2 long goals. |
| Art | 116 images | 58 stickers, 58 research emblems. 1024 px originals; ship about 128 px WebP. |

Design rules (the checker enforces them, with the shape checks of section 8):
1. Every one of the 314 blocks has exactly one main recipe.
2. A recipe works for a player who has only its own research and the research before it.
3. A research cost can be paid with the research before it. A study block never comes from the research that needs it.
4. No cycles in recipes, research or quests. A backup recipe for a mined block never needs that block back, through any option of any need (a free copy loop). A quest never asks for a block before its research. No quest is done at birth.
5. Research costs ask for a few kinds of block in small counts: 45 of the 51 paid cards ask for 3 to 5 kinds of block (32 if the study block is not counted; only 17 if only mined kinds count). 30 cards ask for at least one crafted block that is not a study block (a block from an earlier card). 12 cards ask for 16 or more of one block. Area pickaxes break 9 to 125 blocks per swing (`crafting.data.ts:64-71`; `tools.ts:100-106` is the speed formula), so bulk of one common block is free after the iron pickaxe.
6. Wood recipes accept any log. "Red" accepts granite (common) first, then red terracotta, redstone ore, red sand. "Yellow" accepts sand first. Logs are scarce in worldgen (1 to 3 per chunk on average). A cost chip shows up to 3 accepted blocks, never only the rare one.
7. One constant, `RESEARCH_COST_SCALE`, scales every research cost. Julien can override it from `localStorage` for tests. Tuning for Noah needs a build and a deploy by hand. Target, not checked: each of the first three paid cards takes about 10 minutes.
8. Names are plain and do not promise what a block does not do. "Shiny Stone", "New Trees", "Green Copper", "Red Bricks", "Gadget Blocks", "Lodestone", "Odd Sand", "The End". Lodestone, jukebox and note block do nothing in this engine.

**Research ids and the flag (changed after review round 2).** The 54 new cards live in `EARN_RESEARCH`, not in `CORE_RESEARCH`, until the flip. Reason: `CORE_RESEARCH_RECIPES` is appended to every world's recipes (`main.ts:570`) and its tab is the fixed `BUILD_TAB` (`research.data.ts:23`, `research.ts:24`). With the cards in `CORE_RESEARCH`, all 54 would show in every world with the flag off (the order reviewer ran it: `shapes.test` and `craft-model.test` went red). The earn ids join `CORE_RESEARCH_IDS` at once (ids only, no cards): then `ownsPackResearch` stays right and the mod-up state frame (1 KiB cap, `server/internal/proto/mods.go:118`) filters them (`mp-link.ts:413`). A prototype with 54 ids added and no cards changed no test result, and an id with no card is harmless in a save (`player-extras.ts:25-33`).
**`researchDef` must also search `EARN_RESEARCH`** (`research.ts:28-35` searches only `CORE_RESEARCH` and the packs; the engine reviewer's prototype returned `undefined` and the toast read "You learned earn_01!"; `craft-model.ts:72-76,123-124` would give a blank lock icon and tab `''`; `tsc` does not catch this). `ResearchDef` has no branch field (`mods/types.ts:29`): the earn row type has an optional `branch`, and `researchTabOf` (`research.ts:20`) returns the branch tab for it. `check.ts:69` `coreRecipeIds` includes the earn research ids AND the `EARN_RECIPES` ids (a pack craft mark with an earn id would otherwise be dropped by `mp-link.ts:413`).
The 3 free root cards are written into `player.research` when a world is born or gifted.

**Recipes and the flag.** The 322 recipes live in `EARN_RECIPES`, not in `RECIPES` (`inventory.ts:15-20` builds the old counted set from `RECIPES`; the bots' landscaper reads `RECIPES` at `bots/src/landscaper/craft.ts:11`; `nopack.golden.json` pins the 17 core recipes). The Craft screen composes core recipes plus earn recipes plus earn research cards when `earnWorld` is true.

**Quest model.**
- Kinds: `have` (cheap blocks only), `made`, `learn`, `pickaxe` (owns this tier or a higher one), `mined`. All latched: once done, done.
- `made` reads `stats.made`, a set of block names written when he CRAFTS a block. A held key is not enough: `onRemoved` writes a key for every block he mines, and a friend's placed block mined by him, a cheat and the gift write keys too.
- No gather quests. A learn quest names its card, and the tracker shows the card cost as progress rows. Signature quests are "make one". The first-hour labels name their numbers ("Make 8 Planks"), and the tracker shows have and need.
- **R1 quests use only state the game already saves** (`have`, `learn`, `pickaxe`): the 9 first-hour quests, the 15 learn quests and `big_house`. Quests with `made` or `mined` (12 make quests, `big_dig`) come with the counters in R2. **An R1 quest never waits for an R2 quest** (the third check found that every chain ended in an R2 make quest and six chains started after one, so the R1 board would have stopped after the first Stone quest). A chain starts after the LEARN quest of the card it needs: Color after the first hour, Gold and Nether after Smelting, End after Shiny Stone, Light after Precious Metals, Ocean after Color Mixing. The checker enforces the release order.
- **The board.** After the first hour the Stone chain is pinned. The board shows the NEXT quest of up to 3 chains, and opens chains in this order: Stone, Wood, Workshop, Garden, Ice, Metal (the later chains follow as their cards are learned). The long goals (`big_dig`, `big_house`) are shown only after 8 other quests are done; the `after` field in the data only orders them. The pinned item can be changed or cleared by him. Tapping it opens the Craft screen on the right card.
- A quest must not be done at birth: the kit holds 16 logs and 2 coal ore, and no first-hour quest asks for logs. No first-hour quest asks for a pickaxe above tier 2.

## 4. Engine changes

### 4.1 Counting
- The rule is section 2. `onPlaced` writes a key only for counted blocks (`inventory.ts:91-96`); in an earn world every placed block writes a key.
- **Hotbar.** The default bar is ids 1 to 9 (`blocks.base.data.ts:127`). Four of them (cobblestone, oak planks, glass, white wool) would be unplaceable at 0. For NEW earn worlds the start bar is the five mined blocks (grass, dirt, stone, sand, oak log) and four empty slots. `resolveHotbar` falls back to the default for any short bar (`hotbar.ts:16`), so it cannot tell a new world from an old one. `catalog-filter.ts:39` also reads `DEFAULT_HOTBAR`. `autoHotbar` fills untouched slots first (`inventory.ts:119-126`); with every block counted it swaps more often, which is intended.
- **New-world detection** (checked by the third engine check). Solo: `save` is non-null only in the continue branch (`main.ts:363`), and `mode` is `null | 'continue'` (`main.ts:334`); but the multiplayer call at `main.ts:311` also passes `mode = null`, so `mode !== 'continue'` is true for every multiplayer join. Use **`!save && !mp`** for solo. Multiplayer: do NOT use `welcome.spawn.mode === 'first'`. The server gives `first` only to a lone first joiner and gives `near` to a new player who joins with a friend online (`server/internal/hub/spawn.go:24-41`; the `go test ./internal/hub -run Spawn` cases pass), so the second family member would get no kit and no start bar. Decide by his extras: a new multiplayer player has no `hotbar`, no `inventory` and no `earn` in `mpExtras` (`main.ts:~467`).
- **`craftedBlockSlot`** (`craft-apply.ts:12-18`, also called by `treasure-grant.ts:66`). Once `needsCount` is widened to `CountMode`, its existing "greyed" step already takes a non-selected slot at count 0, and it also covers a block with no key. The final fallback is the SELECTED slot, which would replace the block in his hand on every first craft. In an earn world drop that last fallback: `slot` becomes `-1`, the count stays in the inventory, and `CraftOutcome.slot` (`craft-apply.ts:25`) and `syncHotbar(out.slot)` (`main.ts:~701`) accept `-1` (the reviewer checked that nothing crashes). A "lowest count" rule is NOT used: it would evict a block he has 40 of. The toast says the block is "in your bag" (the Blocks tab lists all blocks with count badges, `craft-model.ts:222-229`; the flash exists only inside the I screen, `inventory.ts:555`). `grantMpTreasure` (`treasure-grant.ts:66`) receives the same mode, so it gets an explicit `keepSelectedFallback` parameter and keeps the old behaviour. Unlimited worlds keep the old fallback (`craft-apply.test.ts:30-33,42-50` stay green).
- **Water and lava** stay free. Obsidian made by water meeting lava is mined for +1: accepted (it needs lava).
- **Block Bomb** builds a glass dome with no count, and mining the dome gives +1 glass each (`loop.ts:1293`, `blast-shapes.ts:218`). For 2 TNT and 8 sand that is hundreds of glass. Open for Julien: leave it (a toy, and fun) or give dome blocks no count when mined.
- **Cheat codes** ("I am so rich" gives 500 of every ore) can fire many stickers at once. The toast queue caps this. Cheat grants do not change `stats`.

### 4.2 Craft screen at scale
The screen is DOM (`ui/inventory.ts`). The 10-card limit is a convention only (`docs/crafting.md:145`).
- **Tabs.** Today 6. With branch tabs: 4 core + 11 branch + 2 siege = **17**. Measured in the real class with the real CSS (engine reviewer, headless Chromium): at 1280×720 the strip just fits (1126 in 1126); at 1024×600 it is 1083 px wide in 942 px.
  The spec v2 fix (wrap tabs, grid cap `100vh - 350px`) made the Pickaxes grid scroll at 1280×720. The fix that was measured to fit both sizes: `.craft-tabs{flex-wrap:wrap}`, `.inventory-card{max-height:calc(100vh - 24px)}`, `.craft-panel{min-height:0;flex:1}`, `.craft-grid{overflow-y:auto;min-height:0}`. Scrolling is on for ALL tabs (today only ids with a `:`, `inventory.ts:419`). The inline `maxHeight: calc(100vh - 280px)` set there at `inventory.ts:419-421` must be removed, or it overrides the new CSS.
- **Branch tabs survive `refreshPacks`.** `craftView.set()` returns `worldCraftTabs(on)` (`craft-view.ts:24`) and `inventory.setPacks` replaces the tab list (`main.ts:1062-1065`), which would drop the branch tabs when a pack is compiled in (siege is). `createCraftView(core, packs, extraTabs)` returns `worldCraftTabs(on, extraTabs)`: core tabs, the branch tabs, then the pack tabs.
- A tab switch resets `scrollTop`. Rendering 100 cards costs about 3 ms of JS and 8 ms of layout and `refreshDots` is 29 µs for 380 recipes (measured), so a partial update is not needed.
- **Locked cards** show a dark silhouette of the output block (CSS `filter: brightness(0)` on the atlas picture, `inventory.ts:265-274`) and the research icon. Update `craft-model.test.ts:256,278`.
- **Dots.** `stepDots` would dot many tabs at session start. Show the start dot only on the tab he last used and on the research tab.
- **Make 1 / Make max** on block cards: a `qty` argument in `craft()` and `applyCraft` and a `maxQty` on `CraftCardView`. Pickaxe and research outputs stay at 1. No recipe or cost uses one name in two `needs`, so `floor(have/need)` is safe. In the first hour, Make max on planks would turn all logs into planks and leave none for the pickaxe: the first-hour quest text names a number ("make 8"), and the tracker shows the log count.
- The multiplayer craft frame (`mp-link.ts:325`, `main.ts:696`) goes to the mod host only and carries only the recipe id: send it for pack recipes only (the server limit is 4 frames per second, burst 8, extra frames dropped silently).
- No search box (a 7-year-old cannot spell).
- **Layout test.** The unit tests run in `environment: 'node'` (`vitest.config.ts:7`), with no layout. The 1024×600 and 1280×720 fit check is a headless Playwright smoke script (`scripts/craft-layout-smoke.ts`, `--mute-audio`, a free port, never 5173), plus a pure unit test of the tab count and a width formula.

### 4.3 Research tree screen
A view inside the I screen, SVG or DOM, with the drag code of the world map (`world-map.ts:269-295`). **Branch view by default**: one branch at a time, 4 to 14 big cards. A parent in another branch is named on the card as "also needs". An overview map of all 58 cards is a second view for a parent. Reason (kid lens): the full map clips at 1280 px, has 69 lines, and shows one column at 400 px.
A card shows emblem and name; cost chips show when it is selected. A learnable card glows. A card can be pinned to the tracker. Pack research (siege) keeps its card tab. Until the art (R3), cards use block icons.

### 4.4 Progress model (R2: stickers, make quests, Block Book)
- `src/game/progress.ts`: a pure function `evaluate(state) -> { stickers, quests, book }` over `{ inventory, research, tools, stats, earned, done, mustMine }`. It returns only NEW ids. The STORE merges them in and never removes (that is where latching is tested).
- It runs from `syncHotbar` (`main.ts:575`) only when the inventory, research or stats object changed. Measured cost of a stand-in (58 sticker rules, 400 keys, 54 quest goals): 154 µs, 0.9 % of a frame. The real function is not measured.
- **Counters** `stats.{mined, placed, crafted}` and the crafted set `stats.made`, in a pure helper in `src/game/stats.ts`.
  - mined: bumped inside `applyRemoved` (`place.ts:49`), the one seam that single mine, area mine and blasts reach through `countRemoved` (`main.ts:1197`). `main.ts` needs no move. Count only named, non-air blocks (a blast also removes liquids). Shift-replace is excluded (`loop.ts:823`).
  - placed: at `placed.ok` (`main.ts:1874`), `+1`, or `+placed` for a placing shape. Not in `onPlaced`: it ignores free blocks, and shapes use `onPlacedMany`.
  - crafted and made: in the `out.ok` branch of `onCraft` (`main.ts:693`). A research card does not count.
  - Remote edits never reach a count (`mp-sync.ts:162` to `loop.ts:961-981`).
  - Counters run only in earn worlds.
- **Toast queue.** Toasts are a 6-second stack with no queue (`toasts.ts`). Add a queue for stickers: one at a time, a sparkle and a chime, and "3 new stickers" when many arrive at once (first load of an old world). The `cheat` kind replaces the previous toast: do not reuse it.
- **Quest tracker** (R1). Left edge below `#mod-hud` is free (`mod-hud.ts:30`). One pinned item. It can be hidden, and the choice persists in `localStorage`.
- **Stickers screen and Block Book** are tabs of the I screen. The Block Book groups blocks by family and shows a dark cube for blocks never held. Its total is 376: the four never-generated blocks are hidden, so 100 % is reachable.
- Sticker kinds: pickaxe tier owned (this tier or higher); every paid card of a branch learned; N paid cards learned; every entry of a set held once (an entry may be "either of two blocks"); N different blocks held; a counter reached; a block made at least once.

## 5. Persistence and multiplayer

Facts (file:line; ✓ = checked by me and by a reviewer):
- ✓ The cloud API strips unknown keys of `player` silently and answers 200 (`api/src/schema.ts:77-92`, a non-strict object). A reviewer probe sent `stats`, `stickers`, `quests` and did not get them back. With a patched schema, an extra key inside `stats` was still stripped.
- ✓ The v3 save is `.strict()` at the top level (`schema.ts:150`): a new top-level key gets a 400. **All new data goes INSIDE `player`.**
- `localStorage.ts` and `cloud.ts` store `player` whole. The real gates are: `PlayerSave` (`adapter.ts:5-21`), `playerSave()` and `resolvePlayerExtras()` (`player-extras.ts:61-124`), the `Player` type and its assignment (`main.ts:524`), `fillMissingFrom` (`dual.ts:76-101`), `samePlayerAndMode` (`dual.ts:59-74`, which calls `resolvePlayerExtras`) and `extrasNow` (`main.ts:907-915`). `MpSync.cleanExtras` spreads unknown keys (`mp-sync.ts:28`) and is fine. A pass-through with omit-when-undefined fields kept `tsc` clean and 699 persistence and net tests green. `earn` stays ABSENT in worlds that are not earn worlds (exact-equal tests such as `player-extras.test.ts:20` stay green).
- `keepStoredExtras` (`api/src/handlers.ts:444-470`) needs a carry-over rule for each new field, or an older client saves over it. `fillMissingFrom` is its client mirror. If the site ships before the API, the old API answers 200 and strips the fields, and `DualAdapter` then adopts the stripped cloud copy (`dual.ts:263-269`, the `ancestor` branch), so the progress is lost with no message and no duplicate world (corrected on 2026-10-19 by the gate-2 check of the plan, which ran it; this text said "duplicate world" before). No client reads `/health`: the order is a convention. R1 phases 1 to 5 write no field while `EARN_ALL` is false and may ship earlier; the flip must not ship before `earnField 1`.
- Multiplayer: the server stores `extras` as raw JSON, cap 256 KiB, over-size ignored silently (`proto.go:20`, `world.go:538`), replaced whole (`world.go:538-541`). Late-game size is about 12.5 KB (measured). A stale CLIENT_VERSION 4 client rebuilds `player` from a fixed list of fields (`player-extras.ts:91-96`), so from R1 it drops `earn` AND `quests` (research ids survive, `player-extras.ts:25-33`); from R2 it also drops `stats` and `stickers`. The R1 loss is cosmetic: the gift may run again (it gives only blocks that have no entry), and a latched `have` quest may reopen if he has spent the blocks. The R2 loss is real (counters, sticker list).

Design:
- New `player` fields (all optional): `stats` (with `made`), `stickers`, `quests {done, pinned}`, `earn {v: 1}`. `earn.v` is the migration flag (no save version field exists).
- **R0, API only (pre-authorised).** Add the fields to the `player` schema with LOOSE shapes, not field-by-field: `z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).refine(size <= cap)`, the pattern of `schema.ts:46-49,56-68` (the engine reviewer prototyped it with a mutant that goes red). The cap is 32 KiB per field: a late-game `stats` is 7164 bytes (380 made names plus counters), and raising a cap later needs an API deploy. Unknown keys inside the field survive; unknown keys at `player` level are still stripped. This way R0 does not freeze the shapes of `stats` and `quests` (with a field-by-field schema, an unknown key inside `stats` was stripped in the probe). Add the carry-over rules to `keepStoredExtras`. Add `earnField: 1` to `/health` (it returns `playerExtras` and `modsField`, `handlers.ts:161`) and a verify line in `deploy.sh:109-126`, so "API first" can be proven. The two exact `/health` tests update (`handlers.test.ts:191,438`). Safe for the current site: it sends no new field. `./deploy.sh` for the API is pre-authorised; the site is not.
- **One-time gift** for existing earn worlds. It runs in `main.ts` after `resolvePlayerExtras` (`main.ts:517-530`), guarded by `earnWorld(mustMine, genVersion) && !earn`, and sets `earn.v = 1`. A NEW earn world is born with `earn.v = 1` and the start kit (D9), so it gets no gift.
  - **The gift never overwrites a key.** It gives blocks only to a name that has NO inventory entry yet. A block he used up keeps its entry at 0 (`inventory.ts:93-95`) and is never refilled. A second run can add only blocks that have no entry yet (for example wet sponge made by water, or Block Bomb glass he never mined); it never changes an existing entry. (`max(have,16)`, used in v2, restored spent blocks: found by the rigour re-check.) Amounts: solo, `min(16, number of that block found in the world)`, so one placed netherite block gives 1, not 16; the 9 hotbar blocks give 16.
  - **Uneven by design, and harmless.** Mining a free block writes a key (`inventory.ts:75-85`), so a free block he mined once before (white wool from the old hotbar) gets no gift; he keeps his small count and can mine it back (wool itself needs a paid card). Nothing gets stuck: every block he placed can be mined back.
  - Only blocks that are counted for the first time are given: not `diamond_ore`, `tnt` or any block that had a key before, and never `treasure_block` (`docs/kingdoms.md`: 0 or 1).
  - Solo: scan the saved chunks for block ids that worldgen never writes (and that are not water, lava or bedrock). Each such block was placed by someone. Map ids with `itemNameOf`; skip ids from 1100 and `itemOnly`. Add the 9 blocks on the hotbar. Verified by the engine reviewer: generators v1 to v4 over 8 seeds write no block outside that set; hand-placed cobblestone, planks, glass, wool, TNT, obsidian and sponge are found; terrain is ignored; 500 chunks cost 27 ms; obsidian and wet sponge made by fluids count as "placed" (harmless).
  - Multiplayer: the client does not hold all chunks. Give the hotbar and inventory blocks only, by the same rule (no key yet). A new multiplayer player (no `hotbar`, `inventory` or `earn` in his extras, section 4.1) gets the start kit and the start bar.
- **Version.** CLAUDE.md says `CLIENT_VERSION` is 4 and `MC_MIN_CLIENT` stays 3; `server/README.md:475` and the memory notes say the live minimum is 4. Check at rollout. The min check exists only in the multiplayer hello (`conn.go:297`): solo has no version gate.
  **R1 needs no bump** (its data is idempotent). **R2 needs it** (counters and sticker lists are not). That is Julien's call. The full order is in `server/README.md:103-116`: bump, build site, curl-verify the bare URL after Cloudflare, rebuild the bots (they send `CLIENT_VERSION`, `bot-client.ts:802`; six units already fail on the bot-brain worktree at SDK v3), edit `MC_MIN_CLIENT` in the env file, restart. The mod host (`mcmod-siege`) needs no rebuild (`conn.go:434`).
- **Rollback, in this order** (`server/README.md:225-229` describes the failure of the other order): (1) lower `MC_MIN_CLIENT` and restart the server; (2) put the old `index.html` back and purge `/minicraft/`; (3) roll back R2, then R1, then R0 (an old API strips the new fields). In the short window of step 1, a stale version-4 tab can erase R2 extras; R2 is being rolled back anyway.

## 6. Assets and credits

- 116 images load through Vite as hashed assets (`import.meta.glob(... ?url)`, the pattern of skins and sounds). No size budget exists today (`dist/assets` is 12 MB). Ship about 128 px WebP, about 10 KB each. Until R3, the UI uses block icons and must work with missing images.
- **The glob lives in `src/ui/`, never in `src/data/earn/`.** `src/game/inventory.ts` and `src/game/research.ts` are on the mod-host and bot SDK allow-list, and the guard throws on `import.meta.glob` and `?url` (`guard-plugin.ts:41`). Data holds art names only. (Read in the code; the production build was not run. The engine reviewer ran `build:modhost` on the CountMode prototype only.)
- Add `docs/ai-art.md`: model, prompts, date, file list (the pattern of `SOURCES.md` for sound). The legal question for generated images is Julien's. The block textures stay CC BY-SA in `CREDITS.md`.
- The 1024 px originals are not committed (139 MB with the research set). They stay outside git (`.git/info/exclude`).
- The Block Book uses the existing block textures (the atlas uses 536 of 1024 cells).

## 7. Documentation

Update `docs/crafting.md`, `docs/inventory.md`, `docs/multiplayer.md`, `docs/protocol.md` (extras fields, version), `README.md`, and add `docs/earn-blocks.md` (the rule, the data files, how to add a recipe, a research, a sticker, a quest). `crafting-docs.test.ts` pins parts of the docs.
**Week one for Julien.** The play-log `beat` report (`docs/play-log.md`) today records time only. R2 adds `{mined, placed, crafted, cards, stickers, pinned}` to it, so he can see how Noah is doing and where a quest is stuck without any new screen. A cheat that learns all cards helps testing.

## 8. Tests (every new test must be able to go red)

Baseline today (unmodified, agent runs): root 4263 tests, 4259 pass, 3 skipped, 1 fails; two root files fail for reasons that are not ours: `api/src/sessions.test.ts` (missing package `maxmind`) and `mods/siege/siege.sim.test.ts:736` (a wall-time test, 8.77 ms against 8 ms, passes alone). `npm run smoke:crafting` already fails: "three craft tabs in order" expects 3 and finds 6 (`scripts/crafting-smoke.ts:171`); its lines 178-180 (at most 10 cards per tab, no page scroll) also contradict this design. Fix both in the Craft phase.

Tests that go red under the new rule and are updated on purpose (agent mutation run): `inventory.test.ts:16,41,72,117,128,133`; `counted.test.ts:13`; `place.test.ts:58`; `craft-model.test.ts:47,73`; `craft-apply.test.ts:36,46`; `base-items.test.ts:65,79,104,127`; `craft.pack-off.test.ts`; `recipes.nopack.test.ts`; `crafting.nopack.test.ts`; `craft.nopack.test.ts` (2); `parity.shipped.test.ts` (2). The golden `src/mods/nopack.golden.json` (66 counted names, 17 recipes) is regenerated with `capture:golden` (only with `MC_NO_SHIPPED=1`; it refuses unless `BLOCKS.length` is 1010) in the flip phase. With the flag off and the earn lists in place, a scratch run of `src/game`, `src/data`, `src/ui`, `src/mods` changed nothing (2286 pass; the same 2 environment failures as baseline) — this is the test that the flag is inert.

New tests (patterns from the repo: run the mutant, hand-typed witness sets, "catches X" comments):
1. **Coverage.** Call the rule function with the flag FORCED ON over all core rows (with the flag off it is vacuous: the rigour reviewer ran it on today's build and got green with 0 recipes). Each counted block is mined (present in a generated sample) or has a main recipe. Witness: a hand-typed list of 20 blocks. Pin the four never-generated names from generated chunks, in both directions.
2. **Graph and shape checks**, ported from `build.mjs`: every recipe and cost works with its own ancestors; no cycles; backup rows never loop through any option; integer counts at least 1; non-empty `needs`; no `treasure_block` as input; tier in 1..7; stat in its list; scholar n at most the paid-card count; a `made` block is crafted; every `switch` over a rule kind has a failing default; the three free root cards are pinned; no quest is true at birth; a first-hour quest needs no pickaxe above tier 2; a quest `card` matches its learn goal; the board opens the Stone chain first and its order is pinned; a first-hour quest names only blocks a new player can reach; the start kit covers the 14 logs of the first hour; an R1 quest never waits for an R2 quest; `made` and `mined` quests are R2; a sticker whose line says "Make" or "Bake" uses the `made` kind; no duplicate research ids; a backup recipe never loops back through ANY option of ANY step (the dye rows are named as the only exceptions); any-of goals add their counts for the birth check. **The 50 seeded faults of `mutants.mjs` become test cases**, each applied to a copy of the data and required to fail with its message. History of the instrument: the first checker caught 5 of 5 seeded faults and 6 of 19 new ones; the second caught 28 of 28 and then missed 6 of 18; the third caught 39 of 39 and then missed 10 of 14; this one catches 50 of 50. Each time the reviewers invented new faults, the checker had holes in its newest checks.
3. **Quests.** Order, cycle and unknown-`after` checks. Latching is tested at the STORE (merge never removes), not in `evaluate`, which returns only new ids.
4. **Stickers.** Each rule kind has a fixture that earns it and one that is one step short. "Either ore variant" has a fixture for each variant. A first-make sticker is NOT earned by mining the block or by a held key.
5. **Counters (R2).** Test the helper in `src/game/stats.ts` and that `applyRemoved` calls it (`tnt-tiers.test.ts:16-22` and `toys-loop.test.ts:38` wire `onBlocksRemoved` by hand and stay green if `main.ts` is never wired). Shape place counts N. Remote edit counts 0. Shift-replace mines 0. A blast that removes water counts 0 for the water.
6. **Persistence.** API round trip keeps `player.stats/stickers/quests/earn`; an extra key inside `stats` is kept (loose schema); `keepStoredExtras` and `fillMissingFrom` carry them over from an old client; `samePlayerAndMode` sees them; every gate of section 5 keeps them; `/health` reports `earnField`; `earn` is absent in a non-earn world. Mutant: remove one field from one gate; each must go red.
7. **Gift.** Runs once; not in an unlimited world; not when `earn` is set; not for worldgen 1 or 2; not before `EARN_ALL`; a new world is born marked. **A name that has no key gets 16; a name that has a key (even at 0) is never changed.** Mutants: remove the `!earn` guard and run with a name that has no key (must go red); change "no key" to `max(have,16)` and run with a spent block (must go red). The scan finds a placed brick and ignores terrain on worldgen v1 to v4 samples.
8a. **Research lookup.** `researchDef` finds an earn card, `researchTabOf` returns its branch tab, and a locked earn card has a picture and a tab (mutant: remove the `EARN_RESEARCH` search; the test must go red).
8b. **New-world detection.** A solo continue, a solo new world, a multiplayer first joiner, and a multiplayer second joiner with a friend online (spawn mode `near`, extras empty) are each classified correctly.
8c. **`craftedBlockSlot`** in an earn world returns `-1` and keeps the count when the bar holds blocks he needs, never takes the selected slot, and `grantMpTreasure` keeps the old fallback.
8. **Flag inert.** With `EARN_ALL = false` the Build tab has exactly 4 cards and the counted set is the old 66 (`shapes.test`, `craft-model.test`).
9. **UI view-models.** Locked card shows a silhouette; Make max is the min of `floor(have/need)`; tree layout has no node overlap; branch view shows only that branch; `refreshPacks` keeps the branch tabs; `craftedBlockSlot` never overwrites the held block in an earn world and keeps the old fallback elsewhere.
10. **Layout smoke** (a script, section 4.2): 17 tabs fit at 1024×600 and 1280×720 with no overlap on the hotbar strip.

## 9. Releases and phases

**R0 — API only (deploy pre-authorised).** Loose `player` schema fields, `keepStoredExtras` carry-over, `/health` `earnField`, `deploy.sh` verify, the two `/health` tests.

**R1 — site: the rule, the content, the first hour.** Phases; each merges green with `EARN_ALL = false` until the last:
1. Data: `src/data/earn/` (recipes in `EARN_RECIPES`, research in `EARN_RESEARCH` with an optional `branch`, achievements and quests, art names), `researchDef` and `researchTabOf` for the earn cards, the forced-flag rule function (extracted here, because the coverage test needs it), and the data tests 1 to 3 and 8a.
2. Thread `CountMode` through the 14 call sites with NO behaviour change (`tsc` finds the rest), and the client pass-through of `stats`, `stickers`, `quests`, `earn` through every gate of section 5. Tests 6 and 8.
3. Craft screen at scale: CSS fix, wrapping tabs, scrolling, silhouettes, Make max, `refreshPacks` fix, `craftedBlockSlot` (earn only), dots. Fix `smoke:crafting`. Layout smoke.
4. Research tree: branch view and map, with block icons.
5. First hour: start kit, new-world hotbar, the 9 state-based quests and the learn quests, the tracker and the board, the one-time gift. Tests 7.
6. The flip: `EARN_ALL = true`, update the red tests, regenerate the golden, docs, `docs/earn-blocks.md`.

**R2 — site: the progress layer.** `src/game/stats.ts`, `stats.made`, `evaluate`, toast queue, Stickers screen, Block Book, make quests and `big_dig`, the play-log fields. **The version bump 5/5 and the bot rebuild belong here (Julien).**

**R3 — site: art.** 116 images, `docs/ai-art.md`, credits.

Rollout is Julien's: the site, the version bump and any live-server step are not authorised. Tests touch no live data. Branch conflicts: none (the five unmerged branches touch none of the planned files; `staging` equals `main`). `main` is 355 commits ahead of `origin/main` and `earn-blocks` exists only locally: nothing is backed up, and pushing `earn-blocks` would also push those 355 commits.

## 10. Risks and open questions

- R1 Pace is unmeasured. A time simulation was tried and thrown away. `RESEARCH_COST_SCALE` is the knob. Julien watches Noah and tunes.
- R2 Complexity for a 7-year-old. Mitigation: icon-first screens, the tracker, the one-branch view, quests as the tutorial, branches that can merge (Garden, Ocean, End), study blocks that can go.
- R3 Block Bomb glass faucet (4.1).
- R4 A stale multiplayer client erases R2 extras until the version bumps. R2 needs the bump.
- R5 The multiplayer gift is weak (hotbar and inventory only). A new multiplayer player is found by his empty extras, not by the spawn mode.
- R6 `evaluate` cost is from a stand-in.
- R7 Toast bursts when an old world first loads: the queue and "3 new stickers" handle it.
- R8 NOT TRACED: whether all 322 outputs exist in the catalog and the atlas on the engine side; a multiplayer `catalogRecipes` at `main.ts:570` with 322 recipes; recipe-id and research-id collisions.
- R9 The build bots are not affected (they place with `free: true`, `bots/src/builder/builder.ts:71`). The brain bot gains counts only for `WORLDGEN_BLOCKS`. They are affected only if `RECIPES`, `WORLDGEN_BLOCKS` or `CRAFTED_ONLY` change: the design leaves all three unchanged.
- Open for Julien: (a) do any must-mine worlds on worldgen 1 or 2 exist (D10)? (b) The Block Bomb question. (c) The version bump timing (R2). (d) The legal record for generated art. (e) The live `MC_MIN_CLIENT` (CLAUDE.md says 3, the runbook says 4).
- NOT TRACED: bots' own tests; multiplayer craft accounting of a quantity; cheat codes in multiplayer; localStorage quota in a real browser; `docs/persistence.md`; whether a friend can see his stickers (the extras reach only the owner, `proto.go:18`, `protocol.md:81`; it must show no comparison); `npm run build:modhost` against the SDK guard for the real earn data.

## 11. What the reviews found, and what changed

### Round 1 (on v1)

| Finding (lens) | Change |
|---|---|
| Two stickers could never be earned: plain `diamond_ore` and `redstone_ore` are never generated, and the checker trusted a list (kid, rigour) | Ore stickers take either variant. "Mined" means present in generated chunks. The never-written list is pinned. |
| The checker missed 13 of 19 new faults (rigour) | Hardened, then hardened again after round 2. |
| `EARN_ALL` did not protect: one new `RECIPES` row changed the live rule, 24 tests red (order) | `EARN_RECIPES` is a separate list. |
| Persistence came after the features (order) | Persistence is in R0 and R1 phase 2. |
| Coverage test vacuous while the flag is off; counter funnel not importable; latching test could not go red (rigour) | Forced-flag rule function; the `applyRemoved` seam; latching tested at the store. |
| Make-8 quests lose progress; gather quests unfinishable; 37 cards no quest; 8 quests at once (kid) | `made`, "make one"; gather quests gone; any card pinnable; one chain pinned first. |
| Full tree unreadable for a child (kid) | Branch view by default. |
| Red and amethyst needed too early; hard names (kid) | Granite counts as red; Ice and Tint drops amethyst; names simplified. |
| Emerald sticker, obsidian card, sculk card unclear or scary (kid) | Redrawn. |
| Worlds on worldgen 1 or 2 have no logs or coal (kid, engine) | D10. |
| Tab strip is 17, does not fit at 1024 px; `craftedBlockSlot` overwrites the held block; rule would count 29 variant rows; save whitelists missing; art glob breaks the mod-host build (engine) | Section 4.2, 4.1, 2, 5, 6. |
| Version premise stale; bump needs bots rebuild; no readable API marker; no rollback; tests and golden had no owner phase (order) | Section 5, 8, 9. |
| Citations wrong in v1 (rigour) | Corrected. |

### Round 2 (on v2, found in the repair)

| Finding (lens) | Change |
|---|---|
| BLOCKER: the 54 research cards would show in every world with the flag off (engine, order) | `EARN_RESEARCH` is a separate list; ids join the core ids at once. |
| The gift `max(have,16)` restores blocks he spent; the gift guard had no worldgen test (rigour) | The gift gives only to names with no key. One `earnWorld` predicate. |
| The checker missed 6 of 18 new faults (rigour) | 11 more seeded faults: 39 caught. Pins for the free root cards and the never-written ores. A birth-state check, a card check, a starter-tier check. |
| The per-world rule had no world input (engine, order) | `CountMode` widening, prototyped. |
| `refreshPacks` drops the branch tabs; the CSS fix made the Pickaxes grid scroll; the `craftedBlockSlot` fix broke other callers; the layout test cannot run in vitest (engine) | Section 4.1 and 4.2. |
| Rollback order was backwards; R0 would freeze the shapes of `stats`; R1 had the rule but no tutorial (order) | Section 5 and 9. |
| Start kit too small (8 logs for a first hour that needs 14); "red block" hid granite; four names promised too much; minute 12 had no rule; no week-one numbers (kid) | 16 logs; chips show 3 accepted blocks; four renames; the pinned Stone chain and the board order; the play-log fields. |
| A make quest would complete by mining or a friend's block (kid, rigour) | `stats.made`. |
| Tests 7 and 8 could not go red as written (rigour) | Guard mutants; a layout smoke script. |
| Counts wrong: "45 of 51 cards with 3 to 5 kinds" counted the study block (rigour) | 32 of 51 (45 with the study block). |

### Round 3 (on v3, a narrow check by rigour and engine)

| Finding (lens) | Change |
|---|---|
| 9 of the 25 R1 quests wait behind an R2 make quest, so the R1 board stalls (rigour) | Chains start after the learn quest of the card they need. The checker enforces release order. |
| "A stale client loses only `earn`" is false: it also drops `quests` (rigour) | Section 5 states the real loss and why R1 stays cosmetic. |
| `researchDef` does not search `EARN_RESEARCH`: a locked earn card gets no picture and no tab (rigour, engine) | Section 3 and test 8a. The earn row type has an optional `branch`. `check.ts:69` includes earn recipe ids. |
| The checker missed 10 of 14 new faults (rigour) | 11 more seeded faults: 50 caught. Any-of sums, kit size, release tags, open order, duplicate ids, any-of loops, first-hour names. |
| `spawn.mode === 'first'` misses the second family member, who joins as `near` (engine) | A new multiplayer player is found by empty extras. Solo uses `!save && !mp`. |
| "Lowest count" would evict a block he has 40 of; `craftedBlockSlot` slot `-1` and the treasure block (engine) | Drop the selected-slot fallback in earn worlds only; `-1` handled; `keepSelectedFallback` for the treasure block; a toast. |
| The inline `maxHeight` at `inventory.ts:419-421` overrides the new CSS (rigour) | Remove it. |
| The gift is uneven and "a second run changes nothing" is not exact (rigour) | The text says what is true: only blocks with no entry; `min(16, found)`; uneven and harmless. |
| Labels: "32 of 51 ask for 3 to 5 mined kinds" was not true of mined kinds; "quest text names a number" was not true (rigour) | 45, 32 and 17 stated with their meaning; labels name their numbers. |
| The loose API schema shape and cap (engine) | A union of record and array with a size refine; 32 KiB. |

