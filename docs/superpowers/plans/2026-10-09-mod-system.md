# Mod System (spec A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax. This is a **light plan**: it fixes slices, file ownership, exact interfaces, tests and acceptance. Implementers write the code (TDD: red first, shown red).

**Goal:** Packs (`mods/<name>/`) add blocks, tiles, recipes, research and rules; the engine merges, gates and runs them; the solo treasure exists; saves and API carry the new fields.

**Architecture:** `src/mods/*` (types, registry, hosts), small hooks in `world.ts`, `loop.ts`, `inventory.ts`, crafting and persistence. Packs are compiled in; the test pack `mods/_test` exists only under `__MC_DEVPACK__`.

**Tech stack:** TypeScript, Vite, Three.js, vitest, zod (API), Playwright (e2e). Go is untouched.

**Spec:** `docs/superpowers/specs/2026-10-09-mod-system-design.md` (v3). Parent: `2026-10-09-siege-overview-design.md`. Executors read both. Section numbers below (§) are the spec's.

## Global Constraints

- Indentation is tabs (1 tab = 4 spaces). Code matches the surrounding style and comment density.
- Never hand-edit a texture PNG; pack tiles are `DerivedTexture` rows.
- Stage explicit paths only. **Never `git add -A`/`git add .`** while any agent runs. Check `git branch --show-current` is `mobs` before every commit. Commit trailer: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Test only on localhost with the API URL blank or stubbed (§10). Never touch `noah.leap-forward.ca`, `minicraft-server.leap-forward.ca`, `bots/.env.live`, `~/minicraft-mp/token`, or any `minicraft-*` systemd glob. Kill servers by port (`fuser -k <port>/tcp`). Playwright headless only.
- **No deploy, no push, no merge to staging.** The API, site, atlas upload and server are Julien's go-ahead.
- Never break saves (world v2 rule); old saves load; all new fields optional (§6).
- `CatalogMax` stays 1009; no `CLIENT_VERSION`/`MC_MIN_CLIENT` change; no Go change (§1).
- A test counts only if it was shown **red on a broken build** (revert the production line, run, see red, restore).
- `__MC_DEVPACK__` is read only in `src/mods/devpack.ts`, with the `typeof` guard (§3.1).
- Worktree: `/home/julien/Projects/Minicraft/.claude/worktrees/mobs` (branch `mobs`, dependencies installed; `api/` needs `npm ci` inside it for its tests).

## Review Focus

Inputs and conditions the spec implies but no slice's tests would otherwise exercise; each has a test in the owning slice.
1. A world saved with a pack **on** and loaded by a build that has **no** such pack (ids reserved, blocks draw nothing, `enabled` kept, nothing throws). → S4, S8.
2. The kid mines a facing block while the hotbar is full and in a must-mine world (base id on the bar, never a variant; held block never overwritten). → S2, S7.
3. R pressed while a mine is in progress on the aimed cell, and at a chunk edge (no dupe, both chunks remeshed, no sync stall). → S5.
4. A TNT/Mega TNT blast of thousands of cells with a pack on (event queue cap and one `overflow`; no frame spike from the funnel). → S5, S6.
5. Switching the last pack off then reloading, and mining the treasure back then reloading (cloud and local both **replace**, not resurrect). → S4, S7.

## Slices, order and file ownership

```
S1 foundation ──┬─ S2 variants & base items ───┐
                ├─ S3 research & recipes       ├─ S5b R key (needs S2+S5)
                ├─ S4 saves, API, dual store   │
                └─ S5 write path & funnel ─────┴─ S6 hosts & API suite ─ S7 solo treasure ─ S8 Mods panel ─ S9 bots, e2e, docs, final verify
```

Waves: **W1** S1 → **W2** S2, S3, S4, S5 in parallel → **W3** S5b, S6, then S7 → **W4** S8 → **W5** S9. After each wave one verify+commit gate (typecheck, `npx vitest run`, build as listed in §Gates) before the next wave starts. Parallel slices own **disjoint files**; where a file is shared the slice that owns it is named, and others call its exported function instead of editing it.

File ownership (shared files marked †):

| Slice | Owns (create/modify) |
|---|---|
| S1 | `src/mods/{devpack,shipped,registry,check,types,tiles,storage-size}.ts`, `mods/_test/*`, `mods/README.md`, `scripts/{gen-mod-ids,check-mod-ids,check-dist}.ts`, `src/data/blocks.data.ts`†, `src/data/blocks.base.data.ts`†, `src/data/atlas-derive.ts`, `scripts/{build-atlas,gen-server-catalog}.ts`, `src/engine/render/uv-table.ts`, `vite.config.ts`, `vitest.config.ts`, `package.json`†, `packages/minicraft-bot/src/guard-plugin.ts`(+test) |
| S2 | `src/mods/variants.ts`, `src/game/{inventory,hotbar,place,craft-apply}.ts`†, `src/ui/craft-model.ts`† (only the id→name lines), `src/audio/block-sounds.ts`, `src/ui/inventory.ts`† (rows) |
| S3 | `src/data/{recipes.data,crafting.data}.ts`†, `src/game/{crafting,research,player}.ts`, `src/game/player-extras.ts`, `src/ui/craft-model.ts`† (cards, tabs), `src/ui/inventory.ts`† (tabs, locked card) |
| S4 | `src/persistence/*`, `api/src/{schema,handlers}.ts`(+tests), `deploy.sh`, `docs/persistence.md`, `src/mods/storage-size.vectors.json` (S1 creates the module; S4 adds API use) |
| S5 | `src/engine/world/world.ts`, `src/game/{loop,liquid-scheduler,apply-save}.ts`†, `src/mods/{edit-queue,tracked}.ts` |
| S5b | `src/data/{keybindings,controls}.data.ts`, `src/game/input-gate.ts`, `src/main.ts`† (R wiring only) |
| S6 | `src/mods/{host-browser,host-fake,api-suite,api}.ts`, `src/ui/mod-hud.ts`, `src/ui/{toasts,hud,perf-overlay}.ts`, `src/game/loop.ts`† (one `host.step` call in `simulate`) |
| S7 | `src/game/treasure-grant.ts`, `src/game/loop.ts`† (`kingdomRefuses`), `src/main.ts`† (grant calls), `docs/kingdoms.md` |
| S8 | `src/ui/mods-panel.ts`, `src/ui/pause-menu.ts`, `src/main.ts`† (panel wiring, `activePackNames`) |
| S9 | `packages/minicraft-bot/src/*`, `scripts/mods-e2e.ts`, `docs/{mods,crafting}.md`, `CLAUDE.md`, overview doc, final verification |

## Interfaces (exact; slices import these)

```ts
// src/mods/devpack.ts (S1)
export const DEVPACK: boolean;

// src/mods/types.ts (S1): PackDef, PackBlock, PlainTiles, EmptyOnlyTiles, FacingTiles, ResearchDef, PackRecipe, PackCraftTab
//   exactly as spec §3.1. Mod API types (S6 fills ModApi): ModRules, ModInstance, BlockEdit, EditKind, ModPlayer — spec §7.1.
export function definePack(def: PackDef): PackDef;

// src/mods/registry.ts (S1)
export const ACTIVE_PACKS: readonly PackDef[];
export function packBlocks(packs: readonly PackDef[]): BlockDef[];          // expands forms to ids via ids.json
export function packRecipes(packs: readonly PackDef[]): Recipe[];           // pack recipes + research converted to recipes
export function packTabs(packs: readonly PackDef[]): CraftTabDef[];         // ids namespaced `<pack>:<id>`
export function activePackNames(save: { mods?: { enabled: string[] } }, isMultiplayer: boolean): string[]; // [] when multiplayer
export function packOf(blockId: number): PackDef | undefined;

// src/mods/variants.ts (S2)
export function baseIdOf(id: number): number;            // first id of the row; identity for core blocks
export function itemNameOf(id: number): string;          // base row's name
export function variantId(base: number, facing: 0|1|2|3, empty: boolean): number;
export function variantInfo(id: number): { base: number; facing: 0|1|2|3|null; empty: boolean } | null;
export function facingFromYaw(yaw: number): 0|1|2|3;     // nz→0 px→1 pz→2 nx→3 via yawDir
export function rotatedFacing(id: number): number | null; // next facing, same empty; null when facing is null/not a variant

// src/engine/world/world.ts (S5)
export type EditKind = 'place'|'mine'|'replace'|'rotate'|'blast'|'mod'|'world';
class World {
	addEditListener(fn: (x:number,y:number,z:number,oldId:number,newId:number,kind:EditKind) => void): () => void;
	withKind<T>(kind: EditKind, fn: () => T): T;          // sets/clears the kind with try/finally; no kind → listeners are not called
}

// src/game/loop.ts (S5)
class GameLoop {
	setCell(x:number,y:number,z:number,id:number): boolean;
	setCells(cells: readonly {x:number;y:number;z:number;id:number}[]): number;
	rotateAimed(): boolean;                                // acts only on variant.facing !== null; kind 'rotate'
}

// src/game/research.ts (S3)
export function researchLevel(owned: ReadonlySet<string>, defs: readonly ResearchDef[]): number;

// src/mods/storage-size.ts (S1)
export const MOD_STORAGE_MAX_BYTES = 65536;
export function storageBytes(record: unknown): number;   // utf8 length of JSON.stringify(record)
export function validStorageKey(key: string): boolean;  // ^[A-Za-z0-9_:.-]{1,64}$ minus __proto__/constructor/prototype

// src/mods/host-browser.ts (S6)
export interface ModHost { step(dtSeconds:number):void; setPackEnabled(name:string,on:boolean):void; dispose():void; readonly stats:{lastTickMs:number}; }
export function createBrowserHost(deps: HostDeps): ModHost;
```

## Gates (verify + commit after every wave)

`npx tsc --noEmit -p .` · `npx vitest run` (root; the flag is defined; 2151+ tests) · `npm run build` (prebuild atlas without the flag) · `npx tsx scripts/check-dist.ts` · `cd api && npx tsc --noEmit && npx vitest run` (S4 on; `sessions.test.ts` cannot load `maxmind` here and is known-unrelated) · `npm run test:bot` (S1 on) · `cd server && ~/.local/go/bin/go test ./internal/...` (must stay green; nothing changed). A wave's commit message names the slices. A failing gate blocks the next wave; fix, do not skip.

---

### Slice S1: Foundation (WAVE 1, alone)

**Interfaces — Produces:** everything under "src/mods" above except variants, hosts, api; `BlockDef.variantOf/variant`; `ACTIVE_PACKS`; the `DEVPACK` flag in every config; the test pack; the ids tooling.

- [ ] **S1.1 Flag and configs.** Write `devpack.ts`; add `define: { __MC_DEVPACK__: JSON.stringify(process.env.MC_DEVPACK === 'test') }` to `vite.config.ts`; add `define: { __MC_DEVPACK__: 'true' }` to `vitest.config.ts` (root only; `bots/`, SDK configs get none). Test (red first): importing `devpack.ts` under `tsx` with no define returns `false`, no throw; a vitest-run import returns `true`.
- [ ] **S1.2 Types, `definePack`, registry, merge.** Types per §3.1. `packBlocks` expands plain/empty-only/facing per §3.2 (ids from `mods/<name>/ids.json`); `blocks.data.ts` merges `ACTIVE_PACKS`. Add `variantOf`/`variant` to `BlockDef`. Tests: merged `BLOCKS` holds 8+2+1 rows for a three-row test pack at the exact ids; variants copy hardness/light/sound/label; `BLOCK_BY_NAME[name]` is the first id; names unique.
- [ ] **S1.3 Test pack `mods/_test`** (ids 65000–65099): one facing block `probe_shooter`, one empty-only `probe_mine`, one plain `probe_ingredient` (`itemOnly`), one research `probe_research` (tier 1), one recipe for the shooter with `requires`, tabs `research` and `defence`, `trackedBlocks: ['probe_shooter','probe_mine']`, `usesTreasure: true`, tile rows (12/6/1), minimal `rules()` that records calls (used by S6).
- [ ] **S1.4 Ids tooling.** `gen-mod-ids` (append-only; writes `ids.json` and `ids.lock.json`); unit test `ids.json == ids.lock.json` entry-wise; `check-mod-ids --base <rev>` (fails closed when the base copy is missing for an existing pack). Tests on fixtures that go red when the generator rewrites an id or a hand edit differs from the lock.
- [ ] **S1.5 Pack check** (`check.ts`) with every rule of §3.4, one failing fixture each; run it over `ACTIVE_PACKS` in a unit test.
- [ ] **S1.6 Tiles.** Merge pack `derivedTextures` into `DERIVED_TEXTURES`; `rotatedIcon(icon, quarterTurns)` helper; arrow tops N→PNG bottom, E→right, S→top, W→left (§3.3). Test the pixel direction of the four top tiles of `probe_shooter`.
- [ ] **S1.7 Atlas, catalog, SDK.** `build-atlas --devpack` (sets `globalThis.__MC_DEVPACK__` before a dynamic import); `buildUvTable` placeholder tile for a **dev pack's** block only (a shipped pack's missing tile still throws — test both); `gen-server-catalog.ts` and `catalog-gen.test.ts` compute max over BASE/CATALOG/EXTRA only, plus a test that fails if a pack id ≤ `CatalogMax`; `guard-plugin.ts` allows `src/mods` and `mods` (+ its allow-list test); `npm run test:bot` green; `tsx scripts/gen-server-catalog.ts --check` and a built-SDK import both work with no define.
- [ ] **S1.8 Scripts.** `check-dist.ts` (fails if a production `dist/` holds any test-pack name); `package.json`: `dev:devpack` (= `MC_DEVPACK=test tsx scripts/build-atlas.ts --devpack && MC_DEVPACK=test VITE_MINICRAFT_API_URL= vite`), `gen-mod-ids`.
- [ ] **S1.9 Pins.** Update `blocks.extra.test.ts:12-13,33` (core length 1010 + test-pack handling), keep `texture-sources.test.ts:13` at 459.
- [ ] **S1.10 Gate + commit** `feat(mods): pack format, registry, ids tooling, dev flag, test pack (S1)`.

**Acceptance:** all gates green; `dist/` has no `probe_`; with the flag off `BLOCKS.length === 1010`.

### Slice S2: Variants and base items (WAVE 2)

**Consumes:** S1 (`variantInfo` data on `BlockDef`). **Produces:** `variants.ts` as above.

- [ ] **S2.1** `variants.ts` functions; table test for `facingFromYaw` over `nz/px/pz/nx` and wrap-around yaws.
- [ ] **S2.2 One base-item rule (§4).** Route every id→item conversion through `itemNameOf`/`baseIdOf`: `nameOf` and `onRemoved` incl. `rose` in `inventory.ts`, `craft-apply.ts:18`, `craft-model.ts:157,171`, hotbar badges, `block-sounds.ts:32`, `resolveHotbar` (variant → base on load). Test: in a must-mine world mine each of the 8 variants; assert inventory key, `rose`, and the **hotbar contents** hold the base id; assert the test **fails** with only `nameOf` changed.
- [ ] **S2.3 Place.** `tryPlace(…, yaw)`; base id with variants places `variantId(base, facingFromYaw(yaw), false)`; shift-replace too; `itemOnly` refused; main passes `cam.yaw`. Tests: four yaws → four ids, count spent on the base name, a face assertion on the real mesher (`nz/px/pz/nx` carries the front tile).
- [ ] **S2.4 Inventory rows.** Skip `variantOf`, `itemOnly`, and blocks of packs off in this world (take a `isPackOn(name)` predicate argument; S8 supplies it); update `inventory-rows.test.ts:27`.
- [ ] **S2.5 Gate + commit** `feat(mods): facing variants and the base-item rule (S2)`.

### Slice S3: Research and recipes (WAVE 2)

- [ ] **S3.1 Types.** `Recipe.tab: string` (core literals unchanged), `Recipe.output` gains `{kind:'research'; id}`, `Recipe.requires?: string[]`; export `one`, `ore`.
- [ ] **S3.2 `canCraft`/`craft`.** Rules of §5 (owned/short/locked; research never touches inventory/hotbar). `Player.research: Set<string>`. Tests: each refusal; ingredients spent; the inventory object has no research key.
- [ ] **S3.3 Save plumbing.** `resolvePlayerExtras`/`playerSave`/`PlayerExtras` carry `research` (strings, de-duplicated, ≤ 512, each ≤ 64); unknown ids survive load → save.
- [ ] **S3.4 `researchLevel`** (per calling pack; tiers need not be consecutive).
- [ ] **S3.5 Cards and tabs.** `craftCards` state `locked` (lock + picture of the **first** unmet research; no bars); tabs = core + packs on in this world (`CRAFT_TABS` becomes a function of the active pack names); empty tabs hidden; paging; tapping a locked card jumps to the Research tab and highlights the needed card; the new-available dot rule pinned by a test. Update `craft-model.test.ts:140-156`, `recipes.data.test.ts:57-67`, `crafting-docs.test.ts`.
- [ ] **S3.6 `applyCraft` research outcome** (sound, toast "You learned <label>!", check mark).
- [ ] **S3.7 Counted/crafted-only (§5).** `COUNTED`/`CRAFTED_ONLY` from compiled packs; `itemOnly` counted, never placed. Tests: `probe_shooter` costs a count; switching a pack off in the world does not make it free; `probe_ingredient` cannot be placed.
- [ ] **S3.8 Gate + commit** `feat(mods): research, requires, pack tabs, counted sets (S3)`.

### Slice S4: Saves, API, dual store (WAVE 2)

- [ ] **S4.1 Types** in `adapter.ts` (§6); `storage-size.ts` is S1's; add `storage-size.vectors.json` (the five vectors of §6) and a root test that runs them.
- [ ] **S4.2 Client persistence.** `localStorage.ts` meta, `cloud.ts` wire/decode/body, `autosave.ts` snapshot + `getMods` getter, `dual.ts` compare/fill. Omit rule per §6. Tests per field: round trip; old save (fields undefined); `treasure: null` never omitted; last-pack-off and mined-back-treasure saves **replace** stored values (the two cases that failed in review); an old-client stripped copy is refilled from the cloud.
- [ ] **S4.3 API.** `schema.ts`: `mods` in `baseShape`; `player.research`/`treasure`; name and key patterns, `enabled` ≤ 32, `storage` ≤ 32 packs, byte refine (same vectors, imported from the root vectors file via a relative read in the test). `handlers.ts`: widen `WireBase`/`StoredWorld`; `keepStoredExtras` validates and keeps `mods`, `research`, `treasure`; `/health` adds `modsField: 1`. `deploy.sh --verify` checks it. Tests: update `schema.test.ts:95-155`, `handlers.test.ts:229,295-320` and the health pins `:190,:436`; both routes keep `mods`; other unknown keys still rejected; record at exactly 65536 bytes → 200, `'é'×40000` → 400; `cd api && npx tsc --noEmit` clean.
- [ ] **S4.4 Docs** `docs/persistence.md` (fields, guard rows, release order API first, old-client notes, the 400 retry loop note).
- [ ] **S4.5 Gate + commit** `feat(mods): save fields, API shape, guard, health (S4)`. **Do not deploy.**

### Slice S5: Write path, funnel, tracked index (WAVE 2)

**Produces:** `World.addEditListener`, `World.withKind`, `loop.setCell(s)`, the tracked index module, kind labels.

- [ ] **S5.1 World listeners.** `editListeners`, `editKind`; fire after the write in `setBlock` **and** `setBlockFlow`, reading the old id first; **no kind → not fired**; `onLocalWrite` unchanged. Tests: kinds delivered, none without kind, `onLocalWrite` order unchanged (existing tests stay green).
- [ ] **S5.2 Kind labels with try/finally** at: `updateMining` (`mine`), `removeBlocks` (new parameter: `mine` for area tools, `blast` for TNT), `placeBlocks` (`blast`), `placeBlock` (`place`), `replaceBlock` (`replace`), liquid-scheduler non-liquid reaction writes (`world`; liquid cells nothing). GameLoop-level test for each site (a loop that mislabels one goes red).
- [ ] **S5.3 `edit-queue.ts`.** Queue ≤ 4096 then one `{kind:'overflow'}`; drained at the next tick; shared by both hosts (S6). Test cap and overflow.
- [ ] **S5.4 `setCell`/`setCells`** (§7.3): `getChunk` check (never generates), clear block effects, cancel `mining` on the mine target, `batchCell`/`routeBatch` with a flag putting the anchor chunk on the **bulk** lane, `editGuard` honoured, refusals (1009 old or new, bedrock, outside the world, solid in a player via `nearImageX`), lamp light registered, no `applyRemoved`/`onPlaced`, kind `mod`; caps 512/call and 2048/tick. Test: a cell at a chunk edge queues both chunks (anchor bulk); a mining dupe is impossible; each refusal.
- [ ] **S5.5 Tracked index (`tracked.ts`).** Keyed by row; built once after `applySave` from `world.modifiedChunks()`; updated synchronously from the listener; deliver add/remove through the queue. Tests: a reloaded world lists its defences; rotate is not add/remove; TNT removal is `removed`; a variant change keeps the position.
- [ ] **S5.6 Gate + commit** `feat(mods): edit funnel, mod write path, tracked index (S5)`.

### Slice S5b: R key (WAVE 3, after S2 and S5)

- [ ] **S5b.1** `rotate` action in `keybindings.data.ts`, `LETTER_ACTIONS`, `controls.data.ts` row; pure `rotateKeyAction(event, state)` in `input-gate.ts` (ignores `e.repeat`, colour picker, frozen); `loop.rotateAimed()` (kind `rotate`, `world.setBlock` + `markChunkDirtyAround`, cancels `mining` on the aimed cell, click sound, only `variant.facing !== null`); `main.ts` wires the key; first-placement toast "Press R to turn it."
- [ ] **S5b.2 Tests** red-first: N→E→S→W→N keeping `empty` asserting the id **after each press**; no-ops (empty-only, plain, nothing aimed) silent; `e.repeat` and picker ignored; mining-in-progress cancelled; the `rotate` kind reaches a listener.
- [ ] **S5b.3 Gate + commit** `feat(mods): the R key (S5b)`.

### Slice S6: Hosts and the shared API suite (WAVE 3)

**Consumes:** S5, S4 (`getMods`). **Produces:** `ModApi` and the two hosts.

- [ ] **S6.1 `api.ts`/types:** `ModApi` per §7.2 (all members), `blockInfo`, `variant/withVariant`, `dx/canonX`, HUD/toast with `playerId` first, storage with `validStorageKey`/`storageBytes`.
- [ ] **S6.2 Browser host (§7.4):** integer **microsecond** accumulator (100000 per tick, ≤ 5 per call), one live storage store written through `getMods` (marks dirty only on change), error isolation (disabled after 5 in a row + HUD line), tick-time stats, F3 readout, `setPackEnabled` inits/disposes one pack and never re-reads the load-time save, `dispose` clears HUD/toasts, `onJoin` once for `me()`, `onCraft` from `applyCraft`.
- [ ] **S6.3 Wiring:** one `host.step(dt)` call in `GameLoop.simulate()` after liquids/TNT. `GameLoop`-level test through `tickBody`: ticks unpaused, none paused, none with the inventory open.
- [ ] **S6.4 HUD/toasts:** `mod-hud.ts` (line + bar per mod, DOM written on change only); `toasts.ts` kind `mod` with merge keys (+N), ≤ 3 on screen.
- [ ] **S6.5 Fake host** (shared queue/kind module with S5.3) and **`api-suite.ts`** with every case of §7.6, run on the fake host and the browser host. Float-frame cadence test at 30/60/75/120/144/165 Hz over 100 s = exactly 1000 ticks.
- [ ] **S6.6 Gate + commit** `feat(mods): Mod API v1, browser and fake hosts, shared suite (S6)`.

### Slice S7: Solo treasure (WAVE 3, after S6)

- [ ] **S7.1 Grant (§8)** at load and at switch-on: `player.treasure = null` always when undefined; treasure to the inventory only if none; first **empty** hotbar slot, else bag message; never overwrite the held block. Toasts per §8.
- [ ] **S7.2 Place and mine back:** `kingdomRefuses` lets 1009 through in solo when `player.treasure !== undefined`; the funnel sets/clears `player.treasure` (**solo only**); toasts, including the neutral mined-back line when no `usesTreasure` pack is on.
- [ ] **S7.3 Tests** (red first): grant once at load and at switch-on; null set even when the inventory already holds one; no second grant after reload; full hotbar keeps the held block; place saves position; shift-replace and a mod edit clear it; mine back clears it; `treasure: null` survives save → load; pack off keeps it placeable; multiplayer path unchanged (existing kingdoms tests green).
- [ ] **S7.4** Amend comments in `crafting.data.ts`, `blocks.extra.data.ts`, `docs/kingdoms.md` R1.
- [ ] **S7.5 Gate + commit** `feat(mods): the solo treasure (S7)`.

### Slice S8: Mods panel (WAVE 4)

- [ ] **S8.1** `mods-panel.ts` + Esc-menu entry (hidden when `ACTIVE_PACKS` is empty): a switch per pack (picture, label, blurb), the persistent treasure line, "Your blocks stay. Monsters stop. Turn it on again any time."; "Not in this version" for absent packs.
- [ ] **S8.2 A14 gate:** `/health` with `cache:'no-store'` when a cloud URL is set: `modsField:1` → allow; network failure → allow; answer without it → greyed "Not ready yet"; switch **off** never gated. Pure function + tests for the four outcomes.
- [ ] **S8.3 Wiring:** `main.ts` computes `activePackNames(save, isMultiplayer)` (A2 test: pack on in the save + multiplayer → nothing active, no pack research/recipes); switch on/off calls `host.setPackEnabled`, updates recipes/tabs/rows (`isPackOn`), autosave `getMods`.
- [ ] **S8.4** Review-focus test 1: load a save whose `enabled` names a pack the build lacks → nothing throws, name kept, greyed.
- [ ] **S8.5 Gate + commit** `feat(mods): Mods panel and the pack gate (S8)`.

### Slice S9: Bots, e2e, docs, final verification (WAVE 5)

- [ ] **S9.1 Bots/SDK:** `blockNames(catalogMax?)` (optional connection max; hides variants and `itemOnly`; no ids above), exported `CRAFTED_ONLY` follows; update `bot-world.test.ts:241`; root-vitest test for variant hiding (the SDK suites run without the test pack); `npm run test:bot` green.
- [ ] **S9.2 E2E** `scripts/mods-e2e.ts` per §10 (dev build, API URL blank or stub `/health` and abort PUTs; headless; localhost only; kill servers by port).
- [ ] **S9.3 Docs:** `docs/mods.md`, `mods/README.md` (how to write a pack; the dev-atlas flow), `docs/crafting.md` (new tab titles), `CLAUDE.md` (automation exception; Extensibility lists pack id ranges), overview (already updated).
- [ ] **S9.4 Final verification (superpowers:verification-before-completion):** run every gate fresh; run the whole of §10's red-on-broken list by mutation (list the mutations and results); `git status` clean except intended; summary of what is done, what is not, nothing deployed.
- [ ] **S9.5 Commit** `feat(mods): bots, e2e, docs (S9)`.

## Self-review

- **Spec coverage:** §3 → S1; §4 → S2, S5b; §5 → S3 (+S2.4); §6 → S4; §7 → S5, S6; §8 → S7; §9 → S8; §10 tests are inside the slices; §11 files are in the ownership table. §12 risks have tests or notes (far defences, far/-1 reads are spec B).
- **Placeholders:** none; where a slice says "per §x" the spec text is exact.
- **Type consistency:** `EditKind` is defined once (S5, `world.ts`) and re-exported by `src/mods/types.ts`; `baseIdOf/itemNameOf/variantInfo` (S2) are what S3, S6, S7 call; `storageBytes/validStorageKey` (S1) are used by S4 and S6.
