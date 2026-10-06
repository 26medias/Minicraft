# Road Builder bot — design

Status: draft for gate 1 · Branch `roadbuilder` (worktree `.claude/worktrees/roadbuilder`, on `geotags` 7465787, which
carries the unmerged geotags feature this bot reads) · 2026-10-05 · quick Anvil (one review round per gate)

## 1. What and why

The City bots now tag what they build (`road`, `road-end` with `open`, `intersection`, `door`). Nothing yet reads those
tags. The **Road Builder** is a build bot that finds open road ends, plans a road to the nearest thing they should join
(another district's road end, a door, a road), and builds it:

- **Slopes:** where the two ends are at different heights it grades the road with a managed slope.
- **Tunnels:** where a hill is in the way it bores through it with tunnel TNT (unlimited, as the bots' free blocks are).
- **Bridges:** over water and gaps it builds one of three bridge architectures, chosen by span.

Julien's decisions (2026-10-05): build it as a new bot on the existing build engine; use tunnel TNT to blast through
obstacles; connect roads at different levels with a managed slope; new generators for 2 or 3 bridge architectures; a
**quick** Anvil (one review round per gate, no re-gates).

### Defaults I chose (no question was needed)

- **One link at a time, claimed by a tag:** it writes a `link` tag when it starts a connection (`data.state:
  "building"`) and updates it to `"done"`; if the connection is abandoned it removes the tag. Any `link` tag
  referencing an end closes that end for every reader (`isOpenRoadEnd`), so two linkers never build the same road.
- **Reach:** a road is at most 160 blocks long. Further apart is not attempted.
- **Targets, in order of preference:** the nearest open road end of a different district; else the nearest door with
  no `link` tag; else the nearest `road` tag of a different district. (A district's own ends are never joined to
  itself.)
- **Width** follows the road it leaves: `half` from the end's `road` tag, 1 or 2 (3 or 5 wide).
- **Safety = the other build bots'** (the lenient kid-build rule Julien already approved: builds of 25+ blocks keep a
  3-block gap), plus stricter limits for the dangerous parts: no blast, tunnel mouth or bridge pier within 12 blocks
  of any cell a kid edited, and no blast while a non-bot player is within 16 (the engine already holds).
- **Roman and Estate** builds get tags too (their boulevard, road ends, doors), because they are the first thing
  Julien wants connected; this is a small addition to the estate planner.

### Non-goals

Switchbacks or serpentines (a height difference larger than a third of the road length is reported unroutable),
curved bridges, railways, road intersections as designed objects, visible tags, boat clearance under bridges,
multi-lane roads, changing the City planners' own roads, anything in the live deploy (Julien deploys).

## 2. Vocabulary

- **Route:** an ordered list of **runs** from the start approach cell to the target approach cell.
- **Run:** a straight-ish stretch of one kind: `ground` (graded road on land), `tunnel` (bored through rock) or
  `bridge` (over water or a gap).
- **Profile:** the road surface height `y` for each column of the route.
- **Grade:** at most 1 block of rise per 3 columns (1:3); a step is one full block with at least two flat columns
  after it, so a walking player can climb it with a jump.

## 3. How it works

### 3.1 The cycle (a normal build-engine bot)

`roadsBot: BotDef` (`id: 'roads'`, `stateDir: 'roads'`, `family: 'roads'`, `selector: 'rules'`, `blasting: true`,
`fastBuild: true`, cooldown 3 minutes) with a `roadPlanner`. Each cycle the planner waits for `world.geotags.ready`,
lists open road ends and unlinked doors, picks the cheapest pair (§3.2), routes it (§3.3), and the engine builds it
run by run (each run is a `TownElement`, resumable after a restart). Failed or unroutable ends back off (1, 2, 4, 8, 16
minutes, as the other bots do) and are remembered in the state file.

### 3.2 Choosing a pair

Candidates are open ends within 160 blocks of the bot's anchor (`last-district`), ordered by straight distance (seam
aware). For each, the nearest target (preference order above) within 160. The pair with the smallest estimated cost
wins. The target cell is the target's `approach` cell, which tags already give as the standing cell.

### 3.3 Routing

- **Grid:** the columns of a box around start and goal, with a 24-block margin, seam aware (`wrapX`).
- **Column facts** (cached): ground height (`groundTop`), liquid depth, kid/protected cells, other bots' footprints, trees.
  Forbidden: kid cells and their 3-block ring, other districts' buildings, the spawn area.
- **Search:** A* over columns. Cost per column: 1 on ground, plus the cut and fill the profile will need; 2 per block of
  rock to tunnel; 3 per bridge column. Bridges and tunnels must be straight runs of at least 4 columns (so a bridge is
  never a zigzag). The search yields every few hundred nodes (the engine rule: a long synchronous search drops the bot).
- **Profile:** for each run a dynamic programme picks `y[i]` minimising total cut and fill against the ground height
  `g[i]` subject to the 1:3 grade and the fixed heights of the two ends. If the height difference is more than a third
  of the length it is `too-steep` (non-goal: no switchbacks).
- **Tunnel decision:** where the profile would cut deeper than 3 blocks for 6 or more columns, that stretch becomes a
  `tunnel` run; shallower cuts stay open cuts.
- **Bridge decision:** liquid columns, and dry gaps where the fill would exceed 6 blocks, become a `bridge` run.
- **Verify:** `verifyRoute(world, route)` is a pure walk check (every step up ≤ 1, headroom of 2, no liquid underfoot,
  no gap) run on the plan and again after building; a failed check marks the link abandoned.

### 3.4 Tunnels

The tunnel run clears the real `tunnelCells` geometry (3 wide, 3 tall, `TUNNEL_LENGTH` 24 per TNT; a wider road adds
plain clear cells for the extra width), one TNT point every 24 columns, only natural solid cells (never liquid, never
bedrock or anything with hardness ≤ 0), with the engine's blast path (batch, fuse, hold while a non-bot player is
within 16, re-check ownership after the fuse). Then it lays the floor, side walls where the rock is loose, and a lamp
every 8 columns. A tunnel whose mouth would sit within 12 of a kid-edited cell is not planned.

### 3.5 Bridges (three new generators)

Pure functions in `bots/src/build/library/bridges.ts`, returning ops along a straight axis, parameterised by the
column list, `half`, the deck height `y`, the floor height under each column (water bed or gap bottom) and a bridge
style. Chosen by span (columns of liquid or gap, including approaches):

| Kind | Span | Look |
|---|---|---|
| `deck` | up to 8 | a flat deck with a railing on both sides; no piers (the existing `roadOps` deck, plus rails) |
| `pier` | 9 to 24 | a flat deck on piers every 6 columns down to the bed, railings, a lamp per pier |
| `arch` | 25 to 60 | stone arches between piers every 12 columns, a deck on top that may rise gently over the middle (within the 1:3 grade), railings |
| `suspension` | over 60, up to 160 | two towers at the ends of the main span, a flat deck, cables (hanging rows on both sides), railings |

Bridge styles are new slots in the style data (`deck`, `rail`, `pier`, `arch`, `cable`, `tower`), filled for every
style family and checked against the block catalog by the existing style test.

### 3.6 Writing tags

When a route is accepted it writes `linkTag({ box: <start approach cell>, refs: [endId, targetId], key:
'link:<endKey>', data: { state: 'building', runs: [...kinds and lengths], length } })`; when the route is built and
verified it updates `state` to `done`; if abandoned it removes the tag (`removeTag`). The linker also tags the road it
builds (`road`, `road-end`s are not needed: the ends it joined are already closed by the link). Tagging is best-effort,
as everywhere else: a refusal switches tagging off for the session and the build carries on.

## 4. Roman and Estate tags

The estate planner (Roman and Estate bots) gains `withEstateTags`: `road` for its boulevard (segment, dir, half),
`road-end` for each open end (`approach` is the standing cell, `open: true`), `door` for each finished building
(`facing`, `approach`, `building`). Same rules as the City tags (done elements only, by key, sweep of its own stale
tags, best-effort).

## 5. Tests

Everything pure is a function with fixtures on the fake world (`bots/test/fake-port.ts`):

- **Profile:** the grade never exceeds 1:3, the ends are hit exactly, cut+fill is minimal on known cases, a too-steep case.
- **Router:** a hill gives a tunnel run, a valley a fill or a bridge, a lake a bridge, kid cells are routed around, the
  seam is crossed (a route from x = 505 to x = 6 is short), no route returns `unroutable`.
- **Bridges:** per kind, the deck is continuous and level (or within grade), railings both sides, every pier reaches
  the floor, nothing outside the run's box, ops only on air/liquid.
- **Tunnels:** the cleared cells equal the `tunnelCells` union of the TNT points; nothing liquid or unbreakable is cleared.
- **verifyRoute** on good and bad routes; **claim protocol** with the fake tag server (second linker skips a claimed
  end; an abandoned link is removed).
- **Engine integration:** two City districts with a hill and a lake between them: the bot links them, the walk check
  passes, the second run makes zero edits. The e2e leg runs on a local server (never the live one).
- Each test names its red breakage (the Anvil rule).

## 6. Rollout

Local only until Julien deploys: the bot is added to `BOT_DEFS` and the panel; it is never started by the build or tests
against the live server. Rolls out with the geotags branch (the server must support tags). Docs: `docs/geotags.md`
(the recipe now points at the real bot), `docs/bots.md`, `bots/src/build/README.md`.
