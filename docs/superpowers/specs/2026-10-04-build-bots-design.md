# Build bots: one building library, one engine, many bots — design

Status: **implemented** (branch build-bots, 2026-10-04). v2, repaired after gate 1 (rigour, engine, migration and consumer reviews; findings folded in below, each
marked *G1*). Branch `bot-brain`. Author: Claude, for Julien.

## Goal

Julien wants several builder bots that all work on the same principle and differ only in *what* they build and *how
they decide*: some rule-based, some using Jev to choose what and where. Today the town bot (`town`, "Village bot") and
the city bot (`city`) share one runner (`bots/src/town/town.ts`) with the planner choices hard-wired by `kind`. This
work separates the parts that vary from the one that must not:

| Part | Varies per bot? | After |
|---|---|---|
| **Building library**: generators, styles, interiors, each building described once | Bots pick from it | `bots/src/build/library/` |
| **Planner**: where (site search) and what goes where (layout) | Yes | `bots/src/build/planners/<name>.ts` |
| **Selector**: every choice among options the code already judged safe | Yes: rules or Jev | `bots/src/build/selectors/` |
| **Engine**: terrain fitting, blasts, moves, every safety rule, persistence | **No** | `bots/src/build/engine/` |
| **Bot**: a name for one combination of the above | Yes | `bots/src/build/bots/<id>.ts` |

Deliverables:
- **The refactor itself.**
- **Three bots:** **Village** (`town`), **City** (`city`) and **Smart City** (`smartcity`, Jev).
- **The agent-facing README:** `bots/src/build/README.md` is enough to add a building, a planner or a bot without
  reading the engine.

## Non-negotiables

1. **Live bots unaffected while this is built, and unchanged after.** Five units run `tsx src/cli.ts` from the
   `bot-brain` worktree. `cli.ts` exits on any socket close, and systemd restarts it 60 s later. *G1:* the work therefore
   happens in a **separate worktree and branch** (`build-bots`). `bot-brain`'s files never change until the new code is
   green and the rollout below starts.
2. **Same behaviour for `town` and `city`.** For the same inputs they produce the same plans and the same blueprints.
   They keep the same safety rules, including the city kid-help rules, and the same tripwire, blast and stop handling.
   *G1:* the "same" checks cover the real paths:
   - **Plans** are captured through the bot's `plan()` with **no `style` override** (the live bots set none, and the
     engine's style draw changes the rng stream).
   - **Blueprints:** every generator's cells are hashed for every style and seeds 1–5.
3. **State compatibility.** The command ids `town` and `city`, their flags, their state paths (`bots/.state/town/…`,
   `bots/.state/city/…`) and the state file format are all unchanged:
   - `TownFile` keeps `v`, `town`, `past` and `owned`.
   - `Town` keeps `linked` and `linkedBoxes`.
   - `TownElement`, `TownPlan` and the log kinds keep their names.
   
   New fields may be added, optional only. *G1:* every style name in a saved plan must resolve; there is no silent
   fallback to the first style (an unknown style is an error, logged, and that bot does not build).
4. **Kid safety and movement stay code** (bot builder's guide rules 1 and 6). Jev only chooses among options the code
   has already judged safe and buildable. Every question has a code fallback.
5. **Library outside the SDK** (decided with Julien), inside the existing import boundary.

## Layout

```
bots/src/build/
	README.md                 agent entry point (see Docs)
	library/
		registry.ts           BuildingDef, LIBRARY, def(), byTags(), blueprintOf()
		draft.ts              Draft, seeded, pick, and ONE copy each of the shared helpers (shell, door, windowAt, gableX,
		                      flatRoof, chimney, roofTop, entrance, floors, glassTier)  (G1: today door/entrance are duplicated)
		interior.ts           interior(): rooms and stairs
		styles.data.ts        style families: STYLE_FAMILIES = { village: STYLES, city: CITY_STYLES }, FURNITURE, styleForLand
		village.ts            the 8 village generators
		city.ts               skyscraper, office, apartment, mansion, park
		landmarks.ts          the 9 big city buildings
	engine/
		engine.ts             runBuildBot(def, opts): the loop (today's runTown), planner- and kind-agnostic
		ops.ts                buildingOps, pavingOps, lampOps, treeCells, avenueOps, roadOps, waterTop (shared edit lists)
		terrain.ts            Terrain, KidMap, lotProblem, LotLimits
		kid-builds.ts         LenientOwnership, findKidBuilds, nearBuild
		state.ts              TownFile/Town/TownElement/TownPlan types, load/save, statePath
	planners/
		planner.ts            Planner, SearchCtx, DecideCtx
		village.ts            today's town planner, unchanged logic
		city.ts               today's city planner, unchanged logic
		smart-city.ts         the city layout with choices routed through the selector (own search, forked rng)
	selectors/
		selector.ts           Selector, Choice, budget enforcement, cityState() (shared "has … / lacks …" text)
		rules.ts              returns the fallback
		jev.ts                makeAsk-backed; falls back on any failure
	bots/
		index.ts              BOT_DEFS (the list the CLI, the panel test and the contract tests iterate)
		town.ts, city.ts, smartcity.ts   one BotDef each
bots/test/build/…            today's bots/test/town tests (moved), plus the new ones below
```

`bots/src/town/` is removed in the same change, with no shims. `cli.ts`, `scripts/town-render.ts` and the tests import
the new paths.

## Interfaces

```ts
// library/registry.ts — a building, described once. G1: enough for a future bot to match buildings to lots without
// generating every kind.
export interface BuildingDef {
	kind: string;                             // unique id; the value in plans, logs and state
	name: string;                             // "a hospital": the status line
	describe: string;                         // ≤ 12 words: the Jev option text
	family: string;                           // style family key into STYLE_FAMILIES ('village' | 'city' | future ones)
	tags: readonly string[];                  // e.g. 'tall', 'civic', 'commercial', 'home', 'park', 'outskirts', 'landmark'
	size: { w: number; d: number; h: number };  // the largest box (eaves and path included) over seeds 1–5; checked by a test
	needs: { frontage: boolean; water?: 'never' | 'edge' };   // door path needs a road in front; harbour-type buildings may sit at a water edge
	once?: boolean;                           // at most one per city (G1: Smart City only — City keeps today's per-district rule)
	multiStorey?: boolean;                    // the walk test includes it (driven from the registry)
	generate(style: TownStyle, seed: number): Blueprint;   // family-specific style types are cast inside, as today
}
export const LIBRARY: readonly BuildingDef[];
export function def(kind: string): BuildingDef;                     // throws on an unknown kind
export function byTags(all: readonly string[], none?: readonly string[]): BuildingDef[];  // Smart City pools use it
export function blueprintOf(kind: string, style: TownStyle, seed: number): Blueprint;

// selectors/selector.ts
export interface Choice<T> { label: string; value: T }
export interface Selector {
	readonly name: 'rules' | 'jev';
	/**
	 * One of `options` (already safe); `fallback` is the index the rules would take. Never throws.
	 * Enforces the guide's budget: 2–3 options (fewer than 2: returns the fallback without asking);
	 * state + question ≤ 60 words (state is trimmed to fit and the trim is logged).
	 */
	choose<T>(what: string, state: string, question: string, options: readonly Choice<T>[], fallback: number): Promise<T>;
}

// planners/planner.ts — G1: search and choice are separate steps the engine sequences (a search is a sync generator
// driven in slices, which cannot await a selector).
export interface SearchCtx {
	world: WorldView; own: Ownership; spawn: Vec3; anchor: Col; minR: number; maxR: number;
	terrain: Terrain;                         // one per radius (the engine rebuilds it as it widens)
	styles: readonly TownStyle[];             // the bot's family, filtered to known blocks
	rng: () => number;                        // the bot's rng (village and city must draw exactly as today)
	olderBoxes: readonly Box[];
	blasting: boolean;
}
export interface Candidate { readonly kind: 'candidate' }   // planner-private payload: the site and its per-block options
export interface DecideCtx extends SearchCtx { selector: Selector; log: (o: Record<string, unknown>) => void; pastKinds: readonly string[] }
export interface Planner {
	readonly id: string;
	readonly kidRules: 'strict' | 'lenient';  // strict: any kid edit is a kid cell, 12 away (villages). lenient: Julien's city kid-help rule
	lotLimits(blasting: boolean): LotLimits;   // used everywhere the engine needs limits (G1: today one call ignores blasting)
	/** The style draw today's engine makes before each search (kept so village/city rng streams match). */
	drawStyle(ctx: SearchCtx): TownStyle;
	search(ctx: SearchCtx, style: TownStyle): Generator<void, Candidate | { none: Record<string, number>; tried: number }>;
	/** Turns a candidate into a plan and its elements (rules planners: synchronous; Smart City: asks). */
	decide(c: Candidate, ctx: DecideCtx): Promise<{ plan: TownPlan; elements: TownElement[] }>;
	/** Edits for an element kind this planner owns (streets, plaza, roads, links…); null = not mine. */
	ops?(e: TownElement, t: Town, style: TownStyle, ctx: { world: WorldView; own: Ownership }): Op[] | null;
	/** Elements to insert before the element at `at` (city: paths to Noah's builds). */
	extras?(t: Town, at: number, ctx: ExtrasCtx): Promise<TownElement[]>;
	/** Which of the next few buildings to put up next (Smart City asks Jev); default: keep the order. */
	order?(t: Town, next: readonly TownElement[], ctx: DecideCtx): Promise<TownElement>;
}
export interface ExtrasCtx extends DecideCtx { kidBuilds: readonly KidBuild[]; save: () => void }

// engine: the element kinds the engine knows are 'building' and 'lamps' (G1: the kind is an open string; a planner owns
// the rest through ops()). The per-element kid rules the engine applied by kind become a field the planner sets:
interface TownElement { /* today's fields */ nearKid?: 'abandon' | 'trim' | 'allow' }   // default abandon; lamps trim; city links allow

// bots/index.ts
export interface BotDef {
	id: string;                               // CLI command + panel type; [a-z]+ (G1: the panel's parser takes no '-')
	title: string;                            // "Smart City bot"
	stateDir: string;                         // 'town' | 'city' | 'smartcity'
	family: string;                           // style family
	planner: () => Planner;
	selector: 'rules' | 'jev';                // jev needs --brain (jev|laya), like the builder; no key: every question falls back
	blasting: boolean;                        // flatten with breakMany
	anchor: 'kid' | 'last-district';          // where the next search starts (G1: today city only anchors on its last district)
	cooldownMs: number;
	what: string;                             // status-line noun: 'village' | 'city'
	panel: { brain: boolean };                // the panel row's flag (family 'foreman', no cap flag, as today)
}
```

The engine keeps everything else exactly as today:
- the element loop, `doOp`, blasts, reach and escape, deferral, the tripwire, the presence gate;
- the status line and persistence;
- the radius widening (`[maxR, ×1.7, ×2.5]`, with a new Terrain and KidMap per radius and a refresh of Noah's builds);
- the `search-failed` log, the cooldown, the past boxes, and `otherTowns()` reading **its own `stateDir` only**
  (as today).

## CLI and panel

- **One command for all build bots:** `buildBotCommand(cfg, deps, def)` replaces `townCommand`. `Command`,
  `parseCommand` (and its error message) and `main`'s dispatch are derived from `BOT_DEFS`. The test hook stays
  `onTown` (one hook for all build bots).
- **Jev:** `--brain jev|laya` builds the question engine as the builder does (`JEV_ENV_FILES`, `parseJevKey`,
  `makeAsk`). Without a key, every question falls back and that is logged.
- **Panel:**
  - `BOT_TYPES` gets a `smartcity` row (`family: 'foreman'`, `brain: true`).
  - A panel test asserts every `BOT_DEFS` id has a row, and that `parseAvailableCommands(the real parseCommand error)`
    lists every id.
  - The panel regex also learns `-` (for safety); ids stay `[a-z]+`.

## The three bots

| Bot | id | Planner | Selector | Anchor | World |
|---|---|---|---|---|---|
| Village bot | `town` | village | rules | kid | Village World (unchanged) |
| City bot | `city` | city | rules | last district | City World (unchanged) |
| Smart City bot | `smartcity` | smart-city | jev | last district | **its own world** (G1: no shared ground with Mayor; Julien creates "Smart City World") |

### Smart City: what Jev decides

Everything Jev answers is logged as a `decision` line by `makeAsk`. Each question is ≤ 60 words of state and question,
with 2–3 options. Questions are asked once per decision, never per tick.

1. **The district's look** (once per district): the city styles, each with its description. The state is the land
   (`landCounts`) and the styles older districts used. Fallback: the style `drawStyle` drew.
2. **Each block's building** (once per block, middle out):
   - **Options:** up to 3 kinds that **fit that lot** (`lotProblem` passed with the planner's limits), taken from the
     block's ring pool, which comes from tags: `tall` in the middle, `civic`/`commercial` around it,
     `home`/`park`/`outskirts` outside. A building added to the library with the right tags is offered automatically.
   - **State:** the block's ring, what the city already has and lacks (`cityState`), and whether Noah is nearby.
   - **Fallback:** the first fitting kind in pool order.
   - `once` kinds count across all districts (`pastKinds`, a new optional `TownFile` field).
3. **Build order** (at each building, G1's better test): which of the next ≤ 3 buildings (each with the avenue pieces
   it needs) goes up next. State: where Noah is, what is done. Fallback: the current order (middle out).

Dropped, per G1:
- **Site choice:** "nearest" is strictly better, and gathering 3 sites triples the search.
- **"Noah's build":** Jev has nothing to judge, and the question would repeat.

Smart City uses its own search, with the rng forked per block (`seeded(hash(gridId, bi, bj))`). Its rules fallback is
therefore stable, but it is **not** the City bot's plan. The comparison test is Smart City with failing Jev against
Smart City on rules.

Cost: about 1 + 16 + 16 questions for a 4 × 4 district, about 3–4 cents at ~$0.001 each.

## Docs

- **`bots/src/build/README.md`**, the agent entry point:
  - the five parts and their contracts;
  - **Add a building:** a `LIBRARY` row and tags. It appears in Smart City automatically; Village and City use hand
    lists (`WISHES`, the city pools) that keep their plans stable, so add one line there to use it.
  - **Add a planner.**
  - **Add a bot:** the guide's checklist, each line marked *automatic from BotDef* or *by hand*.
  - the Jev question rules, the tests and the preview render.
- `docs/building-generators.md` becomes a pointer to it.
- `docs/bots.md` (type table, state table), `bots/README.md` (commands and `--only` list), `CLAUDE.md` and the guide
  link to it.

## Tests (each must go red on a broken build; the gate checks how)

- **Moved:** every test in `bots/test/town`, moved and asserting the same things.
- **`golden.test.ts`** (G1):
  - The `town` and `city` plans come from `runBuildBot`'s plan step on the fake world with fixed seeds and no `style`.
    Their JSON (centre, segments, building kinds, seeds, floors) must equal fixtures captured from **today's** code
    before the move.
  - A hash of every `LIBRARY` blueprint (every style, seeds 1–5) must equal a fixture captured from today's generators.
  - **Proof it can fail:** the capture script and the test share one serializer, and the test is shown red on a
    deliberately changed rng draw (the G1 probe).
- **`compat.test.ts`:**
  - The two live state files (copied as fixtures with `owned` trimmed) load and save with `linked`, `linkedBoxes`,
    `past` and `deferred` kept.
  - Every style name in them resolves.
  - For every `todo` building, the regenerated blueprint hash equals today's.
  - The engine resumes the in-progress element, with its first `lot` line at `from = next`.
- **`registry.test.ts`:**
  - kinds are unique, and every block name is known;
  - every declared `size` covers the generated boxes for seeds 1–5;
  - `byTags` returns what it says;
  - every `multiStorey` kind passes the walk test (the walk test iterates the registry).
- **`bots.test.ts`:** for every `BOT_DEFS` entry, the CLI dispatches it, the panel lists it, and its planner on the fake
  world yields a plan whose buildings are all `LIBRARY` kinds and whose element kinds are owned (by the engine or
  `ops`).
- **`smartcity.test.ts`:**
  - A selector that always takes the **last** option gives a different plan, every pick is among the options offered,
    and every question offered ≥ 2 options.
  - A failing Jev engine gives exactly the rules plan of Smart City, with fallbacks logged.
  - No question goes over budget.
  - `once` holds across two districts.
- **e2e leg `smartcity`** (local mcserver, failing engine): plans, logs `decision` lines with fallbacks, finishes its
  first building.

## Rollout (G1: separate the risks)

0. **Done 2026-10-04:** the four village bots were restarted on today's HEAD (they had been running older code than
   the fixtures).
1. In worktree `build-bots` (branch from `bot-brain` HEAD), capture the fixtures with today's code: plans, blueprint
   hashes, and the two state files.
2. Refactor. Every test, the golden and compat tests, lint and tsc must be green, and the e2e `town` and `smartcity`
   legs must pass.
3. Fast-forward `bot-brain` to `build-bots`. Restart `botpanel`.
4. Restart the units one at a time (Mayor first, watched). The check script reads each bot's `start` and `lot` lines to
   confirm it resumed at `from = next`.
5. After Julien creates "Smart City World": start `smartcity` there (`--brain jev --when players`), watched.

## Gate 2 amendments (binding; they override the text above where they differ)

**Engine and state**
- **`nearKid` default** is derived from the kind: `e.nearKid ?? (lamps → 'trim', link → 'allow', else 'abandon')`. The
  live state files have `lamps` elements still to build, with no `nearKid` field. A compat test uses a `lamps` element
  that is still to build from the Mason fixture, next to a kid cell, and it must be trimmed. (The build-time `nearBuild`
  skip still applies to lamps.)
- **Kid rules:** strict means stop signal on and 12 from any kid cell. Lenient means no stop signal and
  `LenientOwnership` (the city kid-help rule).
- **Style override:** `SearchCtx` gets `styleOverride?`. When it is set, no style is drawn and village land styling is
  replaced, as today.
- **Style lookup:** styles resolve against the **full** family. An unknown name is logged, and the bot idles without
  crash-looping. This is engine code (T3), not a move.
- **Status text:** the rest text ("resting in the plaza") comes from the `BotDef` (`restWhere`).
- **Element ownership:**
  - The village planner's `ops` owns `plaza`, `street` and `well` (the well is drawn with `buildingOps`, skips
    `lotProblem` and is not counted as a building, as today).
  - Every planner-owned element must carry `cols` or `segment`, so the engine's kid check sees its ground.
    `bots.test` asserts it for every bot.
- **`drawStyle`:** it reproduces today's draw from the bot's own style set. Today the draw is cast to `CityStyle`; it
  does not draw a city style for villages, as v2 wrongly said.
- **Registry:** `size` and `needs` are dropped (no consumer; YAGNI). `describe` is at most 6 words.
  `byTags(family, all, none)` filters by family.

**Smart City**
- **Where (kept, Julien asked for it):** Jev picks among up to 3 candidate sites, the first 3 grids that pass every
  rule, in today's search order. Each is described by its size, the lots that fit, and its distance to Noah.
  Fallback: the first.
- **What:**
  - **Options:** per block, up to 3 kinds from family-filtered tag pools that fit the lot.
  - **The `once` rule:** the search keeps every fitting kind per block and guarantees one that is not `once`. The decide
    step filters out kinds already used (`pastKinds` plus this plan), and the fallback is the first fitting kind still
    allowed.
  - **`pastKinds`** is written where `past.push` happens.
  - **Seeds:** each building's seed is `hash(gridId incl. n, bi, bj, kind)`. Pools are in fixed order, and ties are
    broken by `(d, bi, bj)`.
- **Order:** the engine asks only when the next element is a building still to build. It moves the chosen building to
  that index, puts its unbuilt `street-<id>` pieces (from `building.streets`) just before it, saves, then builds. A
  resume never asks again. `order` gets its own small context: selector, log, kid position.
- **Budget:** the selector counts state + question + options, at most 60 words, with 2–3 options. `decide` checks
  `stopped` between questions.

**Golden and compat tests**
- **Plan captures:**
  - **Seeds:** the CLI's `seededRng` with spread seeds; assert the captures cover at least 2 styles.
  - **Cases:**
    - fresh, village and city;
    - a second district: a `past` box, plus a sibling state file;
    - forced radius widening (a small `maxRadius` so at least one `search-failed`).
  - **Where captured:** from **unmodified bot-brain code**, in a throwaway detached worktree.
- **Compat:** all four village state files and Mayor's, with `owned` trimmed to the cells of the element in progress.

**Plan and rollout**
- **T3.7:** delete `capture.ts` (its fixtures stay). Update `bots/test/e2e-town.ts` and `scripts/town-render.ts`.
  Checks include the **root** typecheck.
- **New task: the check script.** It snapshots each unit's `elements[i].next` before a restart and compares it with the
  first `lot` line's `from`. A test checks that the state path for `town` and `city` equals today's.
- **Rollout:**
  - Record bot-brain's SHA and the rollback (`git -C <bot-brain> reset --keep <sha>`, then restart the units).
  - Fast-forward while nobody is playing, after confirming bot-brain is still an ancestor of build-bots.
  - Restart and check **all six units** that run from bot-brain, including `mcbot-enderman-3` (companion).
  - With `--when players`, a `lot` line can take hours: the check reads the `start` line and the state snapshot.
