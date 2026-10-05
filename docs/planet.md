# Planet worlds

Worlds made with generator 3 or 4 wrap east–west and look like a small planet when you fly high. It is a fake:
the game stays flat and axis-aligned; only the picture curves. Design: `docs/superpowers/specs/2026-10-04-planet-worlds-design.md`.

## Which worlds

- **Wrap worlds** are worlds whose `genVersion >= 3` (`worldWraps` in `src/engine/world/generation.ts`). x = 511 is
  next to x = 0; z still ends at walls (0 and 511). Nothing is stored: wrapping is derived from the generator.
- **v1/v2 worlds** (64-high and the placeholder tall generator) keep their four edge walls and none of this.
- **Generator 4** (new worlds, solo and multiplayer) is generator 3 plus a seam band: within 16 columns of x = 0
  the terrain is pushed under the sea with a level floor at the seam, sea ice fades out raggedly, caves, ravines
  and air pockets fade out, and geodes are clipped. The banks wander along z, so the strait reads as natural
  water. Outside the band v4 is v3 block for block.
- **Generator 3 is frozen.** A committed fingerprint (`src/engine/world/v3/frozen.test.ts`) fails on any change to
  a v3 block, `spawnV3` or `worldProfile(3)`. Saves store only edited chunks; everything else is regenerated from
  the seed, so a drifting v3 would move Noah's builds onto different ground.

## Existing (gen-3) worlds and their seam

Their blocks don't change. Where the two edges meet there may be an ocean strait, or a land step (up to 43
blocks on the worst of 200 seeds measured), sea ice ending in a straight line, seabed steps, or caves ending in
flat walls if dug under the seam. Light and sun shadows flow across the seam. Water touching a cut cave under the
seabed floods it the first time that area loads (harmless; a change in that world, accepted).

## Game space and render space

- **Game space** is canonical: block x in 0…511, chunk cx in 0…31, player x in [0, 512). Everything stored, sent,
  used as a key or compared is canonical. `World` wraps lookups (`resolve`, `getBlock`, `getChunk`); `inBounds`
  stays strict (canonical only) so unconverted code treats the seam as a wall instead of corrupting data.
- **Render space** is unwrapped around the camera: the camera's render x = player x + 512 · lap, and every object
  is drawn at its nearest image. Crossing the seam never makes anything jump.
- Saves refuse a snapshot with a chunk outside 0…31 (it would make the world unopenable); player x is wrapped on
  save. See `docs/persistence.md`.

## The picture

- **Curvature** starts from sea level (y 120): the radius is the one whose horizon is 230 blocks from the camera's
  height, so the ground looks flat when walking (≈ 3 blocks of drop at the 88-block fog), hills show a gentle
  curve, and from y 600 the world is a small globe. Long builds seen from high up droop a little (accepted).
  Within reach (6 blocks) the bend moves nothing by more than 0.05 block, so aiming is unchanged.
- **Far land**: beyond the chunk ring, a low-detail land built from the whole-world map (one texel per column) shows
  the rest of the planet. Edited chunks, including ones saved in earlier sessions, are drawn in their real colours,
  so builds show from orbit. Beyond the z walls the map draws polar ice at every height (while the switch below is
  on), so the wall reads as an ice edge.
- **Going up**: on a wrap world with "See far away when flying high (slower)" on (Graphics), the ceiling is y 600
  (otherwise 312). Vertical fly speed gets an altitude boost (straight up from y 140 to 600 in about 12 s at the
  default fly speed); it is scaled by how steeply you fly, so a diagonal flight still lands where you aim.

## Multiplayer and bots

- The server hosts gen {3, 4} and refuses (4005) only a client older than the world, before any takeover. It never
  wraps: clients send canonical coordinates, and anything else is a 4003 resync.
- A friend crossing the seam glides (pose interpolation goes the short way round).
- **Old and new clients never share a wrap world** (they would fight over water at the seam). The rollout is in
  `server/README.md`, "Planet worlds rollout": server, then bots, then site with `MC_MIN_CLIENT=2`; rollback resets
  `MC_MIN_CLIENT` and rolls site and server back together.
- Bots: the SDK wraps edits and steering; brain2 follow and perception measure the short way. Explore, the
  landscaper, the town bot's site search and brain2 gestures still use plain distances.

## Known limits

- Gen-3 worlds keep their imperfect seam (above).
- Clouds are sampled in render space: after laps around the world, two players no longer see identical clouds.
- Bots other than brain2 follow may walk the long way round near the seam.
- Render x grows by 512 per lap; float32 precision costs about 0.001 block at ~20 laps and 0.004 at ~100, so it only matters after hundreds of laps in one session (a fresh world load resets the lap).
- An old (pre-planet) bundle that opens a gen-4 world shows "Couldn't open … Nothing was changed", or a blank screen
  for a world with no saved chunks; it never changes or deletes that world's saved chunks (it may make a "copy from
  this device" fork). Fixed by reloading into the new bundle.
