# Mod system and generic engine parts (spec A)

Status: draft for gate 1, 2026-10-09. Branch `mobs`. Parent: `2026-10-09-siege-overview-design.md` (decisions D1–D9).
Scope: single player only. Multiplayer is spec C; the siege mod itself is spec B.

## 1. Goal and non-goals

**Goal.** A pack folder under `mods/<name>/` can add blocks, code-drawn textures, recipes, research, craft tabs and
rules code. The engine merges the packs, gates them per world, and runs their rules at a fixed step. The siege (spec B)
is the first real pack. A small test pack proves the system and ships in tests only.

**In A:**
1. Pack format, registry, merge, id ranges, pack check (§3).
2. Facing variants and the R key (§4).
3. Research items and `requires` on recipes (§5).
4. Per-world mod switch, mod storage and per-player research in the save, the cloud API and the dual store (§6).
5. Mod API v1 and two hosts: the browser host and the fake host, with one shared API test suite (§7).
6. The solo treasure (§8).
7. Docs and the tests that pin today's lists (§9, §10).

**Not in A (so not stubbed):** mobs, paths, shots, blasts as effects, gates, the HUD wave line's content, mob skins
(spec B); any server, protocol, SDK or mod-host change (spec C). The Mod API verbs for mobs and effects are added in
spec B, with their drawing code. The fake host and the shared suite grow with them.

## 2. Rulings made in this spec

| # | Ruling |
|---|---|
| A1 | Pack blocks are always in `BLOCKS`; a pack is **on or off per world**, and off only hides its recipes, research, tabs and rules. A pack block already in a world stays and still renders and mines. Switching a pack off loses nothing. |
| A2 | In multiplayer worlds all packs are off in spec A. Pack ids (above 1009) are above the server's `catalogMax`, so the existing catalog filter already retires them there. The server catalog and `CatalogMax` do not change in A. |
| A3 | A defence-like block that has facings uses **8 consecutive ids** (4 facings × full/empty). Variant 0 (north, full) is the item: it keeps the row's name and is the only one the inventory, hotbar and recipes know. |
| A4 | Research is **not an inventory block**. It is a list of ids in the player's save (`player.research`). Unknown ids are kept on load, so a pack that is off or removed loses nothing. |
| A5 | Research cards live in the Craft screen as a pack craft tab ("Research"), not in a new main tab. Locked cards show what they need. |
| A6 | Mod storage is at most 64 KiB of JSON per mod per world; a write past the cap is refused (the call throws). |
| A7 | The solo treasure is granted when a world has at least one pack on and none was granted before. It is the target for waves only: no zone, no kingdom code. |
| A8 | The first shipped pack is not part of A. With no shipped pack, the "Mods" entry in the Esc menu is hidden. |

## 3. Packs

### 3.1 Layout and registry

```
mods/<name>/
  pack.ts       // export default definePack({...}) — the only file the engine imports
  ids.json      // frozen name -> id, written by `npm run gen-mod-ids`; never renumbered
  rules/        // TypeScript on the Mod API only (spec B fills it for the siege)
```

`src/mods/registry.ts` imports the shipped packs from a static list (`SHIPPED_PACKS`). There is no dynamic loading: the
list is edited by hand in the repo (the "no mod loading by players" rule). Test packs are passed to the same functions
as arguments, so tests never touch the shipped list.

```ts
export type PackDef = {
	name: string;                                     // folder name; also the storage and save key
	label: string;
	idRange: readonly [number, number];               // inclusive, inside [1100, 65534], disjoint from other packs
	blocks: readonly PackBlock[];
	derivedTextures: readonly DerivedTexture[];       // same shape as DERIVED_TEXTURES rows (atlas-derive.ts)
	research: readonly ResearchDef[];
	recipes: readonly PackRecipe[];
	craftTabs: readonly PackCraftTab[];
	rules?: () => ModRules;                           // §7; absent for a content-only pack
};
```

`PackBlock` is a `BlockDef` without `id` and `group`, plus `facing?: { front: string; side: string; top: string;
frontEmpty: string; sideEmpty: string; topEmpty: string }` (tile names) and a base id from `ids.json`. Pack blocks join
the existing `basics` group; no new group is needed.

### 3.2 Merge

`src/data/blocks.data.ts` builds `BLOCKS = dense([...BASE, ...CATALOG, ...EXTRA, ...packBlocks(SHIPPED_PACKS)])`. The
dense array grows to the highest pack id; the gap is tombstones, as today between 1009 and the first pack id.
`BLOCK_BY_NAME`, the mesher, the UV table and the atlas builder already scale with `BLOCKS.length`.

A `facing` row expands to 8 `BlockDef`s:

| k | name | meaning |
|---|---|---|
| 0 | `<name>` | north, full — the item |
| 1–3 | `<name>__e`, `__s`, `__w` | east, south, west, full |
| 4–7 | `<name>__n_empty`, `__e_empty`, `__s_empty`, `__w_empty` | empty (gray) |

`id = base + k` with `k = facing + 4 × empty`, `facing` 0..3 = N, E, S, W. Each is `textures.kind = 'six'`: the front
tile on the facing's side face, `side` on the other three sides and the bottom, `top` on top. Empty variants use the
`*Empty` tiles. New `BlockDef` fields: `variantOf?: string` (the base name) and `variant?: { facing: 0|1|2|3; empty: boolean }`.
Rows of a non-facing block are plain `BlockDef`s.

### 3.3 Textures

Pack tiles are code-drawn: a `DerivedTexture` row (`source` tile + `over` icon, as the crown) or a grey-tinted copy for
empty variants (`greyTint`, existing). `build-atlas.ts` takes the derived rows of the shipped packs together with the
core rows. A pack tile that needs a new source PNG goes through `texture-sources.data.ts` like any block tile (the
licence rules stand). Spec A adds no art.

### 3.4 Pack check (`src/mods/check.ts`, run in the unit tests for every shipped pack and the test pack)

- every id is inside `idRange`; the ranges of all packs are disjoint, and none touches [0, 1099];
- `ids.json` has every name, each name once, and no id changes between runs (a stored copy of the previous file in
  `ids.lock.json` is compared; a rename or a removed row fails; adding rows is allowed);
- a `facing` row's 8 ids all fit the range; names are unique across `BLOCK_BY_NAME`;
- every recipe input is a counted block (existing rule) or a block of this pack; every `requires` id is a research of
  this pack or of a pack listed in `dependsOn`; no research cycle;
- every craft tab named by a recipe exists; every texture name resolves in the core files, a derived row or the sources;
- every `PackBlock` marked `craftedOnly` appears as a recipe output.

## 4. Facing variants and R

- **Place.** `tryPlace` (`src/game/place.ts`) resolves the hotbar block; when it has `variantOf === undefined` and a
  variant set exists (`BLOCK_VARIANTS[baseId]`), it places `variantId(base, facingFromYaw(cam.yaw), empty=false)`. The
  facing is the direction the player looks, snapped to N/E/S/W by the existing `yawDir` snap. The block faces **away
  from the player** (front on the side the player looks toward). The count is spent on the base name.
- **Mine.** `nameOf(id)` in `inventory.ts` returns `BLOCKS[id].variantOf ?? BLOCKS[id].name`, so every path (single
  mine, area pickaxe, TNT, bots) gives the base item. This one function is the only change.
- **R.** New action `rotate` (default `KeyR`, in `LETTER_ACTIONS` for AZERTY, a row in `controls.data.ts`). On a
  targeted block with a `variant`, it replaces it by the same block with `facing = (facing + 1) % 4`, keeping `empty`.
  It goes through `loop.replaceBlock`-style single edits (relight, remesh, `editGuard`, `onLocalWrite`). A target that
  is not a variant block: nothing happens. Gated like other keys (`shouldHandleKey`).
- **Inventory UI.** Variants are not shown: `craft-model.ts` and `inventory.ts` skip rows with `variantOf`. The
  inventory-rows test is updated to require every live block **without** `variantOf` to be in a row.
- **Sound, hardness, light:** a variant copies its base row's values.

## 5. Research

```ts
export type ResearchDef = { id: string; label: string; tier: number; needs: Ingredient[]; requires?: string[]; icon?: string };
export type PackRecipe = Recipe & { requires?: string[] };   // Recipe gains `requires?: string[]`
```

- **Owning.** `PlayerSave.research?: string[]` (ids, no duplicates, any order). `Player.research: Set<string>`.
- **Crafting research.** A research is a recipe with `output: { kind: 'research'; id }`. `canCraft` refuses it when
  owned, when a `requires` id is not owned, or when ingredients are short. `craft` spends the ingredients and adds the
  id. It never touches the hotbar or the inventory.
- **Gating other recipes.** `Recipe.requires?: string[]` (research ids). `canCraft` adds: all required ids are owned.
  `craftCards` gets a fourth state `locked` (a lock icon and "Needs: Shooters"); the card is shown but disabled.
- **Level.** `researchLevel(owned, defs) = max tier of owned research that is defined by an enabled pack`, 0 when none.
  Pure function in `src/game/research.ts`.
- **Tab.** A pack declares `craftTabs: { id, title, icon }[]`; `icon` is a block name whose tile is the tab picture.
  The siege pack declares "Research" and "Defence". `CRAFT_TABS` = core tabs + the tabs of the packs on in this world.
  A tab with no card is hidden.
- **Save plumbing.** `resolvePlayerExtras` keeps `research` (filtered to strings, deduplicated, capped at 512 ids);
  `playerSave`, `PlayerExtras` and the multiplayer `ExtrasData` type carry it (the multiplayer path is unused until C).
  Research is **never** an inventory key (the loader drops unknown inventory keys).
- **Recipe lists and catalog filter.** `catalogRecipes` already drops block outputs above `catalogMax`; it passes
  `research` outputs through, so in multiplayer (A2) the research tab must also be hidden: packs are off there.

## 6. Saves, cloud API and the dual store

The rule is world v2's: **never break saves**. All new fields are optional; an old client loads a new save (it ignores
what it does not know) and a new client loads an old one.

New fields:

```ts
PlayerSave.research?: string[];
PlayerSave.treasure?: { x: number; y: number; z: number } | null;   // §8: undefined = never granted
WorldSave.mods?: { enabled: string[]; storage: Record<string, unknown> };  // storage[packName] is JSON, ≤ 64 KiB each
```

Every place that lists fields must list the new ones (from the map; each gets a test):

| File | Change |
|---|---|
| `src/persistence/adapter.ts` | the three types above |
| `src/persistence/localStorage.ts` (meta write `:174-185`) | write `mods` into the meta; `loadV2/V3` spread already reads it back |
| `src/persistence/cloud.ts` (`Wire`, `decode`, `saveWorld`) | add `mods` to the wire type, the decode list and the body list; `player.research` and `player.treasure` ride inside `player` |
| `src/persistence/autosave.ts` (snapshot list) | add `mods`, `player.research`, `player.treasure`; a change marks dirty |
| `src/persistence/dual.ts` (`samePlayerAndMode`, `fillMissingFrom`) | compare and fill the new fields (the old-client guard's mirror) |
| `api/src/schema.ts` | v3 object (`.strict()`) gains optional `mods`; the nested `player` object gains optional `research` (array of strings, ≤ 512, each ≤ 64 chars) and `treasure` (xyz ints or null); `mods.enabled` ≤ 32 strings; `mods.storage` ≤ 64 KiB per key, ≤ 32 keys. The v2 object is lenient and needs only `player`. |
| `api/src/handlers.ts` `keepStoredExtras` | keep a stored `mods`, `player.research`, `player.treasure` when an old client's body omits them |
| `api/` health | `playerExtras` stays 1; add `modsField: 1` so `deploy.sh` can check the new schema is live |
| `docs/persistence.md` | the new fields, the old-client guard rows, and the release order: **API first**, then the site |

Tests that currently pin the shapes are updated in the same commit: `api/src/schema.test.ts:95-155`,
`api/src/handlers.test.ts:229` ("rejects unknown keys" keeps rejecting *other* unknown keys), `:295-320` (the exact
round trip gains the new fields).

Release order stays: API deploy (pre-authorised class of change), then the site (needs Julien's go-ahead). The new
client against the old API: a v3 save with `mods` gets a 400. The client therefore **omits `mods`, `research` and
`treasure` when they are empty/undefined**, so a player who never turns a pack on never sends a new field, and the old API
keeps working for them until it is deployed.

## 7. Mod API v1 and the hosts

### 7.1 Rules

```ts
export type ModRules = { init(api: ModApi): ModInstance };
export type ModInstance = {
	tick?(dtMs: number): void;                       // fixed 100 ms steps, never skipped, never more than 5 per frame
	onBlockEdit?(e: { x: number; y: number; z: number; oldId: number; newId: number; by: 'local' | 'remote' }): void;
	onAction?(e: { type: string; playerId: number; data?: unknown }): void;   // keys and buttons a pack defines
	onJoin?(p: ModPlayer): void;
	onLeave?(p: ModPlayer): void;
	dispose?(): void;
};
```

### 7.2 API (all synchronous except storage flush, which is internal)

| Group | Members |
|---|---|
| World | `block(x,y,z): number`, `name(id): string`, `idOf(name): number`, `setBlock(x,y,z,id): boolean` (false when refused by `editGuard`), `isSolid(x,y,z)`, `height` |
| Players | `players(): ModPlayer[]` (`id,name,x,y,z`), `me(): ModPlayer` in solo, `researchLevel(playerId)`, `hasResearch(playerId, id)`, `treasure(playerId): {x,y,z} \| null` |
| Items | `give(playerId, name, count): boolean` (to the inventory and hotbar by the craft rules; false when the name is unknown) |
| HUD | `hud.line(playerId, text \| null)`, `hud.bar(playerId, fraction \| null)`, `toast(playerId, text)` |
| Storage | `storage.get(): unknown`, `storage.set(json)` — this mod's JSON, ≤ 64 KiB, throws past the cap |
| Time | `now(): number` (ticks × 100 ms; deterministic) |
| Random | `random(): number` — seeded mulberry32 from the world seed and the mod name; the state is part of `storage` only if the mod saves it |

`setBlock` and `give` are the only writes. They run through the same functions as the player's own edits (relight,
remesh, `editGuard`, `autosave.markDirty`). Mobs, effects and paths are added in spec B.

### 7.3 Browser host (`src/mods/host-browser.ts`)

- Created per loaded world with the list `mods.enabled ∩ SHIPPED_PACKS`. Each pack's `rules()` is `init`ed once.
- **Fixed step.** `step(dtSeconds)` adds to an accumulator; while it holds ≥ 0.1 s it ticks every instance and subtracts
  0.1 s. At most 5 ticks per call; the rest is dropped (the `LiquidScheduler` precedent: no catch-up). Called from
  `GameLoop.simulate()` (`loop.ts:984`), after liquids and TNT.
- **Pause.** `simulate` runs in more cases than the unpaused frame (multiplayer paused branch). The host has its own
  gate: it ticks only when `!loop.paused && document.visibilityState === 'visible'`, and in solo only. When the gate is
  closed the accumulator is reset to 0.
- **Events.** `onBlockEdit` fires from the existing `onWorldMutated` / block-change paths for local edits; `by:'remote'`
  is unused in A. `onAction` is fed by pack-declared keys (§7.5).
- **Storage.** Reads `WorldSave.mods.storage[name]` at start; `set` writes it to the autosave snapshot and marks dirty.
- **Errors.** A throw from a mod's hook is caught, logged once per hook with the pack name, and that hook is skipped for
  the rest of the session. The game never stops for a mod.

### 7.4 Fake host (`src/mods/host-fake.ts`)

A small in-memory world (a `Map` of cells plus a flat default), a manual clock (`advance(ms)` runs ticks), scripted
players, recorded outputs (`edits`, `given`, `hud`, `toasts`, `storage`). It is the host every rules unit test uses.

### 7.5 Pack-defined keys

A pack may declare `actions: { id; label; defaultKey }[]`. They join the keybinding list (the controls screen shows
them) and send `onAction({ type: id })`. Spec A's test pack uses one; the siege uses none in B (R is core).

### 7.6 Shared API suite (`src/mods/api-suite.ts`)

`runApiSuite(makeHost)` registers the same cases against a host factory: `block`/`setBlock` round trip, a refused
`setBlock`, `give` and its false case, storage round trip and the 64 KiB cap, the tick cadence (exactly 10 ticks per
simulated second, 5-per-call cap, no catch-up), a throwing hook is isolated, `random()` is reproducible from the seed.
It runs against the fake host and the browser host (with a real `World` and a stub loop). Spec C adds the Node host.

## 8. The solo treasure

- **Grant.** At world load in single player, when `mods.enabled` is non-empty and `player.treasure === undefined`, the
  inventory gets `treasure_block: 1` (the `MAX_COUNT` cap of 1 stays), the block is put on the hotbar by
  `craftedBlockSlot`, `player.treasure = null`, the autosave is marked dirty, and a toast says "You have a Treasure
  Block! Place it to start the game." (once per load).
- **Place.** `loop.kingdomRefuses` today returns "refused" for id 1009 when `kingdoms` is null (`loop.ts:263-268`).
  In solo it now lets the treasure through when `mods.enabled` is non-empty; the placed position is saved in
  `player.treasure`. There is no box, no `KingdomStore`, no `editGuard`.
- **Mine back.** Mining the treasure alone (the existing "aimed treasure is mined alone" rule) gives it back (count 1)
  and sets `player.treasure = null`. TNT and area tools still never remove it (kingdoms R3 stands).
- **One at a time.** Placing a second one is impossible (count 0); moving it is mine-and-place.
- **Packs off.** Turning the last pack off keeps the treasure block in the world and `player.treasure` as is; it is
  inert.
- `CRAFTED_ONLY`'s comment and `blocks.extra.data.ts:40`'s comment are updated ("one per multiplayer player" → "one per
  player"). Kingdoms R1 is amended in `docs/kingdoms.md`: "solo worlds with a pack on have a treasure and no zone".

## 9. Mods menu

The Esc menu (solo) gets "Mods" when `SHIPPED_PACKS` is non-empty (A8): a small panel with one checkbox per pack and its
label. Changing it updates `WorldSave.mods.enabled`, rebuilds the recipe/tab lists, and re-runs the host `init` (a pack
turned off gets `dispose`). A pack that the world has on but the build lacks is kept in `enabled` and shown greyed
("not in this version") so a downgrade loses nothing.

## 10. Tests and gate evidence

New tests (each must be shown red on a broken build in the gate):

- **Pack check:** fixtures of bad packs (id outside range, overlapping ranges, renamed id vs `ids.lock.json`, unknown
  recipe input, cycle in research, missing tab, missing texture) each fail with the expected message.
- **Merge:** with a test pack of one facing row and one plain row, `BLOCKS` holds 8 + 1 new rows at the right ids,
  `BLOCK_BY_NAME[name]` is the north/full variant, variants have `variantOf`, and the dense array's tombstones are in
  the gap.
- **Facing:** place from 4 yaws gives the 4 variants; R cycles N→E→S→W→N and keeps `empty`; mining each gives the base
  item (single, area pickaxe, TNT); the count is spent on the base name.
- **Research:** `canCraft` cases (owned, short, locked); craft adds the id and spends ingredients; the inventory
  object has no research key; a save with an unknown research id survives a load → save round trip.
- **Saves:** localStorage, cloud wire, autosave snapshot and dual store round-trip the new fields; an old save loads
  with them undefined; a body with empty fields is byte-identical to today's; the API accepts the new shapes, rejects
  other unknown keys, and `keepStoredExtras` keeps them for an old client.
- **Host:** `runApiSuite` on both hosts; the pause/hidden gate resets the accumulator; the 5-per-call cap.
- **Solo treasure:** grant once, place saves position, mine back clears it, a reload does not grant a second, packs off
  keeps it.
- **Updated pins:** `blocks.extra.test.ts:33` (the length) and `:12-13`; `inventory-rows.test.ts:27` (skip variants);
  `craft-model.test.ts:143-156` and `recipes.data.test.ts:57-67` (tabs now include only core tabs when no pack is on);
  `texture-sources.test.ts:13` (459, unchanged because pack tiles are derived); `catalog-gen.test.ts` (unchanged:
  `CatalogMax` stays 1009); `crafting-docs.test.ts` (new tab titles are documented in `docs/crafting.md`).
- **E2E (Playwright, headless, localhost only):** `scripts/mods-e2e.ts` with the test pack enabled through a dev query
  flag `?devpack=test` that is compiled out of the production build: create a solo world, open the Esc menu "Mods",
  craft the research, craft the facing block, place it, press R four times, mine it, reload and see the research and
  the block still there.

## 11. Files

New: `src/mods/{registry,check,types,host-browser,host-fake,api-suite,variants}.ts`, `src/game/research.ts`,
`src/ui/mods-panel.ts`, `mods/README.md` (how to write a pack), `docs/mods.md`, `scripts/gen-mod-ids.ts`,
`scripts/mods-e2e.ts`, tests beside each.
Changed: `blocks.data.ts`, `blocks.base.data.ts` (`variantOf`, `variant`), `crafting.data.ts` (pack crafted names),
`recipes.data.ts` (`requires`, `research` output, tab type), `crafting.ts`, `craft-apply.ts`, `craft-model.ts`,
`inventory.ts`, `place.ts`, `loop.ts`, `main.ts`, `keybindings.data.ts`, `input-gate.ts`, `controls.data.ts`,
`player-extras.ts`, `treasure-grant.ts` (solo path), `build-atlas.ts`, `atlas-derive.ts` (merge pack rows), the
persistence files and `api/src/{schema,handlers}.ts` of §6, `package.json` scripts, `docs/{persistence,kingdoms,crafting}.md`.

## 12. Risks and accepted limits

- **Dense array growth.** `BLOCKS.length` becomes 2000 with the siege's range; the per-id tables are small
  (`Uint8`/`Float32` rows). The gate must measure the mesher and UV table cost, not assume.
- **Hidden-tab pause** is a new rule: the existing game keeps simulating liquids when the tab is hidden. Only mods pause.
- **API ahead of site.** The API must be deployed first; the site omitting empty fields keeps both orders safe for
  players who never use a pack.
- **A pack removed from the build** keeps its blocks as tombstones with no texture: the renderer draws nothing for them
  and they are not mineable. Accepted: packs are never removed in practice; the pack check's lock file prevents id reuse.
- **Mod storage cap** is per mod; the whole save is still bounded by the API's 32 MiB.
