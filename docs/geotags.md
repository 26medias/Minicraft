# Geotags

A geotag marks a **3D box** in a multiplayer world and carries a small **JSON payload**. Bots use them to tell each
other (and, when a tag is visible, the maps) what they made: "this road ends here", "this house's door is here". They
exist only in multiplayer: single-player has no tags, no store, no save field and no UI for them.

The design, with the decisions Julien made on 2026-10-05, is
[`docs/superpowers/specs/2026-10-05-geotags-design.md`](superpowers/specs/2026-10-05-geotags-design.md). The wire
messages are in [`protocol.md`](protocol.md). This page is the contract a bot author needs.

## The tag

One JSON shape everywhere:

```
Tag {
	id: int, type: string, key: string,
	box: [x0, y0, z0, x1, y1, z1],        // six integers, inclusive
	visible: bool, label: string,
	tagger: string,                       // the tagger's NameKey (the name, NFC-lowercased)
	by: string,                           // the tagger's display name
	rev: int, created: int, updated: int, // rev starts at 1; times are unix ms
	data: object                          // always an object ({} when empty)
}
```

| Field | Rules |
|---|---|
| `id` | Assigned by the server, positive, unique across the server, **never reused**. |
| `type` | `[a-z0-9-]{1,24}`. An open set; the standard ones are below. |
| `key` | Optional, `[A-Za-z0-9._/:-]{1,64}`, **unique per tagger per world**. A `tag-set` with a key the sender already used **replaces** that tag, so a restarted or retrying producer never duplicates. |
| `box` | `0 ≤ x, z ≤ 511`, `0 ≤ y ≤ height − 1`, `y0 ≤ y1`, `z0 ≤ z1`. `x0 > x1` is a **seam box** (it covers `x0 … 511` and `0 … x1`; every world the server hosts wraps east–west). The span is at most 256 on each axis. |
| `visible` | Default `false`. A visible tag is drawn on the minimap and the M map for every player; an invisible one is data for bots. The bots decide what Noah sees: there is no toggle key. |
| `label` | Optional, at most 32 characters of letters, digits, space and `. , : ; ' # ( ) / & + -`. Never markup. |
| `tagger`, `by` | Stamped by the server from the sender. |
| `data` | A JSON object, at most 4 KiB compacted. `data.refs` (an array of tag ids) is the convention for "related to". |

A tag is a **claim at the time it was written**. A kid can remove a road afterwards, so a consumer checks the blocks
before acting, and the producer keeps its own tags current.

## Who may do what

- Only a client with `hello.bot = true` **and** `hello.tags = true` may write (`client.tag`, `tagMany`, `updateTag`,
  `removeTag`). An opted-in client that is not a bot gets `denied`. A client that did **not** send `hello.tags: true`
  (an old site, an old bot) gets no answer at all: no ack and no tag message. (The SDK always opts in.)
- **Only the tagger edits or removes a tag** (`not-yours` otherwise). A bot that reconnects, or takes over its own
  name, keeps its tags. Others coordinate by adding their own tags that reference the first one.
- Every opted-in client reads the visible tags; only opted-in **bots** read the invisible ones.
- `bot` is a flag the client sets itself and the token is shared, so this is not a security boundary: tags are
  advisory data on a private two-family server.
- Errors on the wire: `denied`, `not-yours`, `no-such-tag`, `bad-msg`, `bad-box`, `bad-type`, `bad-key`, `bad-label`,
  `bad-data`, `too-big`, `full`, `stale`. A refusal never closes the connection. The SDK adds three codes that never
  travel: `unsupported` (the server has no tags; nothing is sent), `timeout` (no ack in time: the tag may or may not
  exist, so retry by `key`) and `closed` (the socket was not open, or dropped while the request was in flight).
  `removeTag` of an id that is already gone resolves (the server's `no-such-tag` means done).

## Standard types

Bots written by different people must agree on these. Fields in **bold** are required in `data`. The server checks
only "an object, at most 4 KiB"; the SDK's builders (`roadTag`, `intersectionTag`, `roadEndTag`, `doorTag`,
`linkTag`) check the fields.

| Type | Meaning | Required `data` |
|---|---|---|
| `road` | one straight road segment | **`segment`** (id), **`dir`** (`n`/`s`/`e`/`w`), **`half`** (half-width) |
| `intersection` | where two roads cross | **`segments`** (ids) |
| `road-end` | an end of a road | **`segment`**, **`dir`** (outward), **`approach`** `[x, y, z]` (the cell just past the end), **`open`** |
| `door` | a building entrance | **`facing`** (`n`/`s`/`e`/`w`), **`approach`** `[x, y, z]` (the cell just outside), **`building`** |
| `link` | "these are connected" | **`refs`** (the ids it connects) |
| `building`, `district` | a whole building / district | none |

North is −z, south +z, east +x, west −x. **Heights:** a road, crossing or road-end `box` is the road block itself
(`y = plazaY`); an `approach` is the cell a walker stands on, one above it (`plazaY + 1` for a road end, `floorY + 1`
for a door), so the two kinds agree and a path from an end to a door needs no correction. The City bots also write
`data.town` (the district's id) on every tag; it is extra, not required. A `door` tag's `building` is the building's element id in the bot's state (`b3-skyscraper`),
with the building kind in `data.kind`; a wider entrance is tagged at its first block.

## Open and closed road ends

Because only the tagger edits its tags, "this end has been connected" is two things:

- The **tagger** owns `data.open` and sets it `false` when it connects the end itself (the City bots do this for the
  road that joins a new district to an older one).
- **Anyone else** closes an end by adding a `link` tag whose `data.refs` contains the end's id (and the door or road
  it was connected to).

A reader treats an end as **open** iff `data.open` is true **and** no `link` tag references it
(`isOpenRoadEnd` in the SDK). A producer re-asserts its `road-end` and `door` tags by key on every start, so a stale
`open: true` is corrected by its owner and never by guesswork.

## Reading and writing from a bot

```ts
import { boxOf, isOpenRoadEnd, linkTag } from 'minicraft-bot';

const { world } = await client.connect({ world: id, name: 'Linker', skin: 'enderman' });
await world.geotags.ready;                     // the join's last page; a query before it is partial
const view = { geotags: world.geotags };       // what isOpenRoadEnd reads (`referencing`) to see a link
const from = { x, y, z };
const door = world.geotags.nearest(from, { type: 'door' });
const ends = world.geotags.query({ type: 'road-end', near: { ...from, r: 60 } }).filter((e) => isOpenRoadEnd(view, e));
if (door && ends.length) {
	const box = boxOf([cellA, cellB]);         // throws RangeError when the cells are more than 256 apart
	await client.tag(linkTag({ box, refs: [ends[0].id, door.id], key: `link:${ends[0].key}` }));   // a link of your own; never edit theirs
}
world.geotags.on('set', (tag, prev) => { /* created or changed, by anyone; prev is null for a new tag */ });
world.geotags.on('remove', (tag) => { /* a tag is gone */ });
```

Queries take `type`, `tagger` (a NameKey, compared exactly: `robo`, not `Robo`), `visible`, `key`, `keyPrefix`, `within` (a
box; boxes that overlap it) and `near: { x, y, z, r }`, all wrap-aware. `near` and `nearest` measure from the box's
**edges** to the cell `(floor x, floor y, floor z)`, not to its centre; `nearest` breaks ties by the lowest id. After a
reconnect the store diffs the fresh list against the old one and fires `set` / `remove` for what changed, so a bot never
keeps a ghost. Writes are never retried by the SDK; because a `key` makes a create idempotent, a caller may retry safely.
The SDK keeps at most 4 requests in flight.

### A linker, step by step

A bot that connects what others built (the roads bot, `bots/src/build/bots/roads.ts`, follows this recipe, and adds a route, a walk check, tunnels and bridges on top of it):

1. **Find the open ends, nearest first.** `nearest` has no "open" filter, so do it by hand: `query({ type: 'road-end',
   near })`, keep `isOpenRoadEnd(view, e)`, then sort by the distance from your point to `e.data.approach` (an array
   `[x, y, z]`). An end is open iff its `data.open` is true **and** no `link` tag references it. `view` is
   `{ geotags: world.geotags }`: the port's `WorldView.geotags` is optional, so check it once.
2. **Check the world before you act.** A tag is a claim at the time it was written. Read the block at the tag's own `box`
   with `world.getBlock(x, y, z)` (a block id; `0` is air): a road end's box is one road block (air there means the road
   was mined away); a door's box is the two doorway cells (they must be passable).
3. **Mind the heights.** An `approach` is the standing cell (`plazaY + 1` for a road end, `floorY + 1` for a door); the
   boxes are the blocks themselves. Path between two `approach` cells as they are.
4. **Write a link, keyed.** `linkTag({ box, refs: [end.id, door.id], key })`. Keys are unique **per tagger**, at most 64
   characters of `[A-Za-z0-9._/:-]`. Key the link on the **producer's key** (`link:${end.key}`) and add the producer's
   tagger when you link ends of several producers: a producer that re-creates its tag gets a new id, and a link that
   refs the dead id leaves the end reading open again, so a restarted linker finds its link by key and replaces it with
   the new id. Two linkers can both link one end; nothing arbitrates, and a second link is harmless. (The roads bot is built on the build
   engine, whose tag layer parses `<town>/<element>/<role>`, so it keys its link `<town>/<last element>/link` and keeps the
   producers' keys in `data.ends`; a linker of your own may key its link as above.)
5. **Read the errors.** `tag`, `updateTag` and `removeTag` reject with a `TagError` whose `.err` is the code (see "Who may
   do what"). `tagMany` never rejects: each result is `{ ok: true, tag }` or `{ ok: false, err }`, and the code is
   `r.err.err`. All four throw `NotConnectedError` **synchronously** (not a rejection) on a client that is closed or not
   yet connected, so wrap the call in `try`, not only `.catch`.
6. **Stop on a refusal that will not change** (`full`, `denied`, `unsupported`, `not-yours`), and carry on after
   `closed` or `timeout` (a reconnect, a late ack: retry by key). The City producer does exactly that.

In `bots/`, the port mirrors this (`Body.tag / tagMany / updateTag / removeTag`, `WorldView.geotags`); the fake port
in `bots/test/fake-port.ts` (`FakeTagServer`, `attachTags`) implements the same rules, and `bots/test/e2e-geotags.ts`
proves the fake and a real server print the same transcript.

## Producers: the City, Smart City, Mansion and Roman bots, and the roads bot

The City and Smart City bots write invisible tags for what they build (`bots/src/build/planners/city-tags.ts`), the
Mansion and Roman bots those of their boulevard (`estate-tags.ts`, below), and the roads bot a `link` for each road it
builds (below); the Village bot writes none. Keys are `<town-id>/<element-id>/<role>`: the district id is part of the
key because segment ids repeat across districts.

| Element, when it is **done** | Tags |
|---|---|
| an avenue piece `street-h<i>-<j>` | its `road` (`road`); the crossings it paves (`x<a>`, type `intersection`); the road ends at the rim its cells reach (`end-w`, `end-e`, `end-n<a>`, `end-s<a>`, type `road-end`) |
| an avenue piece `street-v<i>-<j>` | its `road` only (the crossings are paved by the horizontal pieces) |
| a building `b<n>-<kind>` | its `door`, when the blueprint has one (a park has none) |

- Only an element that was built **whole** is tagged: never an abandoned one, never one with a skipped edit.
- The tags are made in the element's completion step, on a queue the build loop never waits for.
- **At every start, and after every reconnect**, once `world.geotags.ready` has resolved, the bot reads its own tags
  (by `tagger`), re-asserts those of every done element that are missing or different, and **sweeps** the tags of the
  **current** district whose element its state no longer has. A restart therefore makes **zero** creates. It never
  sweeps a whole district: the ones that moved to `past` are remembered (`pastTowns` in the state file) and kept, and a
  district its state does not know at all (a lost or rolled-back state file: the roads are very likely still standing)
  keeps every tag, with one `geotag-orphan {key}` log line each. With no district in the state nothing is swept.
- When a district's road to an older district is built, the new district's nearest end is `open: false`, and so is
  the older district's nearest end (within 12 blocks of where the road lands), looked up in the tag store. That is
  idempotent: the nearest end is chosen whether or not it is already closed, and a closed one is left alone, so a later
  sync never closes the next-nearest end.
- **Best effort, never fatal.** The first refusal that retrying cannot cure (`unsupported`, `full`, `denied`,
  `not-yours`, any other server error, or a join that never delivers its last page) is logged once as `geotags-off`
  and tagging stays off for the rest of the session; the build goes on. `closed` and `timeout` (the SDK's codes for a
  dropped connection and a late ack) are **not** sticky: they are logged as `geotags-retry`, tagging stays on, and the
  next element's completion or the next reconnect's reconcile redoes the missing work (the keys make that safe). So
  merging the bots before the server, or rolling the server back, never stops a live city bot. A sweep logs
  `geotag-swept` per tag.

### The Mansion and Roman bots

Both use one planner (`planners/estate.ts`) and one mapping (`planners/estate-tags.ts`, `withEstateTags`): the same rules
as the City's (only an element built whole is tagged, by key, a restart makes zero creates, the stale sweep, best-effort).

| Element, when it is **done** | Tags |
|---|---|
| a boulevard piece `street-m<i>` | its `road` (`segment` `m<i>`, `dir`, `half` 2); on the piece that holds the boulevard's first cell its `end-start`, on the piece that holds its last cell its `end-end` (type `road-end`) |
| a building `b<n>-<kind>` | its `door`, when the blueprint has one (`facing`, `approach`, `building`) |

- An end's box is the boulevard's first (or last) centre-line cell, at the road block (`plazaY`); `dir` points away from
  the boulevard; `approach` is the cell just past it on the centre line, one above the road block. An end whose approach
  would be off the world (north of z = 0, south of z = 511) is not tagged.
- Both ends are always `open: true`, and these bots close nothing (`joinedAt` is null): the road to an older district starts
  at the district's box rim, not at a boulevard end, so it joins no end. A boulevard end stays open until a linker (the
  roads bot) links it.
- A district is at most 8 pieces, 2 ends and 4 doors: **14 tags** (`bots/test/build/estate-tags.test.ts`).

### The roads bot

The `roads` bot (`bots/src/build/bots/roads.ts`, planner `planners/roads.ts`) reads `road-end` and `door` tags and writes
one `link` per road it has built and verified. The `link` is written once, when every run of the route is `done`
with nothing skipped and the walk check (`verifyRoute`) passes; an abandoned or too-steep link writes nothing.

- Key `<town>/<last element>/link` (the district's id, the road's last element, then `link`: the shape the engine's tag layer
  parses, so a link whose road is gone is swept like any other tag), `box` the start approach cell, `refs` `[end id, target id]`,
  and in `data`: `ends` (the two producers' keys), `districts` (the two districts it joins), `state: 'done'`, `runs`, `length`.
  Every update re-sends the full `data` (an update replaces it). Only a bot's client sees it (the server sends invisible tags
  to bots only).
- At every cycle, and whenever a `road-end` or `door` tag is set, it re-resolves its own links by `data.ends`: a producer that
  re-created an end has a new id, so the link's `refs` are re-written, and the end never reads open again.
- Its target is the nearest open road end of **another** district, else the nearest door with no `link`. **One link per pair
  of districts**: two districts that already have a link (`data.districts`) are not joined again, however many open ends they
  have (without it two City districts with 12 rim ends each would get a road per end, forever). One roads bot per world: two
  could link the same end, and nothing arbitrates.
- An end whose road failed is left alone for 1, 2, 4, 8, 16 minutes; a road that **left blocks behind** (any placed or cleared) is
  never retried, because its debris is not natural and a second route would detour round it and build a mostly parallel road
  (delete the end's entry from `endBackoff` in the state file to free it).
- Other bots keep clear of a route only where it is built: a district planned across the unbuilt part of a route makes the road
  skip those cells and end unverified (nothing of anyone's is overwritten). A known limit.

## Limits, and what the city bots use

| Limit | Value |
|---|---|
| tags per world | 4,000, and 2 MiB of compacted `data` |
| tags per tagger per world | 2,000, and 1 MiB of `data` |
| `data` per tag | 4 KiB |
| tag requests in flight (SDK) | 4 |

Measured on the real mapping (`bots/test/build/city-tags.test.ts` pins the counts):

| District | Roads | Crossings | Road ends | Doors (at most) | Tags |
|---|---|---|---|---|---|
| 2 × 2 blocks | 12 | 9 | 12 | 4 | **37** |
| 3 × 3 blocks | 24 | 16 | 16 | 9 | **65** |
| 4 × 4 blocks (the biggest the bots build) | 40 | 25 | 20 | 16 | **101** |

A 4 × 4 district's `data` is 6,312 bytes in all and 97 bytes at most per tag, so the byte caps are far away and the
**tag counts** are what binds: one bot's 2,000 tags are about 19 districts of 4 × 4 (1,919), and the world's 4,000
are about 39 across every bot. A bot that reaches a cap gets `full` once, logs `geotags-off` and stops tagging for
that session (`full` is sticky; `closed` and `timeout` are not); remove old tags with the operator recipe, or raise the
caps in the server. Closing an older district's
end is an update of an existing tag, so it never counts against a cap. A Mansion or Roman district is at most 14 tags,
and a link is one.

## Switching it off, and rolling back

- **The site:** `localStorage.setItem('mc.hideGeotags', '1')` on a device stops it drawing tags (reload the page);
  `removeItem` brings them back. The site also draws nothing unless the server's `welcome` carried `tags`.
- **The tagging bots** (City, Smart City, Mansion, Roman, roads) have no flag: they switch tagging off by themselves on the first refusal that retrying cannot cure
  (`full`, `denied`, `unsupported`, `not-yours`; not `closed` or `timeout`). To stop them tagging
  now, stop the bot (by its exact `mcbot-<name>` unit name, never a `minicraft-*` glob) or roll the server back.
- **The server, the bots and the site:** the order (the server first, then the bots and the site), the backup of the
  current binary, the rollback and the commands are in [`server/README.md`](../server/README.md), section "Geotags
  rollout and housekeeping" (this page does not copy them, so they cannot drift). What to know here: there is no
  `MC_MIN_CLIENT` bump; an old site and old bots are never sent a tag message; an old server ignores `hello.tags`, so
  the SDK says `unsupported` and the city bot carries on; the extra `geotags` table is ignored by an old server and its
  rows are back on the next upgrade, which is intended.

## Removing a bot's tags

No client path removes a retired bot's tags (only the tagger may). The operator recipe (stop the server with
SIGTERM, back up the database, delete the rows by `wid` and `tagger` with the `sqlite3` CLI) is in
[`server/README.md`](../server/README.md), section "Geotags rollout and housekeeping". It is documentation: no agent or test runs it, and the tests never touch
`~/minicraft-mp/mc.sqlite`.

## Not done

Single-player tags; players creating or editing tags; a map toggle key or legend; the road-linker bot (this
page's `Linker` is the example it would follow); tag history or undo; real authentication; wrapping in z; tags from
the Village, Mansion and Roman bots.
