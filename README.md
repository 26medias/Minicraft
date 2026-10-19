# Minicraft

A deliberately minimal, kid-friendly Minecraft-style voxel sandbox for the browser. Built for Noah (7 years old) who loves Minecraft but doesn't need the mobs, combat, survival, or menus — just mining and building.

## What this is

Minicraft is a single-player, creative-only voxel sandbox. The whole point is what it *doesn't* do. There are no enemies, no health, no hunger, no day/night mechanics, no networking, no crafting tables, no mods. The entire loop is: walk around, mine blocks, place blocks. The game ships as a static web bundle.

Current catalog: 19 hand-written blocks (grass, dirt, stone, cobblestone, sand, oak planks, oak log, glass, 6 wool colors, TNT, lamp, water, lava) plus about 350 solid-cube blocks from Minecraft 1.21.6, picked from an I-key inventory (whole cubes only — no stairs, slabs, doors or flowers). Gameplay toys on top of place/mine: TNT with chain-reaction explosions, coloured lamps that emit point-light illumination, and water/lava with simple block-by-block flow, and a sponge that soaks them back up. New worlds (generator v3) have mountains and overhangs, eight biomes with their own trees, three kinds of caves plus ravines, ore veins in vanilla-style depth bands, geodes, a lava sea, and a hill-with-a-view spawn — all deterministic from the seed.

## Tech Stack

- **Language:** TypeScript (strict).
- **Build:** [Vite](https://vitejs.dev/) → static bundle.
- **Rendering:** [Three.js](https://threejs.org/) on WebGL2. One opaque mesh + one liquid mesh per chunk, shared atlas material. No shadow map — all illumination is baked into per-vertex colors from a voxel light propagation pass.
- **Lighting:** per-voxel skyLight + RGB blockLight, packed into a 16-bit nibble-array per chunk; BFS flood-fill with filter-based attenuation; smooth per-vertex interpolation with classic ambient occlusion.
- **PRNG:** [`alea`](https://github.com/davidbau/seedrandom) (seeded, deterministic).
- **Noise:** [`simplex-noise`](https://github.com/jwagnerr/simplex-noise.js).
- **Persistence:** `localStorage` via a narrow `PersistenceAdapter` interface (Phase 2 will swap to a remote backend without touching callers). Chunks are RLE + deflate + base64 encoded.
- **Compression:** [`pako`](https://github.com/nodeca/pako).
- **Physics:** hand-rolled swept-AABB voxel collision with sub-stepping — no physics library.
- **Textures:** CC BY-SA 4.0 texture packs (Pixel Perfection CE, REFI, Bauniclonia, Mineclonia; see `CREDITS.md`), imported by `npm run import-textures` and atlased at build time via [`sharp`](https://sharp.pixelplumbing.com/). Grey grass and leaf masks are tinted in the build step.
- **Tests:** [Vitest](https://vitest.dev/) — unit tests covering the mesher, physics, world generation determinism, block catalog, player state (including fly + swim mode), TNT detonation, the play-time timer, the light registry, voxel lighting propagation (sky + RGB block light, incremental updates, AO), and the liquid scheduler (fall rule, sideways spread, frontier decay, sponge absorption), and persistence (v1/v2 formats, cloud + dual adapters, autosave failure handling, and the worlds API).
- **Lint / format:** ESLint + Prettier.

## Prerequisites

- Node 20+ (LTS).
- A Chromium-based browser for playtesting (the game targets desktop Chrome on WebGL2). Firefox and Safari are untested.

## Install

```bash
git clone <repo-url>
cd Minicraft
npm install
```

## Run (dev server)

```bash
npm run dev
```

Opens a Vite dev server on `http://localhost:5173/` with HMR. Click the canvas to lock the pointer and start playing.

## Build (static production bundle)

```bash
npm run build
```

Produces `dist/` with the static files (HTML, JS, CSS, `atlas.png`, `atlas.json`). Serve with any static file host. For quick local preview:

```bash
npm run preview
```

The atlas is rebuilt automatically before each production build. If you add a block and want to regenerate the atlas without a full build, run:

```bash
npm run build-atlas
```

## Test

```bash
npm test         # vitest run (one-shot, CI-style)
npm run lint     # ESLint
```

## How to play

Click the canvas first to capture the mouse pointer.

### Movement
- **W / A / S / D** — walk (on ground) or fly/swim in the direction you're looking (in fly or swim mode).
- **Space** — jump. Works when grounded, and also while wading (feet in liquid, head above) to clear the shore.
- **F** — toggle fly mode.
- **=** / **-** — increase / decrease fly speed (5 tiers; 5 pips above the hotbar show current speed).
- **F3** — show or hide the performance overlay (fps, frame hitches, chunk counts, memory).

In fly or swim mode: pitch the camera up to ascend, down to descend — W moves in the full 3D look direction. Strafe stays horizontal. Space has no effect during fly/swim. Swim mode engages automatically when the eye is inside a liquid voxel; gravity resumes as soon as the head breaks the surface.

### Interaction
- **Left click (hold)** — mine the block in the crosshair. Each block has its own hardness; a progress ring around the crosshair shows the mine time. Mining a liquid block (hardness 0) is instant.
- **Right click** — place the currently selected block on the face you're aiming at. Placing a liquid mid-air lets it fall to the ground; placing it on a surface lets it spread.
- **Shift + Right click** — replace the block you're aiming at with the selected one (instead of building next to it).
- The face you're aiming at is highlighted when it's close enough to reach.
- **1..9** — select a hotbar slot directly.
- **Tab** / **Shift+Tab** — cycle through hotbar slots (not while the inventory's Blocks tab is open).
- **I** — open the inventory. On its Blocks tab the search box has the keyboard, so I types there and **Esc** clears it, then closes; see `docs/inventory.md`.
- **E** — ignite TNT in the crosshair. A pulsing red overlay appears during the fuse (~2.5s); other TNT caught in the blast chain-primes with a short delay for satisfying cascades. Mining a primed TNT before it blows cancels the fuse.
- **M** — open the map: the whole world, north up, filled in as you explore. Drag to move, scroll (or **+** / **-**) to zoom, **◎** to come back to you; friends show as their faces. **M** or **Esc** closes it; see `docs/map.md`.
- **V** — in multiplayer, talk to your friends (microphone on/off), once **Talk to friends** is on in the game menu; see `docs/voice.md`.
- **C** — open the light-color picker (20-tile pastel palette). If you're aimed at a lamp block when you press C, selecting a color recolors *that* lamp and sets the default for future placements. If you're not aimed at a lamp, the color becomes the default.

### Menu
- **Esc** — open the game menu: **Return to Game**, **Controls** (every key, read-only), **Audio**, **Graphics** (switch the small effects and clouds off, or halve the resolution, for a faster game), in multiplayer **Talk to friends** (voice on/off, off by default) and, while you stand in a friend's kingdom, **Leave this kingdom**, and **Quit to Menu** (saves, then back to the main menu). Solo play stops while it is open; in multiplayer your friend's world keeps going. The play timer keeps counting. With the I screen or the color picker open, Esc closes that instead.
- Back on the main menu you can create new worlds, continue existing ones, delete them, and remap keys via **Options**.

## Features

- **Deterministic world generation** from a seed (2D simplex heightmap, flattened to a 10-block amplitude around sea level — 120 in new worlds, 28 in worlds created before v3). Columns below sea level fill with water; their top block is sand. New worlds have an unbreakable bedrock floor at y = 0.
- **Bounded world:** 32×32 chunks (512×512 blocks), hard walls at the edges. Chunks are 16×256×16 in new worlds (16×64×16 in worlds created before v3).
- **Per-face texture atlas**, built offline and edge-replicated to avoid mipmap bleed.
- **Build-time texture tinting:** grass top and leaves get plains-biome green, water_still gets plains-biome blue. One line per tint in `scripts/build-atlas.ts`.
- **Voxel light propagation.** Per-voxel `skyLight` + RGB `blockLight`, packed into a 16-bit per-voxel nibble array. BFS flood-fill attenuates by each block's `lightFilter` value. Sunlight streams down open shafts unattenuated; lamps and lava seed coloured light outward. On every mine/place/TNT edit, an incremental update re-floods only the affected region. Caves go genuinely dark; overlapping lamps of different colours blend per-channel. See [`docs/lighting.md`](docs/lighting.md).
- **Smooth lighting + ambient occlusion.** Each vertex samples 4 surrounding voxels; corners next to solid neighbours darken (0.75, or 0.6 with a diagonal block) for the classic Minecraft corner-inset look.
- **Water and lava.** Both are placeable from the hotbar, both are translucent non-solid blocks. Water tints the world blue underneath it; lava emits an orange-red glow (level 12) and is slightly more opaque (lightFilter 3 vs water's 2). Flow rule: every 0.5s, each liquid voxel falls if the space below is air, otherwise spreads sideways to adjacent air. See [`docs/liquids.md`](docs/liquids.md).
- **Sponge.** Place a sponge next to water or lava and it soaks up everything connected within 7 blocks, then turns into a wet sponge. Mine it and the hole stays dry; place a fresh one to soak more. The middle of a big pool stays empty because water only creeps back 4 blocks from its edges.
- **Swim mode.** Engages automatically when the player's eye is inside a liquid voxel. Gravity is disabled; WASD moves in the full 3D look direction at 60% walk speed. Space is redundant while fully submerged but re-enables at the surface for a "jump out of the water" moment. See [`docs/movement.md`](docs/movement.md).
- **Cursor-directed flight.** Same 3D motion model as swim, at the fly-speed tier's multiplier. `=` / `-` step through 5 speed tiers.
- **Mining state machine:** hardness-driven duration, crosshair progress ring, cancels when you look away.
- **TNT** with 3-block-radius explosions, chain reactions (short delay between detonations), and a pulsing red "primed" overlay. Safe for the player — no damage, no knockback.
- **Lamp blocks** emit coloured light that propagates through the voxel light grid. Each lamp stores its own color; colors persist across save/reload.
- **Color picker** with 20 kid-friendly pastel colors (5×4 grid), keyboard-triggered, click-to-cancel backdrop.
- **Block inventory** (I): every solid-cube block from Minecraft 1.21.6 (~350), grouped; click to fill the selected hotbar slot. Whole cubes only — no stairs, slabs, doors, flowers. 9-slot hotbar saved per world. See [docs/inventory.md](docs/inventory.md).
- **Auto-save** every ~5s and on window blur / tab hide, to `localStorage`. Only modified chunks are persisted; untouched chunks regenerate from the seed. Lights are recomputed from blocks on load (not stored). Primed-TNT fuse state is intentionally not saved (resets to inert on reload).
- **Rebindable keys** via the in-game Options menu. Unknown / deprecated keybindings in old save files are silently dropped at load time so stale mappings can't shadow current actions.
- **Play time.** Free play: the kid picks how long before each game (10 min … No limit). A parent can press **Schedule** in Single Player or Multiplayer (behind a 4-digit PIN): pick the world (or let him choose), when it starts and for how long; the menu is then locked onto that one session — "Not yet · play at 7:00 AM", then "25 minutes left", then "All done! · your world is saved" — until a parent ends it (+15 min, Change and End schedule sit behind the PIN on the locked screen). Large `END IN 5 MINUTES` / `END IN 2 MINUTES` warnings. Only visible play counts. Forgot the PIN: `localStorage.removeItem('minicraft:v1:pin')` in the browser console on the game's tab. See [`docs/playtime.md`](docs/playtime.md).
- **Kingdoms** (multiplayer). Each player gets one Treasure Block, which cannot be crafted. Placing it claims the 31×31×31 area around it: only its owner can mine or place blocks there (friends and bots can walk through). It shows as a faint force field in the owner's colour and as "Kingdom of {name}" on the minimap and the M map. Kingdoms may touch but not overlap (the target turns red); mine your treasure to move your kingdom. See [`docs/kingdoms.md`](docs/kingdoms.md).
- **Earn every block** (must-mine worlds on worldgen 3 or newer). All 380 core blocks are counted: he mines a block or crafts it before he can place it, and 54 research cards unlock the recipes. A quest tracker suggests the next step. See `docs/earn-blocks.md`.

## Project layout

```
src/
  assets/blocks/          # CC BY-SA block PNGs + SOURCES.json (source for the atlas build)
  data/                   # pure-data modules — block catalog, keybindings, color palette
    blocks.base.data.ts   # hand-written base rows (ids 0-19, frozen)
    blocks.catalog.data.ts # generated Minecraft catalog (do not hand-edit)
    blocks.catalog.ids.json # frozen generated ids (never renumbered)
  engine/
    input/                # pointer-lock + DDA voxel raycast
    physics/              # swept-AABB voxel collision
    render/               # Three.js renderer, atlas loader, particle system, mining overlay, light registry
    world/                # chunk storage (blocks + lightmap), world generation, mesher, lighting BFS
  game/                   # player, actions, per-frame game loop, TNT detonation, liquid flow scheduler
  persistence/            # WorldSave shape, localStorage adapter, chunk codec, autosave, options
  ui/                     # HUD, main menu, options menu, color picker
scripts/
  build-atlas.ts          # offline atlas builder (sharp)
  gen-catalog.ts          # reads the Minecraft jar, emits the generated catalog
docs/
  specs.md                # architectural decisions (source of truth for tech stack)
  inventory.md            # block inventory, catalog regeneration, 16-bit ids
  lighting.md             # voxel light propagation algorithm + rendering
  liquids.md              # water/lava blocks + flow scheduler
  worldgen.md             # generator versions, v3 pipeline, determinism, instruments
  performance.md          # chunk streaming, worker, eviction, F3 overlay, benchmark
  movement.md             # walk / fly / swim state machine
  superpowers/            # per-feature design docs + plans
```

## Extensibility notes

- **Adding a block** is one row in `src/data/blocks.base.data.ts` (hand rows) or a regeneration via `npm run gen-catalog` (Minecraft blocks). The atlas builder and hotbar pick it up automatically. New fields `lightLevel` (0-15 emission) and `lightFilter` (0-15 attenuation) drive the lighting system; `liquid: 'none' | 'water' | 'lava'` flags liquids.
- **Adding a rebindable keybinding** is one entry in each of `Action`, `ACTIONS`, `ACTION_LABEL`, `DEFAULT_KEYBINDINGS` in `src/data/keybindings.data.ts`. The Options UI surfaces it without further changes.
- **Changing the color palette** is editing `src/data/light-palette.data.ts`.
- **Tinting a texture at build time** is one row in the `TEXTURE_TINTS` map in `scripts/build-atlas.ts`.

## Non-goals

Explicitly out of scope forever:

- Mobs, combat, health, hunger, damage.
- Multiplayer / networking gameplay.
- Survival pressure (day/night, weather, starvation).
- Redstone, command blocks, automation.
- Crafting table UI (crafting, if added, resolves directly from inventory).
- Mod loading / custom resource packs.
- Achievements, quests, progression systems (apart from the earn-every-block research and quests, `docs/earn-blocks.md`).
- Touch / iPad / Safari / Firefox support in Phase 1.
- Water-on-lava → stone / cobblestone conversion; fluid levels / partial fill / pressure; bucket item; underwater fog tint or breathing / drowning mechanics.

## Assets

Block textures in `src/assets/blocks/` are CC BY-SA 4.0 adaptations of free texture packs; authors, sources and changes are in `CREDITS.md` (also served in-game as `CREDITS.txt`). Player skins and menu art are not licensed for redistribution.

The link-preview image (`public/share.jpg`, 1200×630) and the site icons in `public/` are made from the menu art by `python3 scripts/gen-share-images.py` (needs Pillow). The Open Graph tags in `index.html` point at the absolute production URL, because link-preview crawlers need one.

## License

Source code: TBD. Block textures: CC BY-SA 4.0 (see `CREDITS.md`; the licence covers the images only, not the code). Skins and menu art: not licensed for redistribution.
