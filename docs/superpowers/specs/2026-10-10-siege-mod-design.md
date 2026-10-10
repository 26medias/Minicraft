# The Treasure Siege mod, single player (spec B)

Status: v2, after gate 1 (four reviewers: rigour, engine, boundaries, the child). 2026-10-10. Branch `mobs`.
Parents: `2026-10-09-siege-overview-design.md` (decisions D1–D9, rules, numbers; this spec **supersedes its numbers and
its mob and defence list**) and `2026-10-09-mod-system-design.md` (spec A, built: packs, Mod API v1, hosts, tracked index,
solo treasure, Mods panel; `docs/mods.md`). Scope: single player. Multiplayer is spec C.

## 1. Goal and scope

**Goal.** Noah switches "Treasure Siege" on in a solo world, places his Treasure Block, researches and crafts automatic
defences, and defends the block against waves of mobs that walk and climb to it. A wave that mines the treasure for 10 s
blasts it, ends the wave, and returns the block to him.

**In B:** engine verbs (Mod API v2: mobs, effects, sound, map markers, HUD rows) (§4); the `siege` pack (§5); the
director, mob AI and path-finding, defences, the treasure attack (§6–§8); shipping the pack with goldens, simulation,
e2e, docs (§9–§10).

**Cut from B after gate 1 (postponed to a follow-up "B.2", all additive rows plus two nav kinds):** the Mole (digger),
the Bat (flyer), the Sky Cannon, research tiers 4–5, the Claw and Wing drops, `mob_groan`, the `hint` HUD row. The pack
format and Mod API keep room for them (move kinds `digger`/`flyer` are reserved names in `MobDef`). **Cut by D-rule
"when in doubt, remove":** the Spider is renamed **Crawler** (a small round purple beetle with six legs), original art.
**Not in B:** multiplayer (C), a mod host process, saving mobs, pack-imported skins.

## 2. Rulings

| # | Ruling |
|---|---|
| B1 | Mobs are **drawn by the engine, driven by rules code**. The engine keeps only a pose to draw. |
| B2 | Mob skins and defence icons are **drawn by code** (no imported art). Names and looks are original. |
| B3 | Sounds are **synthesized** from data rows (tone, glide, noise) by a new `src/audio/synth.ts`; the blast reuses the `tnt` file. |
| B4 | A wave **begins only while the player is within 50 blocks of the treasure**. Gates are 35–50 blocks from the treasure, so a gate is at most ~100 blocks from the player (inside the data ring of 128; the gate is a **tall beam** seen from home). Until then the line reads "A wave is waiting at your treasure." (no countdown, no repeat toast). |
| B5 | A mob whose own cell or next cell reads −1 **holds still**. If the treasure's cell reads −1 the wave holds. |
| B6 | **A wave in progress is dropped when the game closes**: mobs are not saved; on load the director is `idle` with a fresh countdown and the treasure is safe. |
| B7 | Mobs never hurt, collide with or block players; players cannot hit mobs. |
| B8 | **Caps: 20 live mobs, 3 gates, 260 drawn boxes in total** (the renderer refuses past it). No gore: a beaten mob puffs. |
| B9 | **The treasure blast breaks blocks only from wave 3** (tuning `blastBreaksFromWave`). In waves 1–2 the treasure still "falls" (visual and sound, the block returns to the inventory, the zone ends) but **no block is removed**. From wave 3 it is the radius-3 TNT sphere. *Julien asked for a dynamite blast; this softens the first waves for a seven-year-old. One number, `blastBreaksFromWave`, restores the original behaviour (set it to 1).* |
| B10 | `siege` is added to `SHIPPED_PACKS`, **off by default in every world**. The Esc entry is named after the pack ("Treasure Siege") while exactly one pack ships; with two or more it reads "Mods". |
| B11 | All numbers live in `mods/siege/tuning.ts`; the pack storage key `tuning` may override them (validated and clamped; a bad value falls back to the default). |
| B12 | **Persisted formats are frozen at release** and carry `v: 1`: the storage keys `director`, `ammo`, `tuning`, the research ids. An unknown or malformed value reads as defaults/`off`. |
| B13 | Rules use **expansion counts, not a clock**: `api.now()` is mod time (`ticks × 100`) and never moves inside a tick. The sim measures wall time per host step itself. |
| B14 | The first warning is **90 s** (waves 1–3), **45 s** from wave 4. |

## 3. Names, theme and the story

| Defence | Kind | Tier |
|---|---|---|
| Pebble Shooter | fixed aim, wide cone | 1 |
| Berry Turret | auto aim | 1 |
| Pop Mine | touch mine | 1 (needs a Bone) |
| Arc Cannon | auto aim, lobbed, splash | 2 |
| Big Berry Turret | stronger auto turret | 3 |

| Research (tier) | Unlocks | Needs |
|---|---|---|
| Shooters (1) | Pebble Shooter, Berry Turret, Pop Mine | `iron_ore` 8, `stone` 24 |
| Cannons (2) | Arc Cannon | `iron_ore` 16, `gold_ore` 4, `bone` 6 |
| Big Berries (3) | Big Berry Turret | `copper_ore` 16, `gold_ore` 8, `string` 6 |

| Mob | Move | From level | Drop |
|---|---|---|---|
| Zombie | walker | 1 | bone |
| Runner (fast, red) | walker | 2 | bone |
| Crawler | climber | 2 | string |

**Reachability rule (tested):** a drop is available at a level strictly lower than the research that needs it
(`bone` at L1 for Cannons; `string` at L2 for Big Berries). A unit test walks the whole tree using only drops that can
already appear and asserts that L3 is reachable.

Story, in Noah's words: put down your Treasure Block (the toast says "Mobs will walk to this block. Build a safe home
around it!" the first time); learn "Shooters"; the research toast shows the new things ("You can make a Pebble Shooter,
a Berry Turret and a Pop Mine!"); craft a Berry Turret; the first defence craft says "Waves are coming! Keep your
Treasure Block safe."; a horn, a tall purple beam appears where the gate is, "A wave is coming!" in big letters; zombies
walk out; your turrets pop them into smoke and they drop bones; the next research brings bigger defences and meaner mobs.

## 4. Engine: Mod API v2 (new verbs)

Each verb touches four places (spec A recipe): `HostDeps`/ports, `ModApi` in `types.ts`, the fake host (it **records**
every call and exposes them to tests), a case in `api-suite.ts`. A first serial slice **B0** lands the whole contract
(types, `PackDef` rows, `check.ts`, signatures, fake-host recording ports) before parallel work starts.

| Group | Verb | Meaning |
|---|---|---|
| Mobs | `mobs.spawn(model, x, y, z, { yaw? }): number` | A new drawn entity; returns its id, **−1 when over the box cap**. x is canonicalised (`canonX`). |
| | `mobs.move(id, x, y, z, yaw)` | Pose at the end of this tick; the renderer interpolates over 100 ms (wrap-aware). A jump over 8 blocks snaps. **Yaw convention: 0 looks at −z; yaw = atan2(−dx, −dz).** |
| | `mobs.hurt(id)` | 200 ms red flash. `mobs.remove(id, 'puff'\|'silent')`; `mobs.clear()`. |
| Effects | `fx.shot(from, to, { speed, look, arc? })` | A visual projectile; damage is rules code. Flight advances only in the unpaused tick branch. |
| | `fx.puff(x, y, z, { color?, n? })` | Smoke/sparks (≤ 24 live). |
| | `fx.blast(x, y, z, { radius? })` | Visual and sound only (sparks, a flash mesh, `tnt` with a gate-exempt call so a mine cascade cannot silence the treasure blast). |
| | `fx.cracks(key, cells \| null, stage)` | Crack overlay (stage 0..9) under `mod:<pack>:<key>`. |
| Sound | `sound.play(name, x?, y?, z?, { gain? })` | A pack `SoundDef` or `tnt`; positional gain (range 32, entity centres, wrap-aware); 8 per second per name. |
| Map | `markers.set(key, { x, z, label, color } \| null)` | A square and label on the M map (solo has no minimap). |
| HUD | `hud.line(playerId, text \| null, { row?, color?, big? })`, `hud.bar(playerId, f \| null, { row?, color? })` | Rows keyed by `row`, stacked per mod; `big` = large centre-top text for the warning. |

New pack rows (`PackDef`): `mobModels`, `projectiles`, `sounds`, plus `MobDef`/`DefenceDef` live in `mods/siege/` (rules data, not engine).

```ts
type MobModelDef = { name: string; scale: number; boxes: readonly MobBox[]; };   // 1 unit = 1/16 block, integer box sizes
type MobBox = { role: 'body'|'head'|'armL'|'armR'|'legL'|'legR'|'leg0'|'leg1'|'leg2'|'leg3'|'leg4'|'leg5'|'static';
	size: [number, number, number]; pos: [number, number, number]; pivot?: [number, number, number];
	color: number; accent?: number; marks?: readonly { face: 'front'|'top'|'side'; rect: [number, number, number, number]; color: number }[] };
type ProjectileDef = { name: string; size: number; color: number; glow?: boolean };
type SoundDef = { name: string; segments: readonly { wave: 'sine'|'square'|'sawtooth'|'noise'; f0: number; f1?: number; dur: number; gain: number; delay?: number }[] };
```

**Engine parts (new code):**
- `mob-renderer.ts`: one `THREE.Group` per entity; shared box geometry; **two prebuilt planet-wired materials per model
  (normal and hurt) swapped on `mesh.material` — never `clone()`** (a clone drops `onBeforeCompile` and makes a 2nd shader
  program: measured 9 → 10 programs, a 75–89 ms first frame, bend error up to 4 blocks); the hurt texture is a second
  red-shifted `DataTexture` (a colour tint would turn green to brown); `wirePlanet(m, { squash: true })`;
  `frustumCulled = false`; `RENDER_SPACE.renderX` applied every frame; the texture nets are **packed by the engine** in a
  power-of-two `DataTexture` (equal-size equal-colour boxes share a rect), `NearestFilter`, no mipmaps, `SRGBColorSpace`,
  `flipY` false; pose interpolation by wall clock, frozen while the game is paused; role animation (legs and arms swing in
  opposition from displacement speed, `leg0..5` alternate tripod gait, `static` none); `warm()` on first build (when the
  pack is switched on): one probe per model/texture/geometry, plus a spark, puff and flash mesh, at y −1000, 30 ticks.
  It does not use `RemotePlayers`, `SkinTextures` or `SKINS`.
- Effects: `ParticleSystem.spawnPuff/spawnBlast` over the shared spark geometry; a shot-mesh pool (≤ 24);
  `CrackOverlay` gets `clearPrefix(prefix)` and `retain` skips `mod:` keys (the host calls `clearPrefix` on pack-off and
  dispose); effects tick in the unpaused branch of `tickBody`.
- Sound: `src/audio/synth.ts` (a frequency glide with `exponentialRampToValueAtTime`, one lazily built 1 s white-noise
  buffer, `sawtooth`), `GameAudio.at(name, x, y, z, range = 32)` without the +0.5 block-centre offset, names pushed to
  `window.__soundLog` for e2e.
- Map: `WorldMap.draw` gets a `modMarkers` argument and `drawModMarker`; `main.ts` passes `modHost.markers()`.
- HUD: `ModHud` rows with colour and `big`.
- Host cleanup: on `markStopped`, pack-off and dispose the **host** clears the pack's mobs, markers, `mod:<pack>:` cracks
  and **every** HUD row (not only the main line), so a crashed pack leaves nothing frozen on screen.

## 5. The `siege` pack content (mods/siege)

`usesTreasure: true`. `trackedBlocks`: all five defence rows (incl. `pop_mine`). `mods/siege/ids.json` and `ids.lock.json`
start as `{}` (the generator fails with ERR_MODULE_NOT_FOUND without them; documented in `mods/README.md`).

### 5.1 Blocks

Five defences are facing rows (`pebble_shooter`, `berry_turret`, `arc_cannon`, `big_berry_turret`) or empty-only
(`pop_mine`); drops `bone`, `string` are `itemOnly`. Tiles: 4 × 12 + 6 + 2 = 56 (atlas 480 → 536 of 1024). Icons are 8×7
pictures on base tiles from existing pack-licensed PNGs (`iron_block`, `copper_block`, `moss_block`); the kid-playtest
review judges the look. The **gate** is a `gate` mob model (an arch of boxes plus a tall thin purple beam, static,
unlit-bright), not a block.

### 5.2 Defences (`defences.ts`)

```ts
type DefenceDef = { block: string; label: string;
	trigger: { kind: 'touch' } | { kind: 'distance'; range: number; needLine?: boolean } | { kind: 'sight'; range: number; coneDeg: number };
	aim: { kind: 'none' } | { kind: 'fixed' } | { kind: 'auto' };
	payload: { kind: 'projectile'; damage: number; speed: number; look: string; splash?: number; arc?: number }
	       | { kind: 'blast'; radius: number; damage: number; selfDestruct?: boolean };
	rate: number;   // shots per minute; 0 = no cooldown (mine)
	ammo: number;   // 0 = unlimited
	targets: ('ground' | 'air')[] };
```

| Defence | trigger | aim | payload | rate | ammo |
|---|---|---|---|---|---|
| Pebble Shooter | sight, range 12, **cone 35°** (yaw; ±2 blocks vertical) | fixed (R turns it) | projectile 3 dmg, speed 18, `pebble` | 60 | 120 |
| Berry Turret | distance 8, line | auto | projectile 2, speed 22, `berry` | 50 | 100 |
| Pop Mine | touch | none | blast radius 2.5, dmg 20, selfDestruct | 0 | 1 |
| Arc Cannon | distance 16, **no line needed** (lobbed) | auto | projectile 6, splash 2, arc 4, `ball` | 15 | 40 |
| Big Berry Turret | distance 12, line | auto | projectile 4, speed 24, `berry` | 90 | 200 |

Recipes (`ore(x,n)` = plain or deepslate): Pebble Shooter ×2: `moss_block` 4, `iron_ore` 2 (Shooters). Berry Turret: `moss_block` 6,
`iron_ore` 4 (Shooters). Pop Mine ×3: `sand` 4, `coal_ore` 2, `bone` 1 (Shooters). Arc Cannon: `stone` 16, `copper_ore` 6,
`bone` 2 (Cannons). Big Berry Turret: `moss_block` 8, `gold_ore` 6, `string` 2 (Big Berries). The research toast names the
unlocked things (`ResearchDef.learnedText`, a new optional field).

### 5.3 Mobs (`mobs.ts`, speeds in blocks/s; player walk is 5)

| Mob | model | move | hp | speed | from L | weight |
|---|---|---|---|---|---|---|
| Zombie | humanoid, green | walker | 10 | 1.4 | 1 | 10 |
| Runner | humanoid, red | walker | 8 | 2.4 | 2 | 6 |
| Crawler | beetle: body, head, 6 legs, purple | climber | 12 | 2.0 | 2 | 5 |

Body height 2 cells for humanoids, 1 cell for the Crawler; their standable test uses their own height.

### 5.4 Sounds, projectiles

Sounds: `siege_horn` (two low `sawtooth` notes, 0.6 s), `siege_fanfare` (four rising notes), `shot` (short noise + falling
sine), `mob_hit` (quiet noise tick), `mob_pop` (rising chirp + noise), `treasure_lost` (falling sine; plus the `tnt` blast).
Projectiles: `pebble` (grey 0.12), `berry` (red 0.14), `ball` (dark 0.22), none else.

## 6. The director (`director.ts`)

State in storage key `director` = `{ v:1, state, wave, sessions, flags }`, **written only at state changes** (and at
pack-off/dispose), never on a timer: B6 restarts a reload at `idle` anyway, so a lost countdown costs nothing, and a timer
write would make the autosave a permanent saver (a measured 222 ms hitch per save with 300 modified chunks).
`sessions` increments once per load; wave seeds are `hash(sessions, wave)` (`random()` alone repeats each session).

| State | Meaning | Exit |
|---|---|---|
| `off` | no treasure placed, or no defence ever crafted | **polled once a second**: treasure placed (`treasure(0)` non-null) AND flag `crafted` → `armed` (flag set by `onCraft` of a siege defence recipe; covers craft-before-place) |
| `armed` | first countdown 2–4 min of play | 0 → `warn`; treasure gone → `off` |
| `idle` | countdown 6–12 min of play (a fresh one after every wave and every load) | 0 → `warn`; treasure gone → `off` |
| `warn` | horn, `big` HUD "A wave is coming!", gates appear (beam + `Gate` marker), countdown 90 s (waves 1–3) / 45 s | 0 and player within 50 blocks → `active`; else the row reads "A wave is waiting at your treasure."; **gate search failing for 30 s → drop the wave** (`idle`, fresh countdown, no toast) |
| `active` | mobs leave the gates over ~20 s and march | all mobs gone → `won`; treasure falls → `lost`; **treasure mined back or moved → wave ends in puffs → `off`** |
| `won`/`lost` | toast, `siege_fanfare` or `treasure_lost`, mobs/gates/markers/cracks cleared | `won` → `idle`; `lost` → `off` (the block is in his bag; nothing runs until he places it again) |

Pack switched OFF at any time: mobs, gates, markers, cracks and every HUD row are cleared (host cleanup, §4), state
→ `off`, ammo flushed. Timers run only while ticks run (the Esc menu, the craft screen, a hidden tab pause them).

- **Level** L = `researchLevel(me)` (0 → nothing starts).
- **Size** = `2 + L + floor((wave − 1) / 2)`, at most 20 alive (wave 1 = 3 zombies). Spawned one per `20 s / size` at a gate.
- **Kinds** by weight among rows with `fromLevel ≤ L`, seeded per wave.
- **Gates:** 1 at L1–2, 2 at L3. Site 35–50 blocks from the treasure at a seeded angle: loaded (`isLoaded`), standable,
  not liquid, and a **walker search from the site toward the goal returns a path or a best node within 10 blocks**; up to
  12 tries per second, sharing the expansion pool (§7). The first-ever treasure toast and the first-defence toast are
  once-only flags in `director.flags`.
- **Won:** no live mob and an empty queue. A mob stuck 4 min is removed, counted as beaten, and drops **nothing**.
- **Treasure placement** changes during `warn`/`active` end the wave (above); there is one treasure.
- **Storage failure:** if `storage.set` returns false (the 64 KiB cap) the `director` write is retried first, ammo is
  pruned (orphan keys for removed defences) and written compactly.

## 7. Mob AI and path-finding (`nav.ts`, `mobs-ai.ts`)

Pure module over a `Reader` (`block`, `isSolid`, `blockInfo`, `canonX`, `dx`, `height`). **Measured on real v3 terrain
(engine review):** `block()` ≈ 52 ns, ~35 reads per expansion with diagonals → ~390 expansions/ms; a 50-block walker path
on rolling hills: median 859 expansions (2.2 ms), p95 5584 (14.5 ms); a window of `bbox + 24` is the right size (+48 finds 3
more of 60 at 5–6× the cost); weight 1.5 on the heuristic cuts the median to 235 with a path 1 block longer; the climber finds
11 of 11 steep goals where the walker finds 5 of 11; ~25 % of random 50-block pairs have no walker path (cliffs ≥ 2, lakes).

- **Algorithm:** 3D A*, octile heuristic ×1.5, binary heap, **pooled stamped typed arrays** (no per-search allocation; ≤ 2
  searches in flight, others queue), `canonX` neighbour keys and `dx` in the heuristic (the window is built on **unwrapped
  x**), node cap 20 000 per search, **resumable across ticks**; the tick spends at most **800 expansions** (tunable, B13).
  When the cap is reached it returns the best-h node ("walk to the closest point and wait"); exhaustion marks the goal
  **unreachable** for 6 s.
- **Walker edges:** N/E/S/W and diagonals needing both orthogonals free; step up 1 with head room (the player's jump apex
  is 1.33); drop ≤ 3; standable = solid below, free feet and head cells (2 for humanoids, 1 for the Crawler); shallow
  water costs ×3 with the head free; **lava and deep water are walls**. **Climber** = walker + vertical edges where a solid
  neighbour exists (cost 1.5/block); leaves and glass are climbable walls. Bedrock and the treasure id are never edges.
- **Goal and attack use ONE predicate** `nearTreasure(cell)`: the feet cell is within the 26-neighbourhood of the treasure
  cell (|dx|,|dy|,|dz| ≤ 1). The goal is any standable cell with `nearTreasure`.
- **Replans are event-driven**, not every 2 s: when the path becomes invalid (the next 3 cells are re-read each tick,
  liquids included), on an `onBlockEdit` of kind `place|mine|blast|replace|world` within 3 cells of the path, on `overflow`
  (all), and when the goal moves. After a failed or best-node result a mob **backs off 6 s**. Mobs of one gate and kind **share a
  path** (followers walk the leader's path with up to 1 block of offset) until it is invalid. (Measured: ten stuck mobs
  replanning every 2 s would need 3× the pool.)
- **Gravity and unsticking:** a mob whose cell below is not solid falls up to 3 cells per tick and replans; a mob with no
  outgoing edge for 5 s **puffs** (counted as beaten, no drop); a mob whose feet cell is lava puffs.
- **Movement:** `speed × 0.1` blocks per tick along the path; `mobs.move` each tick; a mob whose next cell is −1 holds.
- **Treasure attack:** a mob with `nearTreasure(feet)` mines for **10 s** of mod time (one at a time; others wait around):
  `fx.cracks('treasure', [cell], stage)`, HUD `attack` row "Your treasure is under attack!" with a red bar; if that mob
  dies the progress resets.
- **Treasure falls:** from wave `blastBreaksFromWave` the cells are the radius-3 sphere (solid, hardness > 0, not bedrock,
  `block() ≥ 0`) plus the treasure cell; before it, **only the treasure cell**. `loseTreasure(0, cells)`; `fx.blast`;
  `mobs.clear()` with puffs; `lost`; toast "Your treasure fell! Put it down again." (the engine's own toast is suppressed
  by the loseTreasure path so only one shows).

## 8. Defences, projectiles, damage (`defences.ts`)

- Per tick, for each tracked defence (tracked index) in a loaded chunk with its pack on: skip while its cooldown
  (`60 000 / rate` ms of mod time; `rate 0` has none) has not passed, ammo is 0, or no target is valid. Valid = a live
  mob of a kind in `targets`.
- **Line of sight** steps `block()`/`isSolid` along the segment at 0.5 blocks, **skipping the defence's own cell and the
  target's cell**, aimed at the target body centre (y + 0.9); unloaded = blocked. `distance` with `needLine: false` (the Arc
  Cannon) does not test it. `sight`: horizontal angle between the facing and the target within `coneDeg`, vertical ±2 blocks.
  `touch`: a ground mob whose feet cell is the mine's cell, an orthogonal neighbour, or on top of it. `auto` aims at the
  target; `fixed` shoots along the facing.
- **Shot:** damage applies after `distance / speed` seconds to the target if alive; `splash` damages every mob within the
  radius of the target's position at fire time; `fx.shot`, `sound.play('shot')`; hit: `mobs.hurt`, `mob_hit`.
- **Mine:** every ground mob within `radius` takes `damage`; `fx.blast` and **no block change**; `selfDestruct` swaps to
  the spent variant. (Block placed in a mob's cell is not special: the mob is pushed out by the unsticking rule.)
- **Death:** `mobs.remove(id,'puff')`, `mob_pop`, `give(0, drop, 1, { hotbar:false })` and a merged toast "+1 Bone".
- **Ammo:** one storage key `ammo` = `{ v:1, e: [[x,y,z,left],...] }` of the entries below full; the in-memory table is flushed **when a
  defence runs empty or is refilled, when a wave ends, and on pack-off/dispose**; never per shot. Closing the game
  mid-wave refills (B6). Empty → the gray variant; the first empty per world toasts "<label> is empty. Dig it up and put it
  down again." Re-placing creates a full entry (kind `place|replace`); `rotate` changes nothing; a removal deletes the entry.
  Orphan entries are pruned when the pack goes on.
- **Cap:** none on placed defences (YAGNI); per tick the scan is over tracked defences × live mobs (≤ 20).

## 9. Words, map, HUD (kid-facing)

HUD rows: `wave` ("Wave 3: 7 left", `big` for "A wave is coming!"), `attack` (red bar). M map markers: `Gate` (purple, per live gate)
and `Treasure` (gold). Toasts in order of the story: treasure placed (first time), research learned (names the new things),
first defence, wave won, treasure fell, "+1 Bone". The Esc entry and the panel title read "Treasure Siege" (B10); the blurb:
"Monsters walk to your Treasure Block. Build things that pop them." Reading level: short words, no "ammo", no "mod".

## 10. Shipping, goldens, tests, release

### 10.1 Slices and waves

| Slice | Content |
|---|---|
| **B0** (serial) | the contract: `types.ts` (PackDef rows, `MobModelDef`…, ModApi v2), `definePack`/`check.ts` rules for the rows, fake-host recording ports + `FakeOpts.mods`, test-pack selection helper by name; generalise `mods/_test/pack.test.ts` ("only the pack module imports its ids.json"); fix the ~19 root tests that assume the test pack is the only compiled pack (select `ACTIVE_PACKS.find(p => p.name === 'probe')`; "off in the world" = every compiled pack off) |
| B1 | `mob-renderer.ts` + skin/net packer + role animation + hurt + warm (new files; the puff by injected callback) |
| B2e | engine fx: `particles.ts`, `crack-overlay.ts`, `game-audio.ts`, `synth.ts`, `mod-hud.ts`, `world-map*.ts` |
| B3 | `mods/siege/*` content: blocks, tiles, ids, research, recipes, models, sounds, `tuning.ts`, stub rules |
| B4a | `nav.ts` + tests (needs only the `Reader`) |
| **B2h** (serial) | host wiring: `api.ts`, `host-browser.ts`, `host-fake.ts`, `api-suite.ts`, `main.ts` (incl. B1's wiring), `docs/mods.md`, host cleanup |
| B4b | `director.ts`, `defences.ts`, `mobs-ai.ts`, `rules/index.ts` + unit tests + `siege.sim.test.ts` |
| B5 | ship: flip `SHIPPED_PACKS`, goldens, atlas, check-dist positives, e2e, perf, docs, final review |

Waves: B0 → {B1, B2e, B3, B4a} parallel → B2h → B4b → B5. The pack is **not** in `ACTIVE_PACKS` until B5, so waves stay green.

### 10.2 Goldens (the guard stays honest)

Recapturing the golden from the changed tree would prove nothing about the core. Instead: (1) `vitest.nopack.config.ts` aliases
`src/mods/shipped` to an empty list, so the existing nopack suite keeps its **unchanged** golden (measured: 33 red → 1 red, the atlas hash);
(2) the atlas golden becomes a **per-core-tile pixel hash by name** from a `build-atlas` run with no shipped packs (`MC_NO_SHIPPED=1`), because every siege
icon edit moves 472 of 480 core tile positions; (3) a **third project** "shipped, flag off" asserts: the core part equals the golden (ids 0–1009 hash, core derived
textures, core recipes, rows, tabs) and an explicit **allow-list of siege additions** (blocks ≥ 1100, recipes, tabs, the R row, the Esc entry name, SDK
`blockNames`/`CRAFTED_ONLY`). `check-dist` gains positive checks (dist/atlas.json holds `siege_*` tiles; the bundle holds the pack) and still fails for the test pack.
`npm run dev` and `npm test` get a `predev`/`pretest` that builds the atlas if missing (a stale or absent `public/atlas.*` crashes with
"Atlas missing tile siege_…"); the SDK `CRAFTED_ONLY` stays the effective set (core + compiled packs) and its parity test computes it.

### 10.3 Tests (each shown red on a broken build)

- Nav on the fake host: each kind; wrap seam (unwrapped window); −1 holds; cap returns the best node; unreachable backoff; lava/deep water walls; walker 1-wide holes; climber glass/leaves; bedrock/treasure never an edge; pooled arrays (no per-search allocation); expansions per tick ≤ 800; shared path for followers; **ten sealed-goal mobs stay within the pool**.
- Director with `step()` (not `clock.advance`, which does not move mod time): every transition above incl. craft-before-place, treasure mined back during `active`, `lost` → `off`, pack-off mid-wave clearing everything, gate-search 30 s fallback, B4 hold text, B6 reload → `idle`, seeds differ per session, **10 idle minutes make zero `out.dirty` writes except transitions**.
- Defences: each trigger/aim/payload on a scripted world; LOS skipping own and target cells; cone yaw and vertical; cooldown; ammo to 0 → gray → refill on re-place; rotate does not refill; flushes only at the listed moments; `rate 0`.
- Treasure attack: 10 s, one miner, reset on death, blast cells (soft before `blastBreaksFromWave`, sphere after, keeps bedrock), `loseTreasure` result, the single toast, state `lost`.
- **Reachability test** of the research tree with drops.
- Renderer: model → boxes/nets/texture, role animation phase, hurt = swap not clone (program count unchanged), cap 260 boxes, dispose frees, `warm` draws.
- Verbs: a shared-suite case each on both hosts; host cleanup clears everything on `markStopped`.
- No-pack parity (§10.2) and the zero-cost promise: with the pack off no mob renderer, listener, index or marker is built (a counter).
- **Simulation** `siege.sim.test.ts` (vitest, not only a script): real rules on `createFakeHost({ packs: [siege] })` with a real `World` of `loadFlat` chunks, a scripted player; the bot crafts through the real `applyCraft`/`give`; asserts: wave 1 (3 zombies) vs 1 Berry Turret is won with the treasure intact; wave 1 with a crafted-but-not-placed defence is lost within 60 s of arrival and the early crater is **soft**; **a bot reaches L3 using only wave drops**; no wave over 6 min of mod time; wall time per `fake.step` (measured by the test with `performance.now()`) stays under 8 ms median.
- **E2E** (Playwright, headless, muted, own port, API blank): the pack is shipped, so no devpack atlas. `tuning` (fast timers) is injected with `page.addInitScript` patching the world's meta record `mods.storage.siege.tuning` **before** load (patching after load would be overwritten by the pagehide flush). Switch on, place the treasure, research, craft and place a Berry Turret, see the gate marker on the M map, a zombie appear, die, drop a bone; a second run with no defence placed: the treasure falls softly and the block returns. Screenshots read.

### 10.4 Performance gate

`perf:bench` headless with a scripted 20-mob wave: the added draw calls ≤ 260 (measured baseline 168; 20 mixed mobs + 3 gates measured +162; the cap is by boxes), p95 frame time within +10 % of the same phase without a wave (informational column; software GL is noisy, so compare only against a baseline taken the same way).

### 10.5 Release (docs/siege.md; nothing is done by this spec)

`mobs` branched from staging and also carries spec A, kingdoms, geotags and roads (none live): merging ships all of them. Steps:
1. Merge to staging; `npx tsx scripts/check-mod-ids.ts --base staging`, `npm run build-atlas`, `npm test`, `test:bot`, `bots:test`.
2. **API first**: `./deploy.sh` then `./deploy.sh --verify` (must print `modsField 1`).
3. Site: build in a clean worktree as in `server/README.md` "Kingdoms rollout" step 1; `check-dist`.
4. Upload assets, **then `atlas.png` and `atlas.json`** (no-cache), **then `index.html`**; purge `/minicraft/`. (New bundle + old atlas crashes every world: "Atlas missing tile siege_…". Old bundle + new atlas works: tiles are by name.)
5. Verify: `curl …/atlas.json | grep -c siege_pebble_shooter_front` prints 1.
6. Bots and server: no new step (CatalogMax stays 1009; no wire change; packs are off in multiplayer).
7. The siege is OFF by default; "Treasure Siege" appears in the Esc menu of every solo world.
Rollback is safe for terrain; pop mines and shooters turn invisible and walk-through in an old build.

## 11. Risks and accepted limits

- **Balance** needs Noah: first values in `tuning.ts` (B11); a sealed box around the treasure beats every walker wave (stuck mobs are "beaten", no drop) — accepted, and a fine child strategy.
- **Soft early blast** (B9) differs from the request; one number restores it.
- **Path cost** is bounded by the pool (B13) and measured by the simulation; weak tablets may need a smaller pool (tunable).
- **Draw cost** is bounded by the 260-box cap.
- **Persisted formats** freeze at release (B12).
- **Mobs vanish on reload** (B6); ammo refills on reload (§8).
- **Seams**: planet worlds wrap east–west; all positions canonical, windows unwrapped; tested.
