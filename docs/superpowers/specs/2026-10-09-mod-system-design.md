# Mod system and generic engine parts (spec A)

Status: v2, after gate 1 (four reviewers; about 20 blocking findings, nearly all proved by running code). 2026-10-09.
Branch `mobs`. Parent: `2026-10-09-siege-overview-design.md` (decisions D1–D9).
Scope: single player only. Multiplayer is spec C; the siege mod itself is spec B.

## 1. Goal and non-goals

**Goal.** A pack folder under `mods/<name>/` can add blocks, code-drawn tiles, recipes, research, craft tabs and rules
code. The engine merges the packs, gates them per world, and runs their rules at a fixed step. The siege (spec B) is the
first real pack. A small **test pack** proves the system and never ships to production.

**In A:**
1. Pack format, registry, merge, id ranges, pack check (§3).
2. Facing variants, base-item mapping and the R key (§4).
3. Research items and `requires` on recipes, and their screens (§5).
4. Per-world mod switch, mod storage and per-player research in the save, the cloud API and the dual store (§6).
5. Mod API v1, the engine write path and event funnel it needs, two hosts, one shared API suite (§7).
6. The solo treasure (§8).
7. The Mods panel and the player-facing copy (§9).
8. Docs, tests, pins (§10, §11).

**Not in A (so not stubbed):** mobs, paths, shots, blasts as effects, gates (spec B); any server, protocol, SDK or
mod-host change, and `CLIENT_VERSION` / `MC_MIN_CLIENT` (A has no wire change; spec C decides). Pack-defined key
bindings are **cut** (R is a core action; no pack in B needs a key).

## 2. Rulings

| # | Ruling |
|---|---|
| A1 | Pack blocks are always in `BLOCKS` (so a world keeps them when a pack is switched off). A pack is **on or off per world**; off hides its recipes, research, tabs, inventory rows and rules. A pack block already placed stays and still renders and mines. Counts are kept. |
| A2 | In multiplayer worlds all packs are off. This is an **explicit rule**: `enabled = mp ? [] : save.mods.enabled` in `main.ts`, with a test (pack on in the save + mp set → no pack active). The catalog filter alone does not hide pack research or recipes. |
| A3 | Block forms: **plain** (1 id), **empty-only** (2 ids: full, empty), **facing** (8 ids: 4 facings × full/empty). The first id of a row is the item; it keeps the row's name and is the only id the inventory, hotbar, recipes and saved hotbars know (`baseIdOf`). |
| A4 | Research is **not** an inventory block. It is a list of ids in the player's save (`player.research`). Unknown ids are kept on load. |
| A5 | A pack declares its craft tabs. Research and recipes both use the Craft screen; locked cards show a lock and the research picture (§5). |
| A6 | Mod storage: **keyed** JSON, total at most **64 KiB measured in UTF-8 bytes** per mod per world, the same measure on the client and in the API. A write past the cap returns `false`; it never throws. |
| A7 | The solo treasure is granted at world load **and when a pack with `usesTreasure` is switched on**, once per world. It is the wave target only: no zone, no kingdom code. |
| A8 | No pack ships in A. With none shipped, "Mods" is hidden in the Esc menu. The test pack is compiled in only with `MC_DEVPACK=test` (dev, tests, e2e); a `dist/` check proves it is absent from production. |
| A9 | Accepted: an **old cached client** re-saves local storage without the new fields (the cloud keeps them through the API guard). If `player.treasure` is lost, a second treasure may be granted unless the inventory already holds one (§8). Research and pack lists are not lost in the cloud; offline they can be. |
| A10 | `now()` is **per session**; it restarts at 0 on each load. Mods store remaining durations in storage, never absolute times. |
| A11 | Mod writes never give counts to the player (no `applyRemoved`), never change the inventory except through `give`, and cannot place the treasure (id 1009) or a solid block inside a player. |
| A12 | The craft screen and the Esc menu freeze the siege in solo (`loop.paused`). Wanted: a kid reading the craft screen is not attacked. |
| A13 | Packs work on version 2 and 3 worlds alike: the new fields go in the API's shared base shape. |
| A14 | The Mods panel is a plain Esc-menu panel anyone can use. Switching a pack **on** needs the cloud API to answer `modsField: 1` when a cloud URL is configured; otherwise the switch is greyed with "Not ready yet" (§6). |

## 3. Packs

### 3.1 Layout and registry

```
mods/<name>/
  pack.ts       // export default definePack({...}): rows only, NO ids
  ids.json      // name -> id, append-only, written by `npm run gen-mod-ids`
  rules/        // TypeScript on the Mod API only (spec B fills it for the siege)
mods/_test/     // the test pack (id range 1010–1039); same layout
```

`src/mods/shipped.ts` is a hand-edited list of imports (`SHIPPED_PACKS`). `ACTIVE_PACKS = SHIPPED_PACKS` plus the test
pack when the compile-time constant `__MC_DEVPACK__` is true. The constant is a Vite `define` set by
`MC_DEVPACK=test`, so **the main thread and the chunk worker both see it** (the worker has its own module graph). Vitest
sets it always. No `import.meta` or runtime flag is used.

Id ranges: core blocks use 0–1009; **1010–1099 are reserved for dev packs and never ship**; shipped packs use 1100–65534;
the siege takes 1100–1999. `CatalogMax` stays the highest **core** id (1009): `scripts/gen-server-catalog.ts` and
`src/net/catalog-gen.test.ts` compute it from BASE, CATALOG and EXTRA only, and a test fails if any pack id is at or
below `CatalogMax`. (Spec C raises the server catalog on purpose, with `MC_MIN_CLIENT`.)

```ts
export type PackDef = {
	name: string;                                          // folder name; the storage and save key; ^[a-z0-9_-]{1,32}$
	label: string;                                         // player-facing, short
	blurb: string;                                         // one plain sentence for the Mods panel
	idRange: readonly [number, number];
	usesTreasure?: boolean;                                // A7
	blocks: readonly PackBlock[];
	derivedTextures: Readonly<Record<string, DerivedTexture>>;  // tile name -> row (same type as DERIVED_TEXTURES)
	research: readonly ResearchDef[];
	recipes: readonly PackRecipe[];
	craftTabs: readonly PackCraftTab[];                    // { id, title, iconBlock }
	trackedBlocks?: readonly string[];                     // block names the engine indexes for the mod (§7.3)
	rules?: () => ModRules;
};
export type PackBlock = {                                  // the engine fills BlockDef defaults (solid, opaque, light 0, ...)
	name: string; label: string; hardness?: number; lightLevel?: number; sound?: BlockSound;
	craftedOnly?: boolean;                                 // default true
	form: 'plain' | 'empty-only' | 'facing';
	tiles: PlainTiles | EmptyOnlyTiles | FacingTiles;      // tile names, §3.3
};
```

`definePack` fills the defaults and freezes the object. `Recipe.tab` becomes `string` (core tabs stay literals in a
`CORE_TABS` list); `Recipe.output` gains `{ kind: 'research'; id: string }`; `Recipe.requires?: string[]`. The helpers
`one` and `ore` are exported from `recipes.data.ts`. `dependsOn` is **not** part of A.

### 3.2 Ids and merge

The registry looks up `ids.json[name]` when it merges, so `pack.ts` holds no ids. `npm run gen-mod-ids` is
**append-only**: it assigns the next free id (8 for a facing row, 2 for empty-only, 1 for plain) inside the range and
never edits or removes an entry. A row removed from `pack.ts` keeps its ids reserved. `scripts/check-mod-ids.ts --base
<rev>` compares `ids.json` with the copy at the merge base and fails if any entry changed or went missing; it is part of
the verification step, and its logic is unit-tested on fixtures that show it goes red on a rewritten id.

`src/data/blocks.data.ts` builds `BLOCKS = dense([...BASE, ...CATALOG, ...EXTRA, ...packBlocks(ACTIVE_PACKS)])`. Facing
rows expand to 8 `BlockDef`s with `id = base + facing + 4 × empty` (facing 0..3 = N, E, S, W); names `<name>`,
`<name>__e`, `__s`, `__w`, `<name>__n_empty`, `__e_empty`, `__s_empty`, `__w_empty`. Empty-only rows give `<name>`,
`<name>__empty`. New `BlockDef` fields: `variantOf?: string` and `variant?: { facing: 0|1|2|3|null; empty: boolean }`; a
variant copies `hardness`, `lightLevel`, `lightFilter`, `sound` and `label` from its base. Facing rows use `six`
textures. Measured by the engine reviewer: growing `BLOCKS` from 1010 to 1996 costs a UV table of 187 KB and about 0.4 ms
to build; the mesher time does not change.

### 3.3 Tiles

Tiles are code-drawn `DerivedTexture` rows keyed by tile name. A row has one PNG `source`, a tint and an optional 8×7
`over` icon; derived-from-derived is not supported, so every tile is its own row. Per state (full, empty):
**facing** = `front`, `side`, and `top` ×4 (one per facing, with an arrow icon drawn rotated), so Noah can see the
direction from above; **empty-only** = `front`, `side`, `top`; **plain** = `all`. Empty tiles are grey-tinted rows with
a mark, not colour alone. The pack rows are merged into `DERIVED_TEXTURES` itself (type-only imports, no cycle) so
`requiredTextureNames`, `alphaModeFor` and `build-atlas` see them. `build-atlas` takes `--devpack` to add the test pack's
tiles; `npm run dev:devpack` builds that atlas and then runs Vite with `MC_DEVPACK=test`; production `prebuild` never
passes the flag. A facing row costs 12 tiles, an empty-only row 6. The atlas holds 1024 tiles and has 480 now, so the
pack check enforces `core + all packs ≤ 1024` and prints the margin. Adding tiles moves every tile: **an atlas change
needs the atlas re-upload** at deploy (spec B).

### 3.4 Pack check (`src/mods/check.ts`; runs for every shipped pack and the test pack)

- every id inside `idRange`; ranges disjoint; shipped ranges ≥ 1100; dev ranges inside 1010–1099;
- every `ids.json` name present once; a facing row's 8 ids (empty-only 2) do not overlap another row (this would
  otherwise crash the site at module load in `dense()`); names unique across `BLOCK_BY_NAME`;
- every recipe input is a counted block or a block of this pack; every `requires` is a research of this pack; research
  and recipe ids are unique across core and all packs; no research cycle; research ids ≤ 64 characters;
- every craft tab named by a recipe exists; every research uses the pack's `research` tab id;
- every tile resolves (core PNG, derived row, or sources row); the atlas budget holds;
- every `craftedOnly` block (the default) is the output of a recipe;
- pack and storage keys match `^[a-z0-9_-]{1,32}$`.

## 4. Facing variants, base items and the R key

- **One base-item rule.** `baseIdOf(id)` returns the first id of the row. `itemNameOf(id)` returns the base name.
  Every place that turns a block id into an inventory item uses them: `nameOf` and `onRemoved` in `inventory.ts`
  (**including the `rose` list that `autoHotbar` reads**), `craft-apply.ts:18`, `craft-model.ts:171`, hotbar badges,
  `resolveHotbar` (a saved hotbar id that is a variant is replaced by its base on load), the sound lookup, and the
  bots' `onRemoved` copy in `bots/src/brain2/runner.ts`. A test asserts the **hotbar contents** after mining each
  variant in a must-mine world, not only the inventory.
- **Place.** `tryPlace` receives `cam.yaw` (as `loop.ignite` already does). A base id with a variant set places
  `variantId(base, facingFromYaw(yaw), empty=false)`. `facingFromYaw` uses `yawDir` and this table: `nz→0 (N)`, `px→1
  (E)`, `pz→2 (S)`, `nx→3 (W)`. The front tile is on the side the player looks toward (so the block faces **away** from
  the player; verified on the real mesher: N is `nz`, E is `px`, S is `pz`, W is `nx`; the tile is upright). The same
  rule applies to shift-replace. The count is spent on the base name. Bots place the base id (north); accepted.
- **R.** New action `rotate`: default `KeyR`, in `LETTER_ACTIONS` (AZERTY), a row in `controls.data.ts`. Handler: not
  under the colour picker (`shouldHandleKey` blocks it there), `!e.repeat`, uses `loop.aim` (no new raycast). On a
  variant block it writes `facing = (facing + 1) % 4`, keeping `empty`, with `world.setBlock` and
  `markChunkDirtyAround` only (variants share light; no relight), cancels `mining` if the aimed cell is the mine
  target, plays a click, and emits the engine edit event with kind `rotate` (§7.3). A non-variant target: nothing, no
  sound. First time a facing block is placed in a world, a toast: "Press R to turn it."
- **Mining a variant** gives the base item (single mine, area pickaxe, TNT).
- **Inventory UI.** Rows skip blocks with `variantOf` and blocks of packs that are off in this world. The
  inventory-rows test requires every live block without `variantOf` of an active pack to be in a row.
- **First empty block** in a world: toast "<label> is out of ammo. Pick it up and put it down again to fill it." (the
  mod triggers it through `toast`).

## 5. Research and recipes

```ts
export type ResearchDef = { id: string; label: string; tier: number; needs: Ingredient[]; requires?: string[]; iconBlock?: string };
```

- **One row, not two.** A `ResearchDef` is converted by the engine into a `Recipe` with `output: { kind: 'research', id }`
  and `tab` = the pack's research tab. Authors write research once.
- **Owning.** `PlayerSave.research?: string[]`; `Player.research: Set<string>`; at most 512 ids (each ≤ 64).
- **`canCraft`** refuses a research that is owned, short of ingredients, or whose `requires` are not all owned; and any
  recipe whose `requires` are not owned. `craft` of a research spends the ingredients and adds the id; it never touches
  the hotbar or the inventory. `applyCraft` gets a `research` outcome: sound, toast "You learned <label>!", the card
  turns into a check mark.
- **Cards.** `craftCards` gets the state `locked`: lock icon plus the **picture** of the needed research (its
  `iconBlock`), no ingredient bars; tapping a locked card jumps to the Research tab and highlights the needed card.
- **Level.** `researchLevel(owned, defs)` = max tier among owned research that the **calling pack** defines (0 when
  none). Tiers need not be consecutive. Scoped per pack so a second pack cannot change the siege level.
- **Tabs.** `CRAFT_TABS` = core tabs + the tabs of the packs on in this world; a tab with no cards is hidden. A tab with
  more cards than the page size pages like the existing tabs (the 10-card pin in `craft-model.test.ts` is updated, not
  bypassed).
- **Counted and crafted-only sets.** `COUNTED` is built from the merged recipes of the **active** packs;
  `CRAFTED_ONLY` effective = core list + pack blocks with `craftedOnly` (default true). So `pea_shooter` costs a count to
  place and a pack ingredient (such as `bone`) cannot be placed and mined again for free. The bot SDK's exported
  `CRAFTED_ONLY` and `blockNames()` follow: `blockNames()` lists only ids ≤ the welcome `catalogMax` and hides variants.
- **Save plumbing.** `resolvePlayerExtras` keeps `research` (strings, de-duplicated, capped) and still drops unknown
  inventory keys (a pack removed from the build loses its counts; accepted, A9).

## 6. Saves, cloud API and the dual store

The rule is world v2's: **never break saves**. All new fields are optional.

```ts
PlayerSave.research?: string[];
PlayerSave.treasure?: { x: number; y: number; z: number } | null;    // undefined = never granted; null = granted, not placed
WorldSave.mods?: { enabled: string[]; storage: Record<string, Record<string, unknown>> };  // storage[pack][key] = JSON
```

**Omit rule (per field).** A field is sent as soon as the world has *ever* had a value, and omitted only when it is
`undefined`. So `mods` is sent from the first switch-on (including `{enabled:[],storage:{...}}` after the last pack goes
off), `treasure: null` is sent after the first grant, and `research` from the first research. This makes the API guard
(`keepStoredExtras`) and `fillMissingFrom` behave: omission means "never set", not "empty". `samePlayerAndMode` and
`fillMissingFrom` treat `undefined` and an empty value as different (`treasure` null vs undefined too).

| File | Change |
|---|---|
| `src/persistence/adapter.ts` | the three types |
| `localStorage.ts` (meta write `:174-185`) | write `mods`; load already spreads the meta |
| `cloud.ts` (`Wire`, `decode`, `saveWorld`) | `mods` in the wire type, decode list and body list; `player.research/treasure` ride in `player` |
| `autosave.ts` | snapshot lists `mods`, `player.research/treasure`; `mods` comes from a getter (`getMods`, like `getPlayer`) because it changes after construction |
| `dual.ts` | compare and fill the new fields by the omit rule |
| `api/src/schema.ts` | `mods` goes in **`baseShape`** (v2 and v3; the v2 object strips unknown keys, proved by test); `player` gains `research` (≤ 512 strings, each ≤ 64, pattern-free) and `treasure` (xyz ints or null). Pack and storage keys match `^[a-z0-9_-]{1,32}$`; `enabled` ≤ 32; `storage` ≤ 32 packs; **a refine measures each pack's storage in UTF-8 bytes (≤ 64 KiB)** |
| `api/src/handlers.ts` | widen `WireBase` and `StoredWorld`; `keepStoredExtras` validates stored `mods` and `research` with the same zod sub-schemas (`safeParse`, like inventory) before keeping them; `/health` adds `modsField: 1` |
| `api/` tests | `schema.test.ts:95-155`, `handlers.test.ts:229, 295-320`, and the exact health body pins `:190, :436` |
| `deploy.sh` | `--verify` checks `modsField: 1` |
| `docs/persistence.md` | fields, guard rows, release order, old-client behaviour (an old client loads a new save: pack ids are unknown cells that draw as nothing and survive a re-save) |

**Client gate for the old API.** Against the old API: top-level `mods` on v3 gets a 400 and the client retries the whole
PUT for ever; `player.research/treasure` get a 200 and are **silently stripped**; `mods` on v2 is stripped too. So the
Mods panel enables a pack only when, with a cloud URL configured, `/health` answers `modsField: 1`; with no cloud URL
(local only) it is allowed. Otherwise the switch is greyed ("Not ready yet"). The site is still deployed after the API.

`mods.storage.set()` marks the autosave dirty **only when the JSON text changed**.

## 7. Mod API v1, the engine write path and the hosts

### 7.1 Rules

```ts
export type ModRules = { init(api: ModApi): ModInstance };
export type ModInstance = {
	tick?(dtMs: number): void;
	onBlockEdit?(e: BlockEdit): void;
	onTracked?(e: { x: number; y: number; z: number; id: number; added: boolean }): void;
	onCraft?(e: { playerId: number; recipeId: string; kind: 'block' | 'pickaxe' | 'research' }): void;
	onJoin?(p: ModPlayer): void;      // solo: fires once at init for me()
	onLeave?(p: ModPlayer): void;
	dispose?(): void;
};
export type BlockEdit = { x: number; y: number; z: number; oldId: number; newId: number;
	kind: 'place' | 'mine' | 'rotate' | 'blast' | 'mod' | 'replace' };   // liquids are never delivered
export type ModPlayer = { id: number; key: string; name: string; x: number; y: number; z: number };  // solo id 0; key = the name
```

### 7.2 API (synchronous)

| Group | Members |
|---|---|
| Reads | `block(x,y,z)`: the id, or **−1 when the chunk is not loaded** (it never generates; mods act inside the loaded radius, `DATA_RADIUS` = 8 chunks); `isLoaded(x,z)`; `isSolid(x,y,z)` (false when unloaded); `surfaceY(x,z)` (−1 when unloaded); `name(id)`, `idOf(name)`; `height`; `dx(ax, bx)`: signed east–west delta that wraps on planet worlds (positions are canonical; never use `\|dx\|` on raw x) |
| Variants | `variant(id): { base; facing; empty } \| null`; `withVariant(id, { facing?, empty? }): number` |
| Writes | `setBlock(x,y,z,id): boolean`; `setBlocks(cells, opts?): number` (cap 512 cells per call; returns how many applied). Both return false/0 for out-of-bounds, unloaded, refused by `editGuard`, id 1009, or a solid block inside a player. They run through the engine write path of §7.3 |
| Tracked | `tracked(): Iterable<{x,y,z,id}>`: loaded blocks whose name is in the pack's `trackedBlocks` |
| Players | `players()`, `me()`, `count(playerId, name)`, `aim(playerId): {x,y,z,id} \| null`, `researchLevel(playerId)` (this pack's research only), `hasResearch(playerId, id)`, `treasure(playerId)`, `loseTreasure(playerId)` |
| Items | `give(playerId, name, count, opts?: { hotbar?: boolean })`: false for an unknown name, air, a count that is not a positive integer, the treasure at its cap, or a block of a pack that is off; a variant name is mapped to its base; `hotbar` defaults to **false** (a drop never overwrites the block in Noah's hand) |
| HUD | `hud.line(text \| null)`, `hud.bar(fraction \| null)`: one line and one bar **per mod** (stacked by mod name); `toast(text, { merge?: string })`: toasts with the same `merge` key within 2 s become one ("+3 Bone"), kind `mod`, capped at 3 on screen |
| Storage | `storage.get(key): unknown` (a copy), `storage.set(key, json): boolean`, `storage.keys()`, `storage.bytes()` (UTF-8 bytes in use) |
| Time and random | `now()` (ms of mod time this session, A10); `random()` seeded from the world seed and the mod name |

`loseTreasure(playerId)` is the **only** way a mod ends the treasure: the engine removes the block with a TNT-sized
blast written by the mod (spec B passes the cells), puts the treasure back in the inventory, sets `player.treasure =
null`, and shows the toast. A raw `setBlock` onto the treasure cell is refused.

### 7.3 Engine write path and event funnel (new engine code)

- **`loop.setCell` / `loop.setCells`** are the one mod write path (the player's own edits have none: mining is inline,
  `placeBlock` needs a hit). They: clear block effects of the old id (primed TNT, lamp registry); cancel `this.mining`
  when the cell is the mine target (no dupe); write through `World` (so `editGuard` applies); relight and remesh on the
  **bulk lane** (the liquid scheduler precedent: measured 0.01 ms relight, about 4.5 ms median and 22 ms worst for one
  synchronous chunk remesh, so 30 cells over 4 chunks on the edit lane cost about 18 ms in one frame); never call
  `applyRemoved`/`onPlaced` (A11). `World.setBlock` keeps returning void; the loop methods compute the boolean.
- **Event funnel.** `World` gets a listener list `addEditListener((x,y,z,old,new,kind) => void)` fired from `setBlock`
  and `setBlockFlow` after the write. `world.onLocalWrite` is untouched (it is the multiplayer sync slot). The `kind`
  comes from a field the loop sets around its own calls (`place`, `mine`, `blast` for TNT and area tools, `rotate`,
  `replace`, `mod`); liquid flow is dropped by the listener. The host **queues** events and delivers them at the start of
  the next tick, so a mod cannot recurse. A mod's own writes are delivered with `kind: 'mod'`; a mod ignores them. A
  rotate (old and new are variants of one base) is `rotate`, never `place`: R cannot refill ammo.
- **Tracked index.** For each pack with `trackedBlocks`, the host keeps a position set of the loaded blocks of those
  names, updated from the funnel and from a scan when a chunk loads or unloads; `onTracked` reports additions and
  removals (so a TNT blast that removes a defence is seen, and a defence in an unloaded chunk is dormant).
- **Craft hook.** `applyCraft` calls `host.onCraft`.
- **Treasure funnel.** The same listener clears `player.treasure` whenever the treasure cell stops being 1009 (shift-
  replace, a mod, anything), and sets it when 1009 is placed.

### 7.4 Browser host (`src/mods/host-browser.ts`)

- One instance per loaded world, over `mods.enabled ∩ ACTIVE_PACKS`. Each pack's `rules()` is `init`ed once. Storage is
  **one live store** owned by the host and written through `autosave.getMods`; a toggle in the Mods panel inits or
  disposes only the changed pack and never re-reads the load-time save (no roll-back).
- **Fixed step in integer milliseconds.** `step(dtMs)` adds to an integer accumulator and ticks while it holds ≥ 100 ms,
  subtracting 100. At most 5 ticks per call (defensive). The renderer clamps a frame to 100 ms, so the game makes at
  most one tick per frame and **runs slower than real time under 10 fps**; it does not catch up.
- **Wiring.** Called from `GameLoop.simulate()` after liquids and TNT. In solo `simulate` is not called while paused and a
  hidden tab runs no `requestAnimationFrame`, so no extra gate exists. A loop test counts test-pack ticks through
  `tickBody`: ticks while unpaused, none while `paused`, none in the inventory screen (A12).
- **Errors.** A hook that throws is logged once per hook with the pack name. After 5 throws in a row the hook is
  disabled until the pack is toggled; a storage over-cap `false` is not an error.
- **Budget.** Each tick's duration is recorded and shown in the F3 overlay; a tick over 8 ms logs a warning at most once
  a second. No hard kill. Spec B uses this to measure path cost.

### 7.5 Fake host (`src/mods/host-fake.ts`)

An in-memory world (a `Map` of cells over a flat default; unloaded cells are those never declared loaded), a manual clock,
scripted players, recorded outputs (`edits`, `given`, `hud`, `toasts`, `storage`). Every rules unit test uses it.

### 7.6 Shared API suite (`src/mods/api-suite.ts`)

`runApiSuite(makeHost)` runs the same cases on the fake and the browser host (real `World`, stub loop):
`block` on an unloaded cell is −1 and `setBlock` there is false; a refused `setBlock`; `setBlocks` cap and count;
`give` and each of its false cases; storage copy semantics, keyed get/set, the cap in UTF-8 bytes (`'é'×40000` is over),
`set` marks dirty only on a change; tick cadence **in integer ms** (10 ticks per simulated second at 30, 60 and 144 Hz
frame sizes, and ≤ 1 tick per frame at dt = 100 ms); an event is delivered once, at the next tick, with the right kind
(`place`, `mine`, `rotate`, `mod`; no liquid events); a throwing hook is isolated and disabled after 5; `random()` is
reproducible from a seed and **differs for another seed or mod name**; `dx` across the wrap seam. Spec C adds the Node host.

## 8. The solo treasure

- **Grant.** In single player, when `player.treasure === undefined`, at world load if a `usesTreasure` pack is on, and
  also when such a pack is switched on: unless the inventory already holds one, `treasure_block: 1` goes to the
  inventory (the cap of 1 stays) and onto the hotbar (`craftedBlockSlot`), `player.treasure = null`, the autosave is
  marked dirty, and a toast reads "Your Treasure Block is on your hotbar. Put it down where you want your base."
- **Place.** `loop.kingdomRefuses` lets id 1009 through in solo whenever `player.treasure !== undefined` (a pack on or
  off; with the pack off it is inert). No box, no `KingdomStore`, no `editGuard`. The funnel (§7.3) saves the position;
  toast "Your treasure is here. Keep it safe."
- **Mine back.** Mining it alone (existing rule) returns it (count 1; in a non-must-mine world it goes to the hotbar
  too) and the funnel sets `player.treasure = null`; toast "Treasure picked up. Put it down to play again." TNT and
  area tools still never remove it (kingdoms R3).
- **Pack off.** The block, the count and `player.treasure` stay.
- Comments in `crafting.data.ts` and `blocks.extra.data.ts`, and `docs/kingdoms.md` R1, are amended ("one per player;
  in solo only when a pack uses it, with no zone").

## 9. Mods panel and player-facing words

A panel in the solo Esc menu, shown when `ACTIVE_PACKS` is non-empty: one switch per pack with its picture, label and
`blurb`; below, "Your blocks stay. Monsters stop. Turn it on again any time." (the words follow the pack; spec B writes the
siege's). Switching **on** grants the treasure at once (A7) and shows its toast; the switch is greyed when the API
check of §6 fails. A pack the world has on but the build lacks stays in `enabled`, greyed "Not in this version". Words in
the screens avoid "mod" and "game"; they use the pack label. A running wave when a pack is switched off is spec B's
decision (cancel or resume); A guarantees `dispose` then `init` with the same storage.

## 10. Tests and gate evidence

Each test must be shown **red on a broken build** at gate 2 and at verify:

- **Pack check:** fixtures of bad packs (id outside range; overlapping rows; reused name; unknown input; research cycle;
  missing tab; missing tile; atlas over budget; id of 65 characters) each fail with the message.
- **Merge (real `BLOCKS`):** with `MC_DEVPACK` on, the real `BLOCKS`, uv table, `COUNTED`, `CRAFTED_ONLY`, the tuft
  offset and `CRAFT_TABS` include the test pack at the right ids; with it off (a subprocess check of the production
  build) they do not, and `dist/` contains no test-pack name.
- **Ids:** the generator is append-only (a fixture that rewrites an id fails `check-mod-ids`); `CatalogMax` is 1009 and a
  test fails if a pack id is at or below it.
- **Facing:** place from the four `yawDir` results; the test asserts **which face (`nz`, `px`, `pz`, `nx`) carries the
  front tile**, that R turns it clockwise N→E→S→W→N and keeps `empty`, asserting the id **after each press**; mining each
  variant gives the base item **and the hotbar holds the base id**; shift-replace places the facing variant; R under the
  colour picker does nothing; R with `e.repeat` does nothing.
- **Research and counts:** `canCraft` cases (owned, short, locked); craft adds the id and spends ingredients; no
  research key in the inventory object; a save with an unknown research id survives load → save; a pack block costs a
  count to place; a pack ingredient cannot be placed for free.
- **Saves:** localStorage, cloud wire, autosave snapshot and dual store round-trip the new fields by the omit rule: a
  last-pack-off save and a mined-back-treasure save **replace** the stored values (they are not kept by the guard); old
  saves load with the fields undefined; `treasure: null` is never omitted; v2 and v3 bodies both keep `mods` through the
  API; other unknown keys are still rejected; `keepStoredExtras` keeps validated `mods`/`research` for an old client; a
  storage value over 64 KiB **in bytes** is rejected on both sides; `cd api && npx tsc --noEmit` is clean.
- **A2:** pack on in the save + multiplayer set → no pack active, no pack research or recipe shown.
- **Host and API:** `runApiSuite` on both hosts (§7.6); the `tickBody` wiring test; the F3 tick-time readout exists.
- **Solo treasure:** grant once at load, grant at switch-on, no second one after a reload or when the inventory has one,
  place saves the position, shift-replace and a mod edit clear it, mine back clears it, `treasure: null` survives a
  save → load, pack off keeps it placeable.
- **Bots:** `blockNames()` hides variants and ids above `catalogMax`.
- **Updated pins:** `blocks.extra.test.ts:12-13, 33` (core length vs. core + test pack), `inventory-rows.test.ts:27`,
  `craft-model.test.ts:140-156` and `recipes.data.test.ts:57-67` (core tabs unchanged; pack tabs tested separately),
  `crafting-docs.test.ts`, `catalog-gen.test.ts` (core-only), `texture-sources.test.ts:13` (459, unchanged).
- **E2E (`scripts/mods-e2e.ts`, Playwright headless, localhost):** runs the dev build with `MC_DEVPACK=test`; **blocks
  the production save-API routes** (as `scripts/mp-e2e.ts:207` does) so nothing is written to the production bucket;
  turns the test pack on, craft research, craft the facing block, place it, press R four times and assert the block id
  after each press, mine it, reload and see research, the pack and the block still there.

## 11. Files

New: `src/mods/{shipped,registry,check,types,host-browser,host-fake,api-suite,variants}.ts`, `src/game/research.ts`,
`src/ui/{mods-panel,mod-hud}.ts`, `mods/_test/*`, `mods/README.md`, `docs/mods.md`, `scripts/{gen-mod-ids,check-mod-ids,
check-dist,mods-e2e}.ts`, tests beside each.
Changed: `blocks.data.ts`, `blocks.base.data.ts`, `crafting.data.ts`, `recipes.data.ts`, `crafting.ts`, `craft-apply.ts`,
`craft-model.ts`, `inventory.ts`, `hotbar.ts`, `place.ts`, `loop.ts`, `world.ts` (listener list), `main.ts`,
`keybindings.data.ts`, `input-gate.ts`, `controls.data.ts`, `player-extras.ts`, `treasure-grant.ts`, `toasts.ts` (kind
`mod`), `hud.ts`, `perf-overlay.ts`, `atlas-derive.ts`, `scripts/{build-atlas,gen-server-catalog}.ts`, `vite.config.ts`
(`define`), `package.json` scripts (`dev:devpack`, `gen-mod-ids`), `packages/minicraft-bot/src/*` (`blockNames`,
`CRAFTED_ONLY`), `bots/src/brain2/runner.ts`, the persistence files and `api/src/{schema,handlers}.ts`, `deploy.sh`,
`CLAUDE.md` (amend "Redstone, command blocks, automation, farming" with "except mod defence blocks"; Extensibility lists
pack id ranges), `docs/{persistence,kingdoms,crafting}.md`.

## 12. Risks and accepted limits

- **Atlas tiles** are the real limit, not the dense array (§3.3); the pack check prints the margin.
- **Mod writes cost.** Even on the bulk lane a big blast remeshes several chunks; spec B measures it with the F3 tick
  readout and uses `setBlocks`.
- **Old client + new save** (A9): safe to load, may lose the new fields locally; the cloud keeps them through the guard.
- **Defences in unloaded chunks are dormant** (not fired, not counted). Accepted: the siege happens near the treasure.
- **A pack removed from the build** keeps its ids reserved (`ids.json`), its blocks draw nothing and mine as nothing.
- **Mod storage cap** is per mod; the whole save is bounded by the API's 32 MiB.
