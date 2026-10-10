# The Treasure Siege mod, single player (spec B)

Status: v3, after gate 1 and gate 2 (four reviewers each: rigour, engine, boundaries, the child). 2026-10-10. Branch `mobs`.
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
| B4 | **Distance rule (horizontal, x and z only; x delta by `api.dx`, so a treasure at x=5 and a player at x=510 are 7 blocks apart on a planet seam).** A wave **starts only while the player is within 50 blocks of the treasure**, and **a running wave holds** (mobs freeze, the attack timer holds, no damage) **while he is farther than 50 blocks, and resumes when he is back within 40**. So the base is never lost while he is away, and a child who digs 55 blocks down can still play. Gates are 35–50 blocks from the treasure, so a gate is at most ~100 blocks from the player (inside the data ring of 128); the gate is a **tall beam** (24 blocks) seen from home. While held the row reads "A wave is waiting at your treasure." (no countdown, no repeat toast). |
| B5 | A mob whose own cell or next cell reads −1 **holds still**. If the treasure's cell reads −1 the wave holds. |
| B6 | **A wave in progress is dropped when the game closes**: mobs are not saved; on load `warn`/`active`/`won` become `idle` (a reload keeps `armed`), with a fresh countdown (halved once, `idleAfterLoadFactor`); the treasure is safe. |
| B7 | Mobs never hurt, collide with or block players; players cannot hit mobs. |
| B8 | **Caps: 20 live mobs, 3 gates, 260 drawn boxes in total** (the renderer refuses past it). No gore: a beaten mob puffs. |
| B9 | The treasure blast **breaks blocks only from wave `blastBreaksFromWave` (3) AND only after he has won at least one wave** (`director.flags.won ≥ 1`). Before that the treasure still "falls" (visual and sound, the block returns, the zone ends) but **no block is removed**. After it, it is the radius-3 TNT **hemisphere**: only cells at or above the treasure's own level, so the ground under the treasure stays flat; and **it keeps every defence block of the pack** (Berry Turret, Pebble Shooter, Pop Mine, Arc Cannon, Big Berry Turret, any facing, full or gray). The first won wave says so in its toast, once (`flags.blastWarned`): "Big waves can break blocks near your treasure." (the blast starts at wave 3, so the text says "can", not "now") A soft fall that is followed by a hard one says so: the lost toast ends "Next time it can break blocks near it." **only when this fall was soft** and `won ≥ 1 && wave + 1 ≥ blastBreaksFromWave`. *Julien asked for a dynamite blast; this softens the first waves for a seven-year-old. Setting `blastBreaksFromWave` to 1 and `blastNeedsWin` to false restores the original behaviour.* |
| B10 | `siege` is added to `SHIPPED_PACKS`, **off by default in every world**. The Esc entry is named after the pack ("Treasure Siege") while exactly one pack ships; with two or more it reads "Mods". |
| B11 | All numbers live in `mods/siege/tuning.ts`; the pack storage key `tuning` may override them. `resolveTuning` validates each value and **clamps** it to a range, a bad value falls back to the default: countdowns (first 20 s–600 s; between waves 20 s–1800 s; warning 5 s–300 s), wave size terms 1–10, caps (mobs 1–20, gates 1–3), speeds 0.2–6 blocks/s, hit points 1–100, `blastBreaksFromWave` 1–99, `blastNeedsWin` boolean, `idleAfterLoadFactor` 0.1–1, the near and resume distances 10–100 (resume < hold), pool 100–3000 expansions. The e2e's fast timers lie inside these ranges. |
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
| Big Berries (3) | Big Berry Turret | `copper_ore` 16, `gold_ore` 8, `string` 3 |

| Mob | Move | From level | Drop |
|---|---|---|---|
| Zombie | walker | 1 | bone |
| Runner (fast, red) | walker | 2 | bone |
| Crawler | climber | 2 | string |

**Reachability rule (tested):** a drop is available at a level strictly lower than the research that needs it
(`bone` at L1 for Cannons; `string` at L2 for Big Berries). A unit test walks the whole tree using only drops that can
already appear and asserts that L3 is reachable **within 4 expected waves per tier** (expected drops per wave from the weights and sizes; the v1 tables stop at L2).

Story, in Noah's words: put down your Treasure Block (the engine toast "Your treasure is here. Open I, then Craft, to make shooters." the first time, while he has learned no research; later "Your treasure is here. Keep it safe."); learn "Shooters"; the research toast shows the new things (`learnedText`, six seconds, shown by `learnedToast` in `main.ts`: "New: Pebble Shooter, Berry Turret, Pop Mine!"; likewise "New: Arc Cannon!", "New: Big Berry Turret!"); craft a Berry Turret (the Defence tab lists the Berry Turret first); the first defence craft says "Waves are coming! Put your <the block's own name> next to your treasure." (e.g. Pebble Shooter, Pop Mine: never "turret" for a block that is not one); a horn, a tall purple beam appears where the gate is, "A wave is coming!" in big letters; zombies
walk out; your turrets pop them into smoke and they drop bones; the next research brings bigger defences and meaner mobs.

## 4. Engine: Mod API v2 (new verbs)

Each verb touches four places (spec A recipe): `HostDeps`/ports, `ModApi` in `types.ts`, the fake host (it **records**
every call and exposes them to tests), a case in `api-suite.ts`. A first serial slice **B0** lands the whole contract
(types, `PackDef` rows, `check.ts`, signatures, fake-host recording ports) before parallel work starts.

| Group | Verb | Meaning |
|---|---|---|
| Mobs | `mobs.spawn(model, x, y, z, { yaw? }): number` | A new drawn entity; returns its id, **−1 when over the box cap**. x is canonicalised (`canonX`). |
| | `mobs.move(id, x, y, z, yaw)` | Pose at the end of this tick; the renderer interpolates over 100 ms (wrap-aware). A jump over 8 blocks snaps. **Yaw convention: 0 looks at −z; yaw = atan2(−dx, −dz).** |
| | `mobs.hurt(id)` | 200 ms white flash. `mobs.remove(id, 'puff'\|'silent')`; `mobs.clear()`. |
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
  power-of-two `DataTexture` (equal-size equal-colour boxes share a rect; **a box with no marks and no accent uses one texel, and static boxes get no hurt texture**, so the 24-block gate beam does not make a 2 MiB texture), `NearestFilter`, no mipmaps, `SRGBColorSpace`,
  `flipY` false; **a model option `fog: false`** keeps the beam visible through the scene fog (near 40, far 88; one more program, warmed); pose interpolation by the renderer's **own game clock, which advances only when not paused**: each `mobs.move` starts from the currently rendered pose and runs 100 ms (a late tick only slows the mob for a frame); role animation (legs and arms swing in
  opposition from displacement speed, `leg0..5` alternate tripod gait, `static` none); `warm()` on first build: one probe **per model and per material (normal and hurt)**, plus a spark, puff and flash mesh, at y −1000, 30 ticks. **The renderer is built lazily** in the Mods-panel switch-on handler and once after load when an enabled pack declares `mobModels` (never on the first `mobs.spawn`, which would put the 25–30 ms first-draw hitch into the first zombie); the audio, HUD and marker ports are closures that read `gameAudio`/`modHost` at call time.
  It does not use `RemotePlayers`, `SkinTextures` or `SKINS`.
- Effects: `ParticleSystem.spawnPuff/spawnBlast` over the shared spark geometry (**blast sparks ≤ 30, puffs ≤ 24, shots ≤ 24**; worst frame = 168 baseline + 260 boxes + 78 = 506 calls); `spawnShot` takes resolved parameters (size, colour, glow, arc, speed; the host resolves `look`); a shot-mesh pool (≤ 24);
  `CrackOverlay` gets `clearPrefix(prefix)` and `retain` skips `mod:` keys (the host calls `clearPrefix` on pack-off and
  dispose); effects tick in the unpaused branch of `tickBody`.
- Sound: `src/audio/synth.ts` (a frequency glide with `exponentialRampToValueAtTime`, one lazily built 1 s white-noise
  buffer, `sawtooth`), `GameAudio.at(name, x, y, z, range = 32)` without the +0.5 block-centre offset, names pushed to
  `window.__soundLog` for e2e.
- Map: `WorldMap.draw(me, others, tags, kingdoms, modMarkers = [])` (a 5th parameter with a default, so every caller compiles) and `drawModMarker`; the type is named `ModMarker` (`MapMarker` is taken by friend dots); `main.ts` passes `modHost.markers()`. The map is flat and finite: no seam work.
- HUD: `ModHud` rows with colour and `big`; the existing `setLine(mod, text)` and `setBar(mod, f)` stay as the `main` row so B2e and the unchanged `main.ts` compile together.
- Host cleanup: on `markStopped`, pack-off and dispose the **host** first runs the rules' `onLeave`/`dispose` (they flush ammo), then clears the pack's mobs, markers, `mod:<pack>:` cracks (`clearPrefix`) and **every** HUD row, and only then sets the "stopped" line; `MobRenderer.dispose()` on world exit. A crashed pack leaves nothing frozen on screen.
- Treasure texts (`src/game/treasure-grant.ts`, owned by B2h): the engine keeps its placed toast; its lost toast becomes one short text, "Your treasure fell! It is on your bar. Put it down again." (or, when it went to the bag, the existing bag text built from the live inventory key: "… in your bag. Open it with <key> and put it on your bar."), and `loseTreasure(playerId, cells, { note? })` appends the optional note. The siege adds no second toast.
  **Where a lost treasure comes back** (`createSoloTreasure`, `toSelectedSlot`): to the SELECTED hotbar slot (the one in his hand). A block already on the bar stays where it is. An empty selected slot takes it. Else, when the bar has a free slot, the held block steps aside into it; else, when the held block is a plain one (no variants, so its count stays in the bag), the treasure replaces it on the bar and the block stays in the bag. A pack block in the hand with a full bar stays in the hand and the treasure waits in the bag. The toast says only where the TREASURE went ("on your bar" or "in your bag"), not where the held block went.

## 5. The `siege` pack content (mods/siege)

`usesTreasure: true`. `trackedBlocks`: all five defence rows (incl. `pop_mine`). Pack check: `20 × (max boxes of any mob model) + 3 × (gate boxes) ≤ 260` (gate ≤ 10 boxes). `mods/siege/ids.json` and `ids.lock.json`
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
| Pebble Shooter | sight, range 12, **cone 150°** each side of the facing (yaw; ±2 blocks vertical; a child who puts it down any way still hits what comes at its front and sides, only the 60° right behind it is blind; the playtest re-run of 6efd111 won 93% of the waves at 150° against 80% at 130°, and the sim wins at least 3 of 4 facings) | fixed (R turns it; it only limits the cone, the shot is drawn toward the mob) | projectile 3 dmg, speed 13.5, `pebble` | 60 | 120 |
| Berry Turret | distance 10, **no line needed** (a lobbed berry: it flew blind behind ridges) | auto | projectile 2, speed 16.5, `berry` | 50 | 100 |
| Pop Mine | touch (a ground mob on top of it or orthogonally next to it) | none | blast radius 2.5, dmg 20, selfDestruct | 0 | 1 |
| Arc Cannon | distance 16, **no line needed** (lobbed) | auto | projectile 6, speed 10.5, splash 2, arc 4, `ball` | 15 | 40 |
| Big Berry Turret | distance 12, line | auto | projectile 4, speed 18, `berry` | 90 | 200 |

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
Projectiles: `pebble` (sand, size 0.2), `berry` (red, 0.22), `ball` (pale blue, 0.3), none else; all three glow.

## 6. The director (`director.ts`)

State in storage key `director` = `{ v:1, state, wave, sessions, flags }`, **written only at state changes** (and at
pack-off/dispose), never on a timer: B6 restarts a reload at `idle` anyway, so a lost countdown costs nothing, and a timer
write would make the autosave a permanent saver (a measured 222 ms hitch per save with 300 modified chunks).
`sessions` increments once per load (that one write is a dirty event; the zero-write test excludes it); wave seeds are `hash(first random() draw, sessions, wave)` (`random()` alone repeats each session and each world).
**"Treasure gone" is checked every tick** (one cheap `treasure(0)` read) in `armed`, `idle`, `warn` and `active`.

| State | Meaning | Exit |
|---|---|---|
| `off` | no treasure placed, or no defence ever crafted | **polled once a second**: treasure placed (`treasure(0)` non-null) AND flag `crafted` → `armed` (flag set by `onCraft` of a siege defence recipe; covers craft-before-place) |
| `armed` | first countdown 2–4 min of play (**a reload keeps `armed` and restarts its countdown**) | 0 → `warn` (same near rule as `idle`); treasure gone → `off` |
| `idle` | countdown 6–12 min of play (a fresh one after every wave; **the first countdown after a load is `idleAfterLoadFactor` = 0.5 × fresh**) | 0 → `warn` **only while the player is within 50 blocks** (else the row reads "A wave is waiting at your treasure." and `warn` begins when he is back); treasure gone → `off` |
| `warn` | horn, `big` HUD "A wave is coming!" for 5 s then a small row with a draining bar, gates appear (beam + `Gate` marker), countdown 90 s (waves 1–3) / 45 s | 0 → `active` (the spawn starts only while the player is within 50 blocks; else the row reads "A wave is waiting at your treasure."); **gate search failing for 30 s → drop the wave** (`idle`, fresh countdown, no toast); treasure gone → gates cleared, `off` |
| `active` | mobs leave the gates over ~20 s and march; **holds while the player is farther than 50 blocks (resumes within 40)** | all mobs gone → `won` (`flags.won++`); treasure falls → `lost`; **treasure mined back or moved → wave ends in puffs → `off`** |
| `won`/`lost` | toast, `siege_fanfare` or `treasure_lost`, mobs/gates/markers/cracks cleared | `won` → `idle`; `lost` → `off` (the block is in his bag; nothing runs until he places it again) |

Pack switched OFF at any time: mobs, gates, markers, cracks and every HUD row are cleared (host cleanup, §4), state
→ `off`, ammo flushed. Timers run only while ticks run (the Esc menu, the craft screen, a hidden tab pause them).

- **Level** L = `researchLevel(me)` (0 → nothing starts). The 1 Hz poll and the near-test use `players()[0]` (solo).
- **Size** = `2 + L + floor((wave − 1) / 2)`, at most 20 alive (wave 1 = 3 zombies). Spawned one per `20 s / size` at a gate.
- **Kinds** by weight among rows with `fromLevel ≤ L`, seeded per wave.
- **Gates:** 1 at L1–2, 2 at L3. Site 35–50 blocks from the treasure at a seeded angle: loaded (`isLoaded`), standable,
  not liquid, and a **walker search from the site toward the goal returns a path or a best node within 10 blocks**; up to
  12 tries per second, sharing the expansion pool (§7). The first-ever treasure toast and the first-defence toast are
  once-only flags in `director.flags`.
- **Won:** no live mob and an empty queue. A mob is **stuck** when its distance to the goal has not shrunk by 0.5 block in 75 s of mod time **during which the wave was not held and the mob was not holding on an unloaded (−1) cell** (the stuck timer and the 5 s no-edge timer both pause while the wave is held by B4 or the mob holds on −1; otherwise walking away would end the wave as a free win and unlock the crater); it is removed, counted as beaten, and drops **nothing**. (A separate rule, in §7, puffs a mob with no outgoing edge for 5 s.)
- **Spawn at the box cap:** `mobs.spawn` returning −1 re-queues the mob after 1 s and does not count it live.
- **Treasure placement** changes during `warn`/`active` end the wave (above); there is one treasure.
- **Storage failure:** if `storage.set` returns false (the 64 KiB cap) the `director` write is retried first, ammo is
  pruned (orphan keys for removed defences) and written compactly.

## 7. Mob AI and path-finding (`nav.ts`, `mobs-ai.ts`)

Pure module over a `Reader = Pick<ModApi, 'block'|'isSolid'|'blockInfo'|'canonX'|'dx'|'height'>` (so `blockInfo(id).liquid` is `'none'|'water'|'lava'`; the navigator caches a per-id class table, `Int8Array(65536)`, because `blockInfo` allocates). **Measured on real v3 terrain
(engine review):** `block()` ≈ 52 ns, ~35 reads per expansion with diagonals → ~390 expansions/ms; a 50-block walker path
on rolling hills: median 859 expansions (2.2 ms), p95 5584 (14.5 ms); a window of `bbox + 24` is the right size (+48 finds 3
more of 60 at 5–6× the cost); weight 1.5 on the heuristic cuts the median to 235 with a path 1 block longer; the climber finds
11 of 11 steep goals where the walker finds 5 of 11; ~25 % of random 50-block pairs have no walker path (cliffs ≥ 2, lakes).

- **Algorithm:** 3D A*, octile heuristic ×1.5, binary heap, **pooled stamped typed arrays** (two slots of 1M cells = 12 MB each for g/parent/stamp plus a heap of ~262k entries, allocated on the first request; no per-search allocation; if a window exceeds the slot **shrink the margin, not the dimensions**; ≤ 2
  searches in flight, others queue; gate-site tries use keys `gate:<n>` and free their slot when they fail), `canonX` neighbour keys and `dx` in the heuristic (the window is built on **unwrapped
  x**), node cap 20 000 per search, **resumable across ticks**; the tick spends at most **800 expansions** (tunable, B13).
  When the cap is reached it returns the best-h node ("walk to the closest point and wait"); exhaustion marks the goal
  **unreachable** for 6 s.
- **Walker edges:** N/E/S/W and diagonals needing both orthogonals free; step up 1 with head room (the player's jump apex
  is 1.33); drop ≤ 3; standable = solid below, free feet and head cells (2 for humanoids, 1 for the Crawler); shallow
  water costs ×3 with the head free; **lava and deep water are walls**. **Climber** = walker + vertical edges where a solid
  neighbour exists (cost 1.5/block); leaves and glass are climbable walls. Bedrock and the treasure id are never edges.
- **Goal and attack use ONE predicate** `nearTreasure(mob)`: the mob's **feet or head cell is face-adjacent (6-neighbourhood) to the treasure cell**. The goal is any standable cell for which it holds. (A 26-neighbourhood left the 4 corners and the tops of the side blocks open even with all six faces covered; with face-adjacency a fully covered treasure is unreachable, which §11 accepts.)
- **Replans are event-driven**, not every 2 s: when the path becomes invalid (the next 3 cells are re-read each tick,
  liquids included), on an `onBlockEdit` of kind `place|mine|blast|replace|world` within 3 cells of the path, on `overflow`
  (all), and when the goal moves. After a failed or best-node result a mob **backs off 6 s**. Mobs of one gate and kind **share a
  path** (followers walk the leader's exact path, offset 0, spawn times staggered) until it is invalid. (Measured: ten stuck mobs
  replanning every 2 s would need 3× the pool.)
- **Gravity and unsticking:** a mob whose cell below is not solid falls up to 3 cells per tick and replans; a mob with no
  outgoing edge for 5 s **puffs** (counted as beaten, no drop; this timer pauses while the wave is held or the mob holds on −1); a mob whose feet cell is lava puffs.
- **Movement:** `speed × 0.1` blocks per tick along the path; `mobs.move` each tick; a mob whose next cell is −1 holds.
- **Treasure attack:** a mob with `nearTreasure(feet)` mines for **10 s** of mod time (one at a time; others wait around):
  `fx.cracks('treasure', [cell], stage)`, HUD `attack` row "Your treasure is under attack!" with a red bar; if that mob
  dies the progress resets.
- **Treasure falls:** from wave `blastBreaksFromWave` **and after a won wave** (B9) the cells are the radius-3 **hemisphere** (only `dy ≥ 0`: the treasure's level and above; solid,
  hardness > 0, not bedrock, not a defence block of the pack, `block() ≥ 0`) plus the treasure cell; before that, **only the treasure cell**. `loseTreasure(0, cells, { note })`
  (the note is B9's "Next time…" text when it applies); `fx.blast`; `mobs.clear()` with puffs; `lost`. The engine's single lost toast shows (§4); the siege adds none.
- **Held while away (B4):** while the player is farther than 50 blocks the mobs freeze, spawning pauses and the attack
  timer holds; the row is "A wave is waiting at your treasure."

## 8. Defences, projectiles, damage (`defences.ts`)

- Per tick, for each tracked defence (tracked index) in a loaded chunk with its pack on: skip while its cooldown
  (`60 000 / rate` ms of mod time; `rate 0` has none) has not passed, ammo is 0, or no target is valid. Valid = a live
  mob of a kind in `targets`.
- **Line of sight** steps `block()`/`isSolid` along the segment at 0.5 blocks, **skipping the defence's own cell and the
  target's cell, and seeing through the Treasure Block and every defence block of the pack** (a shooter behind the treasure still fires; walls and ground block), aimed at the target body centre (y + 0.9); unloaded = blocked. `distance` with `needLine: false` (the Arc
  Cannon) does not test it. `sight`: horizontal angle between the facing and the target within `coneDeg`, vertical ±2 blocks.
  `touch`: a ground mob whose feet cell is an orthogonal neighbour of the mine's cell or on top of it. `auto` aims at the
  target; `fixed` (the Pebble Shooter) only limits the cone to the facing, and its shot is drawn toward the target too.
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
- **Won wave refill:** the tick a wave is won, every defence in a loaded cell is full again: a gray one is swapped back to its loaded block (facing kept), a half-used one forgets its count, the record is written. No menu, no toast. A lost wave refills nothing.
- **Cap:** none on placed defences (YAGNI); per tick the scan is over tracked defences × live mobs (≤ 20).

## 9. Words, map, HUD (kid-facing)

HUD rows: `wave` ("Wave 3: 7 left"; `big` "A wave is coming!" for 5 s then a small row with a draining bar), `attack` (red bar). M map markers: `Gate` (purple, per live gate)
and `Treasure` (gold; **removed while no treasure is placed**). Toasts in order of the story: treasure placed (the engine's), research learned (names the new things),
first defence, wave won, treasure fell (the engine's, one text), "+1 Bone". A **string lint test** runs over every kid-facing string (toast, HUD, panel, label): at most 12 words per sentence and a ban list (ammo, mod, mods, damage, health, kill, die, dead, blood, gore). The `treasure_lost` sound is a short neutral low note. The Esc entry and the panel title read "Treasure Siege" (B10); the blurb:
"Monsters walk to your Treasure Block. Build things that pop them." Reading level: short words, "dig it up" not "pick it up".

## 10. Shipping, goldens, tests, release

### 10.1 Slices and waves

| Slice | Content |
|---|---|
| **B0** (serial) | the contract and the build plumbing: `types.ts` (PackDef rows, `MobModelDef`…, ModApi v2), `definePack`/`check.ts` rules for the rows, fake-host recording ports + `FakeOpts.mods` + `FakeHost.reader()` + `tools` on the fake player (so the sim can call the real `applyCraft`), **the pending-pack mechanism** (§10.2), a stub `mods/siege` so the tests run with **two compiled packs**, test-pack selection by name, generalised `mods/_test/pack.test.ts`; fix the ~19 root tests that assume the test pack is the only compiled pack |
| B1 | `mob-renderer.ts` + skin/net packer + role animation + hurt + warm (new files; the puff by injected callback) |
| B2e | engine fx: `particles.ts`, `crack-overlay.ts`, `game-audio.ts`, `synth.ts`, `mod-hud.ts`, `world-map.ts` |
| B3 | `mods/siege/*` content: blocks, tiles, ids, research, recipes, models, sounds, `tuning.ts`, stub rules |
| B4a | `nav.ts` + tests (needs only the `Reader`) |
| **B2h** (serial) | host wiring: `api.ts`, `host-browser.ts`, `host-fake.ts`, `api-suite.ts`, `main.ts` (incl. B1's lazy wiring), `treasure-grant.ts` texts, `docs/mods.md`, host cleanup |
| B4b | `director.ts`, `defences.ts`, `mobs-ai.ts`, `rules/index.ts` + unit tests + `siege.sim.test.ts` |
| B5 | ship: move `siege` from pending to shipped, guard restructure, atlas, check-dist positives, e2e, perf, docs, final review |

Waves: B0 → {B1, B2e, B3, B4a} parallel → B2h → B4b → B5. Playtest checkpoints (a person reads the screenshots, muted headless): after B2h (the **look**: each model, the gate beam from 35 and 50 blocks, shot, puff, blast, big text, marker on the M map, with a debug spawn) and after B4b (the **first three waves** with fast `tuning`: treasure placed, research toast, the horn moment with the beam visible from home, mid wave 1 with a turret firing, a soft fall and where the block lands, the wave-3 hard fall with a hut around the treasure, him 70 blocks away during `active`, pack off mid wave).

### 10.2 Compiling the pack before it ships, and the no-pack guard

- **Pending packs.** `src/mods/pending.ts` lists packs that exist but do not ship yet. `ACTIVE_PACKS = SHIPPED_PACKS` plus, **when `DEVPACK`**, the test pack and the pending packs; `isDevPack` (= not shipped) covers pending names too, so `buildUvTable` tolerates their missing tiles on the normal atlas, and `build-atlas --devpack` includes their tiles. **The dev id range rule (65000–65099) applies to the test pack only**: pending packs are checked as shipped packs (range 1100–64999). `pack-fixture.ts` moves to ids 5000–5099 so it cannot collide with `siege`. So from B0 on the root vitest project (flag true) has the real pack in `BLOCKS`, `COUNTED`, `RECIPES`, the tracked index and the fake host (`idOf`, `give`, `tracked()` work), and the production shape (flag false) has none. B5 moves `siege` from pending to shipped.
- **Nopack project** (`vitest.nopack.config.ts`): `src/mods/shipped` is aliased to an empty list, so the existing suite keeps its **unchanged golden** (measured: once a shipped pack exists the nopack suite goes 33 red → 1 red with the alias; the one red is the on-disk atlas hash).
- **Atlas golden unchanged.** `shipped.ts` reads a guarded flag `__MC_NO_SHIPPED__` (a `typeof` guard like `devpack.ts`) **and `process.env.MC_NO_SHIPPED` (behind a `typeof process` guard)**, because scripts with static imports evaluate it before any code can set a global; `build-atlas` also sets `globalThis.__MC_NO_SHIPPED__` before its dynamic imports when `MC_NO_SHIPPED=1`. Measured: that atlas is **byte-identical** to the committed golden (sha256 of the json and the png). Tests build the no-ship atlas into a temp directory (0.6 s) and compare to the golden (`blocks.nopack.test` stops reading `public/atlas.*`); "core pixels survive the flip" compares the shipped atlas with the no-ship atlas **by tile name** (480 of 480 identical, the 16×16 rect and the 32×32 cell). `capture-nopack-golden.ts` runs with `MC_NO_SHIPPED=1` and **refuses unless `BLOCKS.length === 1010` and `SHIPPED_PACKS` is empty** (measured: run after the flip with the flag set only in the script, it wrote a poisoned golden of 1136 blocks and 5 craft tabs).
- **Third project** (`vitest.shipped.config.ts`, flag false, no alias, include `src/**/*.shipped.test.ts`): reuses `parityTests(label, packsOn, isPackOn)` with every compiled pack off, and asserts: `ACTIVE_PACKS` names equal the shipped list; the first 1010 `BLOCKS` equal `golden.blocks.hash`; core recipes, tabs, rows equal the golden; the Esc buttons minus the Mods entry equal the golden; `blockNames()` equals the golden; `CRAFTED_ONLY` starts with the golden 10. The allow-list of siege additions is **derived, not typed**: ids ≥ the pack's range start, `packOf(id)` names, `siege:` tab/recipe prefixes; only the real extras are explicit (the Esc entry name, the R row, the extra `CRAFTED_ONLY` names). The root config excludes `**/*.nopack.test.ts` and `**/*.shipped.test.ts`; `tsconfig.json` includes the new config; `package-scripts.test.ts` and `pause-menu.test.ts` pins are updated in B5.
- **Atlas hooks.** `pretest` and `predev` **always rebuild** the atlas (0.64 s); `pretest` runs for `npm test` only, so slice instructions say `npm run build-atlas` before `npx vitest`; every script that starts a dev server (e2e, perf, smoke) calls `build-atlas` itself, and the e2e scripts rebuild the normal atlas when they finish.
- `check-dist` gains positive checks with literal needles that survive minification: `dist/atlas.json` holds `"siege_pebble_shooter_front"`; the site and SDK bundles hold the label `Treasure Siege`; it still fails for the test pack. **Until the flip, a negative check fails if a pending pack's names appear in a production bundle** (they depend on the pack module keeping the one-pure-function pattern of `mods/_test`).

### 10.3 Tests (each shown red on a broken build)

- **Two-pack dry run in B0:** with the stub `siege` pending, root and nopack (alias) and the new third project are all green; the result is recorded in the wave log (the edits to ~19 tests cannot be proved red with one pack).
- Nav on the fake host (via `FakeHost.reader()`; a 7×7 generated chunk set, ~1.3 s, for the suite; the large set only for `nav.bench.ts`): each kind; wrap seam (gate x=500, treasure x=10: the window is not 490 wide); −1 holds; cap returns the best node; unreachable backoff; lava and deep water are walls, shallow water costs ×3; 1-wide holes; the climber on glass/leaves; the navigator's per-id class cache; **pooled arrays** (no per-search allocation); `step(budget)` never spends more than the budget; ten sealed-goal mobs share one request and the **queue latency / searches completed per second stay inside a bound** (a test that can fail).
- Director with `step()` (not `clock.advance`, which does not move mod time): every transition above; craft-before-place; treasure mined back during `active` → `off`; `warn` → `off` when the treasure goes; `lost` → `off`; pack-off mid wave clears everything; the 30 s gate fallback; **the hold while the player is farther than 50 blocks (resume at 40; horizontal only; a player 55 blocks down still plays)**; the crater needs a won wave; B6 reload (`armed` kept, others → `idle`, halved countdown); seeds differ per session and per world; **10 idle minutes make zero `out.dirty` writes except transitions and the one `sessions` write**.
- Defences: each trigger/aim/payload on a scripted world; LOS skipping own and target cells; cone yaw and vertical; cooldown (`rate 0` none); ammo to 0 → gray → refill on re-place; rotate does not refill; flushes only at the listed moments; mines never change blocks.
- Treasure attack and fall: 10 s, one miner, reset on death, blast cells (soft before the rule, hemisphere after, keeps bedrock, the ground below the treasure and every defence), the single toast with the note, `lost`, the block back.
- **Reachability** of the research tree with drops, and **expected waves per tier ≤ 4** (B3).
- Renderer: model → boxes/nets/texture (a humanoid + runner + crawler fit one 32×64 texture), unmarked boxes use one texel, static boxes get no hurt texture, role animation phase, **hurt = swap between two prebuilt materials, both with `customProgramCacheKey().endsWith('|planet')`, and `clone` is never called** (a node test has no GL program count), cap 260 boxes, dispose frees.
- Verbs: a shared-suite case each on both hosts; host cleanup clears everything on `markStopped`, in the stated order.
- No-pack parity (§10.2) and the zero-cost promise: with the pack off no `MobRenderer`, listener, index or marker is built (a counter); effects and shots do not advance while paused (a `GameLoop`-level test).
- A **string lint** over every kid-facing string; a **world test** on the CI seeds: moss within 64 blocks of spawn and iron within 45; the first defence costs ≤ 10 iron and ≤ 10 moss.
- **Simulation** `siege.sim.test.ts` (vitest, in the root project because the pack is pending-compiled): real rules on `createFakeHost({ packs: [siege] })` with a real `World` of `loadFlat` chunks and a movable `fake.player` with `tools`; the bot crafts through the real `applyCraft`/`give`; asserts: wave 1 (3 zombies) vs 1 Berry Turret is won with the treasure intact; **a naive child's placement** (two Pebble Shooters 4–8 blocks from the treasure at each of the 4 facings, the player standing between) wins or loses softly in ≥ 3 of 4 facings, and the same test with the cone set back to 10° is **red**; a crafted-but-unplaced defence loses within 60 s of arrival and the fall is soft; a bot reaches L3 using only wave drops; no wave over 6 min of mod time; wall time per `fake.step` (measured by the test with `performance.now()`) is under 8 ms at p95 over the steps that ran a search.
- **E2E** (`npm run e2e:siege`; Playwright, headless, muted, own port, API blank; the pack is shipped by then so no devpack atlas): `MODS_E2E_SCRATCH` is set by the script; `tuning` (fast timers, inside the clamp ranges) is injected with `page.addInitScript` that **merges idempotently** into the world's meta record `minicraft:v3:world:<uuid>:meta` (`mods.storage.siege.tuning`) before load, after waiting until the record shows `mods.enabled` containing `siege` (the autosave debounce is 5 s; patching after load is wiped by the pagehide save). Switch on, place the treasure, research, craft and place a Berry Turret, see the gate marker on the M map, a zombie appear, die, drop a bone; a second run with no defence placed: the treasure falls softly and the block returns; a third run with a hut around the treasure after a won wave: at most the hemisphere is removed. Screenshots read.

### 10.4 Performance gate

`perf:bench` headless with a scripted 20-mob wave (B5 owns `scripts/perf-bench.ts` and adds a `--wave` phase and the draw-call metric `render.info.render.calls`): the added draw calls from **boxes** ≤ 260 (effects counted separately, ≤ 78 more; baseline 168; measured 142 boxes → 310 total for 20 mixed mobs + 3 gates; the worst frame with sparks, puffs and shots is 506), p95 frame time within +10 % of the same phase without a wave (informational column; software GL is noisy, so compare only against a baseline taken the same way). `funnel-bench` A/B alternating.

### 10.5 Release (docs/siege.md; nothing is done by this spec)

`mobs` branched from staging and also carries spec A, kingdoms, geotags and roads (none live): merging ships all of them, and `server/README.md` gives **different orders** for them (geotags: server, bots, site; kingdoms: site, bots, server with `MC_MIN_CLIENT=3`). **The combined order is Julien's decision**; the siege adds no step of its own (CatalogMax stays 1009; no wire change; packs are off in multiplayer). The siege's own steps:
1. Merge to staging; before the merge run `npx tsx scripts/check-mod-ids.ts --base <last deployed commit or tag>` (after the merge `--base staging` is vacuous; for the first release nothing has shipped ids, so it is a no-op); then `npm run build-atlas`, `npm test`, `test:bot`, `bots:test`.
2. **API first**: `./deploy.sh` then `./deploy.sh --verify` (must print `modsField 1`).
3. Site: build in a clean worktree as in `server/README.md` "Kingdoms rollout" step 1; `check-dist`.
4. Upload assets, **then `atlas.png` and `atlas.json`** (no-cache), **then `index.html`**; purge `/minicraft/`. (New bundle + old atlas crashes every world: "Atlas missing tile siege_…". Old bundle + new atlas works: tiles are looked up by name.)
5. Verify: `curl …/atlas.json | grep -c '"siege_pebble_shooter_front"'` prints 1 (the unquoted word also matches the `_empty` key and prints 2).
6. The siege is OFF by default; "Treasure Siege" appears in the Esc menu of every solo world.
Rollback is safe for terrain; pop mines and shooters turn invisible and walk-through in an old build.

## 11. Risks and accepted limits

- **Balance** needs Noah: first values in `tuning.ts` (B11); a sealed box around the treasure beats every walker wave (stuck mobs are "beaten", no drop) — accepted, and a fine child strategy.
- **Soft early blast** (B9) differs from the request; two tuning values restore it. **Questions for Julien:** should Noah lose blocks at all on his first loss (radius 3, or smaller for waves 3–5)? should broken blocks come back as items? is the treasure usually inside his main house?
- **Path cost** is bounded by the pool (B13) and measured by the simulation; weak tablets may need a smaller pool (tunable).
- **Draw cost** is bounded by the 260-box cap.
- **Persisted formats** freeze at release (B12).
- **Mobs vanish on reload** (B6); ammo refills on reload (§8); a reload restarts the between-waves countdown (halved once), so a very short session may not see the next wave.
- **Seams**: planet worlds wrap east–west; all positions canonical, windows unwrapped; tested.
