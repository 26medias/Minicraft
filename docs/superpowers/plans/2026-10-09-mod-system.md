# Mod System (spec A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax. This is a **light plan**: it fixes slices, file ownership, exact interfaces, tests and acceptance. Implementers write the code (TDD: red first, shown red).

**Plan version:** v2.1, after gate 2 and its re-check (four reviewers, every claim run). It replaces 3f00866 and 179d158.

**Goal:** Packs (`mods/<name>/`) add blocks, tiles, recipes, research and rules; the engine merges, gates and runs them; the solo treasure exists; saves and API carry the new fields; a world with no pack plays exactly as today.

**Architecture:** `src/mods/*` (types, registry, hosts), small hooks in `world.ts`, `loop.ts`, `inventory.ts`, crafting and persistence. Packs are compiled in; the test pack `mods/_test` exists only under `__MC_DEVPACK__`.

**Tech stack:** TypeScript, Vite, Three.js, vitest, zod (API), Playwright (e2e). Go is untouched.

**Spec:** `docs/superpowers/specs/2026-10-09-mod-system-design.md` (v3.2). Parent: `2026-10-09-siege-overview-design.md`. Executors read both. Section numbers (§) are the spec's.

## Global Constraints

- Indentation is tabs (1 tab = 4 spaces). Code matches the surrounding style and comment density.
- Never hand-edit a texture PNG. Pack tiles are `DerivedTexture` rows with real, textured PNG sources.
- Stage explicit paths only; **never `git add -A` / `git add .`**. Check `git branch --show-current` before every commit. Trailer: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Test only on localhost with all three `VITE_MINICRAFT_*` variables blank or stubbed. Never touch `noah.leap-forward.ca`, `minicraft-server.leap-forward.ca`, `bots/.env.live`, `~/minicraft-mp/token`, or any `minicraft-*` systemd glob. Kill servers by port (`fuser -k <port>/tcp`), only your own ports. Playwright headless only. **Never run `./deploy.sh`, even `--verify`.**
- **No deploy, no push, no merge to staging.** The API, site, atlas upload and server need Julien's go-ahead.
- Never break saves; all new fields optional (§6). `CatalogMax` stays 1009; no `CLIENT_VERSION` / `MC_MIN_CLIENT` / Go change.
- A test counts only if it was shown **red on a broken build** (revert the production line, run, see red, restore). Each slice's report lists its mutations and results.
- `__MC_DEVPACK__` is read only in `src/mods/devpack.ts`, with the `typeof` guard. Every pack file's call is `/* @__PURE__ */ definePack(...)`.
- Slice agents work in their own git worktree on their own branch when the wave is parallel (W2); sequential waves use the `mobs` worktree. **Slice agents commit on their own branch; the orchestrator merges.**
- **Every browser a test starts is muted**: pass `--mute-audio` in the Chromium `args` (Julien hears headless Chromium on his speakers). New scripts and e2e follow this; never play sound from Node.
- Existing sounds only (no new asset): `playCraft` for "research learned", the existing stone-place sound for R.

## Review Focus

Each line is pinned by a test in the owning slice.
1. A world saved with a pack on, loaded by a build without it, or holding an id above every dev id (use **65500**): `BLOCKS[id]` is `undefined`, draws nothing, `enabled` keeps the name, nothing throws. → S8.4, S4.
2. Mining a facing variant with a full hotbar in a must-mine world: the base id is on the bar, never a variant; the held block is never overwritten. → S23.
3. R at a chunk edge and while a mine is in progress on the aimed cell: both chunks remeshed, no dupe, no sync stall. → S5b.2.
4. A thousands-of-cells blast with a pack on: queue ≤ 4096 plus one `overflow`; with **no** pack, `World.setBlock` does no funnel work at all. → S5.1, S5.3.
5. Switching the last pack off, or mining the treasure back, then reloading (cloud and local both **replace**). → S4.2, S7.3.
6. **No pack, nothing changes** (golden set, byte-identical saves). → W0, S1, S4.

## Waves, slices and ownership

```
W0 prep (orchestrator) → W1 S1 → W2 [S23 ∥ S4 ∥ S5, one worktree each] → W3 S5b → S6 → S7 (sequential) → W4 S8 → W5 S9
```

The orchestrator commits nothing for a slice; each slice agent commits on its branch (W2) or in `mobs` (sequential waves). After each wave the orchestrator merges (W2: S4, then S5, then S23; disjoint files) and runs the **wave gate** on `mobs`. A red gate blocks the next wave.

| Slice | Owns (create/modify) — nobody else edits these in the same wave |
|---|---|
| W0 | `scripts/capture-nopack-golden.ts`, `src/mods/nopack.golden.json` (captured **before any code change**) |
| S1 | `src/mods/{devpack,devpack.d,shipped,registry,check,types,tiles,storage-size}.ts`, `src/mods/storage-size.vectors.json`, `mods/_test/*`, `mods/README.md`, `scripts/{gen-mod-ids,check-mod-ids,check-dist,build-atlas,gen-server-catalog,capture-nopack-golden}.ts`, `src/data/{blocks.data,blocks.base.data,atlas-derive,recipes.data}.ts` (+ their tests), `src/engine/render/uv-table.ts`(+test), `src/persistence/adapter.ts` (**only** the three optional type additions: `PlayerSave.research`, `PlayerSave.treasure`, `WorldSave.mods`), `vite.config.ts`, `vitest.config.ts`, `vitest.nopack.config.ts`, `tsconfig.json`, `package.json` (scripts `test`, `dev:devpack`, `gen-mod-ids`), `packages/minicraft-bot/{vite.config.ts,src/guard-plugin.ts}`(+tests), `scripts/funnel-bench.ts` |
| S23 | `src/mods/variants.ts`, `src/data/crafting.data.ts`, `src/game/{inventory,hotbar,place,craft-apply,crafting,research,player,player-extras}.ts`, `src/audio/block-sounds.ts`, `src/ui/{craft-model,inventory}.ts` (incl. the new `Inventory.setPacks`), `src/main.ts` (**only**: pass `cam.yaw` to `tryPlace`; load `research`/`treasure`; handle the `research` outcome) |
| S4 | `src/persistence/*` (except the three `adapter.ts` types, S1's; `dual.ts` compares the raw `pa.research`/`pa.treasure`, not through S23's `resolvePlayerExtras`), `api/src/{schema,handlers}.ts`(+tests), `deploy.sh` (text only), `docs/persistence.md` |
| S5 | `src/engine/world/world.ts`, `src/game/{loop,liquid-scheduler,apply-save}.ts` (incl. `beginModTick`), `src/mods/{edit-queue,tracked}.ts` |
| S5b | `src/data/{keybindings,controls}.data.ts`, `src/ui/options.ts` (`visibleActions`), `src/game/{input-gate,loop}.ts`, `src/main.ts` (R wiring) |
| S6 | `src/mods/{api,host-browser,host-fake,api-suite}.ts`, `src/ui/{mod-hud,toasts,hud,perf-overlay}.ts`, `src/game/loop.ts` (one `host.step` call, `aimedCell`), `src/main.ts` (host creation, `activePackNames`, `getMods` wiring) |
| S7 | `src/game/{treasure-grant,loop,actions}.ts`, `src/main.ts` (grant calls), `src/mods/host-browser.ts` (`treasure`, `loseTreasure`), `docs/kingdoms.md` |
| S8 | `src/ui/{mods-panel,pause-menu}.ts`, `src/main.ts` (panel wiring) |
| S9 | `packages/minicraft-bot/src/*`, `scripts/mods-e2e.ts`, `docs/{mods,crafting}.md`, `CLAUDE.md`, final verification |

Rule for a signature change in a shared module: the new parameter is **optional with a default**, so a slice that does not own the call site still compiles (`tryPlace(…, yaw?)`, `new AutoSave(…, getMods?)`, `removeBlocks(…, kind = 'blast')`).

## Interfaces (exact)

```ts
// src/mods/devpack.ts (S1)         export const DEVPACK: boolean;   // typeof-guarded
// src/mods/types.ts (S1)           PackDef, PackBlock, PlainTiles, EmptyOnlyTiles, FacingTiles, ResearchDef, PackRecipe,
//                                  PackCraftTab exactly as spec §3.1; ModRules, ModInstance, BlockEdit, EditKind, ModPlayer (§7.1)
export function definePack(def: PackDef): PackDef;               // pure; marked /* @__PURE__ */ at every call
// src/data/recipes.data.ts (S1)
export type CraftTabDef = { id: string; title: string; iconBlock?: string };   // core tabs keep their id/title; pack tabs `<pack>:<id>`
export const one: (name: string, count: number) => Ingredient;   // exported
export const ore: (x: string, count: number) => Ingredient;      // exported
// Recipe.tab: string; Recipe.output |= { kind: 'research'; id: string }; Recipe.requires?: string[]

// src/mods/registry.ts (S1)  — must not import blocks.data
export const ACTIVE_PACKS: readonly PackDef[];
export function packBlocks(packs: readonly PackDef[]): BlockDef[];
export function packRecipes(packs: readonly PackDef[]): Recipe[];          // pack recipes + research converted to recipes
export function packTabs(packs: readonly PackDef[]): CraftTabDef[];
export function activePackNames(save: { mods?: { enabled: string[] } }, isMultiplayer: boolean): string[];  // [] when multiplayer
export function packOf(blockId: number): PackDef | undefined;
export function hasFacingBlocks(packs?: readonly PackDef[]): boolean;     // drives the R row and key

// src/mods/storage-size.ts (S1)
export const MOD_STORAGE_MAX_BYTES = 65536;
export function storageBytes(record: unknown): number;       // utf8 length of JSON.stringify(record)
export function validStorageKey(key: string): boolean;       // ^[A-Za-z0-9_:.-]{1,64}$ minus __proto__/constructor/prototype

// src/mods/variants.ts (S23)
export function baseIdOf(id: number): number;
export function itemNameOf(id: number): string;
export function variantId(base: number, facing: 0|1|2|3, empty: boolean): number;
export function variantInfo(id: number): { base: number; facing: 0|1|2|3|null; empty: boolean } | null;
export function facingFromYaw(yaw: number): 0|1|2|3;         // nz→0 px→1 pz→2 nx→3 (via yawDir)
export function nextFacingId(id: number): number | null;      // the same block with facing+1, empty kept; null if facing is null / not a variant

// src/engine/world/world.ts (S5)
export type EditKind = 'place'|'mine'|'replace'|'rotate'|'blast'|'mod'|'world';
//   World.addEditListener(fn: (x,y,z,oldId,newId,kind) => void): () => void
//   World.withKind<T>(kind: EditKind, fn: () => T): T      // saves and RESTORES the previous kind (try/finally); no kind → listeners not called

// src/game/loop.ts
//   S5: setCell(x,y,z,id): boolean;  setCells(cells): number;  beginModTick(): void;  (all call onWorldMutated)
//   S5b: rotateAimed(): boolean                              // acts only on variant.facing !== null; kind 'rotate'
//   S6: aimedCell(): { x:number; y:number; z:number; id:number } | null

// src/game/research.ts (S23)
export function researchLevel(owned: ReadonlySet<string>, defs: readonly ResearchDef[]): number;

// src/mods/host-browser.ts (S6)
export type HostDeps = {
	world: World; loop: GameLoop; seed: number;
	player: Player;                                          // inventory, research, treasure
	give(name: string, count: number, opts: { hotbar: boolean }): boolean;   // main wires: inventory + syncHotbar + autosave.markDirty
	toast(text: string, opts?: { merge?: string }): void;
	hud: { setLine(mod: string, text: string | null): void; setBar(mod: string, f: number | null): void };
	storage: { load(pack: string): Record<string, unknown>; save(pack: string, rec: Record<string, unknown>): void };
	markDirty(): void;
	nowMs(): number;                                         // monotonic ms for the host's own clock
	playerName: string;                                      // solo: the stored player name, else 'Player'
};
export interface ModHost {
	step(dtSeconds: number): void;      // acc += dt*1000; while (acc >= 100 - 1e-6) { acc -= 100; tick }  (≤ 5 per call)
	setPackEnabled(name: string, on: boolean): void;
	notifyCraft(playerId: number, recipeId: string, kind: 'block' | 'pickaxe' | 'research'): void;
	dispose(): void;
	readonly stats: { lastTickMs: number };
}
export function createBrowserHost(deps: HostDeps, activeNames: string[]): ModHost;
// S7 adds to HostDeps/ModApi: treasure(playerId), loseTreasure(playerId, cells)
```

## Gates

**Fresh-tree prerequisites (W0, once per worktree):** `npm ci` (root), `cd api && npm ci`, `cd bots && npm ci`, `npm run build-atlas`. Without the atlas 8–9 root test files fail with "public/atlas.json missing".

**Wave gate** (run in this order, all must be green; baseline on the unmodified branch is **2151 passed, 1 skipped**, api **93 passed, 1 skipped**, test:bot **234 passed**):
1. `npm run typecheck` (root **and** the bot SDK project)
2. `npm test` (= `vitest run && vitest run -c vitest.nopack.config.ts`; root flag true, nopack flag false, from W1 on)
3. `cd api && npx tsc --noEmit && npx vitest run` (no exceptions: `sessions.test.ts` passes after `npm ci`)
4. `npm run test:bot` (needs a real `node_modules`, not a symlink) · `npm run bots:test` (baseline **1986 passed**, about 2.5 min)
5. `cd server && ~/.local/go/bin/go test ./internal/...` (nothing changed; must stay green)
6. `npm run build` then `npx tsx scripts/check-dist.ts` (from W1 on; scans `dist/` and `packages/minicraft-bot/dist`; it fails closed when the SDK dist is missing, so gate 4 runs first)
7. Performance, **headless only** (a headed Chromium steals focus on Julien's display): `env -u DISPLAY xvfb-run -a -s "-screen 0 1920x1080x24" npm run perf:bench -- --port <free port, not 5173/5174/5175> --baseline <json>`; the baseline JSON is taken the same way on the unmodified tree in W0.1 and kept outside the repo. **Limits:** bench p95 frame time ≤ baseline + 10 %; `npx tsx scripts/funnel-bench.ts` (1e6 `setBlock`/`setBlockFlow` calls, no listener) ≤ baseline + 5 %; both measured before and after S5 and S6.

---

### W0: prep (orchestrator, before any code change)

- [ ] **W0.1** Install and build as above; run the full gate once; **record the baseline** (counts and any failure) in the wave log. Also take the **headless `perf:bench` baseline JSON** and the `scripts/funnel-bench.ts` baseline number (gate 7), kept outside the repo.
- [ ] **W0.2 Golden capture** (unmodified code). `scripts/capture-nopack-golden.ts` (tsx) writes `src/mods/nopack.golden.json` with: `BLOCKS.length` (1010) and a hash of all block names/ids; `RECIPES` (17) ids/tabs; `CRAFT_TABS` (pickaxes, boom, toys; from `src/ui/craft-model.ts`); `CRAFTED_ONLY` (10) and `COUNTED` (derived with `isCounted()` over `BLOCKS` names + recipe ingredient names + `WORLDGEN_BLOCKS`, 66 names); `inventoryRows(BLOCKS, g)` for the 19 `GROUP_ORDER` groups; `controlRows(bindings)` from `src/ui/controls-model.ts` (DOM-free; 16 rows); the Options screen's action rows (23 `ACTIONS`); `DEFAULT_KEYBINDINGS`; the sha256 of `public/atlas.json` and `public/atlas.png` built without the flag; the F3 overlay text; the SDK's `blockNames()` output (captured in `packages/minicraft-bot`'s own suite). **Esc-menu items** are not pure data: capture them once with a headless Playwright run on an own port (own Vite, `--strictPort`, all three `VITE_MINICRAFT_*` blank, kill by that port) reading the pause menu's button ids and texts into the same JSON; S8 introduces the pure `pauseMenuItems(hasPacks)` and asserts it against this capture. Commit `chore(mods): capture the no-pack golden values (W0)`.

### Slice S1: foundation (W1, alone, in `mobs`)

- [ ] **S1.1 Flag and configs.** `devpack.ts` (typeof guard), `devpack.d.ts`, `vite.config.ts` `define` from `MC_DEVPACK=test`, `vitest.config.ts` (`define: true`, include `src/**` `api/**` `mods/**`), `vitest.nopack.config.ts` (`define: false`, include `src/**/*.nopack.test.ts`, and it copies `env: { TZ: 'America/Toronto' }` and `maxWorkers: 2` from the root config), root `exclude: [...configDefaults.exclude, '**/*.nopack.test.ts']` (a custom `exclude` replaces the defaults, so spread them; the root include stays `src/**/*.test.ts`, `api/src/**/*.test.ts`, `mods/**/*.test.ts`), the first `*.nopack.test.ts` (the nopack run fails with "No test files found" otherwise), `package.json` `test` = `vitest run && vitest run -c vitest.nopack.config.ts`, `tsconfig.json` include `mods`, SDK `vite.config.ts` `define: false`. Red-first tests: under `tsx` with no define `DEVPACK` is false and does not throw; under vitest it is true; under the nopack project false.
- [ ] **S1.2 Types others compile against.** The three optional `adapter.ts` types (`PlayerSave.research`, `PlayerSave.treasure`, `WorldSave.mods`), so S23 and S4 compile alone in their worktrees. **Recipe types (absorbs the old S3.1).** `Recipe.tab: string`, `output` gains `research`, `requires?`, export `one`/`ore`, `CraftTabDef`. Existing recipe tests stay green unchanged.
- [ ] **S1.3 Types, `definePack`, registry, merge.** Per §3.1/§3.2. `registry.ts` does not import `blocks.data`; `definePack` reads no `BLOCKS` values; `blocks.data.ts` merges `ACTIVE_PACKS`. `BlockDef` gains `variantOf`, `variant`. Tests: 8+2+1 rows at exact ids; variants copy hardness/light/sound/label; `BLOCK_BY_NAME[name]` is the first id; names unique.
- [ ] **S1.4 Test pack `mods/_test`** (folder `_test`, `PackDef.name` `probe`, ids 65000–65099, tiles `probe_*`): facing `probe_shooter`; empty-only `probe_mine`; plain `itemOnly` `probe_ingredient`; research `probe_research` (tier 1); recipe for `probe_shooter` with `requires` that **uses `probe_ingredient` as an input** (and a core cheap block, e.g. `dirt`, so the e2e can mine it); tabs `research` and `defence`; `trackedBlocks`; `usesTreasure: true`; `rules()` that records its calls **and gives 8 `probe_ingredient` when `onCraft` reports the research** (so the e2e can craft the shooter); textured PNG `source`s; every `definePack` call `/* @__PURE__ */`. `mods/README.md` with this pack as the worked example, including `facingTiles`, `emptyOnlyTiles`, `plainTile` (in `src/mods/tiles.ts`, signatures in spec §3.3) and which name is the key (`PackDef.name`).
- [ ] **S1.5 Ids tooling.** `gen-mod-ids` append-only (writes `ids.json` + `ids.lock.json`); unit tests: entries match the lock, rewriting an id goes red; `check-mod-ids --base staging` fails closed on a missing base copy (fixture tests).
- [ ] **S1.6 Pack check** (`check.ts`): every rule of §3.4 incl. the `<pack>_` tile prefix, one failing fixture each; also run it over `ACTIVE_PACKS`.
- [ ] **S1.7 Tiles and atlas.** Merge pack `derivedTextures` into `DERIVED_TEXTURES`; `rotatedIcon` in `tiles.ts`; top arrows N→PNG bottom, E→right, S→top, W→left with a pixel-direction test per facing; `buildUvTable` placeholder for a dev pack's block only (+ a test that a **shipped** pack's missing tile still throws); `build-atlas --devpack` (sets `globalThis.__MC_DEVPACK__` before a dynamic import); change `atlas-derive.test.ts` (two tests) and `uv-table.test.ts` (reference formula) to skip dev-pack blocks, each with a sibling test that a shipped pack's missing tile still fails; a test that `build-atlas --devpack` into a temp dir holds every probe tile; the test pack's sources pass the `texture-derived`/`texture-alpha` tests.
- [ ] **S1.8 Catalog and SDK.** `gen-server-catalog.ts`: core-only max **and a real `--check [--file <path>]` mode** (compute, compare with `catalog_gen.go` or the given file, exit 1 on a difference, never write; the red test edits a temp copy); `catalog-gen.test.ts` core-only; a subprocess test that `--check` goes red when a pack id is added to the core rows or the Go file is edited; a test that fails if any pack id ≤ `CatalogMax`. `guard-plugin.ts` allows `src/mods` and `mods` (+ allow-list test); SDK import smoke test with no define; `npm run test:bot` green.
- [ ] **S1.9 Scripts.** `check-dist.ts` (scans `dist/` and the SDK `dist` for test-pack names; also run it against a flag-**on** build into a temp `--outDir` (never `dist/`) in a test to prove it can go red); `package.json`: `dev:devpack` (= `MC_DEVPACK=test tsx scripts/build-atlas.ts --devpack && MC_DEVPACK=test VITE_MINICRAFT_API_URL= VITE_MINICRAFT_MP_URL= VITE_MINICRAFT_MP_TOKEN= vite`), `gen-mod-ids`.
- [ ] **S1.10 No-pack parity (nopack project).** `blocks.nopack.test.ts` etc.: assertions against `nopack.golden.json` for what exists after S1 (`BLOCKS.length` 1010, recipes, tabs, counted sets, rows, controls rows, bindings, atlas hashes, no `console` output at import). **Each later slice adds its own `<area>.nopack.test.ts`**; none edits another's file.
- [ ] **S1.11 Pins.** `blocks.extra.test.ts:12-13,33` (core length vs core + test pack), `texture-sources.test.ts:13` stays 459.
- [ ] **S1.12 Gate + commit** `feat(mods): pack format, registry, ids tooling, dev flag, test pack (S1)`.

**Acceptance:** wave gate green; `dist/` has no `probe`; flag off ⇒ `BLOCKS.length === 1010`.

### Slice S23: craft, inventory, variants, research, player (W2, own worktree `../mobs-s23`)

One agent, two commits in order: **S23a** (S23.1–S23.4: variants, base items, placement, rows) then **S23b** (S23.5–S23.9: research, cards, tabs, counted sets, `Inventory.setPacks`). S23b's placement test needs S23a.

- [ ] **S23.1** `variants.ts` functions; table test for `facingFromYaw` over `nz/px/pz/nx` and wrap-around yaws; `nextFacingId` cases (full/empty/empty-only/non-variant).
- [ ] **S23.2 One base-item rule (§4).** Route every id→item conversion through `itemNameOf`/`baseIdOf`: `nameOf`/`onRemoved` incl. `rose`, `craft-apply.ts:18`, `craft-model.ts:157,171`, hotbar badges, `block-sounds.ts:32`, `resolveHotbar` (variant → base on load). Test **(Review Focus 2)**: must-mine world, **full hotbar**, mine each of the 8 variants; assert inventory key, `rose`, the hotbar contents (base id, held block untouched); the test is shown red with only `nameOf` changed.
- [ ] **S23.3 Place.** `tryPlace(…, yaw?)` places `variantId(base, facingFromYaw(yaw), false)`; shift-replace too; `itemOnly` refused; `main.ts` passes `cam.yaw`. Tests: four yaws → four ids; count spent on the base name; a real-mesher assertion of which face (`nz/px/pz/nx`) carries the front tile.
- [ ] **S23.4 Inventory rows.** Skip `variantOf`, `itemOnly`, and blocks of packs off in this world (`isPackOn(name)` argument; S8 supplies it; default: all packs on); update `inventory-rows.test.ts:27`.
- [ ] **S23.5 Research core.** `canCraft`/`craft` (owned, short, locked; research never touches inventory/hotbar); `Player.research: Set<string>` **and `Player.treasure: {x,y,z}|null|undefined`**; `resolvePlayerExtras`/`playerSave`/`PlayerExtras` carry `research` (strings, de-duplicated, ≤ 512, each ≤ 64) and `treasure` (validated xyz ints or null, else undefined); unknown ids survive load → save; `researchLevel`.
- [ ] **S23.6 Cards and tabs.** `craftCards` state `locked` (lock + picture of the first unmet research, no bars, no text); tabs = core + packs on in this world via `packTabs` (`CraftTab` becomes `string` in `stepDots`, `craftTabViews`, `CRAFT_TABS` and the DOM); empty tabs hidden; a tab with more cards scrolls (**no paging is built**; the 10-card cap applies to core tabs); **`Inventory.setPacks(blocks, recipes, tabs)`** re-renders rows and tab buttons, resets the dots and falls back to the first tab when the active one disappears (test: switch the pack off while its tab is active); tapping a locked card jumps to the Research tab and highlights the needed card; the new-available dot rule pinned; update `craft-model.test.ts:140-156`, `recipes.data.test.ts:57-67`, `crafting-docs.test.ts`.
- [ ] **S23.7 `applyCraft` research outcome** (`playCraft`, toast "You learned <label>!", check mark); `main.ts` handles it.
- [ ] **S23.8 Counted and crafted-only (§5).** `COUNTED`/`CRAFTED_ONLY` from compiled packs; `itemOnly` counted, never placed, and `give` ignores `hotbar` for them (later, S6); tests: `probe_shooter` costs a count; switching the pack off in the world does not make it free; `probe_ingredient` cannot be placed.
- [ ] **S23.9 No-pack parity.** Extend `*.nopack.test.ts`; in-process: with the test pack compiled but **off** in the world, rows/tabs/recipes/badges/sounds equal the golden values.
- [ ] **S23.10 Gate (in the slice worktree) + commit** `feat(mods): facing variants, base items, research, crafting hooks (S23)`.

### Slice S4: saves, API, dual store (W2, own worktree `../mobs-s4`)

- [ ] **S4.1** (The three `adapter.ts` types are S1's.) Vectors: add `storage-size.vectors.json` cases (the five byte cases and the key-pattern cases) and a root test that runs them against `storage-size.ts` (S1 provides the module).
- [ ] **S4.2 Client persistence (omit rule).** `localStorage.ts` meta, `cloud.ts` wire/decode/body, `autosave.ts` snapshot + optional last constructor parameter `getMods?`, `dual.ts` compare/fill. Tests per field: round trip; old save (undefined); `treasure: null` never omitted; **(Review Focus 5)** last-pack-off and mined-back-treasure saves **replace** stored values; an old-client stripped copy is refilled from the cloud; **a world that never had a pack writes a byte-identical meta record, cloud body and autosave snapshot** (no key, not even null).
- [ ] **S4.3 API.** `schema.ts`: `mods` in `baseShape`; `player.research`/`treasure`; name/key patterns, `enabled` ≤ 32, `storage` ≤ 32 packs, byte refine. `handlers.ts`: widen `WireBase`/`StoredWorld`; `keepStoredExtras` validates (`safeParse`) and keeps `mods`, `research`, `treasure`; `/health` adds `modsField: 1`. The API test reads vectors with `new URL('../../src/mods/storage-size.vectors.json', import.meta.url)`; the key regex lives in both places and the vectors cover it. `deploy.sh`: add the `modsField` grep line only; test = `bash -n deploy.sh` plus a grep for `modsField` (never run the script). Update `schema.test.ts:95-155`, `handlers.test.ts:229,295-320` and the health pins `:190,:436`. Cases: both routes keep `mods`; other unknown keys still rejected; exactly 65536 bytes → 200; `'é'×40000` → 400; `cd api && npx tsc --noEmit` clean.
- [ ] **S4.4 Docs** `docs/persistence.md` (fields, guard rows, release order API first, old-client behaviour, the 400 retry loop note).
- [ ] **S4.5 Gate + commit** `feat(mods): save fields, API shape, guard, health (S4)`. **Do not deploy.**

### Slice S5: write path, funnel, tracked index (W2, own worktree `../mobs-s5`)

- [ ] **S5.1 World listeners.** `editListeners`/`editKind`; fire after the write in `setBlock` **and** `setBlockFlow`; the old id is read and the event built **only when a listener exists** (**Review Focus 4**: test asserts no extra `getBlock`/allocation without a listener; `scripts/funnel-bench.ts` before/after within the limits of gate 7); no kind → not fired; `withKind` restores the previous kind; `onLocalWrite` unchanged (existing tests green).
- [ ] **S5.2 Kind labels.** try/finally via `withKind` at: `updateMining` (`mine`), `removeBlocks` (third parameter, default `blast`; `mine` for area tools), `placeBlocks` (`blast`), `placeBlock` (`place`), `replaceBlock` (`replace`), liquid scheduler (`world` **only when the new id is neither liquid nor air**; all other scheduler writes unlabelled). A `GameLoop`-level test per site (a loop that mislabels one goes red).
- [ ] **S5.3 `edit-queue.ts`.** Capped at 4096 then one `{kind:'overflow'}`, drained at the next tick, shared by both hosts. Test the cap with a 5000-cell blast (**Review Focus 4**).
- [ ] **S5.4 `setCell`/`setCells`/`beginModTick`.** Per §7.3: `getChunk` check (never generates), clear block effects, cancel `mining` on the mine target, `batchCell`/`routeBatch` with an `anchorLane` flag so the anchor chunk is queued on the **bulk** lane, `editGuard` honoured, refusals (1009 as old **or** new id, bedrock, outside the world, solid in a player via `nearImageX`), lamp light registered, no `applyRemoved`/`onPlaced`, kind `mod`, `onWorldMutated` called; caps 512 per call and 2048 per tick (`beginModTick` resets the counter). Tests: a cell at a chunk edge queues both chunks (anchor bulk, neighbour bulk, edit lane empty); no mining dupe; each refusal; a mod write marks the autosave dirty.
- [ ] **S5.5 Tracked index.** Keyed by row; **not built, and no listener registered, while no pack is enabled in the world**; built on first enable from `world.modifiedChunks()` (and rebuilt on later enables); after `applySave` for worlds that load with packs on; updated synchronously from the listener; add/remove delivered through the queue. Uses only `BlockDef.variantOf` (S1 data), not `variants.ts`. Tests: a reloaded world lists its defences; rotate is not add/remove; TNT removal is `removed`; a variant change keeps the position; nothing is built with no pack.
- [ ] **S5.6 Gate + commit** `feat(mods): edit funnel, mod write path, tracked index (S5)`.

### W2 merge (orchestrator)

Merge `mobs-s4`, `mobs-s5`, `mobs-s23` into `mobs` in that order; run the wave gate (with `perf:bench` before/after); fix integration breaks in `mobs` (record them in the wave log); remove the three worktrees.

### Slice S5b: R key (W3, step 1, in `mobs`)

- [ ] **S5b.1** `rotate` action in `keybindings.data.ts` + `LETTER_ACTIONS`; `controls.data.ts` row **shown only when `hasFacingBlocks()`**, and the key ignored otherwise; pure `rotateKeyAction(event, state)` in `input-gate.ts` (ignores `e.repeat`, the colour picker, frozen, and any Ctrl/Meta/Alt combination, never `preventDefault`); `loop.rotateAimed()` (kind `rotate`, `world.setBlock` + `markChunkDirtyAround`, cancels `mining` on the aimed cell, stone-place sound, only `variant.facing !== null`); `main.ts` wires it; first facing placement per world toasts "Press R to turn it."
- [ ] **S5b.2 Tests** (red first): N→E→S→W→N keeping `empty`, id asserted **after each press**; no-ops (empty-only, plain, nothing aimed) silent; `e.repeat`/picker/Ctrl+R ignored and not prevented; a saved binding already on KeyR is kept; the Options screen and controls screen hide `rotate` with no facing block (`visibleActions`); rebinding another action to KeyR works without error; every other binding and the controls rows equal the golden; mining-in-progress cancelled; **(Review Focus 3)** a cell at a chunk edge remeshes both chunks without a sync stall; the `rotate` kind reaches a listener; no-pack: controls rows equal the golden (no "rotate").
- [ ] **S5b.3 Gate + commit** `feat(mods): the R key (S5b)`.

### Slice S6: hosts and the shared API suite (W3, step 2, in `mobs`)

- [ ] **S6.1 `api.ts`**: the `ModApi` object over `HostDeps` for every §7.2 member except treasure (S7): reads (`block` via the non-generating read, `isLoaded`, `isSolid`, `surfaceY` by scanning, `blockInfo`, `name`, `idOf`, `height`, `dx`, `canonX`), variants, writes (`loop.setCell(s)`), `tracked()`, players, `count`, `aim` (via `loop.aimedCell()`), `researchLevel`, `hasResearch`, `give` (maps variants to base; ignores `hotbar` for `itemOnly`), HUD, toast with `merge`, storage (`validStorageKey` throws `TypeError`, cap returns `false`, marks dirty only on a change), `now`, `random`.
- [ ] **S6.2 Browser host (§7.4).** Float-ms accumulator (`acc >= 100 - 1e-6`, ≤ 5 per call), one live storage store via `getMods`, error isolation (disabled after 5 in a row + the mod's HUD line), `stats.lastTickMs`, F3 line only when a pack is active, `setPackEnabled`, `dispose` clears HUD/toasts, `onJoin` once for `me()` (the solo name comes from `HostDeps.playerName`), `notifyCraft(playerId, recipeId, kind)` on `ModHost` called by `main.ts` after `applyCraft`, event queue drain at tick start. Registers nothing and builds nothing while no pack is enabled.
- [ ] **S6.3 Wiring.** `GameLoop.simulate()` calls `host.step(dt)` after liquids/TNT; `main.ts` creates the host from `activePackNames(save, isMultiplayer)`, passes `getMods` to `AutoSave`, supplies `HostDeps` (`give` wraps inventory + `syncHotbar` + `markDirty`). **GameLoop-level test** through `tickBody`: ticks unpaused, none paused, none with the inventory open; and the host is not created for multiplayer (A2 test with a pack on in the save).
- [ ] **S6.4 HUD/toasts.** `mod-hud.ts` (line + bar per mod, DOM written on change only); `toasts.ts` kind `mod` with merge keys (+N), ≤ 3 on screen.
- [ ] **S6.5 Fake host + `api-suite.ts`** (shared queue/kind module) with every case of §7.6 on both hosts, including the cadence test fed float frames of `1000/hz` ms for 30/60/75/120/144/165 Hz — **exactly 1000 ticks over 100 s** — and ≤ 1 tick per frame at dt = 100 ms; `docs/mods.md` Mod API section, including **how to add a verb** (four places change together: `HostDeps`, `ModApi`, the fake host, the shared suite).
- [ ] **S6.6 Gate (+ `perf:bench`) + commit** `feat(mods): Mod API v1, browser and fake hosts, shared suite (S6)`.

### Slice S7: solo treasure (W3, step 3, in `mobs`)

- [ ] **S7.1 Grant (§8)** at load and at switch-on: `player.treasure = null` **always** when undefined and a `usesTreasure` pack is on; the block goes to the inventory only if none is held, on the first **empty** hotbar slot, else the bag message built from the live inventory binding; never overwrites the held block.
- [ ] **S7.2 Place and mine back:** `kingdomRefuses` lets 1009 through in solo when `player.treasure !== undefined`; direct hooks in `placeBlock`, `replaceBlock` and `updateMining` (solo only; **not** the host listener, which does not exist with the pack off) set/clear `player.treasure`; test: pack on, place, pack off, mine back, pack on → `treasure()` is correct; toasts per §8, with the neutral line when no `usesTreasure` pack is on.
- [ ] **S7.3 `treasure(playerId)` and `loseTreasure(playerId, cells)`** in the host/API: ≤ 4096 cells, writes only the given cells to air (bypassing the 1009 refusal for the treasure cell only), returns the block to the inventory, sets `player.treasure = null`, toast. Tests: grant once at load and at switch-on; null set even when the inventory already holds one; no second grant after reload; full hotbar keeps the held block; the bag message follows a rebound inventory key; place saves the position; shift-replace and a mod edit clear it; mine back clears it; `treasure: null` survives save → load; pack off keeps it placeable; multiplayer unchanged (kingdoms tests green); `loseTreasure` writes only its cells.
- [ ] **S7.4** Amend comments in `crafting.data.ts`, `blocks.extra.data.ts` (owned by S23/S1: do it as a comment-only edit now that W2 is merged) and `docs/kingdoms.md` R1.
- [ ] **S7.5 Gate + commit** `feat(mods): the solo treasure (S7)`.

### Slice S8: Mods panel (W4, in `mobs`)

- [ ] **S8.1** `mods-panel.ts` + Esc-menu entry (hidden when `ACTIVE_PACKS` is empty): a switch per pack (picture, label, blurb), the persistent treasure line, "Your blocks stay. Monsters stop. Turn it on again any time."; "Not in this version" for absent packs.
- [ ] **S8.2 A14 gate:** with a cloud URL set, fetch `/health` (`cache:'no-store'`): `modsField:1` → allow; network failure/CORS → allow; any answer that is not JSON with `modsField:1` (HTML 200, 5xx, 4xx) → greyed "Not ready yet"; switching **off** never gated. Pure function + tests for each outcome.
- [ ] **S8.3 Wiring:** switch on/off calls `host.setPackEnabled`, rebuilds recipes/tabs/rows (`isPackOn`), builds the tracked index on first enable, grants the treasure on switch-on, updates `getMods`.
- [ ] **S8.4 Review Focus 1:** load a save whose `enabled` names a pack the build lacks, and one with block id **65500**: nothing throws, name kept and greyed. No-pack parity: the pure `pauseMenuItems(hasPacks)` (introduced here, used by `pause-menu.ts`) equals the Playwright-captured golden (no "Mods") with `ACTIVE_PACKS` empty.
- [ ] **S8.5 Gate + commit** `feat(mods): Mods panel and the pack gate (S8)`.

### Slice S9: bots, e2e, docs, final verification (W5, in `mobs`)

- [ ] **S9.1 Bots/SDK:** `blockNames(catalogMax?)` (default the core max; hides variants and `itemOnly`; no ids above); exported `CRAFTED_ONLY` follows; update `bot-world.test.ts:241`; a root-vitest test for variant hiding (the SDK suites run without the test pack); `npm run test:bot` and `npm run bots:test` green.
- [ ] **S9.2 E2E** `scripts/mods-e2e.ts` per `mp-e2e.ts`: its own Vite on a free port (not 5173/5174/5175) with `--strictPort`, kill by that port only, a required scratch dir, abort every non-localhost request and fail on one, blank `VITE_MINICRAFT_API_URL`, `VITE_MINICRAFT_MP_URL`, `VITE_MINICRAFT_MP_TOKEN`, build the devpack atlas first, stub `/health` with `{modsField:1}` if a URL is set, headless. Flow: switch the pack on, mine cheap core blocks (e.g. dirt) for the ingredients, craft research, craft the facing block, place it, press R four times asserting the id after each press, mine it, reload and see research, pack and block intact.
- [ ] **S9.3 Docs:** `docs/mods.md` complete, `mods/README.md` final, `docs/crafting.md` (new tab titles), `CLAUDE.md` (automation exception "except mod defence blocks"; Extensibility lists pack id ranges).
- [ ] **S9.4 Final verification (superpowers:verification-before-completion):** every gate fresh; the mutation list of all red-on-broken tests with results; the no-pack golden run; `git status` clean; a summary of done / not done; nothing deployed.
- [ ] **S9.5 Commit** `feat(mods): bots, e2e, docs (S9)`.

## Self-review

- **Spec coverage:** §3 → S1; §4 → S23, S5b; §5 → S1.2, S23; §6 → S4 (+S23.5 for Player fields); §7 → S5, S6, S7.3; §8 → S7; §9 → S8; §10 tests are inside the slices (no-pack set in W0/S1/S23/S4/S5b/S8); §11 files are in the ownership table; §12 risks have notes or tests.
- **Gate-2 findings:** tick formula (S6.2/S6.5), `@__PURE__` and dist scan (S1.4/S1.9), recipe types in S1 (S1.2), S2+S3 merged into S23, `main.ts` owners per wave, `Player.treasure` in S23.5, `loseTreasure` in S7.3, `HostDeps` defined, `--check` mode (S1.8), atlas tests (S1.7), fresh-tree gates and baselines, no maxmind exception, `mods` in includes (S1.1), R hidden without facing blocks (S5b.1), no-pack golden (W0/S1.10), zero-cost funnel and bench (S5.1), tracked index only with a pack (S5.5), bag message live key (S7.1), sounds named, one worktree per parallel slice.
- **Placeholders:** none; "per §x" points at exact spec text.
- **Type consistency:** `EditKind` defined once in `world.ts` and re-exported by `src/mods/types.ts`; `nextFacingId` is the one name used by S5b; `HostDeps` and `ModHost` are used by S6, S7, S8.
