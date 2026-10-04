# Writing building generators

For people and AI agents adding a building to the **town** (village) or **city** bots. The bots run live with a
7-year-old in the world. Read the "Rules that must never break" in [`bot-builders-guide.md`](bot-builders-guide.md)
first. You will not need to touch any of them: a generator only draws blocks, and the bot's runner decides what may be
edited, and when.

Code: `bots/src/town/`. Every path and name below was checked against the `bot-brain` branch. When the code and this
doc disagree, the code wins: fix the doc in the same commit.

## What a generator is

A pure function `(style, seed) => Blueprint`:

- **No world access**: no I/O, no `Math.random`. All randomness comes from `seeded(seed)`, so the same seed always
  draws the same building. A bot that restarts mid-build depends on this.
- **One drawing per run**: the seed picks the variations (size, floors, materials, roof, extras), then the function
  draws the blocks into a `Draft`.
- **Placement is not your job**: the planner rotates the blueprint to face its street, sets it on its lot's floor
  height and works out the foundation and the cuts (`buildingOps` in `plan.ts`).

```ts
export function bakery(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 11, d = 9, fh = 4, n = 2 + Math.floor(rng() * 2);       // size and floors from the seed
	const wall = pick(rng, s.brick);
	const dr = new Draft();
	dr.box(0, 0, 0, w - 1, 0, d - 1, s.floor);                        // the ground floor layer (y = 0)
	// ... walls, windows, roof, signs ...
	interior(dr, { x0: 0, z0: 0, w, d, base: 0, n, fh, rooms: 'office' });   // rooms and stairs (see below)
	entrance(dr, s, 4, 3, 3);                                         // or door(): the way in and its path
	return dr.finish('bakery', w, d, 5);                              // kind, footprint, door x (null: no door)
}
```

## The frame

| Axis | Meaning |
|---|---|
| `x` | Across the front, from `0` to `w − 1`. |
| `z` | From the front (`z = 0`, the street side, facing −z) to the back (`d − 1`). |
| `y` | Up. `y = 0` is the ground-floor layer: it replaces the ground's top block. `y = 1` is the first air above the floor. |

- **Outside the walls:** cells may stick out by a little. Use `z = −1` and `z = −2` for the door path (required, see
  below), `x = −1` / `w` for eaves and balconies, and `y < 0` never. The blueprint's `box` (computed by `finish`)
  covers every cell, and the lot must fit that box.
- **Air:** any cell inside the box that you do not set is meant to be air. Doors, rooms and the space under the eaves
  are simply cells you left out, or `clear`ed. The bot clears whatever natural ground or plants are there.

## The Draft API (`blueprints.ts`)

| Call | What it does |
|---|---|
| `new Draft()` | An empty blueprint being drawn. |
| `dr.set(x, y, z, block)` / `dr.clear(x, y, z)` / `dr.has(x, y, z)` | One cell. Later calls win. |
| `dr.box(x0, y0, z0, x1, y1, z1, block)` | A filled box (inclusive). |
| `dr.finish(kind, w, d, doorX)` | The `Blueprint`. `doorX` is the door's x on the front wall, or `null` (parks, farms). |
| `seeded(seed)` / `pick(rng, list)` | The seeded generator, and a choice from a list. |

Shared helpers to reuse rather than rewrite:

| Helper | Where | What it draws |
|---|---|---|
| `shell(dr, s, w, d, h, wall, beam)` | `blueprints.ts` | Foundation ring, floor, walls with log corners, from y = 1 to `h`. |
| `door(dr, s, x)` | `blueprints.ts` | A 2-high door at (x, z = 0) and its path at z = −1, −2. |
| `windowAt(dr, s, x, y, z, tall, glass)` | `blueprints.ts` | A window `tall` blocks high. |
| `gableX(dr, w, d, h, roof, wall)` / `flatRoof(...)` / `chimney(...)` / `roofTop(dr)` | `blueprints.ts` | Roofs. `roofTop` is the highest y drawn so far. |
| `glassTier(...)` | `city-blueprints.ts` (local) | A glass tower tier: trim columns, floor bands, slabs. |
| `entrance(dr, s, x, n, h)` | `city-blueprints.ts` and `city-landmarks.ts` (local copies) | An `n`-wide, `h`-high front opening and its path. |
| `floors(dr, s, x0, z0, w, d, base, n, fh, wallAt)` | `city-landmarks.ts` (local) | Box floors whose wall block is chosen per cell by `wallAt(x, z, yInFloor, floor)`. |
| `interior(dr, opts)` | `city-landmarks.ts` (exported) | Rooms and stairs on every floor (below). |

Materials:
- **The style:** for villages, `TownStyle` (`styles.data.ts`: `foundation`, `frame`, `wall`, `floor`, `roofs[]`,
  `window`, `stone`, `road`, `post`, `light`, `water`, …). For cities, `CityStyle` adds `glass[]`, `concrete[]`,
  `trim`, `brick[]`, `asphalt`, `stripe`, `sidewalk`, `beacon`, `leaves`.
- **Furniture:** `FURNITURE` (`bedHead`, `bedFoot`, `table`, `stove`, `chest`, `shelf`, `lamp`, …).
- **Prefer style slots and furniture to literal names.** A literal name is fine for a fixed colour (a red cross, a
  white pitch line), but it must be a real catalog name (see the rules).

## Rooms and stairs: `interior()`

Noah asked to be able to walk into the buildings and up them. Every building with more than one floor must call
`interior(dr, opts)` for each stack of floors. Call it after drawing the walls, because it clears the stairwell last.

- **`x0, z0, w, d`:** the outer box of the floors, walls included.
- **`base, n, fh`:** the floor layer of the first floor, the number of floors, and the floor height (3 or more; 4
  gives 2-wide straight stairs, 3 zig-zags them).
- **`rooms`:** `'apartment' | 'hotel' | 'office' | 'hospital' | 'school' | 'none'`. It sets the furniture. `'none'`
  gives stairs only.
- **`roomsFrom`:** floors below it get no rooms (a garage, shops, an open hall). When unset, floor 0's front half is a
  lobby.
- **`stair: { x, z }`:** the step-up cell. The flight takes x … x + fh, 2 wide in z from z. The default is the
  back-left corner inside. Pick a spot inside **every** tier the stairs must reach (see `supertall`: one stairwell
  through the podium, the shaft and the crown).
- **`up: true`:** stairs on the top floor too, up into a tier drawn above.

What it draws:
- **On each floor:** a corridor across the middle, rooms in front of and behind it with a doorway each, and furniture
  against the outer walls.
- **Stairs:** full blocks (the game has no stair blocks; each step is one jump). The floor above is cut open over
  them, and the step-up cell, the headroom and the landing are kept clear.

## Rules a generator must follow

1. **Real catalog blocks only.** Never a liquid, TNT (any kind), sand, red sand or gravel. Gravel is allowed in a
   park's paths only (it falls). "Water" is a blue block: `s.water` is `blue_stained_glass` or `blue_ice`. The tests
   check every block name against `blockNames()` from the SDK.
2. **Size.**
   - A city building must fit one block: its whole box (path at z = −2 included) within 19 × 19, so at most 17 deep
     behind the path. Stay under `MAX_HEIGHT` (100) above the floor.
   - A village building should stay about 7–9 wide.
   - The planner refuses lots that do not fit; `lotProblem` returns `'too tall'` over y 252.
3. **A way in.** With a `doorX`:
   - `(doorX, 1, 0)` and `(doorX, 2, 0)` must be air;
   - `(doorX, 0, −1)` and `(doorX, 0, −2)` must be set (the path to the street).
4. **Every indoor floor reachable.** Use `interior()`; `walk.test.ts` checks it.
5. **Pure and seeded.** Same seed, same cells. No state between calls.
6. **Indentation with tabs** (width 4). Match the comment style of the existing generators: one short line of what
   the building is, above the function.

## Registering a new kind

**City building:**
1. Write the function in `city-landmarks.ts` (big or civic) or `city-blueprints.ts`.
2. Add the kind to `LandmarkKind` and `LANDMARK_KINDS`, and to `landmark()`'s switch (or to `CityKind` and
   `anyBlueprint()`'s switch).
3. Add it to `BuildingKind` and `BUILDING_NAMES` in `blueprints.ts` ("a bakery": the bot's status line uses it).
4. Give it a place in `cityWishes` (`city-plan.ts`). There are three pools, from the middle out: towers; civic and
   commercial; homes, parks and the outskirts. Add it to `ONE_PER_CITY` if a city should have only one.

**Village building:**
1. Write the function in `blueprints.ts`.
2. Add it to `BuildingKind`, `BUILDING_NAMES` and `blueprint()`'s switch.
3. Add it to `WISHES` in `plan.ts` (the order is the priority: first wishes get the lots nearest the plaza).

`npm --prefix bots run typecheck`, or `cd bots && npx tsc -p tsconfig.json --noEmit`, lists every switch you missed.

## Testing

- `bots/test/town/city.test.ts` checks every `CITY_KINDS` building in every `CITY_STYLES` style and several seeds: real
  blocks, no forbidden ones, a walkable entrance. New city kinds are picked up automatically.
  `bots/test/town/town.test.ts` does the same for villages from its own `KINDS` list: **add a new village kind
  there.**
- `bots/test/town/walk.test.ts` walks every multi-storey building from its door (steps of 1 up, any drop, 2 high) and
  fails when an indoor floor cannot be reached. **Add your kind to its `MULTI` list.**
- Run them: `cd bots && npx vitest run test/town`. Then run the full suite (`npm run bots:test` from the repo root)
  and `npx eslint .` in `bots/`. Both must be green.
- **Look at it.** `CITY=1 npx tsx scripts/town-render.ts out.png [x z] [style]` (from the repo root) plans a city on
  the test world, applies every edit and writes an isometric PNG. Use it for villages too, without `CITY=1`. To see
  one building, temporarily put your kind first in `cityWishes`.

## Don'ts

- **Don't edit the runner** (`town.ts`), the safety code or the planners' rules to make a building fit. Make the
  building fit the rules.
- **Don't test against the live server** or start a bot with `--target live`; a person does that after review.
- **Don't commit with `git add -A`.** Stage your files by name.
