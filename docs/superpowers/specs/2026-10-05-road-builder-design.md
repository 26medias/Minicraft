# Road Builder bot — design

Status: revised after gate 1 and gate 2 · Branch `roadbuilder` (worktree `.claude/worktrees/roadbuilder`, on `geotags` 7465787, which
carries the unmerged geotags feature this bot reads) · 2026-10-05 · quick Anvil (one review round per gate)

## 1. What and why

The City bots tag what they build (`road`, `road-end` with `open`, `intersection`, `door`). Nothing reads those tags yet.
The **Road Builder** is a build bot that finds open road ends, picks the nearest thing each should join (another
district's open road end, or a door with no link), plans a road to it, and builds it:

- **Slopes:** where the two ends are at different heights it grades the road with a managed slope.
- **Tunnels:** where a hill is in the way it bores through it with tunnel TNT (unlimited, as the bots' free blocks are).
- **Bridges:** over water and gaps it builds one of three bridge architectures, chosen by span.

Julien's decisions (2026-10-05): a new bot on the existing build engine; tunnel TNT to blast through obstacles; managed
slopes between roads at different levels; new generators for 2 or 3 bridge architectures; a **quick** Anvil.

### Rules that need Julien's say-so (guide Rule 1) and what this spec does

- **Water for bridge piers** (the guide allows water displacement only for Mansion and Roman): **recorded as approved**
  by his bridge request. Narrow exception: only ops marked `over: 'water'` by a bridge generator, never lava, only
  inside the link's own columns, and each placement still passes `judgeSafety` (see §3.7).
- **Lenient kid rules** (only city, smartcity, mansion, roman have them): **not granted**. The roads bot uses the
  strict rule: any kid edit is a kid cell, plans stay 12 blocks from them, and the stop signal applies. It will not
  enter Noah's towns. One line switches it later (`kidRules: 'lenient'`) if Julien agrees.
- **`fastBuild`** (approved for Mansion and Roman only): **off** for the roads bot. One line switches it on. Big bridges
  are slow without it (about 0.6 s a block); that is accepted for now.

### Defaults chosen

- **One roads bot per world.** Two instances could link the same end; that is documented as unsupported, not arbitrated.
- **Reach:** a road is at most 160 blocks. **No seam crossing in v1**: a route whose box leaves 0..511, or an end within
  24 blocks of the seam, is `unroutable` (the build engine has no wrap support yet).
- **Targets:** the nearest open road end of a different district; else the nearest door with no `link` tag. (Joining a
  road mid-segment would need an intersection design: out of scope.)
- **One link per pair of districts.** Two districts that already have a `link` between them (its `data.districts`) are not
  joined again, however many open ends they have. Without it two City districts with 12 rim ends each would get a road per
  end, one per cycle, forever. One line removes the rule if Julien prefers more roads.
- **A failed road is not rebuilt on its own debris.** An end whose route could not be planned or whose road failed its walk
  check waits 1, 2, 4, 8, 16 minutes; but a road that **left blocks behind** (any block placed or cleared) is given up for
  good: its blocks are not natural, so a second route detours round them and builds a mostly parallel road, again and again,
  never verified. Only deleting the end's entry from `endBackoff` in the state file frees it.
- **Width:** the narrower of the two ends' `half` (1 or 2).

### Non-goals

Switchbacks (a height difference over a third of the length is `too-steep`), curved bridges, railways, mid-road
junctions, visible tags, boat clearance under bridges (deck at `waterTop + 1` as `roadOps` does today), multi-lane
roads, the road crossing the seam, changing the City planners' roads, anything in a live deploy (Julien deploys).

**Known limit (gate 2):** other bots keep clear of a route only where it is already built, plus the one-cell box of its
start. A district another bot plans across the unbuilt part of a road makes that road skip those cells and end unverified:
benign (no link is written, nothing of anyone's is overwritten, the end is given up for good because blocks were placed).
Protecting the unbuilt columns would mean the other bots' `avoid` boxes reading a road's elements; deferred.

## 2. Vocabulary

- **Route:** an ordered list of **runs** from the start approach cell to the target approach cell.
- **Run:** a straight stretch of one kind: `ground` (graded road on land), `tunnel` (bored through rock) or `bridge`.
- **Profile:** the road surface height `y` per column. End heights are the roads' block `y` (`plazaY`, the tag's box y;
  the `approach` cell is `plazaY + 1`).
- **Grade:** at most 1 block of rise per 3 columns; a step is one full block followed by at least two flat columns.
- **Headroom:** the player jumps 1.33 blocks and is 1.8 tall: at every step column the cells `s+1 .. s+3` above the lower
  floor must be free in both the lower and the upper column.

## 3. How it works

### 3.1 The cycle

`roadsBot: BotDef` (`id 'roads'`, `stateDir 'roads'`, `family 'city'` (the bridge slots live in the city families),
`selector 'rules'`, `blasting true`, `fastBuild false`, `anchor 'end'` (the nearest open end), `searchRadius 160`, cooldown
3 minutes) with a `roadPlanner`. Three planner hooks, because `decide` cannot wait and cannot say "no plan":

- **`anchor`** (async, before the search): awaits `world.geotags.ready` (30 s at most) and names the nearest open end; the
  engine searches from there.
- **`search`** (a sync generator that yields, the engine rule): lists open ends (`isOpenRoadEnd`) and unlinked doors, picks the
  cheapest pairs (§3.2), and routes up to 3 of them (§3.3). The route is made here, not in `decide`: a search that finds
  nothing already gets the engine's radius retries, its log line and its wait, and leaves no empty district behind.
- **`decide`**: stores the plan: `TownPlan.link = { endId, endKey, targetId, targetKey, … }` (the whole route is kept in it).
- **`finish`** (once, when every element is done or abandoned, before the district counts as done): walks the built road
  again and records the verdict; a failure backs the end off (see Defaults: for good when blocks were left).

The engine builds the plan element by element. A failed or unroutable end backs off 1, 2, 4, 8, 16 minutes (an optional
per-end field in the state file, `endBackoff`; `fail(ref, forever)` gives one up for good).

### 3.2 Choosing a pair

Candidates: open ends within 160 blocks of the anchor, ordered by straight distance. For each, the nearest target
(preference above) within 160 and not near the seam. The cheapest estimated pair wins. The target cell is the target's
`approach` cell, which the tags give as the standing cell.

### 3.3 Routing

- **Facts:** the columns of a box around start and goal with a 24-block margin: ground height (`groundTop`), liquid depth,
  kid cells and their ring, other bots' footprints, trees. Filling them is sliced with the engine's `Slicer`
  (15 ms budget) and cached across the engine's radius retries. Forbidden: kid cells + a ring of **13**, other districts'
  buildings, the spawn area. The ring is one wider than the kid rule's 12: the router asks about the road's footprint, but the
  engine checks each element's columns (the footprint and one more) at 12, inclusive, when the element starts; planning at 12
  would plan roads the engine abandons.
- **Search:** A* with direction-aware states over columns, 40,000 node cap (then `unroutable`). Costs: 1 per ground
  column plus its cut and fill; 2 per block of rock to tunnel; 3 per bridge column. The cost of a node is the cost of
  its whole cross-section (width `2·half+1`). Tunnel and bridge runs are straight and at least 4 columns long.
- **Profile:** a dynamic programme per run minimising cut and fill against the ground heights `g[i]` under the grade
  rule and the fixed end heights. Over water or a gap the heights are free subject to the grade, with a floor of
  `waterTop + 1` **and one above the highest ground under the road's whole width** (a diagonal shore or a bank that rises
  under a side lane must not leave the deck at or below the ground: the generators refuse it), and meet the banks. Too steep →
  `too-steep` (backoff).
- **Tunnel decision:** where the profile cuts deeper than 3 blocks for 6 or more columns, that stretch is a `tunnel`
  run. A tunnel is **rejected** if any cell of its clear volume plus a one-cell shell is liquid or lava, or opens into a
  cave pocket of more than 12 air cells. (The engine's blast path drops cuts next to liquid silently, so the planner
  must exclude them up front.)
- **Bridge decision:** liquid columns, and dry gaps where the fill would exceed 6 blocks, become a `bridge` run;
  pier height is capped at 20.
- **Elements:** each run is cut into elements of at most 60 columns, so kid and build protection (which the engine reads
  around an element) stays accurate. An arch or a suspension bridge is one element of up to 160 columns (its design spans the
  whole run), so the engine's kid check at an element's start reads the element's whole bounding box, not a fixed radius round
  its first column (§3.7).
- **`verifyRoute(world, route)`:** a pure walk check (each step up ≤ 1, the headroom rule above, no liquid underfoot,
  no gap), run on the plan and again after building. The link is `done` only if every run is `done` with nothing
  skipped and the check passes; otherwise it is abandoned. The plan is walked in the world as it will be (the planned edits
  applied), from the same function that makes the engine's edits, so a plan is only kept when its own edits walk.
- **A refusal at build time.** A tunnel or a bridge the generators refuse when its element starts (the world changed since
  the plan: lava in the shell) gives no edits, and the elements after it are abandoned, so a road that cannot be finished
  adds no more debris.

### 3.4 Tunnels

A tunnel run's `ops()` returns `{b: null}` for every cell of a prism: width `2·half+1`, 4 high (the walking surface to
`y+3`; level wherever the profile steps), along the run. The engine blasts them in its normal batches with the engine's
batch, fuse, hold-while-a-non-bot-is-within-16 and ownership re-check. The blast visual is the `tunnel_tnt` effect
(an engine option `blastFx`), the cleared cells are the prism. Only natural solid cells are cleared (never liquid,
never hardness ≤ 0). Then the floor and a lamp every 8 columns. No tunnel mouth within 12 blocks of a kid cell. The hold
is judged on the cells that would really be cut (a player by cells that are already air does not hold a road). A cut the
judge drops for liquid beside it (nothing may flood) leaves a pillar: it is counted in the element's `skipped`, so the road
is not `finished`.

### 3.5 Bridges (three generators, two shipped first)

Pure functions in `bots/src/build/library/bridges.ts`, parameterised by the column list, `half`, the deck profile, the
floor under each column and a bridge style, returning ops (with `over: 'water'` for any placement into water) or `{ err }`.
They only place; the planner prepends the bridge's **room** (`bridgeRoom`: the deck cell and the four above it across the
width, cleared top down: a tree's leaves over the water, a bank's lip) in the one function that makes a road element's edits,
so the plan walk and the engine see the same thing:

| Kind | Span | Look | Wave |
|---|---|---|---|
| `deck` | up to 8 | flat deck with railings both sides; no piers | 1 |
| `pier` | 9 to 24 | flat deck on piers every 6 columns down to the floor, railings, a lamp per pier | 1 |
| `arch` | 25 to 60 | stone arches between piers every 12 columns, deck on top (within the grade), railings | 2 |
| `suspension` | over 60, up to 160 | two towers at the ends of the main span, flat deck, hanging cables both sides, railings | 2 |

Until `arch` and `suspension` exist, a longer span is `unroutable`. Bridge styles are new slots in the style data
(`deck`, `rail`, `pier`, `arch`, `cable`, `tower`) for every family, checked against the block catalog by the existing
style test. Rough sizes at width 5: deck ≈ 70 blocks, pier ≈ 400, arch ≈ 900, suspension ≈ 2,000.

### 3.6 Ops for a graded road

A new `gradedOps(cols)` in `ops.ts` takes a column list with a `y` each: it clears from `max(g, y) + 3` down to `y + 1`
(trees and leaves included), places the surface at `y`, and fills under it (foundation) where `y > g`, with a riser at
each step. `avenueOps`, `pavingOps` and `roadOps` take one height only and stay unchanged.

### 3.7 Engine changes (one owner: `engine.ts`, `state.ts`, `planner.ts`, `safety.ts`)

1. `anchor: 'end'`: the anchor is the start approach cell; the plan `box` is degenerate (start cell + 1), so it does not
   wall other bots off; protection and kid radii come from the element's own columns, not from `plan.box`.
2. Per-element look-outs. `refreshBuilds` centre and radius (columns of the element + 24) for the lenient rule, and, for the
   strict road bot (the live case), the **kid check at an element's start**: its `KidMap` is the element's bounding box
   (centre, half the diagonal, plus the kid distance and one), not 80 blocks from its first column.
3. `Op.over?: 'water'`: `judgeSafety`, `doOp` and `placeBatches` accept a placement into water (never lava) for such ops
   and pass `expect` to `placeMany`; a test that fails without the change. The kid checks (a kid's block beside the cell, a
   water cell a kid placed) still hold for such a place, and a test pins that.
4. `blastFx` option: the visual prime/boom tier (`tunnel_tnt`) instead of `flatten_tnt`.
5. A planner hook so a plan carries the link ids, and `wanted()` can read them.
6. Optional per-end backoff in `TownFile` (`fail(ref, forever)`).
7. **Hovering in water and under a roof, in the road bot's own element columns only.** A pier's lower cells are up to 20
   blocks under the water and a tunnel's floor is inside rock: the engine's hover spot (dry air under open sky) found none,
   so every such edit was unreachable and skipped. A bot with `anchor: 'end'` may hover in water and under a roof only in
   the columns of the element it is building; every other bot is unchanged. Whether a real bot can fly through a freshly
   blasted bore is checked by the e2e leg (the fake world's flight ignores terrain).
8. The blast's hold and drop rules above (§3.4), shared by every bot (hold) or counted for the road bot only (the drop).

### 3.8 Tags

No early claim (one bot per world). The `link` tag is written through the existing tagger (`Planner.tags.wanted`) once
the whole route is `done` and verified: `linkTag({ box: <start approach cell>, refs: [endId, targetId], key:
'<town>/<last element>/link', data: { ends: [endKey, targetKey], districts: [d1, d2], state: 'done', runs: [...], length } })`.
The key is the engine's own shape `<town>/<element>/<role>` (its tag layer parses it: a key like `link:<endKey>` would read
as a town called `link:…`, be reported as an orphan on every reconnect and never swept); `districts` carries the pair for
the one-link-per-pair rule. Invisible tags reach bots only (the server's `seesTag`), so a test or a tool reads a link through
a bot's client. Every update re-sends the full data (an `updateTag` replaces `data`). At every cycle, and whenever a `road-end` or `door` tag is set, the bot
re-resolves its own links by `data.ends`: if a producer re-created an end with a new id, it re-writes `refs`. An
abandoned or `too-steep` link writes nothing; a `link` that no longer matches any plan is removed by the existing sweep.
Best-effort as everywhere: a refusal switches tagging off for the session.

## 4. Roman and Estate tags

The estate planner (Roman and Estate bots) gains `estateTags`: `road` for the boulevard (segment, dir, half), `road-end`
for each open end (`approach` = the standing cell, `open: true`; `joinedAt: () => null`), `door` for each finished
building (`facing`, `approach`, `building`). The City rules apply (done elements only, by key, stale sweep, best-effort).
This is the last task: nothing else depends on it.

## 5. Tests

Pure functions with fixtures on the fake world; each test names its red breakage (the Anvil rule):

- **Profile:** grade ≤ 1:3, ends exact, minimal cut+fill on known cases, `too-steep`, over-water floor.
- **Router:** hill → tunnel run, valley → fill or bridge, lake → bridge, kid ring avoided, shore cut next to water not
  tunnelled, seam end → unroutable, node cap → unroutable.
- **verifyRoute:** good route; a step of 2; no headroom at a step; a gap; liquid underfoot.
- **Bridges:** per kind: continuous deck within grade, railings both sides, every pier reaches the floor, nothing
  outside the run's box, ops only on air or water.
- **Tunnels:** the cleared cells equal the prism; nothing liquid or unbreakable cleared; the liquid-shell rejection.
- **Engine:** `over: 'water'` places a pier cell and fails without the change; `anchor: 'end'`; per-element kid radius;
  a degenerate plan box.
- **Tags:** link written once on done; refs re-resolved after a producer re-creates an end; idempotent restart.
- **Integration (fake world):** two City districts with a hill and a lake between them → linked, walk check passes,
  the second run makes zero edits. **e2e leg** on a local server (own port, temp DB; never the live one).
- **Real terrain (no server needed):** the router, `fitBridge`, the generators and the plan walk composed on the generated
  world (the fake world is the server's terrain): irregular shores and trees over the water, which hand-made stages never
  have. Every fixture of the pure tests is uniform and axis-aligned, so only this can see a deck fitted against the centre
  column alone, or leaves left over a deck. The e2e leg's scene finder accepts only a scene this pipeline builds.
- **Safety additions:** a place into water keeps the kid buffer; a failed road with debris is never retried and one without
  is retried after a minute; the kid check sees the far half of a 150-column element; a player by air does not hold a blast;
  a cut beside liquid is counted.

## 6. Task shape (for the plan)

Pure and parallel (new files only): profile; router; bridges `deck`+`pier`; tunnel ops; `verifyRoute`; link-tag helper.
Then, one owner each: styles + registry (bridge slots); the engine changes (§3.7); the planner + `BotDef` + panel row.
Wave 2: `arch`, `suspension`. Last: e2e leg, docs, Roman/Estate tags.

## 7. Rollout

Local only until Julien deploys. The bot is added to `BOT_DEFS` and the panel and is never started by tests against the
live server. It needs the geotags branch (a server that supports tags). Docs: `docs/geotags.md` (the linker recipe
points at the real bot), `docs/bots.md`, `bots/src/build/README.md`, and the guide's Rule 1 gets two lines (the bridge
pier exception; the roads bot's kid rule and `fastBuild` default).
