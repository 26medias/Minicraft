# minicraft-bot

Write bots that join a Minicraft multiplayer world. A bot is a TypeScript program on Node. It shows up
in the world as **🤖 name**, walks, looks around, mines and places blocks, and sees what the kids do.

The SDK is built from the game's own code: the same world generator, snapshot codec, echo rule and
socket client. A bot's world matches what the kids see, block for block. The bundle is
`dist/index.js` (ESM, Node 22). Its types are one file, `dist/index.d.ts`.

## Quick start

### 1. Requirements

- **Node ≥ 22.** Node 22 has a built-in `WebSocket`, which the SDK needs.
- To run `.ts` files, use `tsx` (`npx tsx bot.ts`), or Node ≥ 22.18, which runs `.ts` directly.
- Add `@types/node` to the bot repo for the editor.

### 2. Build the SDK

In **the Minicraft checkout that contains this package** (branch `protocol` or later) — a merged
checkout, e.g. `~/Projects/Minicraft`:

```bash
npm run build:bot
```

Until this branch is merged, that checkout is the worktree instead:

```bash
cd /home/julien/Projects/Minicraft/.claude/worktrees/protocol
npm run build:bot
```

This writes `packages/minicraft-bot/dist/`. Rebuild after pulling Minicraft changes. A server that
needs a newer client refuses an old build with `OutdatedClientError` ("rebuild the SDK").

### 3. Make the bot repo

```bash
mkdir ../robo && cd ../robo
npm init -y
npm install --save-dev tsx @types/node
```

In `package.json`, add the dependency and `"type": "module"`. `file:` must point at the Minicraft
checkout that contains this package (branch `protocol` or later) — a merged checkout:

```json
{
	"type": "module",
	"dependencies": { "minicraft-bot": "file:../Minicraft/packages/minicraft-bot" }
}
```

or, until this branch is merged, the worktree directly:

```json
{
	"type": "module",
	"dependencies": { "minicraft-bot": "file:/home/julien/Projects/Minicraft/.claude/worktrees/protocol/packages/minicraft-bot" }
}
```

Then run `npm install`. Keep `"type": "module"`: the example uses top-level `await`. Without it, tsx
fails with "Top-level await is currently not supported with the cjs output format".

### 4. The server and its token

⚠ **Only point a bot at a server built from this branch or later.** An older server ignores `bot`:
the bot shows without 🤖, is listed online, can be a spawn target for kids (possibly mid-air or
inside stone), and blocks world deletion. Deploy the server first.

- **The real server:** use the same static token the site uses. It is in `~/minicraft-mp/token` on
  the machine that runs the server.
- **A local test server** (recommended while writing a bot). This runs on port 18080 with a temp
  database, so the kids' worlds are never touched. See [`server/README.md`](../../server/README.md).
  Run it from the same checkout that contains this package (branch `protocol` or later) — a merged
  checkout:

  ```bash
  cd ~/Projects/Minicraft/server
  DB=$(mktemp -d)
  env -u MC_GCS_BUCKET -u MC_MIN_CLIENT ~/.local/go/bin/go run ./cmd/mcserver -db "$DB/mc.sqlite" -addr 127.0.0.1:18080 -token e2e -gcs-bucket ''
  ```

  or, until this branch is merged, the worktree directly:

  ```bash
  cd /home/julien/Projects/Minicraft/.claude/worktrees/protocol/server
  DB=$(mktemp -d)
  env -u MC_GCS_BUCKET -u MC_MIN_CLIENT ~/.local/go/bin/go run ./cmd/mcserver -db "$DB/mc.sqlite" -addr 127.0.0.1:18080 -token e2e -gcs-bucket ''
  ```

  Create a world on it (in another terminal):

  ```bash
  curl -X POST -H 'Authorization: Bearer e2e' -H 'Content-Type: application/json' \
  	-d '{"name":"Bot test","seed":12345,"mustMine":false,"gen":3}' http://127.0.0.1:18080/worlds
  ```

  To play in it yourself, run the site with `VITE_MINICRAFT_MP_URL=http://localhost:18080
  VITE_MINICRAFT_MP_TOKEN=e2e npm run dev`. Pass these on the command line. Never put them in
  `.env.local`.

### 5. Find the world's uuid

`connect` takes the world's **uuid**, not its name:

```ts
const worlds = await bot.listWorlds(); // [{ uuid, name, mustMine, createdAt, online }]
const uuid = worlds.find((w) => w.name === 'Bot test')!.uuid;
```

### 6. A companion bot (`bot.ts`)

⚠ **Never give a bot a kid's name.** Player records are keyed by name: a bot that joins as "Noah"
while the real Noah is offline takes over his saved position and extras (inventory, tools,
hotbar) as its own, and while the bot is online, Noah gets 4009 `nameTaken` if he tries to join.
Give bots their own names — a `Robo` prefix (`Robo`, as below, `RoboFriend`, …) is a good habit.

```ts
import { BotClient, BlockedError, EYE_HEIGHT } from 'minicraft-bot';

const bot = new BotClient({ url: 'http://127.0.0.1:18080', token: 'e2e', statePath: './robo-state.json' });
const uuid = (await bot.listWorlds())[0].uuid;
const { world } = await bot.connect({ world: uuid, name: 'Robo', skin: 'enderman' });
bot.on('close', (code) => { console.log('closed', code); process.exit(0); });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
for (let n = 0; ; n++) {
	try {
		const me = bot.pose();
		const kids = bot.players().filter((p) => !p.bot && p.hasPos);
		const dist = (p: { x: number; z: number }) => Math.hypot(p.x - me.x, p.z - me.z);
		const kid = kids.sort((a, b) => dist(a) - dist(b))[0];
		if (kid && dist(kid) > 3) {
			// Walk to 2 blocks short of the kid.
			const d = dist(kid), tx = kid.x - ((kid.x - me.x) / d) * 2, tz = kid.z - ((kid.z - me.z) / d) * 2;
			try {
				await bot.walkTo({ x: tx, z: tz });
			} catch (err) {
				if (!(err instanceof BlockedError)) throw err;
				const y = world.groundY(tx, tz, kid.y); // blocked: hop next to the kid (rare, and visible)
				if (y !== null) bot.move({ x: tx, y, z: tz });
			}
		}
		if (kid) bot.lookAt(kid.x, kid.y + EYE_HEIGHT, kid.z);
		if (n % 30 === 29) await bot.place(me.x + 1, me.y, me.z, 'oak_planks'); // false if refused
	} catch (err) {
		console.error(err);
	}
	await sleep(1000);
}
```

Run it with `npx tsx bot.ts`. Stop it with Ctrl-C: the server sees the bot leave within seconds.

## Conventions

- **Pose:** `{x, y, z, yaw, pitch}`. `y` is the **feet**; the eye is `y + EYE_HEIGHT` (1.6).
- **`yaw`** is in radians. Forward is `(−sin yaw, 0, −cos yaw)`, so facing a target takes
  `yaw = Math.atan2(−dx, −dz)`. `lookAt` does this for you.
- **`pitch`** is in radians. Positive looks up; it is clamped to ±π/2.
- Coordinates are world blocks. Every `BotWorld` method floors x, y and z, so `getBlock(10.7, 64.2, 3.9)`
  reads cell (10, 64, 3). The world is 512 × 512 blocks and 256 high.
- **Planet worlds:** worlds with `gen` ≥ 3 wrap east–west (`world.wraps`): x = 511 is next to x = 0,
  every x the SDK returns or sends is canonical (0 … 511), `place`/`break` accept any x, and
  `walkTo`/`flyTo` go the short way round. Use `wrapDeltaX(a − b)` for distances along x (exported).
  Older worlds keep their edges.
- `WALK_SPEED` is 5 blocks/s, the same as a kid walking. `FLY_SPEED` is 10 blocks/s, a kid flying at the
  default speed. `POS_EVERY_MS` is 100: the bot's pose is sent at most 10 times a second.

## `BotClient`

```ts
new BotClient({ url, token, bid?, statePath?, editGapMs? })
```

- `url` is the server's HTTP base (`http://…` or `https://…`).
- `bid` is the browser id. By default it is the one saved in `statePath`, or else `bot-<hash of name>`.
  It stays the same across restarts, so a bot that crashed and restarts isn't refused as "name taken".
- `statePath` is a JSON file holding `{bid, world, journal}`. Set it: then `revert()` still works after a
  restart. The journal belongs to one world; connecting to another world starts a new journal (with a
  warning), so one world's edits are never reverted in another.
- `editGapMs` (default **150**) is the minimum time between two edits, so a bot can't build faster than
  a kid can watch. It floors at **20 ms**: the kids' send queues cap at 1 MiB, and a flood of edits
  gets them kicked with 4002. `0` clamps to that floor rather than turning the gap off.

| Call | What it does |
|---|---|
| `connect({ world, name, skin })` | Joins. Resolves `{ you, spawn, players, world }` once the world is loaded **and** the bot's first pose is sent (before that, kids can't see it). |
| `listWorlds()` | `GET /worlds`. Bots are never listed in `online`. |
| `pose()` | The bot's own pose. |
| `players()` | Everyone else (never the bot itself): `{ id, name, skin, bot, x, y, z, yaw, pitch, hasPos }`. `hasPos: false` means they haven't sent a pose yet. |
| `move(pose)` | Sets the pose (a teleport). It is sent within 100 ms. A jump over 8 blocks snaps on the kids' screens. It cancels a walk or a flight. |
| `walkTo({ x, z }, opts?)` | Walks there in a straight line (see below). Resolves `'arrived'` or `'cancelled'`. `opts.speed` (0, 1], default 1, scales the per-pose step; outside that range it throws `RangeError`. |
| `flyTo({ x, y, z })` | Flies there in a straight 3D line, rising over what is in the way (see below). Resolves `'arrived'` or `'cancelled'`. |
| `lookAt(x, y, z)` | Turns the head toward a point. It only rotates. |
| `place(x, y, z, name, color?)` | Places a block (`color` `#RRGGBB` for a `lamp`), **replacing whatever is in the cell**, as the game's replace does. The replaced block is journaled, so `revert` puts it back. Resolves `true` when sent. |
| `break(x, y, z)` | Breaks a block instantly (to air). |
| `breakMany(cells)` | Breaks many cells (to air) as one batched edit, like a blast; resolves the cells broken. |
| `placeMany(cells)` | Places many blocks (`{x, y, z, name, color?, expect?}`) as one batched edit; skips what `place` refuses and any cell no longer holding `expect` (default air); resolves the cells placed. |
| `mine(x, y, z, ms?)` | Mines like a kid with bare hands: faces the block, the kids see cracks, waits, then breaks it. Resolves `true` when broken; `false` if the cell holds another block by then (a kid changed it: it is left alone). |
| `fx({ kind, x, y, z, … })` | Sends a raw effect, e.g. `{ kind: 'firework', x, y, z }`. |
| `journal()` | The bot's own edits, oldest first: `{ x, y, z, oldId, newId, t, oldColor? }` (`oldColor`: the lamp colour that was replaced). |
| `revert(sinceMs?)` | Undoes the bot's own edits (see below). |
| `on(event, cb)` | Events: `join`, `left`, `pose`, `edit`, `fx`, `leaving`, `close(code)`, `reconnect`. Returns an unsubscribe function. |
| `close()` | Leaves. Emits `close(1000)`. |
| `world` | The `BotWorld`. It stays the same object across reconnects. |

### Refusals resolve `false`; they never reject

`place`, `break` and `mine` **resolve `false`** when refused. They never reject for a refusal, so a
fire-and-forget call can't crash the bot with an unhandled rejection. Only programming errors throw:
`NotConnectedError` (called before `connect()` resolved, or after `close()`), a malformed colour, and a
NaN or infinite coordinate given to `move`, `walkTo`, `flyTo` or `lookAt` (`RangeError`).
Still wrap the main loop in `try/catch` and log, as the example does.

`place` refuses:
- an unknown name, `air`, and the `retired_*` ids;
- `bedrock`, because kids can't break it;
- blocks newer than the server's catalog;
- a cell outside the world;
- **a cell inside a kid's body.** A kid takes up x ± 0.3, z ± 0.3, from the feet to 1.8 above.
  Bots and players with no pose yet don't count.

`break` refuses bedrock and air. `mine` refuses anything a kid couldn't mine: air, water, lava and
bedrock. A new `mine`, a lost connection or `close()` cancels a mine in progress. The kids' cracks then
stop (`mine-stop`), and the mine resolves `false`. Just before it breaks, `mine` checks that the cell still
holds the block it started on; if a kid put something else there, it sends `mine-stop`, leaves the cell
alone and resolves `false`. `walkTo`, `flyTo` and `lookAt` don't cancel a mine.

While the bot is reconnecting, `place`, `break` and `mine` resolve `false`, and `walkTo` and `flyTo`
resolve `'cancelled'`.

### `walkTo` and its limits

- It walks a straight line at `WALK_SPEED`, one pose every 100 ms. The feet follow `world.groundY` at
  each step, and the bot faces the way it goes.
- It steps up at most 1 block, as a jump the kids can see: one pose rises 0.6 of the step in place, the
  next lands on it, so each step-up costs 1 extra tick (100 ms). The jump is only shown: `pose()` stays on
  the ground, so a `move(pose())` or a new `walkTo` mid-jump starts from there. It drops at most 2 blocks per step; a deeper drop continues over the next steps
  before it moves on.
- Full-block stairs are fine, up and down, straight or at an angle, and a staircase built along a
  diagonal. What stops it is a 2-block rise, e.g. walking into a stair's side: use `flyTo` there.
- It **rejects with `BlockedError { at, reason }`**: `'wall'` when the ground ahead rises more than 1
  block, or when the body can't fit into the next column; `'noGround'` when there is nothing to stand on
  within 64 blocks below (or the world edge). `at` is where it stopped.
- **It is not pathfinding.** It checks only the centre column, so it can clip wall corners. A wall
  higher than 1 block stops it. So does the shore of deep water, where `groundY` finds the bed far below.
- A new `walkTo` or `flyTo`, a `move`, a lost connection or `close()` resolves it `'cancelled'`. That is
  a resolve, never a rejection. `lookAt` and `mine` don't cancel it.

### `flyTo` and its limits

- It flies a straight 3D line to the feet position `{ x, y, z }` at `FLY_SPEED`, one pose every 100 ms,
  so it never moves more than 1 block per pose (nothing snaps on the kids' screens). It faces the target
  and ends exactly on it.
- The body (x ± 0.3, z ± 0.3, feet to 1.8 above) never enters a solid block. When the next step would,
  it moves across at the same height if it can, else drops toward the target's height if the way across
  is open there (under an overhang), else climbs straight up, 1 block per pose, until it can go on. It
  climbs at most 16 blocks above where the flight started, and never above the world top. After a climb
  it doesn't dive back down before it has moved across, so it doesn't bob up and down.
- It **rejects with `BlockedError { at, reason }`**: `'wall'` when it can't go on (a ceiling over a
  climb, an enclosure, a wall more than 16 high), and whenever it is straight above or below the target
  and the way is blocked: a target under a roof or an overhang (even one open at the side), or inside
  solid blocks. `'noGround'` for a target outside the world. It is not pathfinding either: it doesn't go around things, only over them.
- `walkTo` and `flyTo` share one movement: starting either cancels the other. A `move`, a lost
  connection or `close()` also resolves it `'cancelled'`. `lookAt` and `mine` don't cancel it.
- Landing is up to you: fly to `groundY` of the spot, then walk.

### The safety net: journal and `revert`

Every edit the bot makes is journaled `{ x, y, z, oldId, newId, t, oldColor? }`, in memory and in `statePath`. The
journal keeps the latest 10,000 edits.

`await bot.revert()` undoes them all, **newest first**. `await bot.revert(Date.now() - 5 * 60_000)`
undoes only the last 5 minutes (`sinceMs` is a `Date.now()` timestamp). The rules:
- A cell is restored only while it still holds what the bot put there, so **a kid's later change is
  never overwritten**.
- A solid block is not restored into a kid's body. That entry stays in the journal for a later
  `revert`.
- A lamp the bot replaced comes back with its colour.
- Revert's own writes are not journaled. They skip the edit gap.
- It resolves the number of cells restored.

### Reconnects

On a transient disconnect (the server restarting, a network blip), the bot probes `GET /worlds` at 1,
2, 4, 8 and 15 s, then rejoins. Then `world` is rebuilt in place (the same object), the pose is re-sent,
and `reconnect` fires.

It gives up **30 s after the first loss**, counted until the bot is back in the world: then it emits
`close` and stops. That includes a server that answers `GET /worlds` but keeps dropping the socket.
Fatal codes (see `connect`) stop at once.

If the server is restarted with a higher `MC_MIN_CLIENT` while the bot is connected, it's the
**reconnect** attempt that gets refused, not the original `connect()`: the bot's `close` event
fires with code **4004**, not an `OutdatedClientError` (that type is only thrown by `connect()`
itself, before the first welcome). Detect it with `bot.on('close', (code) => { if (code === 4004)
… })` and rebuild (`npm run build:bot`) before restarting the bot.

### `connect` errors

- `OutdatedClientError { ver, min }`: the server needs a newer client. Run `npm run build:bot`.
- `ReplacedError` (4001): the same name and bid joined from somewhere else.
- `ServerRefusedError { code, message }`: 4004 (protocol), 4005 (generator), 4006 (unknown world),
  4007 (bad token), 4008 (bad name: 1–16 letters, numbers and spaces), 4009 (the name is online from
  another bid). A connection lost before the welcome also rejects with this error.

## `BotWorld`

`BotWorld` is **read-only**. A bot changes the world only through `BotClient` (`place`, `break`,
`mine`, `revert`), so every edit passes the refusals, the edit gap and the journal.

| Call | What it does |
|---|---|
| `getBlock(x, y, z)` | The block id. The chunk is generated on first read. Outside the world it is `0` (air). |
| `blockName(id)`, `blockId(name)` | Converts between id and name. `blockId` returns `null` for an unknown name. |
| `isSolid(id)`, `isLiquid(id)` | Every catalog block is a full cube. Only air and the `retired_*` ids are neither solid nor liquid. |
| `groundY(x, z, nearY)` | The feet y of the first standable cell at or below `nearY + 2`: solid below, two free cells above. It scans at most 64 down, or returns `null`. It ignores a leaf canopy or a roof above a kid. In a lake it finds the **bed**. |
| `surfaceY(x, z)` | The topmost block that is not air or liquid, or −1. |
| `region(min, max)` | The ids of a box, bounds inclusive, as a `Uint16Array` indexed `(y−y0)·dx·dz + (z−z0)·dx + (x−x0)`. At most 32 per side (it throws beyond). A compact view for an AI. |
| `findNearest(name, from, radius)` | The nearest cell holding that block, or `null`. The radius is capped at 32. It generates every chunk in range first, so the answer doesn't depend on what was read before. |
| `isEdited(x, y, z)` | True when the cell is in the server overlay, or was written locally by this bot since the last reconnect. |
| `editedCellsInChunk(cx, cz)` | Every edited cell of chunk (cx, cz) (the union of the two above), in world coordinates. |
| `onBlockChange(cb)` | `cb(x, y, z, oldId, newId, by)`. Returns the unsubscribe function. |
| `raycastVoxel(world, origin, dir, max)` | (a function) The first solid cell along a ray, as the game aims. |

`onBlockChange` fires for:
- every remote edit that changed the world, with `by` = the author's player id;
- the bot's own writes, with `by === bot.you`.

The server echoes the bot's own writes back. The echo doesn't fire again. The exception is a kid's
write that landed on the same cell in between: the echo then puts the bot's block back, and it fires
once more. That is correct, since the cell really changed. `oldId` is `null` when the chunk wasn't
generated yet.

`blockNames(catalogMax?)` lists every block name a bot may use. `catalogMax` is the server's `welcome.catalogMax`; it defaults to
`CORE_CATALOG_MAX` (1009, the core catalog), so a bot lists no pack block unless it passes a bigger max. It lists no id above
`catalogMax`, and it hides the variants of a pack block (the facing and empty ids) and the item-only blocks. Other exports: `generateChunkBlocks(seed, gen, cx, cz)` (a
chunk's generated ids), `isSolidId(id)` and `isLiquidId(id)` (the catalog's rules as pure functions, the
same ones `world.isSolid`/`isLiquid` use), `CLIENT_VERSION`, `EYE_HEIGHT`, `WALK_SPEED`, `FLY_SPEED` and
`POS_EVERY_MS`. For planet worlds: `wrapX(x)` (any x into canonical [0, 512)), `wrapDeltaX(dx)` (an x
difference the short way round the seam), `worldWraps(gen)` (true for `gen` ≥ 3), `isKnownGen(gen)` (a
generator this SDK can build) and `NEWEST_GEN_VERSION` (the generator new worlds use). `worldSpawn(seed, gen)` is the world's generated spawn column (the point a `'first'` join
spawns at). `WORLDGEN_BLOCKS` is every block name the world generator places (a bot can mine only these);
`CRAFTED_ONLY` is every block name only crafting makes (never mined, never held by a bot): the core list plus the crafted-only
blocks of the packs compiled into the SDK (none today).

## Costs

- A chunk (16 × 16 × 256) takes about **30 ms for the first chunk, then roughly 2–9 ms per chunk**
  to generate. `findNearest` (≤ 25 chunks) is about **0.2 s**. The whole world (1,024 chunks) is
  about **6.5 s and ~350 MB** — about the server's 6 s silence limit, so **never scan the whole
  world in one synchronous call**. A bot only generates what it reads.
- Generation is synchronous, so a big enough scan can still block past the 6 s silence limit and
  get the bot dropped (it then reconnects). `region` and `findNearest` are bounded well below that.
- The bot runs no liquid or TNT simulation. The kids' games do that, and the bot sees the results as
  edits.

## Developing the SDK (Minicraft repo)

- `npm run build:bot`: the Vite build (with the import guard and env isolation), then the `.d.ts`
  rollup (`dts-bundle-generator`).
- `npm run test:bot`: the build, then the package tests (`packages/minicraft-bot/test`), then the
  consumer typecheck (`test/consumer`, nodenext and strict against `dist/index.d.ts`).
- The build fails with `GUARD: …` if the bundle would pull in `three`, an asset, `import.meta.glob`,
  or any module outside the allow-list in `src/guard-plugin.ts`. It never reads `.env*` files, and it
  never inlines `VITE_*` variables, so a token can't leak into the bundle.
