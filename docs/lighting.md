# Lighting

How illumination works in Minicraft. This doc describes the per-voxel light propagation system that replaced an earlier directional-sun shadow-map implementation.

## Why voxel lighting

Sun shadow mapping leaks. On axis-aligned voxel geometry — cubes meeting at right angles, large underground pockets, thin floors over caves — a single directional shadow map produces residual bleed at floor-wall seams no matter how `bias`, `normalBias`, or filter kernel are tuned. The artifacts are inherent to rasterising shadows from one camera frustum onto concave geometry with sharp corners. Minecraft, Minetest, and Vintage Story all solve this with data-side light propagation rather than screen-space shadows. We do the same.

## Data shape

Each `Chunk` carries a `lights: Uint16Array` alongside its `blocks: Uint16Array`. Both are 16 × H × 16 entries where H is the world's height (64 for every world saved before v3, 256 for new worlds), indexed by the same `indexOf(x, y, z)` helper in `src/engine/world/coords.ts`.

Each 16-bit voxel entry packs **four 4-bit channels**:

```
bits 15..12   11..8    7..4     3..0
skyLight      blockR   blockG   blockB
```

All four channels are in the range `0..15`. Accessors live on `Chunk`:

```ts
chunk.getSky(x, y, z): number            // 0..15
chunk.setSky(x, y, z, v)
chunk.getBlockR/G/B(x, y, z): number
chunk.setBlockRGB(x, y, z, r, g, b)
```

Memory: 32 KB per chunk. At typical loaded-chunk radius (~80 chunks) the lightmap totals ~2.5 MB — negligible.

**Lights are never saved.** They are derived state, recomputed from `blocks` on load. This keeps the save format simple and guarantees lighting is always consistent with the current block state.

## Block data driving the algorithm

Each row in `src/data/blocks.data.ts` carries two new fields:

- `lightLevel: number` (0-15) — how much light the block emits. `0` for everything except `lamp` (15) and `lava` (12).
- `lightFilter: number` (0-15) — how much light is attenuated when passing through. `0` for air and glass, `2` for water, `3` for lava, `15` for opaque solids (and lamps, which are opaque to transmitted light but emit their own).

## The algorithm

### Initial fill on chunk generation

`fillChunkLights(world, chunk, getLampColor?)` — defined in `src/engine/world/lighting.ts`. Two BFS passes:

**1. Skylight seeding + propagation.** For each `(x, z)` column, walk `y` from `height - 1` down and set `skyLight = 15` at every voxel until the first block with `lightFilter >= 15` (opaque ceiling). Enqueue each seeded voxel. Then BFS outward in all 6 directions. The propagation rule is:

```
propagated = here - max(1, neighborFilter)
```

with one special case: **downward propagation through a zero-filter voxel from a full-strength source preserves the value (no decrement)**. This is what makes sunlight stream down an open mineshaft unattenuated. Every other direction attenuates by at least 2 per block horizontally (so tunnels fade over ~7 blocks), at least 1 per block vertically or through filter-bearing media like water. Water (filter 2) attenuates by 2. Opaque blocks (filter 15) block propagation entirely.

**2. Block-light seeding + propagation.** For each voxel with `lightLevel > 0`, compute three per-channel seed values:

```
seedR = round(colorR * lightLevel)     // colorR in [0, 1], from the emitter's hex
seedG = round(colorG * lightLevel)
seedB = round(colorB * lightLevel)
```

Lamps resolve their colour through an injected lookup (`getLampColor(x, y, z)`); at runtime this reads from the `LightRegistry`. Lava uses a fixed constant `LAVA_LIGHT_COLOR = '#FF8A3D'`. Each channel is flood-filled independently using the same attenuation rule as skylight (minus the downward special case). Overlapping light from two sources combines via **per-channel `max`**, not sum — two lamps of the same colour don't stack brighter than one; two lamps of different colours blend naturally.

### Incremental update on block change

`updateLightsForBlockChange(world, x, y, z, getLampColor?)` is called after every `world.setBlock` from the mine, place, TNT, and liquid-flow paths. Running the full-chunk flood-fill per edit would be wasteful; the incremental algorithm touches only the voxels whose values actually change.

Four per-field passes (sky, R, G, B). Each pass:

1. **Snapshot** the old light value at `(x, y, z)` for this channel.
2. **Removal BFS** from the origin with the old value. For each neighbour:
    - **Skylight downward-downstream special case (checked first):** when removing skylight (`field === 'sky'`), the current value is 15, the neighbour is directly below (`dy === -1`), the neighbour also holds 15, and the neighbour block has `lightFilter === 0` — the neighbour is a downstream voxel in a sunlit shaft, not an independent source. Zero it and continue removal downward. Without this check, the standard `neighborValue >= value` branch would incorrectly treat the 15-valued shaft voxel as a frontier source and leave the tunnel lit after the sky opening is closed.
    - If `neighborValue > 0 && neighborValue < value`, zero it and continue removing outward.
    - If `neighborValue >= value`, it's a **frontier source** — enqueue it for the addition BFS.
3. **Addition BFS** from every frontier source. Re-floods light into the cleared region.

After the per-field passes, two fix-ups:

- **`reSeedSkylightColumn`** walks the `(x, z)` column top-down and re-seeds skylight at any previously-shaded voxel that now has an unobstructed sky path. Handles the "block mined, column now opens to sky" case.
- **`refloodFromNeighbors`** enqueues all 6 neighbours' existing light into the BFS when the new block is passable (`lightFilter < 15`). This covers the "mined an opaque wall" case: the stone block's stored lights were 0, so removal is a no-op, but the newly-transparent gap should let neighbour light flow through.

Finally, if the newly-placed block has `lightLevel > 0` (lamp, lava), seed its emission fresh.

The function returns `Set<Chunk>` — every chunk whose lightmap was touched. The game loop uses that set to flag chunks for re-mesh.

Typical mine/place touches tens to hundreds of voxels. Well under a millisecond on hot paths.

## Mesher integration

`src/engine/world/mesher.ts` produces `{ opaque, liquid }`, each a `ChunkMesh` containing a `colors: Float32Array` attribute (3 floats per vertex).

**Per-vertex sampling.** At each face corner, the mesher averages the 4 voxels that touch that corner on the outward side of the face. Cross-chunk boundaries are resolved through the `neighbors` argument. Diagonal chunk corners (where both X and Z are out of bounds simultaneously) fall through to 0 — we don't resolve across two chunk boundaries at once.

**Colour computation: sun and sky.** Skylight is split into a cool fill from the blue sky and a warm direct sun. Every sky-lit face gets the fill, in shadow or not; only faces turned toward the sun and out of cast shadow get the sun. So cubes read in three tones (top brightest, the sun-facing sides next, the sides turned away darkest), and a shadow is blue rather than a grey darkening.

```
SKY_FILL  = (0.36, 0.42, 0.56)     // cool: all a shadow keeps
SUN_COLOR = (0.78, 0.66, 0.40)     // warm; a top face in full sun sums to about white
MIN_AMBIENT = 0.03                 // prevents pitch-black voxels
skyView  = 1.0 up, 0.8 sides, 0.6 down      // share of the sky the face sees
faceSun  = max(0, normal · sunDir)          // per face, from SUN_DIR_RAW
sunlit   = averaged sunlit fraction (see Cast shadows)

skyScale = averagedSkyLight / 15
block    = (BLOCK_SHADOW_FLOOR + (1 - BLOCK_SHADOW_FLOOR) * sunlit) * averagedBlockRGB / 15

raw = SKY_FILL * skyScale * skyView + SUN_COLOR * skyScale * faceSun * sunlit + block + MIN_AMBIENT
sun = skyScale * faceSun * sunlit

// written to the mesh: colors = raw, shade = [sun, aoFactor] as bytes
// drawn by the chunk shader (clouds.ts applyChunkShading):
light = min(raw - SUN_COLOR * sun * cloudShadow, 1) * aoFactor
```

With no cloud overhead (`cloudShadow = 0`) that is `clamp(raw) * aoFactor`, the same as clamping on the CPU, apart from the clamp now running per pixel instead of per vertex (at most 9/255 on a handful of pixels, measured).

`BLOCK_SHADOW_FLOOR = 0.5` keeps block light (lamps, lava) exactly as before the split: halved where no sun reaches, which is every cave, so lit caves keep the brightness they were tuned at.

**Ambient occlusion.** At each corner, the mesher inspects the same 4 outward-side voxels and counts how many of the "edge-adjacent" voxels are opaque (`lightFilter >= 15` AND `liquid === 'none'`). AO factors by tier: 0 edge-adjacent opaque → 1.0; 1 → 0.85; 2 without diag → 0.7; 2 with diag → 0.5. Classic Minecraft corner-inset look, with single-edge adjacency now producing visible darkening.

## Leaves and other cutouts

Cutout blocks (leaves) keep `lightFilter: 0`. Any filter >= 1 attenuates
skylight by `max(2, filter)` per block and disables the straight-down
"no decrement" skylight case, so even a filter of 1 makes the ground under a
tree as dark as a cave. The trade-off is that leaves cast no shadow of their
own; tree shadows would need `shadows.ts` to treat cutouts as casters.

## Cast shadows

Directional shadows via a per-voxel ray toward a fixed sun direction (`[-0.5, 1.0, -0.3]` normalized, upper-NW), up to 32 blocks. If the ray meets an opaque block, the voxel is in shadow. Code: `src/engine/world/shadows.ts`.

Storage: `Chunk.sunlit: Uint8Array` (1 byte per voxel) plus `Chunk.sunlitHash`, an FNV-1a hash of that array written after every computation.

How it stays cheap (16 ms per 256-high chunk before the performance project, ≈ 0.7 ms after, byte-identical output):
- **One constant path.** Every ray starts at a voxel centre with the same direction, so its voxel path is one precomputed table (`PATH`, relative offsets). The walk indexes the 3×3 chunk neighbourhood directly; there is no per-step chunk lookup.
- **Per-start-column early-out.** A 48×48 highest-opaque heightmap of the 3×3 gives, for each start column, `START_MAX` = the highest start y whose path can still hit anything. A voxel above it is sunlit without casting.
- **Sky early-outs.** Opaque voxels are skipped (their own value is never sampled); voxels at or above the column's first sky-lit height are sunlit.

**Load-order independence.** `ensureShadowNeighbourhood` loads the full 3×3 before a chunk is shadowed, so `sunlit` is a pure function of those nine chunks' blocks and never depends on which chunks happened to be loaded first. Only at the world edge do rays leave the map; they count as sunlit, deterministically. The stream-equivalence test compares a simulated nearest-first stream against a fully loaded reference.

Mesher integration: `cornerColor` averages `sunlit` across the 4 voxels at each face corner (the same voxels as the light sample), producing a 0..1 fraction that scales the direct-sun term (see "Colour computation" above): a shadow removes the sun and keeps the sky fill. The mesher reads the 4 axis neighbours' `sunlit` at chunk borders, which is why the chunk worker receives them (see `docs/performance.md`).

Invalidation: a block change flags the containing chunk and its three SE neighbours `shadowsDirty`. A neighbour dirtied only by shadows is re-meshed only if its `sunlitHash` changed, so most edits re-mesh one chunk, not four. A chunk's shadows are also re-dirtied when a 3×3 neighbour arrives or is evicted.

## Renderer integration

`MeshBasicMaterial({ map, vertexColors: true })` for the opaque, liquid and translucent passes. No `DirectionalLight`, no `AmbientLight`, no shadow map. All illumination comes from the per-vertex `color` attribute that the mesher writes.

**Sky and fog** (`src/engine/render/sky.ts`). `skyColor(dir)` (GLSL) gives the sky's colour along a world-space direction: deep blue overhead, paler at the horizon, pale gold haze low on the sun's side, and a glow around the sun. A `SkyDome` around the camera paints it in place of a flat background, and `installSkyFog` patches three's fog chunks so fog fades each fragment to `skyColor` along its view ray instead of to one flat colour: a distant hill melts into the sky behind it, warm toward the sun and blue away from it. The colours are sRGB and used after three's colour-space conversion, where fog is applied, so dome and fog match exactly. `scene.fog`'s own colour is unused.

**Clouds** (`src/engine/render/clouds.ts`). Blocky clouds in 12-block cells, 5 or 10 blocks thick, from a fixed 96 × 96-cell repeating pattern (about 30% cover, no lone specks). The layer sits at y = 176 in a 256-high world (the tallest peaks poke through) and y = 100 in a 64-high one. It drifts toward +x at 0.6 blocks/s, timed from the wall clock (`Date.now()`), so two players in the same world see the same clouds. The mesh holds the cells within about 290 blocks of the camera and is rebuilt (≈ 0.6 ms) when the camera's cloud cell changes; clouds are opaque and fade out toward that edge.

**Cloud shadows.** The chunk shader follows the sun ray from each pixel up to the cloud layer and reads the same pattern (a shared texture and drift offset, `CLOUD_UNIFORMS`). Under a cloud it takes away 85% of the direct sun, which is why the mesher passes the sun factor separately (`shade`): a cloud shadow looks exactly like a block's shadow, blue from the sky fill, and slides with the cloud. Nothing is re-baked.

**Grade.** `applyGrade` adds a little saturation and a gentle S-curve to the three chunk materials, before fog, so fogged terrain still meets the sky. The liquid material adds `transparent: true, depthWrite: false, side: DoubleSide` so water surfaces alpha-blend without occluding geometry behind them and are visible from both sides.

## Small effects

Cheap touches, all on the chunk materials' existing draw calls (`src/engine/render/motion.ts`), driven by one shared `uTime` uniform the renderer sets each frame (wrapped every 600 s).

**Grass tufts.** About 3 in 10 grass tops with air above carry two crossed planes of the `short_grass` sprite (a grey mask tinted like the grass top), 0.5 to 0.85 blocks tall and nudged off-centre. The mesher emits them into the opaque mesh (both windings, since that material culls back faces), placed by a hash of the world cell, so they are the same in every session and for both players in multiplayer. Each end takes the grass top's corner light, so a tuft in shadow is shaded. They are decoration only: not blocks, no collision, not mineable, and building on the grass top removes the tuft at the next re-mesh. The tips carry `normal.y = 2` (the chunk materials do no lighting, so the normal is free), which the opaque material's vertex shader reads to sway them in a breeze. About 10% more opaque triangles per chunk; mesh time unchanged.

**Moving liquids.** The liquid material samples water and lava by world position instead of by the face's UVs, wrapping inside the atlas tile (`textureGrad` with the unwrapped coordinate's derivatives, so the seam does not drop to the smallest mip). Tops drift slowly, sides pour downward, a small warp makes it swirl; lava runs at a third of the speed and pulses in brightness. Since the pattern follows world position, it also runs on across block edges.

**Sun glint.** Water tops sparkle where the sun reflects toward the camera off small moving ripples, computed per texture pixel so it reads as pixel glitter, each pixel twinkling on its own beat. It is scaled by the vertex's sun factor minus cloud shadow, so shaded water does not glint.

**Under water or lava.** The loop checks the block at the eye each frame and calls `Renderer.setSubmerged`: fog pulls in (water 1–20 blocks, lava 0–3) and fades to the medium's colour instead of the sky (`uFogTint`, patched into the fog chunk after `installSkyFog`; materials without the uniform keep the sky), and a full-screen quad drawn last tints the world. The HUD is DOM, so it stays untinted.

**Lava embers.** `EmberSpawner` (`src/game/embers.ts`) samples 6 random columns within 14 blocks of the eye every 0.1 s, finds open lava surfaces, and sometimes pops a small orange spark out of one (`ParticleSystem.spawnEmber`, at most 24 alive, one shared geometry and material). Its cost does not depend on how much lava there is.

**Graphics settings.** The Graphics screen (Esc menu and main menu, `src/ui/graphics-panel.ts`) switches each effect above except the underwater tint, plus clouds (with their shadows) and half resolution. Per device, under `minicraft:v1:graphics` (`src/persistence/graphics-settings.ts`), applied live: sway, liquid motion and sparkle are uniforms (no recompile); clouds off hides the layer and zeroes cloud shadows; half resolution halves the pixel ratio with `image-rendering: pixelated`. Tufts off re-meshes every mounted chunk through the bulk lane, and `ChunkJobs.setTufts` drops replies meshed before the switch.

## Code map

- `src/engine/world/lighting.ts` — BFS module (`fillChunkLights`, `updateLightsForBlockChange`, helpers).
- `src/engine/world/lighting.test.ts` — coverage for column seeding, overhang attenuation, RGB blending, incremental updates.
- `src/engine/world/shadows.ts` — per-voxel DDA sun raycast (`computeChunkShadows`, `rayHitsSolidInLoadedChunks`).
- `src/engine/world/chunk.ts` — packed-nibble storage + accessors; `sunlit` byte array.
- `src/engine/world/mesher.ts` — `cornerColor` (light, sun/sky split, AO, shadow per face corner) and the opaque/liquid/translucent vertex pipelines.
- `src/engine/render/sky.ts` — `skyColor`, `SkyDome`, `installSkyFog`, `applyGrade`.
- `src/engine/render/clouds.ts` — the cloud pattern, `Clouds` (mesh and drift), `applyChunkShading` (cloud shadow + grade for the chunk materials).
- `src/engine/render/motion.ts` — tuft sway, liquid motion and glint, the underwater fog tint.
- `src/engine/render/renderer.ts` — `MeshBasicMaterial` setup, `mountChunkMesh` writing the `color` attribute, `setSubmerged`.
- `src/game/loop.ts` — `applyLightUpdate` wiring; called after every block edit.

## Known trade-offs

- **BFS queues use a head cursor** (not `Array.shift()`, whose V8 fast path dies past ~8k entries; a 256-high air column seeds 32k). Measured 492 ms → 2.4 ms per chunk.
- **Diagonal chunk corners fall through to dark.** For a `py`/`ny` face at a chunk-corner column, sampling can request a voxel in the diagonal chunk; we return 0 there rather than routing across two boundaries. Produces sub-pixel darkening at chunk corner columns only — visually imperceptible at typical view angles.
- **No animated light sources.** Lava glow is static; lamp colours are static. Adding a flicker or pulse would mean per-frame re-flood for affected voxels, which we avoid by keeping emission constant.
