# Earn Every Block — Plan 5: the flip and the docs (R1 phase 6)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the earn rule on: `EARN_ALL = true`. Every new and existing must-mine world on worldgen 3 or newer then earns all 380 core blocks. Update the tests that pinned "off", pin the research ids, write the docs, prove it end to end in a browser, and deploy the API so that `earnField 1` is live before the site can ship.

**Architecture:** The flip is one constant. Plans 1 to 4 built everything behind it. This plan changes the constant, updates the tests that assumed the flag off, adds the end-to-end smoke without the dev override, and documents the system.

**Spec:** `docs/superpowers/specs/2026-10-18-earn-every-block-design.md` §7 (documentation), §8 (tests), §9 (phase 6). Plans 1 to 4 are merged first.

## Global Constraints

All Global Constraints of Plans 1 to 4 apply. In addition:

- **The site is NOT deployed by this plan.** Julien merges and deploys the site. This plan only prepares it.
- **Order rule (the one that loses data if broken):** the API must report `earnField 1` BEFORE a site with `EARN_ALL = true` is deployed. An API without the fields answers 200 and strips them; `DualAdapter` then adopts the stripped cloud copy (`src/persistence/dual.ts:263-269`) and the progress is lost with no message. This plan deploys the API (pre-authorised) from a clean worktree of the R0 commits and verifies `earnField 1` BEFORE it writes the "ready to ship" report.
- `CLIENT_VERSION` and `MC_MIN_CLIENT` are not changed (R1 needs no bump; R2 does).
- R2 (counters, stickers, Block Book) stays off: `releases` in `main.ts` is `{'R1'}`.
- Never test at `noah.leap-forward.ca` or `minicraft-server.leap-forward.ca`; smoke runs block the network.

## Review Focus

1. **A world on worldgen 1 or 2, or an unlimited world, becomes an earn world** when the flag is on. [Task 1]
2. **An existing world is gifted twice** or loses a block. [Task 3]
3. **Research ids change after the flip** (they become save data). [Task 2]
4. **The API is not live** when the site ships. [Task 4]
5. **A docs claim that is false** (a count, a name). [Task 5]

---

## Task 1: Flip the flag

**Files:**
- Modify: `src/data/earn/flag.ts` (`EARN_ALL = true`), `src/data/earn/flag.test.ts`
- Test: `src/data/earn/flag.test.ts`, the old suites

- [ ] **Step 1: Update the test that pins "off" (on purpose).** In `flag.test.ts` the last `describe` ("the flag is off until the flip") becomes:

```ts
describe('the flag is on (R1 phase 6)', () => {
	it('EARN_ALL is true', () => expect(EARN_ALL).toBe(true));
	it('earnWorld is true only for a must-mine world on worldgen 3 or newer', () => {
		// Catches (Review Focus 1): an unlimited world or a world on worldgen 1 or 2 becoming an earn world.
		const table: [boolean, number, boolean][] = [[true, 3, true], [true, 4, true], [true, 2, false], [true, 1, false], [false, 3, false], [false, 4, false]];
		for (const [mustMine, gen, want] of table) expect(earnWorld(mustMine, gen), `${mustMine} ${gen}`).toBe(want);
	});
});
```
Keep the existing third test of the old file, "the earn data does not reach the old lists" (`flag.test.ts`, RECIPES 17, research 4, 66 counted): it must stay in the file (gate 2: the plan's replacement block had dropped it).
- [ ] **Step 2: Run, see the new test red (the flag is still false). Step 3: set `export const EARN_ALL = true;`.**
- [ ] **Step 4: Run the three vitest configs against the Plan 1 baselines (`compare.mjs`).** Expected: every test that pinned the flag off is listed; read each one. Update on purpose only a test whose claim is "the flag is off" (the inert-list test in `flag.test.ts` keeps its assertions about `RECIPES`, `CORE_RESEARCH` and the 66: those lists do NOT change). Any other red test is a real defect: fix the code, not the test.
- [ ] **Step 5: Mutation:** set the flag back to false: RED (the test above). Change `earnWorldFor` to ignore `genVersion`: RED. **Step 6: Commit.**

## Task 2: Pin the ids

**Files:** Create `src/data/earn/ids.golden.test.ts`.

Research ids and recipe ids become save data (`player.research`, `quests`, `stats.made`). A rename after the flip would orphan saved progress. Pin the lists.

- [ ] **Step 1: Write the test.** It holds the sorted list of the 54 research ids and the sorted list of the 322 recipe ids and the 38 quest ids and the 58 sticker ids as literals (generate them once with a node one-liner from the data files and paste them; the file is long and that is fine), and asserts equality with the current data. The test asserts that every PINNED id still exists in the data (a SUBSET check: adding a new id must not fail it; gate 2 found the first version failed on any addition, which tells the reader to add an id and then goes red). The failure message says: "An id is saved in players' worlds. Do not rename or remove it."
- [ ] **Step 2: Mutation:** rename one research id in the data: RED. **Step 3: Commit.**

## Task 3: End-to-end smoke without the override

**Files:** Modify `scripts/earn-first-hour-smoke.ts`, `scripts/craft-layout-smoke.ts` (drop the `addInitScript` that sets `minicraft:earn`; the flag is on now); create `scripts/earn-reload-smoke.ts`.

- [ ] **Step 1: Run the existing smoke scripts without the override** (`npm run smoke:crafting`, `smoke:craft-layout`, the first-hour smoke). A world on the default generator that is a must-mine world is now an earn world. Fix the scripts where they assumed the old rule (for example `crafting-smoke.ts` seeds counts for blocks that are now all counted).
- [ ] **Step 2: Write `earn-reload-smoke.ts`** (the pattern of `craft-layout-smoke.ts`, own dev server on a free port, network blocked, headless, `--mute-audio`): create a must-mine world; check the kit; learn a card; place a block; reload the page; continue the world; check inventory, research, `quests.done`, `earn` all survive and no gift runs again (inventory unchanged). Then create an UNLIMITED world and check: no kit, no tracker, no Research tab, every block places free. Then a must-mine world on an old generator if the menu offers one (read `src/ui/menu.ts`; if not, skip and say so).
- [ ] **Step 3: Run each twice; look at the screenshots.** **Step 4: Commit.**

## Task 4: The API goes first

**Files:** none changed.

- [ ] **Step 1:** Check the state: `git log --oneline` shows the R0 commits (`b3115cd`, `73e5513`). Read `deploy.sh` and `docs/siege.md` around line 183.
- [ ] **Step 2: Deploy from a clean worktree of the R0 commits** (the API pre-authorisation covers it). A clean worktree has no `api/geo/*.mmdb` (gitignored): `deploy.sh` downloads the country database from db-ip.com (it needs the network). If that download fails, `/health` reports `geo 0` and `--verify` prints a FAIL for the geo line even though `earnField 1` is fine: report both facts separately.

```bash
git worktree add --detach /home/julien/Projects/Minicraft/.claude/worktrees/deploy-r0 73e5513
cd /home/julien/Projects/Minicraft/.claude/worktrees/deploy-r0
./deploy.sh 2>&1 | tail -40
./deploy.sh --verify 2>&1
cd - && git worktree remove --force /home/julien/Projects/Minicraft/.claude/worktrees/deploy-r0
```
Show ALL of the verify output. Expected: `ok: .../health -> earnField 1`, no `FAIL`, no `CANNOT VERIFY`. If the deploy needs a file or tool that is missing (for example `api/geo/*.mmdb`), stop and report: do not fake it.
- [ ] **Step 3:** Record the result (the `/health` text) in the report. **No commit.**
- [ ] **If the deploy fails or cannot be verified:** the site is NOT ready to ship. Say so first in the report.

## Task 5: Docs

**Files:** Create `docs/earn-blocks.md`; modify `docs/crafting.md`, `docs/inventory.md`, `docs/multiplayer.md`, `docs/protocol.md`, `docs/persistence.md`, `README.md`, `CLAUDE.md` (project). The docs test is `src/data/crafting-docs.test.ts`: it pins the label of every `RECIPES` output and `CRAFTED_ONLY` name and the `CORE_TAB_DEFS` titles; it does not pin earn data.

- [ ] **Step 1:** Read each doc and the pins in the docs test.
- [ ] **Step 2: Write `docs/earn-blocks.md`:** the rule in one paragraph (an earn world = a must-mine world made with worldgen 3 or newer; 380 counted blocks; how a block is earned); the data files (`src/data/earn/`, what each holds, which are hand-edited); how to add a recipe, a research card, a sticker, a quest (the checker and the 64 mutants must stay green; ids are pinned); the flag and the dev override; persistence (`player.stats|stickers|quests|earn`, caps, the old-client guard, the API order rule); the gift rules; the tracker, the board; the guardrails (no streaks, daily rewards, timers, leaderboards, random loot, currency; quests are suggestions); what R2 and R3 add and that they are off or not built; how to tune: `RESEARCH_COST_SCALE` if it exists (grep; if the knob was not built, say so honestly). Every number in the doc is checked against the data (380, 322, 314, 8, 54, 51, 11, 58, 38).
- [ ] **Step 3:** Update the other docs with short, true paragraphs; `docs/crafting.md` "Must mine blocks to build" gains "earn worlds: all 380 core blocks"; `docs/inventory.md` (badges, dimming of all counted blocks, the bag toast); `docs/multiplayer.md` and `docs/protocol.md` (the four extras fields; the gift is weak in multiplayer: hotbar only); `docs/persistence.md` (the four fields, caps); `README.md` (one line). `CLAUDE.md`: the "Earn every block" paragraph exists; line ~23 says the rule is "not built yet": change it to say it is built and on (and when), add `earn-blocks.md` to the per-subsystem doc list, and point at `docs/earn-blocks.md`. Do not touch other rules. `RESEARCH_COST_SCALE` does not exist in `src/` (gate 2 checked): the doc says that the cost knob was not built and how to scale the costs by editing the data.
- [ ] **Step 4: Run the docs tests and the whole suite.** **Step 5: A claim check:** a node one-liner prints the counts of the data; compare with every number in `docs/earn-blocks.md`. **Step 6: Commit.**

## Task 6: Phase gate and report

- [ ] Run the three vitest configs with `compare.mjs`, type check, `build:modhost`, `test:bot`, every smoke script, the site `vite build` to a scratch folder.
- [ ] Report to Julien (STE): what is ready, the numbers, the order rule, the API deploy result, the one-line list of what he must do (merge, build the site, deploy the site, tune `RESEARCH_COST_SCALE` after watching Noah), and the open questions (D10: do must-mine worlds on worldgen 1 or 2 exist; the Block Bomb glass dome; the live `MC_MIN_CLIENT`; the legal record for the generated art).

## Self-review

Spec §9 phase 6: flip (Task 1), update red tests (Task 1), golden (the nopack golden is unchanged: the old lists did not change; Task 1 Step 4 proves it), docs (Task 5). Added: id pins (decision from gate 2), end-to-end smoke (Task 3), the API order (Task 4). A repair pass must be re-gated.
