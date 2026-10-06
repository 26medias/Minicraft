# Build bots

Bots that build whole places, such as villages, cities and districts, on a live world where a 7-year-old plays. They
are all one engine running different **planners** over one **building library**. This folder is the entry point for a
person or an AI agent asked to add a building, a planner or a whole new bot.

Read first: the "Rules that must never break" in [`docs/bot-builders-guide.md`](../../../docs/bot-builders-guide.md).
You will not touch them here, because the engine enforces them, but you must know what they protect.

## Blocks and context

- **The blocks you may use** are the game's block catalog, 384 names such as `oak_planks`, `bricks`,
  `white_concrete`, `glass`. List them all (run in `bots/`):
  `../node_modules/.bin/tsx -e "import('minicraft-bot').then(({blockNames}) => console.log(blockNames().join('\n')))"`.
  Their source is `src/data/blocks.*.data.ts` at the repo root. A name that is not in the catalog fails the tests:
  `test/build/{town,city}.test.ts` check every style and every library building.
- **The look of a place** comes from its style (`library/styles.data.ts`): each style is a palette of blocks
  (foundation, frame, walls, floors, roofs, windows, lamp post and light; city styles add concrete and glass). Generators draw from the style, not from block
  names. A building in a style looks right in every other style of its family.
- **Furniture** (beds, tables, shelves, lights) is the `FURNITURE` table in `styles.data.ts`.
- **The game itself:** a small Minecraft-like sandbox for a 7-year-old (Noah). Mining and placing blocks is the whole
  game; no mobs, no redstone, no farming. Never build something that needs those to work. The repo's `CLAUDE.md` has the
  rest.
- **See what you built** before you ship it: at the repo root, `npx tsx scripts/town-render.ts out.png [x z] [style]` renders a village
  on the test world as an isometric PNG (`CITY=1` for a city).

## The parts

| Part | Folder | What it does | You add one when… |
|---|---|---|---|
| **Library** | `library/` | Every building, drawn from a style and a seed (`registry.ts` lists them) | you want a new building |
| **Planner** | `planners/` | **Where**: finds a site. **What**: lays it out and lists the elements in build order | you want a new kind of place (harbour, theme park…) |
| **Selector** | `selectors/` | Makes each choice among safe options: `rules` (code) or `jev` (asks Jev, falls back to the code) | rarely |
| **Engine** | `engine/` | Fits buildings to the ground, blasts, flies within reach, judges every edit, saves, resumes | never: change it only to fix a bug, with a test |
| **Bot** | `bots/` | A name for one combination: planner + selector + style family + a few switches | you want a new bot |

The five bots today:

| Bot | id (CLI, panel) | Planner | Selector | What it builds |
|---|---|---|---|---|
| Village bot | `town` | `village` | rules | A plaza with a well, streets that follow the ground, cottages, a church, a blacksmith, farms… |
| City bot | `city` | `city` | rules | A grid of avenues graded to one level, one building per block, skyscrapers in the middle; it grows district by district |
| Smart City bot | `smartcity` | `smart-city` | jev | The city grid, with Jev choosing the site, the look, each block's building and the build order |
| Mansion bot | `mansion` | `estate` | rules | A boulevard with grand estates and palatial mansions facing it, built fast |
| Roman bot | `roman` | `estate` | rules | A boulevard with the Colosseum (once), a temple, villas and a port, built fast |

The `estate` planner (`planners/estate.ts`) takes a **layout** (`EstateLayout`: which kinds go on which lot), so a
bot of very large buildings is a layout and a `BotDef`: copy `bots/roman.ts`.

## How a bot runs (the engine)

`runBuildBot(o)` in `engine/engine.ts`:

1. **Plan:** when there is no current district, or 15 minutes after the last one finished:
   - The engine sets the anchor (the nearest kid, or the middle of the last district) and the radius, and draws a
     style.
   - It calls `planner.search(ctx)`, a sync generator run in slices, widening the radius ×1.7 and then ×2.5 when
     nothing fits.
   - It calls `await planner.decide(candidate, ctx)`, which returns the plan and its elements.
   - It saves.
2. **Build, element by element, in order:**
   - Before each element still to do, `planner.extras` may insert elements (city: paths to Noah's builds) and
     `planner.order` may move a building forward (Smart City).
   - The engine re-checks the kid rules for the element's ground (`nearKid`), works out its edits
     (`building` and `lamps` itself, every other kind through `planner.ops`), blasts the clears if the bot may, then
     places block by block.
   - Every edit is judged when it happens: kid cells and their buffer, kid bodies, the stop signal (strict planners),
     never water, only natural cells cleared, only air filled, and the Tripwire.
3. **Persistence:** everything is saved in `bots/.state/<stateDir>/<target>/<world>/<name>.json`
   (`engine/state.ts`), so a restart resumes the element in progress at its next edit.
4. **Geotags** (`engine/tagging.ts`, only for a planner with `tags`): the tags of every finished element, made in its
   completion step on a queue the loop never awaits; see [Geotags](#geotags).

**A planner never edits and never moves. A selector only picks among the options it is given. Nothing outside
`engine/` knows how to put a block down.**

## Geotags

A planner may describe the district's geotags (`Planner.tags`, `PlannerTags` in `planners/planner.ts`); the engine
(`engine/tagging.ts`) makes them. Today the City and Smart City bots do (`withCityTags` in `planners/city-tags.ts`, applied in `bots/city.ts` and
`bots/smartcity.ts`), and so do the Mansion and Roman bots (`withEstateTags` in `planners/estate-tags.ts`, applied in
`bots/mansion.ts` and `bots/roman.ts`: a `road` per boulevard piece, a `road-end` at each end, a `door` per building);
the roads bot writes `link` tags (`planners/road-tags.ts`); the village and town bots leave their districts untagged. The contract and the
standard types are in [`docs/geotags.md`](../../../docs/geotags.md).

- **`wanted(town, doorX)`** is pure: the tags of every element that is `done` with nothing skipped, all of them, every
  time. Keys are `<town-id>/<element-id>/<role>`; every tag is invisible.
- **When:** the engine calls `tagger.sync()` in an element's completion step, and `tagger.reconcile()` at start and
  after every reconnect (after `world.geotags.ready`): it reads its own tags, sends only what is missing or different
  (a restart makes zero creates), sweeps the current district's tags whose element its state no longer has (it never
  sweeps a whole district: finished ones are kept via `TownFile.pastTowns`, and one its state does not know, such as
  after a lost state file, is kept with a `geotag-orphan` log line), and closes the older district's road end that a new
  district's connector road joined (idempotently).
- **Never in the way:** the work runs on a queue the loop does not await, and the first refusal is logged once as
  `geotags-off` and switches tagging off for the session, when retrying cannot cure it (`unsupported`, `full`, `denied`,
  `not-yours`, a join that never completes). The SDK's `closed` and `timeout` are logged as `geotags-retry` instead:
  tagging stays on and the next sync or reconcile redoes the work. A world view with no `geotags` (an old SDK) skips
  tagging silently.
- **Log lines:** `geotags-off {what, err}`, `geotags-retry {what, err}`, `geotag-swept {key}`, `geotag-orphan {key}`.

## Fast building

A bot whose `BotDef` has `fastBuild: true` lays each element's blocks in batches of up to 300, one edit each
(`BotClient.placeMany`, injected by the CLI), a batch every 0.6 s (the Tripwire counts a batch as one edit, so
faster would trip it): about 450 blocks a second instead of one every 0.6 s. Its blasts are
bigger too (1,200 cells). Every cell is still judged as a single place would be (`checkPlace`: kid cells and their
buffer, kid bodies, the stop signal, `--no-edits`, the Tripwire); a cell a kid or the bot stands in goes to the
block-by-block pass. Julien approved super-human speed for the Mansion and Roman bots (2026-10-05). Use it for very
large buildings: block by block, a palace would take about ten hours.

## The roads bot

`roads` links what the other bots built. It is a planner like any other (`planners/roads.ts`, `roadPlanner()`), plus a few
engine options only it uses. The pieces, each pure and tested on the fake world:

| Piece | File | Does |
|---|---|---|
| profile | `library/road-profile.ts` `gradeProfile` | the road height per column: at most 1 block of rise per 3 columns, minimal cut and fill, ends exact; `null` is too steep |
| router | `planners/road-router.ts` `routeRoad` | A* over columns (40,000 nodes) into runs: `ground`, `tunnel`, `bridge`; `unroutable` or `too-steep` otherwise |
| walk check | `planners/road-verify.ts` `verifyRoute` | each step up at most 1, headroom, no liquid underfoot, no gap; run on the plan and again after building |
| tunnels | `library/road-tunnel.ts` `tunnelOps` | `null` ops for the prism (width `2·half+1`, 4 high), then floor and lamps; rejected next to liquid or a cave |
| bridges | `library/bridges.ts` `chooseBridge`, `bridgeOps` | `deck`, `pier`, `arch`, `suspension` by span; placements into water carry `over: 'water'` |
| graded paving | `engine/ops.ts` `gradedOps` | clears down to the surface, places it, fills under it, a riser at each step |
| tags | `planners/road-tags.ts` `roadLinkTags` | the `link` tag, written once the whole route is `done` and verified |

What the engine does for it: `BotDef.anchor: 'end'` (the plan's anchor is the nearest open end; its `box` is one cell, so it
walls nobody off, and kid radii come from each element's own columns), `BotDef.blastFx` (`tunnel_tnt`'s prime and boom
instead of `flatten_tnt`), `TownPlan.link` (the end and target ids and keys), and `Op.over: 'water'` (a bridge pier into
water: never lava, only in the link's own columns, each cell still judged by `judgeSafety`). A road bot may also hover in water
and under a roof, **only inside its own element's columns** (a pier's water, a tunnel's bore: otherwise every such edit was
unreachable and skipped); every other bot keeps to open sky and dry air. A kid cell by any part of an element, however long
(an arch or a suspension bridge is one element of up to 160 columns), abandons it before it starts, and a player within 16
holds a blast only when it would really cut something.

The kid rules are the strict ones and `fastBuild` is off (see the guide's rule 1). Run `cd bots && npx vitest run
test/build` for all of it; the e2e leg `roads` (`test/e2e-roads.ts`) links two districts over a natural hill and lake on a
local server.

## Add a building

1. **Write the generator** in `library/village.ts`, `library/city.ts` or `library/landmarks.ts` (big or civic). It is a
   pure function `(style, seed) => Blueprint` that uses `library/draft.ts`. A full example:

   ```ts
   // In library/city.ts, next to its other imports:
   import { Draft, entrance, floors, pick, seeded, type Blueprint } from './draft.js';
   import { interior } from './interior.js';
   import type { CityStyle } from './styles.data.js';

   export function bakery(s: CityStyle, seed: number): Blueprint {
   	const rng = seeded(seed);                                   // all randomness from the seed
   	const w = 11, d = 9, fh = 4, n = 2 + Math.floor(rng() * 2);
   	const dr = new Draft();
   	dr.box(0, 0, 0, w - 1, 0, d - 1, s.floor);                  // y = 0: the ground floor layer
   	floors(dr, s, 0, 0, w, d, 0, n, fh, (x, z, y) => (y === 2 ? pick(rng, s.glass) : pick(rng, s.brick)));
   	interior(dr, { x0: 0, z0: 0, w, d, base: 0, n, fh, rooms: 'office' });   // rooms + stairs on every floor
   	entrance(dr, s, 4, 3, 3);                                   // the way in and its path (z = −1, −2)
   	return dr.finish('bakery', w, d, 5);                        // kind, footprint, door x (null: no door)
   }
   ```

   - **The frame:**
     - x runs across the front, from `0` to `w − 1`.
     - z runs from the front (`z = 0`, the street side, which faces −z) to the back.
     - y = 0 replaces the ground's top block.
   - **Edges:** a few cells may stick out (eaves, balconies, the door path at `z = −1, −2`).
   - **Air:** any cell you don't set inside the box is air.
   - **Helpers in `draft.ts`:** `shell`, `door`, `windowAt`, `gableX`, `gableZ`, `flatRoof`, `chimney`, `roofTop`,
     `entrance`, `floors`, `glassTier`, `edge`, `corner`.
   - **Furniture:** `FURNITURE` in `styles.data.ts`.
   - **Style slots:** `TownStyle` (villages) and `CityStyle` (cities: `glass[]`, `concrete[]`, `brick[]`, `trim`,
     `sidewalk`, …).
2. **Give it rooms:** a building with more than one floor calls `interior()` for each stack of floors (see
   `library/interior.ts`). Pass `stair` so the stairwell lies inside every tier above, and `up: true` to climb into a
   tier drawn on top.
3. **Register it** with one row in `library/registry.ts`:
   - `kind` (a unique id; never rename one a live bot has saved);
   - `name` ("a bakery");
   - `describe` (at most 6 words: Jev's option text);
   - `family`;
   - `tags`;
   - `once` (at most one per city);
   - `multiStorey`.
4. **Who uses it:**
   - **Smart City** offers it automatically if it is a `city` building with a ring tag: `tall` (the middle),
     `civic`/`commercial`/`work` (around the middle), `home`/`park`/`outskirts` (the edge).
   - **The Village and City bots** use fixed lists (`WISHES` in `planners/village.ts`, `cityWishes` in
     `planners/city.ts`), because their plans must stay exactly reproducible (the golden test). Adding a kind there
     changes their plans: update the golden fixtures in the same commit, and say so.
5. **Rules:**
   - Real catalog blocks only: never lava, TNT, sand or gravel (gravel only in park paths).
   - Water is real: `s.water` (`'water'`). Wall it in: every water cell needs a block or water on its four sides,
     and under it (the floor layer stands on the ground: the engine lays a foundation under it). Water spreads sideways
     into air and falls, so an open side floods. `test/build/liquids.test.ts` checks every building in every style,
     and the engine places water last and only where it is walled in. A port over the sea needs no water block:
     leave its basin open (`coastal`).
   - A city building fits one block: at most 19 × 19 including the path, and at most 17 deep behind the path.
   - Stay under `MAX_HEIGHT` (100).
   - A `doorX` needs air at `(doorX, 1, 0)` and `(doorX, 2, 0)`, and a path at `z = −1, −2`.
6. **Check it:** `cd bots && npx vitest run test/build`.
   - The registry, city and walk tests pick the new building up from the registry (the walk test proves every floor of
     a `multiStorey` building is reachable from its door).
   - A village kind must also be added to the `KINDS` list in `test/build/town.test.ts`.
   - Then look at it: `CITY=1 npx tsx scripts/town-render.ts out.png` (from the repo root) renders a planned city on
     the test world.

## Large builds (library only)

The `mansion` and `roman` families are standalone, oversized lots for a future planner. They are registered in
`LIBRARY` and `STYLE_FAMILIES`; no bot, CLI, panel, planner or saved city plan is changed. The "Add a bot" checklist's
style-family, catalog, documentation and validation steps apply here; bot wiring and e2e legs belong to the agent
that adds their consumer. The existing city family's 19 × 19 limit still applies only to city buildings.

| Family | Kind | Footprint | Contents |
|---|---|---|---|
| mansion | `estate_mansion` | 65 × 49 | Three floors, six-block-high rooms, bedrooms, libraries, dining suites, rugs and chandeliers |
| mansion | `palace_mansion` | 81 × 65 | Four floors of large furnished suites, central galleries, raised roof and parapets |
| roman | `roman_villa` | 49 × 49 | Two floors, open peristyle courtyard, decorative pool, columns and connected side passages |
| roman | `roman_temple` | 49 × 65 | Stepped podium, monumental colonnade, pediment, cella and altar |
| roman | `roman_port` | 81 × 65 | Blue-block harbour basin, three piers, cargo sheds, quays and beacon |
| roman | `roman_colosseum` | 81 × 65 | Elliptical arena, three orders of arched bays and walkable spectator terraces |

Generators live in `library/large.ts`. Each family has two palettes; geometry and decorations reproduce from the
seed. Mansion floor spacing is seven blocks. Stairs use `interior()`; the access tests check each suite on each floor.
All builds stay below `MAX_HEIGHT`. Entrance paths extend to z = −2 and mansion porticos to z = −6: planners must reserve
`bp.box`, **not just** `bp.w × bp.d`, and validate the entire lot with the usual terrain and kid-safety rules.

```ts
const choices = byTags('roman', ['large']);
const style = STYLE_FAMILIES.roman[0];
const bp = blueprintOf('roman_colosseum', style, 42);
```

Use the matching family palette (all new palettes extend `CityStyle`). The port is a **dry-land harbour model**:
its blue basin is a solid decorative block, not water. A future shoreline planner must handle real-water decks with
`terrain.deck()` and `roadOps`; placing this blueprint over water does not create a functioning shore port.

Run `cd bots && npx vitest run test/build/large.test.ts` for catalog, reproducibility, dimensions, entrances,
suite/stair access and landmark destinations. Existing town/city rendering commands only render their existing
planners; to preview these builds, render their blueprints directly, including a cutaway to inspect the rooms.

## Add a planner

Implement `Planner` (`planners/planner.ts`). Copy the closest one: `village.ts` is the simplest, `smart-city.ts` the
one with choices.

- **`search(ctx)`** is a **sync generator**. It `yield`s often, because the engine drives it in slices and a long
  synchronous search makes the server drop the bot. It returns `{ candidate }` or `{ candidate: null, counts, tried }`
  (the counts are logged as `search-failed`).
  - Judge every lot with `lotProblem(ctx.terrain, blueprint, placement, taken, limits)`. It is the same rule the engine
    re-checks at build time.
  - Pave with `pavingOps` (follows the ground), `avenueOps` (graded to one level, bridges over water) or `roadOps`
    (paving, with decks over water).
  - **A building facing a road:** lay the road as a `Segment` (`start`, `dir`, `len`, `half`; `segmentCols` lists its
    cells) and place the building with `placeAlong(bp, kind, seed, segment, side, along, terrain)` (`village.ts`).
    `side` is ±1 (`1` is the side at (−dir.z, dir.x) from the road, `-1` the other); `along` is how many cells along the road the box starts;
    the door faces the road. It returns `null` if the lot fails. `streetLength` measures how far a road can run, `DIRS`
    lists the four directions, and `seedOf` (`smart-city.ts`) makes a stable seed from a site and a block. Import them
    from there.
- **`decide(candidate, ctx)`** is async: ask questions here (see "Jev questions" below). It returns the plan and the
  elements in build order. Make elements with `element(id, kind, label, extra)`.
  - Check `ctx.stopped()` between questions.
- **Elements:**
  - The engine draws `building` (an element with `building: PlacedBuilding`) and `lamps` (`cols`).
  - Any other kind is yours: `ops(e, t, style, ctx)` returns its edits, and `null` for kinds that are not yours.
  - Every element you own **must carry `cols`, `segment` or `building`**: the engine reads its ground from them for
    the kid check. `test/build/bots.test.ts` enforces this for every bot.
  - `nearKid` sets what happens when a kid's cell is near the element's ground when it starts:
    - `'abandon'` (the default);
    - `'trim'` (lamps);
    - `'allow'` (paths that join Noah's builds).
- **`kidRules`:**
  - `'strict'`: any kid edit is a kid cell, 12 blocks kept clear, and the stop signal applies.
  - `'lenient'`: Julien's kid-help rule (`engine/kid-builds.ts`). Only real kid builds (25+ blocks) are protected
    (3 blocks kept clear, and a path to them is welcome). Small edits and dug holes count as ground. There is no stop
    signal. Choose lenient only for a bot Julien agreed should let Noah help.
- **`lotLimits(blasting)`:** how deep a lot may be cut and filled.
- **Coastal buildings:** a `BuildingDef` with `coastal: true` (the Roman port) stands on the shore: its front on land
  facing the road, the rest a deck over water of any depth (never lava, the floor above the water; nothing is placed
  into the water). At least 40% of its lot must be water (`COASTAL_SHARE`), so it never lands inland.
- **Water:** a building's own water (walled in, above) is placed last. Beyond that the engine never breaks water,
  and places into it only for a planner whose `lotLimits` sets
  `shallowWater` (the estate bots, Julien's exception: water at most 3 deep in a lot, filled with the foundation
  first; see the guide's rule 1). Docks, piers and bridges are decks one block
  above the water (the roads bot's bridge piers are the one placement into water: ops marked `over: 'water'`, guide rule 1). `terrain.surface(x, z)` says `'liquid'` for water and stops there, so it does **not** check kids
  for a water cell. Judge every cell over water with **`terrain.deck(x, z)`** instead: the deck's y, or why not
  (`'land'`, `'spawn'`, `'builds'`, `'kid-cells'`). Draw a pier or a quay as a road: `roadOps` paves the land cells
  and decks the water cells.
- **The plan (`TownPlan`)** is yours to fill, but the engine reads some fields:
  - `box`: the whole place's footprint. Later plans, of this bot and of every other build bot in the world, keep
    clear of it, so it must cover everything you build.
  - `centre` and `plazaY`: where the bot rests once the place is done and where the firework goes. With lenient kid
    rules, `centre` is also where the scan for Noah's builds is centred.
  - `segments`, `buildings`, `lamps`, `grid`, `style`: yours; the engine only logs them. (Past kinds for `once` come
    from the done `building` elements, not from the plan.)
- **rng:** draw from `ctx.rng` only for choices that must reproduce. For seeds of buildings whose options a selector
  may change, hash the site and block (`seedOf` in `smart-city.ts`), so one answer never changes another question's
  options.

## Add a bot

| Step | How |
|---|---|
| A `BotDef` in `bots/<id>.ts`: `id` (lower-case letters only), `title`, `stateDir` (= id), `family`, `planner`, `selector`, `blasting`, optional `fastBuild` (batches), `packed` (next district right beside the others, gap 3; when nothing fits there, beside each other district in turn) and `searchRadius` (first ring, default 90), `anchor`, `cooldownMs`, `what`, `restWhere` | by hand |
| Add it to `BOT_DEFS` in `bots/index.ts` | by hand |
| CLI command, `parseCommand`, dispatch, `--brain` for a `jev` selector, state path, log, crash guards, signals | **automatic** from `BOT_DEFS` (`cli.ts` `buildBotCommand`) |
| Panel row in `bots/panel/lib.ts` `BOT_TYPES` (`family: 'foreman'`, `brain: true` for Jev) | by hand; `test/build/bots.test.ts` fails without it |
| Wiring tests: id, CLI, panel, a plan on the fake world, every element drawable and grounded | **automatic** (`test/build/bots.test.ts` iterates `BOT_DEFS`) |
| A planner unit test (its rules, its questions) | by hand (`test/build/<planner>.test.ts`) |
| An e2e leg (`test/e2e-<id>.ts`, wired in `test/e2e.ts`, listed in `bots/README.md`'s `--only`) | by hand (copy `e2e-smartcity.ts`) |
| New flags | `cli-args.ts` + `config.ts`, with tests (`bots/test/cli-args.test.ts`, `config.test.ts`) |
| A new style family | a typed style extending `TownStyle` in `library/styles.data.ts`, an entry in `STYLE_FAMILIES`, and its blocks checked |
| Docs | the type table in `docs/bots.md`, a section in `bots/README.md`, and this README's table |
| Checks | `cd bots && npx tsc -p tsconfig.json --noEmit && npx eslint . && npx vitest run`, and your e2e leg |

**Several build bots may share a world.** A bot keeps clear of every place planned by itself, by the other bots of
its `stateDir` (`otherTowns()`) and by the other `BOT_DEFS` bots in the same world (`siblingBots()`). Every build bot records its blocks in the shared registry
(`bots/.state/shared/…/bot-cells.jsonl`), so none mistakes another's blocks for a kid's.

## Jev questions

A planner asks through `ctx.selector.choose(what, state, question, options, fallback)`:

- **Options:**
  - Every option must already be safe and buildable: Jev never decides safety, movement or reach (guide rule 6).
  - 2–3 options. With fewer than 2 there is no question; more than 3 are cut, keeping the fallback.
  - `label` is a few concrete words, for example a building's `describe`.
- **The budget:** state + question + labels at most 60 words (`QUESTION_WORDS`). The Jev selector trims the state's
  last sentences to fit and logs `question-trimmed`. Write short state instead.
- **`fallback`** is the index the code would pick. It is used when Jev is down, slow or answers nonsense, so the bot
  always builds.
- **Order matters:** only the first 3 options reach Jev. Order them so the interesting ones come first (Smart City
  offers the least-built buildings first, so a new library building gets its turn).
- **Check the budget** of a new planner's questions in its test, as `test/build/smartcity.test.ts` does ("asks only
  real questions"): a recording selector, then `words(state + question + labels) <= QUESTION_WORDS`.
- **Ask per decision, never per tick.** Jev is paid. A 4 × 4 Smart City district asks 1 + 1 + 16 + up to 16
  questions, about 3–4 cents.
- **Logs:** every question is logged as a `decision` line (`makeAsk`): `jq -c 'select(.k=="decision") | [.what,
  .fallback, .primary.choice]' <log>`.
- **The state:** shared wording lives in `smart-city.ts` (`cityState`: "The city has … It has no …").

## Tests and previews

| Test | What it proves |
|---|---|
| `test/build/golden.test.ts` | The Village and City bots plan and draw **exactly** as before the refactor: 10 plan cases, all 410 blueprints |
| `test/build/compat.test.ts` | The live bots' saved state files load, save and resume at the right edit, and draw their pending buildings the same |
| `test/build/bots.test.ts` | Every `BOT_DEFS` bot is wired (id, CLI, panel), plans on the fake world, and owns and grounds its elements |
| `test/build/walk.test.ts` | Every floor of every multi-storey building is reachable from its door |
| `test/build/{town,city,kid-builds,smartcity}.test.ts` | The planners' and the kid-help rules, Jev questions, fallbacks, `once`, build order |
| `test/e2e-{town,smartcity}.ts` | A real local mcserver: the bot plans, blasts, builds, never halts, and the kid sees it all |
| `test/build/{city-tags,tagging,engine-tags}.test.ts`, `test/fake-tags.test.ts` | The city's geotags: what each element owns (37 / 65 / 101 tags for 2 / 3 / 4 blocks a side), done-only, restart makes zero creates, the sweep, the closed end, a refusal never stops a build; the fake tag server's own rules |

- **What `bots.test.ts` does not catch:** it proves a plan exists and every element is drawable and grounded. It
  won't catch a pier on dry land, a building facing away from its road or a wrong choice. Your planner test checks
  those.
- **The fake world** (`test/fake-port.ts`, `FakeWorld`): the tests start the Village bots at (296, 260) and the city
  bots at (120, 300), with "Noah" standing there. Water is scarce near both. The nearest usable shore from the city
  start is around (117, 348), found only by a search radius of 225 or more (`maxRadius` in the test's options).
- **Timeouts:** a planning test takes seconds to minutes. Give each such test its own timeout (the existing ones use
  120 000 to 600 000 ms). Under a loaded machine the default 5 s fails tests that pass alone.
- **Don't regenerate the golden fixtures to make a test pass.** They exist to catch an unintended change. Regenerate
  them only for an intended change to the Village or City bot, and say so in the commit.
- **Preview** (at the repo root): `npx tsx scripts/town-render.ts out.png [x z] [style]` for a village; with `CITY=1` for a city.

## Running live

```bash
npm --prefix bots run bot -- smartcity --target live --world "<world>" --name <Name> --skin <skin> --brain jev \
	--when players --i-deployed-the-server
```

- Start it from the panel (http://127.0.0.1:7777), or as a `mcbot-<name>` unit (see `docs/bots.md`, "Operations").
- Check it with `journalctl --user -u mcbot-<name> -n 3` and its log in `bots/.state/logs/live/<world>/`.
- Never use a `minicraft-*` unit glob.
