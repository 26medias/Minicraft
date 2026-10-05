# Planet worlds — design

Status: draft for gate 1 · Branch `planet` (worktree `.claude/worktrees/planet`, from `main` bc8e007) · 2026-10-04

## 1. What and why

Julien wants worlds that feel like a small planet: walk east forever and come back from the west; from the
ground the world looks flat; fly up and the ground curves away until the whole world is a little globe below
you (reference: a cartoon planet with mountains, lakes and clouds). Faking it is explicitly fine.

Decisions already made by Julien (2026-10-04, this session):

- **Fake it.** Gameplay stays flat and axis-aligned. Only the picture curves.
- **East–west wrap only.** x = 511 is adjacent to x = 0. North/south (z) edges stay walls.
- **Wrapping follows the generator:** worlds with `genVersion >= 3` wrap; v1/v2 worlds keep their edge walls
  and get none of this feature. No migration, no new save field.
- **Existing v3 worlds wrap with an imperfect seam.** Their terrain is generated exactly as today (v3 is
  frozen). The seam lies inside the ocean ring; caves cut by the seam end in flat walls. Accepted.
- **New worlds use generator v4** = v3 plus caves and ravines fading out near the x seam, so new worlds have
  solid rock on both sides of the seam. No seamless-noise rewrite.
- **Noah keeps his worlds.** Nothing about an existing world's saved data changes.

### Non-goals

True spherical voxels, gravity changes, wrapping in z, wrapping v1/v2 worlds, any change to v3 generation
output, seamless noise, new biomes (no generated polar ice), day/night, a new movement mechanic (flying already
exists: F), save-format changes, deploying anything (site, API, live server, bots) — all deploys are Julien's.

## 2. Vocabulary

- **Wrap world:** a world whose `genVersion >= 3`. `World.wraps` (derived, never stored).
- **Canonical x:** an integer block x in `[0, 512)` or a float position x in `[0, 512)`.
- **Game space:** canonical coordinates. Everything that is stored, sent, keyed or compared is in game space.
- **Render space:** continuous, unwrapped coordinates around the camera. Only the renderer uses it.
- **Lap:** the integer `k` such that the camera's render x = player canonical x + 512·k. It changes by ±1 when the
  player crosses the seam; it is never stored.
- **Nearest image:** for a game-space x and the camera's render x `cx`, the value `x + 512·j` closest to `cx`.

## 3. Part A — the wrap (game space)

### A1. One wrapping rule, applied at the world boundary

`coords.ts` gains `wrapX(x)` (positive modulo 512, integers and floats) and wrap-aware forms of the chunk
helpers. `World` uses them when `wraps` is true:

- `getBlock`, `setBlock`, `setBlockFlow`, `writeRemote`, `markLiquidFrontier`, `inBounds`-style checks,
  `getChunk`, `ensureChunk`, `dropChunk`, `chunkInWorld`, `neighbors()` accept any integer x / cx and resolve
  it to the canonical cell / chunk. z is unchanged (walls).
- On a non-wrap world every one of these behaves exactly as today. This is a hard requirement: v1/v2 worlds
  must be byte-for-byte and behaviour-for-behaviour unchanged.

### A2. Everything that leaves the engine is canonical

Any coordinate that is stored, sent, used as a map key or used in `x - chunk.cx*16` is wrapped first. Known
sites (from the code survey; the plan must re-verify the list is complete):

- lighting: `chunkAtWorld` and every `lx = x - chunk.cx*16` caller; BFS queues carry canonical x;
- liquids: every `"x,y,z"` key in `liquid-scheduler.ts` (absorb, spread, drain A/B, orphan); `read()` wraps;
  `markDirty` emits canonical cx. **An ocean band that circles the world must not produce an unbounded BFS.**
- TNT: `blast-shapes.ts` (dome, lake rim, firework, lake water keys), `tntKey`, `LightRegistry`;
- raycast hits, placement, removal, area cracks: hit coordinates are wrapped before use;
- `mp-sync.ts` record/echo keys and ops; `apply-remote.ts`; `overlay.ts` (`set/get/applyTo/colorsIn` must not
  alias through the unguarded `chunkIndex`);
- shadows: `computeChunkShadows`/`ensureShadowNeighbourhood` read the wrapped neighbour, so chunk 0's west side
  is shaded by chunk 31; edits in chunk 31 re-shadow chunk 0;
- `loop.ts`: `markChunkArrived`, `axisNeighbours`, `applyLightUpdate`, `batchCell`, `markChunkDirtyAround`,
  `peek`, `generatePaced`, `ensureNeighbourhood`, `boxHitsSolid`, `placeBlocks`, `isRemovable`;
- save writers: chunk keys stay cx ∈ 0..31; player x saved canonical.

### A3. Distances wrap

`chebyshev()` and every ring test (`wanted`, `evict`, the DATA-ring check, liquid `withinData`) use the wrapped
x distance (`min(|Δ|, 32-|Δ|)` in chunks). A player in chunk 31 wants, meshes and keeps chunk 0. Same for
`game-audio` attenuation, minimap window and other-player markers, `mp-spawn` and `safe-spawn`'s search.

### A4. The player wraps instead of hitting the wall

`Player.update` wraps x (canonical) and still clamps z to `[0.5, 511.5]`. `sanitizeSpawn` and `findSafeSpawn`
do the same on wrap worlds. Collision near the seam sees the blocks across it (via A1), so walking or flying
across x = 0 is seamless. On non-wrap worlds the clamp is unchanged.

### A5. Generator v4

`NEWEST_GEN_VERSION = 4`; `worldProfile(4) = { height: 256 }`. v4 calls the v3 pipeline with one difference:
within a band of `SEAM_BAND = 16` columns of the x seam (x ∈ [0,16) ∪ [496,512)), cave carving is suppressed
smoothly — cheese, spaghetti tunnels and ravines all fade to nothing at the seam (subtractive density offset
and a ravine-width multiplier, so caves narrow into dead ends rather than being cut). Everything else (terrain,
ores, trees, features, the existing ocean ring from `dEdge`) is v3's output. v4 spawns with `spawnV3`;
sea level 120 like v3.

v3's output is **frozen**: no change to any v3 code path may alter a single block of a v3 chunk.

### A6. Unknown generators fail closed

The new bundle refuses (with a menu message, nothing written) any world whose `genVersion` it does not know,
in solo (local and cloud) and multiplayer. Today an unknown version crashes on first chunk generation.

## 4. Part B — multiplayer, bots, rollout

- **Server:** `supportedGen = {3, 4}`, `genHeight[4] = 256`. The `hello` check compares the client's newest
  supported gen with **the world's** gen: `hello.gen < world.gen` → 4005 `gen_unsupported` (so an old client
  joining a v4 world is refused cleanly instead of crashing). `ValidateOps` stays `0 ≤ x,z < 512` — the client
  is responsible for canonical ops. Server tests updated (the existing "gen 4 → 4005" test changes meaning).
- **Client:** creates new multiplayer worlds with gen 4. `CLIENT_VERSION` 1 → 2.
- **Remote players:** pose interpolation uses the wrapped x delta, so a friend crossing the seam glides
  instead of teleporting; avatars render at their nearest image (Part C).
- **Bots:** the SDK (`packages/minicraft-bot`) is rebuilt with the new engine, so bot edits are canonical. SDK
  steering (`flyTo`, distance helpers) uses wrapped x deltas on wrap worlds; brain2 `follow` crosses the seam
  with the kid instead of turning back. Other behaviours (explore, landscaper, town bot site search) keep plain
  distances — documented as a known limit (the seam is open ocean).
- **Scripts/tests that hard-code gen 3** (`scripts/menu-smoke.ts`, `scripts/mp-e2e.ts`, bot test helpers) are
  updated to accept 3 and 4.
- **Rollout order (documented, executed by Julien):** 1. server accepting {3,4}; 2. site bundle; 3. rebuild
  and restart bots; 4. raise `MC_MIN_CLIENT` to 2 (forces stale tabs to reload). The live Village World (gen 3)
  becomes a wrap world at step 2.

## 5. Part C — the picture

### C1. Render space

The renderer works in render space. The camera's render x = player x + 512·lap; lap updates when the player
crosses the seam, so the camera never jumps. Every world-space object is drawn at its nearest image:

- chunk meshes: `mesh.position.x = nearest image of cx·16` (re-evaluated when the camera's chunk changes);
  a chunk has exactly one mesh — the mesh ring (13 chunks) is far smaller than the world (32);
- remote players and their name labels, particles (chips, rockets, sparks, embers), face highlight, area glow,
  crack overlay, primed-TNT overlay: positioned at the nearest image of their game-space position;
- clouds and cloud shadows are sampled at render-space x, so they never pop at a seam crossing (they simply
  don't repeat every 512 blocks — clouds drift anyway).

Float precision: render x grows by 512 per lap; this is fine for any realistic session (thousands of laps).

### C2. Curvature

A single global vertex-stage patch (three's `project_vertex`, like the existing radial-fog patch) bends every
world-space vertex around the camera onto a sphere. Starting formula (the plan may refine it, keeping the
invariants below):

```
o  = worldPos.xz − camRender.xz          d = |o|
hp = (worldPos.y − SEA) · v               (vertex height above sea, vertical scale v)
θ  = d / (R + hp)                         (arc length preserved at the vertex's own altitude)
p' = C + (R + hp) · (sinθ · o/d, cosθ)    C = (camRender.x, SEA − R, camRender.z)
```

At d = 0 this is the identity; for large R it reduces to the familiar `y −= d²/2R`.

- **R follows the camera's height above sea level, h = camY − 120.** R(h) is the radius at which the horizon
  arc from height h is `L = 230` blocks (< 256, half the world's circumference). It is about 2650 at h = 10
  (drop 1.5 blocks at the 88-block fog — looks flat), 690 at h = 40, 275 at the world top (y = 256) and tends
  to ~146 high up. Because the visible arc never exceeds 256, **no world column is ever visible twice**, and
  from high up the visible hemisphere shows (almost) the whole world as a globe.
- **v (vertical scale) is 1 whenever the player can touch a block** (camera at or below the world top +2) and
  ramps down above it (target ≈ 0.25 at the ceiling) so mountains don't turn the globe into a sea urchin.
- Opt-outs: the sun quad and the sky dome (camera-attached). Clouds have their own vertex shader and apply the
  same function. Name-label sprites are offset on the CPU with the same function, implemented once in TS and
  once in GLSL with a test that they agree.
- Chunk frustum culling must not drop a visible bent chunk (inflate bounds or disable culling while bent).
- Raycast, collision and editing stay in game space. Invariant: within reach (≤ 6 blocks) the visual error of
  the bend is < 0.05 block whenever v = 1, so the crosshair and highlight still match the block.
- On non-wrap worlds the patch is a no-op (R = ∞, v = 1).

### C3. Far land

Chunks are only meshed ~96 blocks out. To see further when high, a **far-land** mesh is drawn around the
camera out to an arc of 256 blocks: a camera-centred grid whose vertices read a **world map** (per column:
surface height and colour) at the wrapped world position, bent by the same function, and which discards
fragments over chunks that are meshed (a 32×32 "meshed" mask) so real blocks always win.

- **World map:** one texel per column (or per 2 columns if needed for cost), 512 × 512: top colour (water,
  sand, grass by biome, snow, …) and surface height. Built off the main thread from the v3 column function for
  never-loaded areas, and from the real top block for loaded chunks; updated live when an edit changes a
  column's top block. Outside the world in z: ocean, turning to polar ice further out (picture only — the z
  wall is unchanged).
- Fog far grows with h so the far land and then the globe come into view; at walking height near sea level
  the fog is today's 88 blocks. The far plane grows with h (globe limb up to ~R + h + R).
- The sky dome fades from sky blue to a deep space colour with altitude; a soft atmosphere glow at the globe's
  limb is nice-to-have.
- Graphics screen gets a **Far land** switch (default on). Off: no far-land mesh, fog capped as today; the wrap
  and curvature remain.

### C4. Going up

On wrap worlds only: the ceiling rises from `height + 56` (312) to **600**, and fly speed above the world top is
boosted with altitude (×1 at y = 256 up to ×6), so a climb from the ground to the globe view takes about ten
seconds at the default speed tier. Chunk streaming continues under the player; nothing new is needed to come
back down.

## 6. What existing v3 worlds will see

Their blocks don't change. At the seam: an ocean strait where the two edges meet; seabed steps; caves that end
in flat walls if dug under the strait; light and sun-shadows now flow across the seam (cosmetic); water or lava
in a cave cut by the seam may flow into the other side the first time that area loads (a change in that
world, accepted by Julien as part of the imperfect seam).

## 7. Verification (instruments that must be able to go red)

Every test below must be shown failing against a deliberately broken build (or against `main`) before it counts.

1. **v3 frozen:** a committed fingerprint (hash) of all 1024 chunks for 3 seeds, computed on `main` before any
   change. Shown red by perturbing one v3 constant.
2. **v4:** for the same seeds, v4 == v3 for every column at least `SEAM_BAND` from the seam; within 4 columns of
   the seam v4 has no carved air (no cave/ravine air below the surface cap); shown red against v3.
3. **Wrap core:** `getBlock(x) == getBlock(x ± 512)`; setBlock at x = −1 lands at 511; v1/v2 world returns AIR
   and ignores writes at x = −1 and 512 exactly as before.
4. **Seam neighbourhood:** a torch at x = 511 lights x = 0; a block at x = 0 casts its sun shadow into chunk 31
   as interior chunks do; meshing chunk 0 next to a solid chunk 31 culls the shared faces.
5. **Liquids:** an ocean ring all the way around a test world settles and the BFS terminates; water flows across
   the seam like across any chunk border.
6. **Scheduler:** player in chunk 31 wants/meshes chunk 0 and never evicts it.
7. **Canonical out:** every edit at or across the seam (place, break, TNT blast spanning the seam, area crack)
   produces only ops with 0 ≤ x < 512; server `ValidateOps` accepts them (Go test + mp e2e).
8. **Multiplayer:** local `mcserver` on a temp DB: two clients, one crosses the seam; the other sees it glide;
   an old-gen hello on a v4 world gets 4005; a v3 world still joins.
9. **Old bundle safety:** the `main` bundle, opening a gen-4 solo save (local and cloud fixtures) in headless
   Playwright, writes nothing to that world's local keys or to the save API (requests blocked and recorded).
10. **New bundle fail-closed:** a `genVersion: 99` save is refused with a message, nothing written.
11. **Picture:** headless Playwright at `localhost:5173` (prod save API blocked): screenshots walking across the
    seam (no gap, no pop), at y = 140, 256, 400, 600 (curvature grows, globe visible, no duplicated island),
    and on a v2 world (unchanged). Pixel check at the seam frame-to-frame.
12. **Bend math:** TS bend function agrees with GLSL (render a probe) and meets the < 0.05-block invariant
    within reach at v = 1.
13. **Perf:** the existing perf bench under xvfb: ground-level frame times on a v3 world within 5 % of `main`;
    at the ceiling, frame time within the existing budget.
14. **Docs:** `docs/planet.md` (new), and updates to `worldgen.md`, `movement.md`, `multiplayer.md`,
    `protocol.md`, `persistence.md`, `performance.md`, `bots.md`.

## 8. Open questions for the gate

- Is `L = 230` the right horizon budget, and is height-above-sea (not above local ground) right? On a 200-high
  mountain the kid sees some curvature (R ≈ 390). Proposed: yes — it reads as "high up".
- World map at 1 texel/column vs 2: decided by measuring the build cost of the v3 column function in the plan.
- Should v4 also make the seam band's ocean floor continuous? Proposed: no (not visible from the surface).
