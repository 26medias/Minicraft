# Earn every block

In an earn world a player must mine or craft every block before he can place it. Research cards unlock the recipes.
Design: `docs/superpowers/specs/2026-10-18-earn-every-block-design.md`. Plans: `docs/superpowers/plans/` (plans 1 to 5 are built).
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

The other 66 counted blocks have no earn recipe: 56 are in the worldgen list (`WORLDGEN_BLOCKS`) and 10 are made by the old core recipes
(`tnt`, `big_tnt`, `mega_tnt`, `slime_pad`, `launch_pad`, `fireworks`, `tunnel_tnt`, `block_bomb`, `flatten_tnt`, `lake_tnt`).

**4 counted names are never written by worldgen** and have no recipe: `redstone_ore`, `diamond_ore`, `deepslate_coal_ore`, `deepslate_emerald_ore` (`EARN_NEVER_GENERATED`).
Nothing in the design needs them. They stay unobtainable in an earn world, and no cost chip leads with them. `coverage.test.ts` pins the four in both directions.

## Research

**54 research cards** in **11 branches** (Wood, Stone, Colors, Ice and Glass, Metal, Nether, The End, Light, Garden, Ocean, Workshop).
**3 cards are free roots** (`wood_strip`, `stone_cut`, `work_tools`): a world learns them when it is born or gifted. The other **51 cards cost blocks**.
A card may need other cards first (`requires`). Learning a card is a craft of its research recipe, so the craft code, the toast and the sound are reused.
Each branch is a Craft tab `earn:<branch>`. The Research tab of the I screen shows the cards as a tree.

The cost knob was not built: `RESEARCH_COST_SCALE` does not exist in `src/`. To scale the costs, edit the `needs` lists in `research.earn.data.ts` and `recipes.earn.data.ts` by hand
(see "How to tune"). Julien wants to watch Noah play before he tunes anything.

## The data (`src/data/earn/`)

Hand edited (the source of truth since the one-time export; `README.md` in that folder explains why):

| File | Holds |
|---|---|
| `branches.data.ts` | the 11 branches and their tab definitions |
| `recipes.earn.data.ts` | the 322 block recipes |
| `research.earn.data.ts` | the 54 research cards, their parents, their costs, the sentence a child reads |
| `achievements.earn.data.ts` | the 58 stickers (5 groups). Not shown yet (see "What is not built") |
| `quests.earn.data.ts` | the 38 quests, the birth kit, the order the chains open in |

Code that reads them: `earn.ts` and `earn-research.ts` (rows to `Recipe`), `rule.ts` (the 380), `flag.ts` (the switch), `earn-check.ts` (the checker), `types.ts`.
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

The checker is a port of the design source in `docs/superpowers/specs/earn-blocks-draft/`. That folder is history: its own checker can pass while the data has drifted. Use `earn-check.ts`.

## The flag and the dev override

`EARN_ALL` in `src/data/earn/flag.ts` is `true` (since the flip, 2026-10-19). Set it to `false` to turn the rule off again: no world is then an earn world.
Dev builds only: `localStorage['minicraft:earn'] = '1'` turns the rule on and `'0'` forces it off (a smoke script uses `'0'` to make a world under the old rule).
A production build folds `import.meta.env.DEV` to false, so the override does not exist there.
Warning: a dev build still writes to the production save API. Use the override only with the network blocked, and never on a world that matters.

## Birth and gift

**A new earn world (the birth kit, `earn-birth.ts`).** The inventory is 16 `oak_log` and 2 `coal_ore`. The three free root cards are learned. The hotbar is
`grass_block`, `dirt`, `stone`, `sand`, `oak_log` in slots 1 to 5, then four empty slots. The world gets `earn = { v: 1 }`.
In multiplayer a world is "new" for a player when his stored extras have no hotbar, no inventory and no `earn`. A key that exists keeps its count (the treasure block).

**An old earn world (the gift, `earn-gift.ts`).** A must-mine world on worldgen 3 or newer that was made before the flip has no `earn` mark. On the first load it gets one gift, once:
- Solo: a scan of the saved chunks counts the blocks that worldgen never writes. For each counted name that has no key in the inventory the player gets `min(16, found)`.
- Every block in the hotbar that has no key gets 16.
- A name that already has a key is never touched, even at 0.
- The three free roots are learned, and `earn = { v: 1 }` is saved. The mark stops a second gift.
- Multiplayer: no scan. Only the hotbar blocks are given. The gift is weak there on purpose.

## The tracker and the board

- The **quest tracker** is one pinned item at the left edge of the screen (`quest-tracker.ts`). A tap opens the I screen on the card or recipe it names.
  The x button hides it. The choice is kept in `localStorage['minicraft:tracker-hidden']`, which may throw in a private window, so every access is in try/catch.
- The **Quests tab** of the I screen is the board (`quest-board.ts`). It shows the next quest of at most 3 chains, and the long goals after 8 other quests are done.
  A quest or a card can be pinned. The pin is saved in `player.quests.pinned`.
- A toast says "Quest done: <label>!" when quests complete. The quest step runs after every change of the counts, the research or the tools.
- Of the 38 quests, 25 are `R1` (they read only saved state: counts, research, pickaxes) and 13 are `R2` (they need the counters). Only `R1` is on (`QUEST_RELEASES` in `main.ts`).
- A crafted block goes to the bag, not to a hotbar slot, when no slot is free. The toast is "Made it! Find it in Blocks." (`BAG_TOAST`).
  A crafted block never replaces the block in his hand.

## Guardrails

No streaks, no daily rewards, no timers, no leaderboards, no random loot, no currency. Nothing can be lost or missed. Quests are suggestions with no failure: a done quest stays done.
Rewards are cosmetic. These systems exist only in earn worlds. Do not add another progression system (`CLAUDE.md`).

## Persistence and the order rule

Four optional `player` fields (`src/game/player-extras.ts`, `docs/persistence.md`): `stats`, `stickers`, `quests`, `earn`.
Each is a record or a list, at most 32768 bytes of JSON (`EARN_FIELD_MAX_BYTES`, equal to `api/src/schema.ts`; a test keeps them equal).
A field over the cap is dropped on load and left out of a save, so a save never gets a 400. A field is written once it has a value (the omit rule).
R1 writes `quests` and `earn`. `stats` and `stickers` are written by nothing yet.
The multiplayer `extras` carry the same four fields (`ExtrasData` in `src/net/protocol.ts`). The server stores extras as opaque JSON.
The earn recipes and cards are applied on the player's own side and are not sent to the mod host (`main.ts`: the host takes 4 craft frames a second and a frame has no quantity).

**The old-client guard.** `keepStoredExtras` in `api/src/handlers.ts` carries a stored earn field over when a save omits it. An `{}` or `[]` that is sent replaces the stored value.

**ORDER RULE (the one that loses data if broken): the API must report `earnField 1` BEFORE a site with `EARN_ALL = true` is deployed.**
An API without the fields answers 200 and strips them. `DualAdapter` then adopts the stripped cloud copy (`src/persistence/dual.ts`) and the progress is lost with no message.

## Ids are save data

Research ids, recipe ids, quest ids and sticker ids become save data (`player.research`, `quests`, `stats.made`). `ids.golden.test.ts` pins them: 54 research, 322 recipe, 38 quest, 58 sticker ids.
It is a subset check: a new id passes, and a missing id fails with "An id is saved in players' worlds. Do not rename or remove it."

## Release steps (for Julien; an agent does not run these)

1. Merge `earn-blocks` into `staging` (only Julien merges). `CLIENT_VERSION` and `MC_MIN_CLIENT` do not change for R1.
2. **API first**, from a clean worktree of the commit you ship: `./deploy.sh`, then `./deploy.sh --verify`. It must print `ok: .../health -> earnField 1` and no `FAIL`.
   The R0 API commits are `b3115cd` and `73e5513`; `api/` has no later change. `gcloud` must be logged in with the account that owns `qs-trading`.
   Status on 2026-10-19: the agent could NOT deploy (the credentials of the usable accounts were missing or expired) and the live `/health` still had no `earnField`. Check it again.
3. Build the site in a clean worktree and upload it by hand (`docs/siege.md` steps 3 to 5, and `docs/persistence.md`): assets, then `atlas.png` and `atlas.json`, then `index.html`, then purge `/minicraft/` at once.
4. Open the live site once on Noah's laptop. Watch him play before you tune any cost.

## Smoke tests

All run a local dev server with the network blocked, headless, muted. None touches the live site.
`npm run smoke:crafting`, `smoke:craft-layout`, `smoke:earn-first-hour`, `smoke:earn-reload`, `smoke:cheats`. They write screenshots to `smoke-out/`; never stage that folder.

## How to tune

The cost of a card is its `needs` list in `research.earn.data.ts`. The cost of a block is its `needs` list in `recipes.earn.data.ts`. Edit the numbers by hand.
Then run `npx vitest run src/data/earn`. The checker looks for cycles and for costs that a new player cannot pay. The cost-shape counts in `earn-check.test.ts` may need an update on purpose.
Do not edit the old `RECIPES` or `CORE_RESEARCH` for this.

## What is built, and what is not

Built and on (R1, `releases = {'R1'}` in `main.ts`): the rule (380 blocks), the 322 recipes, the 54 research cards, the Research tab, the Craft branch tabs, Make 1 and Make max, the birth kit,
the gift, the tracker, the Quests board (the 25 R1 quests), the id pins, the checker with 64 mutants.

NOT built yet, and off (later plans):
- **R2** (plan 6): the counters (`stats.made`, `stats.mined`), the stickers (the 58 rows exist as data only), the Block Book, the 13 `R2` quests. Needs a `CLIENT_VERSION` bump.
- **R3** (plan 7): the generated art.
- `RESEARCH_COST_SCALE`: the cost knob was not built.

Open questions for Julien (from plan 5): do must-mine worlds on worldgen 1 or 2 exist (D10); the Block Bomb glass dome; the live `MC_MIN_CLIENT`; the legal record for the generated art.
