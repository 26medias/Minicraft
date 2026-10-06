# Road Builder bot — design

Status: revised after gate 1 · Branch `roadbuilder` (worktree `.claude/worktrees/roadbuilder`, on `geotags` 7465787, which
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
- **Width:** the narrower of the two ends' `half` (1 or 2).

### Non-goals

Switchbacks (a height difference over a third of the length is `too-steep`), curved bridges, railways, mid-road
junctions, visible tags, boat clearance under bridges (deck at `waterTop + 1` as `roadOps` does today), multi-lane
roads, the road crossing the seam, changing the City planners' roads, anything in a live deploy (Julien deploys).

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

`roadsBot: BotDef` (`id 'roads'`, `stateDir 'roads'`, `family 'roads'`, `selector 'rules'`, `blasting true`,
`fastBuild false`, `anchor 'end'` (the nearest open end), `searchRadius 160`, cooldown 3 minutes) with a `roadPlanner`.
In `decide` (async) it awaits `world.geotags.ready`, lists open ends (`isOpenRoadEnd`) and unlinked doors, picks the
cheapest pair (§3.2), routes it (§3.3) and stores the plan: `TownPlan.link = { endId, endKey, targetId, targetKey }`.
The engine builds it run by run. A failed or unroutable end backs off 1, 2, 4, 8, 16 minutes (an optional per-end field
in the state file). The search is a sync generator that yields (the engine rule); waiting for `ready` happens in `decide`.

### 3.2 Choosing a pair

Candidates: open ends within 160 blocks of the anchor, ordered by straight distance. For each, the nearest target
(preference above) within 160 and not near the seam. The cheapest estimated pair wins. The target cell is the target's
`approach` cell, which the tags give as the standing cell.

### 3.3 Routing

- **Facts:** the columns of a box around start and goal with a 24-block margin: ground height (`groundTop`), liquid depth,
  kid cells and their 12-block ring, other bots' footprints, trees. Filling them is sliced with the engine's `Slicer`
  (15 ms budget) and cached across the engine's radius retries. Forbidden: kid cells + ring, other districts' buildings,
  the spawn area.
- **Search:** A* with direction-aware states over columns, 40,000 node cap (then `unroutable`). Costs: 1 per ground
  column plus its cut and fill; 2 per block of rock to tunnel; 3 per bridge column. The cost of a node is the cost of
  its whole cross-section (width `2·half+1`). Tunnel and bridge runs are straight and at least 4 columns long.
- **Profile:** a dynamic programme per run minimising cut and fill against the ground heights `g[i]` under the grade
  rule and the fixed end heights. Over water or a gap the heights are free subject to the grade, with a floor of
  `waterTop + 1`, and meet the banks. Too steep → `too-steep` (backoff).
- **Tunnel decision:** where the profile cuts deeper than 3 blocks for 6 or more columns, that stretch is a `tunnel`
  run. A tunnel is **rejected** if any cell of its clear volume plus a one-cell shell is liquid or lava, or opens into a
  cave pocket of more than 12 air cells. (The engine's blast path drops cuts next to liquid silently, so the planner
  must exclude them up front.)
- **Bridge decision:** liquid columns, and dry gaps where the fill would exceed 6 blocks, become a `bridge` run;
  pier height is capped at 20.
- **Elements:** each run is cut into elements of at most 60 columns, so kid and build protection (which the engine reads
  around an element) stays accurate.
- **`verifyRoute(world, route)`:** a pure walk check (each step up ≤ 1, the headroom rule above, no liquid underfoot,
  no gap), run on the plan and again after building. The link is `done` only if every run is `done` with nothing
  skipped and the check passes; otherwise it is abandoned.

### 3.4 Tunnels

A tunnel run's `ops()` returns `{b: null}` for every cell of a prism: width `2·half+1`, 4 high (the walking surface to
`y+3`; level wherever the profile steps), along the run. The engine blasts them in its normal batches with the engine's
batch, fuse, hold-while-a-non-bot-is-within-16 and ownership re-check. The blast visual is the `tunnel_tnt` effect
(an engine option `blastFx`), the cleared cells are the prism. Only natural solid cells are cleared (never liquid,
never hardness ≤ 0). Then the floor and a lamp every 8 columns. No tunnel mouth within 12 blocks of a kid cell.

### 3.5 Bridges (three generators, two shipped first)

Pure functions in `bots/src/build/library/bridges.ts`, parameterised by the column list, `half`, the deck profile, the
floor under each column and a bridge style, returning ops (with `over: 'water'` for any placement into water):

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
2. Per-element `KidMap` / `refreshBuilds` centre and radius (columns of the element + 24).
3. `Op.over?: 'water'`: `judgeSafety`, `doOp` and `placeBatches` accept a placement into water (never lava) for such ops
   and pass `expect` to `placeMany`; a test that fails without the change.
4. `blastFx` option: the visual prime/boom tier (`tunnel_tnt`) instead of `flatten_tnt`.
5. A planner hook so a plan carries the link ids, and `wanted()` can read them.
6. Optional per-end backoff in `TownFile`.

### 3.8 Tags

No early claim (one bot per world). The `link` tag is written through the existing tagger (`Planner.tags.wanted`) once
the whole route is `done` and verified: `linkTag({ box: <start approach cell>, refs: [endId, targetId], key:
'link:<endKey>', data: { ends: [endKey, targetKey], state: 'done', runs: [...], length } })`. Every update re-sends the
full data (an `updateTag` replaces `data`). At every cycle, and whenever a `road-end` or `door` tag is set, the bot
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

## 6. Task shape (for the plan)

Pure and parallel (new files only): profile; router; bridges `deck`+`pier`; tunnel ops; `verifyRoute`; link-tag helper.
Then, one owner each: styles + registry (bridge slots); the engine changes (§3.7); the planner + `BotDef` + panel row.
Wave 2: `arch`, `suspension`. Last: e2e leg, docs, Roman/Estate tags.

## 7. Rollout

Local only until Julien deploys. The bot is added to `BOT_DEFS` and the panel and is never started by tests against the
live server. It needs the geotags branch (a server that supports tags). Docs: `docs/geotags.md` (the linker recipe
points at the real bot), `docs/bots.md`, `bots/src/build/README.md`, and the guide's Rule 1 gets two lines (the bridge
pier exception; the roads bot's kid rule and `fastBuild` default).
