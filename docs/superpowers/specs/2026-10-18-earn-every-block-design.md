# Earn Every Block — design (v2, after gate 1)

Status: v2 for the gate-1 re-check. Nothing is built. Branch `earn-blocks`.
Author: Claude, for Julien. Date: 2026-10-18.

v1 was reviewed by four lenses (rigour, engine, order of work, the kid and the maintainer). This version fixes what they found.
The review table is in section 11. Proposal pages (private artifacts, made from the design source in `earn-blocks-draft/`):
overview `claude.ai/artifact/P2MS8ikC7LQJFd3wXkeppw`, research tree `.../CPegEiAQFZaThSFS3YgKSU`,
recipes `.../QsnBw8GC1NncWbxvj6jAJ9`, stickers and quests `.../Gvv7Y8hz2rdPTqTQfwsUxo`.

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
| D3 | Quest rewards | No block gifts, except one small first-hour bundle (see D9) |
| D4 | Block Book (silhouette page of all blocks) | Yes |
| D5 | CLAUDE.md non-goals | Replaced (done in the v1 commit) |
| D6 | Study blocks | No preference. Kept for now. A card drops its study block with one line. Re-check after watching Noah. |
| D7 | Achievements and quests | Allowed, for research, mining and crafting |
| D8 | Art | Generated (OpenAI `gpt-image-2.5-flare`): 58 stickers, 58 research cards |

Defaults chosen by Claude after gate 1 (Julien can object):

| # | Default |
|---|---|
| D9 | The first-hour bundle is a start kit in a NEW must-mine world: 8 oak logs and 2 coal ore. It removes the "no tree nearby" stall (a tree is 10 to 35 blocks away on 5 sampled seeds). |
| D10 | The earn rule applies only to worlds made with worldgen 3 or newer. Worldgen 1 and 2 write only grass, dirt, stone, sand, water and bedrock (verified for generators v1 to v4): no logs, no coal, so planks would be impossible. Julien: do any such must-mine worlds exist? |
| D11 | The tracker pins any research card or any quest, chosen by him. After the first-hour quests, one next quest is pinned for him. |

### Non-goals (still)

Survival, combat, health, hunger, leaderboards, streaks, daily rewards, timers, losing progress, random loot, any currency that buys blocks.
Multiplayer stays a private two-family feature. No new server rules.

## 2. The rule

- **Counted block** (needs a count to place in a must-mine world): a core catalog block (`id < PACK_ID_START` = 1100) that is not a pack variant row, not `retired`, not `itemOnly`, and not `air`, `water`, `lava`, `bedrock` or `treasure_block` (which keeps its own rule, `docs/kingdoms.md`).
  This gives 380 placeable core blocks (measured by the engine reviewer: 385 core rows, 36 siege rows of which 29 are variants and 2 are `itemOnly`).
  Do NOT use "every row with `retired === false`": it would count the 29 variant rows and break `isCoreCounted('probe_shooter') === false` (`inventory.test.ts:26`).
- Unlimited worlds (checkbox off) do not change: every block stays free, and branch tabs, stickers, quests and the Block Book do not show there.
  Reason: with all blocks free he can place any block without holding it, so "hold every wool" means nothing (a free place writes no key, `inventory.ts:91-96`).
- Worlds made with worldgen 1 or 2 keep the old rule (D10).
- **Mined means really written by worldgen.** `WORLDGEN_BLOCKS` lists four names that worldgen never writes: `redstone_ore`, `diamond_ore`, `deepslate_coal_ore`, `deepslate_emerald_ore`
  (measured: 3 seeds × 576 chunks; the rigour reviewer found the same with 5 seeds × 256 chunks). They stay unobtainable and are hidden from the Block Book.
  The list of them (`NO_SOURCE_OK`) is pinned by a test that reads generated chunks. Stickers and quests name an ore as "either variant".
- Every other counted block has a source: it is mined, or it has a main recipe. A test proves this over the whole catalog (section 8).

## 3. Content (data)

All numbers come from the design source in `earn-blocks-draft/` (recipes.mjs, research.mjs, achievements.mjs, quests.mjs, build.mjs, mutants.mjs, data/).
It becomes TypeScript under `src/data/earn/`. The checker becomes unit tests, and the mutation runner becomes test cases.

| Data | Count | Notes |
|---|---|---|
| Recipes | 322 (314 main, 8 backups for biome-only blocks) | Output 1 to 8 blocks. Median 1.5 mined blocks per block made. Longest chain 6. |
| Start recipes | 10 | cobblestone, five planks, crafting table, furnace, glass, lamp |
| Research cards | 54 new + 4 existing. 51 of the new cards cost something. | 11 branches. 3 start learned (Stone Cutting, Axe Work, Workshop Tools): 27 recipes known at the start. |
| Stickers (achievements) | 58 | 5 groups. 9 need three new counters. Research stickers count paid cards only. |
| Quests | 38 | 9-step first hour, then learn and make chains (27), 2 long goals. |
| Art | 116 images | 58 stickers, 58 research emblems. 1024 px originals; ship about 128 px WebP. |

Design rules (the checker enforces rules 1 to 4, plus the shape checks listed in section 8):
1. Every one of the 314 blocks has exactly one main recipe.
2. A recipe works for a player who has only its own research and the research before it.
3. A research cost can be paid with the research before it. A study block never comes from the research that needs it.
4. No cycles in recipes, research or quests. A backup recipe for a mined block never needs that block back (a free copy loop). A quest never asks for a block before its research.
5. Research costs ask for a few kinds of block in small counts: 45 of the 51 paid cards ask for 3 to 5 kinds, and 12 cards ask for 16 or more of one block. Area pickaxes break 9 to 125 blocks per swing (`crafting.data.ts:64-71`; `tools.ts:100-106` is the speed formula), so bulk of one common block is free after the iron pickaxe.
6. Wood recipes accept any log. Pigments accept several common blocks (granite now counts as red). Logs are scarce in worldgen (1 to 3 per chunk on average).
7. One constant, `RESEARCH_COST_SCALE`, scales every research cost, so Julien can tune after watching Noah. Target, not checked: each of the first three paid cards takes about 10 minutes.
8. Names are plain for a 7-year-old (for example "Shiny Stone", "New Trees", "Green Copper", "Red Bricks", "Machines").

**Quest model (changed after gate 1).**
- Kinds: `have` (cheap blocks only, onboarding), `made` (the crafted block's inventory key exists: crafted-only blocks only), `learn`, `pickaxe`, `mined`. All latched: once done, done.
- No gather quests. A learn quest names its card, and the tracker shows the card cost as progress rows.
- Signature quests are "make one" (not "make 8"): 8 gold blocks would cost 48 gold ore and lose progress when he builds.
- The tracker can pin any card. At most 3 open quests show. After the first hour, one quest is auto-pinned. Tapping the pinned item opens the Craft screen on the right card.

New research ids go into `CORE_RESEARCH` (`src/data/research.data.ts`). Reason (verified, `research.ts:50-56`): an id not in `CORE_RESEARCH_IDS` counts as "pack research" and would confuse the siege hints; the mod-up state frame (1 KiB cap, `server/internal/proto/mods.go:118`) filters core ids out (`mp-link.ts:413`).
The 3 free root cards are written into `player.research` when a world is born or gifted (this decides when the "first lesson" sticker fires: paid cards only).

## 4. Engine changes

### 4.1 Counting
- **The 322 new recipes live in their own list `EARN_RECIPES`, not in `RECIPES`, until the flip.** Reason (gate 1, run by the order reviewer): `inventory.ts:15-20` builds `CORE_COUNTED` from every `RECIPES` ingredient and output. Adding one row to `RECIPES` changed the live rule and turned 24 tests red. The bots' landscaper also reads `RECIPES` (`bots/src/landscaper/craft.ts:11`), and `src/mods/nopack.golden.json` pins the 17 core recipes.
  The Craft screen and the counted rule read `RECIPES` plus `EARN_RECIPES` only when `EARN_ALL` is true and the world qualifies (section 2).
- `needsCount`, `canPlace`, `isCounted` read the rule of section 2. `isCoreCounted` (pack recipe check) follows it.
- `onPlaced` writes a key only for counted blocks (`inventory.ts:91-96`). Under the rule, a placed block in a must-mine world writes a key.
- **Hotbar.** The default bar is ids 1 to 9 (`blocks.base.data.ts:127`). Four of them (cobblestone, oak planks, glass, white wool) would be unplaceable at 0. For NEW must-mine worlds the start bar is the five mined blocks (grass, dirt, stone, sand, oak log) and four empty slots. Old saves keep their bar. `autoHotbar` fills untouched slots first (`inventory.ts:119-126`); with every block counted it will swap more often, which is intended.
- **`craftedBlockSlot` fix** (`craft-apply.ts:12-18`): when the bar is full and no slot is at 0, it falls back to the SELECTED slot. Under the rule every first craft of a block would replace the block in his hand. New behaviour: the block stays in the inventory when no slot is free or at 0.
- **Water and lava** stay free. Obsidian made by water meeting lava is mined for +1: accepted (it needs lava).
- **Block Bomb** builds a glass dome with no count, and mining the dome gives +1 glass each (`loop.ts:1293`, `blast-shapes.ts:218`). For 2 TNT and 8 sand that is hundreds of glass. Open for the re-check: leave it (a toy, and fun) or give dome blocks no count when mined.
- **Cheat codes** ("I am so rich" gives 500 of every ore) can fire many stickers at once. The toast queue caps this. Cheat grants do not change `stats`.

### 4.2 Craft screen at scale
The screen is DOM (`ui/inventory.ts`). Tabs are a no-wrap flex row, the card grid is 5 columns, and only pack tabs scroll (`inventory.ts:419-421`). The 10-card limit is a convention (`docs/crafting.md:145`).
- **Tabs.** Today there are 6 (pickaxes, boom, toys, build, siege:research, siege:defence). With the new branch tabs: 4 core + 11 branch + 2 siege = **17**, not 15. Measured in the real class with the real CSS (engine reviewer): fits at 1280×720; at 1024×600 the strip is 1083 px wide in a 942 px box.
  Fix: wrap the tab row, and lower the grid cap (`inventory.ts:419-421`, now `100vh - 280px`) to about `100vh - 350px`. A test mounts the real class at 1024×600 and asserts no overflow and no overlap with the hotbar strip.
- Branch tabs and new recipes show only in qualifying must-mine worlds (section 2).
- All tabs scroll. A tab switch resets `scrollTop` (it does not today). Measured: rendering 100 cards costs about 3 ms of JS and 8 ms of layout, and `refreshDots` already runs on every count change at 29 µs for 380 recipes. A partial update is not needed.
- **Locked cards** show a dark silhouette of the output block (CSS `filter: brightness(0)` on the atlas picture, `inventory.ts:265-274`) and the research icon. Update `craft-model.test.ts:256,278`.
- **Dots.** `stepDots` would dot many tabs at session start. Show the start dot only on the tab he last used and on Research.
- **Make 1 / Make max** on block cards. Needs a `qty` argument in `craft()` and `applyCraft` and a `maxQty` on `CraftCardView`. Pickaxe and research outputs stay at 1. No recipe or cost uses one name in two `needs`, so `floor(have/need)` is safe. The multiplayer craft frame (`mp-link.ts:325`, `main.ts:696`) goes to the mod host only and carries only the recipe id: send it for pack recipes only (the server limit is 4 frames per second, burst 8, extra frames dropped silently).
- A search box on the Craft tabs is not planned (a 7-year-old cannot spell).

### 4.3 Research tree screen
A view inside the I screen, SVG or DOM, with the drag code pattern of the world map (`world-map.ts:269-295`). **Branch view by default**: one branch at a time, 4 to 14 big cards, a parent in another branch is named on the card as "also needs". An overview map of all 58 cards is a second view for a parent.
Reason (kid lens): at 1280 px the full 58-card map clips the right three columns, has 69 lines, and shows one column at 400 px.
Node = emblem, name, cost chips. A learnable card glows. Click selects and shows cost, parents, unlocks. A card can be pinned to the tracker. Pack research (siege) keeps its card tab.

### 4.4 Progress model (stickers, quests, Block Book)
- `src/game/progress.ts`: a pure function `evaluate(state) -> { stickers, quests, book }` over `{ inventory, research, tools, stats, earned, done, mustMine }`. It returns only NEW ids. The STORE merges them in and never removes (that is where latching is tested).
- It runs from `syncHotbar` (`main.ts:575`), only when the inventory, research or stats object changed. Measured cost of a stand-in (58 sticker rules, 400 keys, 54 quest goals): 154 µs, 0.9 % of a frame. Not measured with the real function.
- **Counters** `stats.{mined, placed, crafted}`, in a new module `src/game/stats.ts`. The funnel today is a local function inside `main()` (`main.ts:1197`), which a unit test cannot import. Move its logic into the module and have `main.ts` call it.
  - mined: `countRemoved`, `+ids.length`. It is the one funnel for single mine, area mine and blasts. Shift-replace is correctly excluded (`loop.ts:823`).
  - placed: at `placed.ok` (`main.ts:1874`), `+1`, or `+placed` for a placing shape. Not in `onPlaced`: it ignores free blocks, and shapes use `onPlacedMany`.
  - crafted: in the `out.ok` branch of `onCraft` (`main.ts:693`). A research card does not count.
  - Remote edits never reach a count (`mp-sync.ts:162` to `loop.ts:961-981`), so another player's TNT adds nothing to mine.
  - Counters run only in qualifying must-mine worlds.
- **Toast queue.** Toasts are a 6-second stack with no queue (`toasts.ts`). Add a queue for stickers: one at a time, a sparkle and a chime, "3 new stickers" when many arrive at once (first load of an old world). The `cheat` kind replaces the previous toast: do not reuse it.
- **Quest tracker.** Left edge below `#mod-hud` is free (`mod-hud.ts:30`). One pinned item. It can be hidden.
- **Stickers screen and Block Book** are tabs of the I screen. The Block Book groups blocks by family and shows a dark cube for blocks never held. It hides the four never-generated names.
- Sticker kinds: pickaxe tier owned; every paid card of a branch learned; N paid cards learned; every entry of a set held once (an entry may be "either of two blocks"); N different blocks held; a counter reached.

## 5. Persistence and multiplayer

Facts (file:line; items marked ✓ were checked by me and by a reviewer):
- ✓ The cloud API strips unknown keys of `player` silently and answers 200 (`api/src/schema.ts:77-92`, a non-strict object). A reviewer probe sent `stats`, `stickers`, `quests` and did not get them back.
- ✓ The v3 save is `.strict()` at the top level (`schema.ts:150`): a new top-level key gets a 400. **All new data goes INSIDE `player`.**
- The client rebuilds `player` from whitelists, so new fields vanish unless added to each: `PlayerSave` (`adapter.ts:5-21`), `playerSave()` and `resolvePlayerExtras()` (`player-extras.ts:61-124`), the explicit lists in `localStorage.ts:174-185` and `cloud.ts:120-178`, `extrasNow` (`main.ts:907-915`). `MpSync.cleanExtras` spreads unknown keys (`mp-sync.ts:28`) and is fine.
- `keepStoredExtras` (`api/src/handlers.ts:444-470`) needs a carry-over rule for each new field, or an older client saves over it. Its client mirror is `fillMissingFrom` (`dual.ts:76-101`), which the v1 spec missed. `samePlayerAndMode` (`dual.ts:59-74`) calls `resolvePlayerExtras`, so it inherits the gap: if the site ships before the API, `dual.ts` keeps a duplicate local world ("Preserve the local copy as its own visible world").
- A stale solo tab can save over new fields (`localStorage.ts:174-185` has no carry-over): see the gift rule below.
- Multiplayer: the server stores `extras` as raw JSON, cap 256 KiB, over-size ignored silently (`proto.go:20`, `world.go:538`), replaced whole (`world.go:539`). Late-game size is about 12.5 KB (measured), not 3.5 KB.

Design:
- New `player` fields (all optional): `stats`, `stickers`, `quests {done, pinned}`, `earn {v: 1}`. `earn.v` is the migration flag (no save version field exists).
- **API first (release R0).** Add the fields to the `player` schema and to `keepStoredExtras`. Add `earnField: 1` to `/health` (it already returns `playerExtras` and `modsField`, `handlers.ts:161`) and a verify line in `deploy.sh:109-126`, so "API first" can be proven. `./deploy.sh` for the API is pre-authorised; the site is not.
- **One-time gift** for existing qualifying must-mine worlds. It runs in `main.ts` after `resolvePlayerExtras` (`main.ts:517-530`), guarded by `EARN_ALL && mustMine && !earn`, and then sets `earn.v = 1`. A NEW world is born with `earn.v = 1` and the start kit (D9), so it gets no gift.
  - **Idempotent**: `inventory[name] = max(current, 16)`, never `+16`. A lost flag (stale tab, stale client) then costs nothing.
  - Solo: scan the saved chunks for block ids that worldgen never writes (`WORLDGEN_BLOCKS` and water, lava, bedrock are not placed blocks). Each such block was placed by someone. Map ids with `itemNameOf`; skip ids from 1100 and `itemOnly`. Add the 9 blocks on the hotbar.
    Verified by the engine reviewer: generators v1 to v4 over 8 seeds write no block outside that set; hand-placed cobblestone, planks, glass, wool, TNT, obsidian and sponge are found; terrain is ignored; 500 chunks cost 27 ms. Obsidian and wet sponge made by fluids count as "placed": harmless.
  - Multiplayer: the client does not hold all chunks. Give the hotbar and inventory blocks only.
- **Version.** CLAUDE.md says `CLIENT_VERSION` is 4 and `MC_MIN_CLIENT` stays 3; `server/README.md:475` and the memory notes say the live minimum is 4. Check at rollout. A multiplayer extras write from a stale client replaces extras whole and would erase `stats`, `stickers` and `quests`. Only a bump to 5/5 prevents that, and the min check exists only in the multiplayer hello (`conn.go:297`): solo has no version gate.
  Because the gift is idempotent, **release R1 does not need the bump**. **Release R2 (stats, stickers, quests) does.** That is Julien's call. The full order is in `server/README.md:103-116`: bump, build site, curl-verify the bare URL after Cloudflare, rebuild the bots (they send `CLIENT_VERSION`, `bot-client.ts:802`; six units already fail on the bot-brain worktree at SDK v3), edit `MC_MIN_CLIENT` in the env file, restart. The mod host (`mcmod-siege`) needs no rebuild (`conn.go:434`).
  Rollback: put the old `index.html` back and purge `/minicraft/` BEFORE lowering the minimum, or the old bundle is refused by the server.

## 6. Assets and credits

- 116 images load through Vite as hashed assets (`import.meta.glob(... ?url)`, the pattern of skins and sounds). No size budget exists today (`dist/assets` is 12 MB). Ship about 128 px WebP, about 10 KB each.
- **The glob lives in `src/ui/`, never in `src/data/earn/`.** `src/game/inventory.ts` and `src/game/research.ts` are on the mod-host and bot SDK allow-list, and the guard throws on `import.meta.glob` and `?url` (`guard-plugin.ts:41`). If a data file imported the glob, `npm run build:modhost` would fail. Data holds art names only. (Read in the code; the build was not run.)
- Add `docs/ai-art.md`: model, prompts, date, file list (the pattern of `SOURCES.md` for sound). The legal question for generated images is Julien's. The block textures stay CC BY-SA in `CREDITS.md`.
- The 1024 px originals are not committed (139 MB with the research set). They stay outside git (`.git/info/exclude`).
- The Block Book uses the existing block textures (the atlas uses 536 of 1024 cells).

## 7. Documentation

Update `docs/crafting.md`, `docs/inventory.md`, `docs/multiplayer.md`, `docs/protocol.md` (extras fields, version), `README.md`, and add `docs/earn-blocks.md` (the rule, the data files, how to add a recipe, a research, a sticker, a quest). `crafting-docs.test.ts` pins parts of the docs.

## 8. Tests (every new test must be able to go red)

Baseline today (unmodified, agent runs): root 4263 tests, 4259 pass, 3 skipped, 1 fails; two root files fail for reasons that are not ours:
`api/src/sessions.test.ts` (missing package `maxmind`) and `mods/siege/siege.sim.test.ts:736` (a wall-time test, 8.77 ms against 8 ms, passes alone). `npm run smoke:crafting` already fails: "three craft tabs in order" expects 3 tabs and finds 6 (`scripts/crafting-smoke.ts:171`); its lines 178-180 (at most 10 cards per tab, no page scroll) also contradict this design. Fix both in the Craft phase.

Tests that go red under the new rule and are updated on purpose (agent mutation run):
`inventory.test.ts:16,41,72,117,128,133`; `counted.test.ts:13`; `place.test.ts:58`; `craft-model.test.ts:47,73`; `craft-apply.test.ts:36,46`; `base-items.test.ts:65,79,104,127`; `craft.pack-off.test.ts`; `recipes.nopack.test.ts`; `crafting.nopack.test.ts`; `craft.nopack.test.ts` (2); `parity.shipped.test.ts` (2). The golden `src/mods/nopack.golden.json` (66 counted names, 17 recipes) is regenerated with `capture:golden` (it runs only with `MC_NO_SHIPPED=1` and refuses unless `BLOCKS.length` is 1010) in the flip phase.

New tests (patterns from the repo: run the mutant, hand-typed witness sets, "catches X" comments):
1. **Coverage.** Call the rule function with the flag FORCED ON over all core rows (with the flag off the test is vacuous: the reviewer ran it on today's build and got green with 0 recipes). Each counted block is mined (present in a generated sample) or has a main recipe. Witness: a hand-typed list of 20 blocks across all groups. Pin `NO_SOURCE_OK` to the four never-generated names, from generated chunks, both directions.
2. **Graph and shape checks**, ported from `build.mjs`: every recipe and cost works with its own ancestors; no cycles; backup rows do not loop; integer counts at least 1; non-empty `needs`; no `treasure_block` as input; tier in 1..7; stat in its list; scholar n at most the paid-card count; every `switch` over a rule kind has a default that fails. **The 28 seeded faults of `mutants.mjs` become test cases**, each applied to a copy of the data and required to fail with its message. The old checker caught only 5 of the 5 seeded faults and 6 of 19 new ones; the new one catches 28 of 28.
3. **Quests.** Order, cycle and unknown-`after` checks (mutants included). Latching is tested at the STORE (merge never removes), not in `evaluate`, which returns only new ids.
4. **Stickers.** Each rule kind has a fixture that earns it and one that is one step short. "Either ore variant" has a fixture for each variant.
5. **Counters.** Test the real `src/game/stats.ts` and a wiring check that `main.ts` calls it (`tnt-tiers.test.ts:16-22` and `toys-loop.test.ts:38` wire `onBlocksRemoved` by hand and stay green if `main.ts` is never wired). Shape place counts N. Remote edit counts 0. Shift-replace mines 0.
6. **Persistence.** API round trip keeps `player.stats/stickers/quests/earn`; `keepStoredExtras` and `fillMissingFrom` carry them over from an old client; `samePlayerAndMode` sees them; `playerSave`, `resolvePlayerExtras`, `extrasNow`, `cleanExtras` keep them; `/health` reports `earnField`. Mutant: remove one field from one whitelist; each must go red.
7. **Gift.** Runs once; not in unlimited worlds; not when `earn` is set; not before `EARN_ALL`; a new world is born marked; `max(have,16)` never lowers a count; the scan finds a placed brick and ignores terrain, on worldgen v1 to v4 samples.
8. **UI view-models.** Locked card shows a silhouette; Make max is the min of `floor(have/need)`; tab strip fits at 1024×600; tree layout has no node overlap; branch view shows only that branch.
9. **Rule scope.** A worldgen 1 or 2 world keeps the old rule; a variant row is not counted; `craftedBlockSlot` never overwrites the held block.

## 9. Releases and phases

The order reviewer proposed three releases. This design takes them, with the persistence work first.

**R0 — API only (deploy pre-authorised).** `player` schema fields, `keepStoredExtras` carry-over, `/health` `earnField`, `deploy.sh` verify. No site change.

**R1 — site: the rule and the content.** Phases, each merging green with `EARN_ALL = false` until the last:
1. Data: `src/data/earn/` (recipes in `EARN_RECIPES`, research, achievements, quests, art names), the data tests of section 8 (1, 2, 3).
2. Client persistence pass-through: all whitelists of section 5 accept `stats`, `stickers`, `quests`, `earn`, and the dual/stale-tab carry-over (`fillMissingFrom`). Tests 6.
3. Craft screen at scale: wrapping tabs, scrolling, silhouettes, Make max, `craftedBlockSlot` fix, dots. Fix `smoke:crafting`.
4. Research tree: branch view and map.
5. Start kit, gift, new-world hotbar, flip `EARN_ALL = true`, update the red tests, regenerate the golden, docs, `docs/earn-blocks.md`.

**R2 — site: the progress layer.** `src/game/stats.ts`, `evaluate`, toast queue, Stickers screen, Block Book, quests and tracker. The version bump 5/5 and the bot rebuild belong here (Julien).

**R3 — site: art.** 116 images, `docs/ai-art.md`. The UI must work with missing images.

Rollout is Julien's: the site, the version bump and any live-server step are not authorised. Tests touch no live data. `main` is 355 commits ahead of `origin/main` and `earn-blocks` exists only locally: nothing is backed up until Julien pushes.

## 10. Risks and open questions

- R1 Pace is unmeasured. A time simulation was tried and thrown away. `RESEARCH_COST_SCALE` is the knob. Julien watches Noah and tunes.
- R2 Complexity for a 7-year-old. Mitigation: icon-first screens, the tracker, the one-branch view, quests as the tutorial, branches that can merge (Garden, Ocean, End), study blocks that can go.
- R3 Block Bomb glass faucet (4.1).
- R4 A stale multiplayer client erases new extras until the version bumps (5). R2 needs the bump.
- R5 The multiplayer gift is weak (hotbar and inventory only).
- R6 `evaluate` cost is from a stand-in. The real function is not measured.
- R7 Toast bursts when an old world first loads. The queue and the "3 new stickers" summary handle it.
- R8 NOT TRACED: whether all 322 outputs exist in the catalog and the atlas (the data checker reads the 381-row dump, which includes them; the engine side was not run).
- R9 The build bots are not affected (they place with `free: true`, `bots/src/builder/builder.ts:71`). The brain bot keeps its own inventory and gains counts only for `WORLDGEN_BLOCKS`. They are affected only if `RECIPES`, `WORLDGEN_BLOCKS` or `CRAFTED_ONLY` change: the design leaves all three unchanged.
- Open for Julien: (a) do any must-mine worlds on worldgen 1 or 2 exist (D10)? (b) The Block Bomb question. (c) The version bump timing. (d) The legal record for generated art.
- NOT TRACED: bots' own tests; multiplayer craft accounting of a quantity; cheat codes in multiplayer; localStorage quota in a real browser; `docs/persistence.md`; whether a friend can see his stickers (it must show no comparison); `npm run build:modhost` against the SDK guard.

## 11. What gate 1 found, and what changed

| Finding (lens) | Change |
|---|---|
| Two stickers could never be earned: plain `diamond_ore` and `redstone_ore` are never generated, and the checker trusted a list (kid, rigour) | Ore stickers take either variant. "Mined" means present in generated chunks. A reverse check pins `NO_SOURCE_OK`. |
| The checker missed 13 of 19 new faults (rigour) | Hardened. 28 seeded faults, all caught. |
| `EARN_ALL` did not protect: one new `RECIPES` row changed the live rule, 24 tests red (order) | `EARN_RECIPES` is a separate list. |
| The phase order put persistence after the features (order) | Persistence pass-through is phase 2 of R1 and R0 is API-only. |
| A stale tab can run the gift twice; `fillMissingFrom` missing (order) | `max(have,16)`, born-marked worlds, `fillMissingFrom` in the list. |
| Coverage test is vacuous while the flag is off (rigour) | The test forces the rule on. |
| The counter funnel is not importable (rigour) | New module `src/game/stats.ts`. |
| Latching test could not go red (rigour) | Tested at the store merge. |
| Make-8 quests lose progress and cost 48 ore; gather quests unfinishable; 37 cards no quest; 8 quests at once (kid) | `made` is latched and "make one"; gather quests removed; any card pinnable; one auto-pinned. |
| Full tree unreadable for a child (kid) | Branch view by default. |
| Red and amethyst needed too early; hard names (kid) | Granite counts as red; Ice and Tint drops amethyst; 12 names and 4 lines simplified. |
| Emerald sticker, obsidian card, sculk card unclear or scary (kid) | Redrawn. |
| Worlds on worldgen 1 or 2 have no logs or coal (kid, engine) | D10. |
| Tab strip is 17, does not fit at 1024 px (engine) | Wrap, shorter grid, a test. |
| `craftedBlockSlot` overwrites the held block (engine) | Fixed. |
| Rule would count 29 variant rows; counts were 381 and 67 (engine) | Core ids below 1100 only: 380 and 66. |
| Save whitelists missing from the spec (engine) | Section 5 lists them. |
| Art glob would break the mod-host build (engine) | Glob in `src/ui/`. |
| Version premise stale; bump needs bots rebuild; no readable API marker; no rollback (order) | Section 5 and 9. `earnField`. |
| Tests and golden had no owner phase; `smoke:crafting` already red (order) | Section 8 and 9. |
| Gift scan idea | Confirmed sound (engine): 27 ms for 500 chunks, v1 to v4 clean. |
| Branch conflicts | None. Five unmerged branches touch none of the files (order). |
| Citations wrong in v1 (rigour) | Corrected: area sizes `crafting.data.ts:64-71`; craft frame `main.ts:696`; cap in `server/internal/proto/mods.go:118`; core research cards sit on the Build tab, there is no Research tab. |
