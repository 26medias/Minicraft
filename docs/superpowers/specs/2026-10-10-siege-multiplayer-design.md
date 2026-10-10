# Treasure Siege in multiplayer (spec C)

Status: v1, before gate 1. 2026-10-10. Branch `mobs` (tip 21bdf8f).
Parents: `2026-10-09-siege-overview-design.md` (decisions D1-D9, §5.6, row C), `2026-10-09-mod-system-design.md` (spec A: packs, Mod API v1, hosts)
and `2026-10-10-siege-mod-design.md` (spec B: Mod API v2, the siege rules). Reference docs: `docs/mods.md`, `docs/siege.md`, `docs/multiplayer.md`,
`docs/protocol.md`, `docs/kingdoms.md`, `docs/bots.md`, `server/README.md`. Scope: multiplayer. Solo is built (A and B).

The facts about existing code below were read in the code at tip 21bdf8f. New names are proposals. Each decision in §2 has a one-line reason and the rejected alternative.
Words follow ASD-STE100. Code and field names are quoted as they are.

## 1. Goal and scope

**Goal.** Two players, in one private multiplayer world, each play the Treasure Siege. Each player puts down a Treasure Block. Each player has
their own waves, their own research and their own HUD. A friend's defences shoot at every mob. The rules run in a Node mod host on Julien's
desktop. The Go server relays. The browsers draw.

**Rules that stay (overview §4, §8).**

- R1. Each player has their own waves at their own treasure, and only while that player plays.
- R2. Research is per player per world.
- R3. The mod host down means the siege pauses. Building, mining and every other part of the game keep working.
- R4. A world with no mod host and the siege off is unchanged: same frames, same server answers, same menu, same saves. The one visible addition is an empty `mods` and an empty `hosts` array in `welcome`, and an empty `mods` array in each `GET /worlds` row. An old client ignores them.
- R5. Mobs never hurt, block or collide with players. Players cannot hit mobs.
- R6. The unit is `mcmod-siege`. No new unit, script or command in this work uses a `minicraft-*` name or glob. The live units `minicraft-server` and `minicraft-tunnel` are named only by their exact names, by Julien, in the runbook.
- R7. One rules code base. The rules in `mods/siege/rules/` run unchanged on the browser host, the fake host and the Node host.
- R8. Never break saves (the world v2 rule). Every change is additive. An old binary opens a new database.

**In C.** The Go `mod` role, the relay, the per-world mod list and storage, the kingdom path for a falling treasure; the wire frames; Mod API v3
(a roster of players); the Node host and `ModClient`; the roster-aware siege rules; the browser side (draw, HUD, toasts, give, the Esc switch,
the Parents switch); tests, e2e, budgets; the rollout.

**Not in C.** The B.2 content (Mole, Bat, Sky Cannon, tiers 4-5). Any edit by a mod outside its own pack blocks (a digger needs its own rule, §3.2).
Real authentication (the name is the identity, kingdoms R12). Mobs saved across a host restart. A host in the cloud. More than one host per mod.
Bots as siege players. Players loading mods. A change to `api/` (the cloud save function) or to solo saves.

## 2. Decisions

| # | Decision | Why (one line) | Rejected |
|---|---|---|---|
| C1 | **Mob state and all rules live in the Node host.** The Go server only relays. The browsers only draw. | One authority, so a friend's defences and your mobs agree. The server rule "it never runs a simulation" stays. | Go simulates (a second rules code base). Each browser simulates (two clients disagree; a client can cheat). |
| C2 | **The siege rules become roster-aware.** One director per player, one shared mob book, navigator and defence set. Solo is a roster of one. | R7. The sim from spec B stays green and guards solo. | A separate multiplayer rules module. |
| C3 | **The `mod` role is chosen by the token.** A new secret `MC_MOD_TOKEN` (env only). `MC_TOKEN` is in the public site bundle, so it cannot prove a role. | A player can read `MC_TOKEN` in the bundle. Nobody can read `MC_MOD_TOKEN` there. | A `hello.role` field on the player token. The overview's "static token" reused as it is. |
| C4 | **A mod connection is not a player.** It has no player id, no `join`/`left`, no place in `players[]`, `GET /worlds` or voice, and it does not keep a world loaded. | A bot-style join shows a badge, blocks unload and takes part in voice and spawn. | The host joins as a bot. |
| C5 | **A mod may edit only its own pack blocks, in both directions, anywhere** (kingdoms included): the old cell and the new cell must both be ids of its pack. Nothing else. | This covers the full/empty swap of a defence, which the siege needs in a kingdom. It limits what a stolen token can do (§10). | The overview's "a mod may edit inside kingdoms" with no limit. |
| C6 | **A falling treasure is its own frame, `mod-lose`.** The server checks the owner, the box and the cell list, writes air, ends the kingdom and tells the owner. | The treasure blast is the one place a mod must break an owner's blocks. One checked path is easier to audit than a general right. | The host sends ordinary `edit` ops for the owner's cells. |
| C7 | **Mod storage has two scopes**: the world (`''`) and a player (`NameKey`). The API gains `playerStorage(playerId)`. In solo it is the same store as `storage`, so solo keys do not move. | Per-player director state needs a key space that is not 64 characters of an encoded name. | Encode the player name in the key. Nest the players in one record (one 64 KiB cap for all). |
| C8 | **Facts the player owns stay with the player**: research and the siege switch live in the player's extras, and `away` is live state. The browser sends all three to the host by `mod-up`. **Facts the host owns** (director, ammo) are mod storage. | Whoever must change a fact owns it. The browser needs its research offline to lock Craft cards. | Research in mod storage (the browser cannot write it). |
| C9 | **Two switches.** The world list says what a world offers; it is set from the Multiplayer screen, Parents panel. The Esc switch is per player and only changes that player's view and waves. | No friend can start or stop another player's waves. The Parents panel has a PIN. | One world switch in Esc for any player. A checkbox at world creation only. |
| C10 | **A world that has ever had a mod needs client build 4.** The check is per world, in `Registry.Join`. `MC_MIN_CLIENT` stays 3. | A world with no mod is unchanged (R4). An old client in a siege world would see invisible walk-through defences. | A global `MC_MIN_CLIENT=4`. Admit old clients. |
| C11 | **All wire changes are additive.** `proto` stays 1. One new close code, 4010. `CLIENT_VERSION` becomes 4. | Same rule as every wire change since geotags. | `proto` 2. |
| C12 | **One `mod` frame per tick per audience.** Events are short JSON arrays. Positions are rounded to 0.01. Only mobs that moved are sent. | About 8 KB/s per client in the worst case (§11). JSON is the protocol's norm and is easy to read in a log. | Binary events. One frame per event. WebSocket compression. |
| C13 | **The server relays `ev` without reading it** (size and JSON validity only). **The client validates every event strictly.** | The Go server stays thin. The wire shape lives in one TS file that host and client both import. | The server decodes and re-encodes each event. |
| C14 | **The host allocates mob ids. A joining player gets a baseline** of all live state. A host that goes down makes every client clear its drawings. | A browser reload loses all client state. A crashed host cannot clean up. | Ids from the browser. A client that keeps stale mobs. |
| C15 | **No prediction.** The renderer interpolates each mob over 100 ms from its rendered pose (spec B §4). | Mobs ignore players, so there is nothing to predict. | A jitter buffer. Dead reckoning. |
| C16 | **The host finds worlds by polling `GET /mod/worlds` every 3 s.** It joins a world with a human online and leaves 30 s after the last human. | The siege runs only while players play (R1). No server push is needed. | A host connection to every world. A push channel. |
| C17 | **The host talks to `http://127.0.0.1:8080`, not to the tunnel.** It runs a built bundle `~/minicraft-mp/modhost.mjs` as the user unit `mcmod-siege`. | A local call has no Cloudflare hop and cannot be hit by an edit to the repo checkout. | The unit runs from a worktree (a merge becomes a live deploy, as the bots show). |
| C18 | **Reconnect is restart.** On any disconnect the host disposes the pack for that world and builds a new one from `welcome` and the stored storage. | One path to test. Spec B's rule B6 (drop the wave on load) already defines the result. | A resume protocol with replay. |
| C19 | **The host keeps a chunk window**: chunks within 96 blocks of each active treasure. Outside it, `block()` reads -1. | Mobs and gates live within 50 blocks of the treasure. A full world is 350 MB. | Load the whole world. Generate on every read. |
| C20 | **The host infers the edit kind** from the old and new id (`inferKind`). | Remote ops carry no kind. The siege uses only "rotate versus the rest". | A `kind` field on `edit`. |
| C21 | **The roster is the humans online whose siege switch is on.** Bots are never in it. | Waves exist only for players who asked for them. | All humans. |
| C22 | **World caps: 20 live mobs, 3 gates, 2 waves at the same time.** A third wave waits. | The renderer cap (260 boxes) and the path pool are per world. | Per-player caps (40 mobs would break the cap). |
| C23 | **`away` holds one player's timers.** Away means the tab is hidden, the play-time timer froze the game, or the connection is lost. | The host cannot see a hidden tab. Spec B already has a "held" state. | Count a hidden tab as playing. |
| C24 | **Drops, toasts, HUD rows, gives and the lost-treasure toast go to the wave owner only.** Sounds without a position go to the owner too (`sound.play(..., { to })`). Mobs, shots, blasts, cracks and markers go to every human; a player whose switch is off ignores them. | A friend sees the fight and helps. Only the owner gets the reward. | Everything to everyone. |
| C25 | **A crashed pack restarts after 30 s**, at most 3 times an hour. | A siege that dies for a bug should not need a human. | Stay stopped until Julien acts. |
| C26 | **The pack declares `multiplayer: true`.** The server lists such packs in a generated table with their id ranges. | The server must know which ids are legal in a world. | A hand-written Go table. |
| C27 | **The SDK package holds the host** (`packages/minicraft-bot`, Node 22 or newer). No new dependency. | It already has the world model, the echo rule and the guard. | A new package. |
| C28 | **A dev knob: `--tuning-file`** gives the rules a read-only `tuning` override (e2e fast timers). The live unit never passes it. | Solo e2e injects tuning into the save. A host has no save. | A server endpoint that writes storage. |

## 3. Architecture

### 3.1 The picture

```
browser A ──┐                                  ┌── GET /mod/worlds (poll, 3 s)
browser B ──┼─ wss ─ Cloudflare ─ tunnel ─ mcserver 127.0.0.1:8080 ◀── ws (mod token) ── mcmod-siege (Node host)
bots ───────┘                         │  SQLite: worlds, cells, players, kingdoms, geotags,
                                      │          world_mods, mod_store          (the host holds mobs and rules)
```

The host and the server run on one machine. The host never uses the tunnel. The browsers never see the mod token.

### 3.2 The Go `mod` role

**How it is authenticated.** `MC_MOD_TOKEN` is an env variable (never a flag, so it stays out of `ps`, like the TURN keys). `tokenRole(r)` compares
the presented token, in constant time, with `MC_TOKEN` and then with `MC_MOD_TOKEN`. The result is `player` or `mod`. With `MC_MOD_TOKEN` unset the
`mod` role is off. The server refuses to start when the two tokens are equal. A `hello` that has `mod` but came with the player token closes with
4007. A `hello` on the mod token without `mod` closes 1008. `GET /ws` and `GET /worlds` accept either token. `GET /mod/worlds` accepts the mod token only.
`POST /worlds` and `PUT /worlds/{uuid}/mods` accept the player token only.

**Hello.** `hello.mod` is a pack name (`^[a-z0-9_-]{1,32}$`). The server checks it against the generated table `ModPacks` and against the world's
enabled mods. A failure closes 4010 (`modOff`). One live connection per (world, mod). A second `hello` with the same `bid` takes over (the old one gets
4001). A second `hello` with another `bid` gets 4009. The `name`, `skin`, `bot` and `tags` fields are ignored for a mod: the server sends it no tag frame.

**Visibility.** The mod connection lives in `World.mods[name]`, not in `World.players`. It has no player id. It is not counted in `count`, `humanCount`
or `Empty()`, so the idle timer and the 60 s unload work as today. When a world unloads, the server closes its mod connections with 1001. The mod
connection is not in `welcome.players`, `join`, `left`, `GET /worlds`, voice or spawn targets.

**What it may send.**

| Frame | Allowed | Rule |
|---|---|---|
| `ping` | yes | The same liveness as players (6 s of silence closes). |
| `edit` | yes | §3.2 "Edit rule". At most 2,000 ops per batch. A budget of 4,096 ops per second per world; the rest are denied. |
| `mod` | yes | `ev` valid JSON array, at most 64 KiB per frame, at most 256 KiB per second per world (burst 512 KiB); more is dropped and counted. `to`, when present, must be a human online; else the frame is dropped. |
| `mod-set` | yes | Storage write, §3.4. |
| `mod-lose` | yes | The treasure falls, §3.5. At most 1 per owner per 5 s. |
| `pos`, `fx`, `extras`, `leaving`, `voice`, `vstate`, `tag-set`, `tag-rm`, `mod-up` | no | Dropped without an answer. The connection stays open. |

**Edit rule (C5).** For each op the server reads the cell's current id from `World.cells` (an unedited cell is not a pack block). The op is kept only
when the old id and the new id both lie in the pack's `[Lo, Hi]` range (siege: 1100-1299). Any other op is denied. The kept ops skip the kingdom
filter. Denied cells go back to the mod in one `deny` (the existing frame). A mod can never write id 1009, bedrock, or air over a non-pack block.
Kept ops are sequenced and echoed with `by: 0`. Player ids start at 1, so 0 means "the host". A new pack that needs more (a digger) adds a new
documented rule in its own spec.

**What the relay forwards** (the world goroutine does all of it):

| From | To | Frames |
|---|---|---|
| player | every other client | `edit` (as today), `fx`, `leaving`, `voice`, `vstate`, `join`, `left`, `tick`, `kingdom`, `kingdom-gone`, `deny` (to the sender): unchanged. |
| player | the mod connection of that world | `edit` (all), `join` and `left` (humans, with `key`), `tick` (human poses only, every 100 ms while any human is online), `kingdom`, `kingdom-gone`, and `mod-up` (relayed, `by` set). Never `fx`, `voice`, `vstate`, `leaving`, `extras`, tags. |
| mod | every client | `edit`, as for any author (`by: 0`, echoed to the host too). |
| mod | every human | `mod` without `to` (a broadcast). Never to bots. |
| mod | one human | `mod` with `to`. |
| server | every human and the mod | `mods` (the list changed). |
| server | every human | `mod-host` (host up or down). |
| server | the mod | `mod-store` pages after the snapshot, `mod-ack`, and the last `mod-up` state of every online player. |

A host `hello` while a human is already online gets the cached last `mod-up` of kind `state` for each human at once. The server keeps that cache in memory
(one state, at most 1 KiB, per human) and drops an entry when the player leaves. Only humans can send `mod-up`; the server drops it from a bot.

### 3.3 The per-world mod list

- **Storage.** New table `world_mods(wid, mod, enabled, since)`, primary key `(wid, mod)`. A row is never deleted when a mod goes off; `enabled` becomes 0.
  A world with any row has "ever had a mod" (C10).
- **Who changes it.** `PUT /worlds/{uuid}/mods` with `{ "mods": ["siege"] }`, player token. The site calls it from the **Multiplayer screen, Parents panel**
  ("Treasure Siege in this world"). The panel is behind the PIN when a PIN is set. The server checks only the names (known, `multiplayer`, at most 8).
  The server has no real auth (kingdoms R12), so this is a house rule, not a lock. `GET /worlds` gains `mods: string[]` (enabled names).
- **Effects, in order** (inside the world goroutine when loaded): store the rows; kick online clients whose `ver` is below 4 with the "outdated" error
  (the automatic reload brings the new site); send `mods` to every human and to the mod; close mod connections whose mod is now off with 4010; clear nothing else.
  Blocks that are already placed stay.
- **The Esc switch.** In a world whose list has a mod that this client knows, Esc shows "Treasure Siege". It is a per-player switch (stored in the
  player's extras and sent by `mod-up`). It changes nothing for another player.

### 3.4 Per-world mod storage

- **Tables.** `mod_store(wid, mod, scope, key, value)`, primary key `(wid, mod, scope, key)`; `value` is JSON text. `scope` is `''` (the world) or a player's
  `NameKey`. The flush writes it in the same transaction as the cells. `DeleteWorld` deletes the rows.
- **Keys.** `director` (per player scope), `ammo` and `tuning` (world scope). Markers are not stored: the host rebuilds them from the director. Research is not stored here (C8).
- **Caps.** The host measures the exact cap (64 KiB of UTF-8, the spec A function) and refuses first, so `storage.set` returns false as in solo. The server
  keeps a looser backstop: 96 KiB of key and value bytes per `(wid, mod, scope)`, at most 16 scopes per `(wid, mod)`. It does not copy the JS measure
  (Go and JS print numbers differently). A write past the backstop is dropped and logged.
- **Reads.** After the snapshot, the server sends one forced `mod-store` frame per scope (forced frames skip the 1 MiB send cap, as the snapshot does).
- **Durability.** A write is in memory at once and on disk within 1 s, like cells. A crash loses at most 1 s. The siege already writes only at state changes.

### 3.5 Kingdoms and the treasure

A treasure block is a kingdom in multiplayer (kingdoms spec). The host reads kingdoms from `welcome.kingdoms`, `kingdom` and `kingdom-gone` through the
SDK's `KingdomStore`. `treasure(playerId)` is the treasure cell of the kingdom whose `owner` equals that player's `key`.

**The treasure falls (`mod-lose`).** The host sends `{ rid, owner, cells, note? }`. The server accepts it only when: the owner is a human online with a kingdom;
there are at most 4,096 cells; every cell is inside the owner's 31³ box; the cells include the treasure cell; and the rate rule holds. The server then:

1. writes id 0 to every cell (a normal sequenced write, `by: 0`);
2. ends the kingdom with the same effect as kingdom rule 3 (the owner changes its treasure cell): `kingdom-gone` goes out before the `edit`, and the row is deleted in the next flush;
3. sends the owner a `mod` frame with the event `["lo", note]` and sends the host `mod-ack { rid, ok: true }`. A refusal is `mod-ack { rid, ok: false, err }`.

The owner's browser then gives the treasure back (§7) and shows the engine toast with the note. The zone has ended: friends may build there. The owner
may place the treasure again. A friend may also place their treasure over the old box first (accepted, §15; question Q9).

**Rights.** During a wave the kingdom stays. Friends cannot edit it. The host may swap defence variants in it (C5). The owner mining the treasure back
ends the kingdom by the existing rule; the host sees `kingdom-gone` and ends that player's wave (spec B). Defences stand in the owner's kingdom or in the
open. A friend's defences outside the box still shoot at any mob.

## 4. Wire protocol additions

All additive. `proto` stays 1. `CLIENT_VERSION` becomes 4. `docs/protocol.md`, `src/net/protocol.ts`, `src/net/wire-fields.ts`, `proto.go` and
`testdata/fields.json` change together; `protocol-docs.test.ts` and the Go reflection test name the one that was forgotten.

**Hello.** `hello.mod?: string`. Only the host sends it.

**Welcome (every role).** `mods: string[]` (enabled names, always an array) and `hosts: string[]` (mods whose host is connected now, always an array).
An old server sends neither; a new client then offers no pack in multiplayer (A2 as today). For the mod role only: `players[].key?` (the `NameKey`).
`catalogMax` stays 1009 (A16). A client computes the legal ids of a world as `catalogMax` plus the id ranges of its compiled packs that the world lists.

**`join`.** For the mod role only: `key?: string`.

**New frames** (`t`; direction; fields):

| `t` | Direction | Fields | Notes |
|---|---|---|---|
| `mod-up` | player → server → mod | `mod, kind, data, by?` | `kind` is `state` or `craft`. `data` is a JSON object of at most 1 KiB. A state is `{ on, away, research, fresh }` (`research`: at most 64 ids of at most 64 characters). A craft is `{ recipe, kind }`. At most 4 per second per player (burst 8). `fresh: true` is set on the first state after each `welcome`. The server sets `by`. Dropped when the mod is off in the world. |
| `mod-set` | mod → server | `mod, scope, key, value` | `key` follows the storage key pattern. `value: null` deletes the key. |
| `mod-lose` | mod → server | `rid, owner, cells, note?` | §3.5. `cells` is `[[x,y,z], …]`, at most 4,096. `note` at most 120 characters. |
| `mod` | mod → server → human | `mod, n, to?, ev` | `n` is the host tick number (for logs). `to` is a player id; the server drops it before the relay. `ev` is an array of events (below). |
| `mods` | server → human, mod | `mods` | The world's enabled list changed. |
| `mod-host` | server → human | `mod, up` | The host for `mod` connected or closed. A takeover sends `up: false` then `up: true`. |
| `mod-store` | server → mod | `mod, scope, data` | One frame per scope, after the snapshot. `data` is the scope's record. |
| `mod-ack` | server → mod | `rid, ok, err?` | The answer to `mod-lose`. `err`: `no-owner`, `no-kingdom`, `outside`, `no-treasure`, `too-many`, `rate`. |

**Events in `ev`** (`src/net/mod-wire.ts` is the one file that encodes and decodes them; host and browser both import it). The first item is the code.
Numbers are rounded to 0.01. At most 512 events per frame. A client ignores a code it does not know.

| Code | Event | Audience | Meaning |
|---|---|---|---|
| `ms` | `[id, model, x, y, z, yaw]` | all | `mobs.spawn` (the model name has no pack prefix). |
| `mm` | `[id, x, y, z, yaw]` | all | `mobs.move`. |
| `mh` | `[id]` | all | `mobs.hurt`. |
| `mr` | `[id, how]` | all | `mobs.remove`; `how` is 0 silent, 1 puff. |
| `mc` | `[]` | all | `mobs.clear()` of this mod. |
| `fs` | `[look, speed, arc, x0, y0, z0, x1, y1, z1]` | all | `fx.shot`. |
| `fp` | `[x, y, z, color, n]` | all | `fx.puff` (`null` for an unset option). |
| `fb` | `[x, y, z, radius]` | all | `fx.blast`. |
| `fc` | `[key, cells, stage]` | all | `fx.cracks` (`cells: null` clears). |
| `fk` | `[prefix]` | all | clear the crack groups of a prefix (the host cleanup). |
| `sd` | `[name, x, y, z, gain]` | all, or `to` | `sound.play`. `x, y, z` all `null` means a local sound. |
| `mk` | `[key, marker]` | all | `markers.set` (`null` removes). |
| `hl` | `[row, text, color, big]` | `to` | `hud.line`. |
| `hb` | `[row, fraction, color]` | `to` | `hud.bar`. |
| `hc` | `[]` | `to` | clear every HUD row of this mod. |
| `to` | `[text, merge]` | `to` | `toast`. |
| `gv` | `[item, count, hotbar]` | `to` | `give`. |
| `lo` | `[note]` | `to` | the treasure fell (§3.5). |

A broadcast `mod` frame has no `to`. A per-player frame has `to` and holds only `hl hb hc to gv lo` and a targeted `sd`. The host sends at most one broadcast
frame per tick and one per player. A tick with no events sends nothing.

**HTTP.** `GET /mod/worlds?mod=siege` (mod token) answers `[{ uuid, name, humans }]`: the loaded worlds that list the mod and have at least one human online. `PUT /worlds/{uuid}/mods` answers the
world's listing row; it answers 400 for a bad body or an unknown or non-multiplayer name, and 404 for an unknown world. The CORS methods list and the `OPTIONS` route gain `PUT`.

**Limits.** `MaxModFrameBytes` 64 KiB. `MaxModUpBytes` 1 KiB. `MaxModEvents` 512. `MaxModScopeBytes` 96 KiB. `MaxModScopes` 16. `MaxModLoseCells` 4,096.
Mods per world: 8. Mod edit budget: 4,096 ops per second per world.

**Close code.** 4010 `modOff`: the mod is unknown, or not enabled in this world. The host does not reconnect to that world until
`GET /mod/worlds` lists it again. The browser never sees it. Add it to the close table in `protocol.md` and to the `FATAL` set in `src/net/mp-client.ts`.

**Versioning and back-compat.**

| Case | Result |
|---|---|
| New client, old server | No `mods` in `welcome`: no pack offered in multiplayer, no Parents switch (no `mods` in `GET /worlds`). Unchanged play. |
| Old client (ver below 4), new server, world with no mod ever | Unchanged. It gets `mods: []`, which it ignores. |
| Old client, world that has ever had a mod | Refused with the "outdated" error (`min: 4`) and close 4004, in `Registry.Join`. `JoinError` gains `Min`. The browser reloads once into the new site; a bot gets `OutdatedClientError` until its SDK is rebuilt. |
| Old client already online when a mod is switched on | Kicked the same way when the list changes. |
| New host, old server | The old server does not know `MC_MOD_TOKEN`: close 4007. |
| New server, no host running | `hosts: []`. Players can switch the siege on and build; no wave comes. The Esc panel says why. |
| Old binary, new database | It ignores `world_mods` and `mod_store`. It rejects pack ids (above 1009) in edits with 4003, so a player cannot place one. Existing pack cells stay as invisible cells. |

`MC_MIN_CLIENT` is not raised by C (decision C10). Julien may raise it later; nothing here depends on it.

## 5. Mod API v3 (the roster)

Spec A designed every per-player verb with a `playerId`. Solo uses id 0. C fills the same verbs for many players. The changes:

| Change | Meaning |
|---|---|
| `players()` | The roster: humans online whose siege switch is on. Solo: `[me()]`. Bots are never in it. |
| `me()` | Solo: the player. Multi: the host itself, `{ id: 0, key: '', name: <mod> }`. Rules must not call it (the siege does not). |
| `ModPlayer.away?: boolean` | True while the player is away (C23). Solo: always absent. |
| `onJoin(p)`, `onLeave(p, why)` | Called per player. Solo: once each, as today. `why` is `'exit'` when the player leaves or the host stops, `'off'` when the player's switch goes off or the pack crashes. |
| `playerStorage(playerId)` | A `storage` object for one player (scope = the player's key). Solo, id 0: the same object as `storage`. An unknown id: a store that reads empty and refuses writes. |
| `sound.play(name, x?, y?, z?, { gain?, to? })` | `to` limits the sound to one player. Solo ignores it. |
| `researchLevel`, `hasResearch` | From the last `mod-up state` of that player. Unknown player: 0, false. |
| `count`, `aim` | Multi: always 0 and null (the inventory stays in the browser). The siege does not use them. |
| `give`, `toast`, `hud.line`, `hud.bar`, `treasure`, `loseTreasure` | By `playerId`. Multi: `give` runs the same `resolveGive` checks on the host and the client checks again. `loseTreasure` checks the owner's kingdom, the box and the treasure cell on the host, sends `mod-lose` and returns true; it returns false when its own check fails. The server checks again; a race ends in a `kingdom-gone` the host already reads. |
| `markers.set`, `mobs.*`, `fx.*` | Unchanged. They are broadcast (C24). |

`ApiPort` (src/mods/api.ts) changes from "the one local player" to a port with a player argument: `players()`, `count(id, item)`, `research(id)`,
`aim(id)`, `give(id, item, count, hotbar)`, `away(id)`. `ApiCtx.hud` takes a player id. The solo port answers only id 0, so every solo test keeps
its meaning. `HostCore` gains `playerJoined(p)`, `playerLeft(p, why)` and `setAway(id, bool)`. In solo `start()` and `end()` call the first two once.
Slice C0 lands the types, the fake-host recording per player, and the suite cases before any host uses them.

`PackDef.multiplayer?: boolean` (default false) says that the rules are roster-aware. `gen-server-catalog.ts` writes `server/internal/proto/mods_gen.go`
with the multiplayer packs and their `idRange`. `--check` compares it, as it does for `catalog_gen.go`. A pack without the flag is never offered in multiplayer (A2 holds).

## 6. The Node mod host

### 6.1 Parts

All code is in `packages/minicraft-bot/src/` and uses only SDK-allowed modules. The guard allow-list gains `src/game/research.ts` (pure; `api.ts` imports it).

| Part | Job |
|---|---|
| `mod-client.ts` `ModClient` | `listWorlds()` (the `/mod/worlds` call), `connect(world)`: opens the socket with the mod token and `hello.mod`, keeps the world model (`WorldCore`: snapshot, echo rule, `deny` restore), the `KingdomStore`, the player table (humans only), the `mod-up` states and the storage pages. It sends `edit`, `mod`, `mod-set`, `mod-lose`. It reconnects with the bot `Reconnector` back-off. |
| `node-port.ts` `NodePort` | The third `ApiPort`. Reads go to the chunk window. Writes apply the refusals of `GameLoop.setCell` (loaded, in the world, not bedrock, not 1009, not inside a player using `nearImageX`, 512 per call, 2,048 per tick), apply to the local world, and queue an `edit`. The mob, fx, sound and marker ports append events to the tick's outbox. |
| `chunk-window.ts` | Decides which chunks exist (C19). |
| `drawn-state.ts` | The live mobs, markers, crack groups and per-player HUD rows. It builds the baseline for a joining player. It reuses `createPortRecorder`'s live maps. |
| `node-feed.ts` | Turns every applied op (snapshot, echo, own write) into `EditQueue` items with `inferKind`. It replaces `feedFromWorld` (the Node world is written by `applyRemoteOps`, a write with no kind, so the spec A funnel drops it). The tracked index is built from the snapshot cells. |
| `node-host.ts` `createNodeHost` | `HostCore` over `NodePort`. One per connected world. |
| `modhost.ts` + `scripts/modhost.ts` | The runner: the poll loop, one `NodeHost` per world, signals. `npm run modhost -- --mod siege`. `npm run build:modhost` writes `dist-modhost/modhost.mjs`. The runner is not exported from the SDK `index.ts`, so the SDK bundle and the site never hold the name `MC_MOD_TOKEN`. |
| `src/mods/infer-kind.ts` | `inferKind(oldId, newId)`: same row and same `empty` is `rotate`; new is air is `mine`; old is air is `place`; a swap of two other blocks is `replace`; the rest is `world`. A pure function with shared vectors. |
| `src/net/mod-wire.ts` | Event types, encoder, strict decoder, limits. Imported by the host and the browser. |

### 6.2 The third implementation of the Mod API

`createNodeHost` is `HostCore` plus `NodePort`, the same way `createBrowserHost` and the fake host are. `createModApi` builds the same API object.
`runApiSuite` gains a **loopback rig**: `NodePort` over an in-memory transport, with a scripted server that plays `welcome`, `edit` and `mod-up`.
The suite reads what the host sent through `decodeFrames(frames) → recorder`, the same `rec` shape the other two rigs use. Roster cases run on the fake
host (multi mode) and on the loopback rig.

### 6.3 Tick source and timing

- `HostLoop` schedules with a `setTimeout` chain on an absolute 100 ms grid and feeds `performance.now()` deltas to the spec A `Stepper`. A tick is: (1) drain the
  inbound queue (frames from the socket: edits, joins, `mod-up`) into the world and the `EditQueue`; (2) `HostCore.tick` (rules); (3) flush the outbox: one
  `edit` (split at 2,000 ops), `mod-set`s, then the `mod` frames. Frames are never sent inside rules code.
- A stall of more than 500 ms (GC, a busy machine) is logged and the accumulator is cleared. There is no catch-up, as in the browser. Rule time is mod time
  (`ticks * 100`), so a stall only slows the siege.
- The chunk window loads after the tick, inside the same 100 ms slot: at most 1 chunk per tick while a wave is in `warn` or `active`, at most 4 otherwise.

### 6.4 World reading (the `Reader`)

`createReader(nodePort)` gives the rules their `Reader`. `block()` reads the host's `World` through `getChunk` and never generates. The window holds the
chunks within 96 blocks of each active treasure (a player in the roster with a kingdom), wrap-aware, about 144 chunks (18 MB) per treasure. A treasure that
appears gets its window at once, 1 chunk per tick; the warning (45-90 s) is long enough. A window is dropped 60 s after its owner leaves. Cells outside any
window read -1, and spec B's rules already treat -1 as "hold". Edits to unloaded chunks stay in the overlay and apply when the chunk is built.

### 6.5 Players join and leave

- A human `join` or `welcome.players` entry starts a record `{ id, key, name, x, y, z, state? }`. The host adds the player to the roster when a `mod-up state` has `on: true`.
  It calls `playerJoined(p)`. The first state of a session (`fresh`) or an off-to-on change makes the host send that player the **baseline**: `mc`, `fk`, `hc`, then every
  live mob, marker, crack group and HUD row. This also covers a browser reload (takeover sends no `join`).
- `left`, or a state with `on: false`, calls `playerLeft(p, 'exit' | 'off')`. The rules end that player's wave in puffs, clear its markers and HUD, and flush its director.
  Other players' waves go on.
- A state with `away` changes only `ModPlayer.away`. A state with new `research` changes `researchLevel`.
- When the roster is empty, the host keeps the pack alive for 30 s, then disposes it and leaves the world (C16).

### 6.6 Per-player director state

The director, the wave timers, `flags` and `sessions` are per player and live in `playerStorage(id)` under the key `director`. The mob book, the navigator, the
defence set and the `ammo` and `tuning` keys are per world. A mob records its owner. Spec B's rule "a wave starts only within 50 blocks of the treasure and holds when
the owner is farther" is per owner. A held or away owner's mobs are frozen, and defences do not target frozen mobs (so a held wave is not won by a friend). Rule changes
are in §8.

### 6.7 Crash, restart, reconnect

- **A rules hook throws** 5 times in a row: spec A isolation stops the pack. The host clears what it drew (the usual order: `onLeave`, `dispose`, mobs, markers, cracks, HUD
  rows), tells every player "Treasure Siege stopped. It will try again soon." and restarts the pack after 30 s, at most 3 times an hour (C25).
- **The host process dies.** The server sees the close and sends `mod-host { up: false }`. Every browser clears mobs, shots, cracks, markers and HUD rows of that mod
  (the client-side twin of the cleanup order). Waves are lost, as in solo after a reload (B6): on the next start `warn`, `active` and `won` read as `idle` with the
  first countdown halved. `armed` stays. Treasures are safe: a wave only ever removes blocks at the moment a treasure falls.
- **The socket drops** (server restart, 6 s of silence): the host disposes the pack (ports muted, no sends), keeps its process, and reconnects with the back-off. On
  `welcome` it builds a new pack from the stored storage. The same code runs for a restart and for a reconnect.
- **SIGTERM** (`systemctl --user stop mcmod-siege`): the host calls `dispose` with `'exit'` on every world (director state is kept), waits at most 2 s for the sends to
  drain, closes with 1001 and exits. `TimeoutStopSec=10`. Never stop it with SIGKILL.

### 6.8 The process and the unit

`npm run modhost -- --mod siege --server http://127.0.0.1:8080 [--tuning-file <json>] [--state <file>]` reads the mod token from `MC_MOD_TOKEN` or, for the live unit,
`~/minicraft-mp/mod-token` (mode 600). Tests and agents never read that file. `--state` keeps the `bid` across restarts so a restart takes over the old connection. The user
unit `~/.config/systemd/user/mcmod-siege.service` runs `node ~/minicraft-mp/modhost.mjs --mod siege --server http://127.0.0.1:8080`, `Restart=on-failure`, `RestartSec=5`,
and no `After=` or `Requires` line. The host retries until the server is up, so stopping one unit never stops the other. `--tuning-file` is refused when the server host is not loopback or `--live` is set.

## 7. The browser

The browser draws what the host sends. It runs no siege rules. A new `MpModLink` (`src/mods/mp-link.ts`) is built only when `welcome.mods` lists a mod that this client knows
(zero cost otherwise: no object, no listener, no DOM; a counter test pins it).

- **Packs on.** `activePackNames(save, true)` stays `[]` for a solo save. A new `mpActivePacks(welcome.mods, extras.mods.on)` returns the world's mods that the player switched on.
  Recipes, research, tabs, rows and sounds follow it through the same `Inventory.setPacks` path as solo. A2's test stays; a new test pins the multiplayer rule.
- **Draw.** `MpModLink` decodes each `mod` frame with `mod-wire.ts` and calls the same `createModDrawing` ports as the solo host (mobs, fx, cracks, sound), `ModHud` and the toast
  system. It keeps a map from host mob id to renderer id. It adds the pack prefix to models, looks and sounds. It ignores every frame while the player's switch is off, and any mod the world
  does not list. It validates each event (finite numbers, strings cut, at most 512 events, unknown codes skipped).
- **Markers.** `mk` events feed the M map's `modMarkers` argument (spec B). The minimap gets none in C.
- **Give.** `gv` runs `resolveGive` (the pack must be on for this player) and the existing give path. `lo` runs `applyTreasureGrant` (the kingdom is gone, so the count goes back to 1), then shows
  the engine's lost-treasure text with the note.
- **Interpolation.** Each `mm` starts a 100 ms move from the pose being drawn, wrap-aware, with a snap above 8 blocks (spec B). A late frame slows a mob for a frame and never snaps it.
- **Edits with `by: 0`.** The host's edits skip the friend-swing animation and the friend place/break sound. A test pins it.
- **What it sends.** After `welcome`: `mod-up state { on, away, research, fresh: true }`. Then a state when the switch, the research or `away` changes (at most 4 per second). After
  `applyCraft`: `mod-up craft`. `away` is true while the tab is hidden, the play-time timer froze the game, or the connection is lost.
- **Host down.** `mod-host { up: false }` clears every drawing of that mod and sets the Esc panel line "The siege is sleeping. Ask a parent to wake it up." (the sentence the server-sleeping screen already uses).
- **Esc and Parents.** The Esc entry is named from the pack ("Treasure Siege") and shows only in a world that lists a known mod. Its panel has the switch, the blurb and the host line.
  The Multiplayer screen's Parents panel has "Treasure Siege in this world". It calls the `PUT` and is hidden against an old server.
- **Extras.** `ExtrasData` gains `research?: string[]` and `mods?: { on: string[] }`. Both are optional, so a client that does not know them drops them (this is why C10 keeps old clients
  out of mod worlds). The server stores extras as it always has; it does not read them.

## 8. Rule changes in `mods/siege/rules/` (slice C2b)

Each change keeps solo behaviour. The spec B sim and its tests stay green and guard it.

- `index.ts` keeps a `Map<playerId, Siege>`. `onJoin(p)` creates a director for `p` (reads `playerStorage(p.id).get('director')`). `onLeave(p, why)` ends it. `tick()` ticks every
  director, then the shared parts once. `onCraft(e)` goes to the director of `e.playerId`.
- `Director`, `MobAi` and the rows take a `playerId` in place of the literal `0` (`treasure(0)`, `researchLevel(0)`, `players()[0]`, `toast(0, …)`, `loseTreasure(0, …)`, `hud.*(0, …)`,
  `give(0, …)`). A `mob` carries `owner`. The drop and the toast go to the owner.
- `away` (and the distance rule) hold a director: countdowns do not advance, spawning stops, the attack timer holds, its mobs freeze.
- Shared caps: 20 live mobs; 3 gates (a second wave gets the free gates, at least 1; if none is free the gate search waits); at most 2 waves in `warn` or `active` (a third director stays in
  `idle` and shows "A wave is waiting."). The tuning keys `liveMax` and `gateMax` stay; a new key `wavesMax` (1-3, default 2) is added and clamped like the others.
- Marker keys get the owner id (`gate0.p3`). Labels stay "Gate" and "Treasure" (question Q4). Sounds without a position pass `to: ownerId`.
- Wave seeds hash the player key too, so two players never get the same wave.
- The `crafted` flag, the first-defence toast and `learnedText` come from `onCraft` and the `mod-up craft` event.
- A solo save keeps exactly the keys `director` and `ammo` (B12). A golden test pins it.

## 9. Persistence and "never break saves"

- **Database.** `CREATE TABLE IF NOT EXISTS world_mods`, `mod_store`. No `ALTER`. No existing column or row changes. The binary needs no migration step. A pre-C database opens under the new
  binary. A post-C database opens under the old binary, which ignores the tables (a test builds the base-commit binary and does both).
- **Cells.** Pack blocks are ordinary cells with ids above 1009. `CatalogMax` stays 1009. `ValidateOps` takes a predicate for the legal ids of the world instead of one number.
- **Players.** Extras gain two optional fields (§7). Nothing else about a player changes.
- **Solo and the cloud.** Untouched. `api/` is not changed. The solo `mods` record, `PlayerSave.research` and `treasure` keep their shape.
- **Mod off, blocks stay.** Switching a world's mod off keeps `world_mods` rows (`enabled = 0`) and every placed block. An old client still cannot join (C10), so nothing strips the extras.
- **Delete.** There is no world delete today (no-delete rule). If one returns, `DeleteWorld` also deletes the two tables' rows (a test pins the SQL list).

## 10. Security

| Threat | Defence |
|---|---|
| A friend cheats damage, kills, drops, waves | These are host code. A client can send only `mod-up` (advisory, 1 KiB, 4 per second) and ordinary edits. |
| A friend forges research, `on` or `craft` | Accepted. It affects only that player's own crafting and own waves (kingdoms R12: the name is the identity). A modified client can already give itself any block. |
| A friend griefs another player's waves | The switch is per player. The world list is behind the Parents PIN. A friend's defences only help. |
| A friend floods the host | `mod-up` is rate-limited and size-capped by the server. The host's inbox is bounded; a slow host is kicked 4002 like a bot, and reconnects. |
| The host floods players | Edit budget 4,096 ops per second; `mod` frames 64 KiB and 256 KiB per second per world; the existing 1 MiB per-client queue still kicks a slow client. |
| A stolen mod token | It cannot edit any non-pack block. It can run `mod-lose` once per kingdom, for at most 4,096 cells, only while the owner is online, 1 per 5 s. It can read worlds that have its mod on. It cannot change a mod list. Rotate it by editing `~/minicraft-mp/env` and `mod-token`, then restarting both units. |
| The mod edits another player's kingdom | Only a pack-to-pack variant swap, or the owner's own `mod-lose` (§3.2, §3.5). Test per row of the table. |
| A bot enters the siege, or floods mod frames | Bots are not in the roster. The server drops `mod-up` from a bot and every mod frame from a connection that is not the mod. A bot still obeys the kingdom filter and the SDK edit gap. |
| A rogue host event crashes a browser | The client decodes strictly, cuts strings, bounds counts, skips unknown codes. A fuzz test runs random events. |
| The token reaches the browser | The site build never reads `MC_MOD_TOKEN`. `check-dist` fails a bundle that holds the string `MC_MOD_TOKEN`. |

## 11. Budgets

- **Bandwidth.** One mob move event is about 36 bytes. Worst case: 20 mobs all moving, plus 10 shots a second, two players. Host to server: about 8 KB/s. Server to each client: about 8 KB/s.
  Budget: at most 10 KB/s per client in that case, at most 1 KB/s with the siege idle. A test measures it at the Go server (§12). The knob `MOD_MOVE_EVERY` (send moves every second tick, the
  renderer already interpolates) is the fallback if a real tunnel needs it. It is off.
- **Host CPU.** One `HostCore.tick` at most 8 ms p95 with two simultaneous waves (the spec B budget, 800 expansions per tick shared). The chunk load adds at most 10 ms in the same slot.
  The process uses at most 25 % of one core with two waves and 2 % idle.
- **Host memory.** At most 300 MB resident with two worlds and four treasure windows.
- **Browser.** One `mod` frame costs at most 0.5 ms to apply with 20 moves. The spec B draw budget holds (260 boxes, 506 calls worst frame).
- **Server.** The relay costs one extra JSON validation per `mod` frame. The world goroutine never blocks (every send is the bounded queue).

## 12. Tests (each shown red on a broken build)

A reviewer applies each "red on" mutation and runs the test. The result goes in the wave log. A test that cannot be made red is not accepted.

### 12.1 Go (`cd server && go test -race ./...`)

| Test | Proves | Red on |
|---|---|---|
| `TestModRoleAuth` | The role comes from the token; the player token with `hello.mod` gets 4007; the mod token without `mod` gets 1008; no `MC_MOD_TOKEN` disables the role; equal tokens refuse to start | a build that reads the role from the hello |
| `TestModInvisible` | The mod is not in `players[]`, `join`, `left`, `/worlds`, voice or spawn; `humanCount` and `Empty()` ignore it; the world unloads at 60 s and the mod is closed 1001 | a build that registers the mod as a bot-like player |
| `TestModEditRules` | A table: pack-to-pack in a kingdom kept; pack-to-air, air-to-pack, 1009, an unedited old cell, another pack's id all denied; `by: 0` on the echo | a build with the overview's unrestricted kingdom right |
| `TestModLose` | Owner online; box; treasure cell included; at most 4,096; `kingdom-gone` before the edit; owner gets `lo`; second call refused; rate 1 per 5 s | a build with no box check; a build that keeps the kingdom |
| `TestModRelayScope` | Humans only get `mod`; `to` routes to one; mod never gets `fx`, `voice`, tags; `mod-up` relayed with `by`; size, rate and burst caps | a build that sends to bots or to everyone |
| `TestModHostUpDown` | `mod-host` on join, close and takeover (down then up); two hosts with two `bid`s get 4009 | a takeover that sends nothing |
| `TestWorldMods` | `PUT` validation (unknown, non-multiplayer, over 8); rows kept on off; old clients kicked; `mods` broadcast; listing field | a build with no version gate |
| `TestModStore` | Scopes, backstop cap, 17th scope refused, flush in the cell transaction, reload, welcome pages are forced | a build that skips the flush |
| `TestPackIDs` | A player may place a pack id only in a world that lists the pack; `ValidateOps` ranges; `catalogMax` still 1009 | a build with one global max |
| `TestSchemaCompat` | A pre-C database copy opens; the base-commit binary opens a post-C database | a build that uses `ALTER TABLE` |
| `TestModBandwidth` | A scripted host sends 20 moving mobs for 60 s to two clients: at most 10 KB/s each; idle at most 1 KB/s | a host that sends unmoved mobs or 6 decimals |

### 12.2 TypeScript (root vitest, bot SDK suites)

| Test | Proves | Red on |
|---|---|---|
| `mod-wire.test.ts` | Every event round-trips; strict decoding (NaN, long strings, 513 events, unknown code); fuzz | a decoder that accepts NaN; an encoder that drops `yaw` |
| Shared API suite, loopback rig | The Mod API on the Node host: reads, refusals, events, storage, cadence (10 ticks/s with jittery timers), error isolation; the roster cases, including `playerStorage` scopes (solo: the same store as `storage`) | a host that sends player A's HUD to B |
| Round-trip property | A random call sequence on the Node host, decoded and applied by the browser link, records the same `rec` as the fake host | a wrong event order (move before spawn) |
| `infer-kind.test.ts` | The vectors; a `NodeFeed` run gives the same tracked set and kinds as the browser funnel for the same edits | a table that calls a turn a place |
| `chunk-window.test.ts` | Which chunks load, order, 1 per tick in a wave, -1 outside, wrap, drop after 60 s | a window that generates on read |
| `host-loop.test.ts` | Fixed step; no catch-up after a 2 s stall; SIGTERM drains | a loop that catches up |
| `restart.test.ts` | Reconnect equals restart: mid-wave drop gives `idle` halved, `armed` kept, clients cleared, storage consistent | a reconnect that keeps old mobs |
| `siege.mp.sim.test.ts` | Two players on the fake multi host: A's wave and B's turret; drop to A only; B's independent wave; caps 20/3/2; A leaves mid-wave; away holds A only; treasure mined back | rules that use player 0 |
| Solo regression | The spec B sim, and a golden of the solo save keys (`director`, `ammo`) | a build that moves `director` into a nested map |
| `mp-link.test.ts` | Ignored with the switch off or an unknown mod; id map and cleanup; baseline; host down clears; `by: 0` no swing; `lo` re-grants the treasure; `gv` obeys `resolveGive`; zero cost with `mods: []` | a link that draws with the switch off |
| `mp-mods-menu.test.ts` | The Esc entry and Parents switch models; the host-down line; string lint (12 words, ban list) on every new kid-facing text | a menu shown in a world with no mod |
| `protocol-docs.test.ts`, `fields.json` | The new tables match Go and TS | a field in only one language |
| SDK tests | The guard allow-list; `ModClient` against a scripted server; the bundle holds the label and no test-pack name | an import outside the allow-list |
| `check-dist` | The site bundle never holds `MC_MOD_TOKEN`; the modhost bundle builds | a bundle that reads the env name |
| `nopack` and `shipped` projects | Goldens unchanged: with `mods: []` the multiplayer menu, the Esc items and the frames are as before, except the empty arrays of R4 | a menu that shows the entry always |
| `gen-server-catalog --check` | `mods_gen.go` equals the pack ranges | a changed range with no regeneration |

### 12.3 E2E (`npm run e2e:siege-mp`)

`scripts/siege-mp-e2e.ts`. It starts its own `mcserver` on a temp database (`MC_MOD_TOKEN=e2e-mod`, 127.0.0.1:18082), its own Vite on 5176, and its own `modhost` with `--tuning-file` (fast timers, inside
the clamp ranges). It checks that each port is free and stops its own by port only (`fuser -k <port>/tcp`). Two headless Chromium browsers start with `--mute-audio`. Every page aborts any
request not to localhost, and such a request fails the run. It needs `MODS_E2E_SCRATCH`. It never reads `~/minicraft-mp`. Oracles are the DEV-only `window.__mc` (drawn mob count, HUD rows,
markers, the host link state).

| Scenario | Proves | Red on |
|---|---|---|
| M1 baseline | A world with the siege off: no frame but the empty arrays of R4, no menu entry; B sees nothing; the existing `e2e:mp` still passes | a server that sends `mods` content when empty |
| M2 two players | Both switch on, place treasures, craft, place defences. A's wave: both browsers draw the mobs; B's turret hurts A's mob; A gets the drop and toast, B does not; A's HUD shows the wave, B's does not | a host that broadcasts HUD |
| M3 treasure falls | A with no defence: soft fall; the block returns to A's bar; the kingdom ends; B can build in the crater; screenshots read | a server that keeps the kingdom |
| M4 hard fall | After a won wave, a hut round the treasure: at most the hemisphere is removed; defences stay | a blast that breaks defences |
| M5 host death | Kill the host: both browsers clear mobs and HUD in 1 s and show the sleeping line; build still works; restart: waves come back idle | a client that keeps stale mobs |
| M6 reload mid-wave | A reloads: baseline restores mobs and HUD; the wave goes on | a host with no baseline |
| M7 old client | A raw hello with `ver: 3` into the siege world is refused 4004 `outdated`; into a world with no mod it is admitted | a missing gate |
| M8 caps | Two simultaneous waves; a third switch-on waits; 20 mobs total | rules with per-player caps |

Playtest checkpoints (a person reads the screenshots): after C3b (the friend's view of a fight, two gates, the owner-only HUD) and after C4.

### 12.4 Perf

`perf:bench --phases wave` runs with 20 scripted mobs driven by recorded `mod` frames (no host). The draw metrics are the spec B numbers. `scripts/modhost-bench.ts` runs the host with two waves
on a real generated world and reports p50 and p95 tick time, the chunk load time and RSS against §11.

## 13. Slices and order

| Slice | Content |
|---|---|
| **C0** (serial) | The contract: Mod API v3 types, `ApiPort` per player, fake host multi mode and per-player recording, shared-suite roster cases (red first), wire types in TS and Go, `fields.json`, `protocol.md` tables, `mod-wire.ts` with the codec and fuzz, `PackDef.multiplayer`, `mods_gen.go` and the generator `--check`, `CLIENT_VERSION` 4, the loopback transport |
| C1 | Go: config and role, hello branch, `World.mods`, relay, edit rule, `mod-lose`, `world_mods`, `mod_store`, HTTP routes, version gate, tests |
| C2a | SDK: `ModClient`, `NodePort`, window, drawn state, feed, host loop, runner, `modhost` script and bundle, unit file template |
| C2b | Rules: roster-aware siege (§8) and the multi sim |
| C3a | Browser: `mp-link.ts`, `mpActivePacks`, extras fields, `by: 0`, zero-cost counter |
| C3b | Browser UI: Esc panel, Parents switch, regrant, host-down line; the first playtest |
| C4 | E2E, bandwidth, perf, old-client scenario; the second playtest |
| C5 | Docs, `check-dist`, runbook, final review |

Waves: C0, then {C1, C2a, C2b, C3a} in parallel (C2b needs only the fake multi host; C3a needs only the wire types), then C3b, then C4, then C5. C0 is serial because every other slice depends on the contract. Each wave ends with a review that runs the "red on" mutations. A repair pass is re-reviewed.

## 14. Rollout and rollback

Nothing here is done by the branch. Julien runs every step, in one sitting, from a clean worktree of the exact merge commit. No test or agent touches the live server, its units or `~/minicraft-mp`.
The siege rollout in `docs/siege.md` (API first, then the site with the atlas) applies to solo and is done once, with or before this. C adds the steps below. Each step needs Julien's go-ahead.

1. **Checks.** `cd server && go test -race ./...`; `npm test`; `npm run test:bot`; `npm run bots:test`; `npm run e2e:mp`; `npm run e2e:siege`; `npm run e2e:siege-mp`; `tsx scripts/gen-server-catalog.ts --check`.
2. **Server first.** Copy the live binary to `mcserver.bak-premods` (`cp -n`). Build the new one, rename it into place. Make a random token, write it to `~/minicraft-mp/mod-token` (mode 600)
   and to `~/minicraft-mp/env` as `MC_MOD_TOKEN=…`. Restart `minicraft-server`. No world has a mod, so the kids see no change. `MC_MIN_CLIENT` stays 3. The tables are created on start.
3. **Host.** `npm run build:modhost`. Copy `dist-modhost/modhost.mjs` to `~/minicraft-mp/`. Write the unit. `systemctl --user daemon-reload && systemctl --user enable --now mcmod-siege`.
   The log must say it is waiting for worlds. Check with `systemctl --user status mcmod-siege` (by exact name; never a `minicraft-*` glob).
4. **Site.** As in `docs/siege.md` steps 3-5 (assets, atlas, `index.html`, purge, verify). The site works against the old and the new server.
5. **Bots.** None is needed. Before a bot joins a siege world, run `npm run bots:install` so its SDK sends `ver` 4.
6. **Switch on one test world.** In a new world, from Parents, turn the siege on. Julien opens it in two browsers. Only then the family world, on his word.

**Rollback**, smallest first:
a. Parents: turn the siege off in the world. The host leaves; blocks stay.
b. `systemctl --user stop mcmod-siege`. The siege pauses; everything else works.
c. Put the old binary back (`cp mcserver.bak-premods mcserver.new && mv -f mcserver.new mcserver`, then restart `minicraft-server` by its exact name). The tables stay unused. Pack blocks stay as invisible cells for old clients.
d. Put the previous `index.html` back first, then purge `/minicraft/`. Never put an old atlas under the new site (`docs/siege.md` rollback).

If the site is rolled back while a world still has a mod, that world refuses old clients (C10). Do (a) or (c) first.

Docs to change in C5: `docs/protocol.md` (tables, close code 4010, versioning), `docs/multiplayer.md` (a Mods section), `docs/mods.md` (Mod API v3, the Node host), `docs/siege.md` (multiplayer, rollout),
`docs/kingdoms.md` (the fall), `server/README.md` ("Siege multiplayer rollout", the unit, the token), `docs/bots.md` (bots refused in mod worlds until rebuilt), project `CLAUDE.md` (multiplayer mods, `mcmod-*` unit rule).

## 15. Risks and accepted limits

- A modified client can forge research, `on`, `away` and `craft`. It only changes its own waves and crafts (C8).
- The mod token on the desktop is the weak point. The damage a thief can do is bounded (§10).
- Waves vanish when the host restarts (B6). A short session may not see the next wave.
- A friend can place a treasure over the old box after a fall, and then the owner's re-place is denied for overlap until the friend moves it. Question Q9.
- R and shift-replace look the same to the host (both are `rotate`). Ammo refills when a defence is mined and placed again; this is already accepted (overview §8).
- Markers show to every player with the switch on. Labels do not carry the owner's name (Q4).
- Two simultaneous waves is a hard cap (C22). A third player waits.
- `count` and `aim` return 0 and null in multiplayer. A future pack that needs them must add a client report.
- One host per mod. A second host with another `bid` is refused (4009).
- Rolling back the server leaves pack cells invisible to old clients (the same loss as the solo rollback).
- The Parents PIN is client-side. A determined kid can call the `PUT`. The same is true of every other call (kingdoms R12).

## 16. Questions only Julien can answer

- **Q1.** Who may turn the siege on for a world? Default in this spec: the Parents panel only. Alternative: any player, from Esc.
- **Q2.** May a friend with the siege on see Noah's mobs, gates and cracks, and may the friend's defences shoot them? Default: yes to both.
- **Q3.** Is 2 simultaneous waves and 20 mobs per world right for two families? A third player would wait.
- **Q4.** Should map markers show the owner's name ("Noah's Gate")? Default: no, to keep the text as in solo.
- **Q5.** Where do the mod token and the host bundle live? Default: `~/minicraft-mp/mod-token`, `~/minicraft-mp/env`, `~/minicraft-mp/modhost.mjs`, started at login like the server.
- **Q6.** Is the first live test a new world (default) or the family world?
- **Q7.** Should `MC_MIN_CLIENT` go to 4 after the rollout? Default: no.
- **Q8.** May bots be in siege worlds? Default: yes, after their SDK is rebuilt (an old bot is refused there).
- **Q9.** After a treasure falls, should the server keep the old box free for 2 minutes, so a friend cannot take the spot? Default: no.
- **Q10.** Should the drop go to the player whose defence killed the mob? Default: no, the wave owner only.
- **Q11.** Should the soft early fall of spec B (no block lost before wave 3 and a won wave) apply in multiplayer with the same numbers? Default: yes.
