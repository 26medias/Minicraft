# Build bots — implementation plan

Spec: `docs/superpowers/specs/2026-10-04-build-bots-design.md` (v2). Each task ends green: `cd bots && npx tsc -p
tsconfig.json --noEmit && npx eslint . && npx vitest run test/<area>`, the full `npm run bots:test` at each checkpoint.
All work happens in worktree `.claude/worktrees/build-bots`, on branch `build-bots` from `bot-brain` HEAD. Commit per
task, staging paths explicitly.

## T0. Worktree and fixtures (from today's code, before anything moves)

1. `git worktree add .claude/worktrees/build-bots -b build-bots bot-brain`. Link `node_modules` as the other
   worktrees do, and build the atlas if tests need it.
2. `bots/test/build/fixtures/capture.ts`, a script run once with today's code:
   - **plans:** for `kind ∈ {village, city}` × seeds {1, 2, 3} on the fake world, run today's `runTown` plan step with
     no `style` and blasting as the CLI sets it (`city`: a `breakMany` stub), and stop after the plan is saved. It
     writes `plans.json` (centre, segment ids, building kind/seed/origin/front/floorY, element ids in order) through
     `serialize.ts`.
   - **blueprints:** for every kind × every style of its family × seeds 1–5, it writes the sha1 of the sorted cells to
     `blueprints.json`.
   - **state:** it copies the live `bots/.state/town/live/<VW>/Mason.json` and `…/city/live/<CW>/Mayor.json` with
     `owned` trimmed to 200 entries, read-only.
3. Commit the fixtures and the capture script. **Check:** show the golden comparison going red by changing one rng
   draw locally (then revert). This is the instrument test the spec asks for.

## T1. Library (pure moves, then the registry)

1. Create `build/library/`: `draft.ts` (Draft, seeded, pick, the single copies of shell/door/windowAt/gableX/flatRoof/
   chimney/roofTop/entrance/floors/glassTier), `interior.ts`, `styles.data.ts` (plus `STYLE_FAMILIES`), `village.ts`,
   `city.ts`, `landmarks.ts`.
   - **Merging duplicates:** where today's two copies differ (entrance has two signatures), keep both behaviours under
     two names if needed. The blueprint golden decides.
2. `registry.ts`:
   - one `BuildingDef` per kind, with tags, `describe`, `needs`, `once` (today's `ONE_PER_CITY`), and `multiStorey`
     (today's walk-test list);
   - `size` computed in the test, declared as constants;
   - `def`, `byTags`, `blueprintOf`.
3. Tests: `registry.test.ts`, the blueprint golden (must equal T0), and the walk test driven from the registry.

## T2. Engine pieces (moves)

1. `engine/ops.ts` (buildingOps, pavingOps, lampOps, treeCells, avenueOps, roadOps, waterTop), `terrain.ts` (Terrain,
   KidMap, lotProblem, LotLimits), `kid-builds.ts`, and `state.ts` (types, load/save, statePath).
   - `TownElement` gains optional `nearKid`.
   - `TownFile` gains optional `pastKinds`.
   - The style lookup throws on an unknown name; the engine logs it and idles. This must not crash-loop.
2. Move the existing unit tests (`town.test`, `city.test`, `kid-builds.test`, `walk.test`) to `test/build/` with
   imports updated. They must assert exactly what they assert today.

## T3. Planners (logic moved verbatim) and the engine

1. `planners/planner.ts` with the interfaces.
2. `planners/village.ts` and `planners/city.ts`, each built from today's code paths. **The rng draws must stay in
   today's order:**
   - **Style draw:** `drawStyle` reproduces the draw today's engine makes per search attempt (the town engine draws a
     city style even for villages; keep that).
   - **`city`:**
     - `search` = `searchCity`, returning its first grid as the candidate;
     - `decide` = today's `cityElements` plus the connector road (rules only);
     - `extras` = today's `linkBuilds` (elements get `nearKid: 'allow'`);
     - `ops` = avenues (graded), roads, links.
   - **`village`:**
     - `search` = `searchTown`;
     - `decide` = `townElements`;
     - `ops` = plaza and streets.
   - Lamps: `nearKid: 'trim'`.
3. `engine/engine.ts`: today's `runTown`, with every `city`/`o.kind`/`t.plan.grid`/`e.kind === 'link'` branch replaced
   by `def` or `planner` calls, as listed in the spec. Notes:
   - `lotLimits(blasting)` is used in all three places.
   - Radius widening, anchor (`def.anchor`), `minR` from the last district, and `otherTowns(def.stateDir)` stay as
     they are.
   - `order?` is applied when choosing the next building.
4. `bots/index.ts` + `town.ts` + `city.ts` defs.
5. `cli.ts`: `buildBotCommand(cfg, deps, def)`; `Command`/`parseCommand`/dispatch from `BOT_DEFS`; `onTown` hook kept.
6. Tests:
   - the plan golden (must equal T0) and `compat.test.ts`;
   - all moved tests and `bots.test.ts`;
   - **checkpoint:** the full suite, plus the e2e `town` leg.
7. Remove `bots/src/town/` and update `scripts/town-render.ts`. Full suite.

## T4. Selectors and Smart City

1. `selectors/selector.ts` (budget enforcement, `cityState`), `rules.ts`, `jev.ts` (makeAsk; stats; paused gate).
2. `planners/smart-city.ts`:
   - **search:** the city grid search with forked rngs; per block, the fitting kinds from tag pools;
   - **decide:** style question, then per-block questions;
   - **order:** the build-order question;
   - **`once` across districts:** `pastKinds` is written when a district finishes.
3. `bots/smartcity.ts` def, panel row, and the panel regex plus its test.
4. Tests: `smartcity.test.ts` (as in the spec) and the e2e `smartcity` leg (wired in `e2e.ts`).

## T5. Docs

`bots/src/build/README.md` (spec's Docs section), `docs/building-generators.md` → a pointer, plus `docs/bots.md`,
`bots/README.md`, `CLAUDE.md`, the guide and the spec status.

## T6. Verify, review, roll out

1. A full suite, lint and tsc run, with the e2e `town`, `city` and `smartcity` legs.
2. A review agent runs the instruments (mutations on the golden, compat and safety tests) and reads the README as a new
   agent would.
3. Rollout per the spec:
   - fast-forward `bot-brain`, then restart `botpanel`;
   - restart Mayor and check its `start`/`lot` lines show `from = next`;
   - restart the four village bots one by one, with the same check;
   - start Smart City only on its own world, after Julien creates it.
