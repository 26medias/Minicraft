# Earn Every Block — Implementation Plan (R0, R1 phase 1, R1 phase 2) — v2, repaired after gate 2

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In a "Must mine blocks to build" world made with worldgen 3 or newer, every one of the 380 core blocks must be earned (mined, crafted, or unlocked by research). This plan builds the first three pieces: the API fields (R0), the content data with its checker and the rule (R1 phase 1), and the engine plumbing with no behaviour change (R1 phase 2).

**Architecture:** All new content is data under `src/data/earn/`, kept apart from `RECIPES` and `CORE_RESEARCH` until one flag (`EARN_ALL`) flips. The rule is one predicate, `earnWorld(mustMine, genVersion)`. The parameter `mustMine` widens from `boolean` to `CountMode = boolean | 'earn'`. New save data lives INSIDE `player` (`stats`, `stickers`, `quests`, `earn`). Every task in this plan merges green with `EARN_ALL = false`: the game does not change for a player until the flip.

**Tech Stack:** TypeScript, Vite, vitest (root config, `environment: 'node'`), zod (API), Three.js (not touched here).

**Spec:** `docs/superpowers/specs/2026-10-18-earn-every-block-design.md` (v4, approved by Julien on 2026-10-19). Design source: `docs/superpowers/specs/earn-blocks-draft/` (`recipes.mjs`, `research.mjs`, `achievements.mjs`, `quests.mjs`, `build.mjs`, `mutants.mjs`).

**Branch and place:** branch `earn-blocks`, worktree `/home/julien/Projects/Minicraft/.claude/worktrees/earn-blocks`. Work only there. Check `git branch --show-current` before every commit: it must print `earn-blocks`.

## Scope of this plan, and what comes next

The spec has four releases. Each release is its own deployable unit. This plan covers:

| Part | Content | Spec |
|---|---|---|
| R0 | API only: loose `player` fields, carry-over, `/health` `earnField`, `deploy.sh` verify line | §5, §9 |
| R1 phase 1 | `src/data/earn/` data, the rule function, the design checker as unit tests, research lookup | §3, §8 tests 1-3, 8a |
| R1 phase 2 | `CountMode` through 14 call sites, `earnWorld`, client pass-through of the four new fields | §2, §5, §8 tests 6, 8 |

**NOT in this plan (separate plans, written after this plan merges):** R1 phase 3 (Craft screen at scale), phase 4 (research tree view), phase 5 (first hour, tracker, gift), phase 6 (the flip), R2 (counters, stickers, Block Book, version bump), R3 (art). Reason: phases 3 to 6 build on the exact code that phase 2 changes (`craft-model`, `craft-apply`, `main.ts`). A plan written before that code exists would guess at signatures. The spec section 9 stays the map.

## Global Constraints

Every task includes these. Values are copied from the spec.

- Indent with 1 tab = 4 spaces (`/home/julien/Projects/CLAUDE.md`).
- The rule applies only to worlds made with worldgen 3 or newer (D10). Unlimited worlds (checkbox off) never change.
- Counted block in an earn world: a core catalog block (`id < 1100`), not a pack variant row, not `retired`, not `itemOnly`, and not `air`, `water`, `lava`, `bedrock` or `treasure_block`. The count is **380**. If the real count differs, STOP and report; do not change the number to match.
- `inventory.ts` never imports earn **data** (recipes, research, quests). It may import the catalog-only rule file `src/data/earn/rule.ts`. `inventory.ts` and `research.ts` are on the mod-host and bot SDK allow-list (`packages/minicraft-bot/src/guard-plugin.ts`): they may not import `import.meta.glob` or `?url` and no module outside `src/data/`, `src/mods/`, `src/engine/world/`, `src/net/` and the listed files.
- All new save data goes INSIDE `player`. The v3 save is `.strict()` at the top level: a new top-level key gets a 400.
- API field cap: **32 KiB** (`32768` bytes of `JSON.stringify`) per field. Raising it later needs an API deploy.
- `EARN_ALL` stays `false` in every task of this plan. Nothing here may change what a player sees or can do.
- R1 needs **no** `CLIENT_VERSION` or `MC_MIN_CLIENT` bump. Do not touch either.
- Never test at `noah.leap-forward.ca` or `minicraft-server.leap-forward.ca`. Dev builds also write to the production save API: block the network in any Playwright run. Never read token files or `.env.live`. Never stop or glob units `minicraft-*`, `mcbot-*`, `mcmod-*`. Never SIGKILL. Kill a server only with `fuser -k <port>/tcp`.
- No headed browsers. Headless only, with `--mute-audio`.
- `./deploy.sh` (API) is pre-authorised. The site deploy, the version bump and any live-server step are NOT. Only Julien merges and deploys the site.
- Stage explicit paths. Never `git add -A` or `git add .` (agents leave probe files in the tree).
- Commit messages and instructions to subagents are written in ASD-STE100 Simplified Technical English. End each commit message with: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Do not push `earn-blocks`. `main` is 355 commits ahead of `origin/main`; a push would publish them. Julien decides.
- Names the kid sees are plain: never promise what a block does not do.
- Tools: set the worktree up once with Task 0 (a real `node_modules`, `api/node_modules` and the atlas; without them tests, the API tests and `build:modhost` fail). Run tests with `rtk proxy npx vitest run <path> --reporter=verbose --silent=false` (plain `npx vitest run` may print nothing through the `rtk` filter). Run the type check with `npm run typecheck`.
- Never write the string `probe_` (the dev test pack) in a non-test file under `src/data/earn/`: from Task 8 those files reach the production source map, and `src/mods/dist-check.test.ts` fails the build on it (`no-test-pack.test.ts` pins this).
- Any later per-player earn data goes INSIDE the `earn` field, never in a new `player` key. R0 freezes the four names `stats`, `stickers`, `quests`, `earn`; a fifth name needs another API deploy.
- Before every commit run `test "$(git branch --show-current)" = earn-blocks` (the commit steps do) and `git status --short` (stage explicit paths only).

## Review Focus

Failure modes the spec implies but no obvious task test covers. Each has a test in the task named in brackets.

1. **An old client or an old cached bundle saves over the new fields.** It sends no `quests` and the stored copy must survive, but a client that DOES send `quests: {}` must replace it. [Task 2]
2. **A field over 32 KiB.** The API answers 400 and a client would retry for ever. The client must drop an oversize field before it saves, and the API must refuse it. [Task 1, Task 9]
3. **An id collision.** An earn recipe id equal to a core recipe id, a pack recipe id or a research id would silently replace a card. [Task 7]
4. **A `__proto__` key inside `stats`.** It must not reach `Object.prototype`, on the API and on the client. [Task 1, Task 9]
5. **A world on worldgen 1 or 2, or an unlimited world, with the flag forced on.** It must NOT be an earn world. [Task 5]

## File Structure

New files:

| File | Responsibility |
|---|---|
| `docs/superpowers/specs/earn-blocks-draft/export-ts.mjs` | One-shot export of the design source to the TS data files. |
| `src/data/earn/types.ts` | Row types for recipes, research, achievements, quests. |
| `src/data/earn/branches.data.ts` | 11 branches (id, label, colour, icon) and the tab id helper. |
| `src/data/earn/recipes.earn.data.ts` | 322 recipe rows (generated once, then edited by hand). |
| `src/data/earn/research.earn.data.ts` | 54 research rows. |
| `src/data/earn/achievements.earn.data.ts` | 58 sticker rows and 5 groups. |
| `src/data/earn/quests.earn.data.ts` | 38 quest rows and the quest constants (`BIRTH_KIT`, `OPEN_ORDER`, ...). |
| `src/data/earn/earn-research.ts` | Derived research exports: `EARN_RESEARCH`, `EARN_RESEARCH_RECIPES`, `EARN_RESEARCH_IDS`, `EARN_ROOT_IDS`. `research.ts` imports only this file (the mod host stays small). |
| `src/data/earn/earn.ts` | Derived recipe export: `EARN_RECIPES`. |
| `src/data/earn/README.md` | Why the earn lists are separate, the id rules, where the design source is. |
| `src/data/earn/no-test-pack.test.ts` | Pins that no bundled earn file names the dev test pack. |
| `src/game/earn-wiring.test.ts` | Source scans of the earn lines in `main.ts` (no unit harness exists for `main.ts`). |
| `src/data/earn/flag.ts` | `EARN_ALL` (false) and `earnWorld`, `earnWorldFor`. |
| `src/data/earn/rule.ts` | `earnCounted(name)`: the catalog-only rule. No earn data. |
| `src/data/earn/earn-check.ts` | The design checker (port of `build.mjs`). Pure. |
| `src/data/earn/earn-world.test-util.ts` | Builds the checker's world input from the real catalog and a worldgen sample. |
| `src/data/earn/*.test.ts` | Tests for each file above. |
| `src/game/inventory.earn.test.ts` | Tests for `CountMode 'earn'`. |

Modified files (exact edits are in the tasks): `api/src/schema.ts`, `api/src/handlers.ts`, `deploy.sh`, `api/src/schema.test.ts`, `api/src/handlers.test.ts`, `src/game/research.ts`, `src/mods/check.ts`, `src/game/inventory.ts`, `src/game/craft-apply.ts`, `src/game/place.ts`, `src/game/place-shape.ts`, `src/game/treasure-grant.ts`, `src/ui/craft-model.ts`, `src/ui/inventory.ts`, `src/main.ts`, `src/persistence/adapter.ts`, `src/persistence/dual.ts`, `src/game/player.ts`, `src/game/player-extras.ts`, `src/net/protocol.ts`, `docs/persistence.md`.

---

## Task 0: Setup and baseline

**Files:** none changed in the repo. Output goes to the scratchpad `/tmp/claude-1000/-home-julien-Projects-Minicraft/0294ec98-b445-477e-a371-94cc97127599/scratchpad/baseline/` (call it `$B` below).

A fresh worktree has no `node_modules`, no `api/node_modules` and no `public/atlas.json`. Gate 2 ran the plan in fresh worktrees and found that tests, `build:modhost` and the API tests all fail without this set-up. The mod-host guard (`packages/minicraft-bot/src/guard-plugin.ts`) allows only `<repo>/node_modules/{pako,alea,simplex-noise}`, so a symlink does not work: it needs a real folder.

- [ ] **Step 1: Check place and branch**

```bash
cd /home/julien/Projects/Minicraft/.claude/worktrees/earn-blocks && git branch --show-current && git status --short | head
```
Expected: `earn-blocks` and an empty status.

- [ ] **Step 2: Set up the worktree (do this BEFORE the first vitest run)**

```bash
cd /home/julien/Projects/Minicraft/.claude/worktrees/earn-blocks
cp -al /home/julien/Projects/Minicraft/node_modules ./node_modules
cp -al /home/julien/Projects/Minicraft/api/node_modules api/node_modules
rm -rf node_modules/.vite   # the hard-linked cache files are shared with the main checkout: do not let vitest write into them
cp /home/julien/Projects/Minicraft/public/atlas.json /home/julien/Projects/Minicraft/public/atlas.png public/
git status --short | head
```
`cp -al` makes hard links (0.1 s). Vitest writes `node_modules/.vite`, and a later `cp -al` would nest the copy inside it: that is why this comes first. Expected: `git status` stays empty (these paths are ignored). If it lists them, stop and report.

- [ ] **Step 3: Write the compare script**

Create `$B/compare.mjs` (in the scratchpad, not in the repo):

```js
// node compare.mjs <before.json> <after.json>
// Prints totals and every test that passed before and does not pass now, and every test that is red now and was not red before. Exit 1 on either.
import { readFileSync } from 'node:fs';
const load = (f) => {
	const j = JSON.parse(readFileSync(f, 'utf8'));
	const m = new Map();
	for (const t of j.testResults) {
		if (t.assertionResults.length === 0) m.set(`${t.name} :: (file)`, t.status);
		for (const a of t.assertionResults) m.set(`${t.name} :: ${a.fullName}`, a.status);
	}
	return { j, m };
};
const [a, b] = process.argv.slice(2).map(load);
const n = (j) => `${j.numTotalTests} tests, ${j.numPassedTests} passed, ${j.numFailedTests} failed, ${j.numPendingTests} pending, ${j.numFailedTestSuites} failed suites`;
console.log('before:', n(a.j));
console.log('after: ', n(b.j));
let regress = 0;
for (const [k, s] of a.m) if (s === 'passed' && b.m.get(k) !== 'passed') { regress++; console.log(`REGRESSION ${k} -> ${b.m.get(k) ?? 'missing'}`); }
let newRed = 0;
for (const [k, s] of b.m) if (s === 'failed' && a.m.get(k) !== 'failed') { newRed++; console.log(`NEW RED ${k}${a.m.has(k) ? ` (was ${a.m.get(k)})` : ' (a new test)'}`); }
console.log(`${regress} regressions; ${newRed} new red tests; ${[...b.m.keys()].filter((k) => !a.m.has(k)).length} new tests`);
process.exit(regress || newRed ? 1 : 0);
```
A test that is red in `after` but green in `before` is a real regression only if it fails again when run alone (`seam-light` is flaky under load; `siege.sim` is a wall-time test). Re-run it alone before you decide.

- [ ] **Step 4: Run the three configs once and keep the JSON**

The root run takes about 8 minutes (7 min 38 s at gate 2). The foreground limit of the shell tool is 10 minutes: run each config in the background and wait for it.

```bash
B=/tmp/claude-1000/-home-julien-Projects-Minicraft/0294ec98-b445-477e-a371-94cc97127599/scratchpad/baseline
mkdir -p $B
rtk proxy npx vitest run --reporter=json --outputFile=$B/root.json > /dev/null 2>&1
rtk proxy npx vitest run -c vitest.nopack.config.ts --reporter=json --outputFile=$B/nopack.json > /dev/null 2>&1
rtk proxy npx vitest run -c vitest.shipped.config.ts --reporter=json --outputFile=$B/shipped.json > /dev/null 2>&1
for f in root nopack shipped; do node -e "const j=require('$B/$f.json');console.log('$f',j.numTotalTests,'tests',j.numPassedTests,'passed',j.numFailedTests,'failed',j.numPendingTests,'pending',j.numFailedTestSuites,'failed suites')"; done
```
Expected at spec time (2026-10-18): root 4263 tests, 4259 pass, 3 pending, 1 failed (`siege.sim.test.ts:736`, a wall-time test), and `api/src/sessions.test.ts` fails as a file (package `maxmind`). nopack 69 of 69. shipped 19 of 19. **Write down the real numbers.** Later tasks compare to the JSON files, not to this text.

- [ ] **Step 5: Type check, API type check, mod-host build, bot suite, sizes**

```bash
npm run typecheck 2>&1 | tail -3
(cd api && npx tsc --noEmit -p . 2>&1 | tail -3)
npm run build:modhost 2>&1 | tail -3 && ls -l dist-modhost/modhost.mjs
npm run test:bot 2>&1 | tail -5
```
Expected: `typecheck` exits 0. The API check prints exactly one error, `src/geo.ts: Cannot find module 'maxmind'`: that is the baseline, and "clean" for the API means "no other error". `build:modhost` exits 0 (about 527 kB, 95 modules at gate 2). `test:bot` passes (98 tests at gate 2). Record every number in `$B/notes.txt`. If `typecheck`, `build:modhost` or `test:bot` fails now, stop: the baseline is not clean. Tell Julien.

- [ ] **Step 6: No commit.** This task changes no file in the repo.

---

# R0 — API only

R0 adds four optional fields to the `player` object of the save schema, with LOOSE shapes, a carry-over rule for old clients, and a `/health` marker. It is safe for the current site: the site sends none of these fields. `./deploy.sh` for the API is pre-authorised.

## Task 1: Loose `player` fields in the schema

**Files:**
- Modify: `api/src/schema.ts` (after `treasureSchema`, line ~52; and the `player` object, line ~77-92)
- Test: `api/src/schema.test.ts` (new `describe` at the end of the file)

**Interfaces:**
- Produces: `EARN_FIELD_MAX_BYTES = 32768`, `EARN_PLAYER_FIELDS = ['stats', 'stickers', 'quests', 'earn'] as const`, `earnFieldSchema` (a zod schema). Task 2 imports all three.

- [ ] **Step 1: Write the failing tests**

Append to `api/src/schema.test.ts`:

```ts
describe('earn fields (earn-every-block spec §5, R0)', () => {
	const v2With = (player: object) => ({ ...validWire(), player: { ...validWire().player, ...player } }) as unknown;
	const v3With = (player: object) => ({ ...validWireV3(), player: { ...validWireV3().player, ...player } }) as unknown;
	const both = [
		['v2', worldSaveWireSchema, v2With],
		['v3', worldSaveWireSchemaV3, v3With],
	] as const;
	const FIELDS = ['stats', 'stickers', 'quests', 'earn'] as const;
	/** A record whose JSON text is exactly `bytes` long: `{"a":"xxx"}` is 8 bytes of frame. */
	const recordOfBytes = (bytes: number) => ({ a: 'x'.repeat(bytes - 8) });

	for (const [name, schema, make] of both) {
		it(`${name}: keeps all four fields, with unknown keys inside them`, () => {
			// Catches: a schema without the fields (the route strips unknown keys and answers 200) and a field-by-field shape
			// that strips a key R2 adds later (the probe in the spec did exactly that).
			const player = {
				stats: { mined: 5, made: ['glass'], futureKey: { deep: 1 } },
				stickers: ['pick_1', 'pick_2'],
				quests: { done: ['ob_dig'], pinned: null, futureKey: 1 },
				earn: { v: 1, futureKey: true },
			};
			const r = schema.safeParse(make(player));
			expect(r.success).toBe(true);
			if (!r.success) return;
			for (const f of FIELDS) expect(r.data.player[f], f).toEqual(player[f]);
		});

		it(`${name}: a body without the fields is valid and gains none`, () => {
			// Catches: making a field required (every save from an old bundle would 400), or a default value.
			const r = schema.safeParse(make({}));
			expect(r.success).toBe(true);
			if (r.success) for (const f of FIELDS) expect(f in r.data.player, f).toBe(false);
		});

		it(`${name}: a field of exactly 32768 bytes is valid and 32769 is refused`, () => {
			// Catches: a cap one byte under the client's (a 400 the client would retry for ever), no cap, or counting characters.
			for (const f of FIELDS) {
				expect(schema.safeParse(make({ [f]: recordOfBytes(32768) })).success, `${f} at the cap`).toBe(true);
				expect(schema.safeParse(make({ [f]: recordOfBytes(32769) })).success, `${f} over the cap`).toBe(false);
			}
		});

		it(`${name}: the cap counts bytes, not characters`, () => {
			// 20000 two-byte letters are 20000 characters and about 40000 bytes.
			expect(schema.safeParse(make({ stats: { a: 'é'.repeat(20000) } })).success).toBe(false);
		});

		it(`${name}: a value that is not an object or a list is refused`, () => {
			// Catches: z.any() (a string or a number would be stored and break the client resolve).
			for (const f of FIELDS) for (const bad of ['text', 3, true, null]) expect(schema.safeParse(make({ [f]: bad })).success, `${f}=${String(bad)}`).toBe(false);
		});

		it(`${name}: an unknown key at player level is still stripped`, () => {
			// Catches: switching `player` to passthrough, which would let any client write any key.
			const r = schema.safeParse(make({ bogus: 1 }));
			expect(r.success).toBe(true);
			if (r.success) expect('bogus' in r.data.player).toBe(false);
		});

		it(`${name}: a __proto__ key inside a field does not pollute Object.prototype`, () => {
			// Catches (Review Focus 4): a parse that assigns the key onto a plain object.
			const raw = JSON.parse('{"stats":{"__proto__":{"polluted":1},"mined":1}}') as object;
			const r = schema.safeParse(make(raw));
			expect(({} as Record<string, unknown>).polluted).toBeUndefined();
			expect(r.success).toBe(true);
			if (r.success) {
				const s = r.data.player.stats as Record<string, unknown>;
				expect(Object.getPrototypeOf(s)).toBe(Object.prototype);
				expect(s.polluted).toBeUndefined();
			}
		});
	}
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `rtk proxy npx vitest run api/src/schema.test.ts -t "earn fields" --reporter=verbose --silent=false`
Expected: FAIL. Several tests fail because the fields are stripped on both versions: `keeps all four fields`, `a field of exactly 32768 bytes is valid ...` (the over-cap case is valid when the field is stripped), `the cap counts bytes` and `a value that is not an object or a list is refused`. The tests `a body without the fields` and `an unknown key at player level` may already pass: that is fine.

- [ ] **Step 3: Write the schema**

In `api/src/schema.ts`, after `export const treasureSchema = ...` add:

```ts
/**
 * Earn fields (earn-every-block spec §5). LOOSE on purpose: a record or a list of anything, at most 32 KiB of JSON. R0 must not freeze
 * the shape of `stats`, `stickers`, `quests` or `earn`: with a field-by-field schema an unknown key inside `stats` was stripped in the
 * review probe. Raising the cap later needs an API deploy.
 */
export const EARN_FIELD_MAX_BYTES = 32768;
export const EARN_PLAYER_FIELDS = ['stats', 'stickers', 'quests', 'earn'] as const;
export const earnFieldSchema = z
	.union([z.record(z.string(), z.unknown()), z.array(z.unknown())])
	.refine((v) => storageBytes(v) <= EARN_FIELD_MAX_BYTES, { message: `an earn field is over ${EARN_FIELD_MAX_BYTES} bytes` });
```

In the `player` object, after `treasure: treasureSchema.optional(),` add:

```ts
		// Optional: a bundle from before the earn rule sends none of them. Loose shapes (see earnFieldSchema).
		stats: earnFieldSchema.optional(),
		stickers: earnFieldSchema.optional(),
		quests: earnFieldSchema.optional(),
		earn: earnFieldSchema.optional(),
```

`storageBytes` is a function declaration above this code, so it is available.

- [ ] **Step 4: Run the tests and see them pass**

Run: `rtk proxy npx vitest run api/src/schema.test.ts --reporter=verbose --silent=false 2>&1 | tail -30`
Expected: all tests in the file PASS, including the existing mod-field tests.

- [ ] **Step 5: Make the new tests able to fail (mutation check)**

Do each mutation by hand, run the test file, see RED, then undo.
1. Change `<= EARN_FIELD_MAX_BYTES` to `< EARN_FIELD_MAX_BYTES`. Expected RED: "a field of exactly 32768 bytes".
2. Change `storageBytes(v)` to `JSON.stringify(v).length`. Expected RED: "the cap counts bytes".
3. Delete the `earn: earnFieldSchema.optional(),` line. Expected RED: "keeps all four fields".
Record the three results in the commit body. Restore the file.

- [ ] **Step 6: Commit**

```bash
test "$(git branch --show-current)" = earn-blocks || { echo WRONG BRANCH; exit 1; }
git add api/src/schema.ts api/src/schema.test.ts
git commit -m "feat(api): loose earn fields in the player save schema

Add stats, stickers, quests and earn to the player object. Each field is a
record or a list of at most 32 KiB. Unknown keys inside a field are kept.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

## Task 2: Carry-over, `/health` marker, `deploy.sh` verify line

**Files:**
- Modify: `api/src/handlers.ts` (`StoredWorld` type at line 380; `keepStoredExtras` at line ~444; `/health` at line ~161; the import from `./schema`)
- Modify: `deploy.sh` (after the `modsField` check, line ~126)
- Test: `api/src/handlers.test.ts` (the two `/health` tests at lines 191 and 438; a new `describe` at the end; a new `deploy.sh` agreement test)
- Modify: `docs/persistence.md` (the `/health` field list at line 257: add `earnField`; the rollout text at line ~355 names only `modsField 1`: add `earnField 1` there too. Read both places first.)

**Interfaces:**
- Consumes: `EARN_PLAYER_FIELDS`, `earnFieldSchema` from Task 1.
- Produces: `/health` returns `earnField: 1`. `keepStoredExtras` carries the four fields over when the incoming save omits them.

- [ ] **Step 1: Write the failing tests**

(a) Change the two exact `/health` tests. At `handlers.test.ts:191` and `:438` the expected body becomes:

```ts
{ ok: true, codec: 3, playerExtras: 1, modsField: 1, earnField: 1, playLog: 0, geo: 0 }
```

(b) Add after the existing `deploy.sh --verify and /health agree on modsField` describe:

```ts
describe('deploy.sh --verify and /health agree on earnField', () => {
	it('the pattern deploy.sh greps for matches the /health text', async () => {
		// Catches: a verify line that greps a pattern the API never prints (the check could never go red), or a line removed.
		// Reads the script as text; it is never run.
		const script = readFileSync(new URL('../../deploy.sh', import.meta.url), 'utf8');
		const m = /grep -q '("earnField":1)'/.exec(script);
		expect(m, 'deploy.sh has no earnField grep').not.toBeNull();
		// Catches: a block that prints the failure but does not count it (gate 2 removed the counter and every test stayed green).
		const block = /grep -q '"earnField":1'[\s\S]*?\n\t\tfi/.exec(script)?.[0] ?? '';
		expect(block).toContain('failures=$((failures + 1))');
		const app = createApp(new FakeBucket() as unknown as BucketLike);
		const r = await request(app).get('/health').expect(200);
		expect(r.text).toContain(m![1]);
	});
});
```

(c) Append a new describe at the end of the file:

```ts
describe('earn fields through the API (earn-every-block spec §5)', () => {
	let bucket: FakeBucket;
	let app: ReturnType<typeof createApp>;
	beforeEach(() => {
		bucket = new FakeBucket();
		app = createApp(bucket as unknown as BucketLike);
	});
	const EARN = {
		stats: { mined: 12, made: ['glass'], futureKey: 1 },
		stickers: ['pick_1'],
		quests: { done: ['ob_dig'], pinned: 'stone_stone_polish_learn' },
		earn: { v: 1 },
	};
	const FIELDS = ['stats', 'stickers', 'quests', 'earn'] as const;

	for (const route of [
		{ name: 'v2', prefix: '/worlds', object: 'worlds/', make: () => validWire() as Record<string, unknown> },
		{ name: 'v3', prefix: '/v3/worlds', object: 'worlds3/', make: () => validWireV3() as unknown as Record<string, unknown> },
	]) {
		const objectName = `${route.object}${FIXTURE_ID}.json`;
		const url = `${route.prefix}/${FIXTURE_ID}`;
		const withPlayer = (player: object) => {
			const base = route.make();
			return { ...base, player: { ...(base.player as object), ...player } };
		};
		const seed = (player: object): string => {
			bucket.putRaw(objectName, JSON.stringify(withPlayer(player)), {});
			return String(bucket.entries.get(objectName)!.generation);
		};
		const stored = () => JSON.parse(bucket.entries.get(objectName)!.contents);
		const put = (body: unknown, gen: string) => request(app).put(url).set({ 'If-Match': gen }).send(body as object);

		describe(route.name, () => {
			it('round-trips all four fields with exact equality', async () => {
				// Catches: v2 stripping the fields (200 and gone) or v3 refusing them (400).
				await request(app).put(url).set(NEW).send(withPlayer(EARN)).expect(200);
				const got = await request(app).get(url).expect(200);
				for (const f of FIELDS) expect(got.body.player[f], f).toEqual(EARN[f]);
			});

			it('a world that never had them stores no key', async () => {
				await request(app).put(url).set(NEW).send(route.make()).expect(200);
				for (const f of FIELDS) expect(f in stored().player, f).toBe(false);
			});

			it('a field over 32 KiB is refused with 400 and nothing is stored', async () => {
				// Catches (Review Focus 2): no cap on the API.
				const r = await request(app).put(url).set(NEW).send(withPlayer({ stats: { a: 'x'.repeat(40000) } })).expect(400);
				expect(r.body.code).toBe('BAD_BODY');
				expect(bucket.entries.has(objectName)).toBe(false);
			});

			it('a save that omits all four keeps the stored ones (old client guard)', async () => {
				// Catches (Review Focus 1): no guard. An old cached bundle strips the fields, and its next autosave would wipe them.
				const gen = seed(EARN);
				await put(route.make(), gen).expect(200);
				for (const f of FIELDS) expect(stored().player[f], f).toEqual(EARN[f]);
			});

			it('each omitted field is kept on its own', async () => {
				// Catches: an all-or-nothing guard keyed on one field.
				const gen = seed(EARN);
				await put(withPlayer({ quests: { done: [], pinned: null } }), gen).expect(200);
				expect(stored().player.quests).toEqual({ done: [], pinned: null });
				expect(stored().player.stats).toEqual(EARN.stats);
				expect(stored().player.stickers).toEqual(EARN.stickers);
				expect(stored().player.earn).toEqual(EARN.earn);
			});

			it('a field that is sent REPLACES the stored one, empty record and empty list included', async () => {
				// Catches (Review Focus 1): keeping the stored value because the sent one is empty (a truthiness test).
				const gen = seed(EARN);
				await put(withPlayer({ stats: {}, stickers: [], quests: {}, earn: {} }), gen).expect(200);
				expect(stored().player.stats).toEqual({});
				expect(stored().player.stickers).toEqual([]);
				expect(stored().player.quests).toEqual({});
				expect(stored().player.earn).toEqual({});
			});

			it('an invalid stored value is not carried over', async () => {
				// Catches: copying stored values blind (a bad record would be re-written for ever).
				const gen = seed({ stats: 'text', stickers: 7, quests: { a: 'é'.repeat(20000) } });
				await put(route.make(), gen).expect(200);
				for (const f of FIELDS) expect(f in stored().player, f).toBe(false);
			});

			it('a world with nothing stored and nothing sent stays without the keys', async () => {
				const gen = seed({});
				await put(route.make(), gen).expect(200);
				for (const f of FIELDS) expect(f in stored().player, f).toBe(false);
			});
		});
	}
});
```

- [ ] **Step 2: Run and see them fail**

Run: `rtk proxy npx vitest run api/src/handlers.test.ts --reporter=verbose --silent=false 2>&1 | grep -E "FAIL|✗|×|earn" | head -30`
Expected: FAIL for both `/health` tests (no `earnField`), the `deploy.sh` agreement test, and the carry-over tests (`a save that omits all four keeps the stored ones`, `each omitted field is kept on its own`, `an invalid stored value...` may already pass).

- [ ] **Step 3: Write the code**

`api/src/handlers.ts`:
1. Extend the import from `./schema` with `EARN_PLAYER_FIELDS` and `earnFieldSchema`.
2. `StoredWorld.player` becomes:
```ts
	player?: { inventory?: unknown; tools?: unknown; research?: unknown; treasure?: unknown; stats?: unknown; stickers?: unknown; quests?: unknown; earn?: unknown };
```
3. At the end of `keepStoredExtras`, after the `treasure` block:
```ts
	// Earn fields (earn-every-block spec §5): the same rule as the mod fields. Only `undefined` means "this client did not send it";
	// {} and [] are values that REPLACE the stored one. A stored value that fails the schema is not carried over.
	for (const key of EARN_PLAYER_FIELDS) {
		if (world.player[key] === undefined) {
			const kept = earnFieldSchema.safeParse(stored.player?.[key]);
			if (kept.success) world.player[key] = kept.data;
		}
	}
```
4. In `/health`: add `earnField: 1` after `modsField: 1`, and extend the comment above it:
```ts
		// earnField: this build stores player.stats, player.stickers, player.quests and player.earn (earn-every-block spec §5).
		// The site must not ship its earn fields before this reads 1; `deploy.sh --verify` asserts it.
```

`deploy.sh`: after the `modsField` block (inside the same `else`), add:

```bash
		# Earn save fields: player.stats, player.stickers, player.quests, player.earn (earn-every-block spec §5). The site ships only after this reads 1.
		if echo "${body}" | grep -q '"earnField":1'; then
			echo "  ok: ${uri}/health -> earnField 1"
		else
			echo "  FAIL: ${uri}/health -> '${body}' (expected \"earnField\":1; pre-earn API still deployed?)"
			failures=$((failures + 1))
		fi
```

- [ ] **Step 3b: Check the type of the loop assignment**

Run: `cd api && npx tsc --noEmit -p . 2>&1 | head -10; cd ..`
Expected: only `src/geo.ts: Cannot find module 'maxmind'` (the baseline of Task 0). Any other error is ours. If `world.player[key] = kept.data` fails to type-check, cast: `(world.player as Record<string, unknown>)[key] = kept.data;`.

- [ ] **Step 4: Run and see them pass**

Run: `rtk proxy npx vitest run api/src --reporter=verbose --silent=false 2>&1 | tail -15`
Expected: PASS for every file except `api/src/sessions.test.ts` (it needs package `maxmind`; it failed in Task 0 too).

- [ ] **Step 5: Mutation check**

1. In `keepStoredExtras`, treat an empty value as missing: replace `world.player[key] === undefined` with `(world.player[key] === undefined || Object.keys(world.player[key] as object).length === 0)`. Expected RED: "a field that is sent REPLACES the stored one". (A plain truthiness test is an equivalent mutant: `{}` and `[]` are truthy, so it cannot go red. Gate 2 ran it.)
2. Remove `quests` from `EARN_PLAYER_FIELDS`. Expected RED: "a save that omits all four keeps the stored ones".
3. Delete the `earnField: 1,` text from `/health`. Expected RED: the two `/health` tests and the `deploy.sh` agreement test.
4. Delete the `earnField` block in `deploy.sh`. Expected RED: the `deploy.sh` agreement test.
Restore the files after each.

- [ ] **Step 6: Commit**

```bash
test "$(git branch --show-current)" = earn-blocks || { echo WRONG BRANCH; exit 1; }
git add api/src/handlers.ts api/src/handlers.test.ts deploy.sh docs/persistence.md
git status --short
git commit -m "feat(api): keep earn fields for old clients, report earnField in /health

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

## Task 3: R0 gate and deploy

**Files:** none changed.

- [ ] **Step 1: Run the API suite and the type checks**

```bash
rtk proxy npx vitest run api/src --silent=false 2>&1 | tail -8
(cd api && npx tsc --noEmit -p . 2>&1 | tail -3)
npm run typecheck 2>&1 | tail -3
```
Expected: all API tests pass except `sessions.test.ts` (package `maxmind`, as in Task 0). The API type check prints only the `maxmind` line. The root type check is clean.

- [ ] **Step 2: Gate with Julien before the deploy**

`./deploy.sh` for the API is pre-authorised, but R0 is the first live change of this project. Do not deploy inside this task. Report these facts to Julien and wait for his answer:
1. R0 is the commits of Task 1 and Task 2. It is safe for the current site: the site sends none of the new fields.
2. **Deploy from a clean worktree of those commits** (`docs/siege.md:183`: `./deploy.sh` uses `--source=api` of the current directory). `main` does not have R0. A later `./deploy.sh` from `main` would silently remove `earnField` from the live API, and `--verify` on `main` would not notice. So either Julien merges R0 to `main` right after the deploy, or every API deploy comes from `earn-blocks`.
3. **The order rule is not enforced by any code.** No client reads `/health`. An API without the fields answers 200 and strips them, and `DualAdapter` then adopts the stripped cloud copy (`src/persistence/dual.ts:263-269`, the `ancestor` branch): the progress is gone with no message. R1 phases 1 to 5 write no field while `EARN_ALL` is false, so they may ship before the API. **The flip must not ship before the API reports `earnField 1`.** Put this in the flip plan.
4. Rollback order (spec §5): lower `MC_MIN_CLIENT` and restart the server, restore `index.html` and purge, and only then roll back the API.

- [ ] **Step 3: When Julien says deploy**

```bash
git worktree add --detach /home/julien/Projects/Minicraft/.claude/worktrees/deploy-r0 <sha of the Task 2 commit>
cd /home/julien/Projects/Minicraft/.claude/worktrees/deploy-r0
sed -n 1,40p deploy.sh        # read the header first: confirm the flags
./deploy.sh 2>&1 | tail -40   # plain deploy ends with the verify step
./deploy.sh --verify 2>&1     # show ALL of the output: do not filter it
cd - && git worktree remove --force /home/julien/Projects/Minicraft/.claude/worktrees/deploy-r0
```
Expected: `ok: .../health -> earnField 1` and no `FAIL` or `CANNOT VERIFY` line. Never test at the production site afterwards.

---

# R1 phase 1 — Data, rule, checker, research lookup

Nothing in this phase changes what a player sees. The earn lists are separate from `RECIPES` and `CORE_RESEARCH`, and nothing imports them except tests and `research.ts`.

## Task 4: Row types, the export script, the generated data files

**Files:**
- Create: `src/data/earn/types.ts`, `src/data/earn/branches.data.ts`, `src/data/earn/earn-research.ts`, `src/data/earn/earn.ts`, `src/data/earn/README.md`
- Create: `docs/superpowers/specs/earn-blocks-draft/export-ts.mjs`
- Generated by the script: `src/data/earn/recipes.earn.data.ts`, `src/data/earn/research.earn.data.ts`, `src/data/earn/achievements.earn.data.ts`, `src/data/earn/quests.earn.data.ts`, and the rows of `branches.data.ts`
- Test: `src/data/earn/earn.data.test.ts`

**Interfaces:**
- Produces (`types.ts`): `EarnBranchRow`, `EarnRecipeRow`, `EarnResearchRow`, `EarnRule`, `EarnAchievementRow`, `EarnGoal`, `EarnQuestRow`.
- Produces (`branches.data.ts`): `EARN_TAB_PREFIX = 'earn:'`, `earnTab(branch: string): string`, `EARN_BRANCHES: readonly EarnBranchRow[]`.
- Produces (data files): `EARN_RECIPE_ROWS`, `EARN_RESEARCH_ROWS`, `EARN_ACHIEVEMENT_ROWS`, `EARN_ACHIEVEMENT_GROUPS`, `EARN_QUEST_ROWS`, `EARN_BIRTH_KIT`, `EARN_OPEN_ORDER`, `EARN_STARTER_MAX_TIER`, `EARN_START_HAVE_OK`, `EARN_FIRST_HOUR_LOGS`, `EARN_GOAL_KINDS`.
- Produces (`earn-research.ts`): `EarnResearchDef`, `EARN_RESEARCH: readonly EarnResearchDef[]`, `EARN_RESEARCH_RECIPES: readonly Recipe[]`, `EARN_RESEARCH_IDS: ReadonlySet<string>`, `EARN_ROOT_IDS: readonly string[]`.
- Produces (`earn.ts`): `EARN_RECIPES: readonly Recipe[]`.

Recipe ids: a main recipe is `e_<output>`; the i-th backup recipe of an output is `e_<output>_b<i>`. Research ids are the draft ids (`stone_polish`, ...). Tab id of a recipe or card: `earn:<branch>`.

- [ ] **Step 1: Record what the draft checker says now**

```bash
D=docs/superpowers/specs/earn-blocks-draft
env -u REPO_ROOT NO_WRITE=1 node $D/build.mjs > /tmp/claude-1000/-home-julien-Projects-Minicraft/0294ec98-b445-477e-a371-94cc97127599/scratchpad/baseline/build-stats.txt; tail -3 /tmp/claude-1000/-home-julien-Projects-Minicraft/0294ec98-b445-477e-a371-94cc97127599/scratchpad/baseline/build-stats.txt
```
Expected: last line `VALID: no problems`. The file keeps the stats (`recipes: 322`, `cardsWith3to5Kinds: 45`, ...). Task 6 compares to it.

- [ ] **Step 2: Write `src/data/earn/types.ts`**

```ts
import type { Ingredient } from '../recipes.data';

/** Row types of the earn tree (earn-every-block spec §3). See README.md for the id rules and why the earn lists are separate. */

/** One branch of the research tree. `id` is also the tab suffix: the Craft tab of the branch is `earn:<id>`. */
export type EarnBranchRow = { id: string; label: string; color: string; icon: string };

/**
 * One recipe. `research` is the card that unlocks it, or null for a start recipe. `alt` marks an extra way to make a block that
 * worldgen already writes (a backup for a biome-only block). Every other row is the ONE main recipe of its output.
 */
export type EarnRecipeRow = { id: string; out: string; count: number; needs: Ingredient[]; research: string | null; branch: string; alt?: true };

/** One research card. `needs` is empty for the three free root cards. `line` is the one sentence a child reads. */
export type EarnResearchRow = { id: string; label: string; branch: string; requires: string[]; needs: Ingredient[]; icon: string; line: string };

/** What a sticker asks for. See `achievements.mjs` in the design source for the meaning of each kind. */
export type EarnRule =
	| { kind: 'pickaxe'; tier: number }
	| { kind: 'branch'; branch: string }
	| { kind: 'scholar'; n: number | 'all' }
	| { kind: 'collect'; blocks: (string | string[])[] }
	| { kind: 'variety'; n: number }
	| { kind: 'made'; block: string }
	| { kind: 'counter'; stat: 'placed' | 'mined' | 'crafted'; n: number };
export type EarnAchievementRow = { id: string; label: string; icon: string; group: string; rule: EarnRule; line: string };

/** What a quest asks for. All goals are latched: once done, done. `have` and `any` name blocks; `n` is a count. */
export type EarnGoal =
	| { kind: 'have'; any: string[]; n: number }
	| { kind: 'made'; block: string }
	| { kind: 'learn'; research: string }
	| { kind: 'pickaxe'; tier: number }
	| { kind: 'mined'; n: number };
/** `release` says which release ships the quest: R1 quests use only saved state (have, learn, pickaxe); R2 quests need the counters. */
export type EarnQuestRow = { id: string; label: string; icon: string; group: string; after: string[]; goal: EarnGoal[]; line: string; release: 'R1' | 'R2'; card?: string };
```

- [ ] **Step 3: Write the export script**

Create `docs/superpowers/specs/earn-blocks-draft/export-ts.mjs`:

```js
// One-shot export of the design source to src/data/earn/*.data.ts. After it runs, THE TS FILES ARE THE SOURCE OF TRUTH: edit them by hand.
// Run from the repo root:  node docs/superpowers/specs/earn-blocks-draft/export-ts.mjs
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRecipes } from './recipes.mjs';
import { RESEARCH, BRANCHES } from './research.mjs';
import { buildAchievements, GROUPS } from './achievements.mjs';
import { buildQuests, GOAL_KINDS, BIRTH_KIT, OPEN_ORDER, STARTER_MAX_TIER, START_HAVE_OK, FIRST_HOUR_LOGS } from './quests.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const OUT = `${ROOT}/src/data/earn`;
// The TS files are hand-edited after the first run. Refuse to overwrite them (gate 2: a re-run silently destroys hand edits).
if (existsSync(`${OUT}/recipes.earn.data.ts`) && !process.argv.includes('--force')) {
	console.error('src/data/earn already holds data. Re-running would destroy hand edits. Pass --force only on purpose.');
	process.exit(1);
}
mkdirSync(OUT, { recursive: true });

const BANNER = '// Generated once from docs/superpowers/specs/earn-blocks-draft by export-ts.mjs. From now on THIS file is the source of truth: edit it by hand.\n';
const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const key = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : q(k));
function lit(v) {
	if (v === null) return 'null';
	if (typeof v === 'string') return q(v);
	if (typeof v === 'number' || typeof v === 'boolean') return String(v);
	if (Array.isArray(v)) return `[${v.map(lit).join(', ')}]`;
	return `{ ${Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${key(k)}: ${lit(x)}`).join(', ')} }`;
}
const rows = (items) => items.map((r) => `\t${lit(r)},`).join('\n');
const conv = (nd) => ({ anyOf: nd.any, count: nd.n });
const write = (file, body) => writeFileSync(`${OUT}/${file}`, BANNER + body);

// ---- research
const nodes = RESEARCH.map(([id, label, branch, requires, needs, icon, line]) => ({ id, label, branch, requires, needs: needs.map(conv), icon, line }));
const nodeById = new Map(nodes.map((n) => [n.id, n]));
write('research.earn.data.ts', `import type { EarnResearchRow } from './types';\n\nexport const EARN_RESEARCH_ROWS: readonly EarnResearchRow[] = [\n${rows(nodes)}\n];\n`);

// ---- branches (the 11 earn branches; 'build' is the existing Build tab)
const branchRows = Object.entries(BRANCHES).filter(([k]) => k !== 'build').map(([id, b]) => ({ id, label: b.label, color: b.color, icon: b.icon }));
write('branches.data.ts', `import type { EarnBranchRow } from './types';\n\n/** The Craft tab of a branch. Pack tabs are \`<pack>:<id>\`; core tabs have no colon. */\nexport const EARN_TAB_PREFIX = 'earn:';\nexport const earnTab = (branch: string): string => \`\${EARN_TAB_PREFIX}\${branch}\`;\n\nexport const EARN_BRANCHES: readonly EarnBranchRow[] = [\n${rows(branchRows)}\n];\n`);

// ---- recipes. A start recipe (no research) sits on the tab of the branch that fits it.
const START_BRANCH = (out) => (out.endsWith('_planks') ? 'wood' : { cobblestone: 'stone', furnace: 'stone', crafting_table: 'work', glass: 'ice', lamp: 'light' }[out]);
const altCount = new Map();
const recipeRows = buildRecipes().map((r) => {
	const branch = r.rs ? nodeById.get(r.rs).branch : START_BRANCH(r.out);
	if (!branch) throw new Error(`no branch for ${r.out}`);
	let id = `e_${r.out}`;
	if (r.alt) { const k = (altCount.get(r.out) ?? 0) + 1; altCount.set(r.out, k); id = `${id}_b${k}`; }
	return { id, out: r.out, count: r.n, needs: r.needs.map(conv), research: r.rs, branch, ...(r.alt ? { alt: true } : {}) };
});
write('recipes.earn.data.ts', `import type { EarnRecipeRow } from './types';\n\nexport const EARN_RECIPE_ROWS: readonly EarnRecipeRow[] = [\n${rows(recipeRows)}\n];\n`);

// ---- achievements and quests
const ach = buildAchievements(BRANCHES);
const groups = Object.entries(GROUPS).map(([id, g]) => ({ id, ...g }));
write('achievements.earn.data.ts', `import type { EarnAchievementRow } from './types';\n\nexport const EARN_ACHIEVEMENT_GROUPS: readonly { id: string; label: string; icon: string; blurb: string }[] = [\n${rows(groups)}\n];\n\nexport const EARN_ACHIEVEMENT_ROWS: readonly EarnAchievementRow[] = [\n${rows(ach)}\n];\n`);
const quests = buildQuests(nodes);
write('quests.earn.data.ts', `import type { EarnQuestRow } from './types';

/** The goal kinds a quest may use. All are latched. */
export const EARN_GOAL_KINDS: readonly string[] = ${lit(GOAL_KINDS)};
/** What a NEW earn world starts with (D9): logs for planks (2), a wood pickaxe (8) and a stone pickaxe (4), and coal for glass. */
export const EARN_BIRTH_KIT: Readonly<Record<string, number>> = ${lit(BIRTH_KIT)};
/** After the first hour the board opens one chain at a time, in this order. The first one is pinned for him. */
export const EARN_OPEN_ORDER: readonly string[] = ${lit(OPEN_ORDER)};
/** A first-hour quest must be reachable with a wood or stone pickaxe. */
export const EARN_STARTER_MAX_TIER = ${STARTER_MAX_TIER};
/** A first-hour \`have\` goal may name only these blocks (a new player reaches them with a wood or stone pickaxe, or crafts them). */
export const EARN_START_HAVE_OK: readonly string[] = ${lit([...START_HAVE_OK])};
/** The first hour needs this many logs: 8 planks (2 logs) + wood pickaxe (8) + stone pickaxe (4). The kit must cover it. */
export const EARN_FIRST_HOUR_LOGS = ${FIRST_HOUR_LOGS};

export const EARN_QUEST_ROWS: readonly EarnQuestRow[] = [\n${rows(quests)}\n];\n`);
console.log(`recipes ${recipeRows.length} (alt ${recipeRows.filter((r) => r.alt).length}), research ${nodes.length}, branches ${branchRows.length}, stickers ${ach.length}, quests ${quests.length}`);
```

- [ ] **Step 3b: Rename the three words the kid-text lint refuses (before the export)**

`src/ui/kid-strings.ts` (`lintKidString`) bans words for a 7-year-old; the repo rule is that each owner of kid text calls it. Gate 2 ran it over the draft: 310 strings, 3 problems, all the word "dead". Fix the draft source so the draft and the TS data agree (ids stay, only labels and lines change):
- `research.mjs`, card `ocean_dead`: label `'Dead Reef'` becomes `'Gray Reef'`, line `'Gray dead coral.'` becomes `'Gray coral blocks.'`.
- `achievements.mjs`, sticker `col_reef`: the line `'Hold all 10 corals, alive and dead.'` becomes `'Hold all 10 corals, bright and gray.'`.
The test in Step 6 runs the lint over every kid string and will find any other hit: fix those in the generated TS data (it is the source of truth after Step 4), and say so in the commit body. The published proposal pages still show "Dead Reef"; that is history.

- [ ] **Step 4: Run the script and read the counts**

```bash
node docs/superpowers/specs/earn-blocks-draft/export-ts.mjs
```
Expected output: `recipes 322 (alt 8), research 54, branches 11, stickers 58, quests 38`. If a number differs, STOP: the draft changed since the spec.

- [ ] **Step 5: Write `earn-research.ts`, `earn.ts` and the README**

Two files, not one. `research.ts` is on the mod-host allow-list and must import only the research cards. Gate 2 measured the mod host: one file with the 322 recipe rows added 82 kB (+15.6 %); the research cards alone add about 18 kB.

`src/data/earn/earn-research.ts`:

```ts
import type { Recipe } from '../recipes.data';
import type { ResearchDef } from '../../mods/types';
import { earnTab } from './branches.data';
import { EARN_RESEARCH_ROWS } from './research.earn.data';

/** A research card of the earn tree: a ResearchDef, plus the branch it sits on and the line a child reads. `ResearchDef` has no branch field. */
export type EarnResearchDef = ResearchDef & { branch: string; line: string };

const rowById = new Map(EARN_RESEARCH_ROWS.map((r) => [r.id, r]));
const tierMemo = new Map<string, number>();
/** 1 for a card with no parent, else one more than its highest parent. The checker proves there is no cycle. */
function tierOf(id: string): number {
	const hit = tierMemo.get(id);
	if (hit !== undefined) return hit;
	const row = rowById.get(id);
	const t = row && row.requires.length > 0 ? 1 + Math.max(...row.requires.map(tierOf)) : 1;
	tierMemo.set(id, t);
	return t;
}

/** The research cards of the earn tree. NOT part of CORE_RESEARCH: the cards show in a world only after the flip. */
export const EARN_RESEARCH: readonly EarnResearchDef[] = Object.freeze(
	EARN_RESEARCH_ROWS.map((r): EarnResearchDef => {
		const def: EarnResearchDef = { id: r.id, label: r.label, tier: tierOf(r.id), iconBlock: r.icon, needs: r.needs.map((n) => ({ anyOf: [...n.anyOf], count: n.count })), branch: r.branch, line: r.line };
		if (r.requires.length > 0) def.requires = [...r.requires];
		return def;
	}),
);

/** The research cards as recipes (output `research`), one per card, on the tab of their branch. */
export const EARN_RESEARCH_RECIPES: readonly Recipe[] = Object.freeze(
	EARN_RESEARCH.map((r): Recipe => {
		const recipe: Recipe = { id: r.id, output: { kind: 'research', id: r.id }, needs: r.needs.map((n) => ({ anyOf: [...n.anyOf], count: n.count })), tab: earnTab(r.branch) };
		if (r.requires) recipe.requires = [...r.requires];
		return recipe;
	}),
);

/** The ids of the earn cards. They join CORE_RESEARCH_IDS at once (ids only), so `ownsPackResearch` stays right. */
export const EARN_RESEARCH_IDS: ReadonlySet<string> = new Set(EARN_RESEARCH.map((r) => r.id));
/** The free root cards: learned when a world is born or gifted. */
export const EARN_ROOT_IDS: readonly string[] = Object.freeze(EARN_RESEARCH_ROWS.filter((r) => r.needs.length === 0).map((r) => r.id));
```

`src/data/earn/earn.ts`:

```ts
import type { Recipe } from '../recipes.data';
import { earnTab } from './branches.data';
import { EARN_RECIPE_ROWS } from './recipes.earn.data';

/**
 * The block recipes of the earn tree: 314 main rows and 8 backups. NOT part of RECIPES: `inventory.ts` builds the OLD counted set from RECIPES,
 * the bots' landscaper reads RECIPES, and `nopack.golden.json` pins its 17 rows. Moving these rows into RECIPES would change the live rule.
 */
export const EARN_RECIPES: readonly Recipe[] = Object.freeze(
	EARN_RECIPE_ROWS.map((r): Recipe => {
		const recipe: Recipe = { id: r.id, output: { kind: 'block', name: r.out, count: r.count }, needs: r.needs.map((n) => ({ anyOf: [...n.anyOf], count: n.count })), tab: earnTab(r.branch) };
		if (r.research !== null) recipe.requires = [r.research];
		return recipe;
	}),
);
```

`src/data/earn/README.md`:

```md
# Earn every block (the data)

Design: `docs/superpowers/specs/2026-10-18-earn-every-block-design.md`. Plans: `docs/superpowers/plans/`.

- These files are the source of truth. They were exported ONCE from the design source in `docs/superpowers/specs/earn-blocks-draft/` (`export-ts.mjs`, which now refuses to overwrite them). Edit them by hand. The draft folder is history: its `build.mjs` checks the OLD data and can pass while this data has drifted. The live checker is `earn-check.ts` (a port) and its tests.
- The earn lists are kept apart from `RECIPES` and `CORE_RESEARCH` until the flag `EARN_ALL` flips (`flag.ts`). `RECIPES` builds the old counted set and is read by the bots; a row added there would change the live rule.
- Recipe ids start with `e_` (a backup row ends with `_b<i>`). They can then never equal a core recipe id, a pack recipe id or a research id (`ids.test.ts`). Research ids are plain (`stone_polish`).
- The Craft tab of a branch is `earn:<branch>`. A pack tab is `<pack>:<tab>`, so no pack may be named `earn`.
- `rule.ts` is the catalog-only rule that `inventory.ts` imports. It must not name the dev test pack (`no-test-pack.test.ts`).
- Words a child reads pass `lintKidString` (`earn.data.test.ts`).
```

Also add one comment line at the top of `types.ts` (after the import): `/** Row types of the earn tree (earn-every-block spec §3). See README.md for the id rules and why the earn lists are separate. */`

- [ ] **Step 6: Write the failing/pinning test `src/data/earn/earn.data.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { EARN_RECIPES } from './earn';
import { EARN_RESEARCH, EARN_RESEARCH_RECIPES, EARN_RESEARCH_IDS, EARN_ROOT_IDS } from './earn-research';
import { EARN_BRANCHES, earnTab } from './branches.data';
import { EARN_RECIPE_ROWS } from './recipes.earn.data';
import { EARN_RESEARCH_ROWS } from './research.earn.data';
import { EARN_ACHIEVEMENT_GROUPS, EARN_ACHIEVEMENT_ROWS } from './achievements.earn.data';
import { EARN_QUEST_ROWS } from './quests.earn.data';
import { lintKidString } from '../../ui/kid-strings';

describe('earn data counts (spec §3)', () => {
	it('has the counts of the design', () => {
		// Catches: a row lost or doubled by the export, or a hand edit that drifts from the spec table.
		expect(EARN_RECIPES.length).toBe(322);
		expect(EARN_RECIPE_ROWS.filter((r) => !r.alt).length).toBe(314);
		expect(EARN_RECIPE_ROWS.filter((r) => r.alt).length).toBe(8);
		expect(EARN_RESEARCH.length).toBe(54);
		expect(EARN_RESEARCH.filter((r) => r.needs.length > 0).length).toBe(51);
		expect(EARN_BRANCHES.length).toBe(11);
		expect(EARN_ACHIEVEMENT_ROWS.length).toBe(58);
		expect(EARN_QUEST_ROWS.length).toBe(38);
	});

	it('the three free root cards are exactly Stone Cutting, Axe Work and Workshop Tools', () => {
		// Catches: a fourth free card (the start kit, the gift and the first sticker depend on these three).
		expect([...EARN_ROOT_IDS].sort()).toEqual(['stone_cut', 'wood_strip', 'work_tools']);
	});

	it('10 start recipes, and 27 recipes known at the start', () => {
		const start = EARN_RECIPE_ROWS.filter((r) => r.research === null);
		expect(start.length).toBe(10);
		const known = EARN_RECIPE_ROWS.filter((r) => r.research === null || EARN_ROOT_IDS.includes(r.research));
		expect(known.length).toBe(27);
	});

	it('every recipe and card sits on a branch tab, and a recipe sits on the tab of the card that unlocks it', () => {
		// Catches (gate 2): a recipe moved to another branch than its card. A start recipe (no card) has no tab to compare.
		const tabs = new Set(EARN_BRANCHES.map((b) => earnTab(b.id)));
		for (const r of [...EARN_RECIPES, ...EARN_RESEARCH_RECIPES]) expect(tabs.has(r.tab), r.id).toBe(true);
		const cardTab = new Map(EARN_RESEARCH_ROWS.map((c) => [c.id, earnTab(c.branch)]));
		for (const r of EARN_RECIPE_ROWS) if (r.research !== null) expect(earnTab(r.branch), r.id).toBe(cardTab.get(r.research));
	});

	it('every word a child reads passes the kid-text lint (src/ui/kid-strings.ts)', () => {
		// The repo rule: each owner of kid text calls lintKidString. Gate 2 found the banned word "dead" in three strings.
		const strings = [
			...EARN_BRANCHES.map((b) => b.label),
			...EARN_RESEARCH_ROWS.flatMap((c) => [c.label, c.line]),
			...EARN_ACHIEVEMENT_GROUPS.flatMap((g) => [g.label, g.blurb]),
			...EARN_ACHIEVEMENT_ROWS.flatMap((a) => [a.label, a.line]),
			...EARN_QUEST_ROWS.flatMap((q) => [q.label, q.line]),
		];
		expect(strings.length).toBeGreaterThan(200);
		expect(strings.flatMap((s) => lintKidString(s).map((p) => `${s}: ${p}`))).toEqual([]);
	});

	it('every card has a tier of at least 1 and above each parent', () => {
		const tier = new Map(EARN_RESEARCH.map((r) => [r.id, r.tier]));
		for (const r of EARN_RESEARCH) {
			expect(r.tier).toBeGreaterThanOrEqual(1);
			for (const p of r.requires ?? []) expect(r.tier, `${r.id} after ${p}`).toBeGreaterThan(tier.get(p)!);
		}
		expect(EARN_RESEARCH_IDS.size).toBe(54);
	});
});
```

- [ ] **Step 7: Run the test**

Run: `rtk proxy npx vitest run src/data/earn/earn.data.test.ts --reporter=verbose --silent=false 2>&1 | tail -15`
Expected: PASS (if the kid-text lint finds a hit, fix the string in the TS data: see Step 3b). Then run `npm run typecheck 2>&1 | tail -5`: clean. If the type check shows an error in a generated file (for example a `release` literal widened), fix the TYPE in `types.ts`, not the data.

- [ ] **Step 8: Check the id namespace**

Write down, in the commit body, the result of this one-liner (it must print `0`):
```bash
node -e "
const r=require('fs').readFileSync('src/data/earn/recipes.earn.data.ts','utf8').match(/id: 'e_[a-z0-9_]+'/g);
console.log(r.length-new Set(r).size)"
```
(The full id collision test is Task 7.)

- [ ] **Step 9: Commit**

```bash
test "$(git branch --show-current)" = earn-blocks || { echo WRONG BRANCH; exit 1; }
git add docs/superpowers/specs/earn-blocks-draft/export-ts.mjs docs/superpowers/specs/earn-blocks-draft/research.mjs docs/superpowers/specs/earn-blocks-draft/achievements.mjs src/data/earn/types.ts src/data/earn/branches.data.ts src/data/earn/recipes.earn.data.ts src/data/earn/research.earn.data.ts src/data/earn/achievements.earn.data.ts src/data/earn/quests.earn.data.ts src/data/earn/earn-research.ts src/data/earn/earn.ts src/data/earn/README.md src/data/earn/earn.data.test.ts
git status --short
git commit -m "feat(earn): data files for 322 recipes, 54 research cards, 58 stickers, 38 quests

The files are exported once from the design source. They are not used by
the game yet.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

## Task 5: The rule, the flag, and the coverage test

**Files:**
- Create: `src/data/earn/rule.ts`, `src/data/earn/flag.ts`, `src/data/earn/earn-world.test-util.ts`
- Test: `src/data/earn/rule.test.ts`, `src/data/earn/flag.test.ts`, `src/data/earn/coverage.test.ts`, `src/data/earn/no-test-pack.test.ts`

**Interfaces:**
- Produces (`rule.ts`): `CORE_ID_LIMIT = 1100`, `EARN_EXCLUDED: readonly string[]`, `earnCountedFrom(blocks, itemOnly): string[]`, `earnCountedNames(): string[]`, `earnCounted(name: string): boolean`.
- Produces (`flag.ts`): `EARN_ALL: boolean` (false), `EARN_GEN_MIN = 3`, `earnWorldFor(flag: boolean, mustMine: boolean, genVersion: number): boolean`, `devEarnOverride(storage?): boolean`, `earnWorld(mustMine: boolean, genVersion: number): boolean`.
- Produces (`earn-world.test-util.ts`): `generatedBlockNames(): ReadonlySet<string>` (cached). Task 6 adds `realDesign()` and `realWorld()`.

**Production-build rule (found at gate 2).** From Task 8, `inventory.ts` imports `rule.ts`, so the site bundle and its source map carry every comment of the file. `src/mods/dist-check.test.ts` fails the build when the source map contains the string `probe_` (the dev test pack). Never write that string in any non-test file under `src/data/earn/`. Test files and `earn-world.test-util.ts` are not bundled. A test (`no-test-pack.test.ts`) pins this.

- [ ] **Step 1: Write the failing tests**

`src/data/earn/rule.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { BLOCKS, type BlockDef } from '../blocks.data';
import { WORLDGEN_BLOCKS } from '../crafting.data';
import { isCoreCounted } from '../../game/inventory';
import { SHIPPED_RANGE } from '../../mods/check';
import { CORE_ID_LIMIT, EARN_EXCLUDED, earnCounted, earnCountedFrom, earnCountedNames } from './rule';

describe('earnCounted (earn-every-block spec §2)', () => {
	it('counts 380 core blocks', () => {
		// Catches: "every row with retired === false" (it would add the pack rows), or a missed exclusion.
		expect(earnCountedNames().length).toBe(380);
	});

	it('never counts air, water, lava, bedrock or the treasure block', () => {
		for (const n of ['air', 'water', 'lava', 'bedrock', 'treasure_block']) expect(earnCounted(n), n).toBe(false);
		expect([...EARN_EXCLUDED].sort()).toEqual(['air', 'bedrock', 'lava', 'treasure_block', 'water']);
	});

	it('never counts a pack row, whatever its id', () => {
		// Catches: a rule built from names only. The siege rows and the dev test pack must stay out of the earn set.
		for (const b of BLOCKS) if (b && b.id >= CORE_ID_LIMIT) expect(earnCounted(b.name), b.name).toBe(false);
	});

	it('skips a variant row, an item-only row, a retired row, an excluded name and an id from 1100 (fake rows)', () => {
		// Catches: a dropped clause. The real core catalog has no variant or item-only row, so only fake rows can see these.
		const row = (id: number, name: string, extra: Partial<BlockDef> = {}) => ({ ...BLOCKS[1], id, name, ...extra }) as BlockDef;
		const rows = [row(2, 'a'), row(3, 'b', { variantOf: 'a' }), row(4, 'c'), row(5, 'd', { retired: true }), row(1100, 'e'), row(6, 'water'), undefined];
		expect(earnCountedFrom(rows, (id) => id === 4)).toEqual(['a']);
	});

	it('is a superset of the 66 blocks counted today', () => {
		// Catches: the earn rule dropping a block the old rule counts (it would become free).
		let old = 0;
		for (const b of BLOCKS) {
			if (!b || b.id >= CORE_ID_LIMIT || !isCoreCounted(b.name)) continue;
			old++;
			expect(earnCounted(b.name), b.name).toBe(true);
		}
		expect(old).toBe(66);
	});

	it('counts these blocks that are free today (hand-typed witnesses)', () => {
		for (const n of ['cobblestone', 'oak_planks', 'glass', 'white_wool', 'bricks', 'polished_granite', 'netherite_block', 'sponge']) expect(earnCounted(n), n).toBe(true);
	});

	it('CORE_ID_LIMIT is where the shipped packs start', () => {
		expect(CORE_ID_LIMIT).toBe(SHIPPED_RANGE[0]);
	});

	it('every worldgen block is counted', () => {
		for (const n of WORLDGEN_BLOCKS) expect(earnCounted(n), n).toBe(true);
	});
});
```

`src/data/earn/flag.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { EARN_ALL, devEarnOverride, earnWorld, earnWorldFor } from './flag';

describe('earnWorldFor (earn-every-block spec §2)', () => {
	const table: [boolean, boolean, number, boolean][] = [
		[true, true, 3, true],
		[true, true, 4, true],
		[true, true, 2, false], // worldgen 2 has no logs or coal (D10)
		[true, true, 1, false],
		[true, true, Number.NaN, false],
		[true, false, 3, false], // an unlimited world never changes
		[false, true, 3, false], // the flag is off
		[false, false, 3, false],
	];
	for (const [flag, mustMine, gen, want] of table) {
		it(`flag ${flag}, mustMine ${mustMine}, worldgen ${gen} -> ${want}`, () => {
			// Catches (Review Focus 5): a rule that ignores the world, the mode or the generator.
			expect(earnWorldFor(flag, mustMine, gen)).toBe(want);
		});
	}
});

describe('devEarnOverride (a dev build can see the earn rule before the flip)', () => {
	it("is on only when localStorage['minicraft:earn'] is '1'", () => {
		// vitest runs with import.meta.env.DEV true. A production build folds DEV to false, so the override is never on there.
		expect(devEarnOverride({ getItem: (k: string) => (k === 'minicraft:earn' ? '1' : null) })).toBe(true);
		expect(devEarnOverride({ getItem: () => null })).toBe(false);
		expect(devEarnOverride({ getItem: () => '0' })).toBe(false);
		expect(devEarnOverride(undefined)).toBe(false);
		expect(devEarnOverride({ getItem: () => { throw new Error('blocked'); } })).toBe(false);
	});
});

describe('the flag is off until the flip (R1 phases 1 to 5)', () => {
	it('EARN_ALL is false and earnWorld is false for every input (node has no localStorage)', () => {
		// This test is UPDATED in the flip phase (phase 6), on purpose.
		expect(EARN_ALL).toBe(false);
		for (const gen of [1, 2, 3, 4]) for (const m of [true, false]) expect(earnWorld(m, gen), `${m} ${gen}`).toBe(false);
	});
});
```

`src/data/earn/coverage.test.ts` (spec §8 test 1):

```ts
import { describe, it, expect } from 'vitest';
import { WORLDGEN_BLOCKS } from '../crafting.data';
import { RECIPES } from '../recipes.data';
import { EARN_RECIPE_ROWS } from './recipes.earn.data';
import { earnCountedNames } from './rule';
import { generatedBlockNames } from './earn-world.test-util';

describe('every counted block has a source (spec §2, §8 test 1)', () => {
	// The rule function is called directly, so the test does not depend on EARN_ALL. With the flag off a test of the live rule would be vacuous.
	const generated = generatedBlockNames();
	const mainRecipe = new Set(EARN_RECIPE_ROWS.filter((r) => !r.alt).map((r) => r.out));
	const oldRecipe = new Set(RECIPES.flatMap((r) => (r.output.kind === 'block' ? [r.output.name] : [])));
	const NEVER = ['deepslate_coal_ore', 'deepslate_emerald_ore', 'diamond_ore', 'redstone_ore'];

	it('each counted block is mined, or has a main recipe, apart from the four never-generated ores', () => {
		const noSource = earnCountedNames().filter((n) => !generated.has(n) && !mainRecipe.has(n) && !oldRecipe.has(n));
		expect(noSource.sort()).toEqual(NEVER);
	});

	it('the four never-generated names are pinned in BOTH directions', () => {
		// Catches: worldgen starting to write one (a person must decide what to do with its recipe and its sticker), or
		// worldgen ceasing to write another (a block would lose its only source).
		const never = WORLDGEN_BLOCKS.filter((n) => !generated.has(n));
		expect([...never].sort()).toEqual(NEVER);
	});

	it('witnesses: 20 hand-typed blocks have a main earn recipe', () => {
		for (const n of ['polished_granite', 'jungle_log', 'bookshelf', 'pumpkin', 'blue_ice', 'iron_block', 'purple_wool', 'gold_block', 'netherrack', 'purpur_block', 'redstone_lamp', 'brain_coral_block', 'sponge', 'lodestone', 'netherite_block', 'sea_lantern', 'beehive', 'cut_copper', 'bricks', 'quartz_block'])
			expect(mainRecipe.has(n), n).toBe(true);
	});

	it('no block that worldgen writes has a main recipe (only a backup row may exist)', () => {
		// Catches: a recipe that makes a mined block without the `alt` mark (a second source that is easier than mining).
		// Gate 2 found the first version of this test vacuous (it tested the opposite set): the mutant "main row for stone" must go red.
		for (const n of mainRecipe) expect(WORLDGEN_BLOCKS.includes(n) && generated.has(n), n).toBe(false);
	});

	it('the sample is not empty and holds rare blocks', () => {
		// Catches: a sample too small to see a rare block (a false "no source").
		for (const n of ['emerald_ore', 'budding_amethyst', 'cherry_log', 'deepslate_diamond_ore']) expect(generated.has(n), n).toBe(true);
	});
});
```

`src/data/earn/no-test-pack.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';

describe('no earn source file names the dev test pack', () => {
	it('no file that can reach a production bundle contains "probe_"', () => {
		// Catches: a comment like "isCoreCounted('probe_...')" in rule.ts. inventory.ts imports it from Task 8, and src/mods/dist-check.test.ts
		// then fails the production-shape build ("the test pack is in a production build"). Test files and test utilities are not bundled.
		const dir = 'src/data/earn';
		const bundled = readdirSync(dir).filter((f) => f.endsWith('.ts') && !/\.test\.ts$|\.test-util\.ts$|\.mutants\.ts$/.test(f));
		expect(bundled.length).toBeGreaterThan(3);
		for (const f of bundled) expect(readFileSync(`${dir}/${f}`, 'utf8'), f).not.toContain('probe_');
	});
});
```

- [ ] **Step 2: Run and see them fail**

Run: `rtk proxy npx vitest run src/data/earn --reporter=verbose --silent=false 2>&1 | tail -20`
Expected: FAIL (modules `./rule`, `./flag`, `./earn-world.test-util` do not exist).

- [ ] **Step 3: Write `rule.ts`, `flag.ts`, the test util**

`src/data/earn/rule.ts`:

```ts
import { AIR, BLOCKS, type BlockDef } from '../blocks.data';
import { isItemOnly } from '../../mods/variants';

/**
 * The earn rule (earn-every-block spec §2). CATALOG ONLY: it reads no recipe, research or quest, so `inventory.ts` may import it.
 * Ids below this are the core catalog; the same number starts the shipped packs (`SHIPPED_RANGE[0]` in src/mods/check.ts, kept equal by a test).
 * Do not name the dev test pack in this file: it reaches the production source map (see no-test-pack.test.ts).
 */
export const CORE_ID_LIMIT = 1100;
/** Never counted: water and lava are free, bedrock cannot be placed, and the treasure block keeps its own rule (docs/kingdoms.md). */
export const EARN_EXCLUDED: readonly string[] = Object.freeze(['air', 'water', 'lava', 'bedrock', 'treasure_block']);

/**
 * The rule over any list of rows: a core catalog block that is not a pack variant row, not retired, not item-only, and not excluded.
 * `itemOnly` is a parameter so a test can feed fake rows. Do NOT use "every row with retired === false": it would also count the pack rows.
 */
export function earnCountedFrom(blocks: readonly (BlockDef | undefined)[], itemOnly: (id: number) => boolean): string[] {
	return blocks
		.filter((b): b is BlockDef => !!b && b.id < CORE_ID_LIMIT && b.id !== AIR && !b.retired && b.variantOf === undefined && !itemOnly(b.id) && !EARN_EXCLUDED.includes(b.name))
		.map((b) => b.name);
}

/** The names counted in an earn world, from the real catalog. */
export function earnCountedNames(): string[] {
	return earnCountedFrom(BLOCKS, isItemOnly);
}

const EARN_COUNTED: ReadonlySet<string> = new Set(earnCountedNames());

/** True when a block needs a count to be placed in an earn world (pack blocks follow the pack rules, not this one). */
export function earnCounted(name: string): boolean {
	return EARN_COUNTED.has(name);
}
```

`src/data/earn/flag.ts`:

```ts
/**
 * The one switch of the earn rule (earn-every-block spec §9). It stays false until the flip phase (R1 phase 6): until then the earn
 * lists exist but no world uses them, and the game plays exactly as before.
 */
export const EARN_ALL = false;

/** The first worldgen that writes logs and coal. Worldgen 1 and 2 write only grass, dirt, stone, sand, water and bedrock (D10). */
export const EARN_GEN_MIN = 3;

/**
 * Is this an earn world? Only a must-mine world made with worldgen 3 or newer, and only when `flag` is on. This is the ONE place that decides:
 * the rule, the gift, the start kit, the branch tabs, the counters, the stickers and the quests all ask it. `flag` is a parameter so a test can force it.
 */
export function earnWorldFor(flag: boolean, mustMine: boolean, genVersion: number): boolean {
	return flag && mustMine && genVersion >= EARN_GEN_MIN;
}

/**
 * Dev builds only: `localStorage['minicraft:earn'] = '1'` turns the flag on, so phases 3 to 5 can be seen in a browser before the flip.
 * A production build folds `import.meta.env.DEV` to false, so the override does not exist there. Warning (CLAUDE.md): a dev build still writes
 * to the production save API. Use it only with the network blocked, and never on a world that matters.
 */
export function devEarnOverride(storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): boolean {
	if (!import.meta.env.DEV) return false;
	try {
		return storage?.getItem('minicraft:earn') === '1';
	} catch {
		return false;
	}
}

export function earnWorld(mustMine: boolean, genVersion: number): boolean {
	return earnWorldFor(EARN_ALL || devEarnOverride(), mustMine, genVersion);
}
```

`src/data/earn/earn-world.test-util.ts`:

```ts
import { Chunk } from '../../engine/world/chunk';
import { generateChunkV3 } from '../../engine/world/v3/generate';
import { BLOCKS } from '../blocks.data';

/** The sample the spec measured: 3 seeds x 576 chunks (24 x 24). The four never-written ores were absent from all of it. */
export const SAMPLE_SEEDS = [1, 2, 3];
export const SAMPLE_CHUNKS = 24;

let cache: ReadonlySet<string> | null = null;

/** The names of every block worldgen v3 really writes in the sample (air, water, lava and bedrock included). Cached for the test process. */
export function generatedBlockNames(): ReadonlySet<string> {
	if (cache) return cache;
	const seen = new Uint8Array(BLOCKS.length);
	for (const seed of SAMPLE_SEEDS) {
		for (let cx = 0; cx < SAMPLE_CHUNKS; cx++) {
			for (let cz = 0; cz < SAMPLE_CHUNKS; cz++) {
				const c = new Chunk(cx, cz, 256);
				generateChunkV3(c, seed);
				for (let i = 0; i < c.blocks.length; i++) seen[c.blocks[i]] = 1;
			}
		}
	}
	const names = new Set<string>();
	for (let id = 0; id < seen.length; id++) if (seen[id]) names.add(BLOCKS[id].name);
	cache = names;
	return names;
}
```

- [ ] **Step 4: Run the tests, and the production-shape check**

```bash
rtk proxy npx vitest run src/data/earn --reporter=verbose --silent=false 2>&1 | tail -30
rtk proxy npx vitest run src/mods/dist-check.test.ts --silent=false 2>&1 | tail -6
```
Expected: PASS. Time the whole file (the worldgen sample runs while the file loads, about 7 s at gate 2) and write the time in the commit body.
If `counts 380 core blocks` fails: STOP. Print the real number and the names that differ from the spec, and report. Do not edit the number.
If `the sample ... holds rare blocks` fails: the sample is too small. Compare with `docs/superpowers/specs/earn-blocks-draft/data/abund.json` (names with any value above 0 must match your sample) and report. Do not weaken the test.

- [ ] **Step 5: Mutation check**

1. In `rule.ts` remove `b.id < CORE_ID_LIMIT &&`. Expected RED: "never counts a pack row", "counts 380", the fake-rows test.
2. In `rule.ts` remove `b.variantOf === undefined &&`, then `!itemOnly(b.id) &&`, then `!b.retired &&`, one at a time. Expected RED each time: the fake-rows test.
3. Remove `'treasure_block'` from `EARN_EXCLUDED`. Expected RED.
4. In `coverage.test.ts`, delete `'diamond_ore'` from `NEVER`. Expected RED (both pin tests).
5. Add a main row `{ out: 'stone', ... }` to the data in a scratch edit: expected RED in "no block that worldgen writes has a main recipe". (Gate 2 found the first version of that test vacuous.)
6. In `flag.ts` change `genVersion >= EARN_GEN_MIN` to `genVersion >= 2`. Expected RED: the `worldgen 2` row.
7. Add a comment containing `probe_x` to `rule.ts`. Expected RED: `no-test-pack.test.ts`.
Restore after each.

- [ ] **Step 6: Commit**

```bash
test "$(git branch --show-current)" = earn-blocks || { echo WRONG BRANCH; exit 1; }
git add src/data/earn/rule.ts src/data/earn/flag.ts src/data/earn/earn-world.test-util.ts src/data/earn/rule.test.ts src/data/earn/flag.test.ts src/data/earn/coverage.test.ts src/data/earn/no-test-pack.test.ts
git status --short
git commit -m "feat(earn): the earn rule, the flag, and the coverage test

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

## Task 6: The design checker as unit tests, and 57 seeded faults

**Files:**
- Create: `src/data/earn/earn-check.ts`
- Modify: `src/data/earn/earn-world.test-util.ts` (add `realDesign`, `realWorld`)
- Test: `src/data/earn/earn-check.test.ts`, `src/data/earn/earn-check.mutants.ts` (the table; not a test file itself), `src/data/earn/earn-check.mutants.test.ts`

**Interfaces:**
- Consumes: the data files (Task 4), `earnCountedNames` (Task 5), `generatedBlockNames` (Task 5), `isCoreCounted` and `isCraftedOnly` from `src/game/inventory.ts`, `WORLDGEN_BLOCKS`.
- Produces (printed in full in Step 4): `EarnDesign`, `EarnWorldInput`, `EarnCheckStats` (not `EarnStats`: that name is the save type of Task 9), `checkEarnDesign(d, w): { problems: string[]; stats: EarnCheckStats | null }`. `stats` is `null` when `problems` is not empty.

Gate 2 found that the first version of this task described the port instead of printing it, with wrong line numbers (the `PROBLEMS` exit of `build.mjs` is line 308, not 337) and a silent difference (`free.json` has 381 rows with `treasure_block`; `realWorld()` has 380). The port is now printed. Gate 2 also ran the 50-fault table below against the generated data with the OLD checker: 50 of 50 edits apply (no `TypeError`) and give the expected message.

- [ ] **Step 1: Write the failing control test**

`src/data/earn/earn-check.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { checkEarnDesign } from './earn-check';
import { realDesign, realWorld } from './earn-world.test-util';

describe('the design checker on the real data', () => {
	it('finds no problem', () => {
		// The control. If this is red, the data or the checker changed; read the first problem.
		const { problems } = checkEarnDesign(realDesign(), realWorld());
		expect(problems).toEqual([]);
	}, 120_000);

	it('reports the numbers of the spec table', () => {
		// Catches: a checker that stops counting (stats of build.mjs: 45, 32, 17, 30, 12). The spec §3 rule 5 quotes them.
		const { stats } = checkEarnDesign(realDesign(), realWorld());
		expect(stats).toMatchObject({
			freeBlocks: 314, recipes: 322, primary: 314, alt: 8, research: 54, paidCards: 51, startRecipes: 10,
			achievements: 58, quests: 38,
			cardsWith3to5Kinds: 45, cardsWith3to5MinedKinds: 32, cardsWith3to5RawKinds: 17, cardsWithCraftedCost: 30, cardsWithBigStack: 12,
		});
		expect([...(stats?.freeRoots ?? [])].sort()).toEqual(['stone_cut', 'wood_strip', 'work_tools']);
		expect([...(stats?.neverGenerated ?? [])].sort()).toEqual(['deepslate_coal_ore', 'deepslate_emerald_ore', 'diamond_ore', 'redstone_ore']);
	}, 120_000);
});
```

- [ ] **Step 2: Add `realDesign` and `realWorld` to the test util**

Append to `src/data/earn/earn-world.test-util.ts`:

```ts
import { WORLDGEN_BLOCKS } from '../crafting.data';
import { isCoreCounted, isCraftedOnly } from '../../game/inventory';
import { EARN_BRANCHES } from './branches.data';
import { EARN_RECIPE_ROWS } from './recipes.earn.data';
import { EARN_RESEARCH_ROWS } from './research.earn.data';
import { EARN_ACHIEVEMENT_ROWS } from './achievements.earn.data';
import { EARN_QUEST_ROWS, EARN_GOAL_KINDS, EARN_BIRTH_KIT, EARN_OPEN_ORDER, EARN_STARTER_MAX_TIER, EARN_START_HAVE_OK, EARN_FIRST_HOUR_LOGS } from './quests.earn.data';
import { earnCountedNames } from './rule';
import type { EarnDesign, EarnWorldInput } from './earn-check';

/** A deep copy of the real data: a test may change it without touching the module constants. */
export function realDesign(): EarnDesign {
	return structuredClone({
		recipes: [...EARN_RECIPE_ROWS], research: [...EARN_RESEARCH_ROWS], branches: [...EARN_BRANCHES],
		achievements: [...EARN_ACHIEVEMENT_ROWS], quests: [...EARN_QUEST_ROWS],
		goalKinds: [...EARN_GOAL_KINDS], birthKit: { ...EARN_BIRTH_KIT }, openOrder: [...EARN_OPEN_ORDER], starterMaxTier: EARN_STARTER_MAX_TIER,
		startHaveOk: [...EARN_START_HAVE_OK], firstHourLogs: EARN_FIRST_HOUR_LOGS,
	}) as EarnDesign;
}

/** The catalog and worldgen facts the checker reads, from the real game. `rows` are the 380 earn-counted blocks. */
export function realWorld(): EarnWorldInput {
	return {
		rows: earnCountedNames().map((name) => ({ name, counted: isCoreCounted(name), crafted: isCraftedOnly(name) })),
		worldgen: WORLDGEN_BLOCKS,
		generated: generatedBlockNames(),
	};
}
```
(Move the new `import` lines to the top of the file with the others.)

- [ ] **Step 3: Run and see it fail**

Run: `rtk proxy npx vitest run src/data/earn/earn-check.test.ts --reporter=verbose --silent=false 2>&1 | tail -8`
Expected: FAIL (`./earn-check` does not exist).

- [ ] **Step 4: Write `earn-check.ts` (the full port, printed here)**

This is a transliteration of `docs/superpowers/specs/earn-blocks-draft/build.mjs` lines 1-308 (the problem checks and the quest checks; line 308 is the `PROBLEMS` exit). Differences from the old file, on purpose: no file reads, no `abund`, no `cost()`, no `design.json`; the field names are the game's (`anyOf`, `count`, `research`); `rows` has 380 entries (the old `free.json` had 381, with `treasure_block`). Every message string of a check that exists in the old file is identical to the old one (the mutant table matches on them). The port is slightly STRICTER on inputs: `byName` has 380 names (so `treasure_block` is rejected as an icon), the `variety` bound is 1..380, a node on the branch `build` is refused, and a `have` or `mined` goal with no `n` is reported. All of that is green on the real data. Seven checks are NEW (gate 2, second round: it invented faults that passed the old checker too): kit names must be blocks, a need count and an output count are at most 64, a `mined` or counter `n` is at most 1000000, a recipe has a known branch and a unique id, and a card, sticker or quest has a label and a line. Types come from `./types` and `../recipes.data`.

```ts
import type { Ingredient } from '../recipes.data';
import type { EarnAchievementRow, EarnBranchRow, EarnQuestRow, EarnRecipeRow, EarnResearchRow } from './types';

export type EarnDesign = {
	recipes: EarnRecipeRow[];
	research: EarnResearchRow[];
	branches: EarnBranchRow[];
	achievements: EarnAchievementRow[];
	quests: EarnQuestRow[];
	goalKinds: string[];
	birthKit: Record<string, number>;
	openOrder: string[];
	starterMaxTier: number;
	startHaveOk: string[];
	firstHourLogs: number;
};
/** The catalog and worldgen facts the checker reads. */
export type EarnWorldInput = {
	/** The 380 earn-counted blocks: `counted` is the old 66-block rule, `crafted` is CRAFTED_ONLY. */
	rows: { name: string; counted: boolean; crafted: boolean }[];
	/** WORLDGEN_BLOCKS */
	worldgen: readonly string[];
	/** What worldgen really writes. */
	generated: ReadonlySet<string>;
};
export type EarnCheckStats = {
	freeBlocks: number; recipes: number; primary: number; alt: number; research: number; paidCards: number; startRecipes: number;
	freeRoots: string[]; achievements: number; quests: number;
	cardsWith3to5Kinds: number; cardsWith3to5MinedKinds: number; cardsWith3to5RawKinds: number; cardsWithCraftedCost: number; cardsWithBigStack: number;
	neverGenerated: string[];
};

/** Free by design or already counted, and never given a recipe by this design. */
const KEEP = new Set(['tnt', 'big_tnt', 'mega_tnt', 'slime_pad', 'launch_pad', 'fireworks', 'tunnel_tnt', 'block_bomb', 'flatten_tnt', 'lake_tnt', 'treasure_block']);
// Listed as worldgen but never written, and nothing in this design needs them. They stay unobtainable and are hidden from the Block Book.
// PINNED: the four names are the whole list. If worldgen starts to write one, or stops writing another, this fails and a person decides.
const EXPECTED_NEVER = ['redstone_ore', 'diamond_ore', 'deepslate_coal_ore', 'deepslate_emerald_ore'];
const EXPECTED_ROOTS = ['stone_cut', 'work_tools', 'wood_strip'];
const EXPECTED_OPEN = ['stone', 'wood', 'work', 'garden', 'ice', 'metal'];
const STUDY = new Set(['crafting_table', 'furnace', 'loom', 'smithing_table']);
const TREASURE = 'treasure_block';
const AKINDS = ['pickaxe', 'branch', 'scholar', 'collect', 'variety', 'counter', 'made'];
const STATS = ['placed', 'mined', 'crafted'];
// The dye rows (colored terracotta, terracotta, red sand) loop through an OPTIONAL pigment only, and each batch eats the terracotta it makes: not a free copy.
const ALT_LOOP_OK = new Set(['terracotta', 'red_sand', ...['orange', 'yellow', 'white', 'red', 'brown', 'light_gray'].map((c) => `${c}_terracotta`)]);

/** A rule or goal as the checker reads it: a typo in `kind` must be reported, not crash, so the fields are loose here. */
type LooseRule = { kind: string; blocks?: (string | string[])[]; block?: string; branch?: string; n?: number | string; tier?: number; stat?: string };
type LooseGoal = { kind: string; any?: string[]; n?: number; block?: string; research?: string; tier?: number };

export function checkEarnDesign(d: EarnDesign, w: EarnWorldInput): { problems: string[]; stats: EarnCheckStats | null } {
	const problems: string[] = [];
	const bad = (m: string): void => { problems.push(m); };
	const isInt = (v: unknown): v is number => Number.isInteger(v);
	const byName = new Set(w.rows.map((r) => r.name));
	const GENERATED = w.generated;
	const neverGenerated = w.worldgen.filter((n) => !GENERATED.has(n));
	const RAW = new Set(w.worldgen.filter((n) => GENERATED.has(n)));
	if ([...neverGenerated].sort().join() !== [...EXPECTED_NEVER].sort().join()) bad(`worldgen never-written list changed: got ${neverGenerated.join(',') || '(none)'}, expected ${EXPECTED_NEVER.join(',')}`);

	const recipes = d.recipes;
	const nodes = d.research;
	const nodeById = new Map(nodes.map((n) => [n.id, n]));
	if (nodeById.size !== nodes.length) bad(`duplicate research ids: ${nodes.map((n) => n.id).filter((id, i, a) => a.indexOf(id) !== i).join(',')}`);
	const paidCards = nodes.filter((n) => n.needs.length > 0).length;
	const rootIds = nodes.filter((n) => n.needs.length === 0).map((n) => n.id);
	if ([...rootIds].sort().join() !== [...EXPECTED_ROOTS].sort().join()) bad(`free root cards changed: got ${rootIds.join(',')}, expected ${EXPECTED_ROOTS.join(',')} (the start kit, the gift and the first sticker depend on them)`);

	// ---- need lists: shape and size
	const checkNeeds = (who: string, needs: Ingredient[] | undefined, allowEmpty: boolean): void => {
		if (!Array.isArray(needs) || (!allowEmpty && needs.length === 0)) bad(`${who}: needs is empty (a free block for ever)`);
		for (const nd of needs ?? []) {
			if (!Array.isArray(nd.anyOf) || nd.anyOf.length === 0) bad(`${who}: a need has no names`);
			if (!isInt(nd.count) || nd.count < 1) bad(`${who}: need count ${nd.count} is not an integer >= 1`);
			if (isInt(nd.count) && nd.count > 64) bad(`${who}: need count ${nd.count} is above 64`);
			for (const a of nd.anyOf ?? []) {
				if (a === TREASURE) bad(`${who}: ${TREASURE} can never be an ingredient`);
				if (!byName.has(a)) bad(`${who}: ${a} is not a block`);
			}
		}
	};

	// ---- research graph: names, DAG, closure
	for (const n of nodes) {
		if (n.needs.length === 0 && n.requires.length) bad(`node ${n.id}: free (no cost) but has parents`);
		if (!d.branches.some((b) => b.id === n.branch)) bad(`node ${n.id}: bad branch`);
		if (!n.label || !n.line) bad(`node ${n.id}: empty label or line`);
		for (const r of n.requires) if (!nodeById.has(r)) bad(`node ${n.id}: unknown requires ${r}`);
		if (!byName.has(n.icon)) bad(`node ${n.id}: icon ${n.icon} is not a block`);
		checkNeeds(`node ${n.id}`, n.needs, true);
	}
	const closure = new Map<string, Set<string>>();
	const visiting = new Set<string>();
	function anc(id: string): Set<string> {
		const hit = closure.get(id);
		if (hit) return hit;
		if (visiting.has(id)) { bad(`research cycle at ${id}`); return new Set(); }
		visiting.add(id);
		const s = new Set<string>();
		for (const r of nodeById.get(id)?.requires ?? []) { s.add(r); for (const x of anc(r)) s.add(x); }
		visiting.delete(id);
		closure.set(id, s);
		return s;
	}
	nodes.forEach((n) => anc(n.id));

	// ---- recipes
	const recipesOf = new Map<string, EarnRecipeRow[]>();
	const recipeIds = new Set<string>();
	for (const r of recipes) {
		if (recipeIds.has(r.id)) bad(`recipe ${r.id}: duplicate id`);
		recipeIds.add(r.id);
		if (!d.branches.some((b) => b.id === r.branch)) bad(`recipe ${r.out}: bad branch ${r.branch}`);
		if (!byName.has(r.out)) bad(`recipe out ${r.out}: not a block`);
		if (r.out === TREASURE) bad(`recipe ${r.out}: ${TREASURE} is never crafted`);
		if (!isInt(r.count) || r.count < 1) bad(`recipe ${r.out}: output count ${r.count} is not an integer >= 1`);
		if (isInt(r.count) && r.count > 64) bad(`recipe ${r.out}: output count ${r.count} is above 64`);
		if (r.research && !nodeById.has(r.research)) bad(`recipe ${r.out}: unknown research ${r.research}`);
		checkNeeds(`recipe ${r.out}`, r.needs, false);
		if (RAW.has(r.out) && !r.alt) bad(`recipe ${r.out}: output is mined but the row is not marked alt`);
		const list = recipesOf.get(r.out) ?? [];
		list.push(r);
		recipesOf.set(r.out, list);
	}
	const free = w.rows.filter((b) => !b.counted && !b.crafted && !KEEP.has(b.name));
	const missing = free.filter((b) => !recipesOf.has(b.name)).map((b) => b.name);
	if (missing.length) bad(`no recipe for ${missing.length} free blocks: ${missing.join(', ')}`);
	for (const [out, rs] of recipesOf) if (rs.filter((x) => !x.alt).length > 1) bad(`${out}: more than one primary recipe`);
	const freeNames = new Set(free.map((b) => b.name));
	const extra = [...recipesOf.keys()].filter((o) => !freeNames.has(o) && !RAW.has(o));
	if (extra.length) bad(`recipes for blocks that are not free and not mined: ${extra.join(', ')}`);

	// ---- obtainable(name, allowed): mined, or a recipe whose research is in `allowed` and whose every ingredient has an obtainable option
	function makeObtainable(allowed: Set<string>): (name: string) => boolean {
		const memo = new Map<string, boolean>();
		const stack = new Set<string>();
		const can = (name: string): boolean => {
			if (RAW.has(name) || KEEP.has(name)) return true;
			const m = memo.get(name);
			if (m !== undefined) return m;
			if (stack.has(name)) return false;
			stack.add(name);
			let ok = false;
			for (const r of recipesOf.get(name) ?? []) {
				if (r.research && !allowed.has(r.research)) continue;
				if (r.needs.every((nd) => nd.anyOf.some(can))) { ok = true; break; }
			}
			stack.delete(name);
			memo.set(name, ok);
			return ok;
		};
		return can;
	}
	for (const r of recipes) {
		const allowed = new Set(r.research ? [r.research, ...anc(r.research)] : []);
		const can = makeObtainable(allowed);
		for (const nd of r.needs) if (!nd.anyOf.some(can)) bad(`recipe ${r.out} (${r.research}): ingredient ${nd.anyOf.join('|')} is not makeable from its own ancestors`);
	}
	for (const n of nodes) {
		const can = makeObtainable(new Set(anc(n.id)));
		for (const nd of n.needs) if (!nd.anyOf.some(can)) bad(`node ${n.id}: cost ${nd.anyOf.join('|')} is not makeable from its ancestors`);
	}
	const unlocks = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
	for (const r of recipes) if (!r.alt && r.research && unlocks.has(r.research)) unlocks.get(r.research)!.push(r.out);
	for (const [id, u] of unlocks) if (u.length === 0) bad(`node ${id}: unlocks no recipe`);

	// ---- recipe DAG over main rows (a mined name is a leaf)
	const crafted = new Set(recipes.filter((r) => !RAW.has(r.out)).map((r) => r.out));
	const color = new Map<string, number>();
	function dfs(name: string, path: string[]): void {
		if (color.get(name) === 2) return;
		if (color.get(name) === 1) { bad(`recipe cycle: ${[...path, name].join(' > ')}`); return; }
		color.set(name, 1);
		for (const r of (recipesOf.get(name) ?? []).filter((x) => !x.alt))
			for (const nd of r.needs) for (const a of nd.anyOf) if (crafted.has(a) && !RAW.has(a)) dfs(a, [...path, name]);
		color.set(name, 2);
	}
	for (const o of crafted) dfs(o, []);

	// ---- backup rows: a backup recipe for a MINED block must not need that block back (a free copy loop, such as stone > cobblestone > stone).
	// mayAnc(name) = mined names that making `name` COULD use through ANY option of any need.
	const mayMemo = new Map<string, Set<string>>();
	function mayAnc(name: string, guard = new Set<string>()): Set<string> {
		if (RAW.has(name)) return new Set([name]);
		const hit = mayMemo.get(name);
		if (hit) return hit;
		if (guard.has(name)) return new Set();
		guard.add(name);
		const s = new Set<string>();
		for (const r of (recipesOf.get(name) ?? []).filter((x) => !x.alt)) for (const nd of r.needs) for (const a of nd.anyOf) mayAnc(a, guard).forEach((y) => s.add(y));
		guard.delete(name);
		mayMemo.set(name, s);
		return s;
	}
	// reqAnc(name) = mined names that making `name` REQUIRES (for an any-of need: only what every option requires).
	const reqMemo = new Map<string, Set<string>>();
	function reqAnc(name: string, guard = new Set<string>()): Set<string> {
		if (RAW.has(name)) return new Set([name]);
		const hit = reqMemo.get(name);
		if (hit) return hit;
		if (guard.has(name)) return new Set();
		guard.add(name);
		const mains = (recipesOf.get(name) ?? []).filter((x) => !x.alt);
		let best: Set<string> | null = null;
		for (const r of mains) {
			const s = new Set<string>();
			for (const nd of r.needs) {
				if (nd.anyOf.length === 0) continue;
				const sets = nd.anyOf.map((a) => reqAnc(a, guard));
				const inter = sets.reduce((acc, x) => new Set([...acc].filter((y) => x.has(y))));
				inter.forEach((y) => s.add(y));
			}
			best = best ? new Set<string>([...(best as Set<string>)].filter((y: string) => s.has(y))) : s;
		}
		guard.delete(name);
		const res = best ?? new Set<string>();
		reqMemo.set(name, res);
		return res;
	}
	for (const r of recipes.filter((x) => x.alt))
		for (const nd of r.needs) for (const a of nd.anyOf) {
			if (reqAnc(a).has(r.out)) bad(`backup recipe for ${r.out} can use ${a}, which needs ${r.out} (a free copy loop)`);
			else if (!ALT_LOOP_OK.has(r.out) && mayAnc(a).has(r.out)) bad(`backup recipe for ${r.out} can use ${a}, which can come from ${r.out} through an any-of step (a free copy loop)`);
		}

	// ---- achievements
	const achievements = d.achievements;
	const aIds = new Set<string>();
	const canAny = makeObtainable(new Set(nodes.map((n) => n.id))); // with every card learned
	const obtainable = (b: string): boolean => RAW.has(b) || KEEP.has(b) || canAny(b);
	for (const a of achievements) {
		if (aIds.has(a.id)) bad(`achievement ${a.id}: duplicate id`);
		aIds.add(a.id);
		if (!byName.has(a.icon)) bad(`achievement ${a.id}: icon ${a.icon} is not a block`);
		if (!a.label || !a.line) bad(`achievement ${a.id}: empty label or line`);
		const r = a.rule as unknown as LooseRule;
		if (!AKINDS.includes(r.kind)) { bad(`achievement ${a.id}: unknown rule kind ${r.kind}`); continue; }
		if (r.kind === 'collect') {
			if (!Array.isArray(r.blocks) || r.blocks.length === 0) bad(`achievement ${a.id}: collect has no blocks`);
			for (const entry of r.blocks ?? []) {
				const group = Array.isArray(entry) ? entry : [entry];
				for (const b of group) {
					if (b === TREASURE) bad(`achievement ${a.id}: ${TREASURE} cannot be collected`);
					if (!byName.has(b)) bad(`achievement ${a.id}: ${b} is not a block`);
				}
				if (!group.some(obtainable)) bad(`achievement ${a.id}: none of ${group.join('|')} can be had (not written by worldgen, no recipe)`);
			}
		}
		if (/^(Make|Bake) /.test(a.line) && r.kind !== 'made') bad(`achievement ${a.id}: its line says "${a.line}" but its rule is ${r.kind}, not made (a mined or gifted block would earn it)`);
		if (r.kind === 'made') {
			if (!byName.has(r.block ?? '')) bad(`achievement ${a.id}: ${r.block} is not a block`);
			else if (RAW.has(r.block!) || !recipesOf.has(r.block!)) bad(`achievement ${a.id}: made ${r.block}, but it is not crafted`);
		}
		if (r.kind === 'branch' && !nodes.some((n) => n.branch === r.branch)) bad(`achievement ${a.id}: branch ${r.branch} has no cards`);
		if (r.kind === 'variety' && (!isInt(r.n) || r.n < 1 || r.n > w.rows.length)) bad(`achievement ${a.id}: variety ${r.n} is not in 1..${w.rows.length}`);
		if (r.kind === 'pickaxe' && !(isInt(r.tier) && r.tier >= 1 && r.tier <= 7)) bad(`achievement ${a.id}: pickaxe tier ${r.tier} is not in 1..7`);
		if (r.kind === 'scholar' && !(r.n === 'all' || (isInt(r.n) && r.n >= 1 && r.n <= paidCards))) bad(`achievement ${a.id}: scholar n ${r.n} is not in 1..${paidCards} or 'all'`);
		if (r.kind === 'counter' && !(STATS.includes(r.stat ?? '') && isInt(r.n) && r.n >= 1)) bad(`achievement ${a.id}: counter ${r.stat} ${r.n} is not valid`);
		if (r.kind === 'counter' && isInt(r.n) && r.n > 1000000) bad(`achievement ${a.id}: counter ${r.stat} ${r.n} is above 1000000`);
	}

	// ---- quests
	const quests = d.quests;
	const qById = new Map(quests.map((q) => [q.id, q]));
	const roots = new Set(rootIds);
	const startHaveOk = new Set(d.startHaveOk);
	const qIds = new Set<string>();
	for (const q of quests) {
		if (qIds.has(q.id)) bad(`quest ${q.id}: duplicate id`);
		qIds.add(q.id);
		if (!byName.has(q.icon)) bad(`quest ${q.id}: icon ${q.icon} is not a block`);
		if (!q.label || !q.line) bad(`quest ${q.id}: empty label or line`);
		if (!Array.isArray(q.goal) || q.goal.length === 0) bad(`quest ${q.id}: no goal`);
		for (const a of q.after) if (!qById.has(a)) bad(`quest ${q.id}: unknown after ${a}`);
	}
	// Releases: R1 quests use only state the game already saves; made/mined need the R2 counters. An R1 quest never waits for an R2 quest (the board would stall).
	for (const q of quests) {
		if (!['R1', 'R2'].includes(q.release)) bad(`quest ${q.id}: release ${q.release} is not R1 or R2`);
		const needsCounter = q.goal.some((g) => g.kind === 'made' || g.kind === 'mined');
		if (needsCounter && q.release !== 'R2') bad(`quest ${q.id}: uses a counter goal but is tagged ${q.release}, not R2`);
		if (q.release === 'R1') for (const a of q.after) if (qById.get(a)?.release === 'R2') bad(`quest ${q.id}: is R1 but waits for the R2 quest ${a} (the board would stall in R1)`);
	}
	for (const k of Object.keys(d.birthKit)) if (!byName.has(k)) bad(`start kit names ${k}, which is not a block`);
	if (!((d.birthKit.oak_log ?? 0) >= d.firstHourLogs)) bad(`start kit holds ${d.birthKit.oak_log ?? 0} oak logs but the first hour needs ${d.firstHourLogs}`);
	for (const q of quests.filter((x) => x.group === 'start')) for (const g of q.goal as LooseGoal[]) if (g.kind === 'have') for (const a of g.any ?? []) if (!startHaveOk.has(a)) bad(`quest ${q.id}: first-hour goal names ${a}, which a new player cannot reach`);
	// A quest must not be done at birth. Birth = the kit in the inventory, the three free roots learned, no pickaxe, empty counters.
	for (const q of quests) for (const g of q.goal as LooseGoal[]) {
		if (g.kind === 'have' && (g.any ?? []).reduce((sum, a) => sum + (d.birthKit[a] ?? 0), 0) >= (g.n ?? 0)) bad(`quest ${q.id}: already true at birth (the start kit holds ${(g.any ?? []).join('|')}; an any-of goal adds the counts)`);
		if (g.kind === 'learn' && roots.has(g.research ?? '')) bad(`quest ${q.id}: learn ${g.research}, a free root card (already learned at birth)`);
		if (g.kind === 'mined' && (g.n ?? 0) < 1) bad(`quest ${q.id}: mined n ${g.n}`);
		if (g.kind === 'pickaxe' && q.group === 'start' && (g.tier ?? 0) > d.starterMaxTier) bad(`quest ${q.id}: first-hour pickaxe tier ${g.tier} is above ${d.starterMaxTier} (needs ore a new player cannot reach)`);
	}
	for (const q of quests) if (q.card !== undefined) {
		const learnGoals = (q.goal as LooseGoal[]).filter((g) => g.kind === 'learn').map((g) => g.research);
		if (learnGoals.length !== 1 || learnGoals[0] !== q.card) bad(`quest ${q.id}: card ${q.card} does not match its learn goal ${learnGoals.join(',')}`);
	}
	if (d.openOrder.join() !== EXPECTED_OPEN.join()) bad(`OPEN_ORDER changed: got ${d.openOrder.join(',')}, expected ${EXPECTED_OPEN.join(',')} (the first one is pinned for a new player)`);
	// the board opens in OPEN_ORDER: each chain must exist, start after the first hour, and the first one must be pinnable at once
	for (const c of d.openOrder) if (!quests.some((q) => q.group === c)) bad(`OPEN_ORDER: no chain called ${c}`);
	const firstOpen = quests.find((q) => q.group === d.openOrder[0] && q.card);
	if (!firstOpen || !firstOpen.after.includes('ob_glass')) bad(`OPEN_ORDER: the first chain (${d.openOrder[0]}) does not start right after the first hour`);
	const qColor = new Map<string, number>();
	const dfsq = (id: string, p: string[]): void => {
		if (qColor.get(id) === 2) return;
		if (qColor.get(id) === 1) { bad(`quest cycle: ${[...p, id].join(' > ')}`); return; }
		qColor.set(id, 1);
		for (const a of qById.get(id)?.after ?? []) if (qById.has(a)) dfsq(a, [...p, id]);
		qColor.set(id, 2);
	};
	quests.forEach((q) => dfsq(q.id, []));
	// research known BEFORE a quest = roots + every `learn` goal on the quests it comes after (and their ancestors). Its own goal does not count.
	const qLearned = (q: EarnQuestRow): Set<string> => {
		const s = new Set(roots);
		const seen = new Set<string>();
		const walk = (x: EarnQuestRow | undefined): void => {
			if (!x || seen.has(x.id)) return;
			seen.add(x.id);
			for (const g of x.goal as LooseGoal[]) if (g.kind === 'learn') { s.add(g.research ?? ''); anc(g.research ?? '').forEach((c) => s.add(c)); }
			x.after.forEach((a) => walk(qById.get(a)));
		};
		q.after.forEach((a) => walk(qById.get(a)));
		return s;
	};
	for (const q of quests) {
		const learned = qLearned(q);
		const can = makeObtainable(new Set(learned));
		for (const g of q.goal as LooseGoal[]) {
			if (!d.goalKinds.includes(g.kind)) { bad(`quest ${q.id}: unknown goal kind ${g.kind}`); continue; }
			if (g.kind === 'have') {
				if (!isInt(g.n) || g.n < 1 || g.n > 100) bad(`quest ${q.id}: have n ${g.n} is not in 1..100`);
				for (const a of g.any ?? []) {
					if (a === TREASURE) bad(`quest ${q.id}: ${TREASURE} cannot be a goal`);
					if (!byName.has(a)) bad(`quest ${q.id}: ${a} is not a block`);
				}
				if (!(g.any ?? []).some(can)) bad(`quest ${q.id}: ${(g.any ?? []).join('|')} is not makeable with the research learned before it`);
			}
			if (g.kind === 'made') {
				if (!byName.has(g.block ?? '')) bad(`quest ${q.id}: ${g.block} is not a block`);
				else if (RAW.has(g.block!) || !recipesOf.has(g.block!)) bad(`quest ${q.id}: made ${g.block}, but it is not crafted`);
				else if (!can(g.block!)) bad(`quest ${q.id}: ${g.block} is not makeable with the research learned before it`);
			}
			if (g.kind === 'learn') {
				if (!nodeById.has(g.research ?? '')) bad(`quest ${q.id}: unknown research ${g.research}`);
				else {
					const need = [...anc(g.research!)].filter((x) => !learned.has(x));
					if (need.length) bad(`quest ${q.id}: learn ${g.research} but its parents are not learned before it: ${need.join(',')}`);
				}
			}
			if (g.kind === 'pickaxe' && !(isInt(g.tier) && g.tier >= 1 && g.tier <= 7)) bad(`quest ${q.id}: pickaxe tier ${g.tier} is not in 1..7`);
			if (g.kind === 'mined' && !(isInt(g.n) && g.n >= 1)) bad(`quest ${q.id}: mined n ${g.n} is not valid`);
			if (g.kind === 'mined' && isInt(g.n) && g.n > 1000000) bad(`quest ${q.id}: mined n ${g.n} is above 1000000`);
		}
	}

	if (problems.length) return { problems, stats: null };

	// ---- stats (the numbers of spec §3). The old file also priced every recipe; that is not a check and is not ported.
	const kinds = (n: EarnResearchRow): number => new Set(n.needs.map((x) => x.anyOf.join('|'))).size;
	const stats: EarnCheckStats = {
		freeBlocks: free.length,
		recipes: recipes.length,
		primary: recipes.filter((r) => !r.alt).length,
		alt: recipes.filter((r) => r.alt).length,
		research: nodes.length,
		paidCards,
		startRecipes: recipes.filter((r) => !r.research).length,
		freeRoots: rootIds,
		achievements: achievements.length,
		quests: quests.length,
		cardsWith3to5Kinds: nodes.filter((n) => n.needs.length && kinds(n) >= 3 && kinds(n) <= 5).length,
		cardsWithCraftedCost: nodes.filter((n) => n.needs.some((x) => x.anyOf.every((a) => !RAW.has(a) && !STUDY.has(a)))).length,
		cardsWith3to5RawKinds: nodes.filter((n) => {
			const k = new Set(n.needs.filter((x) => x.anyOf.some((a) => RAW.has(a))).map((x) => x.anyOf.join('|'))).size;
			return n.needs.length && k >= 3 && k <= 5;
		}).length,
		cardsWith3to5MinedKinds: nodes.filter((n) => {
			const k = new Set(n.needs.filter((x) => !x.anyOf.every((a) => STUDY.has(a))).map((x) => x.anyOf.join('|'))).size;
			return n.needs.length && k >= 3 && k <= 5;
		}).length,
		cardsWithBigStack: nodes.filter((n) => n.needs.some((x) => x.count >= 16)).length,
		neverGenerated,
	};
	return { problems, stats };
}
```

Port checks (run them; they are the instrument for this file):
1. `npm run typecheck` is clean for `earn-check.ts`.
2. The control test (Step 5) is green and every key of `EarnCheckStats` equals the same key in `$B/build-stats.txt` (Task 4 Step 1). The old file has six keys that are not ported (`achievementsNeedNewState`, `maxDepth`, `heavyScarce`, `startPlusRoots`, `rawMedian`, `rawMax`); `startPlusRoots` (27) is pinned in `earn.data.test.ts`.
3. Compare messages: `grep -o '`[a-z ]*[^`]*`' earn-check.ts` is not needed; instead run the mutant table (Step 7). A message that differs from `build.mjs` goes red there.
4. The old checker and the port must agree on the REAL data AND on the 50 mutants. Gate 2 already proved that the 50 edits apply to the real data and give the expected messages in the OLD checker (50 of 50, no `TypeError`): a difference now is a port defect.

- [ ] **Step 5: Run the control**

Run: `rtk proxy npx vitest run src/data/earn/earn-check.test.ts --reporter=verbose --silent=false 2>&1 | tail -15`
Expected: PASS. If `finds no problem` is red, compare the first problem with the old checker: run `env -u REPO_ROOT NO_WRITE=1 node docs/superpowers/specs/earn-blocks-draft/build.mjs | tail -3`. If the OLD checker is valid and the TS port is red, the port has a defect: fix the port. If the stats differ from `baseline/build-stats.txt`, the port has a defect.

- [ ] **Step 6: Write the mutant table**

Create `src/data/earn/earn-check.mutants.ts`. Each mutant breaks a COPY of the design (and sometimes the world input) in one way. The checker must return a problem that contains `expect`.

```ts
import type { EarnDesign, EarnWorldInput } from './earn-check';
import type { EarnAchievementRow, EarnQuestRow, EarnRecipeRow, EarnResearchRow } from './types';

type Ingredient = { anyOf: string[]; count: number };
export type Mutant = { name: string; expect: string; edit: (d: EarnDesign, w: EarnWorldInput) => void };

const one = (b: string, count: number): Ingredient => ({ anyOf: [b], count });
const any = (list: string[], count: number): Ingredient => ({ anyOf: list, count });
const CT = one('crafting_table', 1);
const have = (anyNames: string[], n: number) => ({ kind: 'have' as const, any: anyNames, n });

const rec = (d: EarnDesign, out: string): EarnRecipeRow => d.recipes.find((r) => r.out === out && !r.alt)!;
const node = (d: EarnDesign, id: string): EarnResearchRow => d.research.find((n) => n.id === id)!;
const quest = (d: EarnDesign, id: string): EarnQuestRow => d.quests.find((q) => q.id === id)!;
const ach = (d: EarnDesign, f: (a: EarnAchievementRow) => boolean): EarnAchievementRow => d.achievements.find(f)!;
const row = (out: string, count: number, needs: Ingredient[], research: string | null, alt = false): EarnRecipeRow => ({ id: `zz_${out}_${d_count++}`, out, count, needs, research, branch: 'stone', ...(alt ? { alt: true as const } : {}) });
let d_count = 0;

export const MUTANTS: Mutant[] = [
	{ name: 'recipe output count 0', expect: 'output count', edit: (d) => { rec(d, 'lamp').count = 0; } },
	{ name: 'ingredient count 0', expect: 'need count 0', edit: (d) => { rec(d, 'stone_bricks').needs[0].count = 0; } },
	{ name: 'recipe with no needs (free block)', expect: 'needs is empty', edit: (d) => { rec(d, 'crafting_table').needs = []; } },
	{ name: 'treasure block as ingredient', expect: 'can never be an ingredient', edit: (d) => { rec(d, 'lamp').needs[1] = one('treasure_block', 1); } },
	{ name: 'backup recipe makes a stone loop', expect: 'free copy loop', edit: (d) => { d.recipes.push(row('stone', 2, [one('cobblestone', 1)], null, true)); } },
	{ name: 'missing recipe', expect: 'no recipe for', edit: (d) => { d.recipes = d.recipes.filter((r) => r.out !== 'lodestone'); } },
	{ name: 'two main recipes for one block', expect: 'more than one primary', edit: (d) => { d.recipes.push(row('cobblestone', 3, [one('stone', 1)], null)); } },
	{ name: 'ingredient is a retired block', expect: 'is not a block', edit: (d) => { rec(d, 'bricks').needs[0] = one('retired_5', 4); } },
	{ name: 'recipe cycle', expect: 'recipe cycle', edit: (d) => { rec(d, 'quartz_block').needs = [one('quartz_bricks', 1)]; } },
	{ name: 'study block needs a later research (loom needs wool)', expect: 'is not makeable from its', edit: (d) => { rec(d, 'loom').needs[1] = one('white_wool', 2); } },
	{ name: 'unknown research id on a recipe', expect: 'unknown research', edit: (d) => { d.recipes.find((r) => r.research === 'ocean_dead')!.research = 'ocean_deadx'; } },
	{ name: 'research cost count 0', expect: 'need count 0', edit: (d) => { node(d, 'stone_polish').needs.find((n) => n.anyOf[0] === 'granite')!.count = 0; } },
	{ name: 'research that unlocks nothing', expect: 'unlocks no recipe', edit: (d) => { d.research.unshift({ id: 'zz_test', label: 'Zz', branch: 'wood', requires: ['wood_strip'], needs: [CT], icon: 'oak_log', line: 'x' }); } },
	{ name: 'research cycle', expect: 'research cycle', edit: (d) => { const n = node(d, 'wood_strip'); n.requires = ['wood_bark']; n.needs = [CT]; } },
	{ name: 'research cost from a later card', expect: 'is not makeable from its ancestors', edit: (d) => { node(d, 'stone_kiln').needs[2] = one('obsidian', 1); } },
	{ name: 'sticker for plain diamond only', expect: 'can be had', edit: (d) => { ach(d, (a) => a.line === 'Mine your first diamond.').rule = { kind: 'collect', blocks: ['diamond_ore'] }; } },
	{ name: 'sticker rule kind typo', expect: 'unknown rule kind', edit: (d) => { (ach(d, (a) => a.rule.kind === 'pickaxe').rule as { kind: string }).kind = 'pickax'; } },
	{ name: 'pickaxe tier 9', expect: 'pickaxe tier 9', edit: (d) => { (ach(d, (a) => a.rule.kind === 'pickaxe').rule as { tier: number }).tier = 9; } },
	{ name: 'scholar n too big', expect: 'scholar n 99', edit: (d) => { (ach(d, (a) => a.rule.kind === 'scholar' && a.rule.n === 25).rule as { n: number }).n = 99; } },
	{ name: 'counter stat typo', expect: 'counter placd', edit: (d) => { (ach(d, (a) => a.rule.kind === 'counter' && a.rule.stat === 'placed').rule as { stat: string }).stat = 'placd'; } },
	{ name: 'variety larger than the catalog', expect: 'variety 4000', edit: (d) => { (ach(d, (a) => a.rule.kind === 'variety' && a.rule.n === 300).rule as { n: number }).n = 4000; } },
	{ name: 'quest have n 0', expect: 'have n 0', edit: (d) => { (quest(d, 'ob_bench').goal[0] as { n: number }).n = 0; } },
	{ name: 'quest after an unknown id', expect: 'unknown after', edit: (d) => { quest(d, 'wood_wood_graft_learn').after = ['ob_glassx']; } },
	{ name: 'quest cycle', expect: 'quest cycle', edit: (d) => { quest(d, 'ob_dig').after = ['ob_glass']; } },
	{ name: 'chain starts before its research is learned', expect: 'are not learned before it', edit: (d) => { quest(d, 'nether_nether_forge_learn').after = ['ob_glass']; } },
	{ name: 'make quest for a mined block', expect: 'is not crafted', edit: (d) => { (quest(d, 'wood_make').goal[0] as { block: string }).block = 'stone'; } },
	{ name: 'color chain stops before Color Mixing', expect: 'is not makeable with the research', edit: (d) => { d.quests = d.quests.filter((q) => q.id !== 'color_color_mix_learn'); quest(d, 'color_make').after = ['color_color_weave_learn']; } },
	{ name: 'quest goal kind typo', expect: 'unknown goal kind', edit: (d) => { (quest(d, 'wood_make').goal[0] as { kind: string }).kind = 'mdae'; } },
	// ---- added after the second review
	{ name: 'backup recipe loops through an any-of need', expect: 'free copy loop', edit: (d) => { d.recipes.push(row('stone', 2, [any(['cobblestone', 'cobbled_deepslate'], 1)], null, true)); } },
	{ name: 'first-hour quest needs pickaxe tier 7', expect: 'first-hour pickaxe tier', edit: (d) => { (quest(d, 'ob_stone_pick').goal[0] as { tier: number }).tier = 7; } },
	{ name: 'worldgen starts to write plain redstone ore (pinned list drifts)', expect: 'never-written list changed', edit: (_d, w) => { (w.generated as Set<string>).add('redstone_ore'); } },
	{ name: 'a fourth free root card', expect: 'free root cards changed', edit: (d) => { const n = node(d, 'ice_work'); n.requires = []; n.needs = []; } },
	{ name: 'a quest already true at birth (start kit holds 16 logs)', expect: 'already true at birth', edit: (d) => { quest(d, 'ob_bench').goal = [have(['oak_log'], 8)]; } },
	{ name: 'a learn quest for a free root card', expect: 'free root card', edit: (d) => {
		d.quests.push({ id: 'stone_stone_cut_learn', label: 'Learn Stone Cutting', icon: 'stone_bricks', group: 'stone', after: ['ob_glass'], goal: [{ kind: 'learn', research: 'stone_cut' }], card: 'stone_cut', line: 'x', release: 'R1' });
		quest(d, 'stone_stone_polish_learn').after = ['stone_stone_cut_learn'];
	} },
	{ name: 'a quest card that does not match its learn goal', expect: 'does not match its learn goal', edit: (d) => { quest(d, 'wood_wood_graft_learn').card = 'stone_cut'; } },
	{ name: 'a paid card that unlocks only a backup recipe', expect: 'unlocks no recipe', edit: (d) => {
		d.research.unshift({ id: 'zz_alt', label: 'Zz', branch: 'wood', requires: ['wood_strip'], needs: [CT], icon: 'oak_log', line: 'x' });
		d.recipes.push(row('gravel', 2, [one('sand', 1)], 'zz_alt', true));
	} },
	{ name: 'a made sticker for a mined block', expect: 'is not crafted', edit: (d) => { (ach(d, (a) => a.rule.kind === 'made' && a.rule.block === 'glass').rule as { block: string }).block = 'stone'; } },
	{ name: 'a sticker group of two never-written names', expect: 'can be had', edit: (d) => { ach(d, (a) => a.line === 'Mine your first diamond.').rule = { kind: 'collect', blocks: [['diamond_ore', 'redstone_ore']] }; } },
	{ name: 'the board opens a chain that does not exist', expect: 'no chain called ghost', edit: (d) => { d.openOrder = ['ghost', ...d.openOrder]; } },
	// ---- added after the third check
	{ name: 'an R1 quest waits for an R2 make quest (the board stalls)', expect: 'would stall in R1', edit: (d) => { quest(d, 'color_color_weave_learn').after = ['work_make']; } },
	{ name: 'the start kit shrinks to 8 logs', expect: 'start kit holds', edit: (d) => { d.birthKit.oak_log = 8; } },
	{ name: 'an any-of goal the kit meets only as a sum', expect: 'already true at birth', edit: (d) => { quest(d, 'ob_planks').goal = [have(['oak_log', 'coal_ore'], 18)]; } },
	{ name: 'a first-hour sticker goes back to a held key', expect: 'not made', edit: (d) => { ach(d, (a) => a.rule.kind === 'made' && a.rule.block === 'glass').rule = { kind: 'collect', blocks: ['glass'] }; } },
	{ name: 'a make quest is tagged R1', expect: 'uses a counter goal but is tagged', edit: (d) => { quest(d, 'wood_make').release = 'R1'; } },
	{ name: 'the board opens Wood before Stone', expect: 'OPEN_ORDER changed', edit: (d) => { d.openOrder = ['wood', 'stone', ...d.openOrder.slice(2)]; } },
	{ name: 'the board drops the Metal chain', expect: 'OPEN_ORDER changed', edit: (d) => { d.openOrder = d.openOrder.filter((c) => c !== 'metal'); } },
	{ name: 'the board lists a chain twice', expect: 'OPEN_ORDER changed', edit: (d) => { d.openOrder = [...d.openOrder.slice(0, -1), 'ice', 'metal']; } },
	{ name: 'two research cards with one id', expect: 'duplicate research ids', edit: (d) => { d.research.unshift({ id: 'stone_cut', label: 'Dup', branch: 'stone', requires: [], needs: [], icon: 'stone', line: 'x' }); } },
	{ name: 'a backup loop through an any-of in a middle step', expect: 'any-of step', edit: (d) => { rec(d, 'cobblestone').needs = [any(['stone', 'deepslate'], 1)]; d.recipes.push(row('stone', 2, [one('cobblestone', 1)], null, true)); } },
	{ name: 'a first-hour goal for a deep ore', expect: 'cannot reach', edit: (d) => { quest(d, 'ob_dig').goal = [have(['deepslate_diamond_ore'], 10)]; } },
	// ---- added at the second gate of the plan: faults that passed the old checker too
	{ name: 'a typo in the start kit (a name that is not a block)', expect: 'start kit names', edit: (d) => { delete d.birthKit.coal_ore; d.birthKit.coal_orr = 2; } },
	{ name: 'a research need of 9999', expect: 'is above 64', edit: (d) => { node(d, 'stone_polish').needs[1].count = 9999; } },
	{ name: 'a recipe output of 65', expect: 'output count 65 is above 64', edit: (d) => { rec(d, 'lamp').count = 65; } },
	{ name: 'a mined goal of a billion', expect: 'is above 1000000', edit: (d) => { (quest(d, 'big_dig').goal[0] as { n: number }).n = 1e9; } },
	{ name: 'a recipe on a branch that does not exist', expect: 'bad branch nowhere', edit: (d) => { rec(d, 'lamp').branch = 'nowhere'; } },
	{ name: 'two recipes with one id', expect: 'duplicate id', edit: (d) => { rec(d, 'lamp').id = rec(d, 'glass').id; } },
	{ name: 'a research card with no label', expect: 'empty label or line', edit: (d) => { node(d, 'stone_polish').label = ''; } },
];
```
Notes for the executor:
- `d_count` is declared after `row`, which is fine at run time (`let` is read when `row` runs, after the module loads). If your linter objects, move `let d_count = 0;` above `row`.
- If a mutant's `find(...)` returns `undefined` (an id or predicate does not exist in the real data), the TypeScript non-null assertion hides it and the test dies with a TypeError. Step 7 catches that: every mutant must FAIL WITH ITS MESSAGE, not with a TypeError. Fix the accessor, never weaken the mutant.
- Mutant 31 changes the world input, not the design.
- Mutants 11, 16 and 32 use ids from the generated data. Open `quests.earn.data.ts` and `achievements.earn.data.ts` to confirm them (`wood_wood_graft_learn`, `work_make`, `color_color_mix_learn`, `ob_stone_pick`, and the sticker lines).

`src/data/earn/earn-check.mutants.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { checkEarnDesign } from './earn-check';
import { MUTANTS } from './earn-check.mutants';
import { realDesign, realWorld, generatedBlockNames } from './earn-world.test-util';

describe('the design checker catches 57 seeded faults', () => {
	it('has 57 mutants with distinct names', () => {
		// Catches: a mutant deleted to make a run green. 50 come from the design source (mutants.mjs); 7 were added at the second gate of the plan.
		expect(MUTANTS.length).toBe(57);
		expect(new Set(MUTANTS.map((m) => m.name)).size).toBe(57);
	});

	for (const m of MUTANTS) {
		it(`catches: ${m.name}`, () => {
			const d = realDesign();
			const w = { ...realWorld(), generated: new Set(generatedBlockNames()) }; // a copy: one mutant may change it
			m.edit(d, w);
			const { problems } = checkEarnDesign(d, w);
			expect(problems.length, 'the checker found nothing').toBeGreaterThan(0);
			expect(problems.some((p) => p.includes(m.expect)), `expected "${m.expect}", got: ${problems.slice(0, 3).join(' | ')}`).toBe(true);
		}, 120_000);
	}
});
```

- [ ] **Step 7: Run the mutants**

Run: `rtk proxy npx vitest run src/data/earn/earn-check.mutants.test.ts --reporter=verbose --silent=false 2>&1 | tail -70`
Expected: 58 tests PASS (57 mutants and the count test). For each FAIL: read the message. A `TypeError` means a wrong accessor (fix it). "the checker found nothing" or a wrong message means a real hole in the port (fix the port). Never change `expect` to make a mutant pass, unless the old checker (`build.mjs`) prints a different message for the same fault: then match the old message.

- [ ] **Step 8: Invent five NEW faults and prove they are caught (the lesson of rounds 1 to 3)**

Each round of review found holes in the newest checks. Do the same here, once, by hand. Break the REAL data in five ways that are not in the table. Suggested: (1) a recipe whose `research` is a card of a different branch that is learned AFTER it (order); (2) an achievement with an empty `blocks` list; (3) a quest whose `goal` is `[]`; (4) a `have` goal with `n: 101`; (5) a recipe output that is a pack block (`probe_shooter`). For each: run the checker and record whether it fails and with what message. A fault that passes is a hole: fix the checker, add the fault to `MUTANTS`, and raise the count test to the new number. Write the five results in the commit body.

- [ ] **Step 9: Commit**

```bash
test "$(git branch --show-current)" = earn-blocks || { echo WRONG BRANCH; exit 1; }
git add src/data/earn/earn-check.ts src/data/earn/earn-world.test-util.ts src/data/earn/earn-check.test.ts src/data/earn/earn-check.mutants.ts src/data/earn/earn-check.mutants.test.ts
git commit -m "test(earn): the design checker as unit tests, with 50 seeded faults

The checker is a port of build.mjs. Each seeded fault must fail with its message.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

## Task 7: Research lookup, id namespace, flag-inert proof

**Files:**
- Modify: `src/game/research.ts` (lines 1-3, 19-36, 49-50), `src/mods/check.ts` (line 69 and its imports)
- Test: `src/game/research.earn.test.ts` (new), `src/data/earn/ids.test.ts` (new)

**Interfaces:**
- Consumes: `EARN_RESEARCH`, `EARN_RESEARCH_IDS`, `EARN_RECIPES`, `EARN_RESEARCH_RECIPES` (Task 4), `earnTab` (Task 4).
- Produces: `researchDef(id)` returns `{ def, pack, branch? }` for an earn card; `researchTabOf(found)` returns `earn:<branch>` for it; `CORE_RESEARCH_IDS` includes the 54 earn ids.

- [ ] **Step 1: Write the failing tests**

`src/game/research.earn.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { CORE_RESEARCH_IDS, learnedToast, ownsPackResearch, researchDef, researchLabel, researchTabOf } from './research';
import { EARN_RESEARCH } from '../data/earn/earn-research';
import { ACTIVE_PACKS } from '../mods/registry';
import { BUILD_TAB } from '../data/research.data';
import { earnTab } from '../data/earn/branches.data';

describe('research lookup knows the earn cards (spec §3, test 8a)', () => {
	it('researchDef finds an earn card, with its branch', () => {
		// Catches: researchDef searching CORE_RESEARCH and the packs only (the toast would read "You learned stone_polish!").
		const found = researchDef('stone_polish');
		expect(found?.def.label).toBe('Shiny Stone');
		expect(found?.pack).toBeNull();
		expect(found?.branch).toBe('stone');
	});

	it('researchTabOf gives the branch tab for an earn card, the Build tab for a shape card', () => {
		expect(researchTabOf(researchDef('stone_polish')!)).toBe(earnTab('stone'));
		expect(researchTabOf(researchDef('shape_2x4')!)).toBe(BUILD_TAB);
	});

	it('every earn card is found, labelled and on a branch tab', () => {
		for (const r of EARN_RESEARCH) {
			expect(researchLabel(r.id), r.id).toBe(r.label);
			expect(researchTabOf(researchDef(r.id)!), r.id).toBe(earnTab(r.branch));
			expect(learnedToast(r.id), r.id).toBe(`You learned ${r.label}!`);
		}
	});

	it('the earn ids join CORE_RESEARCH_IDS, so they do not count as pack research', () => {
		// Catches: the mod-up state frame (1 KiB cap) carrying 54 ids, and the siege hints thinking a pack is owned.
		for (const r of EARN_RESEARCH) expect(CORE_RESEARCH_IDS.has(r.id), r.id).toBe(true);
		expect(ownsPackResearch(new Set(['stone_polish', 'wood_strip', 'shape_2x4']))).toBe(false);
		expect(ownsPackResearch(new Set(['stone_polish', 'some_pack_research']))).toBe(true);
	});

	it('no compiled pack is named earn (pack tabs are <pack>:<tab>; the earn tabs are earn:<branch>)', () => {
		// Catches: a pack named `earn` whose tab `earn:wood` would equal a branch tab.
		for (const p of ACTIVE_PACKS) expect(p.name).not.toBe('earn');
	});

	it('an id nobody has is still unknown', () => {
		expect(researchDef('no_such_card')).toBeUndefined();
		expect(researchLabel('no_such_card')).toBe('no_such_card');
	});
});
```

`src/data/earn/ids.test.ts` (Review Focus 3):

```ts
import { describe, it, expect } from 'vitest';
import { RECIPES } from '../recipes.data';
import { CORE_RESEARCH } from '../research.data';
import { ACTIVE_PACKS } from '../../mods/registry';
import { EARN_RECIPES } from './earn';
import { EARN_RESEARCH, EARN_RESEARCH_RECIPES } from './earn-research';

describe('earn ids do not collide (Review Focus 3)', () => {
	it('no earn id equals a core recipe id, a core or pack research id, or a pack recipe id', () => {
		// Catches: an earn id equal to a core, pack or research id (a card would be silently replaced). Gate 2 found the first version blind:
		// it allowed every research id, so renaming an earn card to 'wood_pickaxe' stayed green.
		const pack = ACTIVE_PACKS.flatMap((p) => [...p.recipes.map((r) => r.id), ...p.research.map((r) => r.id)]);
		const taken = new Set([...RECIPES.map((r) => r.id), ...CORE_RESEARCH.map((r) => r.id), ...pack]);
		for (const id of [...EARN_RECIPES.map((r) => r.id), ...EARN_RESEARCH.map((r) => r.id)]) expect(taken.has(id), id).toBe(false);
	});

	it('earn recipe ids are unique, earn card ids are unique, and the two lists share none', () => {
		const r = EARN_RECIPES.map((x) => x.id);
		const c = EARN_RESEARCH_RECIPES.map((x) => x.id);
		expect(new Set(r).size).toBe(r.length);
		expect(new Set(c).size).toBe(c.length);
		expect(r.filter((id) => c.includes(id))).toEqual([]);
	});

	it('a research id is used by one card only (core, earn and packs)', () => {
		const rid = [...CORE_RESEARCH.map((r) => r.id), ...EARN_RESEARCH.map((r) => r.id), ...ACTIVE_PACKS.flatMap((p) => p.research.map((r) => r.id))];
		expect(rid.length - new Set(rid).size).toBe(0);
	});
});
```
(The `packs` field names `recipes` and `research` come from `PackDef`; check `src/mods/types.ts` and adjust the access if a field is named differently. Do not weaken the assertion.)

- [ ] **Step 2: Run and see them fail**

Run: `rtk proxy npx vitest run src/game/research.earn.test.ts src/data/earn/ids.test.ts --reporter=verbose --silent=false 2>&1 | tail -15`
Expected: `research.earn.test` FAILS (`researchDef('stone_polish')` is undefined); `ids.test` PASSES or FAILS only on a real collision (report it).

- [ ] **Step 3: Edit `research.ts`**

Replace the imports and three functions so the file reads (keep every other line):

```ts
import type { PackDef, ResearchDef } from '../mods/types';
import { ACTIVE_PACKS } from '../mods/registry';
import { BUILD_TAB, CORE_RESEARCH } from '../data/research.data';
import { EARN_RESEARCH, EARN_RESEARCH_IDS } from '../data/earn/earn-research';
import { earnTab } from '../data/earn/branches.data';
```

```ts
/** The Craft tab a research card sits on: the branch tab for an earn card, the core Build tab for a core research, else its pack's research tab. */
export function researchTabOf(found: { pack: PackDef | null; branch?: string }): string {
	if (found.pack !== null) return researchTab(found.pack);
	return found.branch === undefined ? BUILD_TAB : earnTab(found.branch);
}

/**
 * The definition of a research id and the pack that owns it (`pack` is null for a core or earn research; an earn card also carries its
 * `branch`). Core rows first, then the earn cards, then the compiled packs; undefined for an id nobody has (kept in saves, shown nowhere).
 */
export function researchDef(id: string): { def: ResearchDef; pack: PackDef | null; branch?: string } | undefined {
	const core = CORE_RESEARCH.find((r) => r.id === id);
	if (core) return { def: core, pack: null };
	const earn = EARN_RESEARCH.find((r) => r.id === id);
	if (earn) return { def: earn, pack: null, branch: earn.branch };
	for (const pack of ACTIVE_PACKS) {
		const def = pack.research.find((r) => r.id === id);
		if (def) return { def, pack };
	}
	return undefined;
}
```

```ts
/** The ids of the core research (the Build tab) and of the earn cards (ids only: the cards are not core research). */
export const CORE_RESEARCH_IDS: ReadonlySet<string> = new Set([...CORE_RESEARCH.map((r) => r.id), ...EARN_RESEARCH_IDS]);
```

Edit `src/mods/check.ts:69`:

```ts
		coreRecipeIds: new Set([...RECIPES, ...CORE_RESEARCH_RECIPES, ...EARN_RECIPES, ...EARN_RESEARCH_RECIPES].map((r) => r.id)),
```
and add `import { EARN_RECIPES } from '../data/earn/earn';` and `import { EARN_RESEARCH_RECIPES } from '../data/earn/earn-research';` to its imports. Reason (`src/mods/check.ts:229`): the pack check refuses a pack recipe id that is already used by a core recipe. Without this edit a pack could take an earn id. (`src/mods/mp-link.ts:413` is a different filter: it drops `CORE_RESEARCH_IDS` from the mod state frame, and that is why the earn ids join `CORE_RESEARCH_IDS`.)

- [ ] **Step 4: Run the tests, the old suites, and the mod-host build**

```bash
rtk proxy npx vitest run src/game src/data src/ui src/mods --silent=false 2>&1 | tail -12
npm run typecheck 2>&1 | tail -3
npm run build:modhost 2>&1 | tail -6
```
Expected: the new tests PASS. The totals for `src/game src/data src/ui src/mods` equal the baseline plus the new tests, with the same environment failures as Task 0 and NOTHING else red. `build:modhost` exits 0: it proves `research.ts` may import the earn research data under the SDK guard. Then run `ls -l dist-modhost/modhost.mjs`: the baseline was about 527 kB; with the research-only import it should be about 545 kB. If it is above 570 kB, `research.ts` pulls in the recipe rows: stop. If the build fails with `GUARD:`, STOP and report the module name; do not widen the allow-list without Julien.

- [ ] **Step 5: Flag-inert proof**

Add to `src/data/earn/flag.test.ts`, inside the LAST `describe` ("the flag is off until the flip"):

```ts
	it('the earn data does not reach the old lists', async () => {
		// Catches: a new earn row added to RECIPES or CORE_RESEARCH (the live rule would change: the order reviewer saw 24 tests red).
		const { RECIPES } = await import('../recipes.data');
		const { CORE_RESEARCH, CORE_RESEARCH_RECIPES } = await import('../research.data');
		const { isCoreCounted } = await import('../../game/inventory');
		const { BLOCKS } = await import('../blocks.data');
		expect(RECIPES.length).toBe(17);
		expect(CORE_RESEARCH.length).toBe(4);
		expect(CORE_RESEARCH_RECIPES.length).toBe(4);
		expect(BLOCKS.filter((b) => b && b.id < 1100 && isCoreCounted(b.name)).length).toBe(66);
	});
```
Run `rtk proxy npx vitest run src/data/earn/flag.test.ts --silent=false 2>&1 | tail -6`. Expected PASS.
Mutation: push one earn recipe into `RECIPES` by hand: expect RED here. Restore.

- [ ] **Step 6: Commit**

```bash
test "$(git branch --show-current)" = earn-blocks || { echo WRONG BRANCH; exit 1; }
git add src/game/research.ts src/mods/check.ts src/game/research.earn.test.ts src/data/earn/ids.test.ts src/data/earn/flag.test.ts
git status --short
git commit -m "feat(earn): research lookup finds the earn cards

researchDef, researchTabOf and CORE_RESEARCH_IDS know the 54 earn cards.
The cards still show in no world: the flag is off.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

# R1 phase 2 — `CountMode`, `earnWorld`, and the client pass-through

Nothing in this phase changes what a player sees. `mustMine` widens to `CountMode`, and `main.ts` computes `'earn'` only when `earnWorld(...)` is true, which it never is while `EARN_ALL` is false. The four new save fields flow through every gate of spec §5 and stay ABSENT while nobody writes them.

## Task 8: `CountMode` through the call sites, with no behaviour change

**Files:**
- Modify: `src/game/inventory.ts`, `src/game/craft-apply.ts`, `src/game/place.ts`, `src/game/place-shape.ts`, `src/game/treasure-grant.ts`, `src/ui/craft-model.ts`, `src/ui/inventory.ts`, `src/main.ts`
- Test: `src/game/inventory.earn.test.ts` (new), `src/game/place.earn.test.ts` (new), `src/game/earn-wiring.test.ts` (new)

**Interfaces:**
- Consumes: `earnCounted` (Task 5), `earnWorld` (Task 5).
- Produces (`inventory.ts`):
```ts
export type CountMode = boolean | 'earn';
export function isCountedIn(name: string, mode: CountMode): boolean;
export function needsCountName(name: string, mustMine: CountMode): boolean;
export function needsCount(blockId: BlockId, mustMine: CountMode): boolean;
export function canPlace(inv: Inventory, blockId: BlockId, mustMine: CountMode, start?: number): boolean;
export function onPlaced(inv: Inventory, blockId: BlockId, mustMine: CountMode, start?: number): Inventory;
export function onReplaced(inv: Inventory, placedId: BlockId, oldId: BlockId, mustMine: CountMode, start?: number): Inventory;
export function autoHotbar(hotbar: BlockId[], selected: number, inv: Inventory, rose: BlockId[], mustMine: CountMode, start?: number): BlockId[] | null;
export function placeAllowance(inv: Inventory, blockId: BlockId, mustMine: CountMode, start?: number): number;
export function onPlacedMany(inv: Inventory, blockId: BlockId, mustMine: CountMode, n: number, start?: number): Inventory;
```
Later plans (Craft screen, first hour) consume `CountMode` and `isCountedIn`.

Keep the parameter NAME `mustMine` everywhere: a test matches that source text (`src/game/mp-treasure.test.ts:261`). Do not rename it.

- [ ] **Step 1: Write the failing tests**

`src/game/inventory.earn.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { AIR, BLOCKS, BLOCK_BY_NAME } from '../data/blocks.data';
import { ACTIVE_PACKS } from '../mods/registry';
import { packCountedNames } from '../data/crafting.data';
import { earnCountedNames } from '../data/earn/rule';
import { autoHotbar, canPlace, isCounted, isCountedIn, isCraftedOnly, needsCount, needsCountName, onPlaced, onPlacedMany, onRemoved, placeAllowance } from './inventory';

const id = (n: string) => BLOCK_BY_NAME[n].id;
const cobble = id('cobblestone'), stone = id('stone'), glass = id('glass'), water = id('water'), treasure = id('treasure_block');

describe("CountMode 'earn' (earn-every-block spec §2)", () => {
	it('cobblestone needs a count in earn mode, and is free in the old must-mine mode and in an unlimited world', () => {
		// Catches: an 'earn' that is treated as plain `true` (cobblestone would stay free).
		expect(needsCount(cobble, 'earn')).toBe(true);
		expect(needsCount(cobble, true)).toBe(false);
		expect(needsCount(cobble, false)).toBe(false);
	});

	it('an unlimited world never counts a counted block, only a crafted-only one', () => {
		expect(needsCount(stone, false)).toBe(false);
		expect(needsCount(id('big_tnt'), false)).toBe(true);
		expect(needsCount(treasure, false)).toBe(true); // the treasure block keeps its own rule in every mode
	});

	it('every earn-counted name needs a count in earn mode, and water, lava, bedrock and air do not', () => {
		for (const n of earnCountedNames()) expect(needsCountName(n, 'earn'), n).toBe(true);
		for (const n of ['water', 'lava', 'bedrock', 'air']) expect(needsCountName(n, 'earn'), n).toBe(false);
		expect(needsCountName('treasure_block', 'earn')).toBe(true); // crafted-only, so it still needs its grant
	});

	it('pack-counted names are counted in every must-mine mode', () => {
		// Catches: 'earn' dropping the pack rule (a pack block would become free).
		for (const n of packCountedNames(ACTIVE_PACKS)) {
			expect(isCountedIn(n, true), n).toBe(true);
			expect(isCountedIn(n, 'earn'), n).toBe(true);
			expect(isCountedIn(n, false), n).toBe(false);
		}
	});

	it('the boolean modes are exactly what they were (compat contract)', () => {
		// Catches: any change to what `true` and `false` mean.
		for (const b of BLOCKS) {
			if (!b) continue;
			expect(needsCountName(b.name, true), b.name).toBe(isCraftedOnly(b.name) || isCounted(b.name));
			expect(needsCountName(b.name, false), b.name).toBe(isCraftedOnly(b.name));
		}
	});

	it('canPlace, onPlaced and onPlacedMany follow the mode', () => {
		expect(canPlace({}, cobble, 'earn')).toBe(false);
		expect(canPlace({ cobblestone: 3 }, cobble, 'earn')).toBe(true);
		expect(canPlace({}, cobble, true)).toBe(true);
		expect(onPlaced({ cobblestone: 3 }, cobble, 'earn')).toEqual({ cobblestone: 2 });
		const free = {};
		expect(onPlaced(free, cobble, true)).toBe(free); // a free place returns the same object and writes no key
		expect(onPlacedMany({ cobblestone: 5 }, cobble, 'earn', 9)).toEqual({ cobblestone: 0 });
		expect(placeAllowance({ cobblestone: 5 }, cobble, 'earn')).toBe(5);
		expect(placeAllowance({ cobblestone: 5 }, cobble, true)).toBe(Infinity);
	});

	it('mining writes a key for any block, so a mined cobblestone becomes placeable in earn mode', () => {
		const { inv, rose } = onRemoved({}, [cobble]);
		expect(inv).toEqual({ cobblestone: 1 });
		expect(rose).toEqual([cobble]);
		expect(canPlace(inv, cobble, 'earn')).toBe(true);
	});

	it('autoHotbar puts a risen block that earn mode counts on the bar, and the old mode does not', () => {
		// Catches: autoHotbar keeping its own module-level `isCounted` (cobblestone would never reach the bar in an earn world).
		const bar = [stone, AIR, AIR, AIR, AIR, AIR, AIR, AIR, AIR];
		expect(autoHotbar(bar, 0, { cobblestone: 1 }, [cobble], 'earn')).toEqual([stone, cobble, AIR, AIR, AIR, AIR, AIR, AIR, AIR]);
		expect(autoHotbar(bar, 0, { cobblestone: 1 }, [cobble], true)).toBeNull();
		expect(autoHotbar(bar, 0, { glass: 1 }, [glass], 'earn')).not.toBeNull();
		expect(autoHotbar(bar, 0, { water: 1 }, [water], 'earn')).toBeNull();
	});
});
```

`src/game/place.earn.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { makeLoop } from './test-loop';
import { tryPlace } from './place';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';
import type { VoxelHit } from '../engine/input/raycast';

const id = (n: string) => BLOCK_BY_NAME[n].id;
const dirt = id('dirt'), cobble = id('cobblestone');

/** The fixture of place.test.ts: a flying player in the cleared chunk, a dirt block to build on. */
function fixture() {
	const h = makeLoop({ lights: null });
	h.player.flying = true;
	h.player.position = [264.5, 40, 270.5];
	h.world.setBlock(264, 38, 268, dirt);
	return h;
}
const base: VoxelHit = { x: 264, y: 38, z: 268, face: 'py', distance: 3 };

describe("tryPlace in 'earn' mode (earn-every-block spec §2)", () => {
	it('refuses cobblestone at count 0 and places it when he holds one; the count goes to 0', () => {
		// Catches: a place path that still reads the boolean (cobblestone would place free).
		const { loop, world, player } = fixture();
		player.hotbar = [cobble, AIR, AIR, AIR, AIR, AIR, AIR, AIR, AIR];
		player.selected = 0;
		const place = () => tryPlace({ loop, world, player, hit: base, shift: false, mustMine: 'earn', lampColor: '#ffffff' });
		expect(place()).toEqual({ ok: false, reason: 'no-count' });
		expect(world.getBlock(264, 39, 268)).toBe(AIR);
		player.inventory = { cobblestone: 1 };
		expect(place()).toEqual({ ok: true });
		expect(world.getBlock(264, 39, 268)).toBe(cobble);
		expect(player.inventory).toEqual({ cobblestone: 0 });
	}, 30_000);

	it('the same cobblestone is free in the old must-mine mode and writes no key', () => {
		const { loop, world, player } = fixture();
		player.hotbar = [cobble, AIR, AIR, AIR, AIR, AIR, AIR, AIR, AIR];
		player.selected = 0;
		expect(tryPlace({ loop, world, player, hit: base, shift: false, mustMine: true, lampColor: '#ffffff' })).toEqual({ ok: true });
		expect(player.inventory).toEqual({});
	});
});
```

`src/game/earn-wiring.test.ts` (main.ts is one big function with no unit harness, so a source scan pins the lines the other tests cannot reach; the precedent is `src/game/mp-treasure.test.ts:255-262`):

```ts
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const main = readFileSync('src/main.ts', 'utf8');

describe('main.ts wiring of the earn rule', () => {
	it('asks the one predicate with the world generator, and keeps the saved flag a boolean', () => {
		// Catches: `earnWorld(...)` replaced by a constant, or the generator version dropped (worldgen 1 and 2 would become earn worlds).
		expect(main).toMatch(/const mustMine: CountMode = earnWorld\(mustMineSaved, world\.genVersion\) \? 'earn' : mustMineSaved;/);
	});
	it('mustMineSaved is used in exactly three places, so every other site keeps the mode', () => {
		// Catches (gate 2): `tryPlace({ ..., mustMine: mustMineSaved })` or `applyCraft(player, recipe, mustMineSaved, ...)`: place and craft would ignore
		// the earn mode and the type check would stay green (both parameters accept a boolean).
		expect(main.match(/mustMineSaved/g)?.length).toBe(4); // its declaration, the earnWorld argument, the fallback after the colon, and the AutoSave line
	});
	it('AutoSave gets the saved boolean, not the mode', () => {
		// Catches: writing the string 'earn' into the save (the API schema says boolean; the world would be refused).
		expect(main).toMatch(/createdAt, mustMine: mustMineSaved \}/);
	});
});
```

- [ ] **Step 2: Run and see them fail**

Run: `rtk proxy npx vitest run src/game/inventory.earn.test.ts src/game/place.earn.test.ts src/game/earn-wiring.test.ts --reporter=verbose --silent=false 2>&1 | tail -15`
Expected: FAIL (`isCountedIn` is not exported; `'earn'` is not assignable).

- [ ] **Step 3: Edit `inventory.ts`**

Add to the imports: `import { earnCounted } from '../data/earn/rule';`. Then replace and add (keep every other line, including all comments you do not touch):

```ts
/**
 * How a world counts blocks (earn-every-block spec §2): `false` = every counted block is free (an unlimited world), `true` = the old
 * must-mine rule (the 66 counted blocks), `'earn'` = the earn rule (the 380 core blocks). The parameter keeps its name `mustMine`.
 */
export type CountMode = boolean | 'earn';

/** Is this name counted in this mode? A pack-counted name counts in every must-mine mode; `'earn'` adds the core catalog (src/data/earn/rule.ts). */
export function isCountedIn(name: string, mode: CountMode): boolean {
	if (mode === false) return false;
	return isCounted(name) || (mode === 'earn' && earnCounted(name));
}

/** Name form of needsCount, for names that have no block id yet (big_tnt before Phase D) and for recipe checks. */
export function needsCountName(name: string, mustMine: CountMode): boolean {
	return isCraftedOnly(name) || isCountedIn(name, mustMine);
}
```
Change the `mustMine: boolean` parameter type to `mustMine: CountMode` in `needsCount`, `canPlace`, `onPlaced`, `onReplaced`, `autoHotbar`, `placeAllowance`, `onPlacedMany`. In `autoHotbar`, replace the line

```ts
	const countedId = (id: BlockId) => id !== AIR && nameOf(id) !== undefined && isCounted(nameOf(id)!);
```
with
```ts
	const countedId = (id: BlockId) => id !== AIR && nameOf(id) !== undefined && isCountedIn(nameOf(id)!, mustMine);
```
(`if (!mustMine) return null;` stays: the string `'earn'` is truthy.)

- [ ] **Step 4: Thread the type through the other files**

Declaration edits (type only; add `import type { CountMode } from './inventory'` or the right relative path where the file does not import it yet):
- `src/game/craft-apply.ts`: `craftedBlockSlot(..., mustMine: CountMode)`, `applyCraft(..., mustMine: CountMode, ...)`.
- `src/game/place.ts`: `tryPlace` args `mustMine: CountMode`; `applyRemoved(..., mustMine: CountMode, ...)`.
- `src/game/place-shape.ts`: `tryPlaceShape` args `mustMine: CountMode`.
- `src/game/treasure-grant.ts:60` and `:105`: `grantMpTreasure(..., mustMine: CountMode)` and `MpTreasureEnv.mustMine: CountMode`.
- `src/ui/craft-model.ts:222,235`: `blockTileView(..., mustMine: CountMode)`, `hotbarBadges(..., mustMine: CountMode)`.
- `src/ui/inventory.ts`: the `InventoryState` field `mustMine: CountMode`.

Do NOT change these (they are the world-creation checkbox and the save flag, which stay `boolean`): `src/ui/menu*.ts`, `src/net/*`, `src/persistence/*`, `src/game/player-extras.ts`.

`src/main.ts` (lines ~517-525): replace `const mustMine = extras.mustMine;` with

```ts
		/** The saved flag of the world: a boolean. AutoSave writes this one (below). */
		const mustMineSaved = extras.mustMine;
		/** How this world counts blocks: 'earn' in an earn world (spec §2: one predicate), else the saved flag. */
		const mustMine: CountMode = earnWorld(mustMineSaved, world.genVersion) ? 'earn' : mustMineSaved;
```
and change the AutoSave world info (line ~925) from `{ id: activeId, name: worldName, createdAt, mustMine }` to `{ id: activeId, name: worldName, createdAt, mustMine: mustMineSaved }`. Add `import { earnWorld } from './data/earn/flag';` and `import type { CountMode } from './game/inventory';` (merge with the existing inventory import if there is one).

- [ ] **Step 5: Type check until clean**

Run: `npm run typecheck 2>&1 | head -30`
Expected: errors only at sites that still say `boolean` while receiving a `CountMode`. Fix each by widening that declaration. Repeat until the check is clean. Do not cast. Gate 2 measured: the declaration edits of Step 4 are enough (9 flagged sites in `main.ts` need no edit of their own, because `mustMine` there is already a `CountMode`). Expect no further error. If you need more than 12 edits in all, stop and report.

- [ ] **Step 6: Run the new tests, then the old suites**

```bash
rtk proxy npx vitest run src/game/inventory.earn.test.ts src/game/place.earn.test.ts src/game/earn-wiring.test.ts --reporter=verbose --silent=false 2>&1 | tail -12
rtk proxy npx vitest run src/game src/data src/ui src/mods src/persistence src/net --silent=false 2>&1 | tail -10
npm run build:modhost 2>&1 | tail -4
```
Expected: the new tests PASS. The old suites match the Task 0 baseline (same environment failures, nothing else). `build:modhost` exits 0 (`inventory.ts` now imports `src/data/earn/rule.ts`, which is in `src/data/`, an allowed directory).

- [ ] **Step 7: Mutation check**

1. In `isCountedIn`, change `mode === 'earn' &&` to `true &&`. Expected RED: "cobblestone needs a count ... free in the old must-mine mode".
2. In `autoHotbar`, put `isCounted(` back. Expected RED: "autoHotbar puts a risen block".
3. In `needsCountName`, drop `isCraftedOnly(name) ||`. Expected RED: unlimited-world test and the old suites.
4. In `main.ts`, change `earnWorld(mustMineSaved, world.genVersion)` to `true`. Expected RED: `asks the one predicate with the world generator` (the type check also fails here, on the now unused import; a mutant that keeps the import, such as `earnWorld(mustMineSaved, 99)`, keeps the type check green and the source scan still catches it). Also change `mustMine: mustMineSaved` in the `AutoSave` info back to `mustMine`: expected RED (and the type check fails too).
Restore all.

- [ ] **Step 8: Commit**

```bash
test "$(git branch --show-current)" = earn-blocks || { echo WRONG BRANCH; exit 1; }
git add src/game/inventory.ts src/game/craft-apply.ts src/game/place.ts src/game/place-shape.ts src/game/treasure-grant.ts src/ui/craft-model.ts src/ui/inventory.ts src/main.ts src/game/inventory.earn.test.ts src/game/place.earn.test.ts src/game/earn-wiring.test.ts
git status --short
git commit -m "feat(earn): CountMode through the call sites, no change in behaviour

mustMine widens from boolean to boolean | 'earn'. main.ts asks earnWorld,
which is false for every world while EARN_ALL is false.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

## Task 9: Client pass-through of `stats`, `stickers`, `quests`, `earn`

The gates, from spec §5: `PlayerSave`, `resolvePlayerExtras`, `playerSave`, the `Player` type with its assignment in `main.ts`, `fillMissingFrom`, `samePlayerAndMode`, `extrasNow`, and `ExtrasData`. `MpSync.cleanExtras` spreads unknown keys and needs no change. Gate 2 listed every place that builds or reads a player field list (`localStorage.ts:181` and `cloud.ts:129,169` store `player` whole; `save-guard.ts:23` spreads it) and found no other gate.

**Needs Task 1** (the test `the client cap equals the API cap` reads `api/src/schema.ts`).

**Files:**
- Modify: `src/persistence/adapter.ts`, `src/game/player.ts`, `src/game/player-extras.ts`, `src/persistence/dual.ts`, `src/net/protocol.ts`, `src/main.ts`
- Test: `src/game/earn-fields.test.ts` (resolve and save), `src/persistence/earn-fields.test.ts` (adapters and Dual), `src/game/earn-wiring.test.ts` (extend the file of Task 8)

**Interfaces:**
- Produces (`adapter.ts`):
```ts
export type EarnStats = { mined?: number; placed?: number; crafted?: number; made?: string[]; [key: string]: unknown };
export type EarnQuests = { done?: string[]; pinned?: string | null; [key: string]: unknown };
export type EarnMark = { v?: number; [key: string]: unknown };
// PlayerSave gains: stats?: EarnStats; stickers?: string[]; quests?: EarnQuests; earn?: EarnMark;
```
- Produces (`player-extras.ts`): `EARN_PLAYER_FIELDS = ['stats', 'stickers', 'quests', 'earn'] as const`, `EARN_FIELD_MAX_BYTES = 32768`; `PlayerExtras` gains the same four optional fields; `resolvePlayerExtras` and `playerSave` carry them.
- Rule for every gate: a field is written once it has a value and OMITTED while it is `undefined`. `{}` and `[]` are values. `earn` is any plain object (the readers of the later plans check `earn.v`). A world that is not an earn world has none of them, so its saved bytes do not change (`player-extras.test.ts:20` and the `nopack` goldens stay green).
- The 32 KiB cap is applied on LOAD (a field over it is dropped) and on SAVE (a field over it is left out of that save: the API keeps its stored copy through `keepStoredExtras`, so nothing is lost and there is no 400).

- [ ] **Step 1: Write the failing tests**

`src/game/earn-fields.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { EARN_FIELD_MAX_BYTES, EARN_PLAYER_FIELDS, playerSave, resolvePlayerExtras } from './player-extras';
import { Player } from './player';
import type { PlayerSave } from '../persistence/adapter';

const BASE: PlayerSave = { x: 0, y: 60, z: 0, yaw: 0, pitch: 0, hotbar: [1], selected: 0 };
const VALUE = {
	stats: { mined: 12, made: ['glass'], futureKey: { deep: 1 } },
	stickers: ['pick_1', 'pick_2'],
	quests: { done: ['ob_dig'], pinned: null, futureKey: 1 },
	earn: { v: 1, futureKey: true },
};
const EMPTY = { stats: {}, stickers: [], quests: {}, earn: {} };
const junk = (extra: Record<string, unknown>) => ({ ...BASE, ...extra }) as unknown as PlayerSave;
/** A plain object whose JSON text is exactly `bytes` long: `{"a":"xxx"}` is 8 bytes of frame. */
const recordOfBytes = (bytes: number) => ({ a: 'x'.repeat(bytes - 8) });
/** A list of strings whose JSON text is exactly `bytes` long (`["..."]` is 4 bytes of frame). */
const stickersOfBytes = (bytes: number) => ['y'.repeat(bytes - 4)];
const OVER = (f: (typeof EARN_PLAYER_FIELDS)[number], bytes: number) => (f === 'stickers' ? stickersOfBytes(bytes) : recordOfBytes(bytes));

describe('resolvePlayerExtras keeps the earn fields', () => {
	for (const f of EARN_PLAYER_FIELDS) {
		it(`keeps ${f}, unknown keys inside it, as a copy`, () => {
			// Catches: a resolve that forgets the field (one test per field: remove one from the gate and this goes red).
			const r = resolvePlayerExtras(junk({ [f]: VALUE[f] }), true);
			expect(r[f]).toEqual(VALUE[f]);
			expect(r[f]).not.toBe(VALUE[f]);
		});

		it(`omits ${f} when the save has none, so an old world resolves to the old extras`, () => {
			const r = resolvePlayerExtras(BASE, false);
			expect(f in r).toBe(false);
			expect(r).toEqual({ inventory: {}, tools: { owned: [0], equipped: 0 }, mustMine: false });
		});

		it(`keeps an empty value of ${f}`, () => {
			// Catches: a truthiness test (an empty record is a value, not "never had one"), and a stricter shape check on `earn`.
			expect(resolvePlayerExtras(junk({ [f]: EMPTY[f] }), true)[f]).toEqual(EMPTY[f]);
		});

		it(`drops a ${f} of the wrong shape`, () => {
			for (const bad of ['text', 7, true, null]) expect(f in resolvePlayerExtras(junk({ [f]: bad }), true), `${f}=${String(bad)}`).toBe(false);
		});

		it(`${f}: exactly 32768 bytes is kept and 32769 is dropped (Review Focus 2)`, () => {
			// Catches: a cap one byte off (a 400 the client would retry for ever), no cap, and `>=` for `>`.
			expect(f in resolvePlayerExtras(junk({ [f]: OVER(f, 32768) }), true), 'at the cap').toBe(true);
			expect(f in resolvePlayerExtras(junk({ [f]: OVER(f, 32769) }), true), 'over the cap').toBe(false);
		});
	}

	it('the cap counts bytes, not characters', () => {
		// Catches: JSON.stringify(v).length. 20000 two-byte letters are 20000 characters and about 40000 bytes: the API would answer 400.
		expect('stats' in resolvePlayerExtras(junk({ stats: { a: 'é'.repeat(20000) } }), true)).toBe(false);
	});

	it('keeps only strings in stickers, once each', () => {
		expect(resolvePlayerExtras(junk({ stickers: ['a', 'a', 3, 'b', null] }), true).stickers).toEqual(['a', 'b']);
	});

	it('a __proto__ key inside stats stays a plain data key and does not pollute Object.prototype', () => {
		// Catches (Review Focus 4): a copy that assigns the key onto a plain object. The check is on the prototype of the result, not on a global.
		const raw = JSON.parse('{"stats":{"__proto__":{"polluted":1},"mined":1}}') as Record<string, unknown>;
		const r = resolvePlayerExtras(junk(raw), true);
		expect(Object.getPrototypeOf(r.stats)).toBe(Object.prototype);
		expect((r.stats as Record<string, unknown>).polluted).toBeUndefined();
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
		expect(r.stats?.mined).toBe(1);
	});

	it('keeps a research id that no card has (an earn id with no card is harmless)', () => {
		expect(resolvePlayerExtras(junk({ research: ['stone_polish', 'earn_unknown_card'] }), true).research).toEqual(['stone_polish', 'earn_unknown_card']);
	});

	it('the client cap equals the API cap', () => {
		// Catches: the two numbers drifting apart. The API cannot be imported by the client, so read its source.
		const api = readFileSync(new URL('../../api/src/schema.ts', import.meta.url), 'utf8');
		expect(/EARN_FIELD_MAX_BYTES = (\d+)/.exec(api)?.[1]).toBe(String(EARN_FIELD_MAX_BYTES));
		expect(EARN_FIELD_MAX_BYTES).toBe(32768);
	});
});

describe('playerSave writes the earn fields', () => {
	const make = () => new Player([0, 60, 0]);
	const set = (p: Player, f: string, v: unknown) => { (p as unknown as Record<string, unknown>)[f] = v; };
	for (const f of EARN_PLAYER_FIELDS) {
		it(`writes ${f} once the player has it, as a copy, and omits it while it is undefined`, () => {
			const p = make();
			expect(f in playerSave(p, 0, 0)).toBe(false);
			set(p, f, VALUE[f]);
			const s = playerSave(p, 0, 0);
			expect(s[f]).toEqual(VALUE[f]);
			expect(s[f]).not.toBe(VALUE[f]);
		});

		it(`leaves ${f} out of the save when it is over 32768 bytes (the API keeps its stored copy)`, () => {
			// Catches (Review Focus 2): a field that grows in a session and gets a 400 on every save for ever.
			const p = make();
			set(p, f, OVER(f, 32769));
			expect(f in playerSave(p, 0, 0)).toBe(false);
			set(p, f, OVER(f, 32768));
			expect(f in playerSave(p, 0, 0)).toBe(true);
		});
	}

	it('an empty value is written (not dropped)', () => {
		const p = make();
		p.quests = {};
		p.stickers = [];
		const s = playerSave(p, 0, 0);
		expect(s.quests).toEqual({});
		expect(s.stickers).toEqual([]);
	});

	it('round trip: playerSave then JSON then resolvePlayerExtras returns every field', () => {
		const p = make();
		for (const f of EARN_PLAYER_FIELDS) set(p, f, VALUE[f]);
		const back = resolvePlayerExtras(JSON.parse(JSON.stringify(playerSave(p, 0, 0))) as PlayerSave, true);
		for (const f of EARN_PLAYER_FIELDS) expect(back[f], f).toEqual(VALUE[f]);
	});
});
```

`src/persistence/earn-fields.test.ts` (the whole file; it is the harness of `mod-fields.test.ts` cut to what is needed):

```ts
import { describe, it, expect, beforeEach } from 'vitest';
import { LocalStorageAdapter } from './localStorage';
import { CloudAdapter } from './cloud';
import { DualAdapter } from './dual';
import type { PlayerSave, WorldSave } from './adapter';

// The four optional earn save fields (earn-every-block spec §5). Omit rule: a field is sent once the world has EVER had a value and omitted
// only when undefined. `{}` and `[]` are values and are never dropped or refilled.

const ID = '11111111-1111-4111-8111-111111111111';
const BLOCKS_PER_CHUNK = 16 * 64 * 16;
const FIELDS = ['stats', 'stickers', 'quests', 'earn'] as const;
const VALUE: Required<Pick<PlayerSave, (typeof FIELDS)[number]>> = {
	stats: { mined: 12, made: ['glass'], futureKey: 1 },
	stickers: ['pick_1'],
	quests: { done: ['ob_dig'], pinned: null },
	earn: { v: 1 },
};
const EMPTY: Required<Pick<PlayerSave, (typeof FIELDS)[number]>> = { stats: {}, stickers: [], quests: {}, earn: {} };

class MemStorage {
	private store = new Map<string, string>();
	getItem(k: string) {
		return this.store.get(k) ?? null;
	}
	setItem(k: string, v: string) {
		this.store.set(k, v);
	}
	removeItem(k: string) {
		this.store.delete(k);
	}
	key(i: number) {
		return [...this.store.keys()][i] ?? null;
	}
	get length() {
		return this.store.size;
	}
}

function save(over: Partial<WorldSave> = {}, player: Partial<PlayerSave> = {}): WorldSave {
	const blocks = new Uint16Array(BLOCKS_PER_CHUNK);
	blocks[0] = 3;
	return {
		version: 2,
		height: 64,
		genVersion: 1,
		id: ID,
		seed: 1,
		name: 'Castle',
		createdAt: 1000,
		updatedAt: 2000,
		player: { x: 0, y: 60, z: 0, yaw: 0, pitch: 0, hotbar: [1], selected: 0, ...player },
		chunks: [{ cx: 0, cz: 0, blocks }],
		...over,
	};
}

describe('LocalStorageAdapter: earn fields', () => {
	for (const version of [2, 3] as const) {
		it(`v${version}: all four fields survive a save and a load`, async () => {
			// Catches: the adapter whitelisting player fields (it stores `player` whole today).
			const local = new LocalStorageAdapter(new MemStorage() as unknown as Storage);
			const tall: Partial<WorldSave> = version === 3 ? { version: 3, height: 256, genVersion: 4, chunks: [] } : {};
			await local.saveWorld(save(tall, { ...VALUE }));
			const got = await local.loadWorld(ID);
			for (const f of FIELDS) expect(got!.player[f], f).toEqual(VALUE[f]);
		});
	}
});

describe('DualAdapter: the earn fields in the same-chunks arbitration', () => {
	let local: LocalStorageAdapter;
	beforeEach(() => {
		local = new LocalStorageAdapter(new MemStorage() as unknown as Storage);
	});

	const cloudHolding = (copy: WorldSave): CloudAdapter =>
		({
			loadWorld: async () => ({ ...copy, lastSyncedGeneration: '9' }),
			saveWorld: async () => ({ local: 'ok', cloud: 'ok' }),
			listWorlds: async () => [],
			deleteWorld: async () => {},
			markUnsynced: () => {},
			generationFor: () => undefined,
			encode: (s: WorldSave) => local.encode(s),
		}) as unknown as CloudAdapter;

	/** Local copy written at `localAt`, cloud copy at 2000 (same chunks, other stamp: the arbitration branch). */
	async function load(localCopy: WorldSave, cloudCopy: WorldSave) {
		await local.saveWorld(localCopy);
		return new DualAdapter(local, cloudHolding(cloudCopy)).loadWorld(ID);
	}
	const newer = (over: Partial<WorldSave> = {}, player: Partial<PlayerSave> = {}) => save({ updatedAt: 3000, ...over }, player);
	const older = (over: Partial<WorldSave> = {}, player: Partial<PlayerSave> = {}) => save({ updatedAt: 2000, ...over }, player);

	for (const f of FIELDS) {
		it(`a newer local copy that only gained ${f} wins (samePlayerAndMode sees it)`, async () => {
			// Catches: a compare that ignores the field: the older cloud copy wins on reload and the progress is gone.
			const got = await load(newer({}, { [f]: VALUE[f] }), older());
			expect(got!.localWon).toBe(true);
			expect(got!.player[f]).toEqual(VALUE[f]);
		});

		it(`a local copy from an old bundle (no ${f}) is refilled from the cloud (fillMissingFrom)`, async () => {
			// Catches: a mirror of the API guard that forgets the field: an old bundle's autosave would erase it.
			const got = await load(newer({}, { x: 5 }), older({}, { [f]: VALUE[f] }));
			expect(got!.localWon).toBe(true);
			expect(got!.player[f]).toEqual(VALUE[f]);
		});

		it(`an empty ${f} on the local copy REPLACES the cloud value`, async () => {
			// Catches: fillMissingFrom treating {} or [] as missing (Review Focus 1).
			const got = await load(newer({}, { [f]: EMPTY[f] }), older({}, { [f]: VALUE[f] }));
			expect(got!.localWon).toBe(true);
			expect(got!.player[f]).toEqual(EMPTY[f]);
		});
	}
});
```
Before you write it, run `grep -n "localWon" src/persistence/dual.ts src/persistence/adapter.ts` to be sure the result field has that name. Gate 2 ran this harness with the plan's earlier text; the `as const` on `VALUE` (readonly arrays) and unused imports failed `npm run typecheck`, so this version has neither.

Append to `src/game/earn-wiring.test.ts` (the file Task 8 creates):

```ts
describe('main.ts wiring of the four earn fields (a source scan, like Task 8)', () => {
	for (const f of ['stats', 'stickers', 'quests', 'earn']) {
		it(`loads ${f} from the extras into the player`, () => {
			expect(main).toMatch(new RegExp(`player\\.${f} = extras\\.${f};`));
		});
		it(`the multiplayer extras carry ${f} when the player has it`, () => {
			expect(main).toMatch(new RegExp(`player\\.${f} !== undefined \\? \\{ ${f}: (structuredClone\\(player\\.${f}\\)|\\[\\.\\.\\.player\\.${f}\\]) \\}`));
		});
	}
});
```

- [ ] **Step 2: Run and see them fail**

Run: `rtk proxy npx vitest run src/game/earn-fields.test.ts src/persistence/earn-fields.test.ts src/game/earn-wiring.test.ts --reporter=verbose --silent=false 2>&1 | tail -20`
Expected: FAIL (`EARN_PLAYER_FIELDS` is not exported; the fields do not exist on `PlayerSave`; `main.ts` lacks the lines).

- [ ] **Step 3: Write the code**

`src/persistence/adapter.ts`: add the three types (see Interfaces) above `PlayerSave`, and these members at the end of `PlayerSave`:

```ts
	/** Earn counters (earn-every-block spec §5). Absent in a world that is not an earn world. Unknown keys inside survive (the API keeps them). */
	stats?: EarnStats;
	/** The stickers he has earned (ids). */
	stickers?: string[];
	/** Quests: the done ids and the pinned item. */
	quests?: EarnQuests;
	/** The migration mark of the earn rule: `{ v: 1 }` once the one-time gift has run or the world was born with the kit. Readers check `v`. */
	earn?: EarnMark;
```

`src/game/player.ts`: add `import type { EarnMark, EarnQuests, EarnStats } from '../persistence/adapter';` and, after `treasure`:

```ts
	/** Earn fields (earn-every-block spec §5): undefined = the world never had one. Loaded by main.ts, saved by playerSave. */
	stats: EarnStats | undefined = undefined;
	stickers: string[] | undefined = undefined;
	quests: EarnQuests | undefined = undefined;
	earn: EarnMark | undefined = undefined;
```

`src/game/player-extras.ts`:
1. Import `EarnMark, EarnQuests, EarnStats` types from `../persistence/adapter`.
2. Add after `RESEARCH_ID_MAX`:
```ts
/** The API's cap for one earn field (api/src/schema.ts EARN_FIELD_MAX_BYTES; a test keeps them equal). A larger field is dropped on load and left out of a save, so a save never gets a 400. */
export const EARN_FIELD_MAX_BYTES = 32768;
export const EARN_PLAYER_FIELDS = ['stats', 'stickers', 'quests', 'earn'] as const;

const jsonBytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
const withinCap = (v: unknown): boolean => jsonBytes(v) <= EARN_FIELD_MAX_BYTES;

/** A plain object within the cap, copied (structuredClone makes `__proto__` an own key, never a prototype). Anything else: undefined. */
function resolveEarnObject(raw: unknown): Record<string, unknown> | undefined {
	return isPlainObject(raw) && withinCap(raw) ? structuredClone(raw) : undefined;
}

/** Strings only, once each, within the cap. An empty list is a value. */
function resolveStickers(raw: unknown): string[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const out = [...new Set(raw.filter((s): s is string => typeof s === 'string'))];
	return withinCap(out) ? out : undefined;
}
```
3. Extend `PlayerExtras`:
```ts
	stats?: EarnStats; stickers?: string[]; quests?: EarnQuests; earn?: EarnMark;
```
4. In `resolvePlayerExtras`, before `return extras;`:
```ts
	const stats = resolveEarnObject(player?.stats);
	if (stats) extras.stats = stats as EarnStats;
	const stickers = resolveStickers(player?.stickers);
	if (stickers) extras.stickers = stickers;
	const quests = resolveEarnObject(player?.quests);
	if (quests) extras.quests = quests as EarnQuests;
	const earn = resolveEarnObject(player?.earn);
	if (earn) extras.earn = earn as EarnMark;
```
5. `playerSave`: widen the `player` parameter type to `Partial<Pick<Player, 'research' | 'treasure' | 'stats' | 'stickers' | 'quests' | 'earn'>>` and, before `return save;`:
```ts
	// An earn field over the API cap is left out of THIS save: the API keeps its stored copy (keepStoredExtras), so nothing is lost and no 400 loops.
	if (player.stats !== undefined && withinCap(player.stats)) save.stats = structuredClone(player.stats);
	if (player.stickers !== undefined && withinCap(player.stickers)) save.stickers = [...player.stickers];
	if (player.quests !== undefined && withinCap(player.quests)) save.quests = structuredClone(player.quests);
	if (player.earn !== undefined && withinCap(player.earn)) save.earn = structuredClone(player.earn);
```
Update the doc comment of both functions with one sentence about the earn fields.

`src/persistence/dual.ts`:
- Extend the existing import of `resolvePlayerExtras` from `../game/player-extras` with `EARN_PLAYER_FIELDS`.
- In `samePlayerAndMode`, after the raw compare line add:
```ts
	for (const f of EARN_PLAYER_FIELDS) if (!sameJson(pa[f], pb[f])) return false;
```
- In `fillMissingFrom`, after the `treasure` block:
```ts
	for (const f of EARN_PLAYER_FIELDS) {
		if (player[f] === undefined && cloudCopy.player?.[f] !== undefined) (player as Record<string, unknown>)[f] = cloudCopy.player[f];
	}
```
Extend the two doc comments with one sentence each.

`src/net/protocol.ts:60`: extend the `Pick` to `'inventory' | 'tools' | 'hotbar' | 'selected' | 'stats' | 'stickers' | 'quests' | 'earn'`.

`src/main.ts`: after `player.treasure = extras.treasure;` add
```ts
		// Earn fields (earn-every-block spec §5): undefined until an earn world writes them.
		player.stats = extras.stats;
		player.stickers = extras.stickers;
		player.quests = extras.quests;
		player.earn = extras.earn;
```
and in `extrasNow` (multiplayer, line ~908) add, after `research`:
```ts
				...(player.stats !== undefined ? { stats: structuredClone(player.stats) } : {}),
				...(player.stickers !== undefined ? { stickers: [...player.stickers] } : {}),
				...(player.quests !== undefined ? { quests: structuredClone(player.quests) } : {}),
				...(player.earn !== undefined ? { earn: structuredClone(player.earn) } : {}),
```
(The wiring test above matches exactly these texts: keep the spelling.)

- [ ] **Step 4: Run the tests, the old suites, the type check**

```bash
rtk proxy npx vitest run src/game/earn-fields.test.ts src/persistence/earn-fields.test.ts src/game/earn-wiring.test.ts --reporter=verbose --silent=false 2>&1 | tail -15
rtk proxy npx vitest run src/game src/persistence src/net src/data --silent=false 2>&1 | tail -10
npm run typecheck 2>&1 | tail -4
```
Expected: the new tests PASS; the old suites match the baseline; the type check is clean (it also checks the test files). The existing exact-equal tests (`player-extras.test.ts:20`, `persistence.nopack.test.ts`) stay green: that proves the fields are absent in a world that is not an earn world.

- [ ] **Step 5: Mutation check (one fault per gate; each must go red)**

Gate 2 found that "truthiness" mutants of `=== undefined` cannot go red (`{}` and `[]` are truthy). Use these. Do each, run `rtk proxy npx vitest run src/game/earn-fields.test.ts src/persistence/earn-fields.test.ts src/game/earn-wiring.test.ts --silent=false 2>&1 | tail -6`, then restore:
1. `resolvePlayerExtras`: delete the `quests` block. Expected RED: `keeps quests`.
2. `playerSave`: delete the `earn` line. Expected RED: `writes earn` and the round trip.
3. `samePlayerAndMode`: loop over `['stats', 'stickers', 'earn']` only. Expected RED: `a newer local copy that only gained quests wins`.
4. `fillMissingFrom`: change the condition to `(player[f] === undefined || isEmpty(player[f])) && ...` with a local `isEmpty = (v: unknown) => typeof v === 'object' && v !== null && Object.keys(v).length === 0`. Expected RED: `an empty ... REPLACES the cloud value`.
5. `withinCap`: change `<=` to `<`. Expected RED: `exactly 32768 bytes is kept` for every field.
6. `jsonBytes`: change to `JSON.stringify(v).length`. Expected RED: `the cap counts bytes`.
7. `resolveEarnObject`: change `structuredClone(raw)` to `raw`. Expected RED: `keeps ..., as a copy`.
8. `main.ts`: remove one `player.<f> = extras.<f>;` line, or one `extrasNow` spread. Expected RED: the wiring test of that field.
9. `EARN_FIELD_MAX_BYTES` set to 65536. Expected RED: `the client cap equals the API cap`, the cap tests.

- [ ] **Step 6: Commit**

```bash
test "$(git branch --show-current)" = earn-blocks || { echo WRONG BRANCH; exit 1; }
git add src/persistence/adapter.ts src/game/player.ts src/game/player-extras.ts src/persistence/dual.ts src/net/protocol.ts src/main.ts src/game/earn-fields.test.ts src/persistence/earn-fields.test.ts src/game/earn-wiring.test.ts
git status --short
git commit -m "feat(earn): the four earn save fields pass through every client gate

stats, stickers, quests and earn are kept by resolve, save, the dual compare
and fill, and the multiplayer extras. They stay absent in every world today.
A field over 32 KiB is dropped on load and left out of a save.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

## Task 10: Phase gate

**Files:** none changed (fixes found here are separate commits).

- [ ] **Step 1: Full runs against the baseline**

```bash
B=/tmp/claude-1000/-home-julien-Projects-Minicraft/0294ec98-b445-477e-a371-94cc97127599/scratchpad/baseline
rtk proxy npx vitest run --reporter=json --outputFile=$B/root.after.json > /dev/null 2>&1
rtk proxy npx vitest run -c vitest.nopack.config.ts --reporter=json --outputFile=$B/nopack.after.json > /dev/null 2>&1
rtk proxy npx vitest run -c vitest.shipped.config.ts --reporter=json --outputFile=$B/shipped.after.json > /dev/null 2>&1
for f in root nopack shipped; do echo "== $f"; node $B/compare.mjs $B/$f.json $B/$f.after.json; done
npm run typecheck 2>&1 | tail -3
(cd api && npx tsc --noEmit -p . 2>&1 | tail -3)
npm run build:modhost 2>&1 | tail -3 && ls -l dist-modhost/modhost.mjs
npm run test:bot 2>&1 | tail -5
```
Expected: `compare.mjs` prints `0 regressions; 0 new red tests` for all three configs (a new test that is red counts: gate 2 found a first version that did not see it). Read the `after:` line too. For any regression, run that test alone: if it passes alone it is flaky (note it); if it fails alone it is ours: fix it in its own commit or stop and report. The type check is clean. The API check prints only the `maxmind` line. `build:modhost` exits 0 and the size is about 545 kB (baseline 527 kB, plus the research rows only). If it is above 570 kB, `research.ts` imports too much: stop. `test:bot` passes (`research.ts` and `inventory.ts` are on the bot SDK allow-list).

- [ ] **Step 2: Measure the site bundle**

```bash
npx vite build --outDir /tmp/claude-1000/-home-julien-Projects-Minicraft/0294ec98-b445-477e-a371-94cc97127599/scratchpad/dist-after 2>&1 | tail -6
```
Write down the main chunk size. At gate 2 the first draft added 73 kB to the 1,090 kB chunk; the research-only split should add about 18 kB. This is information for Julien, not a gate. Do not run `npm run build` (it also runs `postbuild` checks on `dist/`, which this step does not need).

- [ ] **Step 3: Read the flag chain by eye**

```bash
grep -n "EARN_ALL" -r src | grep -v test
grep -n "earnWorld\|devEarnOverride" -r src | grep -v test
```
Expected: `EARN_ALL` is defined in `flag.ts` and used only there. `earnWorld` is used only in `flag.ts` and `main.ts`. `main.ts` has no `'earn'` literal except the ternary. The wiring tests of Tasks 8 and 9 pin the two `main.ts` lines. State this in the report.

- [ ] **Step 4: Gate 2 for the next plan**

This plan was reviewed by four lenses before it was built (rigour, engine, order, executor), and again after its repair. The next plan (R1 phase 3, Craft screen) gets its own gate 2.

- [ ] **Step 5: Report**

Write to Julien, in STE: what merged (R0, phases 1 and 2), the real baseline numbers and the after numbers, the two bundle sizes, every NOT TRACED item, and the known gaps: (1) `main.ts` is pinned only by source-scan tests (the flip phase adds a smoke run that saves and reloads an earn world, using the dev override `localStorage['minicraft:earn'] = '1'` with the network blocked); (2) the coverage sample is 3 seeds; (3) R0 is committed and tested but not deployed until he says so; (4) the order rule: the API before the flip. Then the next plan to write is R1 phase 3 (Craft screen at scale).

---

## Self-review of this plan (written after the draft, against the spec; repaired after gate 2)

**Spec coverage.** Spec §5 R0 (schema, carry-over, `/health`, `deploy.sh`): Tasks 1-3. §3 content and §8 tests 1-3, 8a: Tasks 4-7. §2 rule, `CountMode`, `earnWorld`: Tasks 5, 8. §5 client gates: Task 9. §8 test 6 (persistence) and 8 (flag inert): Tasks 7, 9. Not covered here on purpose (later plans): §4.1 hotbar, new-world detection, `craftedBlockSlot`, §4.2 Craft screen, §4.3 tree view, §4.4 progress model, §5 gift, §6 assets, §7 docs, §8 tests 4, 5, 7, 8b, 8c, 9, 10, §9 phases 3-6, R2, R3.

**Placeholder scan.** The checker port is printed in full (Task 6, Step 4). The only copy-from-another-file instruction left is the first line of the Task 6 mutant table notes, which names ids to confirm by eye.

**Type consistency.** `CountMode`, `isCountedIn`, `earnCounted`, `earnCountedFrom`, `earnWorld`, `earnWorldFor`, `devEarnOverride`, `EARN_PLAYER_FIELDS` (the API constant in `schema.ts` and the client constant in `player-extras.ts` have the SAME name and value in two packages; a test pins the cap), `EarnDesign`, `EarnWorldInput`, `EarnCheckStats` (not `EarnStats`, which is the save type), `EARN_RESEARCH` and its siblings (in `earn-research.ts`), `EARN_RECIPES` (in `earn.ts`), `earnTab` are each defined in one task and used with the same signature later.

**Review Focus coverage.** Item 1: Task 2 (carry-over, replace) and Task 9 (Dual). Item 2: Tasks 1, 2, 9 (API cap, client load cap, client save cap). Item 3: Task 7 `ids.test.ts`. Item 4: Tasks 1, 9. Item 5: Task 5 `flag.test.ts` table.

**What gate 2 found, and what changed** (four lenses, each in its own scratch worktree, 2026-10-19): the worktree needs a real `node_modules`, `api/node_modules` and the atlas (Task 0); a `probe_` string in a comment breaks the production-build check from Task 8 (Task 5, a test); two "truthiness" mutants could not go red (Tasks 2, 9); `earn: {}` contradicted its own test (Task 9); the checker port was blind (Task 6, printed); a vacuous coverage test, a blind id test and a card-tab test (Tasks 4, 5, 7); the client save had no cap (Task 9); `research.ts` pulled all recipe rows into the mod host, +82 kB (Task 4 split); `main.ts` was uncovered although a source-scan precedent exists (Tasks 8, 9); the API-before-site order is a convention and the spec's "duplicate world" failure text was wrong (Task 3, spec §5); no dev way to see an earn world before the flip (Task 5); the kid-text lint (Task 4).

**Known weak points, stated.** (a) `main.ts` is pinned by source scans, not run. (b) The worldgen sample is 3 seeds: a rare block could be missed. (c) The ids used in mutants are read from the generated data by hand in Task 6. (d) `deploy.sh` flags are read at run time, not assumed. (e) An oversize earn field is left out of a save: the API keeps its stored copy, but a LOCAL-only world (no cloud copy) loses the local value of that field on the next save, and `extrasNow` (multiplayer) has no cap (the server ignores extras above 256 KiB, `server/internal/proto/proto.go:20`). Nothing writes these fields yet; the R2 plan must cap them where it writes them. (e) A repair pass can add defects of the kind it fixes: this repaired plan gets a second, narrower gate 2.
