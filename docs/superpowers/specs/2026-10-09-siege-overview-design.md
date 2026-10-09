# Treasure Siege: overview (spec 0)

Status: approved design, 2026-10-09. Branch `mobs`, cut from staging ff27317. Options board:
https://claude.ai/artifact/M7iiJbRas3d16sjQsRWNp8 (private).

This document is the base for three build specs (A, B, C, §9). It records the vision, the nine decisions, the game
rules and the architecture. It does not contain the build details: each build spec owns them.

## 1. Vision

Noah wants mobs and a goal beyond building and exploring. He reads the Plants vs. Zombies comics and wants that idea in
the game:

- Mobs attack in **waves**. They go to the player's **treasure block**.
- The player **cannot hit mobs** (no weapons). Only **automatic defence blocks** hurt them.
- The player builds and crafts defences to protect the base. Better defences need **research**.
- If a mob mines the treasure, the treasure blasts like TNT, the kingdom ends, and the treasure goes back to the
  inventory.

The game must stay extensible: blocks, recipes, research, mobs and defences come from **mods** (rule packs), not from
hard-coded engine rules. Noah will have new ideas; a new idea is a new row, or new rules code in a mod.

Building, mining and exploring still work without the siege. A world with no mod plays as today.

## 2. Non-goals update (CLAUDE.md)

- Removed from the hard non-goals: "Mobs" and "progression systems" (the research tree is a progression system).
- Kept: no health, no hunger, no damage to players, no player combat, no chat, no achievements or quests.
- Kept: **no mod loading by players.** Mods are folders in the repo, built into the site and the mod host.
- Added: mobs exist only through mods. They never hurt players.

## 3. Decisions

| # | Question | Decision | Why |
|---|---|---|---|
| D1 | Where does the siege run? | **Both modes, single player first.** Solo gets one treasure block, the target only (no zone rule). | Noah can play at any time; the first build has no network sync. Changes kingdoms ruling R1. |
| D2 | How is a mod built? | **Content + rules, two hosts.** `mods/<name>/` holds rows and TypeScript rules on a Mod API. Solo: the browser hosts the rules. Multiplayer: a Node mod host on the bot SDK, role `mod`; the Go server relays. Mods are on or off per world. | Julien's model: a local process next to the Go server, the server as relay, no new tunnel. One rules code base for both modes. |
| D3 | Can mobs break blocks? | **Mob kinds decide; dug blocks stay dug.** Walker, climber, digger, flyer. Early waves have walkers only. | Walls and mazes are a real strategy; each new mob kind needs a new answer. Repair is part of the game. |
| D4 | When do waves come? | **Random, with a warning.** 6–12 min of the owner's play after the last wave; a horn and a 45 s countdown. | Random, as asked, but never a surprise loss. |
| D5 | Who owns research in multiplayer? | **Each player, in each world**, saved with the inventory. | Same storage as today's extras; a friend's research never makes Noah's waves harder. |
| D6 | How is a defence row written? | **Parts that combine:** trigger + aim + payload + numbers. | Julien's list maps 1 to 1; few parts give many defences; each part is tested alone. |
| D7 | Where are facing and ammo kept? | **Variant ids + mod storage.** 4 facings × (full, empty) ids per defence; ammo in per-world mod storage. | No change to chunks, saves, snapshots or the edit protocol. |
| D8 | Where do looks come from? | **Pack mob skins + code-drawn defence tiles.** | Same licence path as the blocks (CC BY-SA, import table, check per file). |
| D9 | Where do mobs come from? | **A mob gate**, 40–60 blocks from the treasure, outside the kingdom, shown on both maps from the warning on. | A clear lane, as in Plants vs. Zombies: Noah sees where to build. |

Also decided: **mobs drop items.** A beaten mob drops a siege ingredient (a row) into the wave owner's inventory, with
a toast. Some defence recipes need it, so waves feed the research loop.

Art rules stay: no Mojang art, no hand-edited PNG, no Plants vs. Zombies art or names. The player skins are not
licensed for redistribution, so mobs cannot reuse them.

## 4. Game rules and first numbers

All numbers are first values in pack rows. They are tuned after Noah plays.

- **Start.** The siege mod is on in the world. Waves come only when the owner's treasure is placed and the owner has
  crafted at least one defence. The first wave comes 2–4 min after the first defence craft. Then 6–12 min of the
  owner's play after each wave ends. The timer stops in the Esc menu, while the tab is hidden, and while the owner is
  offline.
- **Level.** L = the owner's highest research tier (1–5 in the first pack).
- **Warning.** 45 s: a horn, the gate appears, the HUD shows "Wave 3 in 0:45".
- **Wave size.** 3 + 2 × L mobs, +1 per 3 waves survived, at most 20 alive at once. They walk out of the gates over
  about 20 s. Gates: 1 at L1–2, 2 at L3–4, 3 at L5. A gate stands on dry ground with a walk path to the treasure.
- **Mob kinds.** Picked by weight among the kinds with `minLevel ≤ L`. First pack: L1 zombie (walker), L2 fast walker,
  L3 spider (climber), L4 mole (digger), L5 bat (flyer).
- **Paths.** A path to the treasure for the mob's move kind, found again every 2 s or when a block near the path
  changes. A walker with no path walks to the closest point and waits there. A digger breaks the cheapest blocks in
  its way: time = block hardness × its dig factor, with cracks. A dug block is gone and drops nothing. Mobs may dig
  inside kingdoms.
- **Players.** Mobs ignore players. Mobs and players do not collide. Players cannot hit mobs.
- **Treasure attack.** A mob that touches the treasure mines it for 10 s. Everyone sees the cracks; the owner's HUD
  shows a bar and "Your treasure is under attack!". One mob mines at a time; the others wait. If that mob dies, the
  cracks reset.
- **Treasure falls.** A TNT blast (the radius of one TNT; it breaks blocks). The kingdom ends (multiplayer). The
  treasure goes back to the owner's inventory. Toast: "Your treasure fell! Place it again." The other mobs go away in
  a puff. The wave ends and the next timer starts. Research is kept.
- **Wave won.** All mobs are gone: toast "Wave 3 won!" and a fanfare. A mob stuck for 4 min goes away; that counts as
  a win.
- **Drops.** Each beaten mob gives its drop row (for example 1 bone) to the wave owner: toast "+1 Bone".
- **Defences.** Placed like blocks, facing away from the player (4 horizontal facings). R on a defence turns it 90°
  clockwise. A trigger is checked 10 times per second; a defence fires at most `rate` times per minute. At 0 ammo it
  goes gray (the empty variant). Mining any variant gives the base item back, full: "mine it and place it again"
  refills it.
- **Shots.** A shot flies at its speed, straight or in an arc. It hits the first mob on its way, or stops on a solid
  block without damage to the block. Splash hurts mobs nearby. A blast payload hurts mobs in its radius; it breaks
  blocks only if its row says so; `selfDestruct` removes the defence.
- **Safety.** Defences and mobs never hurt players. Player TNT and area pickaxes still never remove a treasure
  (kingdoms R3); only a mob's treasure attack does.
- **Research.** A research row has a tier, ingredients and the research it needs. Crafting it uses the ingredients
  and adds it to the tree for good. It is never placed, never mined, never on the hotbar. Recipes may need research.
  Research cards sit in the Craft screen's "Research" tab (a pack craft tab); a card whose research is missing is locked
  and shows the picture of what it needs (spec A, §5).
- **Multiplayer.** Each player has their own waves, at their own treasure, only while they play. A friend's defences
  shoot at any mob. A wave's mobs go only to their owner's treasure.

## 5. Architecture

### 5.1 Three layers

| Layer | Holds | Read by |
|---|---|---|
| **Content** (rows) | Blocks, textures, research, recipes, mob kinds (model, skin, size, speed, health, move kind, dig factor, `minLevel`, weight, drop), defence rows, sounds. | The browser and the mod host. |
| **Rules** (mod code) | Wave director, paths, defence firing, treasure attack and blast, drops. | The mod host only (browser host or Node host). |
| **Engine** (core) | Generic parts: pack merge, research tab, facing variants and R, mob and effect drawing, HUD line, gates on the maps, the solo treasure. It knows no mod by name. | Everything. |

Two levels of change for a new idea: a defence inside the existing part kinds is a new row; a new kind of behaviour is
new rules code in the mod. The engine changes only when the Mod API needs a new verb.

### 5.2 A mod folder

```
mods/siege/
  pack.ts          // id range, name, the rows below
  blocks.ts        // defences (each makes 8 variant ids), the gate look, drops
  research.ts      // the tree
  recipes.ts       // defence recipes, with `requires`
  mobs.ts          // mob kinds
  tiles.ts         // code-drawn defence tiles; skin rows for the import table
  rules/           // TypeScript on the Mod API only
```

Each pack owns a frozen block id range (siege: 1100–1999; dev packs 65000–65099 never ship). Ids are never renumbered,
like the catalog.

### 5.3 Example rows (names and numbers are examples)

```ts
{ id: 1120, name: 'pea_shooter', label: 'Pea Shooter', texture: 'pea_shooter',
  trigger: { kind: 'sight', range: 12, cone: 10 },
  aim:     { kind: 'fixed' },
  payload: { kind: 'projectile', damage: 2, speed: 18, look: 'pea' },
  rate: 60, ammo: 120 },                       // shots per minute; ammo 0 = unlimited

{ id: 1123, name: 'potato_mine', label: 'Potato Mine', texture: 'potato_mine',
  trigger: { kind: 'touch' }, aim: { kind: 'none' },
  payload: { kind: 'blast', radius: 3, damage: 20, breaksBlocks: false, selfDestruct: true },
  rate: 0, ammo: 1 },

{ id: 'research_shooters', label: 'Shooters', tier: 1, needs: [one('iron_ore', 8)] },
{ id: 'pea_shooter', output: block('pea_shooter', 2), needs: [one('moss_block', 6), ore('iron', 2)],
  requires: ['research_shooters'], tab: 'defence' },

{ name: 'zombie', label: 'Zombie', model: 'humanoid', skin: 'zombie', move: 'walker',
  speed: 1.2, health: 10, digFactor: 0, minLevel: 1, weight: 10, drop: { name: 'bone', count: 1 } },
```

Part kinds in the first pack: triggers `touch`, `distance`, `sight`; aims `none`, `fixed`, `arc`, `auto`; payloads
`projectile`, `blast`. Julien's "explodes and moves around" effect is a later part kind (`move: { kind: 'roll' }`).
The pack check refuses mixes that make no sense (for example `touch` + `auto`).

### 5.4 The Mod API (sketch; spec A, `2026-10-09-mod-system-design.md` §7, owns the exact shape and has superseded this list)

- **World:** read a block; edit blocks; find a path for a move kind.
- **Players:** who is in, where, their research level, their treasure.
- **Events:** tick (10 per second, fixed step), join, leave, block edit, player action (from a key or a button).
- **Mobs:** spawn, move, hurt (red flash), remove.
- **Effects:** shot from A to B, blast at a point, cracks on a cell, sound.
- **HUD:** one text line and one bar per player.
- **Items:** give a block to a player.
- **Storage:** get and set JSON, per world, per mod, with a size cap.
- **Random:** a seeded generator from the host, so tests can replay a wave.

Three implementations: the **browser host** (solo), the **Node host** (multiplayer, on the bot SDK), and a **fake
host** for unit tests. One shared API test suite runs on all three.

### 5.5 Single player

The browser host runs the rules in the game loop at 10 ticks per second (fixed step). It stops in the Esc menu and
when the tab is hidden. Mod storage goes into the save as one new optional field: old saves load, old clients ignore
it (see the world v2 rule: never break saves). The solo treasure: one per solo world, granted like in multiplayer,
placed and mined back by its owner, with no zone rule.

### 5.6 Multiplayer

- **Go server:** a `mod` role with its own token (`MC_MOD_TOKEN`). A mod connection may edit inside kingdoms. The
  server relays mob, effect and HUD messages to browsers, and player actions to the mod host of that world. It keeps
  a per-world mod list (sent in `welcome`) and per-world mod storage with a size cap. `MC_MIN_CLIENT` goes up.
- **Bot SDK:** `ModClient` next to `BotClient`. It implements the Mod API on the relay.
- **Mod host:** `npm run modhost -- --mod siege`, a user unit `mcmod-siege` (never a `minicraft-*` name). It joins
  every world that has the mod on. If it stops, the siege pauses; building still works.
- **Browser:** draws what the host sends and moves mobs smoothly between updates, as it does for remote players.
- **Research level:** the browser sends the player's level and research to the mod host (the no-auth model: the name
  is the identity, kingdoms R12).

## 6. Testing (all specs)

- The fake host runs the rules in unit tests: a wave, a path per move kind, a shot, a treasure loss, a drop. Seeded,
  so a run replays.
- One API test suite runs on the fake, browser and Node hosts, so they cannot drift.
- The pack check: ids in the pack's range and frozen; every recipe input exists; every research link exists; no
  research cycle; no part mix that makes no sense; every texture has a source row with a licence.
- Multiplayer e2e: a local `mcserver` on a temp database, a local mod host, two headless browsers. Never the live
  server, never the production site.
- Every review gate must show a test that goes red on a broken build.

## 7. Risks

- **Path cost.** Up to 20 mobs path-finding in a voxel world, 10 ticks per second. Paths are found again only every
  2 s or on a nearby change, and searches have a node cap. Spec B measures it.
- **Hidden tab in solo.** Browsers slow a hidden tab; the host pauses instead.
- **Mod host down.** The siege pauses in every multiplayer world; building is not affected.
- **Pack skins.** Some mob textures in the source packs may have other licences. Each file is checked; a refused file
  gets a code-drawn skin.
- **Frustration.** A treasure blast breaks nearby builds (D3 + the TNT blast). The warning, the gate on the map and
  the first, gentle waves are the counterweight. The kid-playtest reviewer checks this at spec B's gate.

## 8. Accepted limits

- The browser is trusted for the research level (no-auth model, kingdoms R12).
- Mining any defence variant refills it. This is a chore, not an exploit worth a rule.
- Waves come only while the owner plays: in multiplayer a kingdom never falls while its owner is away.

## 9. Build specs

| Spec | Contents | Done when |
|---|---|---|
| **A** | Mod system and generic engine parts: pack format and merge, id ranges, pack check, Mod API, browser host, fake host, mod storage in the save, research tab, `requires` on recipes, facing variants and R, the solo treasure. | In single player: craft a research, craft and place an inert defence, turn it with R. A test mod passes the API suite on the fake and browser hosts. Old saves load. |
| **B** | The siege mod in single player: mob drawing, paths for four move kinds, defences, waves, gates, HUD, treasure attack and blast, drops, mob skins through the import table. | Noah plays a full siege in single player on localhost. Then a site deploy, with Julien's go-ahead. |
| **C** | Multiplayer: Go `mod` role, relay, per-world mod list and storage, kingdom rights; SDK `ModClient`; `npm run modhost`; unit `mcmod-siege`; `MC_MIN_CLIENT` up; e2e with two headless browsers. | Two players defend in one world on a local server. Then the rollout (site, mod host, server), with Julien's go-ahead. |

Each build spec runs the full Anvil: spec, 4-lens gate (rigour: senior-spec-reviewer; engine: minecraft-3d-architect;
boundaries: saves, protocol and rollout; player: kid-playtest-lens), plan, the same gate, build, verify.
