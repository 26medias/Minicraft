# Mods: packs, the Mod API and the hosts

This is the one place that explains the mod system. The design and the rulings (A1 to A16) are in
`docs/superpowers/specs/2026-10-09-mod-system-design.md`. Section numbers below are the spec's. The how-to for the pack
file itself (blocks, tiles, recipes) is in `mods/README.md`.

The mod system is built for the siege (spec B). It is also a small, general part of the engine. No real pack ships yet.
The only pack today is the test pack, `mods/_test/`, and it exists only when the dev flag is on.

## What a pack is

A pack is a folder `mods/<folder>/`. It adds these things to the game:

- blocks (plain, empty-only and facing blocks), each with code-drawn tiles;
- recipes, research and craft tabs;
- rules code. This is a small TypeScript module that runs at a fixed step and talks to the world only through the Mod API.

A pack is **compiled in**. There is no loading at run time. The engine always knows the blocks of every compiled pack
(ruling A1). A pack is **on or off per world**. When it is off, its recipes, research, tabs, inventory rows and rules are
hidden. Blocks already placed stay, still draw and can still be mined. Counts are kept.

In a multiplayer world every pack is off (ruling A2). `activePackNames(save, true)` returns `[]`.

The player switches a pack on in the **Mods** panel of the Esc menu (single player only). The panel is shown only when
at least one pack is compiled in. Its words avoid "mod" and "game". They use the pack's `label` and `blurb`.

## The layout

```
mods/<folder>/
  pack.ts          export default of ONE pure call; rows only, no ids typed by hand
  ids.json         block name -> first id, append-only, written by `npm run gen-mod-ids`
  ids.lock.json    the same entries, written by the generator only; a unit test compares the two
  rules/           TypeScript on the Mod API only (src/mods/types)
src/mods/shipped.ts   the hand-edited list of compiled packs (SHIPPED_PACKS); empty today
src/mods/registry.ts  ACTIVE_PACKS = SHIPPED_PACKS, plus the test pack when the dev flag is on
```

The folder name is only where the files live. The key is `PackDef.name`. It is the key for saves (`mods.enabled`), for the
pack's storage and the prefix of every tile. The test pack lives in `mods/_test/` and is named `probe`.

## Writing a pack: the worked example

`mods/_test/pack.ts` is the example. Read it next to this list.

1. **Tiles first.** `facingTiles('probe_shooter', 'iron_block', tint, icon)` returns the 12 tile names and the
   `DerivedTexture` rows of a facing block. `emptyOnlyTiles` does the same for an empty-only block (6 tiles). `plainTile`
   does it for a plain block (1 tile). Every tile is one real PNG from `src/assets/blocks` with a tint and a small
   picture. Never edit a PNG by hand.
2. **Blocks.** Three rows: `probe_shooter` (`form: 'facing'`, 8 ids), `probe_mine` (`form: 'empty-only'`, 2 ids) and
   `probe_ingredient` (`form: 'plain'`, `itemOnly: true`: an item that is never placed, like a mob drop). The rows hold no
   ids. The ids come from `ids.json`.
3. **Research.** One `ResearchDef`: `probe_research`, tier 1, needs 4 dirt. The engine turns it into a recipe on the tab
   `probe:research`. A pack that has research must declare a tab with the local id `research`.
4. **Recipes.** `probe_shooter` and `probe_mine`. Each has `requires: ['probe_research']`, so the card is locked until the
   player learns the research. The `tab` is a local id (`defence`). The engine names it `probe:defence`.
5. **Tabs.** `research` and `defence`, each with an `iconBlock`.
6. **Tracked blocks.** `trackedBlocks: ['probe_shooter']` asks the engine to keep an index of every placed shooter, so the
   rules can list them with `api.tracked()`.
7. **Rules.** `rules: probeRules` (from `mods/_test/rules/index.ts`). The test pack's rules record every call they get.
   When `probe_research` is learned (`onCraft`), they call `api.give(playerId, 'probe_ingredient', 8)`. Then the player
   can craft the shooter.
8. **Pure call.** All of this is built inside `buildPack()`. The file ends with
   `export default /* @__PURE__ */ buildPack();`. Every `definePack(...)` call is `/* @__PURE__ */ definePack(...)`.
   Without this the bundler keeps the pack inside the production bundle (`scripts/check-dist.ts` fails if it does).

To add a **real** pack:

1. Make `mods/<folder>/pack.ts` and `rules/` in this shape. Use ids in 1100 to 64999.
2. Run `npm run gen-mod-ids`. It writes `ids.json` and `ids.lock.json`.
3. Add the import and the pack to `src/mods/shipped.ts`.
4. Run `npm test`. The pack check (`src/mods/check.ts`) runs over every compiled pack. It checks ids, names, tiles, recipes,
   research, tabs, tracked blocks and the atlas budget.
5. Rebuild the atlas (`npm run build-atlas`, also run by `prebuild`). Re-upload it at deploy (see below).

Full rules for the pack file are in `mods/README.md`.

## Ids and `gen-mod-ids`

| Range | Use |
|---|---|
| 0 to 1099 | core (1010 to 1099 are free for core growth) |
| 1100 to 64999 | shipped packs |
| 65000 to 65099 | dev packs (the test pack); never shipped |

Rules:

- Ids are **never renumbered**. A block that leaves `pack.ts` keeps its ids reserved.
- `CatalogMax` stays 1009, the highest core id. A pack id is never at or below it. The multiplayer server does not know
  pack ids, and a test fails if a pack id is at or below 1009.
- `npm run gen-mod-ids [-- <folder> ...]` is **append-only**. It gives the next free ids inside the pack's `idRange`
  (8 for a facing row, 2 for an empty-only row, 1 for a plain row). It never edits or removes an entry. It refuses to run
  when `ids.json` and `ids.lock.json` differ.
- `npx tsx scripts/check-mod-ids.ts --base staging` compares both files with the copy at the merge base. It fails closed.
  Run it before a merge.
- A facing id is `base + facing + 4 * empty`. Facing 0, 1, 2, 3 is N, E, S, W. The first id of a row is the item: it keeps
  the row's name and is the only id that the inventory, the hotbar and recipes know (ruling A3, `baseIdOf`).

## The dev flow

```
npm run dev:devpack     build the atlas with the test pack's tiles, then start Vite with the dev flag on
npm test                root vitest (flag on, test pack compiled in) and the nopack project (flag off, production's shape)
npm run test:bot        the bot SDK build and its suites (no test pack)
npm run bots:test       the bots' suites
npx tsx scripts/check-dist.ts   a production build must hold no test-pack name (dist/ and the SDK dist)
```

`npm run build` runs `scripts/check-dist.ts --site-only` as its `postbuild` step, so a shell with `MC_DEVPACK=test` exported cannot ship the test pack in `dist/`. The
step checks `dist/` only: the SDK dist (`npm run build:bot`, then `npx tsx scripts/check-dist.ts` with no flag) and `npx tsx scripts/check-mod-ids.ts --base staging` are **manual steps
before a merge**.

**Warning: `npm run dev:devpack` overwrites `public/atlas.png` and `public/atlas.json`** with the atlas that holds the test pack's tiles (136 core tiles move). Run
`npm run build-atlas` (or any `npm run build`, whose `prebuild` rebuilds it) to get the normal atlas back. Never upload `public/atlas.*` after a dev run.

`npm run dev:devpack` blanks `VITE_MINICRAFT_API_URL`, `VITE_MINICRAFT_MP_URL` and `VITE_MINICRAFT_MP_TOKEN`. The dev
server then never talks to the real cloud save API or the live server. In the game, open a single player world, press Esc,
open **Mods** and switch **Probe** on. A world with the pack on gets the research tab, the defence tab and the
solo treasure block (see "The solo treasure" below).

`src/mods/devpack.ts` is the only file that reads the dev flag (`__MC_DEVPACK__`, with a `typeof` guard). The flag is
true in the root vitest project and with `MC_DEVPACK=test`. It is false in production, in the bot SDK and in the nopack
project. `scripts/mods-e2e.ts` runs the whole player flow in a headless browser on its own Vite port.

## How the engine hosts a pack

The engine does these things for a pack. Each one has a test.

- **Merge (spec §3.2).** `BLOCKS` is `dense([...BASE, ...CATALOG, ...EXTRA, ...packBlocks(ACTIVE_PACKS)])`. A facing row becomes
  8 block rows. Each variant has `variantOf` (the base name) and `variant` (`{ facing, empty }`). Tiles are merged into
  `DERIVED_TEXTURES`, so the atlas build sees them.
- **Counts and crafting (spec §5).** `COUNTED` and `CRAFTED_ONLY` are built from the **compiled** packs, not from the
  world's switches. Switching a pack off never makes its block free. A pack block with `craftedOnly` (the default) needs
  a count to place. An `itemOnly` block is counted and never placed.
- **Research (spec §5).** Research is not a block. It is `player.research`, a list of ids. A research card is a recipe with
  `output: { kind: 'research', id }`. A recipe or research with `requires` shows as **locked** until every needed research
  is owned. A locked card shows a lock and the picture of the first research that is missing. Pack tabs are named
  `<pack>:<id>`. `Inventory.setPacks` redraws the tabs and rows when a pack goes on or off.
- **Facing and R (spec §4).** `tryPlace` gets the camera yaw. A base id with variants places the variant that faces away from
  the player. The R key (`rotate`) turns the aimed facing block one step: N, E, S, W, N. Mining any variant gives the base
  item. With no facing block compiled in, the R row is hidden in Controls and Options, and the key does nothing.
- **Event funnel (spec §7.3).** Every write of the engine carries a kind (`place`, `mine`, `replace`, `rotate`, `blast`, `mod`,
  `world`). `World` has edit listeners. With no listener, `World.setBlock` does no extra work. The host listens only when a
  pack is on.
- **Host (spec §7.4).** `GameLoop.simulate()` calls `host.step(dt)` once per frame. The host runs the rules at 10 ticks a
  second. It is the same code in the browser and in tests (`host-fake.ts`).
- **Saves (spec §6).** Three optional fields: `WorldSave.mods` (`{ enabled, storage }`), `PlayerSave.research` and
  `PlayerSave.treasure`. A world that never had a pack writes none of them. The cloud API (`api/`) keeps all three and
  reports `modsField: 1` in `/health`. The API must be deployed **before** the site. The Mods panel greys the switch ("Not ready yet")
  when a cloud URL is set and `/health` answers without `modsField: 1`. A network failure allows the switch (ruling A14). Details are in `docs/persistence.md`.
- **Bots (spec §5, §10).** The bot SDK does not run packs. `blockNames(catalogMax?)` lists no id above the connection max
  (default 1009, the core), and hides pack variants and `itemOnly` blocks. `CRAFTED_ONLY` is the core list plus the compiled
  packs' crafted-only blocks. A bot places the base id (facing north).

### The solo treasure (spec §8)

A pack with `usesTreasure: true` uses the treasure block (id 1009), the same block as the multiplayer kingdoms. In single
player the engine gives it once per world: at world load, and when such a pack is switched on. It goes on the first empty
hotbar slot, else into the bag. The player puts it down where the base should be. The engine saves its position in
`player.treasure`. A pack reads it with `api.treasure(playerId)` and may remove it with `api.loseTreasure(playerId, cells)`.
No box is made. Mining it back returns it. See `docs/kingdoms.md` for the multiplayer rule.

### The files

| File | What it is |
|---|---|
| `src/mods/types.ts` | `ModApi`, `ModRules`, `ModInstance`, `BlockEdit`, `EditKind`, `ModPlayer` (the contract) |
| `src/mods/api.ts` | `createModApi(port, ctx)`: the API object, built once for both hosts; plus the pure parts they share: `Stepper` (the fixed step), `createModStorage`, `resolveGive`, `seededRandom`, `worldReads` |
| `src/mods/host-core.ts` | `HostCore`: packs on and off, the event queue, error isolation, HUD and toast plumbing, `notifyCraft` |
| `src/mods/host-browser.ts` | `HostDeps`, `ModHost`, `createBrowserHost`, `createHostFor` (what `main.ts` calls), `ModsStore` (the live `mods` record) |
| `src/mods/host-fake.ts` | the fake host: the same API over an in-memory `World`, for tests of rules code (specs B and C) |
| `src/mods/api-suite.ts` | `runApiSuite(label, makeRig)`: the shared cases, run on both hosts |
| `src/mods/edit-queue.ts`, `tracked.ts` | the event queue (cap 4096 + one `overflow`) and the tracked index |
| `src/ui/mod-hud.ts`, `src/ui/toasts.ts` | the HUD line and bar per mod; the `mod` toast kind |

## The Mod API (spec §7.2)

All calls are synchronous. Positions are canonical: x is wrapped on a planet world, so **never use `|dx|` on raw x**; use `api.dx(a, b)`.
Solo has one player, id 0. Any other player id reads as "nobody" (0, null, false).

| Group | Members |
|---|---|
| Reads | `block(x,y,z)`: the id, or **-1** when the chunk is not loaded or the cell is outside the world (never generates). `isLoaded(x,z)`, `isSolid(x,y,z)` (false when unloaded), `surfaceY(x,z)` (the first solid block scanning down from the top, leaves included; -1 when unloaded), `blockInfo(id)`, `name(id)`, `idOf(name)` (-1 if unknown), `height`, `dx(a,b)` (the short way round east-west, `b - a`), `canonX(x)` |
| Variants | `variant(id)` gives `{ base, facing, empty }` or null; `withVariant(id, { facing?, empty? })` (a `facing` that is not an integer 0..3 returns `id` unchanged) |
| Writes | `setBlock(x,y,z,id): boolean`, `setBlocks(cells): number` (at most 512 cells per call and 2048 per tick; returns how many cells now hold their id). Refused: a coordinate that is not an integer (`setBlock` does not floor), unloaded cell, outside the world, bedrock, any cell whose old or new id is the treasure (1009), a cell the edit guard refuses, a solid block inside the player, an unknown id |
| Tracked | `tracked()`: every block of this pack's `trackedBlocks` rows, anywhere in the world (modified chunks are pinned in solo; their neighbours may read -1) |
| Players | `players()`, `me()`, `count(playerId, name)` (a variant name counts its base item), `aim(playerId)`, `researchLevel(playerId)` (this pack's research), `hasResearch(playerId, id)`, `treasure(playerId)`, `loseTreasure(playerId, cells)` (`treasure` is the placed cell or null; `loseTreasure` writes only the cells you give and takes the treasure back, see "The solo treasure"; a stale record of a treasure that is no longer in its cell returns `false` and writes nothing) |
| Items | `give(playerId, name, count, { hotbar? })`: false for an unknown name, air, a count that is not a positive integer, the treasure (always; only the engine's grant and `loseTreasure` create it), or a block of a compiled pack that is not on in this world. A variant name gives its base item. `hotbar` defaults to **false** and is ignored for `itemOnly` blocks. With `hotbar: true` the block goes on the first empty hotbar slot; a full bar is left alone (the items stay in the inventory, the call still returns `true`) and a held or occupied slot is never replaced |
| HUD | `hud.line(playerId, text \| null)`, `hud.bar(playerId, fraction \| null)`: **one line and one bar per mod** (stacked by mod name; the bar is clamped to 0..1). `toast(playerId, text, { merge? })`: the same `merge` key within 2 s becomes one toast (`+1 Bone` then `+2 Bone` reads `+3 Bone`), at most 3 mod toasts on screen, text cut at 120 characters |
| Storage | `storage.get(key)` (a copy), `set(key, json): boolean`, `keys()`, `bytes()`. At most **64 KiB** of UTF-8 per mod per world: a write past it returns **false** (not an error). A bad key (`^[A-Za-z0-9_:.-]{1,64}$`, not `__proto__`, `constructor`, `prototype`) and a value JSON cannot hold throw **TypeError**. `set` with `undefined` removes the key. A set that changes nothing does not mark the save dirty |
| Time, random | `now()`: ms of mod time this session (100 per tick; restarts at 0 on load, so store remaining durations, never absolute times). `random()`: seeded from the world seed and the mod name |

### Events (spec §7.3)

A write of the player or the world is labelled with a kind and queued; the host delivers the queue **at the start of the next
tick**, so a mod cannot recurse into its own writes. Kinds: `place`, `mine`, `replace`, `rotate` (the R key), `blast` (TNT and
domes), `mod`, `world` (a liquid reaction that makes a solid block, such as a sponge or obsidian). A write with no kind (liquid flow, drains) is
never delivered. The queue holds 4096 items; past that the rest are dropped and exactly one `{ kind: 'overflow' }` ends the delivery ("rescan `tracked()`").
**A mod does not hear `mod` edits** (the host drops them; this is also how a mod ignores its own writes).

`onTracked({ x, y, z, id, added })` fires when a position enters or leaves a row the pack tracks. A rotate or a replace by another
variant of the same row keeps the position: no event. `onCraft({ playerId, recipeId, kind })` is called at once by `main.ts`
after `applyCraft` (`notifyCraft`), for every pack that is on. `onJoin` runs once at init for `me()`; `onLeave` and `dispose`
run when the pack is switched off and when the world is left.

### Time and errors (spec §7.4)

`step(dtSeconds)` is called by `GameLoop.simulate()` after the liquids and TNT. It does `acc += dt * 1000; while (acc >= 100 - 1e-6) { acc -= 100; tick }`
(float milliseconds; the epsilon is what makes a 1000/hz frame sequence give exactly 1000 ticks in 100 s at 30, 60, 75, 120, 144 and 165 Hz),
at most 5 ticks per call, and it does not catch up. Solo `simulate` is not called while the loop is paused, so the mods stand still in
the inventory, the Esc menu and the map (ruling A12). A tick over 8 ms logs a warning (at most once a second); the length of the last tick is
`host.stats.lastTickMs` and shows in the F3 overlay (`mods <names>  tick <ms> ms`) only while a pack is active.

A hook that throws is logged once per hook, with the pack name, and the host goes on. After **5 throws in a row** that hook is disabled until the
pack is switched off and on, and the mod's HUD line reads `<label> stopped. Switch it off and on.` (the mod can no longer change that line). When one hook is disabled **every** hook of the pack is (tick, `onBlockEdit`, `onTracked`, `onCraft`, `onJoin`): a pack is running or it is stopped, never half. `onLeave` and `dispose` still run when the player switches the pack off.

### Zero cost with no pack

With no pack on in a world the host has no queue, no World listener and no tracked index, and `step` returns at once. With no pack compiled
in (production today) there is no host at all and `loop.modHost` is null. In multiplayer there is never a host (`activePackNames(save, true)` is `[]`, ruling A2).
Tests: `host-browser.test.ts` ("ruling A2 and the zero-cost rule") and `host.nopack.test.ts`.

## The hosts

`createHostFor(deps, save, isMultiplayer)` (browser; `main.ts`) returns a `HostCore` or null. `host.setPackEnabled(name, on)` is what the Mods panel (S8) calls: it
records the name in the world's `enabled` list through `deps.storage.setEnabled`, starts or stops the pack, rebuilds the tracked set (the first time from
`world.modifiedChunks()`), and marks the save dirty. Storage of a pack that is off is kept. A pack named in a save but missing from the build
stays in `enabled` and starts nothing.

`createFakeHost(opts)` (tests) builds the same host over an in-memory `World`: `fake.loadFlat(cx, cz)` declares a chunk loaded (bedrock, stone to y 19, air above),
`fake.edit(x,y,z,id,kind)` is an engine write with a kind, `fake.step(0.1)` ticks, and `fake.out` records `given`, `toasts`, `lines`, `bars`, `saves`, `dirty`
and `enabled`. A chunk never declared reads -1. `fake.clock.advance(ms)` moves the clock that times a tick.

## How to add a verb

A new Mod API member changes **four places together**. Do all four in one commit; the shared suite is what keeps the two hosts equal.

1. **`HostDeps`** (`src/mods/host-browser.ts`): what the browser host needs from the game for it (a new member; make it optional if the game does not fill it yet), and the
   matching member of `ApiPort` (`src/mods/api.ts`) with its adapter in `browserPort`.
2. **`ModApi`** (`src/mods/types.ts`) and its implementation in `createModApi` (`src/mods/api.ts`). Put every rule (what an unloaded cell returns, what a bad
   argument does) here, not in a host.
3. **The fake host** (`src/mods/host-fake.ts`): the same port member over the in-memory world, recording what it did in `fake.out`.
4. **The shared suite** (`src/mods/api-suite.ts`): a case that both rigs (`host-fake.test.ts`, `host-browser.test.ts`) run. A rig method may be needed to set the case up
   (`SuiteRig`); add it to both rigs. Show the new case red on a broken build before you trust it.

The treasure verbs (`treasure`, `loseTreasure`) are a worked example: `HostDeps.treasure` and `HostDeps.loseTreasure` are filled by `main.ts` from `createSoloTreasure`, and `FakeHost.treasure` / `loseTreasure` fake them.

## Tests

`npm test` runs the root project (the dev flag on, so the test pack is compiled in) and the nopack project (flag off, production's shape). The API suite runs
twice in the root project: `host-fake.test.ts` and `host-browser.test.ts` (the browser host over a real `World` and `GameLoop`, which also pins the wiring:
ticks while unpaused, none paused, the kind of every real write site). Pure parts: `api.test.ts`, `ui/mod-hud.test.ts`, `ui/toasts.mod.test.ts`,
`ui/perf-overlay.mod.test.ts`.

## At deploy: the atlas

A pack adds tiles to the block atlas (`public/atlas.json` and `public/atlas.png`). The atlas holds 1024 tiles and the core
uses about 480. The pack check returns the margin (`atlasMargin`) and a test asserts it is positive.

**Adding tiles moves every tile.** So a release that adds a pack needs the atlas re-upload. Upload `atlas.json` and the
atlas image **before or with** the bundle. A new bundle with an old atlas fails to start with `Atlas missing tile`. The
order of a release is in `docs/persistence.md` (API first, then the site by hand, then the Cloudflare purge). A deploy needs Julien's go-ahead.

## What is NOT in the mod system (spec A)

- No mobs, paths, shots, blast effects, gates, map markers or sounds. These belong to the siege (spec B).
- No pack ships. `SHIPPED_PACKS` is empty. With no pack compiled in, "Mods" is hidden in the Esc menu, the R row is hidden,
  and a world plays exactly as before (the nopack tests pin this).
- No multiplayer. In a multiplayer world every pack is off. Multiplayer packs are spec C.
- No change to the wire protocol, the server, `CLIENT_VERSION` or `MC_MIN_CLIENT`. The bot SDK does not host packs.
- No packs loaded at run time, no mod loading by the player, no resource packs. Packs are compiled in by hand.
- No pack key bindings. R is a core action.
- A mod cannot give counts directly, cannot touch the inventory except through `give`, cannot write bedrock, cannot write
  outside the world, cannot write or remove the treasure block except through `loseTreasure`, and cannot place a solid
  block inside a player (ruling A11).
- Storage is at most 64 KiB per mod per world (ruling A6).
- The siege freezes while the Craft screen or the Esc menu is open in single player (ruling A12).
