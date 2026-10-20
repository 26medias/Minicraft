# Earn every block

In an earn world a player must mine or craft every block before he can place it. Research cards unlock the recipes.
Design: `docs/superpowers/specs/2026-10-18-earn-every-block-design.md`. Plans: `docs/superpowers/plans/` (plans 1 to 7 are built; the R2 layer of plan 6 ships dark).
The crafting basics are in `docs/crafting.md`. The save fields are in `docs/persistence.md`.

Every number in this file was computed from the data on 2026-10-19 (a node script over `src/data/earn/`), not typed from memory.

## The rule

An **earn world** is a must-mine world made with worldgen 3 or newer. `earnWorldFor(flag, mustMine, genVersion)` in `src/data/earn/flag.ts` is the one place that decides it.
Every other part asks it: the rule, the gift, the start kit, the branch tabs, the quest tracker.
Unlimited worlds and must-mine worlds on worldgen 1 or 2 keep the old rule. Worldgen 1 and 2 write no logs and no coal, so a player there could not start (D10).

In an earn world **380 blocks are counted** (`earnCountedNames()` in `src/data/earn/rule.ts`): every block of the core catalog (ids below 1100)
except air, water, lava, bedrock and the treasure block, and except retired rows, variant rows and item-only blocks. A counted block at 0 cannot be placed.
Pack blocks follow the pack rules, not this rule.

A player gets a count in two ways:
1. He mines the block (+1 for each block his actions remove, as in `docs/crafting.md`).
2. He crafts it. **322 recipes** make blocks: **314 main recipes**, one for each counted block that is not in the worldgen list and has no old core recipe,
   and **8 backup recipes** (`alt`) for blocks that only some biomes write (red sand and seven terracotta kinds).
   A recipe is hidden behind a research card, except 10 start recipes that need no card.
   **27 recipes are known at the start**: the 10 start recipes and the 17 recipes of the three free root cards (5 of Axe Work, 7 of Stone Cutting, 5 of Workshop Tools). They sit on the Start tab of the Craft screen (see "The Craft screen").

The other 66 counted blocks have no earn recipe: 56 are in the worldgen list (`WORLDGEN_BLOCKS`) and 10 are made by the old core recipes
(`tnt`, `big_tnt`, `mega_tnt`, `slime_pad`, `launch_pad`, `fireworks`, `tunnel_tnt`, `block_bomb`, `flatten_tnt`, `lake_tnt`).

**4 counted names are never written by worldgen** and have no recipe: `redstone_ore`, `diamond_ore`, `deepslate_coal_ore`, `deepslate_emerald_ore` (`EARN_NEVER_GENERATED`).
Nothing in the design needs them. They stay unobtainable in an earn world, and no cost chip leads with them. `coverage.test.ts` pins the four in both directions.

## Research

**54 research cards** in **11 branches** (Wood, Stone, Colors, Ice and Glass, Metal, Nether, The End, Light, Garden, Ocean, Workshop).
**3 cards are free roots** (`wood_strip`, `stone_cut`, `work_tools`): a world learns them when it is born or gifted. The other **51 cards cost blocks**.
A card may need other cards first (`requires`). Learning a card is a craft of its research recipe, so the craft code, the toast and the sound are reused.
Each branch is a Craft tab `earn:<branch>`. The 54 cards, the three roots too, stay on the tab of their branch. The recipes known at the start are on the Start tab, not on a branch tab.
The Research tab of the I screen shows the cards as a tree.

**A research card does not spend a station.** 42 cards name a station in their cost: `crafting_table`, `furnace`, `loom` or `smithing_table` (`EARN_STATION_BLOCKS` in `rule.ts`, count 1 each).
The player must HOLD the station (`canCraft` is unchanged), but `craft()` does not take it when the output is a research card. A block recipe or a pickaxe recipe that names a station (`e_smoker`, `e_blast_furnace`, `e_crafter`) still spends it.
Playtest: learning Shiny Stone took his crafting table from 1 to 0.

The cost knob was not built: `RESEARCH_COST_SCALE` does not exist in `src/`. To scale the costs, edit the `needs` lists in `research.earn.data.ts` and `recipes.earn.data.ts` by hand
(see "How to tune"). Julien wants to watch Noah play before he tunes anything.

## The data (`src/data/earn/`)

Hand edited (the source of truth since the one-time export; `README.md` in that folder explains why):

| File | Holds |
|---|---|
| `branches.data.ts` | the 11 branches and their tab definitions, and the Start tab (`EARN_START_TAB`, `EARN_START_TAB_DEF`) |
| `recipes.earn.data.ts` | the 322 block recipes |
| `research.earn.data.ts` | the 54 research cards, their parents, their costs, the sentence a child reads |
| `achievements.earn.data.ts` | the 58 stickers (5 groups). Not shown yet (see "What is not built") |
| `quests.earn.data.ts` | the 38 quests, the birth kit, the order the chains open in |

One more file is NOT hand edited: `where.data.ts` is written by `npm run earn-where` (see "The info bubble").

Code that reads them: `earn.ts` and `earn-research.ts` (rows to `Recipe`; `earn.ts` puts a recipe known at the start on the Start tab and lists the first-hour blocks first), `rule.ts` (the 380), `flag.ts` (the switch), `earn-check.ts` (the checker), `types.ts`.
The earn lists are NOT part of `RECIPES` or `CORE_RESEARCH`: the bots read `RECIPES`, and a row added there would change the old rule.
Recipe ids start with `e_` (a backup row ends with `_b<i>`). Research ids are plain.

## How to add a recipe, a card, a sticker or a quest

1. Edit the data file by hand. Use a new id. Never rename or remove an id (see "Ids are save data").
2. Run `npx vitest run src/data/earn`. This runs the checker on the real data (`earn-check.test.ts`: it must find no problem), the checker on **64 mutants**
   (`earn-check.mutants.test.ts`: 64 seeded faults, and each one must be caught), the coverage test and the id pins.
3. A recipe for a new block needs a card (or `research: null`), a branch, and a cost whose blocks the player can get. The checker looks for cycles in the research tree, the recipes and the quests, and for first-hour quests that ask for blocks a new player cannot get.
4. `earn-check.test.ts` also pins the counts of the spec table (322, 314, 8, 54, 51, 58, 38 and the cost-shape counts). A new row changes them. Update that test on purpose, in the same commit.
5. Words a child reads must pass `lintKidString` (`earn.data.test.ts`).
6. Run the Craft smoke scripts if the change touches the screens (see "Smoke tests").
7. A test that scans the text of `main.ts` (`earn-wiring.test.ts`, `place-hint.test.ts`) blanks the comments first (`stripComments` in `src/game/strip-comments.test-utils.ts`), so a commented-out line cannot satisfy it.

The checker is a port of the design source in `docs/superpowers/specs/earn-blocks-draft/`. That folder is history: its own checker can pass while the data has drifted. Use `earn-check.ts`.

## The flag and the dev override

`EARN_ALL` in `src/data/earn/flag.ts` is `true` (since the flip, 2026-10-19). Set it to `false` to turn the rule off again: no world is then an earn world.
Dev builds only: `localStorage['minicraft:earn'] = '1'` turns the rule on and `'0'` forces it off (a smoke script uses `'0'` to make a world under the old rule).
A production build folds `import.meta.env.DEV` to false, so the override does not exist there.
Warning: a dev build still writes to the production save API. Use the override only with the network blocked, and never on a world that matters.

## Birth and gift

**A new earn world (the birth kit, `earn-birth.ts`).** The inventory is 16 `oak_log` and 2 `coal_ore`. The three free root cards are learned. The hotbar is
`grass_block`, `dirt`, `stone`, `sand`, `oak_log` in slots 1 to 5, then four empty slots. The world gets `earn = { v: 1 }`.
In multiplayer a world is "new" for a player when his stored extras have no hotbar, no inventory and no earn mark. A key that exists keeps its count (the treasure block).
An earn mark is a record with a `v` (`isEarnMarked`): `earn: {}` is NOT a mark, so it gets the birth or the gift like no mark.

**An old earn world (the gift, `earn-gift.ts`).** A must-mine world on worldgen 3 or newer that was made before the flip has no `earn` mark. On the first load it gets one gift, once:
- Solo: a scan of the saved chunks counts the blocks that worldgen never writes. For each counted name that has no key in the inventory the player gets `min(16, found)`.
- Every block in the hotbar that has no key gets 16.
- A name that already has a key is never touched, even at 0.
- The three free roots are learned, and `earn = { v: 1 }` is saved. The mark stops a second gift.
- Multiplayer: no scan. Only the hotbar blocks are given. The gift is weak there on purpose.

## The Craft screen

- **The Start tab.** The Craft strip of an earn world has **18 tabs**: Start, the 4 core tabs, the 11 branch tabs and the 2 tabs of the siege pack. Start is FIRST (before Pickaxes) and the Craft screen opens on it.
  Its icon is the crafting table. It holds the **27 recipes known at the start**: no research card, or a card of the three free roots. A recipe of the first-hour blocks comes first, in quest order
  (Oak Planks, Crafting Table, Cobblestone, Furnace, Stone Bricks, Glass), so the table is on the first screen at 1280x720 and at 1024x600. No research card is on it.
  `worldCraftTabs` in `src/ui/craft-model.ts` puts the Start tab first; the other worlds keep their list. The Start tab can carry a green dot like any tab.
- **The search box.** An earn world has a text box, the last item of the tab strip (a row of its own at 1280x720; at 1024x600 it fills the free part of the second row of tab buttons, so the grid keeps its height), with the hint `Search`. While it has text, the grid shows every recipe and research card whose TITLE has the text (`searchCraftCards`,
  the same `matchesSearch` as the Blocks tab), from ALL tabs, in list order. No tab button is lit. A locked card still shows locked and a tap still opens its research. No match shows `Nothing found.`
  A tab tap, a pointed card, and closing the screen clear the text. Keys typed in the box never reach the game (the Blocks box rules: a held letter does not repeat, an IME composition only types);
  Esc clears the text, then closes the screen; Enter does nothing (cheat codes are for the Blocks box only). The box does not take the focus when the Craft tab opens: a tap on it does.
  The box does not exist in a world that is not an earn world.
- **Where a tap goes (`pointAt`).** One method of `Inventory` shows a place: a recipe (`craft`: its tab, the search cleared, the card scrolled into view and framed), a research card, or a Craft tab as it is (`craft-tab`).
  A step of the Quests board, the tracker, a grey tile of the Blocks tab and the I key all use it (see below).
- **The I key points at what he needs.** The tracker cannot be tapped while the mouse is locked. So `openInventory` in `main.ts` asks `openPointing(lastPointedKey, trackedView)` (`quest-model.ts`):
  when the tracked target (the pin, or the next quest) is NOT the one the screen was last pointed at, the screen points at it once. The first I of a new world opens the Craft tab on Start (the first quest, Dig, has no recipe);
  after Dig it shows the planks, then the Crafting Table card. The same target at the next open leaves the screen as he left it. A tap on the tracker records its target too.
- **A grey block tile.** In the Blocks tab of an earn world, a tile at count 0 that can be made opens its recipe in the Craft tab, or the Research card when the recipe is locked (`blockTileTarget` in `craft-model.ts`).
  A tile with a count goes to the bar, and a block with no recipe (stone) goes to the bar, as before.
- **Make 1 and Make max.** A block card has Make 1. After the stone pickaxe it has Make max too, when he can make 2 or more. Make max stops at **16 crafts** (`MAX_QTY` in `src/game/crafting.ts`),
  so a bag of logs is not all burned at once (playtest: 30 logs became 124 planks and 0 logs). The button label is the total blocks (`×(qty × outputCount)`).
- **Far padlocks collapse.** In an earn world a branch tab (`earn:<branch>`) draws the cards that are not locked, and the locked cards that are one step away. It counts all other locked cards in one plain tile at the end, `+N later`.
  `collapseLocked` in `src/ui/craft-model.ts` decides: a locked card stays when the research card it waits for (the first one he has not learned) can be learned now, because all its parents are learned.
  This holds for a locked block card and for a locked research card (a research card is locked because a parent is missing, so its gate is that parent). The card the tracker points at is always drawn.
  With only the 3 roots the Colors tab draws 9 of its 104 cards and `+95 later`. Core tabs, pack tabs and worlds that are not earn worlds do not change. The dots, the ready list and the tab list use all recipes.
- **A tap on a locked card** opens the Research tab with the card that unlocks it selected (earn world). A locked card of a pack keeps the old jump to the Craft tab of its research.
- **Count 0.** The first refused place of each block name in a session shows the toast `Make it first. Press I.` (earn world only, `src/game/place-hint.ts`; not the `cheat` toast kind).

## The info bubble

A player could not tell how to get a block (playtest, 2026-10-20: the Shiny Stone card asks for 6 granite, 6 diorite and 6 andesite, and nothing said whether to mine them or craft them).
In an earn world the mouse over a block picture opens an **info bubble**: a small card with the picture and the name of the block, then these lines (every text passes `lintKidString`):
- `You have 12.` or `You have none.`
- How he gets it: `Mine it.` (worldgen writes it), `Make it.` (a recipe), `Mine it or make it.` (both: red sand and the terracotta kinds), or, for the four blocks that worldgen never writes,
  `You cannot find this one. Look for <the deepslate or the plain kind>.` (`redstone_ore` points to Deepslate Redstone Ore, `diamond_ore` to Deepslate Diamond Ore, `deepslate_coal_ore` to Coal Ore, `deepslate_emerald_ore` to Emerald Ore).
- Where: `Near the surface.`, `Under the ground.`, `Deep underground.` or `From trees.` (a name that ends in `_log` or `_leaves`), and `Rare.` after it for a rare block. A very common block (stone, deepslate) says `Easy to find. Dig down.` instead of its place. It comes from the where table below.
- When a recipe makes it: `You can make it now.`, or `Missing: 3 Granite, 2 Sand.` (the shortfall only, the first accepted block of each need; a list over 12 words is cut and ends with `and more.`),
  or `Learn <card label> to make it.` when the recipe is locked.
- Water and lava: `Free: place it any time.` Any other block that is not counted (bedrock, a pack block) gets no bubble.

For granite, diorite and andesite the bubble says `You have none.`, `Mine it.`, `Deep underground.` For polished granite at the start it says `Make it.` and `Learn Shiny Stone to make it.`
For the crafting table it says `Make it.` and `Missing: 4 Oak Planks.` (or `You can make it now.` with 4 planks).

**Where it shows.** Mouse enter shows it, mouse leave hides it; a tab switch, Esc, closing the screen, a new count and opening the screen hide it too. The hooks (all in an earn world only; no other world builds the bubble):
the Blocks tiles; on a Craft card the output picture, the title and each ingredient chip (the bubble names the FIRST accepted block of the chip: Oak Planks for the five kinds); the dim picture of a locked card;
the Research cost chips and the card pictures (the block of the card icon); the quest tracker rows; the hotbar slots of the I screen. In an earn world these elements have no `title`, so the browser draws no second tooltip (they keep an `aria-label`).
Every other world keeps its `title` tooltips and builds no bubble. The tracker is under the I screen and the pointer lock hides it in play, so it only shows a bubble while the mouse is free.

**Where it sits.** One element, `.info-bubble`, a child of the page container (not of the I screen root, so the tracker can use it). `position: fixed`, `pointer-events: none`, `z-index: 22`.
`placeBubble` (`src/ui/info-bubble.ts`, pure) puts it below the anchor when it fits, else above, centred and then moved 8 px inside the window; it is at most 280 px wide and never wider than the window minus 16 px (the owner's window is about 470 px wide).
When neither side has room it may cover the anchor. It can cover the text next to the anchor (the card name over a Research chip): the smoke checks that it does not cover the anchor itself.

**A tap on a chip** (`chipTarget` in `src/ui/block-info.ts`). A block with a main recipe (a main earn row, or an old core recipe such as TNT) that is not locked: `pointAt` that recipe in the Craft tab. A block whose recipe is locked: `pointAt` the research card
that unlocks it. A block that is only mined, one that only a backup row makes, one nobody can get: no target, so the bubble opens and stays 4 seconds (`BUBBLE_HOLD_MS`); any later hover, hide or tab change ends it early.

**The where table** (`src/data/earn/where.data.ts`). It is written by `npm run earn-where` (`scripts/earn-where.ts`), never by hand. The script generates worldgen 3 chunks for 3 seeds and 24 x 24 chunks each (the sample of `coverage.test.ts`),
and for every block of the 380 that worldgen writes it measures the depth below the local surface (the surface of a column is its highest cell that is not air and not water; a tree top is the surface).
`classifyWhere` (`src/data/earn/where.ts`) makes the word: `surface` when at least 50 percent of the cells are within 3 of the surface, else `under` when the median depth is 30 or less, else `deep`; `rare` when there are fewer than 2 cells per chunk; `common` when there are 3000 cells per chunk or more (only `stone`, 18093 per chunk, and `deepslate`, 7855; the next is `tuff` at 1422). The bubble says `Easy to find. Dig down.` for a common block (`Easy to find.` when it is `surface`), not its place.
The table has **52 rows** (the counted blocks that worldgen writes): 16 `surface`, 12 `under`, 24 `deep`, and 10 of them `rare`. Examples from the run of 2026-10-20: `grass_block` surface (83 percent near the surface), `oak_log` surface (60 percent), `granite`, `diorite`, `andesite` and `stone` deep
(median depth 69, 71, 71 and 45; stone is common, so its text is not `Deep underground.`), `coal_ore` under (median 30, the edge of the band), `dirt` under, `deepslate_diamond_ore` deep (median 115). The script prints every block with its numbers; run it again after any worldgen change.
`where.data.test.ts` checks that the rows are exactly the counted blocks that worldgen writes, spot checks, and that a small fresh sample (one seed, 8 x 8 chunks) still classifies the common blocks as the table does (a stale table fails it).
`where-measure.ts` imports the engine: nothing in the game bundle or the mod host imports it or the table's script.

## The tracker and the board

- The **quest tracker** is one pinned item at the left edge of the screen (`quest-tracker.ts`). A tap opens the I screen on the card or recipe it names (`questTarget` in `quest-model.ts`; for a quest with no recipe, Dig, the Craft screen on the Start tab).
  The x button hides it. The choice is kept in `localStorage['minicraft:tracker-hidden']`, which may throw in a private window, so every access is in try/catch.
- The **Quests tab** of the I screen is the board (`quest-board.ts`). It shows the next quest of at most 3 chains, and the long goals after 8 other quests are done.
  Every first-hour step (done or not) and every chain card is one tap target (`role="button"`): a tap opens the thing to do through `questTarget`, the same function the tracker uses
  (a `have` or `made` quest opens the recipe of its block, a `pickaxe` quest the pickaxe, a `learn` quest the Research card, a quest with no recipe the Start tab). A test checks it for all 25 R1 quests.
  A quest or a card can be pinned, with the small Pin button, which does not trigger the tap. The pin is saved in `player.quests.pinned`.
- A `have` goal with a count of 1 (A Workbench, A Furnace) is also met when the inventory has a KEY for one of its names: he held it once and then placed it. The tracker row reads the same number (`haveProgress` in `quests.ts`).
- The long goal with the id `big_house` is the **Iron Pickaxe** quest (`Craft the Iron Pickaxe.`, goal: pickaxe tier 4). It was "A Big Palette" (hold 100 stone bricks), which rewarded hoarding. The id is historical and stays, because ids are save data.
- A toast says "Quest done: <label>!" when quests complete. The quest step runs after every change of the counts, the research or the tools.
- Of the 38 quests, 25 are `R1` (they read only saved state: counts, research, pickaxes) and 13 are `R2` (the 12 "make one" quests and Big Dig; they need the counters).
  `R1` is on in every earn world. `R2` is on only in an R2 world (`QUEST_RELEASES(earnR2On)` in `earn-flow.ts`, called from `main.ts`). With R2 off, no R2 quest is on the board.
- A crafted block goes to the bag, not to a hotbar slot, when no slot is free. The toast is "Made it! Find it in Blocks." (`BAG_TOAST`).
  A crafted block never replaces the block in his hand.

## Guardrails

No streaks, no daily rewards, no timers, no leaderboards, no random loot, no currency. Nothing can be lost or missed. Quests are suggestions with no failure: a done quest stays done.
Rewards are cosmetic. These systems exist only in earn worlds. Do not add another progression system (`CLAUDE.md`).

## Persistence and the order rule

Four optional `player` fields (`src/game/player-extras.ts`, `docs/persistence.md`): `stats`, `stickers`, `quests`, `earn`.
Each is a record or a list, at most 32768 bytes of JSON (`EARN_FIELD_MAX_BYTES`, equal to `api/src/schema.ts`; a test keeps them equal).
A field over the cap is dropped on load and left out of a save, so a save never gets a 400. A field is written once it has a value (the omit rule).
R1 writes `quests` and `earn`. `stats` and `stickers` are written only in an R2 world (see "R2" below). `EARN_R2` is false, so today no world writes them.
The multiplayer `extras` carry the same four fields (`ExtrasData` in `src/net/protocol.ts`). The server stores extras as opaque JSON.
The earn recipes and cards are applied on the player's own side and are not sent to the mod host (`main.ts`: the host takes 4 craft frames a second and a frame has no quantity).

**A stale tab in multiplayer.** The server replaces a player's extras whole, and an old bundle sends a fixed list of fields. A returning player on such a tab loses `earn` and `quests` from his extras. In R1 this is cosmetic: the gift runs again for the hotbar blocks that have no key, and `quests.done` is rebuilt from the state (R1 quests read only saved state). The R2 fields would be lost for good: that is why R2 needs the version bump.

**The old-client guard.** `keepStoredExtras` in `api/src/handlers.ts` carries a stored earn field over when a save omits it. An `{}` or `[]` that is sent replaces the stored value.

**ORDER RULE (the one that loses data if broken): the API must report `earnField 1` BEFORE a site with `EARN_ALL = true` is deployed.**
An API without the fields answers 200 and strips them. `DualAdapter` then adopts the stripped cloud copy (`src/persistence/dual.ts`) and the progress is lost with no message.

## Ids are save data

Research ids, recipe ids, quest ids and sticker ids become save data (`player.research`, `quests`, `stats.made`). `ids.golden.test.ts` pins them: 54 research, 322 recipe, 38 quest, 58 sticker ids.
It is a subset check: a new id passes, and a missing id fails with "An id is saved in players' worlds. Do not rename or remove it."

## Release steps for R1 (for Julien; an agent does not run these)

The API is already live (see step 2). R1 changes no server, no bot and no version: `CLIENT_VERSION` and `MC_MIN_CLIENT` stay as they are, and `git diff main...earn-blocks -- server bots packages` is empty. The merge is a fast-forward: `main` has not moved since `earn-blocks` branched from it (198b67c).

1. **Merge.** In the main checkout on `main` with a clean tree: `git tag pre-earn 198b67c`, then `git merge --ff-only earn-blocks`, then the same for `staging` (it equals `main`). Push nothing: `origin/main` is 355 commits behind and a push publishes them. `.claude/worktrees/menu-design` has uncommitted edits to `src/ui/ui.css` and `menu.test.ts`: rebase it after the merge.
2. **API.** DONE on 2026-10-19, from a clean worktree of `73e5513` (revision `minicraft-api-00012-siz`, `./deploy.sh --verify` printed `earnField 1`, `playLog 1`, `geo 1`). Check it again before the site: `curl -s https://minicraft-api-uv67ojrpvq-uc.a.run.app/health` must show `"earnField":1`. **Do not run `./deploy.sh` for R1.** The later change in `api/src/sessions.ts` (the play-log `earn` field, commit `48c348d`) is only used when R2 is on: deploy it with R2. Never roll the API back: an older API strips the earn fields.
3. **Decide the art line.** The release ships 116 AI-made images. `docs/ai-art.md` says the legal status is to be recorded by Julien.
4. **Build the site** in a clean worktree of the commit you ship (`git worktree add /tmp/mc-ship <commit>`, then `npm ci`) with the `set -e` subshell of `server/README.md`, "Geotags rollout and housekeeping", step 3. It passes `VITE_MINICRAFT_API_URL`, the multiplayer URL and the token on the command line, and ends with two `grep` checks. **Do not build with a plain `npm run build`:** without the API URL the site ships local-only (no cloud saves) and `check-dist` still prints `ok`. The build runs `check-dist --site-only` by itself.
5. **Save the live page before you replace it** (this is your rollback): `export CLOUDSDK_CORE_ACCOUNT=julien@leap-forward.ca; gcloud storage cp gs://noah.leap-forward.ca/minicraft/index.html ~/index.html.pre-earn`.
6. **Upload** exactly as in `server/README.md`, "Kingdoms rollout", step 1: the assets with `public, max-age=31536000, immutable`, then `atlas.png` and `atlas.json` with `no-cache, must-revalidate` (this release does not change the atlas: the files are identical), then `index.html` last with `no-cache, must-revalidate`. **Purge `/minicraft/` in Cloudflare at once after `index.html`.**
7. **Verify:** `curl -s https://noah.leap-forward.ca/minicraft/ | grep -o 'index-[A-Za-z0-9_]*\.js'` must show the new bundle hash. Then open the site once on Noah's laptop and watch him play before you tune any cost. Do not test on the live site in any other way.

**What he will see (D2, by design).** Every existing must-mine world on worldgen 3 or newer becomes an earn world on its first load: 314 blocks that were free now need a count, and a one-time gift gives 16 of each hotbar block and up to 16 of each block he placed. Worlds on worldgen 1 or 2 and every unlimited world do not change.

**Do NOT:** run `./deploy.sh` or roll the API back; bump `CLIENT_VERSION` or `MC_MIN_CLIENT`; set `EARN_R2 = true`; test on the live site; use a dev build with the dev override (it writes to the production API).

### Rollback of R1

The R1 rollback needs no API step and no server step.
1. Put the saved `index.html` back: `gcloud storage cp ~/index.html.pre-earn gs://noah.leap-forward.ca/minicraft/index.html --cache-control="no-cache, must-revalidate"`, then purge `/minicraft/` at once. The new assets stay in the bucket. The atlas is identical, so no atlas step.
2. A faster alternative: set `EARN_ALL = false`, rebuild and upload as above. The earn fields stay in the saves: `player-extras.ts` does not read the flag.
3. What the old bundle does with an earn world (tested with the real old code): it opens it without a crash, keeps the 380 inventory keys, applies the OLD rule (only 66 blocks counted: the other 314 are free again), and its next save drops `earn`, `quests`, `stats` and `stickers` from the browser copy. The cloud copy keeps them (the API guard `keepStoredExtras`). A world with no cloud copy loses them for good: the effect is cosmetic (the gift would give nothing, because every key exists, and quests recompute).
4. In multiplayer, the old bundle sends only the first 16 research ids that are not in its core list, and the earn ids fill those 16 places: a siege research id behind them is not sent to the mod host until the new bundle comes back.
5. The R2 rollback (a different order) is in the R2 section below.

## R2: counters, stickers and the Block Book (built, dark)

**Status: built and tested, and OFF. `EARN_R2` is `false` in `src/data/earn/flag.ts`. None of the release steps below is done.** The version bump, the bot rebuild and the server restart are Julien's.

**What it does.** In an R2 world (an earn world AND `EARN_R2`, `earnR2World()` in `flag.ts`) the game counts, awards stickers and shows two more tabs of the I screen.
- **Counters** (`src/game/stats.ts`, in `player.stats`): `mined` (named, non-air, non-liquid blocks that his own actions remove: single mine, area mine and blasts), `placed` (one per block written; a placing shape counts its cells; a shift-replace counts 0),
  `crafted` (blocks made, quantity included; a research card or a pickaxe counts 0) and `made` (the set of block names he CRAFTED at least once; at most 380). The counters live in the headless functions `applyRemoved`, `tryPlace`, `tryPlaceShape` and `applyCraft`.
  A mined block, a gift and a friend's block never go into `made`. A remote edit counts 0.
- **58 stickers** in 5 groups (`achievements.earn.data.ts`, engine in `src/game/progress.ts`, seven rule kinds). A sticker is latched: `mergeStickers` is a union, so a stale list cannot shrink `stickers`. Nothing is earned at birth.
  A sticker is cosmetic. It gives no block, no count and no card. A friend cannot see his stickers (extras reach the owner only).
- **The sticker toast** (`src/game/sticker-toast.ts`, kind `'sticker'`): one sticker at a time, `Sticker: <label>!`. When 3 or more wait at once (an old world loads, a cheat code) they merge into one toast, `<n> new stickers!`.
- **The Stickers tab** (`sticker-screen.ts`): the count `n / 58`, the 5 groups, an earned card has a check. **The Book tab** (`book-screen.ts`): the count `n / 376`. The Book lists the 380 counted blocks minus the 4 that worldgen never writes (`EARN_NEVER_GENERATED`), so 100 percent is reachable.
  A block he never held is a dark cube with no name, title or data attribute. A block is "held" once its key is in the inventory, even at a count of 0. Both tabs draw only while on screen. The Stickers tab draws the generated badges (plan 7); the Book draws block textures from the atlas.
- **Quests**: the 13 `R2` quests turn on.
- **Size**: a late-game `stats` (380 `made` names and three counters of 999999) is 6791 bytes of JSON; 58 sticker ids are 753 bytes. Both are far under the 32768 byte cap. A test pins `stats` under 8000 bytes.

**The flag and the dev override.** `EARN_R2 = false`. A dev build can set `localStorage['minicraft:earn2'] = '1'` to see it (it works only in an earn world: `minicraft:earn` set to `'0'` forces the rule off, and then R2 is off too). A production build has no override.
Warning: a dev build still writes to the production save API. Use the override only with the network blocked, and never on a world that matters.
A world that is not an R2 world saves no `stats` and no `stickers` key and shows no extra tab. A test runs a mine, a craft and a place with R2 off and checks the save.

**Guardrails.** No streaks, no daily rewards, no timers, no leaderboards, no random loot, no currency. Nothing is lost or missed. Stickers never compare players.

**Why it ships dark.** A stale version-4 multiplayer client rebuilds `player` from a fixed list of fields (`src/game/player-extras.ts`). It would erase `stats` and `stickers`.
So R2 needs `CLIENT_VERSION` 5 and `MC_MIN_CLIENT` 5, and a bot rebuild (spec §5; `server/README.md`, "Forcing a client update"). Today `CLIENT_VERSION` is 4 (`src/net/protocol.ts`).

**Release steps for R2 (for Julien; an agent does not run these). In this order. NONE of them is done.**
0. First, the R1 release above must be done: the API must report `earnField 1` before any site that writes the earn fields is deployed (the order rule). Check the live `/health`.
   Check the live `MC_MIN_CLIENT` in `~/minicraft-mp/env` too: `CLAUDE.md` says it stays 3, and the spec says other notes put the live minimum at 4. It was NOT checked here (an agent does not read that file).
   The play log also has a new field, `earn` (the week-one numbers; `docs/play-log.md`). The API must be deployed BEFORE the site, so the numbers are kept. Julien runs `./deploy.sh` (an agent does not). If the site goes first, nothing breaks: the old API strips the `earn` key, and the numbers are lost until the API is deployed. The API change is built and tested but NOT deployed.
1. Set `EARN_R2 = true` in `src/data/earn/flag.ts`.
2. Bump `CLIENT_VERSION` from 4 to 5 in `src/net/protocol.ts`. Build the site in a clean worktree and upload it by hand (the R1 step 3 above).
3. Check the bare URL after Cloudflare: `curl -s https://noah.leap-forward.ca/minicraft/ | grep -o 'index-[A-Za-z0-9_]*\.js'`. It must show the new bundle hash. If not, purge `/minicraft/` and check again. Do this BEFORE step 5.
4. Rebuild the bots (`npm run build:bot`). They send `CLIENT_VERSION`; an old build gets `OutdatedClientError` after step 5. The mod host `mcmod-siege` needs no rebuild (spec §5; the host hello checks `MinClientWithMods`, not `MC_MIN_CLIENT`).
5. Set `MC_MIN_CLIENT=5` in `~/minicraft-mp/env`, then `systemctl --user restart minicraft-server`. Never stop the server with SIGKILL.
6. **Rollback, in this order** (the other order is described in `server/README.md`, "Rollback"): (a) lower `MC_MIN_CLIENT` and restart the server FIRST; (b) put the old `index.html` back and purge `/minicraft/`; (c) roll back the code (`EARN_R2 = false`, `CLIENT_VERSION` 4).
   In the short window of (a), a stale version-4 tab can erase R2 extras. R2 is being rolled back, so this is accepted.

## Smoke tests

All run a local dev server with the network blocked, headless, muted. None touches the live site.
`npm run smoke:crafting`, `smoke:craft-layout`, `smoke:earn-first-hour`, `smoke:earn-discover`, `smoke:earn-reload`, `smoke:earn-r2`, `smoke:cheats`. They write screenshots to `smoke-out/`; never stage that folder. They wait up to 60 s for the home screen before the first click (cold starts timed out).
`smoke:earn-discover` (default port 5201) is the "stuck player" test: in a NEW world it finds and crafts a Crafting Table through each path with real clicks and no id (the Craft tabs, the search box, a tap on "A Workbench", the dim tile of the Blocks tab, the I key after the planks, a far card at 1024x600),
prints the number of actions of each path and fails over a budget (3, 4, 5, 6, 8 and 7 actions). Its path g checks the info bubble in a new earn world at 1280x720, 1024x600 and 480x800: the three granite-family chips of Shiny Stone, a Craft chip, a Craft title and a Blocks tile (the exact text, inside the window with an 8 px margin, at most 280 px wide, not clipped, not over the anchor), and the 4 second tap on the granite chip. It also checks that the Start tab is first and open, with no overlap, at 1280x720 and 1024x600. Before the Start tab the Craft-tab path took 17 actions and the other paths did not exist.
`smoke:craft-layout` counts the SHOWN cards of a branch tab and checks the `+N later` tile (the collapse), not every card of the tab.
`smoke:earn-r2` (default port 5189) turns R2 on with the dev override `minicraft:earn2` in one world and leaves it off in another. In the R2 world it mines 3 blocks and places 2 with real clicks, crafts planks and the Wood Pickaxe in the Craft tab, checks the counters, the stickers, the toast, the Stickers tab (58 cards) and the Book (376 tiles) at 1280x720 and 1024x600, and reloads. In the other world it checks that no R2 data and no extra tab exist. `SMOKE_MUTATE=r2off` skips the override: the R2 checks must then fail.

## How to tune

The cost of a card is its `needs` list in `research.earn.data.ts`. The cost of a block is its `needs` list in `recipes.earn.data.ts`. Edit the numbers by hand.
Then run `npx vitest run src/data/earn`. The checker looks for cycles and for costs that a new player cannot pay. The cost-shape counts in `earn-check.test.ts` may need an update on purpose.
Do not edit the old `RECIPES` or `CORE_RESEARCH` for this.

## What is built, and what is not

Built and on (R1, `QUEST_RELEASES(false)` = `{'R1'}` in every earn world): the rule (380 blocks), the 322 recipes, the 54 research cards, the Research tab, the Start tab and the Craft branch tabs, the Craft search box, the tappable quest steps, the I key pointing, the tap on a grey block, Make 1 and Make max, the birth kit,
the gift, the tracker, the Quests board (the 25 R1 quests), the id pins, the checker with 64 mutants, the collapse of far padlocks, the count-0 hint.

NOT built yet, and off (later plans):
- **R2 is built but OFF** (plan 6, tasks 1 to 6): the counters, the 58 stickers, the sticker toast queue, the Stickers tab, the Block Book and the 13 `R2` quests. See "R2" above. It needs the release steps there.
- **Built from plan 6, task 7:** the week-one numbers in the play log (client and API; `docs/play-log.md`). The API change is NOT deployed (R1 does not need it: the client sends no `earn` while R2 is off). The R2 browser smoke is built (`smoke:earn-r2`, task 8).
- **R3** (plan 7) is built: 58 sticker badges and 58 research emblems, 128 px WebP files in `src/assets/earn/`, loaded by `src/ui/earn-art.ts` (the only glob; data holds names only). Model, prompts, processing, file list and the open legal line: `docs/ai-art.md`. The block textures stay CC BY-SA 4.0 under `CREDITS.md`.
- `RESEARCH_COST_SCALE`: the cost knob was not built.

Open questions for Julien (from plan 5): do must-mine worlds on worldgen 1 or 2 exist (D10); the Block Bomb glass dome; the live `MC_MIN_CLIENT`; the legal record for the generated art.
