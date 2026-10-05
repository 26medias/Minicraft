# Geotags — design

Status: draft for gate 1 · Branch `geotags` (worktree `.claude/worktrees/geotags`, on `staging` 8815540) · 2026-10-05

## 1. What and why

The bots that build places (city, smartcity, mansion, roman, village, estate…) already lay down roads and
buildings, but they have no way to tell each other, or the maps, what they made. A bot that lays roads cannot
say "this road ends here"; a bot that builds houses but no roads cannot say "this house's door is here". Julien
wants a shared, persistent annotation layer: **geotags**.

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
  first one (`data.refs`), never by editing it.
- **Invisible tags go only to bot clients** (`hello.bot = true`); visible tags go to every client that opts in.
- **Scope of bot work:** the SDK, the docs and one reference producer (the city bots). The road-linker bot is
  out of scope.
- **No toggle key** on the maps for now: a tag is drawn iff its `visible` is true, so the bots decide what Noah
  sees. Tags default to invisible.
- **Rollout:** server first, then bots and site; no `MC_MIN_CLIENT` bump; Julien runs every deploy.
- This is the explicit approval for the protocol and server change that `docs/bot-builders-guide.md` Rule 5
  ("no change to game or server behaviour") otherwise forbids; the guide is updated to record it.

### Non-goals

Single-player tags; players creating or editing tags; a map toggle or legend UI; the road-linker bot; tag
history or undo; real authentication (identity stays "the name the server relays", see §3.4); per-tag
permissions beyond tagger-only; spatial indexing beyond what a few thousand boxes need; wrapping in z; any
change to block, snapshot or `extras` formats; deploying anything.

## 2. Vocabulary

- **Tag:** one geotag. **Tagger:** the player (by `NameKey`) that created it.
- **Box:** inclusive integer block bounds `x0,y0,z0,x1,y1,z1`.
- **Seam box:** on a wrap world (`genVersion >= 3`), a box with `x0 > x1`; it covers x0..511 and 0..x1.
- **Footprint:** a box seen from above (x and z only), what the maps draw.
- **Opted-in client:** a client whose `hello` carries `tags: true`.

## 3. The tag and the server

### 3.1 Fields

| Field | Rules |
|---|---|
| `id` | Server-assigned positive integer. Unique across the whole server, never reused. |
| `type` | `[a-z0-9-]{1,24}`. Open set; `docs/geotags.md` lists the standard types (`road`, `road-end`, `intersection`, `door`, `window`, `building`, `district`) and a bot may use others. |
| `box` | See 3.2. |
| `visible` | Boolean, default `false`. |
| `label` | Optional plain text, ≤ 32 characters, no control characters. Never interpreted as markup. |
| `tagger` | Server-stamped from the sender's `NameKey` (display name carried too). A client-supplied value is ignored. |
| `rev` | Starts at 1, +1 on every update. |
| `created`, `updated` | Server timestamps (unix ms), informational. |
| `data` | A JSON object, ≤ 4 KiB serialized. Freeform. Convention: `data.key` is a stable per-tagger string so a producer can find its own tag again; `data.refs` is an array of tag ids this tag relates to. The server validates "is an object, ≤ 4 KiB" only. |

Tags carry no secrets: any `bot: true` client can read every tag (3.4).

### 3.2 Box validity

All six values are integers. `0 ≤ x ≤ 511`, `0 ≤ z ≤ 511`, `0 ≤ y ≤ world.height − 1`; `y0 ≤ y1`, `z0 ≤ z1`.
`x0 ≤ x1`, or (wrap world only) `x0 > x1` meaning a seam box. The span on each axis is ≤ 256 blocks, where the
x span is `((x1 − x0 + 512) mod 512) + 1`. So a box can never be read two ways. Invalid boxes get `bad-box`.

### 3.3 Limits

2,000 tags per world; 1,000 per tagger per world; 2 MiB of `data` per world in total. Beyond any of them a
`tag-set` that would create a tag (or grow one) gets `full`. An update that fits in the existing budget always
succeeds. There is no per-connection rate limit (the server has none today); the caps bound the damage.

### 3.4 Identity and permissions

The server has no accounts. A player is known by `NameKey` (NFC-lowercased name), and `bot` is self-declared.
Therefore:

- **Who may write:** only clients with `hello.bot = true` may `tag-set` / `tag-rm`. Anyone else gets `denied`.
  (Letting players write later is one server condition.) A player can fake `bot: true`; that is accepted and
  documented: tags are advisory data, not a security boundary.
- **Ownership:** `tag-set` with an `id`, and `tag-rm`, require that the sender's `NameKey` equals the tag's
  tagger; otherwise `not-yours`. A bot that reconnects or takes over its own name keeps its tags.
- **Reads:** any opted-in client receives visible tags; only opted-in `bot: true` clients receive invisible ones.

### 3.5 Wire protocol (additive; `proto` stays 1)

Client → server:

- `tag-set {rid, id?, type, box, visible?, label?, data?}` creates a tag, or **replaces** the tag `id` entirely
  (type, box, visible, label, data) when `id` is given. (The SDK's patch is read-modify-write on its side.)
- `tag-rm {rid, id}`.

Server → client:

- `tag-ack {rid, ok, id?, rev?, err?}`: the reply to every `tag-set` / `tag-rm`. `err` is one of `denied`,
  `not-yours`, `no-such-tag`, `bad-box`, `bad-type`, `bad-data`, `too-big`, `full`. Rejections never close the
  connection (unlike an invalid edit batch, which closes with 4003).
- `tags {tags: [Tag…], last}`: the full list the client is entitled to, sent right after the snapshot in pages
  (each page ≤ 128 KiB serialized; `last: true` on the final page, which may be empty).
- `tag {tag}`: an upsert, broadcast to every opted-in client entitled to the new state.
- `tag-gone {id}`: a removal, broadcast to every opted-in client that could have seen the tag. A visibility
  flip from visible to invisible sends `tag-gone` to non-bot clients and `tag` to bot clients; invisible to
  visible sends `tag` to non-bot clients.

Capability: `hello.tags: true` opts in. The server answers with `welcome.tags: {maxPerWorld, maxPerTagger,
maxData, maxBytes}` iff it supports tags, so the SDK can fail fast against an old server instead of waiting for
an ack. An old client never sends `tags` and never receives a tag message. An old server ignores the unknown
`hello` field (pinned by a test).

The wire is kept in sync in four places (`src/net/protocol.ts` + `wire-fields.ts`, `server/internal/proto/proto.go`
+ `testdata/fields.json` + golden fixtures, `docs/protocol.md`), which the existing doc/field tests enforce.

### 3.6 Storage and delivery

- A `geotags` table in `store/store.go`'s `schema` (`CREATE TABLE IF NOT EXISTS`, no migration): `id`, `wid`,
  `tagger`, `type`, six box columns, `visible`, `label`, `rev`, `created`, `updated`, `data` (JSON text), keyed
  by `id`, indexed by `wid`. `DeleteWorld` deletes its rows in the same transaction.
- The hub's per-world goroutine owns the tag set in memory (loaded with the world), validates, assigns the id
  (a registry counter seeded at startup from the table's maximum id), bumps `rev`, marks the row dirty and
  broadcasts. Rows are written through the existing writer goroutine and `Flush` batch, with the same
  durability as block edits.
- **Joining must not trip the send-queue cap.** A world at the 2 MiB budget is paged (3.5) and the pages must be
  paced against the 1 MiB queue (or exempted the way the snapshot frame is) so a full world never produces a
  4002 close. A test joins a world filled to the caps.
- Housekeeping: there is no client path to clear a retired bot's tags (only the tagger may remove). The runbook
  gets an operator recipe (delete rows by `wid` and `tagger` with the `sqlite3` CLI against a backup-first copy).

## 4. The site

- `MpClient` sets `tags: true` in `hello` and handles `tags`, `tag`, `tag-gone`. A small pure store
  (`src/net/geotags.ts`) keeps the visible tags it is sent; it is created only in multiplayer. A reconnect
  rebuilds it from the fresh `tags` list.
- **Minimap** (`src/ui/minimap.ts`): each visible tag draws as a translucent rectangle (footprint) in a colour
  chosen from a fixed 8-colour palette by hashing `type`. It rotates with the player, uses `nearImageX`
  for x so a seam box is right across the seam, and is **clipped** to the minimap, not pinned to the rim like a
  player dot. No label.
- **M map** (`src/ui/world-map.ts`): the same footprint; the label is drawn once the zoom is high enough, and a
  hover tooltip shows `type`, tagger and the y range. A seam box is drawn twice (at x and x ± 512) so it shows
  on both edges of the flat map. Hit-testing uses the same rectangles.
- y is not used for drawing. Nothing about tags changes gameplay.

## 5. The bot SDK and the bots

`packages/minicraft-bot` (public API in `index.ts`, additive):

- `client.tag({type, box, visible?, label?, data?}) → Promise<GeoTag>` (waits for the ack and returns the tag
  with its `id`), `client.updateTag(id, patch) → Promise<GeoTag>`, `client.removeTag(id) → Promise<void>`;
  rejections carry the ack `err` code, and `unsupported` against a server whose `welcome` has no `tags`.
- `world.geotags.get(id)`, `world.geotags.query({type?, tagger?, visible?, key?, within?}) → GeoTag[]` where
  `within` is a box and the test is wrap-aware overlap, and `world.geotags.on('set' | 'remove', cb)`.
- Exported pure helpers: `boxOf(cells)`, `boxContains`, `boxOverlaps` (wrap-aware, no engine imports).
- The SDK sends `tags: true` in `hello` itself; the guard plugin's allowed-files list and the bundle guard stay
  green.
- `bots/src/port.ts` mirrors it (`Body.tag/updateTag/removeTag`, `WorldView.geotags`) and the fake port in
  `bots/test/` gains the same methods (the port-parity test stays the arbiter).
- **Reference producer:** `bots/src/build/` city bots emit `road` (one per segment, `data` has the segment id,
  `half`, and which ends are open), `intersection`, `road-end` (an unconnected end) and `door` tags, **after** the
  blocks they describe are placed, each with a stable `data.key` so a restarted bot finds and updates its own tags
  instead of duplicating them. Tags are invisible by default. The element-to-tag mapping is a pure module with
  its own tests. A test shows a second client reading those tags and finding the road gaps.

## 6. Tests and rollout

Named red breakage for every test (the Anvil rule; reviewers run them, they do not read them):

- **Go (`-race`):** validation (every `err` code), ownership, visibility filtering for opted-in and old
  clients, the seam box, limits, persistence across a restart, `DeleteWorld`, join of a full world without a
  4002, old `hello` without `tags`.
- **Protocol:** field/doc/golden tests; a unit test that an old-style client never receives a tag message.
- **Vitest:** the store, the footprint maths for the minimap and the M map across the seam, the SDK helpers and
  query, the producer mapping.
- **mp e2e:** a scenario in which a bot sets one visible and one invisible tag, a player sees only the visible
  one, the tagger updates it, another bot is refused with `not-yours`, and a restart keeps it.
- **Rollout (Julien runs):** server, then bots and site; no `MC_MIN_CLIENT` bump; rollback is the reverse and
  harmless (the extra table is ignored by an old server; unknown messages are never sent to old clients). The
  runbook in `server/README.md` and `docs/geotags.md` (new) cover it, plus updates to `protocol.md`,
  `multiplayer.md`, `bots.md`, `bot-builders-guide.md` (Rule 5 note), `map.md`.

## 7. Open points for the gate

1. The id counter seeded from `MAX(id)` can reuse an id only if the highest rows were removed and the server
   restarted; "never reused" is therefore "never reused while the table remembers it". Is a persisted counter
   needed? (Default: use `INTEGER PRIMARY KEY AUTOINCREMENT`-style behaviour if SQLite makes it free.)
2. Pacing vs exemption for `tags` pages (3.6): pick whichever the existing send-queue code makes smaller.
3. How much of the city bots' tagging belongs in this work versus the follow-up linker bot.
