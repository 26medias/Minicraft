# Minicraft

**[Play Noah’s Worlds](https://minicraft.leap-forward.ca/)** · [Play offline](#play-offline) · [Touch controls](#touch-controls) · [Keyboard and mouse](#keyboard-and-mouse) · [Run locally](#install)

Minicraft is a kid-friendly voxel sandbox built for Noah. Explore mountains and caves, dig tunnels, or fly above the trees to find a spot for your next build. Play in a browser on a phone, tablet or computer.

![Minicraft on a phone in landscape, with a movement stick on the left, building buttons on the right and a row of blocks along the bottom](docs/mobile-controls.png)

## Start a world

1. Choose **Single Player** → **New World**.
2. Give your world a name or keep the default. Leave **Must mine blocks to build** unchecked for free building. Turn it on to collect materials, craft tools and unlock recipes.
3. Choose **Create**, set your play time and press **Play**. On a touchscreen, drag the left stick to walk and swipe the landscape to look around.

**Single Player** saves worlds in this browser on this device. Clearing site data erases those worlds. The [cloud save API](docs/persistence.md) is disabled on this site.

**Multiplayer** connects to the same server and shared worlds as [Noah’s site](https://noah.leap-forward.ca/minicraft/). Choose your name and character, select **Next**, then choose a world and press **Play**. Use your usual player name to continue in a shared world. Multiplayer requires an internet connection.

## Play offline

Open [Noah’s Worlds](https://minicraft.leap-forward.ca/) while connected to the internet.

- **iPhone or iPad** — In Safari, tap **Share** → **Add to Home Screen**. Leave **Open as Web App** on if shown, then tap **Add**.
- **Android** — In Chrome, open the **⋮** menu and choose **Add to Home screen** or **Install app**.

Open the new icon while still online. Wait for **Ready for offline play** below the menu buttons, then choose **Single Player**. The first download is about 11 MB. If interrupted, tap **Offline setup incomplete** and then **Retry offline download**.

You can also play offline in the same browser once the message appears. On iOS the Home Screen app may have its own saves, so open the game the same way each time. Before a trip, try reopening your world in airplane mode.

## How to play

### Touch controls

Play in portrait or landscape. Drag the left stick to move. Swipe the world to aim the crosshair. You can use both thumbs at once.

- Hold **Mine** to break a block. Tap a slot along the bottom, then **Place** to build.
- Tap **Jump** to hop. Tap **Fly** to take off. Look up or down while moving forward to climb or dive. **Slower** and **Faster** change flight speed. Tap **Walk** to land.
- Tap **Bag** to choose blocks, tools or recipes. Tap a slot and then a block to fill that slot. Tap **Done** to return to the world.
- Tap **More** to replace or turn a block, switch shape or pickaxe, light TNT, pick a lamp color, stop bouncing, or show performance stats. In multiplayer, **Mic** uses the existing **Talk to friends** setting.
- Tap **Map** to explore. Drag to pan, tap **+** or **−** to zoom, then **×** to close.
- Tap **Menu** for controls, sound, graphics or quitting. **Return to Game** resumes play. The touch guide is also available under **Options** on the home screen.

### Keyboard and mouse

Click the canvas first to capture the mouse pointer.

#### Movement

- **W / A / S / D** — walk (on ground) or fly/swim in the direction you're looking (in fly or swim mode).
- **Space** — jump. Works when grounded, and also while wading (feet in liquid, head above) to clear the shore.
- **F** — toggle fly mode.
- **=** / **-** — increase / decrease fly speed (5 tiers; 5 pips above the hotbar show current speed).
- **F3** — show or hide the performance overlay (fps, frame hitches, chunk counts, memory).

In fly or swim mode: pitch the camera up to ascend, down to descend — W moves in the full 3D look direction. Strafe stays horizontal. Space has no effect during fly/swim. Swim mode engages automatically when the eye is inside a liquid voxel; gravity resumes as soon as the head breaks the surface.

#### Interaction

- **Left click (hold)** — mine the block in the crosshair. Each block has its own hardness; a progress ring around the crosshair shows the mine time. Mining a liquid block (hardness 0) is instant.
- **Right click** — place the currently selected block on the face you're aiming at. Placing a liquid mid-air lets it fall to the ground; placing it on a surface lets it spread.
- **Shift + Right click** — replace the block you're aiming at with the selected one (instead of building next to it).
- The face you're aiming at is highlighted when it's close enough to reach.
- **1–9** — select a hotbar slot directly.
- **P** — switch between pickaxes you own.
- **T** — cycle through unlocked building shapes.
- **R** — turn the block under the crosshair if it can rotate. Otherwise, turn your building shape.
- **Tab** / **Shift+Tab** — cycle through hotbar slots (not while the inventory's Blocks tab is open).
- **I** — open the inventory. On its Blocks tab the search box has the keyboard, so I types there and **Esc** clears it, then closes; see `docs/inventory.md`.
- **E** — ignite TNT in the crosshair. A pulsing red overlay appears during the fuse (~2.5s); other TNT caught in the blast chain-primes with a short delay for satisfying cascades. Mining a primed TNT before it blows cancels the fuse.
- **M** — open the map: the whole world, north up, filled in as you explore. Drag to move, scroll (or **+** / **-**) to zoom, **◎** to come back to you; friends show as their faces. **M** or **Esc** closes it; see `docs/map.md`.
- **V** — in multiplayer, talk to your friends (microphone on/off), once **Talk to friends** is on in the game menu; see `docs/voice.md`.
- **C** — open the light-color picker (20-tile pastel palette). If you're aimed at a lamp block when you press C, selecting a color recolors *that* lamp and sets the default for future placements. If you're not aimed at a lamp, the color becomes the default.

#### Menu

- **Esc** — open the game menu: **Return to Game**, **Controls** (every key, read-only), **Audio**, **Graphics** (switch the small effects and clouds off, or halve the resolution, for a faster game), in multiplayer **Talk to friends** (voice on/off, off by default) and, while you stand in a friend's kingdom, **Leave this kingdom**, and **Quit to Menu** (saves, then back to the main menu). Solo play stops while it is open; in multiplayer your friend's world keeps going. The play timer keeps counting. With the I screen or the color picker open, Esc closes that instead.
- Choose **Single Player** to create or continue a world. Use **Options** on the home screen to remap keys.

## More ways to play

- [Crafting](docs/crafting.md) and [earning blocks](docs/earn-blocks.md) cover tools, recipes, quests and research.
- [Treasure Siege](docs/siege.md) is included with the game. The [mod guide](docs/mods.md) explains how packs add blocks, recipes and rules.
- [Multiplayer](docs/multiplayer.md), [kingdoms](docs/kingdoms.md) and [voice chat](docs/voice.md) require a multiplayer server.

## Features

- **Seeded terrain.** The same seed and generator version produce the same mountains, biomes, caves and ore veins. Old worlds keep their [generator version](docs/worldgen.md) so unexplored areas still match their surroundings.
- **Planet worlds.** New worlds measure 512 × 512 blocks and wrap from east to west. Fly high to see the [curved horizon](docs/planet.md). The north and south edges still have walls.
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
- **Color picker** with 20 pastel colors. Tap **More** → **Color** or press **C** to choose a lamp color.
- **Block inventory** opens with **Bag** or **I**. Choose a block to fill the selected slot. Each world remembers its nine hotbar slots. See the [inventory guide](docs/inventory.md).
- **Auto-save** every ~5s and on window blur / tab hide, to `localStorage`. Only modified chunks are persisted; untouched chunks regenerate from the seed. Lights are recomputed from blocks on load (not stored). Primed-TNT fuse state is intentionally not saved (resets to inert on reload).
- **Rebindable keys** via the in-game Options menu. Unknown / deprecated keybindings in old save files are silently dropped at load time so stale mappings can't shadow current actions.
- **Play time.** Free play: the kid picks how long before each game (10 min … No limit). A parent can press **Schedule** in Single Player or Multiplayer (behind a 4-digit PIN): pick the world (or let him choose), when it starts and for how long; the menu is then locked onto that one session — "Not yet · play at 7:00 AM", then "25 minutes left", then "All done! · your world is saved" — until a parent ends it (+15 min, Change and End schedule sit behind the PIN on the locked screen). Large `END IN 5 MINUTES` / `END IN 2 MINUTES` warnings. Only visible play counts. Forgot the PIN: `localStorage.removeItem('minicraft:v1:pin')` in the browser console on the game's tab. See [`docs/playtime.md`](docs/playtime.md).
- **Kingdoms** (multiplayer). Each player gets one Treasure Block, which cannot be crafted. Placing it claims the 31×31×31 area around it: only its owner can mine or place blocks there (friends and bots can walk through). It shows as a faint force field in the owner's colour and as "Kingdom of {name}" on the minimap and the M map. Kingdoms may touch but not overlap (the target turns red); mine your treasure to move your kingdom. See [`docs/kingdoms.md`](docs/kingdoms.md).
- **Earn every block** (must-mine worlds on worldgen 3 or newer). All 380 core blocks are counted: he mines a block or crafts it before he can place it, and 54 research cards unlock the recipes. A quest tracker suggests the next step. See `docs/earn-blocks.md`.

## Tech Stack

- **Language:** TypeScript (strict).
- **Build:** [Vite](https://vitejs.dev/) → static bundle.
- **Rendering:** [Three.js](https://threejs.org/) on WebGL2. One opaque mesh + one liquid mesh per chunk, shared atlas material. No shadow map — all illumination is baked into per-vertex colors from a voxel light propagation pass.
- **Lighting:** per-voxel skyLight + RGB blockLight, packed into a 16-bit nibble-array per chunk; BFS flood-fill with filter-based attenuation; smooth per-vertex interpolation with classic ambient occlusion.
- **PRNG:** [`alea`](https://github.com/davidbau/seedrandom) (seeded, deterministic).
- **Noise:** [`simplex-noise`](https://github.com/jwagnerr/simplex-noise.js).
- **Persistence** uses `localStorage` by default and can also save to a cloud API. Chunks use run-length encoding, deflate and base64.
- **Compression:** [`pako`](https://github.com/nodeca/pako).
- **Physics:** hand-rolled swept-AABB voxel collision with sub-stepping — no physics library.
- **Textures:** CC BY-SA 4.0 texture packs (Pixel Perfection CE, REFI, Bauniclonia, Mineclonia; see `CREDITS.md`), imported by `npm run import-textures` and atlased at build time via [`sharp`](https://sharp.pixelplumbing.com/). Grey grass and leaf masks are tinted in the build step.
- **Tests:** [Vitest](https://vitest.dev/) — unit tests covering the mesher, physics, world generation determinism, block catalog, player state (including fly + swim mode), TNT detonation, the play-time timer, the light registry, voxel lighting propagation (sky + RGB block light, incremental updates, AO), and the liquid scheduler (fall rule, sideways spread, frontier decay, sponge absorption), and persistence (v1/v2 formats, cloud + dual adapters, autosave failure handling, and the worlds API).
- **Lint / format:** ESLint + Prettier.

## Prerequisites

- Node 20+ (LTS).
- A WebGL2 browser. The automated playtests use Chromium with desktop and emulated touch input.

## Install

```bash
git clone https://github.com/26medias/Minicraft.git
cd Minicraft
npm ci
```

## Run (dev server)

```bash
npm run dev
```

Opens a Vite dev server on `http://localhost:5173/` with HMR. Touch controls appear when you enter a world on a phone or tablet. On desktop, click the canvas to capture the mouse.

## Build (static production bundle)

```bash
npm run build
```

Vite writes the regular site to `dist/` using your configured backend settings. Preview it with `npm run preview`.

### Offline build

Build and preview the installable game with local saves. Leave the multiplayer variables unset for a single-player-only build.

```bash
npm run build:pwa
npm run preview -- --outDir dist-pwa
```

The build writes to `dist-pwa/` and generates `sw.js` from the finished game files. Use HTTPS or localhost for service workers. The game caches its local assets, including audio and world generation workers. World saves and multiplayer traffic stay separate from the asset cache.

To include multiplayer, pass both `VITE_MINICRAFT_MP_URL` and `VITE_MINICRAFT_MP_TOKEN` to the build command as described in the [server guide](server/README.md#building-and-deploying-the-site-for-it). The player token is visible in the browser bundle. Keep the mod host token on the server.

For updates, publish the fingerprinted files under `assets/` first, followed by the root files and finally `sw.js`. Keep the previous assets available for open games. Set the root files to revalidate and give fingerprinted assets a long cache lifetime. An update activates once the new download completes and all tabs using the previous version close.

Each production build regenerates the texture atlas. To rebuild just the atlas after adding a block, run the following command.

```bash
npm run build-atlas
```

## Test

```bash
npm ci --prefix api      # Dependencies for the save API tests
npm test                 # Vitest, including the mod configurations
npm run typecheck
npm run lint
npx playwright install chromium
npm run smoke:touch      # Local browser worlds with touch and desktop input
```

The browser test checks simultaneous movement and aiming, mining, building, menus, crafting and saving. It checks phone and tablet layouts in Chromium and verifies that desktop mouse and keyboard controls still work.

After `npm run build:pwa`, the offline tests interrupt the first download, retry it, shut down the preview server and reopen a saved world.

```bash
npm run smoke:pwa
npx playwright install webkit
npm run smoke:pwa -- --webkit
```

## Project layout

```
src/
  assets/blocks/          # CC BY-SA block PNGs + SOURCES.json (source for the atlas build)
  data/                   # pure-data modules — block catalog, keybindings, color palette
    blocks.base.data.ts   # hand-written base rows (ids 0-19, frozen)
    blocks.catalog.data.ts # generated Minecraft catalog (do not hand-edit)
    blocks.catalog.ids.json # frozen generated ids (never renumbered)
  engine/
    input/                # touch gestures, pointer lock and DDA voxel raycast
    physics/              # swept-AABB voxel collision
    render/               # Three.js renderer, atlas loader, particle system, mining overlay, light registry
    world/                # chunk storage (blocks + lightmap), world generation, mesher, lighting BFS
  game/                   # player, actions, per-frame game loop, TNT detonation, liquid flow scheduler
  persistence/            # WorldSave shape, localStorage adapter, chunk codec, autosave, options
  ui/                     # HUD, main menu, options menu, color picker
scripts/
  touch-smoke.ts          # mobile and desktop playtests in Chromium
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

## Assets

Block textures in `src/assets/blocks/` are CC BY-SA 4.0 adaptations of free texture packs; authors, sources and changes are in `CREDITS.md` (also served in-game as `CREDITS.txt`). Player skins and menu art are not licensed for redistribution.

The link-preview image (`public/share.jpg`, 1200×630) and the site icons in `public/` are made from the menu art by `python3 scripts/gen-share-images.py` (needs Pillow). The Open Graph tags in `index.html` point at the absolute production URL, because link-preview crawlers need one.

## License

Source code: TBD. Block textures: CC BY-SA 4.0 (see `CREDITS.md`; the licence covers the images only, not the code). Skins and menu art: not licensed for redistribution.
