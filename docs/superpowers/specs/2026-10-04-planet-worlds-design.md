# Planet worlds — design

Status: revised after gate 1 + planning · Branch `planet` (worktree `.claude/worktrees/planet`, on `staging` c4ed8d3) ·
2026-10-04

## 1. What and why

Julien wants worlds that feel like a small planet: walk east forever and come back from the west; from the
ground the world looks flat; fly up and the ground curves away until the whole world is a little globe below
you (reference: a cartoon planet with mountains, lakes and clouds). Faking it is explicitly fine.

Decisions made by Julien (2026-10-04, this session):

- **Fake it.** Gameplay stays flat and axis-aligned. Only the picture curves.
- **East–west wrap only.** x = 511 is adjacent to x = 0. North/south (z) edges stay walls.
- **Wrapping follows the generator:** worlds with `genVersion >= 3` wrap; v1/v2 worlds keep their edge walls and
  get none of this feature. No migration, no new save field.
- **Existing v3 worlds wrap with an imperfect seam.** Their terrain is generated exactly as today (v3 is
  frozen). Gate 1 measured what that seam really is (it is *not* always ocean, as first claimed): on 112/200
  seeds there is land on a seam column somewhere, with steps up to 43 blocks (worst seed 102); sea ice can end
  in a straight north–south line; seabed steps of 2–23 blocks; caves under the seam end in flat walls. Julien
  re-decided with these numbers: v3 worlds keep this; v4 fixes it for new worlds.
- **New worlds use generator v4 = v3 + a clean seam strait:** within a band around the x seam, terrain is pushed
  down to open sea with a level floor at the seam, sea ice fades out raggedly, and caves, ravines and air-making
  features fade out — so new worlds always meet themselves in an ocean strait. No seamless-noise rewrite.
- **Curvature starts from sea level** (Julien, accepting the trade-off): hills and mountain tops show a gentle
  curve, and a long build seen from high above sea level droops a few blocks at a distance.
- **The altitude speed boost is vertical only**, strong enough that the climb from the ground to the globe takes
  about 12 seconds at the default fly speed. Sideways speed is unchanged, so going straight up and straight down
  brings Noah home.
- **Noah keeps his worlds.** Nothing about an existing world's saved data changes.

### Non-goals

True spherical voxels, gravity changes, wrapping in z, wrapping v1/v2 worlds, any change to v3 generation
output, seamless noise, new biomes, generated polar ice (the polar ice is picture-only), day/night, a new
movement mechanic (flying already exists: F), save-format changes, a home marker or new map UI, deploying
anything (site, API, live server, bots) — all deploys are Julien's.

## 2. Vocabulary

- **Wrap world:** a world whose `genVersion >= 3`. `World.wraps` (derived, never stored).
- **Canonical:** block x in `[0, 512)`, chunk cx in `[0, 32)`, float position x in `[0, 512)`. `wrapX` is the
  double-mod form `((x % 512) + 512) % 512` (never returns 512 for tiny negatives such as −1e−14).
- **Game space:** canonical coordinates. Everything stored, sent, used as a key or compared is in game space.
- **Render space:** continuous, unwrapped coordinates around the camera. Only the renderer uses it.
- **Lap:** the integer k such that the camera's render x = player canonical x + 512·k. Changes by ±1 when the
  player crosses the seam; never stored.
- **Nearest image:** for a game-space x and the camera's render x, the value `x + 512·j` closest to the camera.
- **dSeam(x):** distance to the seam measured on generator lattice nodes: `min(wx, 512 − wx)` for wx ∈ 0..512
  (node 512 is chunk 31's last node and equals node 0).

## 3. Part A — the wrap (game space)

### A1. One wrapping rule, inside `World`

`coords.ts` gains `wrapX` and wrap-aware chunk helpers. `World` gains `resolve(x, y, z)`: on a wrap world it
returns the canonical cell (x wrapped, y/z bounds-checked) or null; on a non-wrap world it is today's bounds
check. `getBlock`, `setBlock`, `setBlockFlow`, `writeRemote`, `markLiquidFrontier`, `getChunk`, `ensureChunk`,
`dropChunk`, `chunkInWorld`, `neighbors()` resolve through it.

`World.inBounds` keeps its **strict, canonical-only** meaning in every world (0 ≤ x < 512). This is deliberate:
the dozen callers that guard with `inBounds` and then build keys or ops from the same x stay safe (at worst they
treat the seam as an edge, as today) until each is converted to `resolve`. Nothing silently changes meaning.

On a non-wrap world every behaviour is exactly today's (hard requirement, tested with literal expected values).

The wrap lives in `World`, never in consumers: `computeChunkShadows` keeps asking for `getChunk(chunk.cx ± 1)`
(relative), because the mesh worker rebuilds neighbours as `Chunk.over(job.cx + dx)` and resolves only relative
offsets. On the main thread `World.getChunk(-1)` returns chunk 31; in the worker the relative lookup already
returns the shipped neighbour.

### A2. Everything that leaves the engine is canonical

Every coordinate that is stored, sent, used as a key, or used in `x − chunk.cx·16` is canonical. Known sites
(gate 1 survey; the plan must re-verify by grep that the list is complete):

- **lighting:** `chunkAtWorld` and every `lx = x − chunk.cx·16` caller; BFS queues carry canonical x;
- **liquids:** every `"x,y,z"` key in `liquid-scheduler.ts` (absorb, spread, drain A/B, orphan); `read()`
  resolves; `markDirty` emits canonical cx. An ocean band circling the world must not make an unbounded BFS;
- **TNT:** `blast-shapes.ts` (dome, lake rim, firework, lake-water keys), `tntKey`, `LightRegistry` keys;
- **edits:** raycast hits, placement, removal, area cracks, `main.ts` mining key and `loadedBlock`;
- **multiplayer:** `mp-sync.ts` record/echo keys and ops; `apply-remote.ts`;
- **overlay:** `overlay.ts` `set/get/applyTo/colorsIn` (today they alias through the unguarded `chunkIndex`);
- **loop.ts:** `markChunkArrived`, `axisNeighbours`, `applyLightUpdate`, `batchCell`, `markChunkDirty`,
  `markChunkBulk`, `markChunkDirtyAround`, `routeBatch` anchor, `peek`, `generatePaced`, `ensureNeighbourhood`,
  `boxHitsSolid`, `placeBlocks`, `isRemovable`/`removableCells`, `loadNearbyChunks`;
- **shadows:** edits in chunk 31 re-shadow chunk 0 (shadows fall toward +x: the sun is at −x, −z);
- **minor consumers:** `game-audio` distances, `minimap-model` window, `mp-spawn`, `safe-spawn`;
- **saves:** chunk keys stay cx ∈ 0..31; player x saved canonical.

### A3. Distances wrap

`chebyshev()` and every ring test (`wanted`, `evict`, the DATA-ring check, liquid `withinData`,
`loadNearbyChunks`) use the wrapped chunk distance `min(|Δ|, 32 − |Δ|)` in x. A player in chunk 31 wants,
meshes and keeps chunk 0, through both enqueue paths (chunk scheduler and `loadNearbyChunks`).

### A4. The player wraps instead of hitting the wall

`Player.update` wraps x and still clamps z to `[0.5, 511.5]`; `sanitizeSpawn`/`findSafeSpawn` likewise on wrap
worlds. Collision sees across the seam through A1. On non-wrap worlds the clamp is unchanged.

### A5. Generator v4

`NEWEST_GEN_VERSION = 4`; `worldProfile(4) = { height: 256 }`; v4 spawns with `spawnV3`, sea level 120.

v4 runs the v3 pipeline with seam-band changes, every one a function of **dSeam on lattice nodes** (never of
column centres — gate 1 measured that column-centre distances leak into columns 493–495 through lattice
interpolation):

1. **Ocean strait.** Terrain is pushed below sea level near the seam (the outer end of the push wanders along z
   between 6 and 12 columns, so the banks are not a straight dug canal), and the seabed is blended to one fixed
   depth at the seam, so the surface is open water on both sides with no step in the floor. The push must not
   leak outside the band through `ampCell`, the 3×3 `wn`/`caveCeil` minimum or the S lattice; the plan picks the
   inner widths so that the equality invariant below holds.
2. **No sea ice near the seam:** sea ice fades out with a noise-ragged edge inside the band (no straight line).
3. **No caves:** cheese and tunnel densities get a subtractive offset applied **at the chunk lattice nodes
   only**, and the per-column ravine test gets a width multiplier; never inside `tunnelFree`,
   `inRavineChannel` or `column()` as seen by v3 (gate 1: doing it there flips ~120 tree candidates and leaks
   canopies outside the band).
4. **No air-making feature open at the seam:** pools and air pockets whose footprint reaches dSeam < 4 are
   suppressed; geodes are **clipped** to dSeam ≥ 4 instead (removing a whole geode changed columns ≥ 16, measured
   while planning), so the seam cells stay solid.

**Invariant:** v4 equals v3 block-for-block for every column with dSeam ≥ 16 (as measured on column x,
including trees and features). Within dSeam < 4, for every z inside the world: surface is water (no land, no
ice), the seabed is level across the seam, and no cell is carved (`Capture.kind === 2` — cave air and cave lava).

**v3 is frozen:** no change may alter a single block of a v3 chunk, v3 spawn, or `worldProfile(3)`.

### A6. Unknown generators fail closed — before anything is written

The new bundle refuses any world whose `genVersion` it does not know with one short message a child can hand
to a parent ("This world needs a newer game. Ask a grown-up to reload."). The check runs:

- in `DualAdapter.loadWorld` on **both** copies, **before** arbitration, adoption, forking or stamping (gate 1
  saw the current bundle fork a gen-4 world and stamp its meta before failing);
- on the multiplayer `welcome` path and the bot SDK's welcome path (`bot-world.ts`);
- for zero-chunk worlds too (today these reach the game and blank-screen).

### A7. Saves refuse non-canonical chunks (new guard)

Gate 1 showed `saveLocalSync` accepts a chunk with cx = 32, after which `applySave` refuses to open the whole
world (`SaveCorrupt`) — a local-only world is bricked by one stray coordinate. `DualAdapter.saveWorld`,
`saveLocalSync` and `forkLocalCopy` validate, before touching any key, that every chunk has 0 ≤ cx, cz < 32 and
the right length; player x is **wrapped** to canonical on wrap worlds rather than refusing the save (refusing
would throw away a session's edits over a harmless value). A bad chunk refuses the snapshot whole (status
`error`, previous copy intact, logged). The cloud API already rejects such chunks; it additionally refuses a PUT
that changes an existing record's `genVersion` or `height` (cheap insurance for "v3 is frozen").

## 4. Part B — multiplayer, bots, rollout

- **Server:** `supportedGen = {3, 4}`, `genHeight[4] = 256`. The gen check moves into `Registry.Join`, after the
  world is looked up and **before** takeover of an existing session: refuse with 4005 if `hello.gen <
  world.gen` or the world's gen is unsupported. **Never** refuse a hello whose gen is newer than the server
  knows (today's check refuses gen 4 even on gen-3 worlds). `ValidateOps` stays `0 ≤ x,z < 512`.
- **Client:** new multiplayer worlds are created with gen 4. `CLIENT_VERSION` 1 → 2.
- **Remote players:** pose interpolation uses the wrapped x delta (a friend crossing the seam glides, not
  teleports); avatars and name labels render at their nearest image.
- **Bots:** the SDK is rebuilt with the new engine (canonical edits, A6 on welcome). SDK steering (`flyTo`,
  distance helpers) and brain2 `follow` use wrapped x deltas. `bots/src/port.ts` `generatedLookup` wraps x.
  Explore, landscaper and the town bot's site search keep plain distances (documented limit).
- **Scripts and test helpers** that hard-code gen 3 (`scripts/menu-smoke.ts`, `scripts/mp-e2e.ts`, bot test
  helpers) accept 3 and 4.
- **No mixed old/new clients in a wrap world.** Gate 1 measured liquid ping-pong at the seam (an old client
  drains what a new client spreads, ~2 Hz, every round a persisted edit). Hence the rollout below.
- **Rollout (documented in `server/README.md` and `docs/planet.md`; executed by Julien):**
  1. Server (accepts {3, 4}, new hello rule).
  2. Bots: merge into `bot-brain` (the live units run from that worktree's source, so a merge is a live deploy
     on the next restart) — **never before step 1**.
  3. Site bundle **and** `MC_MIN_CLIENT = 2` in the same sitting.
- **Rollback:** site and server roll back together. Gen-4 worlds then become unopenable (refused), not damaged.
  Rolling back the site alone is safe for solo saves.

## 5. Part C — the picture

### C1. Render space

The camera's render x = player x + 512·lap. Lap and the canonical wrap update in the same tick, before the
camera sync and before any mesh mount, so there is never a one-frame jump. Every world-space object is drawn at
its nearest image: chunk meshes (`mesh.position.x` at mount — a mounted chunk is ≤ 128 blocks away and its image
only flips at 256), remote players and labels, particles (chips, rockets, sparks, embers), face highlight, area
glow, crack and primed-TNT overlays.

Clouds and cloud shadows are sampled at render x, so nothing pops at a seam crossing. Consequence, documented:
after laps, two players no longer see identical clouds (cosmetic).

### C2. Curvature

A single global patch of three's `project_vertex` chunk (like the radial-fog patch; keeping the
`USE_INSTANCING`/`USE_BATCHING` branches) bends world-space vertices around the camera onto a sphere. Its
uniforms are **`uCurve` = 1/R and `uSquash` = 1 − v, where 0 means identity**, so any material not wired (and
the sun quad, sky dome and every non-wrap world) is flat by construction. Every world-space material is wired
explicitly: the three chunk materials, rigs, particles/sparks/embers, highlight fill/border/glow, crack and
primed overlays, far land; clouds (own shader) apply the same function by hand; name-label sprites are offset on
the CPU with the TS twin of the function.

Formula (numerically stable form; the plan keeps the invariants):

```
o = worldPos.xz − camRender.xz            d = |o|
hp = (worldPos.y − SEA) · (1 − uSquash)   r = 1/uCurve + hp     θ = d / r
horizontal: o · (r·sinθ / d)              vertical: worldPos.y − hp·uSquash − 2r·sin²(θ/2)
```

(with the `d → 0` and `uCurve → 0` limits handled so the result is exactly the input.) The literal
`C + (R+hp)·(sinθ, cosθ)` form is forbidden: it cancels catastrophically near sea level in float32.

- **R from height above sea level** (Julien), `h` = smoothed camera y − 120 (≈ 0.5 s low-pass, so jumping does
  not make the horizon breathe). R(h) is the radius at which the horizon arc from height h is `L = 230` blocks;
  `uCurve = 0` for h ≤ 0 (caves, underwater, at sea level). Values: R ≈ 2650 at h = 10, 690 at h = 40, 275 at
  y = 256, → ~146 high up. L must stay ≥ 205 (below that the reach invariant fails).
- **Vertical squash** v = 1 until the eye is at least `worldTop + REACH + 2` (y = 264), then ramps to 0.25 at the
  ceiling, so mountains don't make the globe a sea urchin. Remote avatars and their labels are bent but **not
  squashed**, so a friend flying beside Noah at y 400 is drawn beside him, not far below.
- Chunk frustum culling must not drop a visible bent chunk (inflated bounds or culling off while bent).
- Raycast, collision and editing stay in game space. **Invariant:** whenever any block is within reach, the
  bend moves every vertex within reach by < 0.05 block (measured worst case 0.044 at y ≈ 256 with L = 230).

### C3. Far land

Chunks are meshed only ~96 blocks out. A **far-land** mesh is drawn around the camera:

- **No duplication:** the far-land disc has radius ≤ 256 (half the world's circumference), so no column can
  appear twice. This, not the horizon, is the invariant.
- **The disc edge is never seen:** far-land heights (and colours toward the sea colour) flatten to sea level
  over the outer ring (arc from about L − 40 to 256), so the limb is always a sea-level arc. Gate 1 showed that
  without this, terrain ≥ 10 blocks above sea at the disc edge pokes above the limb at every camera height.
- **No slits against real chunks:** far land is built as blocky column tops with skirts, and the cells under
  meshed chunks are removed from its index buffer (a 32×32 mask updated in the same call as chunk
  mount/unmount), not discarded per fragment.
- **Cost:** a two-level clipmap (~100 k triangles, against ~0.9 M for today's chunk ring), hidden whenever fog far
  ≤ the mesh frontier, so walking at ground level pays nothing. Far land also receives cloud shadows.
- **World map:** one texel per column, 512 × 512, top colour and surface height. Built off the main thread from
  the v3/v4 column function for unloaded areas (measured ~270 ms on a fast machine), and from the real top block
  for loaded chunks and for every saved/edited chunk at load (and chunks arriving in a multiplayer snapshot). It
  updates live when an edit changes a column's top block, so **Noah's builds — including old ones far away —
  show on the globe in their real colours** ("that's my house"). Pops when a chunk loads and replaces the estimate are
  accepted.
- **The z walls are visible ice:** outside the world in z (z < 0, z > 511) the map draws a polar ice shelf a few
  blocks above sea, starting right at the wall, not ocean. These ice tiles are drawn at every height (unlike the
  in-world far land, hidden at ground level). Walking at z = 2 he sees an ice edge, and from orbit
  the poles read as "the end". Still picture-only: the wall itself is unchanged.
- **Fog** follows a pinned curve: today's 40/88 at walking height near sea level, growing with h to cover the far
  land and then the whole globe; `setSubmerged` restores the altitude value, not the constants. The far plane
  grows with h (globe limb at about R + h + R). The near plane may grow with altitude for depth precision.
- The sky dome fades from sky blue to a deep space colour with altitude. A soft atmosphere glow at the limb is
  nice-to-have.
- **Graphics switch**, phrased like the other rows: "See far away when flying high (slower)", default on. Off:
  no far land, fog capped as today, ceiling stays 312; wrap and curvature remain.

### C4. Going up

On wrap worlds with the far-land switch on, the ceiling rises from `height + 56` (312) to **600**. Vertical fly
speed gets an altitude boost, scaled by how steeply he flies (`1 + (boost − 1)·iy⁴`, so a diagonal glide still
lands where he aims); horizontal speed is unchanged. Target: from typical ground height (y ≈ 140) to
the ceiling in ≈ 12 s at the default tier (2), and correspondingly faster at higher tiers. The plan picks the
curve; the boost may start below the world top because it only affects vertical motion. New chunk enqueues pause
above an eye height of about 450, where the far land covers the ground; streaming resumes on the way down.

## 6. What existing v3 worlds will see

Their blocks don't change. At the seam: in some places an ocean strait, in others a land step (up to 43 blocks
on the worst seed of 200), sea ice that ends in a straight line, seabed steps, caves that end in flat walls if
dug under the seam. Light and sun-shadows flow across the seam (cosmetic). Measured on five seeds: no lava
touches seam air; ocean water touches roofed cave air under the seabed in 4 of 5 seeds and floods those caves
the first time the area loads (harmless; a change in the world, accepted).

## 7. Verification (instruments that must be able to go red)

Every test is shown failing against a deliberately broken build, or against `main`, before it counts; the plan
names the breakage for each.

1. **v3 frozen:** a committed literal hash, generated at bc8e007, of all 1024 chunks for 3 seeds through the
   `generateChunk` dispatcher with gen 3, plus `spawnV3` and `worldProfile(3)`. ~12 s, explicit 60 s timeout.
   Red: perturb one v3 constant.
2. **v4:** v4 == v3 for every column with dSeam ≥ 16; within dSeam < 4 for every in-world z: water surface, no
   ice, level seabed across the seam, no `Capture.kind === 2` cells, no suppressed feature present. Red: plain
   v3 (cave cells near the seam: 30–48 k per seed), and a column-centre fade variant (leaks into 493–495).
3. **Wrap core:** `getBlock(x) == getBlock(x ± 512)` asserted on a non-air cell; `setBlock(−1, …)` lands at 511;
   `wrapX(−1e−14) === 0`; v1/v2 worlds checked against literal expected values (AIR at x = −1 and 512, writes
   ignored, `inBounds` unchanged).
4. **Seam neighbourhood:** a torch at x = 511 lights x = 0; a tall block at x = 511 shades chunk 0 (x = 0..13)
   like an interior chunk, on both the main-thread and the worker meshing path; meshing chunk 0 beside a solid
   chunk 31 culls the shared faces.
5. **Liquids:** a test world with an ocean ring circling the seam settles within an iteration cap (failure is an
   assertion, not a hung suite); water flows across the seam like across any border.
6. **Streaming:** driving the real `GameLoop`, a player in chunk 31 wants, meshes and keeps chunk 0 through both
   enqueue paths.
7. **Canonical out:** place, break, a TNT blast spanning the seam and an area crack each produce a non-empty op
   set containing the across-seam cell (e.g. 511 from a hit at x = −1), all with 0 ≤ x < 512; the mp e2e sees
   them accepted and no 4xxx resync close.
8. **Multiplayer:** local `mcserver` on a temp DB: a client crossing the seam is rendered by the other with no
   per-frame x jump above a few blocks; old-gen hello on a v4 world → 4005; a stale old-gen hello with the same
   id as a live session → 4005 and the live session untouched (Go test); a v3 world still joins.
9. **Old bundle safety:** the live bundle (staging c4ed8d3) opening gen-4 solo fixtures (local-only, cloud-only, both equal,
   local newer, diverging with no stamp, zero chunks local, zero chunks cloud) in headless Playwright with all
   non-localhost requests blocked: no chunk key of that world changes or disappears and nothing is PUT to that
   world's id (forks and stamps are allowed). Red: a mutated `main` that autosaves on load.
10. **New bundle fail-closed:** the same fixtures with `genVersion: 99`: refused with the message, and **nothing**
    written (no fork, no stamp). Red: `main` (forks on the diverging fixture).
11. **Save guard:** a snapshot with a cx = 32 or cx = −1 chunk is refused whole and no key changes. Red: `main`.
12. **Picture:** headless Playwright at a local vite (port per run, save API pointed at a dead local address,
    non-localhost requests aborted): pixel diff of a seam crossing (511.9 → 0.1) no larger than an interior
    crossing (255.9 → 256.1), clouds off; screenshots at y = 140, 256, 400, 600; walking at z = 2 looking out;
    flying into the z wall at y = 600; a v2 world unchanged against `main`.
13. **Bend math:** TS twin vs GLSL (render a probe); the reach invariant (< 0.05 block) across y; a low-h case
    (h ≤ 0.2, tolerance ≤ 0.005) that is red against the literal formula; `uCurve = 0` and `uSquash = 0` give
    exactly the input; the disc-edge test: far land with raw height +136 at the disc edge stays below the limb
    for camera y from 130 to 600.
14. **Perf** (existing bench, xvfb): ground-level walking on a v3 world within 5 % of `main`; flying up from the
    ground to 600 at tier 2; flying horizontally at the ceiling at tier 5 for 10 s — each within the existing
    frame budget.
15. **Docs:** `docs/planet.md` (new: the model, the rollout, the known limits), plus `worldgen.md`,
    `movement.md`, `multiplayer.md`, `protocol.md`, `persistence.md`, `performance.md`, `bots.md`,
    `server/README.md`.

## 8. Working rules for the implementation

- The worktree has **no `.env.local`** (removed at gate 1: the copy pointed the dev server at the production save
  API). Every manual run, script and test starts its own vite with the save API pointed at a dead local address
  and aborts non-localhost requests. The atlas (`public/atlas.*`, gitignored build output) is produced by the
  repo's own build step or served from the main checkout by a test route, never committed.
- Never touch the production site, the live server, the live tunnel or live bots. Multiplayer tests start their
  own `mcserver` on a temp DB.
- Stage explicit paths only; reviewers leave probe and memory files in the tree (`.claude/agent-memory/`).
