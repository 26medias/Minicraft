# Packs

A pack is a folder `mods/<folder>/` that adds blocks, code-drawn tiles, recipes, research, craft tabs and rules code to
the game. The engine merges every compiled pack into `BLOCKS` and runs the rules of every shipped pack at a fixed step.
There is no switch: a pack is enabled when it is in the shipped list (`src/mods/shipped.ts`), which is the one place to enable, disable or upgrade a mod (2026-10-12). The design is in `docs/superpowers/specs/2026-10-09-mod-system-design.md` (section 3 is the pack
format); this file is the how-to, with the test pack as the worked example.

The test pack, `mods/_test/`, exists only when the dev flag is on (`npm run dev:devpack`, and every root vitest run).
It never ships. The one real pack is `mods/siege/` (Treasure Siege, `docs/siege.md`): it ships, on for every player.

**Warning:** `npm run dev:devpack` overwrites `public/atlas.png` and `public/atlas.json` with the atlas that holds the test pack's tiles
(136 core tiles move). `npm run build-atlas`, or any `npm run build` (its `prebuild` rebuilds it), puts the normal atlas back. Never upload
`public/atlas.*` from a dev run.

## Layout

```
mods/<folder>/
  pack.ts          export default of ONE pure call; rows only, no ids typed by hand
  ids.json         block name -> first id, append-only, written by `npm run gen-mod-ids`
  ids.lock.json    the same entries, written by the generator only; a unit test compares the two
  rules/           TypeScript on the Mod API only (src/mods/types)
```

`PackDef` has two more optional members. `trackedBlocks` lists base names of rows the engine indexes, so `api.tracked()` can
list every placed block of them. `usesTreasure: true` says the pack uses the treasure block: in single player the engine
gives the player one treasure block when the pack is on (spec section 8).

Which name is the key? `PackDef.name`. It is the key for saves (`mods.enabled`), for the pack's storage, and the
prefix of every tile (`probe_...`). The folder name is only where the files live (`_test` holds the pack named `probe`).

Id ranges: core is 0-1099; shipped packs use 1100-64999; dev packs use 65000-65099. `CatalogMax` stays the highest core
id (1009), so a pack id is never at or below it.

## The pack file

`mods/_test/pack.ts` is the example. Four rules:

1. **Import only** `src/mods/types`, `src/mods/tiles`, files of your own folder, and `ids.json`. Import `src/data/*` as
   **types only** (`import type`). A value import of `blocks.data` or `atlas-derive` makes a cycle through the registry.
2. **Build the pack inside one function** and export a pure call of it:

   ```ts
   function buildPack() {
   	const shooter = facingTiles('probe_shooter', 'iron_block', [0x60, 0x90, 0xe0], ICON);
   	return /* @__PURE__ */ definePack({ name: 'probe', ... });
   }
   export default /* @__PURE__ */ buildPack();
   ```

   Why: the bundler (Rollup) keeps any top-level statement it cannot prove harmless, and reading a property of a call's
   result (`shooter.tiles`) or spreading it counts. A pure call with no arguments is dropped, body and all, when nothing
   uses the pack. Without the function, the test pack (or an unused pack) ships inside the production bundle.
   `npx tsx scripts/check-dist.ts` fails if a production build holds a test-pack name.
3. **Every `definePack(...)` call is `/* @__PURE__ */ definePack(...)`.** `definePack` checks the shape, fills defaults
   (`craftedOnly: true`, `itemOnly: false`) and freezes. It reads no `BLOCKS` value.
4. **No ids in the rows.** `ids` is the pack's own `ids.json`, imported in `pack.ts` and nowhere else.

### Blocks

A block row has one of three forms:

| form | ids | tiles |
|---|---|---|
| `plain` | 1 | `{ all }` |
| `empty-only` | 2 (full, empty) | `{ front, side, top, frontEmpty, sideEmpty, topEmpty }` |
| `facing` | 8 (4 facings x full/empty) | the same, but `top` and `topEmpty` hold four names (N, E, S, W) |

The first id of a row is the item: it keeps the row's name and is the only id the inventory, the hotbar, recipes and
saved hotbars know. A facing id is `base + facing + 4 * empty` (facing 0..3 = N, E, S, W). The other ids are named
`<name>__e`, `__s`, `__w`, `<name>__n_empty`, `__e_empty`, `__s_empty`, `__w_empty` (empty-only: `<name>__empty`).
The front tile sits on the face the block looks toward (N on `nz`, E on `px`, S on `pz`, W on `nx`).

`craftedOnly` (default true): needs a count to place, so some recipe must make it. `itemOnly`: an inventory item that is
never placed (a mob drop); it must be a `plain` row. Words in `label` are what the child sees; keep them plain.

### Tiles

Every tile is a `DerivedTexture` row: one real PNG `source` from `src/assets/blocks`, a tint, and an optional 8 x 7
picture drawn over it. Never edit a PNG by hand; never use a source that is itself a derived tile. Every tile name
starts with `<pack>_` and is not a core tile name.

Helpers in `src/mods/tiles.ts` build the names and the rows:

```ts
facingTiles(prefix, source, tint, icon):    { tiles: FacingTiles; rows: Record<string, DerivedTexture> }  // 12 tiles
emptyOnlyTiles(prefix, source, tint, icon): { tiles: EmptyOnlyTiles; rows: ... }                         // 6 tiles
plainTile(name, source, tint, icon?):       { tiles: PlainTiles; rows: ... }                              // 1 tile
rotatedIcon(icon, quarterTurns): string[]   // clockwise
```

`icon` is the front picture (7 rows of 8 cells, `#` = drawn). The top arrows and the grey "empty" look (a grey tint and a
mark, so colour is not the only sign) are built in. The top face's PNG up is south and PNG left is west, so facing N
draws the arrow toward the PNG bottom, E toward the right, S toward the top, W toward the left.

The atlas holds 1024 tiles and the core uses about 480. The pack check prints the margin. **Adding tiles moves every
tile**: a change to the atlas needs the atlas re-upload at deploy.

### Research, recipes and tabs

A `ResearchDef` is written once; the engine turns it into a recipe on the tab `<pack>:research`. A pack that has
research must declare a tab with the local id `research`. A recipe's `tab` is a LOCAL id (`defence`); the engine names
it `<pack>:defence`. A recipe input is a counted core block or a block of this pack. `requires` lists research ids of
this pack. Recipe and research ids are unique across the whole game.

### Rules

`rules: () => ModRules` returns `{ init(api) { return { tick, onBlockEdit, onTracked, onCraft, onJoin, onLeave, dispose } } }`.
The Mod API is typed in `src/mods/types.ts`. Its members, the events and the hosts are in `docs/mods.md`. The test pack's rules
record every call they get (`probeCalls`) and give 8 `probe_ingredient` when `probe_research` is learned, so an end-to-end
run can then craft the shooter.

## Adding a shipped pack

1. Make `mods/<folder>/pack.ts` (and `rules/`) like the test pack. Use an `idRange` inside 1100-64999. Never use the dev range.
2. Make `ids.json` and `ids.lock.json` first, both holding just `{}`. `pack.ts` imports `ids.json`, and the generator imports `pack.ts`,
   so without the two files the generator stops with ERR_MODULE_NOT_FOUND. Then `npm run gen-mod-ids` writes both. Commit both.
   Never edit them by hand. Before a pack's first release you may reset both to `{}` and generate them again (the siege did this to
   drop the ids of its stub); after the first release the files only grow.
3. Import the pack in `src/mods/shipped.ts` and add it to `SHIPPED_ALL`. (While it is not ready, add it to `src/mods/pending.ts` instead: it is then compiled under the dev flag only.)
4. `npm test` must pass. It runs three projects: root (test pack on), nopack (shipped list aliased away: the golden must stay UNCHANGED) and shipped (the packs
   that ship, on: the core Craft tabs, recipes and rows are still the golden ones, then the pack's). The Esc menu has no entry for a pack.
   A pack with test codes lists them in `PackDef.codes` (folded keys); in multiplayer the browser sends only those to the host.
   `npm run build` then runs `check-dist`, which wants every tile of a shipped pack in `dist/atlas.json` and its label in the bundles.
5. Build the atlas and re-upload it at deploy: a pack adds tiles, and adding tiles moves every tile. See `docs/mods.md`.

## Commands

```
npm run gen-mod-ids                     append the ids of new rows (never edits or removes an entry)
npx tsx scripts/check-mod-ids.ts --base staging
                                        ids.json and the lock against the merge base; fails closed
npm run dev:devpack                     build the atlas with the test pack's tiles, then start Vite with the flag on
npx tsx scripts/check-dist.ts           a production build (and packages/minicraft-bot/dist) must hold no test-pack or pending-pack name, and every shipped pack's tiles and label
npm test                                root vitest (test pack on), the nopack project (no shipped pack) and the shipped project (flag off)
npm run capture:golden                  re-capture nopack.golden.json (sets MC_NO_SHIPPED=1; refuses unless the catalog is the 1010-block core)
npm run e2e:siege                       the siege end to end, three runs (MODS_E2E_SCRATCH=<dir>)
```

The pack check (`src/mods/check.ts`) runs in the unit tests over every compiled pack: ranges, ids, names, tiles, recipes,
research, tabs, tracked blocks and the atlas budget.
