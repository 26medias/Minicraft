# Mod system and generic engine parts (spec A)

Status: v3.2, after gate 1, its re-gate and gate 2 on the plan (and its re-check) (four reviewers each time, every claim run against code). 2026-10-09.
Branch `mobs`. Parent: `2026-10-09-siege-overview-design.md` (decisions D1–D9).
Scope: single player only. Multiplayer is spec C; the siege mod itself is spec B.

## 1. Goal and non-goals

**Goal.** A pack folder under `mods/<name>/` can add blocks, code-drawn tiles, recipes, research, craft tabs and rules
code. The engine merges the packs, gates them per world, and runs their rules at a fixed step. The siege (spec B) is the
first real pack. A small **test pack** proves the system and never ships to production.

**In A:** pack format, registry, merge, ids, pack check (§3); facing variants, base items, R (§4); research and
`requires` (§5); the save, API and dual-store fields (§6); Mod API v1, the engine write path, the event funnel, two
hosts and one shared suite (§7); the solo treasure (§8); the Mods panel and player words (§9); tests (§10).

**Not in A:** mobs, paths, shots, blast effects, gates, map markers, sounds (spec B); any server, protocol, SDK
connection, mod-host change, `CLIENT_VERSION` or `MC_MIN_CLIENT` change (A changes no wire; spec C decides); pack-defined
key bindings (cut: R is a core action).

## 2. Rulings

| # | Ruling |
|---|---|
| A1 | Pack blocks are always in `BLOCKS`. A pack is **on or off per world**; off hides its recipes, research, tabs, inventory rows and rules; placed blocks stay and still render and mine; counts are kept. |
| A2 | In multiplayer worlds all packs are off: the pure function `activePackNames(save, isMultiplayer)` returns `[]` when `isMultiplayer`; `main.ts` calls it and a test covers it (pack on in the save + multiplayer → nothing active). |
| A3 | Block forms: **plain** (1 id), **empty-only** (2 ids: full, empty), **facing** (8 ids: 4 facings × full/empty). The first id of a row is the item: it keeps the row's name and is the only id that inventory, hotbar, recipes and saved hotbars know (`baseIdOf`). |
| A4 | Research is **not** an inventory block: it is `player.research` (ids). Unknown ids are kept on load. |
| A5 | Research and recipes use the Craft screen; locked cards show a lock and the picture of the first unmet research (§5). |
| A6 | Mod storage is keyed JSON, **at most 64 KiB per mod per world, measured as the UTF-8 byte length of `JSON.stringify(storage[pack])`**, by one function in the game (`src/mods/storage-size.ts`) and one in the API (`api/` deploys alone and cannot import `src/`), with shared test vectors that cover bytes **and** key patterns. A write past the cap returns `false`. A bad key throws `TypeError` (a mod bug, not a runtime condition). |
| A7 | The solo treasure is granted at world load and when a pack with `usesTreasure` is switched on, once per world (§8). |
| A8 | No pack ships in A. With none shipped, "Mods" is hidden in the Esc menu. The test pack exists only when `__MC_DEVPACK__` is true. Accepted: once spec B compiles a pack in, the Mods entry, the R row (when it has facing blocks) and the KeyR claim appear in every world, even with the pack off, and the no-pack golden values are replaced by the "pack compiled but off" form. |
| A9 | Accepted: an **old cached client** re-saves local storage without the new fields; the cloud keeps them through the API guard. Offline, the next load may lack them. |
| A10 | `now()` is per session (restarts at 0 on load). Mods store remaining durations, never absolute times. |
| A11 | Mod writes never give counts, never touch the inventory except through `give`, cannot write or remove the treasure (id 1009), cannot write bedrock or outside the world, and cannot place a solid block inside a player. |
| A12 | The craft screen and the Esc menu freeze the siege in solo (`loop.paused`). Wanted; spec B notes it for balance. |
| A13 | Packs work on version 2 and 3 worlds alike: the new fields go in the API's `baseShape`. |
| A14 | Switching a pack **on** needs, when a cloud URL is configured, `/health` (fetched with `cache: 'no-store'`) to answer `modsField: 1`. A network failure allows the switch (offline play is local); an answer without `modsField` greys it ("Not ready yet"). Switching **off** is never gated. |
| A15 | Dev packs use ids **65000–65099** (never shipped); shipped packs use 1100–64999; core stays 0–1099 (1010–1099 are free for core growth). |
| A16 | `CatalogMax` stays the highest **core** id (1009): the generator and its test compute it from BASE, CATALOG and EXTRA, and a test fails if a pack id is at or below it. |

## 3. Packs

### 3.1 Layout, registry, the dev flag

```
mods/<name>/
  pack.ts          // export default definePack({...}): rows only, NO ids
  ids.json         // name -> id, append-only, written by `npm run gen-mod-ids`
  ids.lock.json    // the same entries; written by the generator only; a unit test compares the two
  rules/           // TypeScript on the Mod API only
mods/_test/        // the test pack (ids 65000–65099), same layout
```

`src/mods/devpack.ts` is the **only** place that reads the flag:
`export const DEVPACK = typeof __MC_DEVPACK__ !== 'undefined' && __MC_DEVPACK__;`. A bare identifier throws in
`tsx` scripts and in the bot SDK (proved), so the `typeof` guard is mandatory. The constant is defined by Vite
`define` in `vite.config.ts` (from `MC_DEVPACK=test`; it reaches the main thread **and** the chunk worker, proved on
build and dev server) and in `vitest.config.ts` (always true). `bots/vitest.config.ts` and the SDK configs do not define it:
those suites run **without** the test pack. `scripts/build-atlas.ts --devpack` sets `globalThis.__MC_DEVPACK__ = true`
before a **dynamic** import of anything that loads `blocks.data` (static imports hoist). Production `prebuild` never
passes it.

`src/mods/shipped.ts` is a hand-edited import list (`SHIPPED_PACKS`); `ACTIVE_PACKS = SHIPPED_PACKS` plus the test pack
when `DEVPACK`. **Dead-code rule (proved by a flag-off build):** Rollup folds the flag but keeps a module whose top level
calls a function, so the test pack would ship. Every pack file's call is `/* @__PURE__ */ definePack({...})`,
`definePack` is itself pure (it does not read `BLOCKS` or `BLOCK_BY_NAME` values), and the test pack's `ids.json` is
imported only from the test pack's module. `scripts/check-dist.ts` scans `dist/` **and** `packages/minicraft-bot/dist`
(the SDK build has no define; it also gets `define: { __MC_DEVPACK__: 'false' }`). **Import order:** `registry.ts` must
not import `blocks.data`; tile helpers (`rotatedIcon`, `facingTiles`) live in `src/mods/tiles.ts`; `atlas-derive.ts` imports
only the registry; pack files and `rules/` import only `src/mods/{types,tiles}` and, **as types only**, `src/data/*` (a value import of
`blocks.data` or `atlas-derive` cycles through the registry; the SDK guard and the TDZ both depend on it). `declare const __MC_DEVPACK__: boolean` lives in `src/mods/devpack.d.ts`. `tsconfig.json` and
`vitest.config.ts` include `mods/**` so pack tests type-check and run. The registry and pack types live under `src/mods`, `mods/` and `ids.json`; the bot SDK's
`guard-plugin.ts` allow-list gains `src/mods` and `mods` (the SDK build failed with "outside the SDK allow-list"
otherwise, proved).

**Atlas and tests.** Under vitest the test pack is always in `BLOCKS`, but the atlas on disk is the normal
one (built without it). So `buildUvTable` tolerates a missing tile **for a dev pack's block only**, using the first
atlas tile as a placeholder; a shipped pack's missing tile still throws "Atlas missing tile". Three existing tests
read the atlas against every block and are changed the same way (skip dev-pack blocks): `atlas-derive.test.ts` ("holds
every block face texture…" and "every block texture that is not a file is a derived texture…") and `uv-table.test.ts`
("equals the reference formula…"); each gets a sibling test that a **shipped** pack's missing tile still fails, and one
test that `build-atlas --devpack` into a temp directory holds every probe tile. The test pack's `source` PNGs are real
textured files (the `texture-derived`/`texture-alpha` tests run grey-tint and alpha checks over every derived row). A dev build
(`npm run dev:devpack` = build atlas with `--devpack`, then Vite with `MC_DEVPACK=test`, API URL blanked, see §10) has
the real tiles. `scripts/check-dist.ts` fails if `dist/` contains the test pack's names.

```ts
export type PackDef = {
	name: string;                                          // ^[a-z0-9_-]{1,32}$
	label: string; blurb: string;                          // short, plain words for the Mods panel
	idRange: readonly [number, number];
	usesTreasure?: boolean;
	blocks: readonly PackBlock[];
	derivedTextures: Readonly<Record<string, DerivedTexture>>;   // tile name -> row (the DERIVED_TEXTURES row type)
	research: readonly ResearchDef[];
	recipes: readonly PackRecipe[];                        // Omit<Recipe,'tab'> & { tab: string } (a local tab id)
	craftTabs: readonly { id: string; title: string; iconBlock: string }[];   // local ids; engine names them `<pack>:<id>`
	trackedBlocks?: readonly string[];                     // base names of rows the engine indexes (must exist)
	rules?: () => ModRules;
};
export type PackBlock = {
	name: string; label: string; hardness?: number; lightLevel?: number; sound?: BlockSound;
	solid?: boolean; transparent?: boolean; translucent?: boolean; lightFilter?: number;   // default solid, opaque, filter 15 (0 when transparent)
	form: 'plain' | 'empty-only' | 'facing';
	craftedOnly?: boolean;                                 // default true: needs a count to place
	itemOnly?: boolean;                                    // an inventory item that is never placed (mob drops)
	tiles: PlainTiles | EmptyOnlyTiles | FacingTiles;
};
export type PlainTiles = { all: string };
export type EmptyOnlyTiles = { front: string; side: string; top: string; frontEmpty: string; sideEmpty: string; topEmpty: string };
export type FacingTiles = { front: string; side: string; top: readonly [n: string, e: string, s: string, w: string];
	frontEmpty: string; sideEmpty: string; topEmpty: readonly [string, string, string, string] };
```

`definePack(def)` validates shape, fills defaults and freezes. `Recipe.tab` becomes `string`; core tabs stay literals and may
not contain `:`; `Recipe.output` gains `{ kind: 'research'; id: string }`; `Recipe.requires?: string[]`. `one` and
`ore` are exported from `recipes.data.ts`. `ModApi`, `ModRules`, `ModInstance`, `ModPlayer`, `BlockEdit` are TypeScript types in
`src/mods/types.ts` (§7).

### 3.2 Ids and merge

The registry reads `ids.json[name]` at merge. `npm run gen-mod-ids` is **append-only**: it assigns the next free ids
(8 for a facing row, 2 for empty-only, 1 for plain/item) inside the range, writes them to `ids.json` and `ids.lock.json`,
and never edits or removes an entry (a row removed from `pack.ts` keeps its ids reserved). The unit test fails when an
`ids.json` entry differs from the lock or is missing from it (hand edits); `scripts/check-mod-ids.ts` compares both files
with the copy at the merge base `staging` and **fails closed** when the base copy is missing for a pack that exists
there; it runs in the verification step. Both are tested on fixtures that show them going red.

`BLOCKS = dense([...BASE, ...CATALOG, ...EXTRA, ...packBlocks(ACTIVE_PACKS)])`. Facing rows expand to 8 `BlockDef`s:
`id = base + facing + 4 × empty`, facing 0..3 = N, E, S, W; names `<name>`, `<name>__e`, `__s`, `__w`, `<name>__n_empty`,
`__e_empty`, `__s_empty`, `__w_empty`. Empty-only: `<name>`, `<name>__empty`. New `BlockDef` fields: `variantOf?: string`
(the base name) and `variant?: { facing: 0|1|2|3|null; empty: boolean }` (`facing` is null for empty-only). A variant
copies `hardness`, `lightLevel`, `lightFilter`, `sound`, `label` from its base. Facing rows use `six` textures. In dev and tests the
dense array reaches 65100 entries (cheap: measured UV table and colour table scale linearly; the test packs' tombstones
cost a few ms per module load).

### 3.3 Tiles

All tiles are code-drawn `DerivedTexture` rows keyed by tile name (one PNG `source`, a tint, an optional 8×7 `over`
icon; derived-from-derived is not supported). Pack rows are merged into `DERIVED_TEXTURES` itself (type-only imports, no
cycle) so `requiredTextureNames`, `alphaModeFor` and `build-atlas` see them. Empty tiles are grey-tinted with a mark (not
colour alone). **Top arrows:** measured on the real mesher, the top face's PNG up is **south** and PNG left is **west**,
so facing **N draws the arrow toward the PNG bottom, E toward the right, S toward the top, W toward the left**; a rotated
arrow is 7×8 and sits half a pixel off centre (accepted); a helper `rotatedIcon(icon, quarterTurns)` does the rotation.
A facing row costs 12 tiles, an empty-only row 6, a plain row 1. Helpers in `src/mods/tiles.ts` build them (an author may also write rows by hand):
`facingTiles(prefix, source, tint, icon): { tiles: FacingTiles; rows: Record<string, DerivedTexture> }` makes the 12 names
`<prefix>_front`, `_side`, `_top_n`, `_top_e`, `_top_s`, `_top_w` and the same with `_empty`; `icon` is the front picture; the
top arrows and the grey empty mark are built in. `emptyOnlyTiles(prefix, source, tint, icon)` makes the 6 names and `plainTile(name,
source, tint, icon?)` the single row. For the test pack the **folder** is `mods/_test` and `PackDef.name` is `probe`; `name` is the key
for saves, storage and tile prefixes (`probe_…`); `ids.json` is found by folder through the pack's own module. The atlas has 1024 tiles and 480 are used, so the pack
check enforces `core + all compiled packs ≤ 1024` and returns the margin (`atlasMargin`); a test asserts it is positive. Adding tiles moves every tile: **an atlas change
needs the atlas re-upload at deploy** (spec B).

### 3.4 Pack check (`src/mods/check.ts`; runs for every shipped pack and the test pack)

- every id inside `idRange`; ranges disjoint; shipped ranges inside 1100–64999; dev ranges inside 65000–65099; facing /
  empty-only rows do not overlap other rows (otherwise `dense()` crashes the site at load);
- names unique across `BLOCK_BY_NAME`; pack names and storage-key pattern checked; **every pack tile name starts with `<pack>_`
  and is not a core tile name** (a pack row named like a core tile would shadow it in `DERIVED_TEXTURES`);
- every recipe input is a counted block or a block of this pack; every `requires` is a research of this pack; research and
  recipe ids are unique across core and all packs; no research cycle; research ids ≤ 64 characters;
- every recipe's tab is declared; the pack declares a `research` tab when it has research; every `trackedBlocks` name is a
  row of the pack; every tile resolves; the atlas budget holds;
- every `craftedOnly` block that is not `itemOnly` is the output of a recipe; `itemOnly` blocks are not placeable.

## 4. Facing variants, base items and the R key

- **One base-item rule.** `baseIdOf(id)` and `itemNameOf(id)` (first id / name of the row) are used by every place that
  turns a block id into an inventory item: `nameOf` and `onRemoved` in `inventory.ts` **including the `rose` list that
  `autoHotbar` reads**, `craft-apply.ts:18`, `craft-model.ts:157, 171`, hotbar badges, `block-sounds.ts:32`, and
  `resolveHotbar` (a saved variant id becomes its base on load). Bots never remove packs' blocks into inventories, so no
  bot code changes. A test asserts the **hotbar contents** after mining each variant in a must-mine world.
- **Place.** `tryPlace` receives `cam.yaw` (as `loop.ignite` does). A base id with variants places
  `variantId(base, facingFromYaw(yaw), empty=false)`; `facingFromYaw` uses `yawDir` and the table `nz→0 (N)`, `px→1 (E)`,
  `pz→2 (S)`, `nx→3 (W)` (verified on the real mesher: the front tile is upright on the side the player looks toward, so
  the block faces **away** from the player). Shift-replace follows the same rule. The count is spent on the base name.
  An `itemOnly` block is refused by `tryPlace`. Bots place the base id (north).
- **R.** New action `rotate` (default `KeyR`; in `LETTER_ACTIONS` for AZERTY; a row in `controls.data.ts`). **With no facing block compiled in
  (`ACTIVE_PACKS` has none, as in production A) the row is hidden and the key is ignored**, so a world with no mod plays
  and looks as today. It ignores every key combination with Ctrl/Meta/Alt and never calls `preventDefault` (Ctrl+R / Cmd+R
  still reload the page); a saved binding that already holds KeyR keeps it (the new action gets an empty binding, the
  existing `loadOptions` behaviour). `rotate` stays in the type `Action` and in `DEFAULT_KEYBINDINGS` (a `Record<Action,string>`),
  so every player's stored options JSON gains `"rotate"` on the next save (accepted, invisible). **Both screens that list
  actions hide it with no facing block**: the controls screen row and the Options screen's rebinding row (`options.ts` iterates
  `ACTIONS`; it filters through `visibleActions(hasFacingBlocks)`). Tests pin that the controls rows, the Options rows and every
  other binding equal the golden values, that `rotate` is ignored with no facing block, and that rebinding another action to
  KeyR works without error. The pure
  `rotateKeyAction(event, state)` in `input-gate.ts` decides (not under the colour picker, not `e.repeat`, not frozen);
  `main.ts` calls `loop.rotateAimed()`, a new loop method (the aim is private). It acts only when the aimed block's
  `variant.facing !== null`, writes `facing = (facing + 1) % 4` keeping `empty`, using `world.setBlock` and
  `markChunkDirtyAround` (variants share light, so no relight), cancels `mining` if the aimed cell is the mine target,
  plays the existing stone-place sound (no new asset), and runs inside the kind scope `rotate` (§7.3). Anything else (a non-variant, an empty-only block,
  nothing aimed): nothing happens, no sound. First facing block placed in a page session: toast "Press R to turn it." (once per page session, not per world: a per-world flag would need a save field)
- **Mining a variant** gives the base item (single, area pickaxe, TNT).
- **Inventory UI.** Rows skip blocks with `variantOf`, `itemOnly` blocks, and blocks of packs that are off in this world.
- **First empty block** per world: the mod's toast "<label> is empty. Pick it up and put it down to fill it."

## 5. Research and recipes

```ts
export type ResearchDef = { id: string; label: string; tier: number; needs: Ingredient[]; requires?: string[]; iconBlock?: string };
```

- **One row.** The engine converts a `ResearchDef` into a `Recipe` (`output: { kind: 'research', id }`, tab
  `<pack>:research`). Authors write research once.
- **Owning.** `PlayerSave.research?: string[]`; `Player.research: Set<string>`; at most 512 ids, each ≤ 64.
- **`canCraft`** refuses a research that is owned, short, or whose `requires` are not all owned, and any recipe whose
  `requires` are not owned. `craft` of a research spends the ingredients and adds the id; it never touches the hotbar or
  the inventory. `applyCraft` returns a `research` outcome: the existing craft sound (`playCraft`), toast = the pack's `learnedText` when it has one, else "You learned <label>!" (`learnedToast`), the card shows a check.
- **Cards.** `craftCards` gets the state `locked`: a lock and the picture (`iconBlock`) of the **first unmet** research, no
  ingredient bars. Tapping it jumps to the Research tab and highlights the needed card. A card that becomes available
  gets the existing dot (a test pins this).
- **Level.** `researchLevel(owned, defs)` = max tier among owned research of the **calling pack** (0 when none); tiers need
  not be consecutive.
- **Tabs.** `CRAFT_TABS` = core tabs + `<pack>:<id>` tabs of the packs on in this world; empty tabs are hidden; a tab
  with more cards scrolls like the existing craft panel (**no paging is added**; the 10-card cap in `craft-model.test.ts`
  applies to core tabs only and is updated, not bypassed). `Inventory` gets a `setPacks(blocks, recipes, tabs)` method that
  re-renders rows and tab buttons, resets the dots, and falls back to the first tab when the active tab disappears.
- **Counted and crafted-only.** `COUNTED` and `CRAFTED_ONLY` are built from the **compiled** packs (`ACTIVE_PACKS`), not
  from the world's switches: so switching a pack off never turns `pea_shooter` into a free block. Effective
  `CRAFTED_ONLY` = core list + pack blocks with `craftedOnly` (default true); `itemOnly` blocks are counted and never
  placed. `packages/minicraft-bot`'s exported `CRAFTED_ONLY` follows; `blockNames(catalogMax?)` takes an optional
  connection max (default: the core max), hides variants and itemOnly blocks, and lists no ids above it.
- **Save plumbing.** `resolvePlayerExtras` keeps `research` (strings, de-duplicated, capped), validates a loaded `treasure` (xyz integers or null, else undefined), and still drops unknown
  inventory keys (a pack removed from the build loses its counts; accepted).

## 6. Saves, cloud API and the dual store

The rule is world v2's: **never break saves**. All new fields are optional.

```ts
PlayerSave.research?: string[];
PlayerSave.treasure?: { x: number; y: number; z: number } | null;    // undefined = never granted; null = granted, not placed
WorldSave.mods?: { enabled: string[]; storage: Record<string, Record<string, unknown>> };
```

**Omit rule.** A field is sent once the world has *ever* had a value and omitted only when `undefined`: `mods` from the first
switch-on (as `{enabled:[],storage:{…}}` after the last pack goes off), `treasure: null` after the first grant, `research`
from the first research. Omission therefore means "never set", so the API guard and `fillMissingFrom` cannot resurrect a
removed value. `samePlayerAndMode` and `fillMissingFrom` treat `undefined` and empty/`null` as different. (Run in the
re-gate on v2 and v3 routes and on the dual store: pack-off, treasure mined back, an old client stripping everything,
never-set.)

| File | Change |
|---|---|
| `src/persistence/adapter.ts` | the three types |
| `localStorage.ts` (meta write `:174-185`) | write `mods`; load already spreads the meta |
| `cloud.ts` (`Wire`, `decode`, `saveWorld`) | `mods` in the wire type, decode list, body list; `player.research/treasure` ride in `player` |
| `autosave.ts` | snapshot lists `mods`, `player.research/treasure`; `mods` comes from a getter `getMods` (like `getPlayer`) |
| `dual.ts` | compare and fill by the omit rule |
| `api/src/schema.ts` | `mods` in **`baseShape`** (v2 and v3); `player` gains `research` (≤ 512 strings, each ≤ 64) and `treasure` (xyz ints or null). Pack names `^[a-z0-9_-]{1,32}$`; storage keys `^[A-Za-z0-9_:.-]{1,64}$` minus `__proto__`, `constructor`, `prototype`; `enabled` ≤ 32; `storage` ≤ 32 packs; a refine measures `utf8(JSON.stringify(storage[pack]))` ≤ 65536 |
| `api/src/handlers.ts` | widen `WireBase` and `StoredWorld`; `keepStoredExtras` validates stored `mods`, `research` **and `treasure`** with the same zod sub-schemas (`safeParse`) before keeping them; `/health` adds `modsField: 1` |
| `src/mods/storage-size.ts` + `storage-size.vectors.json` | the one measuring function (UTF-8 of the stringified record) and shared vectors the API test also runs (`'é'×40000` fails; ASCII at exactly 65536 passes; a lone surrogate; a 2000-small-keys record) |
| API tests | `schema.test.ts:95-155`, `handlers.test.ts:229, 295-320`, health pins `:190, :436`; a record at exactly the client cap gets 200; `cd api && npx tsc --noEmit` clean |
| `deploy.sh` | `--verify` checks `modsField: 1` |
| `docs/persistence.md` | fields, guard rows, release order (API first), old-client behaviour (pack ids are unknown cells that draw as nothing and survive a re-save) |

**Old API.** Top-level `mods` on v3 gets a 400 and the existing AutoSave retries the whole PUT for ever (pre-existing
behaviour for any 4xx; accepted, noted in `docs/persistence.md`); `player.research/treasure` get a 200 and are silently
stripped; `mods` on v2 is stripped. Hence the A14 gate, and the rule that the API is deployed before the site.

## 7. Mod API v1, the engine write path, the hosts

### 7.1 Rules and types

```ts
export type ModRules = { init(api: ModApi): ModInstance };
export type ModInstance = {
	tick?(dtMs: number): void;
	onBlockEdit?(e: BlockEdit): void;
	onTracked?(e: { x: number; y: number; z: number; id: number; added: boolean }): void;   // a position enters or leaves the set
	onCraft?(e: { playerId: number; recipeId: string; kind: 'block' | 'pickaxe' | 'research' }): void;
	onJoin?(p: ModPlayer): void;       // solo: once at init for me()
	onLeave?(p: ModPlayer): void;
	dispose?(): void;                  // the host also clears this mod's HUD line, bar and merge-toasts; the host also exposes notifyCraft(playerId, recipeId, kind), called after applyCraft
};
export type EditKind = 'place' | 'mine' | 'replace' | 'rotate' | 'blast' | 'mod' | 'world';
export type BlockEdit = { x: number; y: number; z: number; oldId: number; newId: number; kind: EditKind }
	| { kind: 'overflow' };               // the queue was cut; rescan tracked()
export type ModPlayer = { id: number; key: string; name: string; x: number; y: number; z: number };  // solo id 0; key = the name
```

### 7.2 API (synchronous)

| Group | Members |
|---|---|
| Reads | `block(x,y,z)` (id, or **−1 when the chunk is not loaded**; never generates); `isLoaded(x,z)`; `isSolid(x,y,z)` (false when unloaded); `surfaceY(x,z)` (−1 when unloaded; the first solid block scanning down from the top, leaves included; up to 256 non-generating reads, about 0.45 µs per call, no cache); `blockInfo(id): { name; hardness; solid; liquid; transparent }`; `name(id)`, `idOf(name)`; `height`; `dx(ax,bx)` wrapped east–west delta and `canonX(x)`: positions are canonical, never use `\|dx\|` on raw x |
| Variants | `variant(id): { base; facing; empty } \| null`; `withVariant(id, { facing?, empty? }): number` (a `facing` that is not an integer 0..3 returns `id` unchanged) |
| Writes | `setBlock(x,y,z,id): boolean`; `setBlocks(cells: {x,y,z,id}[]): number` (≤ 512 cells per call, ≤ 2048 per tick; returns how many applied). Refused: a coordinate that is not an integer (`setBlock` does not floor), unloaded cell, out of the world, bedrock, **any cell whose old or new id is 1009**, `editGuard` refusal, a solid block inside a player (using `nearImageX` on wrap worlds). Lamp ids register their light |
| Tracked | `tracked(): Iterable<{x,y,z,id}>`: every block of the pack's tracked rows in this world (§7.3) |
| Players | `players()`, `me()`, `count(playerId, name)`, `aim(playerId): {x,y,z,id} \| null`, `researchLevel(playerId)` (this pack's research), `hasResearch(playerId, id)`, `treasure(playerId)`, `loseTreasure(playerId, cells: {x,y,z}[])` |
| Items | `give(playerId, name, count, opts?: { hotbar?: boolean })`: false for an unknown name, air, a count that is not a positive integer, **the treasure (always: only the grant and `loseTreasure` create it, so a mod cannot duplicate it)**, or a block of a compiled pack that is not on; a variant name is mapped to its base; `hotbar` defaults to **false** and is ignored for `itemOnly` blocks. With `hotbar: true` the block goes on the **first empty hotbar slot** (nothing when it is already on the bar); a full bar is left alone and the items stay in the inventory (still `true`): a held or occupied slot is never replaced |
| HUD | `hud.line(playerId, text \| null)`, `hud.bar(playerId, fraction \| null)`, `toast(playerId, text, { merge?: string })`: one line and one bar **per mod** (stacked by mod name); the host writes the DOM only when the text changed; same-`merge` toasts within 2 s become one ("+3 Bone"); kind `mod`, at most 3 on screen. `playerId` is ignored in solo |
| Storage | `storage.get(key)` (a copy), `storage.set(key, json): boolean`, `storage.keys()`, `storage.bytes()` (all four use the shared measure of §6) |
| Time, random | `now()` (ms of mod time this session); `random()` seeded from the world seed and the mod name |

`loseTreasure(playerId, cells)` (at most 4096 cells; a radius-8 TNT is about 2140) is the **only** way a mod removes the treasure: the engine writes the given cells to air
(the blast shape is the mod's), removes the treasure, puts it back in the inventory, sets `player.treasure = null` and
shows the toast. It cannot write elsewhere. A stale `player.treasure` (its cell no longer holds 1009) is dropped: nothing is written and the call returns `false`.

### 7.3 Engine write path, event funnel, tracked index (new engine code)

- **`loop.setCell` / `loop.setCells`** are the one mod write path. They reuse `batchCell`/`routeBatch` (so a neighbour
  chunk across a border is queued; a bare `applyLightUpdate(…,'bulk')` was shown to leave the neighbour stale) with a
  flag that puts the **anchor chunk on the bulk lane too** (the player's own edits use the sync edit lane: about 4.5 ms
  median, 22 ms worst per remesh, 18 ms for a 30-cell blast over 4 chunks). They first test `getChunk` (so
  `World.setBlock` never generates a chunk), clear block effects of the old id (primed TNT, lamp registry), cancel
  `mining` if the cell is the mine target (no dupe), write through `World` (so `editGuard` applies), and never call
  `applyRemoved`/`onPlaced`. `World.setBlock` keeps returning void; the loop computes the boolean. They call `onWorldMutated` (the autosave becomes dirty even when called inside `simulate`). The per-tick
  cell budget (2048) is a counter that the host resets at each tick (`loop.beginModTick()`). A test checks which
  chunks are queued for a cell at a chunk edge.
- **Event funnel.** `World` gets `addEditListener((x,y,z,old,new,kind) => void)`, fired after the write in **both**
  `setBlock` and `setBlockFlow`; `world.onLocalWrite` is untouched (multiplayer's slot). `kind` is read from a `World`
  field set by `world.withKind(kind, fn)`, which **saves and restores the previous kind** with `try/finally` (nested scopes
  must not drop later events). **Default (no kind) means the event is
  dropped.** Sites: `updateMining` → `mine`; `removeBlocks` takes a third parameter (`mine` for area tools, `blast` for TNT; it defaults to `blast`, so existing callers and tests still pass);
  `placeBlocks` → `blast`; `placeBlock` → `place`; `replaceBlock` → `replace`; `rotateAimed` → `rotate`;
  `setCell(s)` → `mod`. The liquid scheduler labels a write `world` **only when the new id is neither a liquid nor air** (wet sponge, obsidian,
  cobblestone); every other scheduler write (flow, drain, commit, sponge absorb to air) has no kind and is dropped. The loop's kind **always wins**; no inference from ids (so shift-replace of
  an east defence by another variant of the same row is `replace`, not `rotate`, and R cannot refill ammo). The host
  **queues** events and delivers them at the start of the next tick (a mod cannot recurse); the queue is capped at 4096,
  then one `{ kind: 'overflow' }` is delivered and the rest are dropped. `mod` events are not delivered to any pack in v1; an origin field comes with the first need.
- **Zero cost without a pack.** `World.setBlock`/`setBlockFlow` read the old id and build the event **only when a listener
  exists**; with no pack enabled in the world the host registers no listener, builds no tracked index and no queue (the
  index is built on the first switch-on, from `world.modifiedChunks()`, and rebuilt the same way when a pack is switched
  on later: about 6 ms per 100 chunks). `npm run perf:bench` (headless, under `xvfb-run`, §10) and a node micro-benchmark `scripts/funnel-bench.ts` (1e6 `setBlock`/`setBlockFlow` calls with no listener) run before and after the funnel slice. **Limits:** the micro-benchmark may not exceed baseline + 5 % (measured: 127 ns per call at baseline, 127–128 ns with the listener-length check); the bench's p95 frame time may not exceed baseline + 10 % (software rendering: compare only against a baseline taken the same way).
- **Tracked index.** Keyed by **row** (a variant change at a position is not an add or remove). Built once after
  `applySave` from `world.modifiedChunks()` (a scan at `ensureChunk` would see generated terrain before the save is
  applied), then updated synchronously from the funnel; `onTracked` is delivered later with the queue. In solo every
  modified chunk is pinned (`modifiedPins`), so **`tracked()` returns defences anywhere in the world even where their
  neighbours read −1**; mods must treat −1 as blocked and pause what depends on unloaded ground. Measured: a flag-table
  scan of one 256-high chunk is 0.09 ms, 100 chunks 6 ms.
- **Craft hook.** `applyCraft` calls `host.onCraft`.
- **Treasure bookkeeping (solo only, no listener).** The treasure works with the pack **off**, so it cannot depend on the
  host's listener (there is none then). Direct hooks in the loop paths that already know the id keep `player.treasure`
  right: `placeBlock` and `replaceBlock` (set it when 1009 is placed; clear it when 1009 is replaced), `updateMining` (clears it
  when the treasure is mined), `setCell`/`loseTreasure` (clear it). In multiplayer the `KingdomStore` owns the treasure and
  these hooks are off. A test: pack on, place, pack off, mine back, pack on → `treasure()` is correct.

### 7.4 Browser host (`src/mods/host-browser.ts`)

- One instance per loaded world over `activePackNames(save, mp) ∩ ACTIVE_PACKS`. `init` once per pack. Storage is **one
  live store** owned by the host and read by autosave through `getMods`; a Mods-panel toggle inits or disposes only the
  changed pack and never re-reads the load-time save (no roll-back).
- **Fixed step.** `step(dtSeconds)` adds `dt × 1000` (float ms) to an accumulator and ticks while `acc ≥ 100 − 1e-6`,
  subtracting 100. (Proved by simulation at 30, 60, 75, 120, 144 and 165 Hz over 100 s: this form gives exactly 1000
  ticks at every rate; per-frame rounding to ms gives 8–11 per second, and per-frame rounding to microseconds gives 999
  at four of the six rates, because the rounding error always runs one way.) At most 5 ticks per call (defensive). The renderer clamps a frame
  to 100 ms, so the game makes at most one tick per frame and **runs slower than real time under 10 fps**; it does not
  catch up.
- **Wiring.** Called from `GameLoop.simulate()` after liquids and TNT. In solo, `simulate` is not called while paused and a
  hidden tab runs no `requestAnimationFrame`, so no extra gate exists. A `GameLoop`-level test counts test-pack ticks
  through `tickBody`: ticks unpaused; none paused; none in the inventory screen (A12).
- **Errors.** A hook that throws is logged once per hook with the pack name. After 5 throws in a row the hook is disabled
  and so is **every other hook of the pack** (tick, onBlockEdit, onTracked, onCraft, onJoin; not a half-stopped pack), until the pack is toggled, and the host shows the mod's HUD line "<label> stopped. Switch it off and on." `onLeave` and `dispose` still run when the player switches the pack off A storage
  over-cap `false` is not an error.
- **Budget.** Each tick's duration is recorded and shown in the F3 overlay; a tick over 8 ms logs a warning at most once a
  second. No hard kill. The F3 line shows only when a pack is active. Spec B uses this to measure path cost.

### 7.5 Fake host (`src/mods/host-fake.ts`)

An in-memory world (a `Map` of cells over a flat default; cells never declared loaded read −1), a manual clock, scripted
players, recorded outputs (`edits`, `given`, `hud`, `toasts`, `storage`), and the **same** event queue and kind rules as the
browser host (a shared module), so its kinds cannot drift.

### 7.6 Shared API suite (`src/mods/api-suite.ts`)

`runApiSuite(makeHost)` runs on the fake host and the browser host (real `World`, real `GameLoop`): `block` on an unloaded cell is −1 and
`setBlock` there is false (no chunk is generated); each refusal of `setBlock`; `setBlocks` caps and count; `give` and each
of its false cases; storage copy semantics, keyed get/set, a bad key throws, the cap in UTF-8 bytes; `set` marks dirty
only on a change; tick cadence **fed with float frames of `1000/hz` ms for 30, 60, 75, 120, 144 and 165 Hz — exactly 10
ticks per simulated second over 100 s**, and ≤ 1 tick per frame at dt = 100 ms; events: delivered once, at the next tick,
with the right kind, nothing for a liquid flow, `world` for a sponge reaction, one `overflow` after 4096; a throwing hook
is isolated and disabled after 5; `random()` is reproducible from a seed and **differs for another seed or mod name**; `dx`
across the wrap seam. The kinds are asserted again at the `GameLoop` level for each real site (`placeBlock`, mine,
`removeBlocks` area and TNT, `replaceBlock`, `rotateAimed`, `setCell`), so a loop that mislabels R as `place` goes red.
Spec C adds the Node host.

## 8. The solo treasure

- **Grant.** In single player, when `player.treasure === undefined` and a `usesTreasure` pack is on (at world load, and
  when such a pack is switched on): `player.treasure = null` **always**; and if the inventory holds no treasure, it gets
  `treasure_block: 1`, put on the **first empty hotbar slot**. With no empty slot, it stays in the inventory and the toast
  says so ("Your Treasure Block is in your bag. Open it with <key> and put it on your bar."; `<key>` is built from the **live** binding of the inventory action, default I, rebindable, AZERTY-aware; a test rebinds it and reads the toast). With a slot: "Your Treasure
  Block is on your hotbar. Put it down where you want your base." (the Mods panel shows the same words as a persistent
  line, because a toast sits over the open Esc menu). The held block is never overwritten.
- **Place.** `loop.kingdomRefuses` lets id 1009 through in solo whenever `player.treasure !== undefined` (pack on or off;
  off, it is inert). No box, no `KingdomStore`, no `editGuard`. The funnel saves the position; toast "Your treasure is
  here. Keep it safe."
- **Mine back.** Mining it alone (existing rule) returns it (count 1; on a non-must-mine world to the first empty slot too)
  and the funnel sets `player.treasure = null`; toast "Treasure picked up. Put it down to play again." — or, with no
  `usesTreasure` pack on, "Treasure picked up." TNT and area tools still never remove it (kingdoms R3).
- Comments in `crafting.data.ts` and `blocks.extra.data.ts`, and R1 in `docs/kingdoms.md`, are amended.

## 9. Mods panel and player-facing words

A panel in the solo Esc menu, shown when `ACTIVE_PACKS` is non-empty: one switch per pack with its picture, label and
`blurb`; below it "Your blocks stay. Monsters stop. Turn it on again any time." (the siege's words come from spec B).
Switching **on** grants the treasure at once and shows its line in the panel and its toast. The switch is greyed per A14
("Not ready yet"). A pack on in the save but absent from the build stays in `enabled` and shows greyed "Not in this
version". Words avoid "mod" and "game"; they use the pack label. When a pack is switched off mid-wave, spec B decides;
A guarantees `dispose` then `init` with the same storage.

## 10. Tests and gate evidence

Each test must be shown **red on a broken build** at gate 2 and at verify:

- **Pack check:** fixtures of bad packs (id outside range, overlapping rows, reused name, unknown input, research cycle,
  undeclared tab, missing tile, atlas over budget, id of 65 characters, tracked name not a row, craftedOnly with no
  recipe) each fail with the message.
- **Merge (real `BLOCKS`, vitest has the flag):** the real `BLOCKS`, UV table, `COUNTED`, `CRAFTED_ONLY`, tuft offset and
  `CRAFT_TABS` include the test pack at the right ids. **Flag off:** `scripts/check-dist.ts` on a production build finds no
  test-pack name, and a subprocess test runs `tsx scripts/gen-server-catalog.ts --check` and imports the built SDK to prove
  the `typeof` guard works outside Vite.
- **Ids:** the generator is append-only (a fixture that rewrites an id fails); the lock test fails on a hand edit;
  `CatalogMax` is 1009 and a test fails if a pack id is at or below it.
- **Facing:** place from the four `yawDir` results asserting **which face (`nz`, `px`, `pz`, `nx`) carries the front tile**;
  R turns N→E→S→W→N keeping `empty`, asserting the id **after each press**; R on an empty-only block, a plain block and
  nothing aimed does nothing and makes no sound; `rotateKeyAction` ignores `e.repeat` and the colour picker; the top
  tiles' pixel direction per facing (N arrow to the PNG bottom…); mining each variant gives the base item **and the hotbar
  holds the base id**; shift-replace places the facing variant.
- **Research and counts:** `canCraft` cases (owned, short, locked, two requires → first unmet shown); craft adds the id and
  spends ingredients; no research key in the inventory; unknown research ids survive load → save; a pack block costs a
  count; an `itemOnly` drop cannot be placed; switching a pack off keeps it craft-gated.
- **Saves:** localStorage, cloud wire, autosave snapshot and dual store round-trip the new fields by the omit rule;
  last-pack-off and mined-back-treasure saves **replace** stored values; `treasure: null` is never omitted; both API
  routes keep `mods`; other unknown keys are still rejected; `keepStoredExtras` keeps validated `mods`, `research` and
  `treasure` for an old client; the storage vectors (bytes and key patterns) agree on both sides, read by the API test through `new URL('../../src/mods/storage-size.vectors.json', import.meta.url)`; a bad key is refused; `cd api && npx tsc
  --noEmit` is clean.
- **A2:** `activePackNames(save, true)` is `[]` with a pack on in the save; no pack research or recipe is shown.
- **Host and API:** `runApiSuite` (§7.6) on both hosts; the `tickBody` wiring test; the F3 tick-time readout exists.
- **Funnel/write path:** `loop.setCell` at a chunk edge queues both chunks (anchor bulk); a mod write onto 1009, bedrock,
  an unloaded cell, or into a player is refused; `loseTreasure` writes only its cells.
- **Tracked:** built after `applySave` (a reloaded world lists its defences); a rotate is not an add/remove; a TNT removal is
  a `removed`; a variant change keeps the position.
- **Solo treasure:** grant once at load and at switch-on; `treasure` set to null even when the inventory already holds one;
  no second grant after reload; full hotbar leaves the held block; place saves the position; shift-replace and a mod
  edit clear it; mine back clears it; pack off keeps it placeable.
- **No pack, nothing changes (the production shape).** A second vitest project (`vitest.nopack.config.ts`, flag false) runs
  `*.nopack.test.ts` against golden values captured from staging **before any code change** (`src/mods/nopack.golden.json`,
  written by `scripts/capture-nopack-golden.ts`): `BLOCKS.length` 1010, `RECIPES` and the three craft tabs, `COUNTED` and
  `CRAFTED_ONLY`, inventory row ids, the controls rows (no "rotate"), the default key bindings, the Esc-menu items (no
  "Mods"). The same values are asserted in-process with the test pack compiled but **off** in the world (rows, tabs,
  recipes, badges, sounds). A world that never had a pack writes a byte-identical meta record, cloud body and autosave
  snapshot (no `mods`, `research`, `treasure` key, not even null). With no listener, `World.setBlock` does no extra work
  (no old-id read, no allocation). With no pack enabled the host registers no listener and builds no index. Also pinned: the
  sha256 of `public/atlas.json` and `public/atlas.png` built without the flag; the F3 overlay text; no `console` output at boot;
  the SDK's `blockNames()` output (in `packages/minicraft-bot`'s own suite); the Esc-menu items through the pure function
  `pauseMenuItems(hasPacks)` against the Playwright-captured golden. `npm test` runs both vitest projects.
- **Unknown ids (production path).** A save that names a pack, or contains an id above every dev id (65500), loads: the
  unknown id reads `undefined` in `BLOCKS`, draws nothing, `enabled` keeps the name, nothing throws (vitest's dense array
  would hide this at lower ids, so the test uses 65500).
- **Catalog script.** `tsx scripts/gen-server-catalog.ts --check [--file <path>]` computes, compares with `catalog_gen.go` (or the
  given file, so the red test edits a temp copy and never the tracked file), exits 1 on a difference and **never writes**; its subprocess test goes red when a pack id is added to the core rows or the Go file
  is edited.
- **Bots:** `blockNames()` hides variants and itemOnly blocks (tested in the root vitest, which has the test pack, because
  the SDK suites run without it); `bot-world.test.ts:241` is updated; the SDK builds (`npm run test:bot`) with the new
  allow-list.
- **Updated pins:** `blocks.extra.test.ts:12-13, 33` (core length and core + test pack), `inventory-rows.test.ts:27`,
  `craft-model.test.ts:140-156`, `recipes.data.test.ts:57-67`, `crafting-docs.test.ts`, `catalog-gen.test.ts`
  (core-only), `texture-sources.test.ts:13` (459, unchanged), the health pins.
- **E2E (`scripts/mods-e2e.ts`, Playwright headless, localhost):** the dev build with `MC_DEVPACK=test` and the API URL
  **blank** (`dev:devpack` blanks it, so the main checkout's production URL is never used); if a URL is set the script
  aborts the save routes and answers `/health` with `{ modsField: 1 }` from a route stub. It turns the pack on, crafts
  research, crafts the facing block, places it, presses R four times asserting the id after each press, mines it, reloads and
  sees research, the pack and the block still there.

## 11. Files

New: `src/mods/{devpack,shipped,registry,check,types,host-browser,host-fake,api-suite,variants,storage-size}.ts`,
`src/game/research.ts`, `src/ui/{mods-panel,mod-hud}.ts`, `mods/_test/*`, `mods/README.md`, `docs/mods.md`,
`scripts/{gen-mod-ids,check-mod-ids,check-dist,mods-e2e}.ts`, tests beside each.
Changed: `blocks.data.ts`, `blocks.base.data.ts`, `crafting.data.ts`, `recipes.data.ts`, `crafting.ts`, `craft-apply.ts`,
`craft-model.ts`, `block-sounds.ts`, `inventory.ts`, `hotbar.ts`, `place.ts`, `loop.ts`, `liquid-scheduler.ts` (kind
labels), `world.ts` (listeners, kind field), `uv-table.ts` (dev-pack tolerance), `main.ts`, `keybindings.data.ts`,
`input-gate.ts`, `controls.data.ts`, `player-extras.ts`, `treasure-grant.ts`, `toasts.ts`, `hud.ts`, `perf-overlay.ts`,
`atlas-derive.ts`, `scripts/{build-atlas,gen-server-catalog}.ts`, `vite.config.ts`, `vitest.config.ts`,
`packages/minicraft-bot/src/{guard-plugin,*}.ts` (+ its allow-list test, `blockNames`, `CRAFTED_ONLY`), the persistence files and
`api/src/{schema,handlers}.ts`, `deploy.sh`, `package.json` scripts (`dev:devpack`, `gen-mod-ids`), `CLAUDE.md` (amend
"Redstone, command blocks, automation, farming" with "except mod defence blocks"; Extensibility lists pack id ranges),
`docs/{persistence,kingdoms,crafting}.md`, `tsconfig.json`, `vitest.config.ts`, `vitest.nopack.config.ts`, `src/mods/devpack.d.ts`, `scripts/capture-nopack-golden.ts`, and the overview (research as Craft-screen cards; dev ids 65000+).

## 12. Risks and accepted limits

- **Atlas tiles** are the real limit, not the dense array (§3.3); the pack check returns the margin (`atlasMargin`) and a test asserts it is positive.
- **Mod write cost.** Even on the bulk lane a big blast remeshes several chunks; spec B measures it with the F3 tick readout.
- **Old client + new save** (A9): safe to load; may lose the new fields locally; the cloud keeps them through the guard.
- **Far defences stay active** in solo (modified chunks are pinned) while their surroundings read −1: spec B pauses what
  depends on unloaded ground (the treasure area included).
- **Dense array in dev and tests** reaches 65100 entries; production stays at the shipped pack's top id.
- **A pack removed from the build** keeps its ids reserved; its blocks draw nothing and mine as nothing.
- **The retry loop on a 400** from an old API is pre-existing behaviour; the A14 gate and the API-first order avoid it.
