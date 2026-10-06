# Geotags — design

Status: revised after gate 1 · Branch `geotags` (worktree `.claude/worktrees/geotags`, on `staging` 1d4f37b, which
includes `planet`, `CLIENT_VERSION = 2`) · 2026-10-05

## 1. What and why

The bots that build places (city, smartcity, mansion, roman, village, estate…) lay down roads and buildings, but
they cannot tell each other, or the maps, what they made. A bot that lays roads cannot say "this road ends here";
a bot that builds houses but no roads cannot say "this house's door is here". Julien wants a shared, persistent
annotation layer: **geotags**.

A geotag marks a **3D box** (a single block, a road segment, a whole building) and carries a **JSON payload**: a
small documented core (type, tagger, visibility) plus freeform fields bots read, including via AI. A tag is
either **invisible** (data for bots) or **visible** (also drawn on the minimap and the M world map for players).

First consumers: the build bots tag road segments, intersections, unconnected road ends and building doors; a
later bot reads them and connects roads. Users may get to create tags later; this spec only prepares for it.

Decisions made by Julien (2026-10-05, this session):

- **Multiplayer only.** Single-player is unchanged (build-only): no store, no save-format field, no UI.
- **Server-native.** Tags live in the multiplayer server's SQLite and travel over the wire protocol (not in the
  bots' local files, not hidden in `extras` or marker blocks).
- **Only the tagger can edit or remove a tag.** Others coordinate by adding their own tags that reference the
  first one (`data.refs`), never by editing it (§3.7 defines how "open" and "closed" work on top of that).
- **Invisible tags go only to bot clients** (`hello.bot = true`); visible tags go to every client that opts in.
- **Scope of bot work:** the SDK, the docs and one reference producer (the city bots). The road-linker bot is
  out of scope.
- **No toggle key** on the maps: a tag is drawn iff `visible`, so the bots decide what Noah sees; tags default to
  invisible. (Gate 1 added a tiny site-side kill switch, §4, that Julien can use if a bot misbehaves.)
- **Rollout:** server first, then bots and site; no `MC_MIN_CLIENT` bump; Julien runs every deploy.
- This is the explicit approval for the protocol and server change that `docs/bot-builders-guide.md` Rule 5
  ("no change to game or server behaviour") otherwise forbids; the guide is updated to record it. Removing a tag
  is a delete of bot annotation data only (bot-only, tagger-only); it is not a world or kid-content delete and
  does not reopen the "no delete anywhere" rule.

### Non-goals

Single-player tags; players creating or editing tags; a map toggle key or legend UI; the road-linker bot; tag
history or undo; real authentication (identity stays "the name the server relays", §3.4); per-tag permissions
beyond tagger-only; spatial indexing beyond what a few thousand boxes need; wrapping in z; any change to block,
snapshot or `extras` formats; moderating label wording; deploying anything.

## 2. Vocabulary

- **Tag:** one geotag. **Tagger:** the player (by `NameKey`) that created it.
- **Box:** inclusive integer block bounds `x0,y0,z0,x1,y1,z1`.
- **Seam box:** a box with `x0 > x1`; it covers x0..511 and 0..x1. (The server only hosts generator 3 and 4
  worlds, `supportedGen = {3, 4}`, and every such world wraps east–west, so there is no "non-wrap world" branch.)
- **Footprint:** a box seen from above (x and z only), what the maps draw.
- **Opted-in client:** a client whose `hello` carries `tags: true`.
- **Open / closed road end:** see §3.7.

## 3. The tag and the server

### 3.1 The tag on the wire

One JSON shape, used everywhere (`tags` pages, `tag`, the `tag-ack` body):

```
Tag {
  id: int, type: string, key: string,
  box: [x0, y0, z0, x1, y1, z1],        // six integers
  visible: bool, label: string,
  tagger: string,                       // the tagger's NameKey
  by: string,                           // the tagger's display name
  rev: int, created: int, updated: int, // rev starts at 1; times are unix ms
  data: object                          // always an object ({} when empty), never null
}
```

| Field | Rules |
|---|---|
| `id` | Server-assigned positive integer, unique across the whole server, **never reused** (§3.6). |
| `type` | `[a-z0-9-]{1,24}`. Open set; §3.8 lists the standard types and their required `data`. |
| `key` | Optional, `[A-Za-z0-9._/:-]{1,64}`, **unique per tagger per world** (§3.5). The stable name a producer finds its own tag by. |
| `box` | See 3.2. |
| `visible` | Default `false`. |
| `label` | Optional, ≤ 32 characters (**runes**), only letters, digits, space and `. , : ; ' # ( ) / & + -` (no emoji, no control characters). Never interpreted as markup. Wrong characters → `bad-label`. |
| `tagger`, `by` | Stamped by the server from the sender. A client-supplied value is ignored. |
| `data` | A JSON object, **compacted, ≤ 4 KiB UTF-8 bytes** as stored. Conventions: `data.refs` is an array of tag ids this tag relates to. Freeform otherwise (types in §3.8 add required fields). Not an object / too big → `bad-data` / `too-big`. |

Tags carry no secrets: any `bot: true` client can read every tag (3.4). A tag is a **claim at the time it was
written**. The world can change afterwards (a kid removes a road), so a consumer checks the blocks before acting
and the tagger keeps its own tags current (§5).

### 3.2 Box validity

All six values are integers (a `1.5` is `bad-box`, not a protocol error, see 3.5). `0 ≤ x ≤ 511`, `0 ≤ z ≤ 511`,
`0 ≤ y ≤ height − 1`; `y0 ≤ y1`, `z0 ≤ z1`. Either `x0 ≤ x1` or `x0 > x1` (a seam box). The span on each axis is
≤ 256 blocks, where the x span is `((x1 − x0 + 512) mod 512) + 1`. The span cap exists so that a client can place
a box by its **centre** and choose one nearest image of it (`nearImageX`); with a span of 256 and the 48-block
minimap radius at most one image of a box is ever on screen. Invalid → `bad-box`. Go and TS share one file of
box test vectors (seam, 256-span, y bounds, non-integers) that both test suites load, so the two implementations
cannot drift.

### 3.3 Limits

Per world: 4,000 tags and 2 MiB of `data`. Per tagger per world: 2,000 tags and 1 MiB of `data`. All byte limits
are UTF-8 bytes of the compacted `data`. A `tag-set` that would exceed any of them gets `full`; an update that
fits within the tag's existing budget always succeeds. There is no per-connection rate limit (the server has none
today), so: a replace that changes nothing (same type, key, box, visible, label, data) is **ignored**: no `rev`
bump, no broadcast, the ack says `ok` with the current tag; and the SDK keeps at most 4 tag requests in flight.
The caps were sized against the real bots: the biggest city a bot builds is about 100–120 tags per district
(40 segments, 25 intersections, 16 doors and the rim ends); the plan measures it and records the numbers in
`docs/geotags.md`.

### 3.4 Identity and permissions

The server has no accounts. A player is known by `NameKey` (NFC-lowercased name), and `bot` is self-declared.

- **Who may write:** only clients with `hello.bot = true` **and** `hello.tags = true` may `tag-set` / `tag-rm`;
  anyone else gets `denied`. (Letting players write later is one server condition.)
- **Ownership:** `tag-set` with an `id`, and `tag-rm`, require the sender's `NameKey` equals the tag's `tagger`;
  otherwise `not-yours`. A bot that reconnects or takes over its own name keeps its tags.
- **Reads:** any opted-in client receives visible tags; only opted-in `bot: true` clients receive invisible ones.
- **Accepted weakness, stated plainly:** `bot` is a self-declared flag and the token is shared. A player (or any
  client) can claim `bot: true`, read invisible tags, and — while a bot is offline and its name is free — take
  that bot's name and edit or remove its tags. That is acceptable for a private two-family server: tags are
  advisory data, not a security boundary.

### 3.5 Wire protocol (additive; `proto` stays 1; no `MC_MIN_CLIENT` bump)

Client → server:

- `tag-set {rid, id?, type, key?, box, visible?, label?, data?, expectRev?}`
  - Without `id`: creates a tag; **if `key` is given and the sender already has a tag with that `key` in this
    world, it replaces that tag instead** (so a retry or a restarted producer can never duplicate). With `id`:
    replaces that tag. A replace is **total** (type, key, box, visible, label, data are all taken from the
    message; an omitted `visible` is `false`, an omitted `data` is `{}`). With `expectRev` the replace fails with
    `stale` unless the stored `rev` equals it.
  - The decoder reads `rid` first and takes the numeric box leniently, so every request gets an ack even when the
    body is malformed (`bad-msg`, `bad-box`, …). A frame that is not JSON at all is dropped like today's.
- `tag-rm {rid, id}`.

Server → client (only to opted-in clients):

- `tag-ack {rid, ok, tag?, err?}`: the reply to every `tag-set` / `tag-rm`; on success `tag` is the stored tag.
  `err` is one of `denied`, `not-yours`, `no-such-tag`, `bad-msg`, `bad-box`, `bad-type`, `bad-key`, `bad-label`,
  `bad-data`, `too-big`, `full`, `stale`. A rejection never closes the connection.
- `tags {tags: [Tag…], last}`: the full list the client may see, **sent as part of the join** (§3.6), as pages
  of ≤ 128 KiB; `last: true` on the final page (which may be empty, `tags: []`, never `null`).
- `tag {tag}`: an upsert, to every opted-in client entitled to the new state. The tagger's own broadcast is
  queued **before** its `tag-ack`, so `world.geotags.get(id)` works when the promise resolves; the SDK dedupes by
  `(id, rev)`.
- `tag-gone {id}`: removal, to every opted-in client that could have seen the tag. Visibility flips: visible →
  invisible sends `tag-gone` to non-bot clients and `tag` to bot clients; invisible → visible sends `tag` to
  non-bot clients.

Capability: `hello.tags: true` opts in; `welcome.tags: {maxPerWorld, maxPerTagger, maxData, maxBytesWorld,
maxBytesTagger}` (the 3.3 numbers) is sent **only** to opted-in clients and only by a server that supports tags,
so the SDK can fail fast with `unsupported` against an old server (which ignores `hello.tags` and silently drops
`tag-set`: checked in `conn.go`, the hello decoder does not reject unknown fields). The server stores the opt-in
and `bot` flags on `Player` from the **new** `hello` before any page is built, including on takeover.

The wire lives in four places kept in sync by the existing tests: `src/net/protocol.ts` + `wire-fields.ts`,
`server/internal/proto/proto.go` (+ `testdata/fields.json`, golden fixtures, `wireRoots`), `docs/protocol.md`.
All frames are encoded with HTML escaping off, so a `data` of 4 KiB is ≈ 4 KiB on the wire.

### 3.6 Storage, ids and delivery

- A `geotags` table in `store/store.go`'s `schema` (`CREATE TABLE IF NOT EXISTS`, no migration): `id INTEGER
  PRIMARY KEY AUTOINCREMENT`, `wid`, `tagger`, `by`, `type`, `key`, six box columns, `visible`, `label`, `rev`,
  `created`, `updated`, `data`; unique on `(wid, tagger, key)` where `key != ''`; indexed by `wid`. No `CHECK`
  constraints (one bad row would roll back the block edits in the same flush). `LoadTags` loads with the world
  and a load error fails the load. `DeleteWorld` deletes its rows in the same transaction. `VACUUM INTO` backups
  copy the table (the backup test asserts it).
- **Ids are never reused.** The registry holds one atomic counter, seeded at startup from
  `max(sqlite_sequence, MAX(id)) + 10,000`; the hub's per-world goroutine takes ids from it. (`AUTOINCREMENT`
  covers the "highest row deleted, then restart" case; the +10,000 covers an id assigned in memory whose row never
  flushed before a crash.)
- **Durability and removal.** The hub keeps a dirty set of tag ids. At flush time a dirty id still in memory is
  upserted and one that is gone is `DELETE`d, in the same transaction as the cells (`FlushBatch` gains
  `Tags []TagRow` and `TagDel []int64`; `batch()` counts the tag set as "something to write", so a tag-only
  change is flushed). A create followed by a remove inside one flush writes nothing. Acks are sent before the
  flush, as block edits are: a crash within about a second loses recent tags and removals, as it does blocks.
- **Joining a full world works.** Everything in the join is one `run()` step: `welcome`, snapshot, then **all
  `tags` pages, then subscribe**. The pages are **forced** frames, exempt from the 1 MiB send queue the same way
  the snapshot frame is (a new `Sender` method next to `SendSnapshot`, implemented by `Conn` and the hub's
  `fakeSender`): gate 1 measured that a world at the 2 MiB budget needs ≈ 2.5 MB of pages and that paced pages
  fail the queue cap. Because the step is atomic, no `tag` or `tag-gone` can interleave with the pages, so a page
  can never resurrect a removed tag; `last` is only a client readiness flag. Live `tag` / `tag-gone` frames are
  ordinary queued frames (the same slow-client policy as edits).
- Tag messages share the world's inbox with edits; a test checks that edit latency holds during a burst of
  tag requests.
- **Housekeeping.** No client path clears a retired bot's tags (only the tagger may remove). `server/README.md`
  gets an operator recipe: stop the server with SIGTERM, back up the database, then delete rows by `wid` and
  `tagger` with the `sqlite3` CLI (the hub serves the in-memory set, so deleting rows under a running server does
  nothing and the next update rewrites them; `wid` is reusable, so a manually deleted world's rows go too). It is
  documentation: no agent or test runs it, and tests never touch `~/minicraft-mp/mc.sqlite`.

### 3.7 Open and closed road ends (the convention that makes tagger-only edits work)

A `road-end` tag has `data.open: bool`. The **tagger** owns `open` and sets it `false` when it connects the end
itself (the city bots' own district connectors do this). **Anyone else** closes an end by adding a `link` tag
with `data.refs` containing the end's id (and the door or road it was connected to). A reader treats an end as
open iff `data.open` is true **and** no `link` tag references it. A tagger's `road-end` and `door` tags are
re-asserted by key on every start, so a stale `open: true` is corrected by its owner and never by guesswork.

### 3.8 Standard types

`docs/geotags.md` carries this table (it is part of the contract; bots written by different people must agree).
`data` fields in bold are required.

| Type | Meaning | Required `data` |
|---|---|---|
| `road` | one straight road segment | **`segment`** (id), **`dir`** (`n/s/e/w`), **`half`** (half-width) |
| `intersection` | where two roads cross | **`segments`** (ids) |
| `road-end` | an end of a road | **`segment`**, **`dir`** (outward), **`approach`** `[x,y,z]` (the cell just past the end), **`open`** |
| `door` | a building entrance | **`facing`** (`n/s/e/w`), **`approach`** `[x,y,z]` (the cell just outside), **`building`** |
| `link` | "these are connected" | **`refs`** (the ids it connects) |
| `building`, `district` | a whole building / district | none |

The server does not check these fields (it checks "object, ≤ 4 KiB"); the SDK exports builders that do, and the
producer uses them.

## 4. The site

- `MpClient` sets `tags: true` in `hello` and handles `tags`, `tag`, `tag-gone`. A small pure store
  (`src/net/geotags.ts`) keeps the visible tags it is sent; it exists only in multiplayer. A reconnect rebuilds
  it from the fresh pages.
- **Kill switch:** the site draws tags only if `welcome.tags` was received and `localStorage` `mc.hideGeotags` is
  not `"1"` (documented in `docs/geotags.md`); one condition, so a misbehaving bot can be silenced on a device.
- **Minimap** (`src/ui/minimap.ts`): each visible tag draws as a rectangle (footprint) in a per-type colour from a
  fixed 8-colour palette (hash of `type`), **inside the same translate/rotate/clip block as the terrain**, so it
  rotates with the player and is clipped to the minimap circle for free. (`toMap` pins to the rim and must not be
  used for rectangle corners.) It is placed by box centre with `nearImageX`, so a seam box is right across the
  seam, culled by bounding box first; a large box (a district) draws as an outline plus a faint fill so it cannot
  cover the whole minimap. No label.
- **M map** (`src/ui/world-map.ts`): the same footprint; the label (if any) is drawn once zoomed in. A seam box
  is **split** into two rectangles, `[x0, 512)` and `[0, x1 + 1)` (the view is a single non-repeating image, so
  drawing at x ± 512 would land in the dark margin). No hover tooltip in this release (type and tagger are
  developer jargon). Players' markers are unchanged.
- y is not used for drawing. Nothing about tags changes gameplay.

## 5. The bot SDK and the bots

`packages/minicraft-bot` (public API in `index.ts`, additive; the guard plugin's allowed files list and the
bundle guard stay green):

- **Writes:** `client.tag({type, key?, box, visible?, label?, data?}) → Promise<GeoTag>` (resolves with the
  stored tag from the ack), `client.tagMany(list)` (pipelined, ≤ 4 in flight, order kept, per-item result),
  `client.updateTag(id, patch)` (read-modify-write on the SDK side, sends `expectRev`), `client.removeTag(id)`.
  Rejections carry the ack `err`, or `unsupported` against a server whose `welcome` has no `tags`. Calls are never
  retried automatically; because `key` makes create idempotent the caller may retry safely.
- **Reads:** `world.geotags.get(id)`; `world.geotags.query({type?, tagger?, visible?, key?, keyPrefix?, within?,
  near?: {x, y, z, r}})` (wrap-aware); `world.geotags.referencing(id)`; `world.geotags.nearest(point, filter)`;
  `world.geotags.ready` (a promise that resolves on the `last` page; a query before it is partial and the SDK
  says so); `world.geotags.on('set' | 'remove', cb)`. **On reconnect the store diffs the fresh list against the
  old one and fires `set` / `remove` for what changed**, so a bot never keeps a ghost.
- **Helpers (pure, no engine imports):** `boxOf(cells)`, `boxContains`, `boxOverlaps`, the standard-type
  builders of §3.8. One pure module (`src/net/geotag-box.ts`) holds the wrap-aware box maths for the site and the
  SDK, allowed by the bundle guard.
- `hello` carries `tags: true` automatically.
- `bots/src/port.ts` mirrors it (`Body.tag/tagMany/updateTag/removeTag`, `WorldView.geotags`); the fake port in
  `bots/test/` gains the same methods, including seam-aware `query`, and the port-parity test is the arbiter.

**Reference producer** (the city bots in `bots/src/build/`, via a pure mapping module with its own tests):

- Emits `road`, `intersection`, `road-end` and `door` tags, **invisible**, after the element is **done** (never
  for an abandoned or partly skipped one), as part of the element's completion step. Key format
  `<town-id>/<element-id>/<role>` (segment ids repeat across districts, so the town id is part of the key).
- On start (and on reconnect, after `world.geotags.ready`) it reconciles: re-asserts the tags of every `done`
  element and **sweeps** its own tags (by `tagger`) whose town or element no longer exists in its state.
- When the city bot's own connector joins a district to the last, it sets that end's `open: false` (§3.7).
- **Best-effort, never fatal:** a `tag` rejection that retrying cannot cure (`unsupported`, `full`, `denied`,
  `not-yours`, any other code, or a join that never completes) is logged once and tagging is switched off for the
  session. `timeout` and `closed` (SDK-only: no ack in time, a reconnect rejecting what was in flight) say nothing
  about the server, so they are **not** sticky: the producer logs `geotags-retry`, leaves tagging on, abandons the rest
  of that job, and the next sync or reconcile redoes the missing work (tags are keyed, so redoing is safe). Nothing
  here ever throws into the build loop. A test makes the fake port
  reject every tag call and shows the build still finishes. (This matters in rollout: merging the bots before the
  server, or rolling the server back, must not crash a live city bot.)

## 6. Tests, build order and rollout

Named red breakage for every test (the Anvil rule; reviewers run them, they do not read them):

- **Go (`-race`):** every `err` code (including a float box and a missing `rid`), ownership, `key` idempotence,
  `expectRev`, no-op replace, caps, visibility flips (all four transitions × bot / non-bot), takeover that
  changes `bot` / `tags`, tag-only change flushed with no `pos` / edit, create+remove in one flush and in
  separate flushes, restart after removing the highest id (the next id is larger), `DeleteWorld`, backup contains
  the table, a join of a world filled to every cap with a **slow reader** on the real `Conn` (no 4002; the pages
  total more than 1 MiB, asserted as a precondition), edit latency during a tag burst.
- **Opt-in:** a connection test on the real hub: an old client and a **bot that did not opt in** receive nothing,
  with a positive control (an opted-in client in the same world receives); each of the three send paths (`tag`,
  `tag-gone`, the pages) named. Old server: a truly unknown `hello` field is ignored, and the SDK's `unsupported`
  path is tested against a `welcome` without `tags`.
- **Protocol:** the field / doc / golden tests (`wireRoots`, `fields.json`, `sampleMessages` with every optional
  field set, `WIRE_FIELDS`, the message-type lists); omitted `data` and an empty page encode as `{}` / `[]`.
- **Vitest:** the store and its reconnect diff, the shared box vectors, the footprint maths for both maps across
  the seam, the SDK (queries, `ready`, in-flight cap) and the producer mapping (done-only, sweep, best-effort).
- **mp e2e:** one scenario: a bot sets one visible and one invisible tag; a player sees only the visible one; the
  tagger updates it; another bot is refused `not-yours`; a SIGTERM restart keeps the tags. (The scenario says
  which kind of restart it tests.)

**Build order (for the plan):** phase 0 (serial): the wire contract in all four places, the box vectors, docs
protocol. Phase 1 (parallel, disjoint files): 1a server + store + hub, 1b SDK, 1c site store + maps. Phase 2
(serial): `port.ts` + fake port, then the city producer. Phase 3: the e2e scenario, then `docs/geotags.md`,
`multiplayer.md`, `bots.md`, `bot-builders-guide.md` (Rule 5 note), `map.md`, `server/README.md`. Shared files
(`protocol.ts`, `proto.go`, `fields.json`, `docs/protocol.md`, `main.ts`, `port.ts`, `mp-e2e.ts`) each have one
owner per phase.

**Rollout (Julien runs).** Planet went live on 2026-10-05 (`MC_MIN_CLIENT=2`), so geotags ships **after** it (the
branch contains planet's wrap and gen-4 semantics). The runbook adds `cp -n mcserver mcserver.bak-pregeotags` before the server step, so a geotags-only
rollback never restores the pre-planet binary. Order: server, then bots and site. No `MC_MIN_CLIENT` bump: every
mixed pair was checked (old server: tags ignored, SDK says `unsupported`, the producer carries on; old site and
old bots are never sent a tag message). Rollback is harmless: the extra table is ignored by an old server and its
rows return on the next upgrade, which is intended.

## 8. Planning amendments (2026-10-05, from drafting and testing the plan)

These settle points the spec left open; the plan implements them.

- **`denied` vs silence.** A client that did not opt in (`hello.tags`) gets **no** ack and no tag message at all.
  An opted-in client that is not a bot gets `denied`.
- **Flush and the unique index.** A flush that moves or swaps a `key` between two of one tagger's tags would trip
  the `(wid, tagger, key)` unique index and roll back the cells in the same transaction, so the store clears every
  key in the batch before upserting.
- **Silent cases.** Replacing by `id` with a `key` another tag of the sender holds is `bad-key`; `expectRev` on a
  create is `stale`; `tag-rm` of an id already gone is `no-such-tag` (a retrying SDK treats that as done); a
  missing or non-positive `rid`, or `tag-rm` without a positive `id`, is a `bad-msg` ack with `rid: 0`; an explicit
  `data: null` is `bad-data`; validation order is type, key, box, label, data, with `bad-data` before `too-big`;
  a wrong JSON type on `type`, `visible`, `label` or `id` is `bad-msg`; any malformed box is `bad-box`.
- **Frame order.** The server queues the broadcast (`tag` or `tag-gone`) before the requester's ack.
- **SDK semantics.** `query.within` is overlap, not containment; `ready` resolves immediately with
  `supported: false` on a server without tags and is re-armed on every reconnect; a reconnect to a server without
  tags empties the store (firing `remove` for each tag); `updateTag` merges top-level fields and replaces `data`;
  extra SDK-only error codes `timeout` and `closed` exist; `BotClient.nameKey` lets a bot find its own tags.
- **Box centre** is measured in block-edge units (a seam box 505..6 is centred on 0).
- **Producer.** "The city bots" means City and Smart City only (Village, Mansion, Roman are untagged). The sweep is
  by the producer's own districts: the bot's state gains an optional `pastTowns` list so finished districts are
  not swept; with no town in state at all it sweeps nothing. "That end" in §3.7 is a heuristic: the connector lands
  on a rim avenue, so it closes the new district's nearest end and the older district's nearest open end within 12
  blocks. The door tag's `building` is the element id.
- **Measured sizes** (4×4 grid, the biggest the bots build): 101 tags per district (40 roads, 25 intersections, 20
  road ends, up to 16 doors), 6,312 bytes of `data` in total; so the 2,000-tag per-tagger cap is about 19 full
  districts and the world's 4,000 about 39. A bot that fills its cap sees `full` and tagging stays off for the
  session.
- **Ids.** The first id on an empty database is 10,001.
- **Scenario number.** The e2e scenario is E17; its "player" is an SDK client with the bot flag stripped, and the
  restart is a SIGTERM (it tests the shutdown flush, not a crash).

### Gate 2 rulings (2026-10-05)

- **`data` stays on visible tags for everyone** (Julien: the site will use visible tags' data on the map eventually).
  The join cost is controlled by encoding each tag once and caching the bytes, not by stripping the wire.
- **The map code ships in this release** even though the first producers write invisible tags only.
- **`data` must be valid UTF-8**, or `bad-data`. (An invalid byte relayed in a text frame makes browsers close the
  socket, which would drop every site client that joins that world.)
- **Malformed boxes are always `bad-box`**, and `tag-set` / `tag-rm` use one decoder pair (`DecodeTagSet`,
  `DecodeTagRm`). The ack echoes `rid` when it is a positive integer, otherwise `0`. A `tag-rm` without a positive
  `id` is `bad-msg`.
- **`denied` goes only to an opted-in client that is not a bot.** A client that did not send `hello.tags: true` gets
  no ack and no tag message.
- **SDK:** `removeTag` resolves when the server answers `no-such-tag` (the tag is already gone); `timeout` and
  `closed` are not sticky for the producer (the next reconcile redoes the work), while `unsupported`, `full`,
  `denied` and `not-yours` are.
- **Producer:** a sweep never deletes the tags of a district its state does not know (it logs `geotag-orphan` and
  keeps them); it only removes tags of the current district whose element is gone. Closing an older district's end
  is idempotent (an end already closed is never replaced by the next-nearest one). The `road-end` `approach.y` is the
  standing cell (`plazaY + 1`), the same convention as `door`.
- **Each task creates its own scratch directory** for mutation sweeps; nobody lists or touches `minicraft-*` systemd
  units.
