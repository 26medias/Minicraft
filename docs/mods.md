# Mods: packs, the Mod API and the hosts

This is the one place that explains the mod system. The design and the rulings (A1 to A16) are in
`docs/superpowers/specs/2026-10-09-mod-system-design.md`. Section numbers below are the spec's. The how-to for the pack
file itself (blocks, tiles, recipes) is in `mods/README.md`.

The mod system is built for the siege (spec B). It is also a small, general part of the engine. One real pack ships: Treasure Siege, `mods/siege/`
(`docs/siege.md`). It is in the production bundle and **on for every player in every world**. There is no switch (2026-10-12): a mod is enabled when its pack is in the shipped list (`src/mods/shipped.ts`), and in multiplayer when its host runs. That list is the one place to enable, disable or upgrade a mod.
The test pack, `mods/_test/`, exists only when the dev flag is on. So does every **pending** pack (see "Pending packs"); none is pending now.
The engine side the siege needs, Mod API v2, is built and wired (see "Mod API v2"). Mod API v3 adds the roster for multiplayer (see "Multiplayer: Mod API v3 and the host").

## What a pack is

A pack is a folder `mods/<folder>/`. It adds these things to the game:

- blocks (plain, empty-only and facing blocks), each with code-drawn tiles;
- recipes, research and craft tabs. A research may have a `learnedText` (the toast when it is learned);
- mob models, projectile looks and sounds (Mod API v2: pure data, drawn and played by the engine);
- rules code. This is a small TypeScript module that runs at a fixed step and talks to the world only through the Mod API.

A pack is **compiled in**. There is no loading at run time. The engine always knows the blocks of every compiled pack
(ruling A1). A shipped pack is **on in every world** (no switches, 2026-10-12). The per-world `enabled` list in a save (`mods.enabled`) is kept and read: it can still name a dev pack such as `probe`,
and the host can still stop a pack (`setPackEnabled`), but nothing in the game does it. When a pack is off (a build without it), its recipes, research, tabs, inventory rows and rules are
hidden. Blocks already placed stay, still draw and can still be mined. Counts are kept.

In a multiplayer world the save never lists a pack (ruling A2): `activePackNames(save, true)` returns `[]` and the browser runs no rules. A pack with `multiplayer: true` runs in the
Node host instead. The server lists every known multiplayer pack in every world, and each player whose build knows the pack plays it (see "Multiplayer: Mod API v3 and the host").

There is no Mods panel and no Esc entry. `activePackNames(save, false)` returns the shipped pack names plus the names in `save.mods.enabled`; `mpActivePacks(welcome.mods)` returns the listed packs this build knows.
A pack's `label` and `blurb` are used in toasts and in the credits text, in words that avoid "mod" and "game".
A pack may list test codes in `PackDef.codes` (folded keys). In multiplayer the browser sends a typed text to the host only when it is one of them (`mod-up` kind `code`, `docs/protocol.md` section 12).

## The layout

```
mods/<folder>/
  pack.ts          export default of ONE pure call; rows only, no ids typed by hand
  ids.json         block name -> first id, append-only, written by `npm run gen-mod-ids`
  ids.lock.json    the same entries, written by the generator only; a unit test compares the two
  rules/           TypeScript on the Mod API only (src/mods/types)
src/mods/shipped.ts   the hand-edited list of compiled packs (SHIPPED_ALL; SHIPPED_PACKS is the same list unless the no-ship guard is on); the siege
src/mods/pending.ts   packs that exist but do not ship yet (PENDING_PACKS); empty now
src/mods/registry.ts  ACTIVE_PACKS = SHIPPED_PACKS, plus (when the dev flag is on) the test pack and the pending packs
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
3. Add the import and the pack to `SHIPPED_ALL` in `src/mods/shipped.ts` (or to `PENDING_PACKS` while it is not ready to ship).
4. Run `npm test`. The pack check (`src/mods/check.ts`) runs over every compiled pack. It checks ids, names, tiles, recipes,
   research, tabs, tracked blocks and the atlas budget.
5. Rebuild the atlas (`npm run build-atlas`, also run by `prebuild`). Re-upload it at deploy (see below).

Full rules for the pack file are in `mods/README.md`.

## Pending packs (spec B §10.2)

A **pending** pack is compiled in, but it does not ship. `src/mods/pending.ts` lists them. The point: the root test project (dev flag on)
has the pack's blocks, recipes and tracked rows, so rules code is tested against the real data, while a production build has none of it.

- `ACTIVE_PACKS = SHIPPED_PACKS` plus, when `DEVPACK`, `[testPack, ...PENDING_PACKS]`. The order is **shipped, test pack, pending**. It changes when
  a pack ships (`[probe, siege]` becomes `[siege, probe]`), so **a test picks a pack by name** (`packByName('siege')`), never by index.
- `isDevPack(pack)` means "not shipped". It is true for the test pack and for pending packs, so a missing tile on the normal atlas is tolerated for them
  (`buildUvTable`, `atlas-derive.test`) and `build-atlas --devpack` adds their tiles.
- The **dev id range** 65000-65099 is the test pack's alone. `checkCompiled(packs, ctx)` in `src/mods/check.ts` checks the test pack (name `probe`) as a dev pack and
  every other compiled pack, pending ones too, as a **shipped** pack (ids 1100-64999). A pending pack never uses the dev range.
- `src/mods/pack-fixture.ts` (the fixture the unit tests use) sits at ids 5000-5099, clear of every real pack.
- A pending pack keeps the one-pure-function shape of the test pack (`buildPack()` and `export default /* @__PURE__ */ buildPack()`), so Rollup drops it from a
  production build. **Do not write the test pack's path (`_test/pack...`) in a comment of a pack file or of `pending.ts`**: a source map quotes the source, and
  `scripts/check-dist.ts` flags the path as if the test pack had shipped.
- A "what is off in the world" test means **every compiled pack off** (`!compiled.has(pack)`), not only the test pack.
- Two dry runs prove the tests (the wave log, "B0 two-pack dry runs"): with the siege pending, and in a rehearsal where it is shipped. The siege moved from pending to
  shipped in slice B5; the mechanism stays for the next pack. `scripts/check-dist.ts` fails a production bundle that holds a pending pack's tile name.

## Shipped packs and the no-ship guard (siege spec §10.2)

A shipped pack changes the production build: its tiles are in the atlas and its blocks are in `BLOCKS` above the core. Three promises keep "no pack on, nothing changes" true:

- `src/mods/shipped.ts` has a guard. `SHIPPED_PACKS` is **empty** when `__MC_NO_SHIPPED__` is true (a Vite or vitest `define`, or a global) or when the
  environment variable `MC_NO_SHIPPED=1` is set (read behind a `typeof process` guard). It is the game as it was before any pack shipped. `SHIPPED_ALL` is always the list.
- **The nopack project** (`vitest.nopack.config.ts`) resolves `./shipped` to an empty list, so its tests keep the **unchanged golden** (`src/mods/nopack.golden.json`:
  BLOCKS 1010, CatalogMax 1009). The atlas hashes in the golden are those of the no-ship atlas: tests build it into a temp folder with `MC_NO_SHIPPED=1`
  (`build-atlas` honours the variable) and never read `public/atlas.*`. Re-capture only with `npm run capture:golden` (it sets the variable; it refuses unless BLOCKS.length is 1010 and nothing ships; `-- --check` runs only that refusal).
- **The shipped project** (`vitest.shipped.config.ts`, `*.shipped.test.ts`, flag off, no alias) runs the same promises with the shipped packs compiled in (and on, since 2026-10-12):
  the first 1010 blocks, the names and the Esc buttons equal the golden; the core Craft tabs, recipes and rows come first and are the golden ones, then the pack's. What a shipped pack adds is **derived** from the pack (id range, `<pack>:` tab prefix);
  only the real extras are typed (the R row, the crafted-only names).
- `pretest` and `predev` always rebuild the atlas; every script that starts a dev server (smoke, perf, e2e) calls `buildNormalAtlas()` (`scripts/lib/atlas.ts`) first.
- `check-dist` has positive checks: for every shipped pack `dist/atlas.json` holds each tile name and the site and SDK bundles hold the pack label.

The Esc menu has no entry for a pack: `pauseMenuItems()` is the golden in every build.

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
npx tsx scripts/check-dist.ts --canary   builds the site, the SDK and the host with canary token values; the mod token must be in no bundle (run npm run build-atlas first)
```

`npm run build` runs `scripts/check-dist.ts --site-only` as its `postbuild` step, so a shell with `MC_DEVPACK=test` exported cannot ship the test pack in `dist/`. The
step checks `dist/` only: the SDK dist (`npm run build:bot`, then `npx tsx scripts/check-dist.ts` with no flag) and `npx tsx scripts/check-mod-ids.ts --base staging` are **manual steps
before a merge**.

**Warning: `npm run dev:devpack` overwrites `public/atlas.png` and `public/atlas.json`** with the atlas that holds the test pack's tiles (136 core tiles move). Run
`npm run build-atlas` (or any `npm run build`, whose `prebuild` rebuilds it) to get the normal atlas back. Never upload `public/atlas.*` after a dev run.

`npm run dev:devpack` blanks `VITE_MINICRAFT_API_URL`, `VITE_MINICRAFT_MP_URL` and `VITE_MINICRAFT_MP_TOKEN`. The dev
server then never talks to the real cloud save API or the live server. In the game, open a single player world with the
dev pack: the siege is on at once, and a save that lists `probe` in `mods.enabled` (a test sets it) also runs the test pack.
A world with the siege on gets the research tab, the defence tab and the solo treasure block (see "The solo treasure" below).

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
  item. R is live in every build: with no turnable block aimed it turns the placing shape instead (`docs/crafting.md`, "Placing shapes").
  The "Press R to turn it." toast shows once per game start, for the first placed block whose row sets `needsTurn: true`
  (a facing row the player must aim, like the Pebble Shooter). A facing block that aims itself (a turret) leaves `needsTurn` out and shows no hint.
- **Learned toast.** Learning a research shows the pack's `learnedText` ("New: Arc Cannon!"), else "You learned <label>!" (`learnedToast`).
- **Event funnel (spec §7.3).** Every write of the engine carries a kind (`place`, `mine`, `replace`, `rotate`, `blast`, `mod`,
  `world`). `World` has edit listeners. With no listener, `World.setBlock` does no extra work. The host listens only when a
  pack is on.
- **Host (spec §7.4).** `GameLoop.simulate()` calls `host.step(dt)` once per frame. The host runs the rules at 10 ticks a
  second. It is the same code in the browser and in tests (`host-fake.ts`).
- **Saves (spec §6).** Three optional fields: `WorldSave.mods` (`{ enabled, storage }`), `PlayerSave.research` and
  `PlayerSave.treasure`. A world that never had a pack writes none of them. The cloud API (`api/`) keeps all three and
  reports `modsField: 1` in `/health`. The API must be deployed **before** the site. The old Mods panel greyed its switch ("Not ready yet") when `/health` lacked `modsField: 1` (ruling A14);
  the panel is gone, so nothing in the game checks it now and the release order is the only protection. Details are in `docs/persistence.md`.
- **Bots (spec §5, §10).** The bot SDK does not run packs. `blockNames(catalogMax?)` lists no id above the connection max
  (default 1009, the core), and hides pack variants and `itemOnly` blocks. `CRAFTED_ONLY` is the core list plus the compiled
  packs' crafted-only blocks. A bot places the base id (facing north).

### The solo treasure (spec §8)

A pack with `usesTreasure: true` uses the treasure block (id 1009), the same block as the multiplayer kingdoms. In single
player the engine gives it once per world: at world load (a shipped pack is always on). It goes on the first empty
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
| `src/mods/port-recorder.ts` | `createPortRecorder`: the recording ports of Mod API v2 (`rec`, `liveMobs`, `log`); the fake host and the browser rig of the shared suite both plug it in |
| `src/mods/mod-drawing.ts` | `createModDrawing`: the browser ports of Mod API v2 over the mob renderer, particles, crack overlay and audio (`main.ts` hands it the real ones; the tests, spies) |
| `src/mods/api-suite.ts` | `runApiSuite(label, makeRig)`: the shared cases, run on the browser host, the fake host and (with its caps) the Node host |
| `src/mods/edit-queue.ts`, `tracked.ts` | the event queue (cap 4096 + one `overflow`) and the tracked index |
| `src/ui/mod-hud.ts`, `src/ui/toasts.ts` | the HUD rows (a line and a bar per mod and row) per mod; the `mod` toast kind |

## The Mod API (spec §7.2)

This table is Mod API v1. Mod API v2 and v3 are below.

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
run once when the pack is switched off, when it stops after a crash and when the world is left (the order is under "Mod API v2").
`onLeave(me, why)` gets `why`: `'exit'` when the world is left (`host.dispose()`; the pack stays on in the save, so keep what a reload
needs) and `'off'` for a switch-off or a crash (the default). The siege keeps its saved state on `'exit'` and writes `off` on `'off'`.

`onCode({ playerId, text, key })` (additive, optional) lets a pack answer a **code** typed in the search box of the I screen. `main.ts` calls the core cheats first (`matchCheat`, `docs/cheats.md`).
Only when none matches, it calls `host.notifyCode(0, text)` (through `routeCode` in `src/game/cheats.ts`). `key` is `text` folded as the core cheats fold it (`normalizeCode`: lower-case, only a-z and 0-9);
a blank code is never offered. Each pack that is on hears it in turn; the first one that returns a text wins, and that text is shown as a toast. Return nothing for a code that is not yours.
A pack with no `onCode`, a world with no pack, and a pack that is off behave exactly as before: the wrong code does nothing, with no toast. **Single player only:** there is no browser host in multiplayer, so the hook is never called there.
The siege uses it for its test codes (`docs/siege.md`, "Test codes for parents").

### Mod API v2 (spec B §4)

The siege needs to draw mobs, show shots, play sounds, mark the map and show more HUD rows. These are new `ModApi` members. A host that does not
fill a port answers a harmless default: `mobs.spawn` gives -1, every other verb does nothing.

In the browser the ports are `HostDeps.mobs`, `.fx` and `.sound`. `main.ts` fills them from `createModDrawing` (`src/mods/mod-drawing.ts`): closures that
read the mob renderer and the audio **when they are called**, because both are built after the host (the renderer lazily, see below). The markers have no port to
fill: the host keeps them itself (`ModHost.markers()`, which `main.ts` gives to `WorldMap.draw` as its fifth argument; `HostDeps.markers`, if given, is only told of each change).
The HUD rows go through `HostDeps.hud.row` and `.clearRows` (`main.ts` maps them to `ModHud`).

| Group | Members |
|---|---|
| Mobs | `mobs.spawn(model, x, y, z, { yaw? })`: an id, or **-1** (over the box cap of 260, an unknown model of this pack, a bad position, or a host with no mob port). x is canonicalised. `mobs.move(id, x, y, z, yaw)`: the pose at the end of this tick (the renderer interpolates over 100 ms; yaw 0 looks at -z, `yaw = atan2(-dx, -dz)`). `mobs.hurt(id)`, `mobs.remove(id, 'puff' \| 'silent')`, `mobs.clear()` (takes down the mobs of **this pack** only). `move`, `hurt` and `remove` act only on a mob THIS pack spawned (another pack's id is ignored). |
| Effects | `fx.shot(from, to, { speed, look, arc? })` (`look` is a `ProjectileDef` of this pack, else dropped), `fx.puff(x, y, z, { color?, n? })`, `fx.blast(x, y, z, { radius? })`, `fx.cracks(key, cells \| null, stage)` (the overlay key is `mod:<pack>:<key>`; stage clamped to 0..9). `fx.cracks` drops a `cells` that is not an array, skips a cell that is not three finite numbers, and keeps the first 4096 cells. |
| Sound | `sound.play(name, x?, y?, z?, { gain? })`: a `SoundDef` of this pack, or `tnt`; any other name is dropped. A position (all of x, y and z, finite) makes it positional and is silent beyond 32 blocks; no position is a local sound heard anywhere. A half position is dropped, never played at full volume. Gain is clamped to 0..1 |
| Map | `markers.set(key, { x, z, label, color } \| null)`: the key is `<pack>:<key>`; `color` is `#rrggbb` (else white); the label is cut at 24 characters |
| HUD rows | `hud.line(playerId, text \| null, { row?, color?, big? })` and `hud.bar(playerId, fraction \| null, { row?, color? })`. `row` defaults to `main` (the v1 line and bar); a bad row key reads as `main`. A row is stacked per mod; `big` is large centre-top text; `color` is `#rrggbb`. A row with no text and no bar is removed |
| Treasure | `loseTreasure(playerId, cells, { note? })`: the optional `note` (cut at 120 characters) is added to the engine's one lost-treasure toast |

**Where a box stands (the bottom-centre rule).** `MobBox.pos` is the **bottom centre** of the box, in 1/16 block, measured from the middle of the mob's feet
(y up, the front toward -z). So a body 12 high that stands on legs 12 high has `pos[1] = 12`, a head 8 high on top of it `pos[1] = 24`. `pivot` of a limb is in the same
frame (the default is the top centre of its box). The renderer and the fake host read `pos` the same way. `scale` multiplies every size and position.

**Names are shared, so they are namespaced.** All packs share one list of mob models and one list of sounds. The engine registers a model or a sound as `<pack>:<name>`
and the pack never sees the prefix: it spawns `zombie` and plays `pop` (`packedName` in `mod-drawing.ts`). Two packs can therefore both have a `pop`. The one engine
sound a pack may play without a row is `tnt`, which keeps its name. Crack keys are `mod:<pack>:<key>` and marker keys `<pack>:<key>`; both prefixes end with the colon,
so pack `fix` never touches pack `fixer`.

**`look` is resolved from the calling pack's `ProjectileDef`.** `fx.shot` checks that the look exists in the pack (else the shot is dropped). The browser port then gives
the particle system the look's `size`, `color` and `glow`, with `arc` (0 when not given) and `speed`. `fx.blast` draws the sparks **and** plays the `tnt` boom through
a call that the boom gate cannot silence, so a mine cascade cannot swallow the treasure blast.

**The mob renderer is built lazily.** `createModDrawing(...).prepare(enabledNames)` builds it, once, when an enabled pack declares `mobModels`; it registers the models and
warms the renderer and the effects once (the first-draw cost is paid there, not by the first zombie). `main.ts` calls `prepare` after the world loads and in the Mods
host, **before** the pack starts (`drawing.prepare(activePackNames(...))`), so a pack can already spawn in its `init`. With no such pack on, nothing is built: no renderer, no synth, no marker.
Until it exists `mobs.spawn` gives -1. Switching the pack off keeps the renderer (a switch back on needs no new build). `update` runs from `loop.onFrame` on every frame,
paused or not (the renderer keeps its own game clock and stops it while paused); the particle effects advance only in the unpaused branch of the loop. When the game is
quit, `main.ts` calls `modHost.dispose()` and then `drawing.dispose()`, which frees the renderer's geometry, materials and textures.

**Cleanup order.** A pack stops in three ways: it is switched off, it crashes (a hook disabled after 5 throws), or the world ends (`host.dispose()`). In all three the host does the same, in this order:

1. the rules' `onLeave` then `dispose` run (they flush, for example ammo, so they run while the ports still work; a crashed pack runs them at once, and switching it off later does not run them again);
2. what the pack drew is taken down: its mobs (`ApiPort.mobs.clear(pack)`, silent), its markers, then its cracks (`ApiPort.fx.clearCracks('mod:<pack>:')`);
3. **every** HUD row of the pack (`CoreEnv.hud.clearRows`) goes;
4. last, the lines: a stop or a dispose clears the `main` line and bar; a crash sets the "`<label> stopped. Start the world again.`" line.

`api-suite.ts` pins this order on both hosts by reading `rig.log`, the ordered list of the port calls (`mobs.clear:<pack>`, `markers.remove:<key>`, `cracks.clear:<prefix>`,
`hud.clearRows:<mod>`, ...).

The pack rows for it (`PackDef`, all defaulted to `[]` by `definePack`): `mobModels` (`MobModelDef`: boxes in 1/16 block with a `role` for the animation, optional
`marks` (on the `front`, `back`, `top` or `side` faces), `fog: false` for the gate beam), `projectiles` (`ProjectileDef`: `name`, `size`, `color`, `glow?`) and `sounds` (`SoundDef`: up to 8 segments of
`sine | square | sawtooth | noise` with `f0`, `f1?`, `dur`, `gain`, `delay?`). `check.ts` checks them: unique well-formed names, whole-number box sizes 1..512,
valid roles, colours, sound ranges (20-8000 Hz, 0.01-2 s, gain 0-1), the gate model (`gate`, at most 10 boxes) and the draw budget
**`20 x (boxes of the biggest mob model) + 3 x (gate boxes) <= 260`**. With `refs` (the names the rules data uses: models, looks, sounds) it also checks that each one exists
and that every model is used.

`Reader` (`types.ts`) is `Pick<ModApi, 'block' | 'isSolid' | 'blockInfo' | 'canonX' | 'dx' | 'height'>`: what a rule that only reads the world needs (the navigator of B4a).
`createReader(port)` (`api.ts`) builds it for the real API and for `FakeHost.reader()`.

### Time and errors (spec §7.4)

`step(dtSeconds)` is called by `GameLoop.simulate()` after the liquids and TNT. It does `acc += dt * 1000; while (acc >= 100 - 1e-6) { acc -= 100; tick }`
(float milliseconds; the epsilon is what makes a 1000/hz frame sequence give exactly 1000 ticks in 100 s at 30, 60, 75, 120, 144 and 165 Hz),
at most 5 ticks per call, and it does not catch up. Solo `simulate` is not called while the loop is paused, so the mods stand still in
the inventory, the Esc menu and the map (ruling A12). A tick over 8 ms logs a warning (at most once a second); the length of the last tick is
`host.stats.lastTickMs` and shows in the F3 overlay (`mods <names>  tick <ms> ms`) only while a pack is active.

A hook that throws is logged once per hook, with the pack name, and the host goes on. After **5 throws in a row** that hook is disabled until the
world is started again, and the mod's HUD line reads `<label> stopped. Start the world again.` (the mod can no longer change that line). When one hook is disabled **every** hook of the pack is (tick, `onBlockEdit`, `onTracked`, `onCraft`, `onJoin`): a pack is running or it is stopped, never half. `onLeave` and `dispose` still run (once) when the pack stops, whether the player switches it off or it crashed.

### Zero cost with no pack

With no pack on in a world the host has no queue, no World listener and no tracked index, and `step` returns at once. With no pack compiled
in (production today) there is no host at all and `loop.modHost` is null. In multiplayer the browser has no rules host (`activePackNames(save, true)` is `[]`, ruling A2): the rules run in the Node host, and the browser holds only the link, which it builds only when the world lists a pack this build knows.
Tests: `host-browser.test.ts` ("ruling A2 and the zero-cost rule") and `host.nopack.test.ts`.

## The hosts

`createHostFor(deps, save, isMultiplayer)` (browser; `main.ts`) returns a `HostCore` or null. `host.setPackEnabled(name, on)` was what the Mods panel (S8) called; the panel is gone and nothing in the game calls it now (tests do). It
records the name in the world's `enabled` list through `deps.storage.setEnabled`, starts or stops the pack, rebuilds the tracked set (the first time from
`world.modifiedChunks()`), and marks the save dirty. Storage of a pack that is off is kept. A pack named in a save but missing from the build
stays in `enabled` and starts nothing.

`createFakeHost(opts)` (tests) builds the same host over an in-memory `World`: `fake.loadFlat(cx, cz)` declares a chunk loaded (bedrock, stone to y 19, air above),
`fake.edit(x,y,z,id,kind)` is an engine write with a kind, `fake.step(0.1)` ticks, and `fake.out` records `given`, `toasts`, `lines`, `bars`, `saves`, `dirty`
and `enabled`. A chunk never declared reads -1. `fake.clock.advance(ms)` moves the clock that times a tick.

The fake host also **records** the Mod API v2 calls (`fake.rec`) and has what the siege simulation needs:

- `fake.rec.mobs` (`spawn`, `move`, `hurt`, `remove`, `clear` with its pack, in order), `fake.liveMobs` (the mobs alive now, by id), `fake.rec.fx` (`shot`, `puff`, `blast`, `cracks`, `clearCracks`), `fake.rec.sounds`,
  `fake.rec.markers` (a `Map` by `<pack>:<key>`; `fake.markers()` lists them like the browser host) and `fake.rec.hud` (a `Map` by `<mod>:<row>`, `main` too; an empty row is removed).
  `fake.log` is the ordered list of the calls a stopping pack makes (see "Cleanup order"). The recording is `createPortRecorder` (`port-recorder.ts`), shared with the browser rig of the suite.
- `FakeOpts.boxCap` (default 260): `mobs.spawn` gives -1 past it, counted in the boxes of the models. `FakeOpts.mods` preloads the mods record (`{ enabled, storage }`).
- `fake.reader()`: a `Reader` over the world, the same reads a mod gets.
- `fake.player.tools` (`{ owned: [0], equipped: 0 }`): the real `applyCraft` works on `fake.player`, so a simulation crafts through the game's own code.
- `fake.step(dt)` is the **only** thing that advances mod time (`api.now()` is ticks x 100). `fake.clock.advance` moves only the clock that times a tick.

## Multiplayer: Mod API v3 and the host (spec C)

Spec C runs the siege in multiplayer. The design is `docs/superpowers/specs/2026-10-10-siege-multiplayer-design.md`; the siege side is `docs/siege.md` ("Multiplayer"); the wire is
`docs/protocol.md` section 12; the runbook is `server/README.md` ("Treasure Siege in multiplayer: rollout and the host").

**One rules code base (R7).** The rules in `mods/siege/rules/` run on three hosts. The browser host runs them in solo. The fake host runs them in tests. The **Node host** runs them in multiplayer.
`createModApi` builds the same API object over the three `ApiPort`s, so the rules cannot tell them apart. A pack that is ready for several players has `multiplayer: true` in its `PackDef`
(`definePack` defaults it to false). Only such a pack is listed in `server/internal/proto/mods_gen.go` (`ModPacks`). The server lists every such pack in every world (`proto.KnownModNames()`); there is no Parents panel.

**Mod API v3 (the roster).** Solo has one player, id 0, and nothing in solo changes. In the host the roster is the online humans whose `mod-up state` says `on: true`. The browser sends `on: true` once, with no switch behind it. Their ids start at 1.

| Member | Meaning in multiplayer |
|---|---|
| `players()`, `me()` | The roster. `ModPlayer` is `{ id, key, name, x, y, z, away?, color? }`. `key` is the player's `NameKey`. `color` is his palette colour (`#rrggbb`). `away` is true while the host cannot count him as playing |
| `onJoin(p)`, `onLeave(p, why)` | Called for every roster player. A player joins the roster before the `init` of a pack that starts later. `stop()` calls `onLeave` for every roster player, then `dispose` |
| `playerStorage(playerId)` | A `storage` object for one player (his own scope). In solo it is the same object as `storage`. An unknown id reads empty and `set` returns false |
| `zones()` | Every kingdom, online or not: `{ ownerKey, ownerId, box }`. `ownerId` is null while the owner is offline. A box across the east-west seam has `x0 > x1`. Solo: `[]` |
| `treasure(playerId)`, `loseTreasure(playerId, cells)` | The treasure cell of the kingdom of that player. `loseTreasure` sends `mod-lose` and waits for the server (the fall ack, 2 s) |
| `give`, `hud.*`, `toast` | Go to the player with that id. A call for an id that is not on the roster is dropped |
| `mobs.spawn(..., { tint })` | `tint` (`#rrggbb`) is the colour band of the mob. The renderer keeps at most 4 variants per model |
| `sound.play(..., { to })` | `to` (a roster id) limits a sound to that player. Solo ignores it |
| `count`, `aim` | Return 0 and null in multiplayer |

The cleanup order of "Mod API v2" holds for a world that ends: the host calls `onLeave(p, 'exit')` for every roster player, then `dispose`, then it takes down what the pack drew.

**What the Node host is.** A Node 22 (or newer) process, `dist-modhost/modhost.mjs`, built by `npm run build:modhost` from the game's own modules. It is one process for all worlds.
It polls `GET /mod/worlds?mod=siege` every 3 s with the mod token, and joins each listed world as a client with `hello.mod`. It never creates a world and never loads one. Its parts:

| File | What it is |
|---|---|
| `packages/minicraft-bot/src/mod-client.ts` | `ModClient`: one connection to one world. The only edit path (C38): it never builds an `edit` frame itself. It redacts the token in every text it logs |
| `.../node-port.ts` | `NodePort`: the third `ApiPort`. Reads go through `worldReads`. Writes go to the local world inside `withKind('mod')`; `MpSync` sends the `edit` frames. It builds the `mod` frames and holds the effects of a fall until the ack |
| `.../node-host.ts` | `createNodeHost`: `HostCore` over `NodePort` for one world (roster, drawn state, windows, storage, tick times) |
| `.../node-feed.ts`, `.../drawn-state.ts` | The feed turns server `edit` frames into rules events (`inferKind`). The drawn state is the memory behind a baseline |
| `.../chunk-window.ts` | The light-free chunk windows: chunks within 80 blocks of a treasure, built by `World.ensureChunkBare`. At most 6 ms of loading per tick |
| `.../host-loop.ts`, `.../host-runner.ts` | A 100 ms grid without catch-up. The runner owns the poll, the close codes, the 15 s player grace and the restart rule |
| `.../host-ops.ts`, `.../modhost.ts` | The flags, the token rule, the Node check, the heartbeat line, the exit codes. `scripts/modhost.ts` is a dev runner for the same `main` |
| `.../guard-plugin.ts`, `vite.modhost.config.ts` | The import allow-list and the env isolation of the build (`envPrefix` that nothing uses, so no `VITE_` value reaches the bundle) |
| `src/mods/mp-link.ts`, `mp-text.ts`, `mp-away.ts`, `palette.ts` | The browser end: `MpModLink` decodes each `mod` frame and draws it. It builds nothing when the world lists no known pack |
| `src/mods/loopback.ts`, `decode-frames.ts`, `infer-kind.ts`, `src/ui/kid-strings.ts` | The in-memory link for tests, the frame decoder, the edit-kind rule, the one lint for kid strings |

**Run it for a test.** Never against the live server.

```bash
npm run build:modhost
MC_MOD_TOKEN=<test token> node dist-modhost/modhost.mjs --mod siege --server http://127.0.0.1:<port>
```

`--server` is required. The token comes from `MC_MOD_TOKEN`, or from the file named by `--token-file`. The host never reads a token file without `--token-file`, and it has no default path.
`--tuning-file <json>` (fast waves) needs `--test-server`, and the server port must not be 8080. Exit codes: 0 after SIGTERM or SIGINT; 2 for a start-up error (Node below 22,
no global `WebSocket`, a bad flag, no token, an unknown pack); 3 when a pack stopped after 5 throws; 4 when another host runs (3 closes with 4001 in 60 s).
`systemd` restarts a host that exits with 3 or 4 after 5 s (`Restart=on-failure`); see the runbook for what to do about each.

**Tests for the host.** `npm run smoke:modhost` (the real server, the real client, the built bundle), `npm run e2e:siege-mp` (two browsers; slice C4b), the shared API suite on the loopback rig
(`packages/minicraft-bot/test/node-host.suite.devpack.test.ts`), `mods/siege/siege.mp.sim.test.ts` (the named multi-owner tests on the fake multi host) and `src/mods/roster.fake.test.ts`.

## How to add a verb

A new Mod API member changes **four places together**. Do all four in one commit; the shared suite is what keeps the hosts equal.
For a host that runs in multiplayer there is a **fifth place**: `NodePort` (`packages/minicraft-bot/src/node-port.ts`). A verb that draws or plays something also needs an event
in `src/net/mod-wire.ts`, a row in `docs/protocol.md` section 12 and a case in `MpModLink`. The loopback rig runs the shared suite on `NodePort`.

1. **`HostDeps`** (`src/mods/host-browser.ts`): what the browser host needs from the game for it (a new member; make it optional if the game does not fill it yet), and the
   matching member of `ApiPort` (`src/mods/api.ts`) with its adapter in `browserPort`. A verb that draws or plays something also gets its line in `createModDrawing`
   (`src/mods/mod-drawing.ts`) and a test there.
2. **`ModApi`** (`src/mods/types.ts`) and its implementation in `createModApi` (`src/mods/api.ts`). Put every rule (what an unloaded cell returns, what a bad
   argument does) here, not in a host.
3. **The fake host** (`src/mods/host-fake.ts`): the same port member over the in-memory world, recording what it did (`fake.out`, or `fake.rec` through `port-recorder.ts`, which the browser rig of the suite also uses).
4. **The shared suite** (`src/mods/api-suite.ts`): a case that both rigs (`host-fake.test.ts`, `host-browser.test.ts`) run. A rig method may be needed to set the case up
   (`SuiteRig`); add it to both rigs. Show the new case red on a broken build before you trust it.

The treasure verbs (`treasure`, `loseTreasure`) are a worked example: `HostDeps.treasure` and `HostDeps.loseTreasure` are filled by `main.ts` from `createSoloTreasure`, and `FakeHost.treasure` / `loseTreasure` fake them.

## Tests

`npm test` runs three projects: the root project (the dev flag on, so the test pack is compiled in), the nopack project (flag off, no shipped pack) and the shipped project (flag off, the shipped packs compiled in, none on). The end-to-end runs are `npm run e2e:mods` (the test pack and the Mod API v2 verbs) and `npm run e2e:siege` (three runs of the real game; both need `MODS_E2E_SCRATCH`). The API suite runs
twice in the root project: `host-fake.test.ts` and `host-browser.test.ts` (the browser host over a real `World` and `GameLoop`, which also pins the wiring:
ticks while unpaused, none paused, the kind of every real write site). Pure parts: `api.test.ts`, `ui/mod-hud.test.ts`, `ui/toasts.mod.test.ts`,
`ui/perf-overlay.mod.test.ts`. Mod API v2: `api-v2.test.ts` (the API over the recording ports), a case per verb and the cleanup order in the shared suite,
`mod-drawing.test.ts` (the browser ports over spies, the lazy build, the zero-cost counter test) and `game/loop.fx-paused.test.ts` (effects and shots stand still while the loop is paused).

## At deploy: the atlas

A pack adds tiles to the block atlas (`public/atlas.json` and `public/atlas.png`). The atlas holds 1024 tiles and the core
uses about 480. The pack check returns the margin (`atlasMargin`) and a test asserts it is positive.

**Adding tiles moves every tile.** So a release that adds a pack needs the atlas re-upload. Upload `atlas.json` and the
atlas image **before or with** the bundle. A new bundle with an old atlas fails to start with `Atlas missing tile`. The
order of a release is in `docs/persistence.md` (API first, then the site by hand, then the Cloudflare purge). A deploy needs Julien's go-ahead.

## What is NOT in the mod system (spec A)

- No mobs, paths, shots, blast effects, gates, map markers or sounds in spec A. They belong to the siege (spec B): that is Mod API v2, above.
- Spec A shipped no pack; the siege ships since spec B and is on for every player since 2026-10-12. With no pack compiled in (the nopack project), the R row is hidden,
  and a world plays exactly as before (the nopack tests pin this).
- No multiplayer in spec A. In a multiplayer world the browser runs no pack. Spec C adds the Node host (see "Multiplayer: Mod API v3 and the host").
- Spec A changed no wire protocol, no server, no `CLIENT_VERSION` and no `MC_MIN_CLIENT`. Spec C adds the `mod` role, the mod frames and `CLIENT_VERSION` 4 (`MC_MIN_CLIENT` stays 3; `docs/protocol.md` section 12).
  The bot SDK does not run packs in a bot. It hosts them only in the Node mod host.
- No packs loaded at run time, no mod loading by the player, no resource packs. Packs are compiled in by hand.
- No pack key bindings. R is a core action.
- A mod cannot give counts directly, cannot touch the inventory except through `give`, cannot write bedrock, cannot write
  outside the world, cannot write or remove the treasure block except through `loseTreasure`, and cannot place a solid
  block inside a player (ruling A11).
- Storage is at most 64 KiB per mod per world (ruling A6).
- The siege freezes while the Craft screen or the Esc menu is open in single player (ruling A12).
