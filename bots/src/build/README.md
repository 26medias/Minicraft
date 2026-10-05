# Build bots

Bots that build whole places, such as villages, cities and districts, on a live world where a 7-year-old plays. They
are all one engine running different **planners** over one **building library**. This folder is the entry point for a
person or an AI agent asked to add a building, a planner or a whole new bot.

Read first: the "Rules that must never break" in [`docs/bot-builders-guide.md`](../../../docs/bot-builders-guide.md).
You will not touch them here, because the engine enforces them, but you must know what they protect.

## The parts

| Part | Folder | What it does | You add one when… |
|---|---|---|---|
| **Library** | `library/` | Every building, drawn from a style and a seed (`registry.ts` lists them) | you want a new building |
| **Planner** | `planners/` | **Where**: finds a site. **What**: lays it out and lists the elements in build order | you want a new kind of place (harbour, theme park…) |
| **Selector** | `selectors/` | Makes each choice among safe options: `rules` (code) or `jev` (asks Jev, falls back to the code) | rarely |
| **Engine** | `engine/` | Fits buildings to the ground, blasts, flies within reach, judges every edit, saves, resumes | never: change it only to fix a bug, with a test |
| **Bot** | `bots/` | A name for one combination: planner + selector + style family + a few switches | you want a new bot |

The three bots today:

| Bot | id (CLI, panel) | Planner | Selector | What it builds |
|---|---|---|---|---|
| Village bot | `town` | `village` | rules | A plaza with a well, streets that follow the ground, cottages, a church, a blacksmith, farms… |
| City bot | `city` | `city` | rules | A grid of avenues graded to one level, one building per block, skyscrapers in the middle; it grows district by district |
| Smart City bot | `smartcity` | `smart-city` | jev | The city grid, with Jev choosing the site, the look, each block's building and the build order |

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

**A planner never edits and never moves. A selector only picks among the options it is given. Nothing outside
`engine/` knows how to put a block down.**

## Add a building

1. **Write the generator** in `library/village.ts`, `library/city.ts` or `library/landmarks.ts` (big or civic). It is a
   pure function `(style, seed) => Blueprint` that uses `library/draft.ts`. A full example:

   ```ts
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
   - Real catalog blocks only: never a liquid, TNT, sand or gravel (gravel only in park paths). "Water" is
     `s.water`, a blue block.
   - A city building fits one block: at most 19 × 19 including the path, and at most 17 deep behind the path.
   - Stay under `MAX_HEIGHT` (100).
   - A `doorX` needs air at `(doorX, 1, 0)` and `(doorX, 2, 0)`, and a path at `z = −1, −2`.
6. **Check it:** `cd bots && npx vitest run test/build`.
   - The registry, city and walk tests pick the new building up from the registry (the walk test proves every floor of
     a `multiStorey` building is reachable from its door).
   - A village kind must also be added to the `KINDS` list in `test/build/town.test.ts`.
   - Then look at it: `CITY=1 npx tsx scripts/town-render.ts out.png` (from the repo root) renders a planned city on
     the test world.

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
- **Water:** the engine never places into water and never breaks it. Docks, piers and bridges are decks one block
  above the water (`waterTop` + 1, as `roadOps` does).
- **rng:** draw from `ctx.rng` only for choices that must reproduce. For seeds of buildings whose options a selector
  may change, hash the site and block (`seedOf` in `smart-city.ts`), so one answer never changes another question's
  options.

## Add a bot

| Step | How |
|---|---|
| A `BotDef` in `bots/<id>.ts`: `id` (lower-case letters only), `title`, `stateDir` (= id), `family`, `planner`, `selector`, `blasting`, `anchor`, `cooldownMs`, `what`, `restWhere` | by hand |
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

**One build bot per world.** A bot keeps clear of the places other bots *of the same `stateDir`* have planned
(`otherTowns()`), but not of other build bots' plans. Every build bot records its blocks in the shared registry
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

- **Don't regenerate the golden fixtures to make a test pass.** They exist to catch an unintended change. Regenerate
  them only for an intended change to the Village or City bot, and say so in the commit.
- **Preview:** `npx tsx scripts/town-render.ts out.png [x z] [style]` for a village; with `CITY=1` for a city.

## Running live

```bash
npm --prefix bots run bot -- smartcity --target live --world "<world>" --name <Name> --skin <skin> --brain jev \
	--when players --i-deployed-the-server
```

- Start it from the panel (http://127.0.0.1:7777), or as a `mcbot-<name>` unit (see `docs/bots.md`, "Operations").
- Check it with `journalctl --user -u mcbot-<name> -n 3` and its log in `bots/.state/logs/live/<world>/`.
- Never use a `minicraft-*` unit glob.
