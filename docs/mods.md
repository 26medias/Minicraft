# Mods: the Mod API and the hosts

How a pack's rules code runs. How to make a pack (blocks, tiles, recipes, ids) is in `mods/README.md`. The design and the
rulings (A1 to A16) are in `docs/superpowers/specs/2026-10-09-mod-system-design.md`; section numbers below are the spec's.

A pack's `rules()` returns `{ init(api) }`. `init` receives the **Mod API** and returns a **ModInstance** with any of these hooks:
`tick(dtMs)`, `onBlockEdit(e)`, `onTracked(e)`, `onCraft(e)`, `onJoin(p)`, `onLeave(p)`, `dispose()`. Rules code imports only
`src/mods/types` (and tile helpers); it never touches `World`, `GameLoop` or the DOM.

## The files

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
| Variants | `variant(id)` gives `{ base, facing, empty }` or null; `withVariant(id, { facing?, empty? })` |
| Writes | `setBlock(x,y,z,id): boolean`, `setBlocks(cells): number` (at most 512 cells per call and 2048 per tick; returns how many cells now hold their id). Refused: unloaded cell, outside the world, bedrock, any cell whose old or new id is the treasure (1009), a cell the edit guard refuses, a solid block inside the player, an unknown id |
| Tracked | `tracked()`: every block of this pack's `trackedBlocks` rows, anywhere in the world (modified chunks are pinned in solo; their neighbours may read -1) |
| Players | `players()`, `me()`, `count(playerId, name)` (a variant name counts its base item), `aim(playerId)`, `researchLevel(playerId)` (this pack's research), `hasResearch(playerId, id)`, `treasure(playerId)`, `loseTreasure(playerId, cells)` (the last two answer null and false until the solo treasure is wired, slice S7) |
| Items | `give(playerId, name, count, { hotbar? })`: false for an unknown name, air, a count that is not a positive integer, the treasure at its cap of 1, or a block of a compiled pack that is not on in this world. A variant name gives its base item. `hotbar` defaults to **false** and is ignored for `itemOnly` blocks |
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
pack is switched off and on, and the mod's HUD line reads `<label> stopped. Switch it off and on.` (the mod can no longer change that line).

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

1. **`HostDeps`** (`src/mods/host-browser.ts`): what the browser host needs from the game for it (a new member, optional if a later slice fills it), and the
   matching member of `ApiPort` (`src/mods/api.ts`) with its adapter in `browserPort`.
2. **`ModApi`** (`src/mods/types.ts`) and its implementation in `createModApi` (`src/mods/api.ts`). Put every rule (what an unloaded cell returns, what a bad
   argument does) here, not in a host.
3. **The fake host** (`src/mods/host-fake.ts`): the same port member over the in-memory world, recording what it did in `fake.out`.
4. **The shared suite** (`src/mods/api-suite.ts`): a case that both rigs (`host-fake.test.ts`, `host-browser.test.ts`) run. A rig method may be needed to set the case up
   (`SuiteRig`); add it to both rigs. Show the new case red on a broken build before you trust it.

The treasure verbs (`treasure`, `loseTreasure`) are an example in progress: the interface and the port members exist and answer null and false; slice S7 fills
`HostDeps.treasure` and `HostDeps.loseTreasure` (and `FakeHost.treasure` / `loseTreasure`).

## Tests

`npm test` runs the root project (the dev flag on, so the test pack is compiled in) and the nopack project (flag off, production's shape). The API suite runs
twice in the root project: `host-fake.test.ts` and `host-browser.test.ts` (the browser host over a real `World` and `GameLoop`, which also pins the wiring:
ticks while unpaused, none paused, the kind of every real write site). Pure parts: `api.test.ts`, `ui/mod-hud.test.ts`, `ui/toasts.mod.test.ts`,
`ui/perf-overlay.mod.test.ts`.
