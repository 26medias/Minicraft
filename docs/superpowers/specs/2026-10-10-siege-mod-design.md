# The Treasure Siege mod, single player (spec B)

Status: draft for gate 1, 2026-10-10. Branch `mobs`. Parents: `2026-10-09-siege-overview-design.md` (decisions D1–D9, rules,
numbers) and `2026-10-09-mod-system-design.md` (spec A, built: packs, Mod API v1, hosts, solo treasure, Mods panel).
Scope: single player. Multiplayer is spec C. This spec adds the first real pack (`siege`), the engine verbs it needs
(Mod API v2), and the rules code.

## 1. Goal and non-goals

**Goal.** Noah can switch "Treasure Siege" on in a solo world, place his Treasure Block, research and craft automatic
defences, and defend the block against waves of mobs that walk, climb, dig and fly to it. A wave that mines the
treasure for 10 s blasts it like TNT, ends the wave, and returns the block to him.

**In B:**
1. Engine verbs for the Mod API v2: mobs (drawn entities), effects (shots, puffs, blast visual, cracks), sound,
   map markers, HUD rows (§4).
2. The `siege` pack: blocks, tiles, research, recipes, mob models, projectile looks, synthesized sounds (§5).
3. The rules: director, gates, mob AI and path-finding, defences, projectiles, treasure attack and blast, drops (§6–§9).
4. Shipping the pack in the build (default OFF per world), goldens, balance tuning, docs, e2e (§10, §11).

**Not in B:** multiplayer, a mod host process, the server (spec C); player combat; health for the player; mob damage to
players; saving mobs; pack-imported skins (§5.3); new game modes; day/night.

## 2. Rulings

| # | Ruling |
|---|---|
| B1 | **Mobs are drawn by the engine and driven by rules code.** The engine keeps no mob state beyond a pose to draw; paths, hit points, timing and damage are rules code. |
| B2 | **Mob skins and defence icons are drawn by code** (no pack-imported art): licence-clean, buildable now. Names and looks are original (no Plants vs. Zombies names or art). |
| B3 | **Sounds are synthesized** from data rows (tone and noise segments) through the existing `tone()` path; the blast reuses the `tnt` file. No audio file and no licence question. |
| B4 | A wave **begins only while the player is within 80 blocks of the treasure** (so the ground it needs is loaded); until then the countdown holds at 0:10 and a line says "Go home! A wave is coming." |
| B5 | A mob whose own cell or next cell reads −1 (unloaded) **holds still**; it never falls or walks into the unknown. If the treasure's cell reads −1, the whole wave holds. |
| B6 | **A wave in progress is dropped when the game closes** (mobs are not saved). The wave state returns to "idle" with the countdown restarted; the treasure is safe. |
| B7 | Mobs never hurt players and never collide with them. Players cannot hit mobs. A mob can be seen through walls only as far as the renderer shows it (no X-ray). |
| B8 | **Cap: 20 live mobs, 3 gates.** No gore: a beaten mob "puffs" into smoke. |
| B9 | The treasure blast is the radius-3 TNT sphere (122 cells) and **breaks blocks** (builds near the treasure can be damaged); `loseTreasure` writes the cells. The warning, the gate marker and gentle early waves are the counterweight. |
| B10 | Ship `siege` in `SHIPPED_PACKS`, **default OFF in every world**; turning it on is done in Esc → Mods (A8, A14). The no-pack goldens become "siege compiled but off" (§10.2). |
| B11 | Wave and mob numbers live in one file, `mods/siege/tuning.ts`, and may be overridden by the pack's storage key `tuning` (so tests and balancing do not need a rebuild). |

## 3. Names, theme and the player story

Original names (the player is 7; plain words):

| Block / item | Kind |
|---|---|
| Pebble Shooter | fixed-aim shooter |
| Berry Turret | auto-aim turret |
| Arc Cannon | arcing cannon |
| Pop Mine | touch mine |
| Big Berry Turret | stronger auto turret |
| Sky Cannon | fast anti-air auto turret |

| Research (tier) | Unlocks |
|---|---|
| Shooters (1) | Pebble Shooter, Pop Mine |
| Turrets (2) | Berry Turret |
| Cannons (3) | Arc Cannon |
| Big Berries (4) | Big Berry Turret |
| Sky Guard (5) | Sky Cannon |

| Mob | Move | From level |
|---|---|---|
| Zombie | walker | 1 |
| Runner (fast zombie, red) | walker | 2 |
| Spider | climber | 3 |
| Mole | digger | 4 |
| Bat | flyer | 5 |

Story in Noah's words: put down your Treasure Block; learn "Shooters" in the Research tab; craft a Pebble Shooter;
the first craft says "Waves are coming! Keep your Treasure Block safe." (once); a horn sounds, a glowing gate appears
on the map and in the world; zombies walk out; your shooters pop them into smoke and they drop bones; bigger research
brings bigger defences and meaner mobs. Drops: Bone (zombie, runner), String (spider), Claw (mole), Wing (bat), all
`itemOnly` ingredients.

## 4. Engine: Mod API v2 (new verbs)

Every verb follows spec A's recipe (four places change together: `HostDeps`, `ModApi`, the fake host, the shared suite;
`docs/mods.md` is updated). All verbs are solo-host only and no-ops (return false/null) when the engine part is absent
in a test rig.

```ts
// pack content rows (spec 5)
mobModels: readonly MobModelDef[]; projectiles: readonly ProjectileDef[]; sounds: readonly SoundDef[];
```

| Group | Verb | Meaning |
|---|---|---|
| Mobs | `mobs.spawn(model, x, y, z, opts?: { yaw? }): number` | Draws a new entity of a model; returns its id, or −1 above the cap (64 entities). Position is the feet centre. |
| | `mobs.move(id, x, y, z, yaw)` | The pose at the **end of this tick**; the renderer interpolates from the last pose over 100 ms. Walk/fly animation speed comes from the displacement. A jump over 8 blocks snaps. |
| | `mobs.hurt(id)` | A 200 ms red flash. |
| | `mobs.remove(id, how: 'puff' \| 'silent')` | Removes it; `puff` spawns a smoke puff. |
| | `mobs.clear()` | Removes all (on dispose, pack off, wave end). |
| Effects | `fx.shot(from, to, { speed, look, arc? })` | A visual projectile flying `from → to` at `speed` blocks/s (a parabola peak `arc` blocks high when given). `look` names a pack `ProjectileDef`. Damage is rules code (§8). |
| | `fx.puff(x, y, z, { color?, n? })` | Smoke/spark puff (shared geometry, ≤ 24 live). |
| | `fx.blast(x, y, z, { radius? })` | The blast **visual and sound** only (no block change): sparks, a flash, the `tnt` sound with distance gain. |
| | `fx.cracks(key, cells \| null, stage)` | Crack overlay on cells (stage 0..9) under the key `mod:<pack>:<key>`; `null` clears. Visible to the local player. |
| Sound | `sound.play(name, x?, y?, z?, { gain? })` | A pack `SoundDef` or the core `tnt`; with x,y,z it uses distance gain (range 32, wrap-aware). A spam gate limits each name to 8 per second. |
| Map | `markers.set(key, { x, z, label, color } \| null)` | A labelled coloured square on the **M map** (solo has no minimap), seam-safe. |
| HUD | `hud.line(playerId, text \| null, { row?, color? })`, `hud.bar(playerId, f \| null, { row?, color? })` | Rows keyed by `row` (default `'main'`), stacked per mod; a row can have its own colour. Spec A's one line and one bar are the `'main'` row. |

`MobModelDef` (code-drawn skin, the engine builds the texture and the boxes):

```ts
type MobModelDef = {
	name: string;                       // 'zombie', 'spider', ...
	scale: number;                      // blocks per model unit (1 unit = 1/16 block)
	boxes: readonly MobBox[];
	hurtColor?: number;                 // default 0xff5050
};
type MobBox = {
	role: 'body' | 'head' | 'armL' | 'armR' | 'legL' | 'legR' | 'wingL' | 'wingR' | 'leg0'..'leg7' | 'paw' | 'static';
	size: [w: number, h: number, d: number];       // model units
	pos: [x: number, y: number, z: number];        // box centre relative to the entity origin (feet centre), model units
	pivot?: [x: number, y: number, z: number];     // rotation pivot for animated roles (default: top centre of the box)
	color: number;                                 // base colour 0xRRGGBB
	accent?: number;                               // second colour for marks
	marks?: readonly { face: 'front' | 'top' | 'side'; rect: [u: number, v: number, w: number, h: number]; color: number }[];  // eyes, stripes
};
```

Animation by role (engine, from displacement speed; no data needed): legs and arms swing in opposition, `leg0..7`
swing as a spider's gait, wings flap, `head` looks along the yaw, `static` does not move. A model with no animated role
simply glides.

`ProjectileDef = { name; size: number; color: number; glow?: boolean }` — a coloured box (shared geometry).
`SoundDef = { name; segments: { wave: 'sine' | 'square' | 'saw' | 'noise'; f0: number; f1?: number; dur: number; gain: number; delay?: number }[] }`.

**Engine parts (new code):**
- `src/engine/render/mob-renderer.ts`: owns the entities, builds one `THREE.Group` per entity from its model (shared box
  geometry per size, one `MeshBasicMaterial` per model, cloned once per entity only for the hurt flash), pose
  interpolation, role animation, `wirePlanet(material, { squash: true })`, `warm()`, frustum culling on, a hard cap of
  64 entities. The humanoid skin texture is a `DataTexture` the renderer fills from the boxes (face colours and marks);
  no PNG. It does **not** reuse `RemotePlayers`/`SkinTextures`/`SKINS` (they would leak mobs into the skin picker).
- `fx` in the particle/overlay layer: `ParticleSystem.spawnPuff`, a shot mesh pool (≤ 24), `blast` (sparks + flash
  mesh + `audio.at('tnt')`), `CrackOverlay` groups under the `mod:` prefix (never touched by `retain` in multiplayer
  code; solo calls `clearGroup` on dispose).
- Sound: `GameAudio.at(name, x, y, z, range = 32)` and a synth player for `SoundDef` (using the existing `tone()` oscillator
  path plus a short noise buffer); each segment is scheduled on the sfx bus.
- Map: `WorldMap` gets a `modMarkers` callback (like kingdoms/tags) and draws each marker with the friend-dot style.
- HUD: `ModHud` rows with colours (inline styles, as today).
- Host: `HostDeps` gains `mobs`, `fx`, `sound`, `markers` ports; `main.ts` wires them to the real renderer in solo only; the
  fake host records calls and exposes them for tests.

## 5. The `siege` pack content (mods/siege)

### 5.1 Blocks (ids 1100+, `ids.json`)

| Name | Form | Notes |
|---|---|---|
| `pebble_shooter`, `berry_turret`, `arc_cannon`, `big_berry_turret`, `sky_cannon` | facing (8 ids each) | `trackedBlocks`; front tile = the barrel/eye icon; top arrow tiles per facing |
| `pop_mine` | empty-only (2 ids) | full / spent (grey) |
| `bone`, `string`, `claw`, `wing` | plain `itemOnly` | drops; tiles for the inventory |
| (no gate block) | – | the gate is a mob-model entity, not a block |

Tile count: 5 facing rows × 12 + 6 + 4 = 70; the atlas has 480 now (pack check prints the margin; limit 1024).
Icons are 8×7 arrays drawn on pack-sourced base tiles (e.g. `iron_block`, `copper_block`, `moss_block`) through
`facingTiles`/`emptyOnlyTiles`/`plainTile` (spec A §3.3); the kid-playtest review judges the look.

### 5.2 Research and recipes (tab ids `siege:research`, `siege:defence`)

Ingredients are cheap core blocks plus drops; research needs only core blocks (so the first research is always
reachable). First values (tunable in `tuning.ts`):

| Research (tier) | needs | requires |
|---|---|---|
| Shooters (1) | `iron_ore` 8, `stone` 24 | – |
| Turrets (2) | `iron_ore` 16, `gold_ore` 4, `bone` 6 | Shooters |
| Cannons (3) | `copper_ore` 16, `redstone_ore` 8, `string` 6 | Turrets |
| Big Berries (4) | `gold_ore` 16, `diamond_ore` 4, `claw` 4 | Cannons |
| Sky Guard (5) | `diamond_ore` 8, `lapis_ore` 8, `wing` 4 | Big Berries |

| Defence (count) | needs | requires |
|---|---|---|
| Pebble Shooter (2) | `moss_block` 4, `iron_ore` 2 | Shooters |
| Pop Mine (3) | `sand` 4, `coal_ore` 2, `bone` 1 | Shooters |
| Berry Turret (1) | `moss_block` 6, `iron_ore` 4, `bone` 2 | Turrets |
| Arc Cannon (1) | `stone` 16, `copper_ore` 6, `string` 2 | Cannons |
| Big Berry Turret (1) | `moss_block` 8, `gold_ore` 6, `claw` 2 | Big Berries |
| Sky Cannon (1) | `iron_ore` 12, `diamond_ore` 2, `wing` 2 | Sky Guard |

(`ore('x', n)` helpers accept the plain or the deepslate ore.) Levels L = highest owned tier (spec A `researchLevel`).

### 5.3 Defences: parts (data rows `defences.ts`)

```ts
type DefenceDef = {
	block: string; label: string;
	trigger: { kind: 'touch' } | { kind: 'distance'; range: number } | { kind: 'sight'; range: number; cone: number };
	aim: { kind: 'none' } | { kind: 'fixed' } | { kind: 'auto' } | { kind: 'arc'; spread: number };
	payload: { kind: 'projectile'; damage: number; speed: number; look: string; splash?: number; arc?: number }
	       | { kind: 'blast'; radius: number; damage: number; selfDestruct?: boolean };
	rate: number;       // shots per minute; 0 for a mine
	ammo: number;       // 0 = unlimited
	targets: ('ground' | 'air')[];   // which mobs it can hit
};
```

| Defence | trigger | aim | payload | rate | ammo | targets |
|---|---|---|---|---|---|---|
| Pebble Shooter | sight 12, cone 10° | fixed | projectile 2 dmg, speed 18, `pebble` | 60 | 120 | ground |
| Berry Turret | distance 10 | auto | projectile 2, speed 22, `berry` | 90 | 150 | ground, air |
| Arc Cannon | distance 16 | arc ±30° around its facing | projectile 6, splash 2, arc 4, `ball` | 15 | 40 | ground |
| Pop Mine | touch | none | blast radius 2.5, dmg 20, `selfDestruct` | – | 1 | ground |
| Big Berry Turret | distance 14 | auto | projectile 4, speed 24, `berry` | 90 | 200 | ground, air |
| Sky Cannon | distance 20 | auto | projectile 3, speed 28, `bolt` | 120 | 250 | air |

(Mole: ground. Bat: air.) Part kinds are **rules code** in `mods/siege/rules/defences.ts` keyed by `kind`; a new
defence of the same kinds is a new row (the point of D6).

### 5.4 Mobs (rows `mobs.ts`, speeds in blocks/s)

| Mob | model | move | hp | speed | dig factor | from L | weight | drop |
|---|---|---|---|---|---|---|---|---|
| zombie | `zombie` (humanoid, green) | walker | 10 | 2.0 | – | 1 | 10 | bone 1 |
| runner | `zombie` (red palette) | walker | 8 | 3.2 | – | 2 | 6 | bone 1 |
| spider | `spider` (4 body boxes + 8 legs) | climber | 12 | 2.4 | – | 3 | 5 | string 1 |
| mole | `mole` (body, head, 2 paws, 2 feet) | digger | 16 | 1.4 | 1.0 | 4 | 4 | claw 1 |
| bat | `bat` (body, head, 2 wings) | flyer | 6 | 4.0 | – | 5 | 3 | wing 1 |

(Player walk speed is 5 blocks/s; the fastest walker is below it.) The gate: model `gate` (a glowing arch of 6 boxes,
static, purple) with a `markers` entry "Gate" on the M map.

### 5.5 Projectiles and sounds

Projectiles: `pebble` (grey 0.12), `berry` (red 0.14), `ball` (dark 0.22), `bolt` (cyan 0.1, glow).
Sounds (synthesized, `SoundDef` rows): `siege_horn` (two low saw notes, 0.6 s), `siege_fanfare` (rising 4 notes),
`shot` (short noise + falling sine), `mob_hit` (short noise tick), `mob_pop` (rising chirp + noise), `mob_groan`
(low saw glide 0.4 s), `crack_tick` (tiny click per crack stage), `treasure_lost` (falling sine, with the `tnt` blast).

## 6. The director (rules `director.ts`)

State machine stored in pack storage key `director` (written only on a state change and every 10 s while counting:
coarse). Time in the mod's tick clock; **durations are stored as remaining ms** (A10: `now()` restarts each session).

| State | Meaning | Exit |
|---|---|---|
| `off` | no treasure placed, or no defence ever crafted | treasure placed AND first defence crafted → `armed` (`onCraft` of a siege defence recipe) |
| `armed` | the first wave countdown runs (2–4 min of play) | countdown 0 → `warn` |
| `idle` | between waves, countdown 6–12 min of play | 0 → `warn` |
| `warn` | 45 s warning: horn, gates appear, HUD "Wave N in 0:45" | 0 and player within 80 blocks → `active` (B4); else holds at 0:10 with the "Go home!" line |
| `active` | mobs spawn out of the gates over ~20 s and march | all mobs gone → `won`; treasure falls → `lost` |
| `won` / `lost` | toast, fanfare or `treasure_lost`, mobs cleared, gates removed | → `idle` with a fresh countdown |

Timers run only while ticks run (the Esc menu, the craft screen and a hidden tab pause them for free). The first
defence craft also toasts "Waves are coming! Keep your Treasure Block safe." (once, flag in storage).

- **Level** L = `researchLevel(me)`, 0 if none (then `off`/`armed` cannot start: no research means no defence).
- **Size** = 3 + 2L + floor((N − 1)/3) mobs, at most 20 alive; they leave the gates over ~20 s (one every `20 s / size`).
- **Kinds** by weight among rows with `fromLevel ≤ L`, seeded by `random()`.
- **Gates:** 1 at L1–2, 2 at L3–4, 3 at L5. A gate site is chosen 40–60 blocks from the treasure at an angle from `random()`,
  requires `isLoaded` for the cell and the first 10 cells of its path, standable ground (solid below, free feet and
  head), not liquid, and a path to the goal (the nav search succeeds or returns a best-effort node within 10 blocks);
  up to 12 tries, else the warning waits and tries again each second.
- **Won:** no live mob and an empty spawn queue; or a mob stuck 4 min is removed and counted as beaten. Toast "Wave N won!".
- **Reload:** mobs are not saved (B6): a saved state of `warn`/`active` loads as `idle` with the countdown restarted.

## 7. Mob AI and path-finding (rules `nav.ts`, `mobs-ai.ts`)

`nav.ts` is a pure module over a `Reader` (`block`, `isSolid`, `blockInfo`, `canonX`, `dx`, `height`); tests run it on the
fake host. Design (from the pathing map): a 3D A* with a binary heap, typed-array scores in a window of the bounding
box + 24 blocks, `canonX` for every neighbour key and `dx` in the heuristic (wrap-safe), a node cap, returning the best-h
node when the cap is hit ("walk to the closest point and wait").

| Kind | Edges |
|---|---|
| walker | N/E/S/W; step up 1 with head room; drop up to 3; standable = solid below, free feet and head; shallow water costs ×3 (head must stay free); lava and deep water are walls; diagonals need both orthogonals free |
| climber | walker + vertical edges where a solid neighbour exists (cost 1.5/block) |
| digger | walker + edges into solid breakable cells: cost `hardness × digFactor` seconds + margin so walking is preferred; bedrock and the treasure are infinite; leaves/glass are breakable |
| flyer | no search: straight at cruise height (`surfaceY` over sampled columns + 3, wrap via `dx`), up when blocked |

- **Goal:** any cell within 1 of the treasure cell. **Reads:** −1 means "unknown": never expand into it (B5).
- **Budget:** a pool of 800 node expansions per tick shared by all mobs; at most 2 searches per tick; replans staggered
  (one mob per tick of 20); a long search resumes next tick; the host's tick timer (`api.now()`) stops searching at 6 ms.
- **Replan** every 2 s, on `onBlockEdit` kinds `place|mine|blast|replace|world` within 3 cells of the path, and on
  `overflow` (all); liquid flow is not an event, so each tick the mob validates its next 3 path cells with `block()`.
- **Move:** at `speed` along the path, the tick moves `speed × 0.1` blocks; the mob reports `mobs.move` each tick. Walkers
  and climbers hold if the next cell is −1.
- **Digging:** at a dig edge the mob stops, `fx.cracks` shows stages over `hardness × digFactor` seconds, then `setBlock(...,
  0)` (kind `mod`); a dug block is gone and drops nothing (D3).
- **Treasure attack:** a mob adjacent to the treasure cell (distance ≤ 1.5) starts the **10 s** mine (one mob at a time,
  others wait around it): `fx.cracks('treasure', [cell], stage)` with stage = floor(progress × 10), `crack_tick` sounds,
  HUD row `attack` "Your treasure is under attack!" with a bar; if that mob dies the progress resets.
- **Treasure falls (10 s done):** `cells` = the radius-3 sphere around the treasure keeping solid breakable cells
  (hardness > 0, not bedrock, `block() ≥ 0`) plus the treasure cell; `loseTreasure(0, cells)`; `fx.blast`;
  `mobs.clear()` with puffs; state `lost`; toast "Your treasure fell! Place it again." Research is kept.

## 8. Defences, projectiles and damage (rules `defences.ts`)

- Per tick, for each tracked defence block (tracked index, spec A) loaded and its pack on: skip when its cooldown
  (`60 000 / rate` ms of mod time) has not passed, when ammo is 0, or when no target qualifies.
- **Trigger and aim:**
  - `sight`: the nearest valid target within `range` and within `cone` degrees of the block's facing (facing from
    `variant(id).facing`), with a clear line (stepping `block()`/`isSolid` along the segment at 0.5-block steps; unloaded = blocked).
  - `distance`: nearest valid target within `range`, clear line.
  - `touch`: a valid ground mob whose feet cell is the mine's cell or an orthogonal neighbour.
  - `auto` aims at the target; `fixed` shoots along the facing; `arc` shoots at the target if it lies within `spread`
    degrees of the facing, else does nothing; `none` (mine) has no shot.
  - Valid = a live mob whose kind is in `targets`.
- **Shot:** hitscan with travel delay: damage is applied after `distance / speed` seconds (a scheduled event in the
  director) to the target if it is still alive; splash damages every mob within `splash` blocks of the target's position at
  fire time; `fx.shot(from, to, { speed, look, arc })`, `sound.play('shot', x,y,z)`. Hit: `mobs.hurt`, `mob_hit`.
- **Blast (mine):** every ground mob within `radius` takes `damage`; `fx.blast(x,y,z,{radius})` and **no block change**
  (`breaksBlocks` is false); `selfDestruct` swaps the mine to the spent variant (`withVariant(id,{empty:true})`), ammo 0.
- **Death:** `mobs.remove(id,'puff')`, `mob_pop`, drop `give(0, drop, 1, { hotbar:false })` with a merged toast "+1 Bone".
- **Ammo:** kept in memory per defence position, written to pack storage under keys `a:<x>:<y>:<z>` (only the entries that
  differ from full) **every 10 s of mod time and on dispose/pack-off**, never per shot. At 0 ammo the block swaps to its
  empty variant (gray); the first empty block per world toasts "<label> is empty. Pick it up and put it down to fill it."
  Picking it up and placing it again refills it (`onTracked`/`onBlockEdit` kind `place|replace` creates a full entry;
  `rotate` changes nothing; a removal deletes the entry; unloaded far defences are dormant).
- **Aim hint:** when the player looks at an empty (gray) defence, a HUD row `hint` "Out of ammo: pick it up and put it down" appears.

## 9. HUD, map, words (kid-facing)

HUD rows: `wave` (countdown "Wave 3 in 0:45", then "Wave 3: 7 left"); `attack` (the treasure bar, red); `hint`.
M map marker `Gate` (purple) per live gate, and `Treasure` (gold) at the placed treasure. All words are short;
the Mods panel blurb for the pack: "Monsters walk to your Treasure Block. Build things that pop them." Toasts, in order of
the story: first defence, wave won, treasure fell, "+1 Bone". No gore, no damage numbers.

## 10. Shipping, goldens, balance, tests

### 10.1 Slices (for the plan)

| Slice | Content |
|---|---|
| B1 | engine: `mob-renderer.ts`, skin builder, role animation, hurt, puff; render unit tests (THREE without WebGL, like `player-rig.test.ts`) |
| B2 | engine + API: fx (shots, puff, blast visual, cracks), sound synth + `GameAudio.at`, map markers, HUD rows, the `HostDeps`/`ModApi`/fake host/suite verbs of §4 |
| B3 | pack content: blocks, tiles, ids, research, recipes, mob models, projectiles, sounds, `tuning.ts`; pack check; atlas margin |
| B4 | rules: `nav.ts` (+tests), `mobs-ai.ts`, `defences.ts`, `director.ts`, `rules/index.ts` (+ unit tests on the fake host with a manual clock) |
| B5 | ship: add to `SHIPPED_PACKS`, goldens, the e2e and a headless simulation, balance pass, docs, kid-playtest, final review |

### 10.2 Goldens

Compiling `siege` into the build changes what the no-pack goldens captured: `BLOCKS.length`, `CRAFT_TABS`, the controls
(`rotate` row visible, because a facing block is compiled in), the Esc menu ("Mods" entry), the SDK `blockNames()`. B5 recaptures
`nopack.golden.json` in the new form **"siege compiled, off in the world"**, with `visibleActions`, rows, tabs and
recipes asserted equal for a world with the pack off (the in-process tests of spec A already do this for the test pack).
The recapture diff is reviewed: only additions are allowed, listed in the commit message.

### 10.3 Tests (each shown red on a broken build)

- Nav on the fake host: each kind's path; wrap seam; −1 holds; node cap returns best node; lava/deep water walls; digger
  prefers walking; bedrock/treasure infinite; climber needs a wall; flyer rises over a wall; budget (800/tick) and 6 ms stop.
- Director with a manual clock: every state transition, B4 hold, reload → idle, level → size/gates/kinds, seeded repeatability.
- Defences: each trigger/aim/payload on a scripted world; cooldown; ammo to 0 → empty variant → refill on re-place;
  rotate does not refill; storage writes only every 10 s; far defences dormant.
- Treasure attack: 10 s timer, one miner at a time, reset on death, blast cells (sphere, keeps bedrock), `loseTreasure` result,
  state `lost`, block back in the inventory.
- Renderer: model → boxes/texture, role animation phase, hurt colour and restore, cap 64, dispose frees.
- Verbs: the shared API suite grows a case per verb on both hosts.
- No-pack parity: with the pack OFF in the world nothing runs (no listener, no index, no mob renderer built, no markers).
- **Headless simulation** (`scripts/siege-sim.ts`, no browser): the real rules on the fake host with a scripted world and the
  default tuning; a bot "player" crafts the first defences; N waves; asserts the balance envelope: wave 1 with 2 Pebble
  Shooters is won with the treasure intact; wave 1 with no defence is lost within 60 s of arrival; no wave lasts over 6 min
  of mod time; no tick over 8 ms (the host's timer).
- **E2E** (Playwright, headless, muted, localhost, API blank): switch the pack on, place the treasure, research, craft and
  place a Pebble Shooter, set `tuning` (fast timers) through the save, watch the gate marker on the M map, a zombie
  appear, die, drop a bone; a second run with no defence: the treasure falls and the block returns; screenshots read.

### 10.4 Performance gate

`perf:bench` (headless, software GL) with a 20-mob wave scripted in: p95 within +10 % of the no-wave baseline for the same
phase; draw calls ≤ 400 for 20 mobs + 3 gates (measured, reported).

### 10.5 Release notes (for Julien, not done by this spec)

New atlas (≈ 70 tiles): upload with the bundle (docs/persistence.md release steps); API first (spec A fields); the siege is
OFF by default; Mods appears in every solo world's Esc menu from this build on.

## 11. Risks and accepted limits

- **Path cost** (20 mobs, 10 Hz): the pool and 6 ms stop; measured by the simulation and the tick-time readout.
- **Draw cost**: ≤ 400 draw calls at the cap; instancing is a follow-up if the bench says so.
- **Balance** needs Noah: numbers are first values (B11), tuned by `tuning.ts` and a playtest.
- **Blast damage** to builds (B9) is real; mitigated by placing the treasure inside a protected hut (the kids' own design).
- **Mobs vanish on reload** (B6).
- **Wave waits** until the player is within 80 blocks (B4); a player who never goes home never fights.
- **Solo world seams**: planet worlds wrap east–west; all positions are canonical; tests cover the seam.
