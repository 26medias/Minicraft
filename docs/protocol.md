# Multiplayer protocol reference

The single reference for the multiplayer wire protocol: every message, close code, the snapshot
binary format, versioning and the HTTP API. It is written for bot authors (see the SDK,
[`packages/minicraft-bot`](../packages/minicraft-bot/README.md)) and for anyone changing the
protocol itself.

The tables below are checked against the code by `src/net/protocol-docs.test.ts`, against three
sources that must all agree: the TS types in `src/net/protocol.ts` (`src/net/wire-fields.ts` lists
their fields for the test), the Go structs in `server/internal/proto/proto.go` (checked by
**reflection**, not by marshalling a sample, so an `omitempty` field can't hide from the test — the
result is the checked-in `server/internal/proto/testdata/fields.json`), and this document. Change
the wire and update all three together; the test tells you which one you forgot.

For the higher-level design (architecture, the consistency model, connection/spawn/leaving UX,
skins, the minimap, server internals, the running setup) see
[`docs/multiplayer.md`](multiplayer.md). The geotag messages (`tag-set`, `tag-rm`, `tag-ack`, `tags`, `tag`,
`tag-gone`) are specified in §3 below; their meaning, limits and the standard types are in
[`docs/geotags.md`](geotags.md). The mod messages (`mod-up`, `mod-set`, `mod-lose`, `mod`, `mods`,
`mod-host`, `mod-reset`, `mod-store`, `mod-ack`) are in §3 and §12.

## 1. Transport

- One WebSocket per player, at `GET /ws?token=…` (or `Authorization: Bearer …`). The browser
  origins allowed by CORS and by the WebSocket accept are one list: the site, and `localhost` or
  `127.0.0.1` on ports 5173 and 4173 (`-origins` overrides it). Node's `WebSocket` (the bot SDK)
  sends no `Origin` header at all, and the server's WebSocket library accepts that.
- Every message except one is a JSON text frame. The exception is the snapshot, sent once per
  join as a single **binary** frame right after `welcome` (§4).
- The read limit is 4 MiB per frame, on both ends.
- Liveness: **6 s of silence closes the connection** (client and server both watch it). A client
  sends `ping` when nothing else has gone out for 2 s, so a hidden tab (no `requestAnimationFrame`)
  still keeps the socket alive — `MpClient`'s liveness runs on `setInterval` only.

## 2. Handshake and resume

1. The client opens the socket and sends `hello` first, before anything else.
2. The server validates it in order (§5) and either joins the player and replies `welcome` (§3)
   plus one snapshot frame, or refuses with `error` + a close code (§5).
3. **Takeover:** each browser (or bot) keeps a random `bid`. A `hello` whose name is already online
   with the **same** `bid` takes over that connection: the old one gets 4001 `replaced`, and no
   `left`/`join` is broadcast (it is the same logical player, mid-reconnect). A **different** `bid`
   for a name that's online gets 4009 `nameTaken`.
   - A takeover can change the `bot` flag (a bot's reconnect logic opens a fresh connection with
     the same `bid`); the server's human/bot counts follow the change.
4. **Resume:** `hello.resume: true` marks a reconnect. It changes only which spawn the server
   picks (`docs/multiplayer.md`'s Connection, spawn and leaving section: `resume` + a known position always returns the player to
   where they were, never spawns them next to a friend). It does not change validation or replay
   any missed messages — the client rebuilds its world from the fresh snapshot.

## 3. Messages

`t` is the discriminant field, always present (omitted below since every row already names it).
`?` marks a field the sender may omit (Go `omitempty` / TS optional). A nested object is written
`name{sub, sub2?, …}`; a nested array of objects is `name[{sub, sub2?, …}]`.

### Client → server

| `t` | fields | notes |
|---|---|---|
| `hello` | `world, name, skin, bid, proto, gen, resume, ver, bot?, tags?, mod?` | first message; `skin` is a character id (`milo`, `jj`, …; unknown ids fall back to Milo on the client); a `skin` over 32 bytes, not UTF-8 or with a control character is stored as `""` (Milo); `gen` is the client's generator version; `resume: true` on a reconnect; `ver` is the client build (`CLIENT_VERSION`), missing counts as 0; `bot: true` marks a bot connection (the game never sends this field); `tags: true` opts in to [geotags](#10-geotags) (the site and the bot SDK send it; a server that predates tags ignores it); `mod` names the mod a host joins as, sent only by a mod host with the mod token (§12) |
| `pos` | `x, y, z, yaw, pitch` | at most 10 Hz, only while moving or turning |
| `ping` |  | every 2 s when nothing else was sent; driven by `setInterval`, so a hidden tab stays alive |
| `edit` | `cid, ops` | ≤ 2,000 ops (`MAX_OPS_PER_EDIT`); `cid` increases per connection; a batch may touch one cell more than once and is applied in order |
| `fx` | `kind, x, y, z, tier?, dur?, by?, tool?, face?` | cosmetic: `prime`, `boom` or `firework` (`tier` is the explosive's block id); `mine` (a player started mining x,y,z: `tier` is the block id, `dur` the full mining time in ms) and `mine-stop`. `tool` (the miner's pickaxe tier) and `face` (the aimed face) are only sent with a multi-block `tool`. `by` is part of the same wire type both ways but is only ever set by the server on relay (see the Server → client table below) — a client that sends it is ignored |
| `extras` | `data` | `{inventory, tools, hotbar, selected}` and, once he has them, the four earn fields `stats`, `stickers`, `quests`, `earn` (`docs/earn-blocks.md`; no wire change, the server stores extras as opaque JSON), debounced 5 s and on leave; opaque to the server, capped at `MaxExtrasBytes` (256 KiB) — a larger one is ignored |
| `leaving` | `secondsLeft, by?` | the play-time countdown; `by` is the same shared type as the server's relay and is set only by the server |
| `voice` | `to?, by?, kind, data?` | WebRTC signalling for [voice](voice.md), for player `to` only: `kind` is `req` (please send me an offer), `offer`, `answer` or `ice`; `data` is opaque to the server (`{sid, sdp}` or `{sid, c}`), at most `MaxVoiceDataBytes` (16 KiB), and it must be a JSON object. Dropped when `to` is the sender, unknown, or a bot. Bots never send it |
| `tag-set` | `rid, id?, type, key?, box, visible?, label?, data?, expectRev?` | create or replace a geotag (§10): bot clients that sent `hello.tags: true` only. An opted-in client that is not a bot gets `tag-ack` `denied`; a client that did not send `hello.tags: true` gets no answer at all. `rid` (> 0) is echoed in the `tag-ack` (a missing or non-positive `rid` is answered with `rid: 0`); without `id` a `key` the sender already has replaces that tag; a replace is total; `expectRev` fails with `stale` unless it equals the stored `rev`. An opted-in bot's request is always answered with a `tag-ack`, even when the body is malformed |
| `tag-rm` | `rid, id` | remove the sender's own geotag (§10); answered with a `tag-ack`. A missing or non-positive `id` is `bad-msg` (the ack still echoes a positive `rid`); an id already gone is `no-such-tag` |
| `vstate` | `on, ready, by?` | the sender's voice state: `ready` = voice is turned on in their game menu (they hear the others and take part in the mesh), `on` = they stream their microphone (the V key); `on` implies `ready` (the server enforces it); ignored from a bot |
| `mod-up` | `mod, kind, data, by?` | a browser's report to the mod host (§12): `kind` is `state` (`{on, away, research[], fresh}`), `craft` (`{recipe, kind}`) or `code` (`{text}`: a test code typed in the I screen, 1 to 40 characters; the host folds it and asks the pack, then answers with a `to` toast event for that player only; added 2026-10-12, additive, `CLIENT_VERSION` stays 4; an older server or host drops it). The server relays it to the host with `by` set; with no host connected it drops it, so a block craft also leaves its recipe id in `research` (the *craft mark*, `docs/siege.md`) and the host learns it from the next `state`. At most `MaxModUpBytes` (1 KiB); dropped, not closed, over the rate. Sent only for a mod the world lists (every known multiplayer mod, see §12). The browser sends `on: true` once; there is no player switch |
| `mod-set` | `mod, scope, key, value, rid` | the mod host only: a write to the mod storage (§12). `scope` `""` is the world scope. Answered with a `mod-ack` |
| `mod-lose` | `rid, owner, cells, note?` | the mod host only: end the kingdom of `owner` because its treasure fell (§12). At most `MaxModLoseCells` (4,096) cells and 120 characters of `note`; one per owner per 5 s. Answered with a `mod-ack` |
| `mod` | `mod, n, to?, ev` | the mod host only: the events of one tick (§12). At most `MaxModFrameBytes` (64 KiB). The host sends at most `MaxModEvents` (512) events in a frame: the encoder in `mod-wire.ts` groups by that number and the client decoder cuts at it. The server does not count events (it reads only the envelope), so the byte limit is the one it enforces. `to` is one player; absent is everyone |

### Server → client

| `t` | fields | notes |
|---|---|---|
| `welcome` | `you, world{uuid,name,seed,gen,height,mustMine}, spawn{mode,x,y,z,yaw,pitch,target?}, extras, players[{id,name,skin,x,y,z,yaw,pitch,hasPos,bot?,voice?,voiceReady?,key?}], seq, catalogMax, tags{maxPerWorld,maxPerTagger,maxData,maxBytesWorld,maxBytesTagger}?, kingdoms[{owner,name,skin,x,y,z,box,created}], youKey, mods, hosts` | then one binary snapshot frame as of `seq` (§5); blocks with ids above `catalogMax` are hidden from the inventory; `kingdoms` is every [kingdom](kingdoms.md) of the world, always an array (an old server sends none, and the client then gives no treasure block and shows no kingdom); `youKey` is the receiver's own name key, which a kingdom's `owner` matches; `spawn.target` is the near-spawn player's id (`near` mode only); a `players[]` entry with `hasPos: false` has meaningless `x`..`pitch` — it hasn't sent `pos` yet; `voice: true` marks a player streaming their microphone, `voiceReady: true` one with voice turned on; `tags` (the geotag limits, §10) is present only when the hello had `tags: true` and the server supports tags; `mods` lists the mods the world switch enables and `hosts` the ones with a host process seen in the last 15 s (§12): the Go server always sends both as arrays, an older server sends neither, and the client reads a missing one as `[]`; `players[].key` is the player's name key (absent from an older server) |
| `edit` | `seq, by, cid?, ops` | server order; sent to everyone, author included; `cid` (present only for the author's own echo) lets a client suppress it per the echo rule |
| `tick` | `poses` | `poses: [[id, x, y, z, yaw, pitch], …]`, one entry per player with a pose; every 100 ms while 2 or more players are online; excludes the recipient's own pose |
| `join` | `id, name, skin, bot?, key?` | a new player (a same-browser takeover sends none); `key` is the player's name key |
| `left` | `id` |  the avatar disappears; no toast |
| `fx` | `by?, kind, x, y, z, tier?, dur?, tool?, face?` | relayed to the others, not echoed; `by` is the sender's player id, set here; the server strips a `face` it doesn't recognise (and `tool` with it) |
| `leaving` | `by?, secondsLeft` | relayed to the others, not echoed; `by` is the sender's player id |
| `voice` | `by?, kind, data?, to?` | relayed to its `to` player only, with `by` set and `to` removed |
| `vstate` | `by?, on, ready` | a change, relayed to the others, not echoed; a takeover (a reload) sends `on: false, ready: false` for that player if either was set |
| `tag-ack` | `rid, ok, tag{id,type,key,box,visible,label,tagger,by,rev,created,updated,data}?, err?` | the reply to every `tag-set` / `tag-rm`: `ok` with `tag` the stored tag, or `ok: false` with `err` (§10). A rejection never closes the connection |
| `tags` | `tags[{id,type,key,box,visible,label,tagger,by,rev,created,updated,data}], last` | the full list this client may see, as pages of at most 128 KiB sent inside the join (§10); `last: true` on the final page, which may be empty (`tags: []`, never null) |
| `tag` | `tag{id,type,key,box,visible,label,tagger,by,rev,created,updated,data}` | an upsert of one tag, to every opted-in client entitled to its new state |
| `tag-gone` | `id` | a tag was removed, or is no longer visible to this client |
| `kingdom` | `kingdom{owner,name,skin,x,y,z,box,created}` | a [kingdom](kingdoms.md) was made (or moved) by placing a treasure block (id 1009); sent to everyone **before** the `edit` that placed it. `owner` is the owner's name key, `name`/`skin` the owner's when placed, `x,y,z` the treasure cell, `box` its 31³ box (`[x0,y0,z0,x1,y1,z1]`, `x0 > x1` across the seam), `created` unix ms |
| `kingdom-gone` | `owner` | that owner's kingdom ended (its treasure cell changed); sent to everyone before the `edit` that changed it |
| `deny` | `cid, cells` | to the sender only: the cells (`[[x,y,z], …]`) of the ops of its batch `cid` that a kingdom refused. The rest of the batch is applied and echoed as usual; a fully denied batch is not broadcast and does not move `seq`. Never closes the connection |
| `ping` |  | every 2 s while fewer than 2 players are online |
| `error` | `code, message, min?` | followed by a close with the same code; `min` (the server's minimum client build) is present only on the "outdated" refusal (§5, §6) |
| `mod` | `mod, n, to?, ev` | the events of one host tick, relayed unread by the server (§12). `to` is one player; absent is everyone. A tick with no events sends nothing |
| `mods` | `mods` | the mods the world lists now (§12). No switch changes it any more: the server lists every known multiplayer mod in every world, so this frame is sent only by an old path or a test |
| `mod-host` | `mod, up` | the host of `mod` came up or went down (§12). The server also sends `up: true` to a player who joins when the host is already seen (`welcome.hosts`) |
| `mod-reset` | `mod` | drop everything drawn for `mod`: the host went away, restarted, or sent an over-size frame (§12) |
| `mod-store` | `mod, scope, data` | to the host: the stored data of one scope (§12) |
| `mod-ack` | `rid, ok, err?` | the reply to every `mod-set` and `mod-lose`: `ok`, or `ok: false` with `err` one of `no-owner`, `no-kingdom`, `outside`, `no-treasure`, `bedrock`, `too-many`, `rate`, `scope-full`, `too-big`, `bad-scope` (§12). A rejection never closes the connection |

Player ids start at 1 (`FirstPlayerID`), so `by` is never confused with an absent field.

## 4. Snapshot frame

One binary frame, sent right after `welcome`. Go and TS share the fixtures in
`server/internal/proto/testdata/` and `src/net/testdata/`; the codec lives in
`server/internal/proto/snapshot.go` and `src/net/snapshot.ts`.

```
header  u32le seq, u32le count          (8 bytes, uncompressed)
body    raw DEFLATE of `count` rows, sorted by (x, z, y)
```

Each row is unsigned LEB128 varints, delta-coded against the previous row (`prev` starts at
`(0, 0, −1)`, so a first row at the origin still has `dy = 1`):

```
dx = x - prevX                → uvarint(dx)
if dx > 0:                    → uvarint(z), uvarint(y)
else: dz = z - prevZ          → uvarint(dz)
      if dz > 0:               → uvarint(y)
      else:                    → uvarint(y - prevY)   (≥ 1: rows are unique)
then uvarint(id), uvarint(fluid), uvarint(color)
```

The decoder refuses a `count` larger than the remaining bytes can hold, before it allocates for
it (a malformed or truncated frame can't be used to over-allocate).

An **op** (in `edit`/`edit-out`, and each row of the snapshot) is `[x, y, z, id, fluid, color]`:
- `fluid` is the raw `Chunk.fluidMeta`: `0` = none or source, `0x80 | d` = a flow at distance `d`
  (a flow at distance 0 is `0x80`, not `0`).
- `color` is `0` for no colour, otherwise `0x1000000 | rgb` (`colorToInt` / `intToColor`). A lamp
  and its colour travel in the same op.
- A mod host's edit (pack block to pack block) leaves the server with `fluid` 0 and `color` 0, whatever the host sent: a pack block is no liquid and no lamp.

## 5. Validation and close codes

- **`ValidateOps`** (`server/internal/proto/validate.go`), for every op in a batch: `0 ≤ x, z <
  512` (`WorldSize`), `0 ≤ y < height`, `id ≥ 0` and legal (`id ≤ catalogMax`, or inside the id range of a pack the world enables: `LegalIDs`, §12), `0 ≤ fluid ≤ 0xFF`, and `color` is
  `0` or in `[0x1000000, 0x1FFFFFF]`. **Any invalid op rejects the whole batch** with 4003: the
  author's screen is already wrong, so a silent drop would leave a divergence nobody sees.
  Coordinates are canonical: on a wrap world (gen ≥ 3) the client wraps x into `0 … 511` before
  sending; the server never wraps and refuses anything else with 4003.
- **Names** (`NameKey`): 1–16 characters of `\p{L}` or `\p{N}` or spaces, after trimming. The
  server's key is the NFC-normalised, lowercased form (normalising before the rule check means a
  decomposed "Noé" gets the same key as the precomposed one). A name that fails the rule is
  refused with 4008.
- **Skins** (`SkinOf`): a `skin` over `MaxSkinBytes` (32 bytes), not valid UTF-8, or containing a
  control character is stored and relayed as `""` (Milo) instead. An unrecognised but well-formed
  id passes through, so a newer client's skin still renders correctly for other newer clients.
- **`fx.face`**: only the six strings `ValidFxFace` accepts (`px, nx, py, ny, pz, nz`) are relayed;
  anything else is stripped, and its `tool` with it, so a friend's client never receives an
  arbitrary string.
- **A malformed `hello`** — wrong JSON type for a field (`ver: "x"`, `bot: 1`), or not JSON at all
  — fails Go's typed `json.Unmarshal` and is refused with WebSocket close **1008** ("hello
  expected"), not a protocol `error` message. A negative `ver` is clamped to 0 rather than
  refused.

### Close and error codes

| code | `CLOSE` key | meaning | client reaction |
|---|---|---|---|
| 1008 | — (`websocket.StatusPolicyViolation`) | the first message wasn't a well-formed `hello` | never seen by a real client; a hostile or broken one is simply dropped |
| 4001 | `replaced` | a newer connection from this browser/bid took over | "You opened the game somewhere else." with one Menu button; no reconnect |
| 4002 | `slow` | the server's send queue for this client passed 1 MiB | reconnect |
| 4003 | `resync` | the server rejected a batch (an invalid op) | reconnect; after 2 in a row, the client treats it as a synthetic 4004 |
| 4004 | `proto` | either `hello.proto` is out of `[MinProto, MaxProto]`, **or** the client build is below `MC_MIN_CLIENT` (§6) | `proto` out of range, or two 4003s in a row: full-screen "Noah's Worlds was updated" with a reload button. The **outdated-build** case (`error.message === "outdated"`, `error.min` set) instead gets one **automatic** reload after a 2 s "Updating Noah's Worlds…" screen, guarded by a 5-minute `sessionStorage` marker so it can never loop |
| 4005 | `genUnsupported` | `hello.gen` is older than the world's generator, or the world's gen is not one this server hosts (`supportedGen`). Checked in `Registry.Join`, before any takeover. A newer `hello.gen` is never refused. The client also treats a `welcome` whose `world.gen` it doesn't know as 4005 | same full screen as the non-outdated 4004 |
| 4006 | `unknownWorld` | the world doesn't exist (also used to kick a bot when its world is deleted, §8) | back to the world list |
| 4007 | `badToken` | wrong token | back to the world list |
| 4008 | `badName` | the name failed the name rule | back to the name screen |
| 4009 | `nameTaken` | the name is online from a **different** bid | name screen: "Someone called Noah is already playing. Pick another name." |
| 4010 | `modOff` | the mod is not a known pack, no human is online, or the world is not loaded: sent to a **mod host**, never to a player (§12) | the host leaves the world and goes back to polling `GET /mod/worlds` |

A close with a code that does not reconnect (4001, 4004–4010) clears the client's autojoin flag
**before** it shows anything or reloads, so a fatal close can never loop — except the outdated
build's guarded automatic reload above, which deliberately keeps it so the reload rejoins the same
world.

## 6. Versioning

- **`proto`** (currently `1`, `[MinProto, MaxProto] = [1, 1]`): the wire *shape*. It only changes
  for a breaking change to the messages above, and a client outside the accepted range is refused
  with 4004 `proto` — not the same case as the version gate below, even though it shares a close
  code.
- **`ver` / `MinClient`**: the client *build* number (`CLIENT_VERSION` in `src/net/protocol.ts`),
  independent of `proto`. The server admits any `ver ≥ MinClient` (`MC_MIN_CLIENT` env or
  `-min-client` flag; the flag wins only when explicitly passed; default `0` admits everything). A
  client below the minimum gets the "outdated" `error` (with `min`) then a 4004 close — see the
  runbook in `server/README.md` for forcing an update. `CLIENT_VERSION` 2 (planet worlds): see
  `server/README.md`, *Planet worlds rollout*. `CLIENT_VERSION` 3 (kingdoms): a client that does not
  know `deny` would drift, so the kingdoms rollout raises `MC_MIN_CLIENT` to 3. `CLIENT_VERSION` 4 (mods, §12): `MC_MIN_CLIENT`
  stays 3 in the code, **but the rollout sets `MC_MIN_CLIENT=4`**: the per-world gate `MinClientWithMods` is gone with the world switch (2026-10-12), because every world lists the siege. `MinClientWithMods` stays a constant for the hub (a mod host with `Ver` below 4 is still refused).
- **All wire changes are additive**: a new field is optional (or has a safe default when omitted,
  like `ver: 0`) so that `proto` never has to bump for it. `ver`, `bot` and `min` were all added
  this way.
- **`gen`**: the world generator version (`supportedGen`, currently `{3, 4}`; `genHeight[3] = genHeight[4] = 256`). Worlds with
  gen ≥ 3 wrap east–west (`docs/planet.md`).
  It is not a protocol version — it selects which terrain algorithm the client must run to agree
  with everyone else in the world. See
  [`docs/worldgen-from-seed.md`](worldgen-from-seed.md) (the generator's rebuild reference) for what `gen` actually determines.

## 7. Pose conventions and coordinates

These apply to `pos`, `tick`, `welcome.spawn`, `welcome.players`, and to the bot SDK's `move`,
`walkTo` and `lookAt`:

- A pose's `y` is the **feet**; the eye is `y + EYE_HEIGHT` (1.6).
- `yaw` is in radians. Forward is `(−sin yaw, 0, −cos yaw)`, so facing a target takes
  `yaw = atan2(−dx, −dz)`.
- `pitch` is in radians, positive looks up, clamped to `±π/2`.
- Coordinates are world blocks: `0 ≤ x, z < 512` (`WorldSize`), `0 ≤ y < height` (256 for `gen: 3` and `4`); on a wrap world x = 511 is next to x = 0 (positions in `pos` are canonical too).
- `world` (in `hello`, and in `connect` for the bot SDK) is the world's **uuid**, from
  `GET /worlds`, never its display name.

## 8. HTTP

`/ws`, `/worlds` and `/ice` take `?token=` or `Authorization: Bearer`, checked with a constant-time
compare. CORS follows the same allowed-origins list as the WebSocket (§1).

| Request | Response |
|---|---|
| `GET /health` | `ok`, no token |
| `GET /ws?token=…` | the WebSocket, one per player |
| `GET /worlds` | `[{uuid, name, mustMine, createdAt, online[{name, skin}], mods}]`, busiest first, then newest. `mods` lists the mods the world runs: every known multiplayer pack (an array, empty only on a server that knows none; an older server omits it). **Bots are excluded from `online`** — a companion bot never shows in the "who's playing" list |
| `POST /worlds {name, seed, mustMine, gen}` | the new world, in the same shape as one row of `GET /worlds` (this request body is not in `fields.json`: it's plain HTTP, checked by hand against `server/internal/net/http.go`'s `createReq`). `name` is trimmed and must be 1–40 characters; `gen` must be one `supportedGen` (the game sends `NEWEST_GEN_VERSION`, 4) |
| `DELETE /worlds/{uuid}` | 204, or 409 while a **human** is online in it; offered only from Parents |
| `GET /mod/worlds?mod=` | the mod host only (the mod token, §12): the worlds where `mod` is enabled, with their humans online. A poll counts as "host seen" for 15 s |
| `GET /ice` | `{iceServers: [{urls, username?, credential?}]}` for [voice](voice.md): STUN only, plus Cloudflare Realtime TURN credentials (valid ≥ 12 h) when the server has `MC_TURN_KEY_ID` / `MC_TURN_KEY_TOKEN` |
| — | a world with only bots online is not refused: its bots are kicked first with 4006 `unknownWorld`, then the world is stopped. The kick is submitted to the same per-world command inbox as the stop, and that inbox is FIFO, so the kick has already run — the bot/human counts already updated — by the time the stop runs |

## 9. Costs, limits and the bot SDK

- **Chunk generation** (used by the bot SDK's `getBlock`, `region`, `findNearest`, and by every
  client): about 30 ms for the first chunk, then roughly 2–9 ms per chunk; `findNearest` (≤ 25
  chunks, its radius capped at 32 blocks) is about 0.2 s. The whole 1,024-chunk world is about
  6.5 s and ~350 MB, which is about the server's 6 s silence limit above, so a bot must never scan
  the whole world in one synchronous call — it would block past the limit and get dropped (it then
  reconnects). `region` and `findNearest` are bounded well below that.
- **Wire limits**: `MaxOpsPerEdit` 2,000, `MaxExtrasBytes` 256 KiB, `MaxSkinBytes` 32, read limit
  4 MiB, send-queue cap 1 MiB (past it: 4002).
- **`pos`**: at most 10 Hz (`POS_EVERY_MS` = 100), shared by the game and the SDK.

**Writing a bot:** the SDK builds a client from the game's own code (world generator, snapshot
codec, echo rule) so a bot's view of the world matches the kids' exactly. Start with
[`packages/minicraft-bot/README.md`](../packages/minicraft-bot/README.md) — it covers `BotClient`,
`BotWorld`, the edit-gap pacing and the journal/`revert` safety net that this document doesn't
duplicate. Only point a bot at a server built from this branch or later. An older server ignores
`bot`: the bot shows without 🤖, is listed online, can be a spawn target for kids (possibly mid-air
or inside stone), and blocks world deletion. Deploy the server first.

## 10. Geotags

Additive (`proto` stays 1, no `MC_MIN_CLIENT` change). A geotag is a persistent, shared 3D box with a JSON payload,
written by bot clients and read by every opted-in client. The design is
[`docs/superpowers/specs/2026-10-05-geotags-design.md`](superpowers/specs/2026-10-05-geotags-design.md); the
conventions bots agree on are in `docs/geotags.md`. A client that did not send `hello.tags: true` never receives
a tag message.

**The tag** (the same shape in `tags`, `tag` and the `tag-ack` body):
`{id, type, key, box, visible, label, tagger, by, rev, created, updated, data}`.

| Field | Rules |
|---|---|
| `id` | server-assigned positive integer, unique across the server, never reused |
| `type` | `[a-z0-9-]{1,24}` |
| `key` | `""` or `[A-Za-z0-9._/:-]{1,64}`, unique per tagger per world |
| `box` | `[x0, y0, z0, x1, y1, z1]`, six integers, inclusive: `0 ≤ x, z ≤ 511`, `0 ≤ y ≤ height − 1`, `y0 ≤ y1`, `z0 ≤ z1`. `x0 > x1` is a **seam box** (covers `x0..511` and `0..x1`). The span on each axis is at most 256 blocks (x span: `((x1 − x0 + 512) mod 512) + 1`). Anything else is `bad-box`. `src/net/geotag-box.ts` (`boxError`) and `proto.BoxCheck` implement it and both load `src/net/geotag-box.vectors.json` |
| `visible` | drawn on the minimap and the M map; invisible tags go only to `bot: true` clients |
| `label` | at most 32 characters (runes) from letters, digits, space and `. , : ; ' # ( ) / & + -`, else `bad-label` |
| `tagger`, `by` | stamped by the server from the sender (`NameKey`, display name); a client-supplied value is ignored |
| `rev`, `created`, `updated` | `rev` starts at 1 and counts replaces; times are unix ms |
| `data` | always a JSON object (`{}` when empty, never null), at most 4 KiB once compacted: not valid UTF-8, not an object (or an explicit `null`) is `bad-data`, too big is `too-big` |

**Limits** (`welcome.tags`, `proto.DefaultTagLimits`): 4,000 tags and 2 MiB of `data` per world; 2,000 tags and 1 MiB
per tagger per world; past them `full`.

**`tag-ack.err`**: `denied` (an opted-in client that is not a bot; a client that did not send `hello.tags: true` gets no
answer at all), `not-yours` (not the tagger), `no-such-tag`, `bad-msg` (a malformed body, a wrong JSON type for `type`,
`visible`, `label` or `id`, a missing or non-positive `rid`, or a `tag-rm` without a positive `id`; the ack echoes `rid`
when it is a positive integer, otherwise `0`),
`bad-box`, `bad-type`, `bad-key`, `bad-label`, `bad-data`, `too-big`, `full`, `stale`. Validation order is type, key,
box, label, data. The bot SDK adds three codes of its own that never appear on the wire: `unsupported` (the server's
`welcome` has no `tags`), `timeout` (no ack in time) and `closed` (the socket closed before the ack).

**Frames are encoded with HTML escaping off** (`proto.Marshal`; the hub's `enc` uses it), so `<`, `>` and `&` in
`data` and `label` travel as themselves, not as six-byte `\u00xx` escapes. It is the same JSON value to any reader.

## 11. Kingdoms

A treasure block (id 1009, `proto.TreasureID`, generated from the catalog) claims a kingdom: the inclusive 31³ box
of radius 15 around its cell, clamped on y to `0…height−1` and on z to `0…511`, wrapping on x (a seam box has
`x0 > x1`; `src/net/kingdom-box.ts` and `server/internal/proto/kingdom.go` share `kingdom-box.vectors.json`). The
server filters each op of an `edit` in order (the kingdoms as they stand after the earlier ops of the batch): an op
inside someone else's kingdom, or from a bot inside any kingdom, is denied; 1009 onto your own treasure cell is an
accepted no-op; 1009 elsewhere creates your kingdom when you are a player who owns none and its box overlaps none
(touching is allowed), and is denied otherwise; changing your own treasure cell ends your kingdom. The `kingdom` /
`kingdom-gone` frames go out in op order, before the batch's `edit`; the kept ops are sequenced and echoed as one
batch; the denied cells go back to the sender in one `deny`. No message goes up: a kingdom is made by placing the
block. Player rules and the rollout: [`kingdoms.md`](kingdoms.md).

## 12. Mods (Treasure Siege in multiplayer)

Additive (`proto` stays 1). A *mod* is rules code that runs in one Node process, the **mod host**, and not in the browsers. The host
joins a world as a client with a second token, sends the events to draw, and the server relays them unread. The browsers only
draw. The design is `docs/superpowers/specs/2026-10-10-siege-multiplayer-design.md`.

**Mod roles.** The server has a second secret, `MC_MOD_TOKEN`. A hello with that token and `hello.mod` set joins as the
mod host of that mod: it is not a player (it is not in `players`, `join`, `left` or `GET /worlds`), it may send `mod`,
`mod-set` and `mod-lose`, and it receives `mod-up`, `mod-store` and the roster frames. A mod host that joins a world where the mod is
off is closed with 4007 for a wrong token, 1008 for a bad hello, or 4010 `modOff` when the mod is unknown, no human is online or the world is not loaded. A player never
receives 4010.

**No switches (2026-10-12).** The server lists every known multiplayer pack (`proto.KnownModNames()`, from `ModPacks`) in `welcome.mods` and in each
`GET /worlds` row, for every world. `PUT /worlds/{uuid}/mods` is removed (it answers 404 or 405). The `world_mods` table stays in the schema and is not read.
There is no player switch: a browser that knows a listed pack plays it, and sends `mod-up state` with `on: true`. `extras.mods.on` is still written (the listed packs) so an older build reads it.

**Pack ids.** A pack that runs in a mod host has `multiplayer: true` in its `PackDef`; `scripts/gen-server-catalog.ts` writes its id
range to `server/internal/proto/mods_gen.go` (`ModPacks`) and the bedrock id to `catalog_gen.go` (`BedrockID`), and `--check` fails
when either file is stale. `LegalIDs(enabled)` accepts a pack id only while the world lists that pack: an id above `catalogMax` in no
listed pack's range is refused, so the whole batch is rejected with 4003.

**Limits** (`server/internal/proto/mods.go`, `src/net/mod-wire.ts`): `MaxModFrameBytes` 64 KiB per `mod` frame, `MaxModUpBytes` 1 KiB,
`MaxModEvents` 512 (kept by the host's encoder and the client's decoder, not counted by the server), `MaxModScopeBytes` 96 KiB per (world, mod, scope), `MaxModScopes` 64 per (world, mod), `MaxModLoseCells`
4,096, `MaxModNote` 120, `MaxModsPerWorld` 8. An over-size or over-rate `mod` frame closes the host with 1008 and sends
`mod-reset` to the players.

### Mod events

The `ev` of a `mod` frame is a list of events. Each event is an array: the code first, then the items below. Numbers are
rounded to 0.01 (`round2` in `src/net/mod-wire.ts`). `Vec` is `[x, y, z]`. The decoder is strict: it skips an event with a bad
shape, an unknown code or a number that is not finite, cuts strings (names and keys to 64, texts to 120), reads at most 512
events and at most 4,096 cells, and never throws. A `mm` event is at most 40 bytes.

| Code | Event | Audience |
|---|---|---|
| `ms` | spawn a mob: `id, model, x, y, z, yaw, tint` (`tint` is `#rrggbb` or null) | all |
| `mm` | move a mob: `id, x, y, z, yaw`; none is sent for an unchanged rounded pose | all |
| `mh` | a mob was hit: `id` | all |
| `mr` | remove a mob: `id, how` (0 silent, 1 puff) | all |
| `mc` | remove every mob of this mod | all |
| `fs` | a shot: `look, speed, arc, from, to` | all |
| `fp` | particles: `x, y, z, color, n` | all |
| `fb` | a burst: `x, y, z, radius` | all |
| `fc` | cracks on cells: `key, cells, stage` (`cells` is a list of `Vec` or null) | all |
| `fk` | clear the cracks whose key starts with `prefix` | all |
| `sd` | a sound: `name, at, gain` (`at` is a `Vec` or null) | all, or one player when the frame has `to` |
| `mk` | a map marker: `key, marker` (`[x, z, label, color]` or null to remove) | all |
| `hl` | a HUD line: `row, text, color, big` (`text` null removes the row) | one player |
| `hb` | a HUD bar: `row, fraction, color` (`fraction` null removes the bar) | one player |
| `hc` | clear every HUD row of this mod | one player |
| `to` | a toast: `text, merge` (the same `merge` key replaces the last toast). The host sends `merge` with its pack prefix (`<pack>:<key>`, for example `siege:wave`). The browser uses it as it is and adds no prefix | one player |
| `gv` | give items: `item, count, hotbar` | one player |
| `lo` | the treasure is lost: `note` | one player |

## 13. Rollout of the mods (appendix)

Nothing in this section is done by the branch. Julien runs every step. The full runbook is in `server/README.md`, "Treasure Siege in multiplayer: rollout and the host".

- **Version.** `CLIENT_VERSION` is 4. Set `MC_MIN_CLIENT=4` at the rollout (the "outdated" error and 4004; the page reloads once). The per-world gate `MinClientWithMods` and the kick when a switch turns on are gone, because no switch exists.
- **Secrets.** `MC_MOD_TOKEN` is an environment variable of the server, never a flag. It must differ from `MC_TOKEN`: the server refuses to start when they are equal. With `MC_MOD_TOKEN` unset the `mod` role is off: no token matches it, and `GET /mod/worlds` answers 401.
- **Order.** Back up the database. Back up the binary (the first copy is `mcserver.bak-premods` and is never overwritten). Build the server. Make the mod token. Restart `minicraft-server` by its exact name.
  Build `modhost.mjs`. Install and restart the unit `mcmod-siege`. Check that a heartbeat line appears and that `GET /mod/worlds?mod=siege` with the mod token answers 200.
  One script does these steps: `server/scripts/siege-mp-rollout.sh` (it needs `--live` on the real machine).
- **Database.** Two new tables, `world_mods` (not read since 2026-10-12) and `mod_store`, both `CREATE TABLE IF NOT EXISTS`. There is no `ALTER` and no migration. An older binary opens the new database and ignores the tables.
- **Rollback.** Stop `mcmod-siege` (there is no switch to turn off). Put `mcserver.bak-premods` back with `--rollback`. Put the previous `index.html` back and purge `/minicraft/`, in that order.
  After the rollback, pack blocks are invisible, walk-through cells to the older server and client. Research of a client below version 4 is lost. Julien accepted this loss.
