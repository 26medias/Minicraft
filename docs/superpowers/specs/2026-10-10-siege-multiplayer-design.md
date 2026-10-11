# Treasure Siege in multiplayer (spec C)

Status: v3.1, after gate 2 (four lenses) and its re-gate. 2026-10-10. This file lives on branch `mobs`. v3 folds the gate 2 findings: owner colour, sound, switch-off words, hard fall, one edit path, catalog filter, rollout script, more tests, questions Q8-Q10.
Parents: `2026-10-09-siege-overview-design.md` (D1-D9, §5.6, row C), `2026-10-09-mod-system-design.md` (spec A: packs, Mod API v1, hosts)
and `2026-10-10-siege-mod-design.md` (spec B: Mod API v2, the siege rules). Reference docs: `docs/mods.md`, `docs/siege.md`, `docs/multiplayer.md`,
`docs/protocol.md`, `docs/kingdoms.md`, `docs/bots.md`, `server/README.md`. Scope: multiplayer. Solo is built (A and B).

**Release unit.** A and B ship first, from the local annotated tag `siege-ab-21bdf8f` (on commit 21bdf8f). They are never released from the moving `mobs` tip. They need no server step, and that sentence in `docs/siege.md` holds only for the tag.
C is built on `mobs`. Only Julien merges into `staging` or deploys. The C slices branch from `mobs`. C0a raises `CLIENT_VERSION` to 4.

The facts about existing code were read in the code at tip 21bdf8f. New names are proposals.
Each decision in §3 has a one-line reason and the rejected alternative. Words follow ASD-STE100. Code and field names are quoted as they are.
Probe files for the measured numbers are in `/tmp/claude-1000/gate1-*` (gate 1) and `/tmp/claude-1000/gate1-c2/lf.probe.ts` (light-free chunk).

## 1. Terms

Each term has one meaning in this spec.

| Term | Meaning |
|---|---|
| **host** | The Node process `mcmod-siege`. It runs the rules in multiplayer. |
| **browser host** | The rules runner inside the page, in solo. Spec A. |
| **fake host** | The in-memory rules runner for tests. |
| **pack** | A folder under `mods/` with rows and rules. The siege is a pack. |
| **mod** | A pack as the server and the wire name it (`hello.mod`, `world_mods`). |
| **world switch** | The server's `world_mods` entry for one pack in one world. A parent sets it in Parents. |
| **player switch** | The Esc switch of one player. It starts OFF. It changes only that player's view and waves. |
| **roster** | The online humans whose player switch is on. |
| **owner** | The player whose treasure a wave attacks. |
| **window** | The chunks the host builds around one treasure. |
| **baseline** | All draw state of one player (mobs, markers, cracks, HUD rows), sent in one frame. |
| **away** | A player the host cannot count as playing: tab hidden, Esc menu open, play-time freeze, or no connection. |
| **held** | A wave whose owner is more than 50 blocks from the treasure (spec B, B4). |
| **seen** | The server got a poll or a connection from a host process in the last 15 s. |

## 2. Goal and scope

**Goal.** Two players, in one private multiplayer world, each play the Treasure Siege.
Each player puts down a Treasure Block. Each player has their own waves, research and HUD. A friend's defences shoot at every mob.
The rules run in the host on Julien's desktop. The Go server relays. The browsers draw.

**Rules that stay (overview §4, §8).**

- R1. Each player has their own waves at their own treasure, and only while that player plays.
- R2. Research is per player per world.
- R3. While the host is down, no wave runs. A wave in progress ends. Building and mining are not affected.
- R4. A world whose world switch is off is unchanged: same frames, same server answers, same menu, same saves. One addition is visible: `mods` and `hosts` arrays (empty) in `welcome`, and a `mods` array (empty) in each `GET /worlds` row. An old client ignores them.
- R5. Mobs never hurt, block or collide with players. Players cannot hit mobs.
- R6. The unit is `mcmod-siege`. No new unit, script or command uses a `minicraft-*` name or glob. A lint test enforces it (§13.2). The runbook names the live units by exact name only.
- R7. One rules code base. The rules in `mods/siege/rules/` run on the browser host, the fake host and the host.
- R8. Never break saves (the world v2 rule). Every change is additive. An old binary opens a new database.

**In C.** The Go `mod` role, the relay, the world switch and storage, the kingdom path for a falling treasure. The wire frames. Mod API v3 (a roster).
The host and `ModClient`. Owner-safe siege rules. The browser side (draw, HUD, toasts, give, the player switch, the Parents control). Tests, e2e, budgets, the rollout.

**Not in C.** B.2 content (Mole, Bat, Sky Cannon, tiers 4-5). Mod edits outside the pack's own blocks (a digger needs its own rule, §4.2). Real authentication.
Mobs saved across a host restart. A host in the cloud. More than one host per mod. Bots as siege players. Players loading mods. A change to `api/` or to solo saves.
Items in §17 ("Later").

## 3. Decisions

| # | Decision | Why (one line) | Rejected |
|---|---|---|---|
| C1 | **Mob state and all rules live in the host.** The Go server only relays. The browsers only draw. | One authority, so a friend's defences and your mobs agree. The server never runs a simulation. | Go simulates (a second rules code base). Each browser simulates (two clients disagree; a client can cheat). |
| C2 | **The siege rules become roster-aware and owner-safe** (§9). Solo is a roster of one. | R7. The spec B sim guards solo. | A separate multiplayer rules module. |
| C3 | **The `mod` role comes from the token.** A new secret `MC_MOD_TOKEN` (env only). | `MC_TOKEN` is in the public site bundle, so it cannot prove a role. | A `hello.role` field on the player token. |
| C4 | **A mod connection is not a player.** No player id, no `join`/`left`, not in `players[]`, `GET /worlds` or voice. It does not keep a world loaded. | A bot-style join shows a badge, blocks unload and joins voice and spawn. | The host joins as a bot. |
| C5 | **A mod may edit only its own pack blocks**, old cell and new cell both in its id range. Kingdoms do not matter for this edit. | It covers the full/empty swap of a defence. It limits a stolen token (§11). | The overview's "a mod may edit inside kingdoms" with no limit. |
| C6 | **A falling treasure is its own frame, `mod-lose`.** The server checks owner, box and cells, writes air, ends the kingdom, tells the owner. | The blast is the one place a mod breaks an owner's blocks. One checked path is easy to audit. | Ordinary `edit` ops for the owner's cells. |
| C7 | **Mod storage has two scopes**: the world (`''`) and a player (`NameKey`). The API gains `playerStorage(playerId)`. In solo it is the same store as `storage`. | Per-player director state needs its own key space. Solo keys do not move. | Encode the name in the key. Nest all players in one record. |
| C8 | **The player owns research and the player switch** (in extras). `away` is live state. The browser sends all three by `mod-up`. **The host owns** director and ammo (mod storage). | Whoever must change a fact owns it. The browser needs research offline to lock Craft cards. | Research in mod storage. |
| C9 | **Two switches.** The world switch is set in Parents. The player switch is in Esc. | No friend can start or stop another player's waves. | One world switch in Esc for any player. A checkbox at world creation only. |
| C10 | **The version gate applies to a world with an enabled mod row.** A client below build 4 is refused there. `MC_MIN_CLIENT` stays 3. | A world with the switch off is unchanged (R4). Rollback step (a) can lift the gate. | A global `MC_MIN_CLIENT=4`. Gate on any past row. |
| C11 | **All wire changes are additive.** `proto` stays 1. One new close code, 4010. `CLIENT_VERSION` becomes 4. | Same rule as every wire change since geotags. | `proto` 2. |
| C12 | **One `mod` frame per tick per audience.** Events are short JSON arrays rounded to 0.01. Only mobs that moved are sent. | About 8 KB/s per client at worst (§12). JSON is the protocol's norm. | Binary events. One frame per event. Compression. |
| C13 | **The server relays `ev` without reading it.** The client validates every event. | The Go server stays thin. One TS file defines the wire shape. | The server decodes each event. |
| C14 | **The host allocates mob ids and sends a baseline** to a player on `fresh`. The server sends `mod-reset` when the host's connection to a world opens or closes. | A browser reload loses all client state. A crashed host cannot clean up. | Ids from the browser. A server cache of the last `mod-up`. |
| C15 | **The client draws one tick behind.** `mm` takes the `n` of its frame. The renderer interpolates between the two latest ticks, as `PoseBuffer` does for players. | Measured: with 30 ms of jitter a mob stands still in 10 % of frames and runs at twice speed (probe `jitter.mjs`). | "No buffer" (the v1 text). Dead reckoning. |
| C16 | **The host polls `GET /mod/worlds` every 3 s.** It stays in a world while any human is online. It leaves 30 s after the last human. | R1. A full world of idle players still needs the host. A roster-based leave made it leave and rejoin every 33 s. | Leave when the roster is empty. A connection to every world. |
| C17 | **The host talks to `http://127.0.0.1:8080`.** It runs a built bundle `~/minicraft-mp/modhost.mjs`. | No Cloudflare hop. A merge does not change a running host. | The unit runs from a worktree. |
| C18 | **After any close, the host goes back to the poll.** It disposes that world's pack first. | One path to test. The server never loads a world for a host (§4.2). | The bot `Reconnector` (gives up after 30 s and would load worlds). |
| C19 | **The window is light-free**: `World.ensureChunkBare` builds chunks within 80 blocks of a treasure (about 100) with no light arrays. A loader budget in ms sets the pace (§7.4). | Measured: 132 KB and 3.6 ms per chunk, against 320 KB and 28 ms with light. | The whole world. `ensureChunk` with light. |
| C20 | **The host infers the kind of an other-author edit** (`inferKind`). **Its own writes are tagged `mod`** and the rules skip them. | Remote ops carry no kind. A guessed kind made a swap read as `replace` and deleted the ammo slot. | A `kind` field on `edit`. Inferring for own writes. |
| C21 | **The roster is the online humans whose player switch is on.** Bots are never in it. | Waves exist only for players who asked. | All humans. |
| C22 | **World caps: 20 live mobs, 3 gates, 2 waves at once.** Every other count is per owner. A wave that is away or held for 180 s gives up its share (§9). | The renderer cap (260 boxes) and the path pool are per world. A held wave must not block a friend. | Per-player caps. No release. |
| C23 | **`ModPlayer.id` is the host's own roster id**, stable while the player's record lives. The record lives 15 s after a `left`. | A short disconnect must not end a wave. A rejoin gets a new server id. | The server id as the roster id. |
| C24 | **Drops, toasts, HUD rows, gives, horn and the lost-treasure toast go to the owner.** Mobs, shots, blasts, cracks and markers go to every human. A player whose switch is off ignores them. **Fight sounds go to the owner at full gain and to each other roster player at 0.5 gain. The horn is owner-only.** | A friend sees the fight and helps. Only the owner gets the reward. A friend's fight must not be as loud as your own. | Everything to everyone. Same gain for all. |
| C25 | **A pack that stops (5 throws in a row) ends the host process with exit code 3.** systemd restarts it after 5 s. | The restart path already exists and is tested. A crash loop shows in `systemctl status`. | An in-process restart (§17). |
| C26 | **The pack declares `multiplayer: true`.** A generated Go table lists such packs with their id ranges. | The server must know which ids are legal in a world. | A hand-written Go table. |
| C27 | **The SDK package holds the host** (`packages/minicraft-bot`, Node 22 or newer). No new dependency. | It has the world model, the echo rule and the guard. | A new package. |
| C28 | **A dev knob `--tuning-file`** gives the rules a read-only `tuning` override. It needs `--test-server` and a server port other than 8080. | An e2e needs fast timers. The live world must never get them. | A server endpoint that writes storage. |
| C29 | **Every shared part is owner-aware** (§9). Owner id is in every navigator key, crack key and marker key. | Gate 1 probes showed two owners overwrite each other. | "Replace 0 with the player id" only. |
| C30 | **A gate site is rejected inside another player's kingdom or within 8 blocks of it.** Gate, markers and mobs wear the owner's colour: one of 4 fixed bright colours (§6): the first one that no other roster player has (the node host's `pickColour`; the fake host uses roster order). The renderer draws it as a band, not as a multiply of the whole texture. | A beam in a friend's house, or two same-looking gates, confuse a child. Two default skins have one skin colour, so the colour cannot come from the skin. | A text label with the owner's name (user text of up to 16 characters crowds the map). The skin colour. |
| C31 | **Esc open counts as away** in multiplayer. After 180 s away or held, a wave ends with no loss and the director is kept. | The world does not pause in multiplayer. Frozen mobs must not hold the caps for ever. | Esc does not count. No limit. |
| C32 | **The server records when a host process was last seen.** The sleeping line shows only if none was seen for 15 s. | The host joins a world only after the first human, so `hosts` was empty at every start. | The sleeping line from the connection alone. |
| C33 | **The world switch is a list in Parents** (PIN if set), also under a schedule. The player switch starts OFF and stays OFF for a friend who joins. | A friend must not be forced into zombies. | A switch in Esc for any player. |
| C34 | **After a fall the old box is reserved for its owner for 2 minutes** while the owner is online. The kingdom still ends. | A friend with an unplaced treasure could take the spot. | No reserve. Keep the kingdom through a soft fall. |
| C35 | **The host delays every effect of the fall tick (puff, blast, lost sound, the friend toast) until `mod-ack`** (2 s time-out). On a refusal it sends none of them and logs. The director re-arms by its own `off` poll. | `loseTreasure` returns before the server answers. | Fire at once. |
| C36 | **Operations are explicit** (§7.7): token file only with `--token-file`; `--server` required; Node 22 or newer checked at start; one heartbeat log line per 60 s. | An agent or a dev run must never read the live token or start fast waves in the family world. | Defaults that read the live files. |
| C37 | **In multiplayer the first live version has blast radius 0.** A hard fall returns only the treasure. A tuning key `mp.blastRadius` (default 0, clamp 0-3) can raise it later. | A crater can break a friend's house with no warning and no undo (R11). | The hemisphere of solo. |
| C38 | **One edit path.** `NodePort` writes the local world inside `withKind('mod')`. `MpSync` inside `WorldCore` records the write and sends the `edit` frames, with its pending, echo and `deny` rules. `NodePort` never builds an `edit` frame. | A second sender would send each edit twice and bypass the `deny` restore. | `ModLink.edit(ops)` as a raw sender. |

## 4. Architecture

### 4.1 The picture

```
browser A ──┐
browser B ──┼─ wss ─ Cloudflare ─ tunnel ─ mcserver 127.0.0.1:8080 ◀── ws + poll (mod token) ── host (mcmod-siege)
bots ───────┘                              SQLite: worlds, cells, players, kingdoms, geotags, world_mods, mod_store
```

The host and the server run on one machine. The host never uses the tunnel. The browsers never see the mod token.

### 4.2 The Go `mod` role

**Authentication.** `MC_MOD_TOKEN` is an env variable. It is never a flag, so it stays out of `ps`. `tokenRole(r)` compares the token in constant time with `MC_TOKEN`, then `MC_MOD_TOKEN`.
The result is `player` or `mod`. With `MC_MOD_TOKEN` unset, the `mod` role is off. The server refuses to start when the two tokens are equal.
A `hello` with `mod` on the player token closes 4007. A `hello` on the mod token without `mod` closes 1008.
`GET /ws` and `GET /worlds` accept both tokens. `GET /mod/worlds` accepts the mod token only. `POST /worlds` and `PUT /worlds/{uuid}/mods` accept the player token only.

**Hello.** `hello.mod` is a pack name. The server closes 4010 (`modOff`) when any of these is true:
- the name is not in the generated table `ModPacks`;
- the world switch for that mod is off;
- the world is not loaded;
- no human is online in the world.

The server never loads a world for a mod. One live connection per (world, mod). The same `bid` takes over (the old one gets 4001). Another `bid` gets 4009.
The `name`, `skin`, `bot` and `tags` fields are ignored. `welcome.you` is 0 for the mod, so the echo rule (`msg.by === you`) works for its own edits.
The server sends the mod no tag frame.

**Visibility.** The connection lives in `World.mods[name]`, not in `World.players`. It is not counted in `count`, `humanCount` or `Empty()`.
The idle timer and the 60 s unload work as today. When a world unloads, the server closes its mod connection with 1001.
It is not in `welcome.players`, `join`, `left`, `GET /worlds`, voice or spawn targets.

**What it may send.**

| Frame | Allowed | Rule |
|---|---|---|
| `ping` | yes | Same liveness as players (6 s of silence closes). |
| `edit` | yes | The edit rule below. At most 2,000 ops per batch. A budget of 4,096 ops per second per world. The rest are denied. |
| `mod` | yes | `ev` is a valid JSON array. At most 64 KiB per frame. At most 256 KiB per second per world (burst 512 KiB). **A bigger frame or an over-rate frame closes the connection with 1008.** Clients get `mod-reset`, and the host returns to the poll. `to` must be a human online, else the frame is dropped. |
| `mod-set` | yes | Storage write (§4.4). |
| `mod-lose` | yes | The treasure falls (§4.5). At most 1 per owner per 5 s. |
| `pos`, `fx`, `extras`, `leaving`, `voice`, `vstate`, `tag-set`, `tag-rm`, `mod-up` | no | Dropped. The connection stays open. |

**Edit rule (C5).** The server reads the cell's current id from `World.cells`. An unedited cell is not a pack block.
An op is kept only when the old id and the new id both lie in the pack's `[Lo, Hi]` range (siege: 1100-1299). Any other op is denied.
Kept ops skip the kingdom filter. Denied cells go back in one `deny`. A mod can never write id 1009, bedrock, or air over a non-pack block.
Kept ops are sequenced and echoed with `by: 0`. Player ids start at 1, so 0 means "the host".
A pack that needs more (a digger) adds a new documented rule in its own spec.

**Unlisted pack ids from players.** A player edit with an id of a known pack that this world does not list is denied cell by cell with `deny`.
It does not kick. An id above every known pack still closes 4003, as today. So a parent switching the siege off cannot kick a child who is placing a defence.

**What the relay forwards** (the world goroutine does all of it):

| From | To | Frames |
|---|---|---|
| player | every other client | Unchanged: `edit`, `fx`, `leaving`, `voice`, `vstate`, `join`, `left`, `tick`, `kingdom`, `kingdom-gone`; `deny` to the sender. |
| player | the mod connection | `edit` (all), `join`, `left`, `tick` (human poses, every 100 ms while any human is online, even if only one), `kingdom`, `kingdom-gone`, `mod-up` (with `by`). Never `fx`, `voice`, `vstate`, `leaving`, `extras`, tags. |
| mod | every client | `edit`, as for any author (`by: 0`). |
| mod | every human | `mod` without `to`. Never to bots. |
| mod | one human | `mod` with `to`. |
| server | every human and the mod | `mods` (the list changed). |
| server | every human | `mod-host` (host seen or not), `mod-reset` (the host's connection to this world opened or closed). |
| server | the mod | `mod-store` pages after the snapshot, `mod-ack`. |

Only humans can send `mod-up`. The server drops it from a bot. It relays it to the mod connection with `by` set.

### 4.3 The world switch, Parents and the player switch

**World switch.** New table `world_mods(wid, mod, enabled, since)`, primary key `(wid, mod)`. `PUT /worlds/{uuid}/mods` with `{ "mods": ["siege"] }` sets it.
The call uses the player token. It runs under `Registry.mu`, so a `hello` cannot load the world with a stale list.
It checks only names: known, `multiplayer`, at most 8. `GET /worlds` gains `mods: string[]` (enabled names).

**Effects when a switch turns on** (in the world goroutine if loaded, in this order):
1. store the rows;
2. kick online clients with `Ver` below 4 (the "outdated" error; the page reloads once). `hub.Player` gains a `Ver` field;
3. send `mods` to every human and the mod.

**Effects when it turns off:** store; send `mods`; close the host's connection with 4010; send `mod-reset`. Placed blocks stay.
A browser that sees its pack leave `mods` clears every drawing, HUD row, marker and crack of that pack within 2 s, and shows one toast to a player whose switch is on: "The siege is off. Your blocks stay."

**Parents control.** On the home screen, the Parents card asks for the PIN when one is set (as today). Its body (`renderParentsBody`) gets a panel "Treasure Siege":
- It lists the worlds from `GET /worlds`, with one switch per world.
- It calls the `PUT` on a change and shows the state from `mods`.
- If the server does not answer, the panel shows "The multiplayer server is sleeping." and no list. If the site has no multiplayer address, the panel is not drawn at all (a "sleeping" line there would be a false alarm; found by playtest 1).
- Under a schedule, `renderPlanParents` shows the same panel. A parent can switch a locked world.
- Strings of the panel (each one is in `src/mods/mp-text.ts` and passes the kid-string lint): the title "Treasure Siege" and the pack blurb; "On" and "Off"; "Could not change it. Try again." (a failed `PUT`: the switch goes back); "Players with an old page reload once." (a page that already runs the new build does not reload); and, only when no PIN is set, "Anyone can use this. Set a PIN first."

**Plain statement.** "Parents only" holds only where a PIN is set. The PIN is per browser. A family device with no PIN lets anyone flip a world switch.
The server cannot tell a parent from a child (kingdoms R12). The player switch protects each child.

**Player switch.** In a world with an enabled pack that this client knows, Esc shows "Treasure Siege". The switch starts OFF.
It is stored in the player's extras, so it stays OFF for a friend who joins a world that was just switched on.

### 4.4 Per-world mod storage

- **Tables.** `mod_store(wid, mod, scope, key, value)`, primary key `(wid, mod, scope, key)`. `value` is JSON text. `scope` is `''` or a player's `NameKey`. The flush writes it in the cell transaction.
  `store.DeleteWorld` (no route today) also deletes the rows.
- **Keys.** `director` is per player. `ammo` and `tuning` are per world. Markers are not stored. Research is not stored here (C8).
- **Caps.** The host measures the exact cap (64 KiB UTF-8, the spec A function) and refuses first, so `storage.set` returns false as in solo.
  The server backstop is 96 KiB of key and value bytes per `(wid, mod, scope)`, and **64 scopes** per `(wid, mod)`.
  The host also counts scopes and refuses locally past 64. A server refusal comes back as `mod-ack { ok: false, err }`.
  The host logs it, and `storage.set` on that scope returns false from then on. Nothing is lost silently.
- **Reads.** After the snapshot, the server sends one forced `mod-store` frame per scope.
- **Durability.** A write is in memory at once and on disk within 1 s. A crash loses at most 1 s.
- **Order on leave.** The host calls `onLeave` (the director flush) before the port forgets the player's scope.

### 4.5 Kingdoms and the treasure

A treasure block is a kingdom in multiplayer. The host reads kingdoms from `welcome.kingdoms`, `kingdom` and `kingdom-gone` through the SDK `KingdomStore`.
`treasure(playerId)` is the treasure cell of the kingdom whose `owner` equals that player's `key`.

**The treasure falls (`mod-lose`).** The host sends `{ rid, owner, cells, note? }`. `owner` is the owner's `NameKey`. The server accepts it only when:
- the owner is a human online with a kingdom;
- there are at most 4,096 cells;
- every cell is inside the owner's 31³ box;
- no cell has y = 0 or a stored id of bedrock (`BedrockID`, a generated Go constant);
- the cells include the treasure cell;
- the rate rule holds: a call is refused (`rate`) while less than 5 s have passed since the last accepted call for that owner.

Then the server:
1. writes id 0 to every cell, in `edit` frames of at most 2,000 ops (`by: 0`);
2. sends `kingdom-gone` before the first of those `edit` frames, with the same effect as the owner changing the treasure cell;
3. keeps the old box reserved for the owner for 2 minutes while the owner is online (C34). Another player's treasure that overlaps it is denied. The owner's own placement ends the reserve;
4. sends the owner a `mod` frame with the event `["lo", note]` (`note` is cut to 120 characters);
5. sends the host `mod-ack { rid, ok: true }`. A refusal is `mod-ack { rid, ok: false, err }`.

The reserve is in memory only. It has an injectable clock for tests.

**The owner's browser** handles `lo` at all times, even with the player switch off. It also re-grants the treasure when it sees its own `kingdom-gone` (`applyTreasureGrant` is idempotent).
So a lost `lo` costs nothing.

**The host's rule on the ack (C35).** `NodePort` holds every effect event of the same tick (`fp`, `fb`, `sd` and the friend toast `to`) until the ack. A time-out is 2 s. Mob, HUD and marker events are not held.
On `ok: true` it sends them. On a refusal or a time-out it sends none of them and logs (a refused fall must not show a false toast or puff to a friend). The kingdom still stands, so the director's own `off` poll re-arms. The wave count rose by one. That is accepted.

**Rights.** During a wave the kingdom stays. Friends cannot edit it. The host may swap defence variants in it. If the owner mines the treasure back, the kingdom ends by the existing rule.
The host sees `kingdom-gone` and ends that owner's wave. A hard fall may break a friend's blocks inside the box. This is allowed: a treasure may be placed over a friend's house (kingdoms R11).

## 5. Wire protocol additions

All additive. `proto` stays 1. `CLIENT_VERSION` becomes 4. `docs/protocol.md`, `src/net/protocol.ts`, `src/net/wire-fields.ts`, `proto.go` and `testdata/fields.json` change together in C0a.

**Hello.** `hello.mod?: string`. Only the host sends it.

**Welcome (every role).** `mods: string[]` (enabled names, always an array). `hosts: string[]` (mods whose host process is *seen*, always an array).
The Go server always sends both, and `GET /worlds` rows always hold `mods`. The TS types make `Welcome.mods`, `Welcome.hosts` and `WorldListing.mods` optional, as `kingdoms?` is, and the code reads a missing field as an empty list.
An old server sends neither. A new client then offers no pack in multiplayer. `catalogMax` stays 1009.
A client computes the legal ids of a world as `catalogMax` plus the id ranges of its compiled packs that the world lists.
`welcome.you` is 0 for the mod. `players[]` and `join` gain `key?: string` (the player's `NameKey`) for everyone. Kingdoms already send `NameKey`s to everyone.

**New frames.**

| `t` | Direction | Fields | Notes |
|---|---|---|---|
| `mod-up` | human → server → mod | `mod, kind, data, by?` | `kind` is `state` or `craft`. `data` is an object of at most 1 KiB. State: `{ on, away, research, fresh }`. Craft: `{ recipe, kind }`. At most 4 per second per player (burst 8). The server sets `by`. |
| `mod-set` | mod → server | `mod, scope, key, value, rid` | `value: null` deletes. Answered only when refused. |
| `mod-lose` | mod → server | `rid, owner, cells, note?` | §4.5. `cells` is `[[x,y,z], …]`. `note` at most 120 characters. |
| `mod` | mod → server → human | `mod, n, to?, ev` | `n` is the host tick number. `to` is a server player id. The server drops it before the relay. |
| `mods` | server → human, mod | `mods` | The world's enabled list changed. |
| `mod-host` | server → human | `mod, up` | The host process went from seen to not seen, or back (15 s rule). |
| `mod-reset` | server → human | `mod` | The host's connection to this world opened or closed. The client clears that mod's drawings and sends `mod-up state` with `fresh: true`. |
| `mod-store` | server → mod | `mod, scope, data` | One frame per scope after the snapshot. |
| `mod-ack` | server → mod | `rid, ok, err?` | For `mod-lose` always. For `mod-set` only when refused. `err`: `no-owner`, `no-kingdom`, `outside`, `no-treasure`, `bedrock`, `too-many`, `rate`, `scope-full`, `too-big`, `bad-scope`. |

**`mod-up` size.** The worst state is `{"on":true,"away":false,"fresh":true,"research":[…]}`. A multiplayer pack may have at most 16 research rows with ids of at most 32 characters (a new pack check). Fix pass B: a block craft also leaves its recipe id in the player's research list (the *craft mark*, so a craft made while the host is down is not lost), so the block recipes of the pack count in the same 16 and their ids are also at most 32 characters.
The worst case is 16 × 35 + 60 = 620 bytes. It fits in 1 KiB. The research list holds only ids of the pack named in `mod`.

**Events in `ev`.** `src/net/mod-wire.ts` is the one file that encodes and decodes them. The first item is the code. Numbers are rounded to 0.01. At most 512 events per frame (the encoder groups by it and the decoder cuts at it; the server counts bytes, not events, C13). A client skips an unknown code.

| Code | Event | Audience | Meaning |
|---|---|---|---|
| `ms` | `[id, model, x, y, z, yaw, tint]` | all | `mobs.spawn`. `tint` is `#rrggbb` or `null`. No pack prefix on the model. |
| `mm` | `[id, x, y, z, yaw]` | all | `mobs.move`, stamped with the frame's `n`. |
| `mh` | `[id]` | all | `mobs.hurt`. |
| `mr` | `[id, how]` | all | `mobs.remove`; `how` 0 silent, 1 puff. |
| `mc` | `[]` | all | `mobs.clear()`. |
| `fs` | `[look, speed, arc, x0, y0, z0, x1, y1, z1]` | all | `fx.shot`. |
| `fp` | `[x, y, z, color, n]` | all | `fx.puff`. |
| `fb` | `[x, y, z, radius]` | all | `fx.blast`. |
| `fc` | `[key, cells, stage]` | all | `fx.cracks`. `cells: null` clears. |
| `fk` | `[prefix]` | all | Clear the crack groups of a prefix. |
| `sd` | `[name, x, y, z, gain]` | all, or `to` | `sound.play`. All of x, y, z `null` is a local sound. |
| `mk` | `[key, marker]` | all | `markers.set`. `null` removes. |
| `hl` | `[row, text, color, big]` | `to` | `hud.line`. |
| `hb` | `[row, fraction, color]` | `to` | `hud.bar`. |
| `hc` | `[]` | `to` | Clear every HUD row of the mod. |
| `to` | `[text, merge]` | `to` | `toast`. |
| `gv` | `[item, count, hotbar]` | `to` | `give`. |
| `lo` | `[note]` | `to` | The treasure fell. |

A broadcast frame has no `to`. A per-player frame has `to` and holds only `hl hb hc to gv lo` and a targeted `sd`.
The host sends at most one broadcast frame per tick and one per player. A tick with no events sends nothing.

**HTTP.** `GET /mod/worlds?mod=siege` (mod token) answers `[{ uuid, name, humans }]`: loaded worlds that list the mod and have a human online. A call also marks the host *seen*.
`PUT /worlds/{uuid}/mods` answers the world's listing row. It answers 400 for a bad body or name, and 404 for an unknown world.
Both routes get an `OPTIONS` route for CORS, and `PUT` joins the allowed methods.

**Limits.** `MaxModFrameBytes` 64 KiB. `MaxModUpBytes` 1 KiB. `MaxModEvents` 512. `MaxModScopeBytes` 96 KiB. `MaxModScopes` 64. `MaxModLoseCells` 4,096. Mods per world 8. Mod edit budget 4,096 ops per second per world.
Server-made `edit` frames from `mod-lose` hold at most 2,000 ops, so `MaxOpsPerEdit` holds.

**Close code.** 4010 `modOff`: the mod is unknown, off, not loaded, or the world has no human. The host returns to the poll. Add it to `protocol.md`, the Go constants, `CLOSE` and the `FATAL` set in `src/net/mp-client.ts`.

**Back-compat.**

| Case | Result |
|---|---|
| New client, old server | No `mods` in `welcome`: no pack offered, no Parents panel. Unchanged play. |
| Old client, world switch off | Unchanged. It ignores `mods: []`. |
| Old client, world switch on | Refused: "outdated" (`min: 4`) and 4004, in `Registry.Join`. `JoinError` gains `Min`. The page reloads once. A bot gets `OutdatedClientError` until its SDK is rebuilt. |
| Old client online when the switch turns on | Kicked the same way. |
| Old client, switch turned off again | Admitted. See the loss in §16. |
| New host, old server | The poll gets 404. The host logs once and polls again after 60 s. |
| New server, no host | `hosts: []`. Players can switch on and build. No wave comes. The Esc panel says why. |
| Old binary, new database | It ignores the new tables. It rejects pack ids in edits with 4003. Existing pack cells show as invisible cells. |

## 6. Mod API v3 (the roster)

Spec A gave every per-player verb a `playerId`. Solo uses id 0. C fills the same verbs for many players.

| Change | Meaning |
|---|---|
| `players()` | The roster. Solo: `[me()]`. Bots are never in it. |
| `ModPlayer` | Gains `away?: boolean` and `color?: string` (`#rrggbb`, the owner's palette colour, set by the host). `id` is the host's roster id (C23). |
| `me()` | Solo: the player. Multi: the host itself, `{ id: 0, key: '', name: <mod> }`. Rules must not call it. |
| `onJoin(p)`, `onLeave(p, why)` | Per player. Solo: once each. `why` is `'exit'` (leaves, or the host stops) or `'off'` (switch off). |
| `playerStorage(playerId)` | A `storage` object for one player. Solo, id 0: the same object as `storage`. Unknown id: reads empty, refuses writes. |
| `zones()` | `readonly { ownerKey, ownerId \| null, box }[]`: every kingdom, online or not. Solo: `[]`. |
| `sound.play(…, { gain?, to? })` | `to` limits the sound to one player. |
| `mobs.spawn(…, { yaw?, tint? })` | `tint` is a hint. The renderer keeps at most 4 tint variants per model. |
| `researchLevel`, `hasResearch` | From the last `mod-up state`. Unknown player: 0, false. |
| `count`, `aim` | Multi: 0 and null. The siege does not use them. |
| `give`, `toast`, `hud.*`, `treasure`, `loseTreasure` | By `playerId`. `give` runs `resolveGive` on the host; the client checks again. `loseTreasure` checks owner, box and treasure cell on the host, sends `mod-lose`, returns true. It returns false when its own check fails. |
| `markers.set`, `mobs.*`, `fx.*` | Broadcast (C24). |

`ApiPort` changes from "the one local player" to a port with a player argument: `players()`, `count(id, item)`, `research(id)`, `aim(id)`, `give(id, item, count, hotbar)`, `away(id)`, `zones()`.
`ApiCtx.hud` takes a player id. The solo port answers only id 0, so every solo test keeps its meaning.
`HostCore` gains `playerJoined(p)`, `playerLeft(p, why)` and `setAway(id, bool)`. A player joins the roster before the pack's `init` (so an init-time HUD line reaches him). `onJoin(p)` runs after `init`. In solo, `start()` and `end()` call the first two once for `me()`. In multi, `stop()` calls `onLeave(p, why)` for every roster player before `dispose`.
**Owner palette.** The host gives each roster player one colour from the palette: Orange `#ff8a00`, Blue `#3a5bff`, Pink `#ff2fd0`, Cyan `#00e5ff`. The node host (`pickColour`) gives the first colour that no other roster player has, so it is the roster order only while nobody has left; when all four are taken, a fifth player gets `colorForRosterIndex(roster size)`, which wraps. After a host restart the colours are given again, in the order the players join the roster. None is near a siege mob colour (the beetle spot is `0xffe23a`, the gate beam purple); a test pins the distance. The fake host and the real host share `colorForRosterIndex`. A colour stays with the player while his record lives.
**C0b includes the `HostCore` and `createModApi` implementation, green on the fake multi host.** The shared-suite roster cases pass on the fake host at the end of C0b. The fake multi host's `treasure(id)` and `zones()` follow the block and the `kingdom-gone` event, as the server's kingdoms do. `ModsStore.scopes` is created on the first scoped write, so a solo save stays identical.

`PackDef.multiplayer?: boolean` (default false) says the rules are roster-aware. The pack check adds, for such a pack: at most 16 research rows, ids of at most 32 characters.
`gen-server-catalog.ts` writes `server/internal/proto/mods_gen.go` with the multiplayer packs and their `idRange`. `--check` compares it. A pack without the flag is never offered in multiplayer (A2).

## 7. The host

### 7.1 Parts

All code is in `packages/minicraft-bot/src/`. The guard allow-list gains `src/game/research.ts` (pure; `api.ts` imports it). This is the only failure of a guarded build of `HostCore`, `createModApi` and the siege pack (gate 1 probe).

| Part | Job |
|---|---|
| `mod-client.ts` `ModClient` | `listWorlds()`, `connect(world)`: opens the socket with the mod token and `hello.mod`. Keeps the world model (`WorldCore`: snapshot, echo rule, `deny` restore), the `KingdomStore`, the player table, the `mod-up` states and the storage pages. Sends `mod`, `mod-set`, `mod-lose`; its `MpSync` (inside `WorldCore`) sends the `edit` frames (C38). |
| `node-port.ts` `NodePort` | The third `ApiPort`. Reads go to the window. Writes keep the `GameLoop.setCell` refusals: loaded, in the world, not bedrock, not 1009, not inside a player. The caps are 512 per call and 2,048 per tick. A kept write goes to the local world inside `withKind('mod')`; `MpSync` records it and sends the `edit` (C38); `NodePort` never builds an `edit` frame. An unchanged rounded pose sends no `mm`. Mob, fx, sound and marker ports append events to the outbox. It holds the fall effects until the ack (C35). |
| `chunk-window.ts` | Builds and drops chunks (§7.4). A bare chunk is `Chunk.over(cx, cz, h, blocks, EMPTY16, EMPTY8)` (no light arrays). Overlapping windows share chunks by reference count. |
| `drawn-state.ts` | Live mobs, markers, crack groups, per-player HUD rows. Builds baselines. Reuses the live maps of `createPortRecorder`. |
| `node-feed.ts` | Feeds the `EditQueue`. Echoes of other authors get `inferKind`. Own writes are tagged `mod`. **It owns the tracked table and is the host's `WorldBinding` (`createTrackedIndex` cannot see chunks that the overlay built). The snapshot builds the table and sends no queue item.** Ops outside every window are dropped, except tracked rows, so a bot's building cannot overflow the queue. |
| `node-host.ts` `createNodeHost` | `HostCore` over `NodePort`. One per connected world. |
| `modhost.ts`, `scripts/modhost.ts` | The runner (§7.6). Not exported from the SDK `index.ts`. |
| `src/mods/infer-kind.ts` | `inferKind(oldId, newId)`: same row, same `empty` → `rotate`; new is air → `mine`; old is air → `place`; other swap → `replace`; `world` when the ids are equal or an id is not in the catalog. Shared vectors. Owned by C0b. |
| `src/net/mod-wire.ts` | Event types, encoder, strict decoder, limits. Imported by the host and the browser. Owned by C0a. |
| `World.ensureChunkBare` | In `src/engine/world/world.ts`. Same as `ensureChunk` without the light arrays and without `fillChunkLights`. Owned by C2a. The host reads only through `worldReads`: any `getBlock`, `setBlock` or `findNearest` on an unbuilt chunk would build a full chunk with light (26 ms). |

### 7.2 The third implementation of the Mod API

`createNodeHost` is `HostCore` plus `NodePort`, as the browser host and the fake host are. `createModApi` builds the same API object.
`runApiSuite` gains a **loopback rig**: `NodePort` over an in-memory `ModLink` with a scripted server. The suite reads the host's frames through `decodeFrames(frames) → recorder`, the same `rec` shape as the other rigs.
The node host has no inventory, aim, hotbar or solo treasure bar, so a rig declares `caps`, and the suite runs the cases whose caps it holds. The skipped cases are an explicit list with a count that a test pins. The fake host skips none.
Roster cases run on the fake host (multi mode) and on the loopback rig. The node-host suite runs under the dev-pack define (the suite reads the test pack's blocks).

### 7.3 Tick source and timing

- `HostLoop` runs a `setTimeout` chain on an absolute 100 ms grid. It feeds `performance.now()` deltas to the spec A `Stepper`.
- One tick: (1) drain the inbound queue into the world and the `EditQueue`; (2) `HostCore.tick`; (3) flush the outbox: one `edit` (split at 2,000 ops), `mod-set`s, then the `mod` frames. Rules code never sends.
- A stall over 500 ms is logged and the accumulator is cleared. There is no catch-up. Rule time is mod time (`ticks * 100`).
- The window loader runs after the tick, in the same slot.

### 7.4 World reading and the window

`createReader(nodePort)` gives the rules their `Reader`. `block()` reads through `getChunk` and never generates.
The window of a treasure is every chunk within 80 blocks (wrap-aware), about 100 chunks. Spec B's navigator needs 74.

**Measured** (probe `/tmp/claude-1000/gate1-c2/lf.probe.ts`, 100 chunks, seed 741281, gen 4, 28-core desktop):

| Chunk build | Time p50 / p95 / max | Memory |
|---|---|---|
| `generateChunk` only, no light arrays | 3.6 / 9.0 / 13.2 ms | 132 KB |
| `ensureChunk` with light (gate 1 probe) | 25-28 / 33-38 / 90 ms | 310-324 KB |

So a window is 13 MB, and four windows are 52 MB. The first chunk in a cold process may take up to 100 ms. This is allowed once.

**Loader rule.** After each tick, the loader starts another chunk only while the tick has used less than 6 ms. At least one chunk may start per tick when the window is incomplete.
The worst slot is then about 6 + 13 ms. A window builds in 5-10 s. It starts when a treasure appears. The warning (45-90 s) is longer.
A window that is not complete makes gate tries fail. The 30 s gate fallback and the 6 s unreachable back-off in spec B already cover this.
A window is dropped 60 s after its owner leaves. A cell outside every window reads -1, and the rules already hold on -1.
Edits to unbuilt chunks stay in the overlay and apply when the chunk is built. **Bots pay the same cost with `ensureChunk` (`bot-world.ts`). C changes nothing there.**

### 7.5 Players, grace and the baseline

- A human `join` or a `welcome.players` entry starts a record `{ rosterId, serverId, key, name, skin, x, y, z, state? }`. The player joins the roster when a `mod-up state` has `on: true`.
  The host calls `playerJoined(p)`. The first state of a session (`fresh: true`) or an off-to-on change makes the host send that player a **baseline**: `mc`, `fk`, `hc`, then every live mob, marker, crack group and HUD row.
- A `left` sets `away` at once and keeps the record 15 s (C23). A `join` with the same `key` in that time rebinds the server id and keeps the wave. After 15 s the host calls `playerLeft(p, 'exit')`.
  The rules flush the director first (§4.4), then end the wave in puffs and clear markers and HUD.
- A state with `on: false` calls `playerLeft(p, 'off')` at once.
- A state with `away` sets `ModPlayer.away`. A state with `research` changes `researchLevel`.
- A player with no pose yet (no `tick` entry) counts as away.
- The host leaves a world 30 s after the last human (C16). It then disposes the pack.

### 7.6 The runner, restart and reconnect

**Poll loop.** Every 3 s: `GET /mod/worlds`. Join each listed world not joined. This is the only way into a world. After any close, the host disposes that world's pack and waits for the poll to list it again.

| Event | Action |
|---|---|
| Poll refused (server down) | Log once a minute. Keep polling. |
| Poll 404 (old server) | Log once. Poll again after 60 s. |
| Close 1001, 4002, 1008 | Back to the poll. |
| Close 4010 | Back to the poll. |
| Close 4001 (another host took over) | Wait 10 s. After 3 in 60 s, exit with code 4 and log "another host is running". |
| Close 4009 (another host, other `bid`) | Wait 10 s. Log at most once a minute. |
| Close 4007 (bad token) | Log an error. Re-read the token file (with `--token-file`). Wait 60 s. Poll again. |

The `bid` is `modhost:<mod>:<hostname>`. A restart takes over a stale connection at once. No state file is needed.

**A pack stops (5 throws).** The host clears what it drew (`onLeave`, `dispose`, mobs, markers, cracks, HUD rows), then exits with code 3. systemd restarts it after 5 s.
The server stops *seeing* the host, so after 15 s players get the sleeping toast. A waiting wave is lost (B6).

**The host process dies.** The server closes its connections and sends `mod-reset`. Every browser clears that mod's drawings. After 15 s without a poll it sends `mod-host { up: false }`.
On the next start, `warn`, `active` and `won` read as `idle` with the first countdown halved. `armed` stays. Treasures are safe: blocks go only at the instant a treasure falls.

**The socket drops.** The host disposes the pack with ports muted, then returns to the poll. It builds a new pack from the stored storage. A restart and a reconnect run the same code.

**SIGTERM.** The host calls `dispose` with `'exit'` on every world, waits up to 2 s for the sends, closes 1001, exits 0. The unit has `TimeoutStopSec=10`. Never use SIGKILL on the live host.

### 7.7 Operations

- `modhost.mjs --mod siege --server <url>`. `--server` is required. There is no default.
- The token comes from `MC_MOD_TOKEN`, or from `--token-file <path>`. **The host never reads a token file without `--token-file`.** Only the unit passes it. Tests and agents never read `~/minicraft-mp/mod-token`.
- `--tuning-file <json>` is refused unless `--test-server` is also given and the server port is not 8080.
- At start the host checks `typeof WebSocket === 'function'` and Node 22 or newer. Otherwise it prints why and exits non-zero (code 2).
- **Heartbeat.** One log line every 60 s: Node version, uptime, poll status (`ok` with the world count, or the last error code such as 401 or 404), worlds joined, roster size, wave state per player, mob count, tick p95, RSS, and the systemd restart count (`NRestarts`, read when `INVOCATION_ID` is set). It never prints a token. The first heartbeat is logged at start. Each state change also logs one line (a roster change is `roster +<key>` or `roster -<key>`). A logged error holds no `token=`: the SDK redacts it.
- **Unit template** `server/systemd/mcmod-siege.service`. It uses `%h` for the home folder and the placeholder `@NODE@` for the Node path. The rollout script fills it from `command -v node` and requires Node 22 or newer with `WebSocket` (`/usr/bin/node` may be v20 and has none).
  After a Node upgrade, Julien runs the script again. The start check and the heartbeat print the Node version. The unit has `Restart=on-failure`, `RestartSec=5`, `TimeoutStopSec=10`, no `After=` and no `Requires`.
- **Build.** `npm run build:modhost` writes `dist-modhost/modhost.mjs` (entry name fixed). `dist-modhost/` goes into `.gitignore` and the eslint ignores.
- A read-only status line in the bot panel is in §17.

## 8. The browser

The browser draws what the host sends. It runs no siege rules. `MpModLink` (`src/mods/mp-link.ts`) is built only when `welcome.mods` lists a pack this client knows. Otherwise: no object, no listener, no DOM. A counter test pins it. When the link exists and the player switch is off, the link parses frames only to handle `lo`, `mods`, `mod-host` and `mod-reset`. It draws nothing and builds no drawing object.

- **Packs on.** `activePackNames(save, true)` stays `[]` for a solo save. A new `mpActivePacks(welcome.mods, extras.mods.on)` gives the packs the player switched on. Recipes, research, tabs, rows and sounds follow it through `Inventory.setPacks`. The drawing is prepared (`drawing.prepare`) when the switch turns on, before the first `mobs.spawn`.
- **Catalog filter.** `catalogBlocks`, `catalogHotbar` and `catalogRecipes` (`src/net/catalog-filter.ts`, three call sites in `main.ts`) take the id ranges of the packs the world lists, besides `welcome.catalogMax`. Without it a reload retires the siege blocks and strips the turret from a saved bar.
- **Draw.** `MpModLink` decodes each `mod` frame and calls the same `createModDrawing` ports as the browser host, plus `ModHud` and toasts. It keeps a map from host mob id to renderer id.
  It ignores every frame while the player switch is off, and any pack the world does not list. It validates each event.
- **Owner colour.** The renderer builds a variant per (model, colour) on demand, at most 4 per model. A variant is its own runtime texture with a band of the owner's colour on the body box (on the whole box for a model with no body, such as the gate beam). It is not a multiply of the whole texture, it adds no atlas tile, and it clones no material. A variant shares the shader program (a test counts programs). The hurt flash keeps the band. More than 4 colours draw with the plain texture.
- **Timing.** The link applies the moves of tick `n` at `anchor + n × 100 ms`, where the anchor is the first arrival plus 100 ms (it is set again when the drift passes 150 ms). `MobRenderer.move` already slides each move over 100 ms, so the link adds no second interpolation. A snap above 8 blocks stays (spec B).
- **Markers.** `mk` events feed the M map's `modMarkers` (`link.markers()` in `main.ts`). The minimap gets none.
- **Give and lost.** `gv` runs `resolveGive` and the give path. `lo` runs at all times. The browser also re-grants the treasure on its own `kingdom-gone`. The engine toast carries the note.
  The treasure-placed toast and the siege hint are one toast.
- **Edits with `by: 0`** skip the friend-swing animation and the friend sound.
- **What it sends.** After `welcome` and after every `mod-reset`: `mod-up state { on, away, research, fresh: true }`. Then a state on a change (at most 4 a second). After `applyCraft`: `mod-up craft`.
  `away` is true while the tab is hidden, **the Esc menu is open**, the play-time timer froze the game, or the connection is lost. One pure function computes it, and a test covers each trigger.
- **Host status.** `mod-host { up: false }` shows the toast "The siege is sleeping." and sets the Esc panel line. On a browser with a Parents PIN set the line is "The siege is sleeping. Ask a parent to wake it up." On any other browser it is "The siege is sleeping. Try again later." (the friend's parent cannot wake the host). `up: true` shows "The siege is awake again." only after a "sleeping" toast; it always clears the line.
  Both toasts go only to players whose switch is on. The line shows when `welcome.hosts` lacks the mod or after `up: false`. The server's 15 s rule means a host that restarts in under 15 s causes no toast: the mobs and the HUD vanish at `mod-reset`, and the wave restarts as `idle`.
- **Switch off by a parent.** A player whose switch is on gets the toast "The siege is off. Your blocks stay." (§4.3).
- **Esc and Parents.** The Esc entry is named from the pack and shows only in a world that lists a known pack. Its panel has the switch (OFF at first), the blurb and the host line. The multiplayer panel does not use the solo cloud `/health` gate. Switching it off shows the solo line "Your blocks stay. Monsters stop." Parents: §4.3.
- **Strings.** Every new child string is in `src/mods/mp-text.ts` or in the rules, and one shared lint (`src/ui/kid-strings.ts`: at most 12 words per sentence, the ban list) checks them all.
- **Extras.** `ExtrasData` gains `research?: string[]` and `mods?: { on: string[] }`. C0a owns the type. The server stores extras as it always has and does not read them.
- **Sound.** The host sends fight sounds (`sd`) with `to`: the owner at full gain and each other roster player at 0.5 gain. The wave horn goes to the owner only. A human checks the level at the rollout (§15).

## 9. Rule changes in `mods/siege/rules/` (slice C2b)

Solo behaviour does not change. The spec B sim and its tests guard it. The first commit of C2b holds only the tests below. They must be red on today's solo composer with only `0` replaced by the player id.

**Owner safety (C29).**
- `index.ts` keeps a `Map<owner, Siege>`. `onJoin(p)` creates one (reads `playerStorage(p.id).get('director')`). `onLeave(p, why)` ends it. `onCraft(e)` goes to `e.playerId`'s siege.
- The composer calls `nav.step(pool)` once per tick. A director never steps the navigator. The 800 expansions are shared.
- Navigator keys: `gate:<owner>:<n>` and `path:<owner>:<gate>:<kind>`. Crack key: `treasure:<owner>`. Marker keys: `treasure:<owner>` and `gate:<owner>:<n>`.
- `MobBook.view(owner)` gives per-owner count, win test, "N left" (queued mobs count), `endWave`, and the held or frozen set. Only the 20-mob cap reads the world total.
- Refill on a win covers only defences within `nearDistance` (horizontal) of the winner's treasure.
- A defence's owner is the owner of the kingdom whose box holds it. A defence outside every box has none and shows no toast. The "empty" toast and its `told` flag are per owner.
- Drops, their toasts, and `give` go to the mob's owner, even if a friend's defence killed it.
- Wave seeds hash the player key.

**Gates and colour (C30).** `gateSite` (`Director.pickSite` in the code) rejects a cell inside any `zones()` box of another owner, expanded by 8 blocks. Gate model, markers and mobs get `tint = ModPlayer.color`.

**Away and held (C31).**
- `away` and the distance rule hold a director: countdowns stop, spawning stops, the attack timer holds, its mobs freeze. Defences do not target frozen mobs.
- After `awayReleaseMs` of being away or held (tuning key, default 180,000, clamp 30,000-1,800,000), the wave ends: its mobs puff, nothing is lost, `wave` does not rise, the state is `idle` with a fresh countdown, the director record stays. Its share of the caps is free.

**Caps.** 20 live mobs, 3 gates (a second wave gets the free gates, at least one), `wavesMax` 2 (new tuning key, 1-3). A third director waits in `idle`. Its row reads "Other waves go first. Yours is next."

**Hard fall in multiplayer (C37).** A director whose owner id is not 0 uses the tuning key `mp.blastRadius` (default 0, clamp 0-3) as its blast radius. With radius 0 a fall removes only the treasure (the cells are the treasure cell), and the "Next time it can break blocks near it." note is not added. Other roster players with a switch on get a puff at the treasure and the toast "<Name>'s treasure fell." (the name is at most 16 characters of the player's text).

**Sound policy.** Rules call `sound.play` with `to`: fight sounds once per roster player (gain 1 for the owner, 0.5 for the others), the horn for the owner only.

**Other.** Storage `director` goes through `playerStorage`. A solo save keeps exactly the keys `director` and `ammo` (B12).

**Named sim tests** (`siege.mp.sim.test.ts`, fake multi host). Each is red on the replace-0 build.

| Test | Proves |
|---|---|
| `a wins while b's wave runs` | A's won test ignores B's mobs. |
| `a's treasure mined back while b's mobs live` | B's mobs and wave survive. |
| `both treasures attacked at once` | Two crack groups; one clear does not touch the other. |
| `nav result is not shared between owners` | B's path goes to B's treasure. |
| `a's win refills only near a` | B's far defence keeps its ammo count. |
| `empty toast goes to the defence's owner` | And `told` is per owner. |
| `gate not in b's kingdom` | The 8-block margin holds. |
| `away wave releases after 180 s` | Mobs puff, caps free, director kept. |
| `third wave waits` | And shows the new line. |
| `b's turret kills a's mob; drop goes to a` | B gets no drop. |

## 10. Persistence and "never break saves"

- **Database.** `CREATE TABLE IF NOT EXISTS world_mods`, `mod_store`. No `ALTER`. No existing column changes. No migration step. A pre-C database opens under the new binary. A post-C database opens under the old binary (§13.1, `TestSchemaCompat`).
- **Cells.** Pack blocks are ordinary cells with ids above 1009. `CatalogMax` stays 1009. `ValidateOps` takes a predicate for the legal ids of the world. C0a owns the new signature. The generated `catalog_gen.go` also holds `BedrockID`, so the `mod-lose` check needs no C0 fix in wave 1.
- **Players.** Extras gain two optional fields (§8).
- **Solo and cloud.** Untouched. `api/` is not changed.
- **Switch off.** The row stays with `enabled = 0`. Placed blocks stay.
- **One-way effect of switching a world on.** After a world has pack blocks, an old client sees them as invisible walk-through cells. Back up first (§15, step 6).

## 11. Security

| Threat | Defence |
|---|---|
| A friend cheats damage, kills, drops, waves | These are host code. A client sends only `mod-up` (advisory, 1 KiB, 4 a second) and ordinary edits. |
| A friend forges research, `on`, `away`, `craft` | Accepted. It affects only that player's own crafting and waves (kingdoms R12). A modified client can already give itself any block. |
| A friend turns on another player's siege | The player switch starts OFF and is per player. The world switch is in Parents. "Parents only" holds only where a PIN is set (§4.3). |
| A friend floods the host | The server limits `mod-up`. A slow host is kicked 4002 like a bot. It returns to the poll. |
| The host floods players | Edit budget 4,096 ops a second. An over-rate or big `mod` frame closes the host (1008), so a lost `mr` cannot leave a ghost mob. The 1 MiB client queue still kicks a slow client. |
| A bot floods | The server drops `mod-up` from bots and every mod frame from non-mod connections. Bot edit rules and the SDK edit gap are unchanged. |
| A stolen mod token | It cannot edit a non-pack block. It can run `mod-lose` once per kingdom. The limits: 4,096 cells, never y = 0, owner online, 1 call per 5 s. It can read worlds that have its mod on and a human online. It cannot change a switch. Rotate it with the rollout script (§15); it restarts `mcmod-siege`, and the host re-reads the token file after a 4007. |
| The mod edits another player's kingdom | Only a pack-to-pack swap, or the owner's own `mod-lose`. One test per row of the edit table. |
| A rogue host event crashes a browser | The client decodes strictly, cuts strings, bounds counts, skips unknown codes. |
| The mod token reaches the browser | `check-dist` builds with a canary token value and searches both bundles for it. A name check alone would miss it (Vite inlines values). |
| A token leaks into a log | The SDK redacts `token=` in every logged error and close text (the socket URL holds the token). One test feeds such a text. |
| A dev run reads the live token or runs fast waves in the family world | §7.7: explicit `--token-file`, required `--server`, `--tuning-file` only with `--test-server` and a port other than 8080. |

## 12. Budgets

- **Bandwidth.** One `mm` event is about 36 bytes. Gate 1 measured 767 B per tick (20 moving mobs and 10 shots a second): 7.5 KB/s per client, 8.2 KB/s with the frame wrapper. Budget: at most 10 KB/s per client; at most 1 KB/s with the siege idle.
  Rounding to 0.01 matters: unrounded floats double the size. A TS test pins the byte size of each event and drives the real encoder (§13.2).
- **Host tick.** `HostCore.tick` at most 8 ms p95 with two waves. The sim test measures it (process CPU time per `step`, as the solo sim does, because a loaded machine stretches wall time with no change in the work). The heartbeat reports it.
- **Host memory.** Measured: RSS 119-147 MB after imports. Four windows add 52 MB by the per-chunk figure; a probe of 400 bare chunks added about 117 MB RSS, so the headroom is 60-100 MB. Budget: at most 250 MB RSS with two worlds and four windows. The smoke (C4a) and the e2e read the RSS.
- **Loader.** §7.4: no chunk starts after 6 ms of tick time. A chunk takes 3.6 ms p50 and 13 ms max.
- **Browser.** One `mod` frame costs at most 0.5 ms to apply with 20 moves. The spec B draw budget holds.
- **Server.** One extra JSON validity check per `mod` frame. The world goroutine never blocks.

## 13. Tests (each shown red on a broken build)

A reviewer applies each "red on" mutation and runs the test. The result goes in the wave log. A row that cannot go red is not accepted.

### 13.1 Go (`cd server && go test -race ./...`)

| Test | Proves | Red on |
|---|---|---|
| `TestModRoleAuth` | Role comes from the token. Player token with `hello.mod`: 4007. Mod token without `mod`: 1008. No `MC_MOD_TOKEN`: role off. Equal tokens: no start. | a build that reads the role from `hello` |
| `TestModHelloRefused` | 4010 for unknown mod, switch off (world loaded, human online), world not loaded, no human. The world is not loaded by the hello. `welcome.you` is 0. | a build that loads the world for a mod |
| `TestModInvisible` | The mod is absent from `players[]`, `join`, `left`, `/worlds`, voice, spawn. `humanCount` and `Empty()` ignore it. The world unloads at 60 s. The mod gets 1001. | a mod registered as a player |
| `TestModEditRules` | Table: pack-to-pack in a kingdom kept (the full/empty swap and a rotate). Pack-to-air, air-to-pack, 1009, an unedited cell, a stone-to-pack op, an id above the range: denied. Echo has `by: 0`. | the overview's unrestricted kingdom right |
| `TestModLose` | Owner online; box; treasure cell; at most 4,096; no y = 0; no bedrock id; edits split at 2,000; `kingdom-gone` first; owner gets `lo`; ack ok; a second call inside 5 s for the same owner (with a new treasure) gets `rate`; a call for an owner with no kingdom gets `no-kingdom`. | no box check; a kept kingdom; a y = 0 cell accepted |
| `TestModReserve` | After a fall the owner's box is reserved 2 min while online: another treasure there is denied; the owner may re-place; the reserve ends at `left` (fake clock). | no reserve |
| `TestModRelayScope` | Only humans get `mod`. `to` routes to one. The mod never gets `fx`, `voice`, tags. `mod-up` goes with `by`. A bot's `mod-up` is dropped. | send to bots or all |
| `TestModOverRate` | A 65 KiB frame and an over-rate burst close the host with 1008 and send `mod-reset`. | a silent drop |
| `TestHostSeen` | `hosts` and `mod-host` follow the 15 s rule: a poll marks seen (the first poll after a server start sends `up: true`, because a human who joined with `hosts: []` needs it); a gap of 15 s sends `up: false`; the next poll sends `up: true`. `mod-reset` on connection open and close, also on takeover. | `hosts` from the connection only |
| `TestModEditBudget` | 4,097 ops in one second: the extra op is denied; the next second the budget is back (fake clock). A batch over 2,000 ops closes the host 4003. | no budget |
| `TestModUpLimits` | A `mod-up` over 1 KiB, and one past 4 a second (burst 8), is dropped. The connection stays open. | a close, or no limit |
| `TestModSecondHost` | A second host with another `bid` gets 4009. The same `bid` takes over and the old one gets 4001. | a silent second host |
| `TestModWorldsRoute` | `GET /mod/worlds?mod=siege` lists only loaded worlds that list the mod and have a human. The player token gets 401. An unknown mod gives `[]`. A call marks the host seen. | the player token accepted |
| `TestModNoteCut` | A `note` over 120 characters reaches the owner cut to 120. | no cut |
| `TestJoinKeyIsNameKey` | `join` and `players[].key` carry the `NameKey`; a decomposed name and its composed twin give one key. | a raw name as key |
| `TestWorldModsPut` | Validation; rows kept on off; old clients kicked (`Ver`); `mods` sent; off closes the host with 4010. | no version gate |
| `TestWorldModsRace` | With `-race`, a concurrent `hello` and `PUT` never leave a loaded world with a stale list. | a `PUT` outside `Registry.mu` |
| `TestWorldModsCORS` | `OPTIONS` on both new routes answers 204 with `PUT` allowed. | a missing route (405) |
| `TestUnlistedPackID` | A player edit with an unlisted pack id is denied cell by cell, no kick. An id above every pack still gives 4003. | a 4003 for unlisted ids |
| `TestModStore` | Scopes, backstop cap, scope 65 refused with `mod-ack`, flush in the cell transaction, reload, forced pages. | a skipped flush; a silent refusal |
| `TestVersionGate` | Ver 3 refused in a world with an enabled row; admitted after the switch goes off; a mod with ver below 4 refused. | a gate on any past row |
| `TestSchemaCompat` | `server/scripts/compat-check.sh` builds the pinned base commit (ff27317) with `git archive` and `go build`. It opens a post-C copy and sends an edit. It stops with SIGTERM and checks the row. **It fails, not skips, when `git` or `go` is missing.** | a trigger on `cells` that raises ABORT, and a rebuilt `players` table. Both are proven red. The test starts the old binary with `-addr 127.0.0.1:<port>`, a clean environment and `-gcs-bucket ''`. |
| `TestModBandwidth` | Replays the committed fixture from the real TS encoder to two clients: at most 10 KB/s each, at most 1 KB/s idle. | a relay that adds overhead |
| `TestModsGen` | `mods_gen.go` equals the range in `mods/siege/pack.ts` (the test reads `idRange` from the TS file). `BedrockID` equals the catalog. | a range changed in Go only |

### 13.2 TypeScript (root vitest, SDK suites)

| Test | Proves | Red on |
|---|---|---|
| `mod-wire.test.ts` | Every event round-trips. Strict decode (NaN, long strings, 513 events, unknown code). Each event's byte size is pinned (`mm` at most 40 bytes). | a decoder that accepts NaN; 6 decimals |
| `mod-bandwidth.test.ts` | The real encoder, 20 mobs with 6 frozen, 10 shots a second: at most 10 KB/s. An idle scene (a countdown line to one player once a second, static markers): at most one busy tick per 10 ticks plus the start, and at most 1 KB/s. The count includes one client's per-player frames, because `hl` is per-player. (A line every tick is about 928 B/s, under the bound, so the tick count is the assertion that goes red.) The fixture `src/net/testdata/mod-bandwidth.ndjson` is recomputed and compared (the generator has a main guard). | 6 decimals; an idle scene that sends every tick (100 busy ticks against 11) |
| `drawn-state.test.ts`, `node-port.test.ts` | An unchanged rounded pose sends no `mm`; a frozen mob sends none. | a port that sends frozen mobs |
| Shared API suite, loopback rig | The Mod API on the host: reads, refusals, events, storage, cadence, error isolation, roster cases including `playerStorage` scopes (solo = `storage`) and `zones()`. The node host runs the cases for its caps; the skipped list is explicit and counted. After a `mod-ack` refusal of `mod-set`, `storage.set` on that scope returns false. `onLeave` runs before the port forgets the scope. | a host that sends A's HUD to B |
| Round-trip property | A random call sequence on the host, decoded by the browser link, records the same `rec` as the fake host. | move before spawn |
| `infer-kind.test.ts`, `node-feed.test.ts` | Vectors (a facing change is `rotate`; full to empty is `replace`). A swap by the host's own write is tagged `mod` and the ammo slot stays. The feed's own tracked table lists the defences of the snapshot and queues nothing. Ops outside windows are dropped, tracked rows are not. | own writes inferred; snapshot fed as `place` |
| `chunk-window.test.ts` | `ensureChunkBare` blocks equal `ensureChunk` blocks for the same chunk and overlay. Loader starts no chunk after 6 ms, and starts one when 7 ms are gone. -1 outside. Wrap. Overlapping windows share chunks. Drop after 60 s. The chunk count stays flat after rule reads. | a bare chunk that skips the overlay |
| `host-loop.test.ts` | Fixed step. No catch-up after a 2 s stall. | a loop that catches up |
| `host-runner.test.ts` | The action for each close code (table in §7.6). Poll 404 waits 60 s. After a close the host polls and does not reconnect by itself. The leave rule keeps the host while any human is online. | a host that reconnects by itself; a leave on empty roster |
| `host-ops.test.ts` | No token file is read without `--token-file`. `--server` required. `--tuning-file` refused on port 8080 and without `--test-server`. Node below 22 or no `WebSocket`: exit 2. The token is read again after a 4007. The `/ws?token=` URL inside logged error text is redacted. The heartbeat holds poll status and the restart count. | a default token path |
| `restart.test.ts` (C2a, fixture pack), `restart.siege.test.ts` (C4a, real rules) | Reconnect equals restart: clients cleared; for the siege `idle` halved, `armed` kept. A 15 s grace keeps the wave on a short disconnect. | a reconnect that keeps old mobs |
| `fall-ack.test.ts` | Every effect event of the fall tick waits for the ack. A refusal or a 2 s time-out sends none of them and logs. Mob events are not held. The director re-arms. | effects sent at once |
| `siege.mp.sim.test.ts` | The named tests of §9. | the replace-0 build |
| Solo regression | The spec B sim. A golden of the solo save keys (`director`, `ammo`). | `director` moved into a nested map |
| `mp-link.test.ts` | Ignored with the switch off or an unknown pack. Id map. Baseline. `mod-reset` clears and re-sends `fresh`. `by: 0` no swing. `lo` never shows a toast in the link (main.ts takes it out). Re-grant on own `kingdom-gone`. `gv` obeys `resolveGive`. Moves arrive at 100 ms steps despite 30 ms of jitter. Zero cost with `mods: []` or a welcome with no `mods` field. The away triggers (tab hidden, Esc open, play-time freeze, connection lost). Markers go to the M map, not the minimap. | a link that draws with the switch off |
| `catalog-filter.test.ts` | With the ranges of the packs the world lists, siege blocks are not retired and a saved bar keeps the turret. | a filter that uses `catalogMax` only |
| `kid-strings.test.ts` | One lint (12 words, ban list) over every export of `mp-text.ts`, the rules' new strings and the Parents and Esc strings. | a 13-word string |
| `mp-mods-menu.test.ts` | Esc entry; switch starts OFF and stays OFF for a joiner; Parents list and switch (also under a plan); the host line (with and without "Ask a parent"); the two toasts, "awake again" only after "sleeping"; no host at start shows the line and no toast; the switch-off toast; the multiplayer panel works when `/health` fails; a failed `PUT` reverts the switch and shows a message. | a switch that starts ON |
| `tint.test.ts` | At most 4 variants per model; a band, not a multiply; shader program count unchanged; no atlas change. | a clone per mob |
| `rollout-script.test.ts`; `wave-gate-c.sh --self-test` | The script against stubs (`pkill` and `killall` stubs first in PATH, an empty stub log, a temp `ROLLOUT_HOME`, `--live` needed for the real home, a dry run writes nothing, the final checks can fail); the gate verdict with a failing fake item. | a script with `pkill`; a gate that exits 0 on a failed item |
| `unit-names.test.ts` (R6 lint) | The new scripts, units, docs and the rollout script hold no `minicraft-*` glob and no `pkill`. Exact names are allowed in the runbook. | a file with `minicraft-*` |
| `protocol-docs.test.ts`, `fields.json` | New tables match Go and TS. | a field in one language only |
| SDK tests | Guard allow-list. `ModClient` against a scripted server. The bundle holds the label and no test-pack name. | an import outside the list |
| `check-dist` | A build with canary values (`player-canary`, `mod-canary-7f3a`) holds neither the mod canary in the site bundle nor in the SDK bundle. `modhost.mjs` builds. | a bundle that inlines the mod token |
| `nopack`, `shipped` projects | Goldens unchanged, except the empty arrays of R4. | a menu entry always shown |
| `gen-server-catalog --check` | `mods_gen.go` equals the pack ranges. | a range changed alone |

### 13.3 Smoke and e2e

**Smoke at the end of wave 1** (`npm run smoke:modhost`, headless, no browser). It starts a local `mcserver` on a temp database with `MC_MOD_TOKEN`. It switches a world on by `PUT` and joins a scripted human. It then runs the real `ModClient` and checks:
the hello and snapshot; a pack-to-pack edit kept; a non-pack edit denied; a `mod` frame reaching the human; `mod-lose`; `mod-reset`; 4010 for a world with no human.
It also starts the built `modhost.mjs` and checks that it joins the world. It is the first meeting of the real Go server and the real TS client. Red on a `ModClient` that sends a wrong `hello` field.
Every harness that starts `mcserver` deletes `MC_GCS_BUCKET`, `MC_TOKEN` and `MC_MIN_CLIENT` from the environment, passes `-gcs-bucket ''`, sets `MC_MOD_TOKEN` for the test only, and passes the Vite origin to `-origins`. A port is stopped only if the script started it.

**E2E** (`npm run e2e:siege-mp`, `scripts/siege-mp-e2e.ts`). It picks free ports. It starts its own `mcserver` (temp database, `MC_MOD_TOKEN=e2e-mod`), its own Vite, and **the built `modhost.mjs`** with `--tuning-file` and `--test-server`.
It stops its child by handle with SIGTERM, and never uses `pkill` or a port kill on a process it did not start. Two headless Chromium browsers start with `--mute-audio`.
Every page aborts any request not to localhost, and such a request fails the run. It needs `MODS_E2E_SCRATCH`. It never reads `~/minicraft-mp`. Oracles are the DEV-only `window.__mc.modLink.state()`: drawn mob count, the tint of each mob, HUD rows, marker count, crack count, link state.

| Scenario | Proves | Red on |
|---|---|---|
| M1 baseline | A world with the switch off: only the empty arrays of R4, no menu entry. The existing `e2e:mp` passes. | a server that sends mod content when off |
| M2 two players | Both switch on. A places a treasure and a defence; B places none (a friend who helps). Both draw A's mobs, in A's palette colour (the tints of A's and B's players differ, also with two default skins). A gets the drop and toast; B does not. A's HUD shows the wave; B's has no row. Heartbeat RSS is under 250 MB. | HUD broadcast; a missing colour |
| M2b friend's turret | B has a treasure and a turret in B's box, on A's approach path (two-pass site). B's turret hurts A's mob. The drop goes to A, none to B. Fight sounds: A's page gets gain 1, B's page 0.5 (the page's `__soundLog`, with the audio muted). | drop to the defence's owner |
| M3 soft fall | A with no defence: the block returns to A's bar. The kingdom ends. B can build where the treasure stood. A can re-place. B sees a puff and the toast "<Name>'s treasure fell." | a kept kingdom |
| M4 hard fall | After a won wave (first live version: `mp.blastRadius` 0): only the treasure cell is removed, the hut and the defences stay. With `mp.blastRadius` 3 in the tuning file, at most the hemisphere goes. | a blast that breaks defences |
| M5 host death | SIGKILL the test host (the e2e's own child). Both browsers clear mobs, HUD rows, markers and cracks in 1 s (the oracle counts are 0). After 15 s both show the sleeping toast. Building works. A restart brings `idle` waves and the awake toast. A clean SIGTERM clears the same way. | stale mobs |
| M6 reload mid-wave | A reloads. The baseline restores mobs and HUD. The wave goes on. | no baseline |
| M7 old client | A raw hello with `ver: 3` is refused 4004 in a world with the switch on. After the switch goes off it is admitted. | a missing gate |
| M8 caps | Two waves at once. A third waits with the new line. 20 mobs in total. | per-player caps |
| M9 Parents | The Parents panel lists the world and flips it. Both browsers show or hide the Esc entry. A friend who joins has the player switch OFF. With a live wave, a parent flips the switch off: within 2 s mobs, HUD rows, markers and cracks are 0 on both pages, players with the switch on see "The siege is off. Your blocks stay.", and building works. | a switch that starts ON; a stale drawing |
| M10 friend joins mid-wave | B joins while A's wave runs, flips ON, and sees A's mobs and not A's HUD. | no baseline on switch-on |
| M11 friend leaves mid-wave | B closes the page. A's wave goes on. After 15 s B's own mobs puff and B's kingdom stays. | a wave tied to the friend |
| M12 real timers | One run on default tuning (no tuning file) for 250 s: the window builds, a gate is found, the warning shows before the wave. The wave itself is not awaited. | a loader that is too slow for the gate search |

**Playtests** (a person reads the screenshots): playtest 1 after C3b, playtest 2 after C4b, and a final sign-off. The list is in the plan: owner colours on grass, stone and at dusk with two default skins; a friend who joins mid-wave; a switch-off friend who watches a fall; a parent who flips the switch off mid-wave; a host kill under 15 s and over 15 s; the third-wave line; the Esc panel with the host asleep; the time from the switch to the first mob on real timers.

## 14. Slices, files and order

Each slice has its own worktree and branch, cut from `mobs`: `mobs-c0a`, `mobs-c0b`, `mobs-c1`, `mobs-c2a`, `mobs-c2b`, `mobs-c3a`, `mobs-c3b`, `mobs-c4a`, `mobs-c4b`, `mobs-c5`.
C0a comes first. C1 (Go) needs only C0a and may start while C0b is built. C2a, C2b and C3a need C0b. Then merge in this order: C0a, C0b, C1, C2a, C2b, C3a, the smoke (C4a), C3b, C4b, C5. The slices of wave 1 share no file. C0b edits `mod-drawing.ts` and C0a edits the `FATAL` line of `mp-client.ts`; C3a edits neither (`MpClient` already passes every other message to a generic `onMessage`).

| Slice | Owns | Content |
|---|---|---|
| **C0a** (serial) | `src/net/{protocol, wire-fields, mod-wire}.ts` and tests, `src/net/mp-client.ts` (the `FATAL` line), `server/internal/proto/*` (frames, 4010, `validate.go` predicate, `mods_gen.go`, `catalog_gen.go` with `BedrockID`, testdata), `scripts/gen-server-catalog.ts`, `scripts/gen-mod-bandwidth.ts`, `mods/siege/pack.ts` (flag), `src/mods/{types,check}.ts` (flag and check), `docs/protocol.md`, `packages/minicraft-bot/test/parity.test.ts` | The wire contract, `CLIENT_VERSION` 4, the Go table, the bandwidth fixture. `Welcome.mods/hosts` and `WorldListing.mods` optional in TS. |
| **C0b** (serial) | `src/mods/{types,api,host-core,host-fake,host-browser,port-recorder,api-suite,mod-drawing,infer-kind,loopback,decode-frames,palette}.ts`, `src/ui/kid-strings.ts`, their tests, `api-v2.test.ts` | Mod API v3, the per-player `ApiPort`, the roster `HostCore`, the fake multi host, the suite with caps, `ModLink`, the owner palette, the shared string lint. |
| C1 | `server/internal/{net,hub,store,config}/*`, `server/cmd/mcserver/*`, `server/internal/e2e/compat_test.go`, `server/scripts/compat-check.sh` | Role, hello, relay, edit rule, `mod-lose` and reserve, tables, routes, host-seen, version gate, `Player.Ver`, all Go tests. |
| C2a | `packages/minicraft-bot/src/*` (new files, and the `WorldCore` accessor in `bot-world.ts`), `guard-plugin.ts`, `vite.modhost.config.ts`, `vitest.devpack.config.ts`, `scripts/modhost.ts`, root `package.json`, `.gitignore`, eslint config, `server/systemd/mcmod-siege.service`, `src/engine/world/world.ts` (`ensureChunkBare`) | `ModClient`, `NodePort`, window, feed, loop, runner, ops, heartbeat, `build:modhost`. |
| C2b | `mods/siege/rules/*`, `mods/siege/tuning.ts`, strings | Owner-safe rules (§9), colours, sound policy, hard fall, and the named sim tests. |
| C3a | `src/mods/{mp-link,mp-text,mp-away}.ts`, `src/mods/registry.ts`, `src/net/{mp-sync,catalog-filter}.ts`, `src/main.ts`, `src/ui/inventory.ts`, `src/engine/render/mob-renderer.ts` (colour bands) | Link, catalog filter, packs on, extras, `by: 0`, timing, host status, zero-cost counter. |
| C3b | `src/ui/{pause-menu,menu,mods-panel}*.ts`, `src/net/mp-api.ts`, `src/game/treasure-grant.ts`, `src/main.ts` (after C3a) | Esc panel, Parents panel, re-grant, toasts; playtest 1. |
| C4a | `scripts/modhost-smoke.ts`, `scripts/lib/mp-harness.ts`, `package.json` scripts | The smoke, the round trip, the host simulation. |
| C4b | `scripts/siege-mp-e2e.ts`, `scripts/lib/mp-harness.ts` (changes only), `package.json` scripts | The e2e. Playtest 2. |
| C5 | `docs/{mods,siege,multiplayer,kingdoms,bots}.md`, `docs/protocol.md` (appends the rollout only), `server/README.md`, `scripts/check-dist.ts`, `server/scripts/siege-mp-rollout.sh`, project `CLAUDE.md` | Docs, canary check, rollout script, dry-run merge, final review. It also fixes the `docs/siege.md` sentence "a merge ships A and B only: no server step": it holds only for the tag `siege-ab-21bdf8f`. |

Wave 1 is C1, C2a, C2b and C3a in parallel. It ends with the smoke test. Each wave ends with a review that runs the "red on" mutations. A repair pass is re-reviewed. The coordinator keeps the gate script `wave-gate-c.sh` in `/tmp/claude-1000/`, with a self-test of its verdict.

## 15. Rollout and rollback

Nothing here is done by the branch. Julien runs every step from a clean worktree of the exact merge commit. No test or agent touches the live server, its units or `~/minicraft-mp`. Each step needs his go-ahead.
**A and B go first**, from the tag `siege-ab-21bdf8f` (never from the moving `mobs` tip), by the steps in `docs/siege.md` (API, then the site with the atlas). The coordinator makes the tag locally and never pushes it. C follows from the final `mobs`; only Julien merges it into `staging`. Before the last gate the coordinator dry-runs that merge in a scratch worktree (never pushed).

The server steps are one script, `server/scripts/siege-mp-rollout.sh`. A bare run does nothing on the live machine: it needs `--live`. A test sets `ROLLOUT_HOME` and `ROLLOUT_STUBS`; then the script requires that `systemctl`, `journalctl`, `curl`, `sqlite3`, `go` and `npm` all resolve inside the stub folder, and it exits 2 otherwise (a missing stub must never reach the live server). The server URL is `127.0.0.1:8080` only with `--live`. `--dry-run` changes nothing and reads nothing live (no token read, no `curl`, no `systemctl`). `--yes` skips the prompts; without it, an end of input at the prompt prints a FAIL line. `--rollback` does rollback (a)-(c). A secret reaches `curl` through a config on stdin, never in the arguments. Each step prints OK or stops:
1. Run the checks: `go test -race ./...`, `npm test`, `npm run test:bot`, `npm run bots:test`, `npm run e2e:mp`, `npm run e2e:siege`, `npm run e2e:siege-mp`, `tsx scripts/gen-server-catalog.ts --check`.
2. Back up the database: `sqlite3 ~/minicraft-mp/mc.sqlite "VACUUM INTO '$HOME/minicraft-mp-backups/mc-preswitch-<date>.sqlite'"`. Copy the live binary to `mcserver.bak-premods` (the first copy is kept and never overwritten) and to `mcserver.bak-premods-<timestamp>`.
3. Print who is online. Ask for a yes (or `--yes`). A "no" leaves only the backups of step 2.
4. Build the new binary. Rename it into place.
5. Make a random token only if `~/minicraft-mp/mod-token` does not exist (`--rotate-token` makes a new one). Write it to `~/minicraft-mp/mod-token` (mode 600) and to `~/minicraft-mp/env` as `MC_MOD_TOKEN=`. **Check that the two files hold the same token. Print OK.**
6. Restart `minicraft-server` by its exact name. `MC_MIN_CLIENT` stays 3. Wait up to 30 s for `/health`.
7. Build `modhost.mjs`. Copy it to `~/minicraft-mp/`.
8. Fill the unit template: `@NODE@` becomes `command -v node`, which must be Node 22 or newer with `WebSocket`. Install `server/systemd/mcmod-siege.service`. Run `daemon-reload`, `enable`, and **`restart`** `mcmod-siege` (a running host must read a new token).
9. Wait up to 65 s for a heartbeat line (`journalctl` output is captured first, then searched). Require `is-active`. Probe `GET /mod/worlds?mod=siege` with the mod token: it must answer 200. Fail otherwise. Print the command `journalctl --user -u mcmod-siege -n 20 --no-pager`.

Then, by hand:
10. Deploy the site (A and B steps 3-5, with the new bundle).
11. In a **new** world, switch the siege on in Parents. Open it in two browsers on a real GPU, with headphones. Human checklist: owner colours, sound level of a friend's fight, a parent flips the switch off mid-wave, a friend joins mid-wave. Ask which device the friend uses (Q8).
12. **Before the family world:** the database backup of step 2 is the proof; check the file exists.
13. Tell the friend's family (three lines in the runbook): the page reloads once, monsters now exist in the world, set a PIN in every browser that can open Parents.
14. Switch the family world on in Parents.

**Rollback**, smallest first. Do (a) and (b) before (c) or (d).
- a. Parents: switch the siege off in the world. The gate lifts. The host leaves. Blocks stay.
- b. `systemctl --user stop mcmod-siege`. Waves stop. Everything else works.
- c. `--rollback`: stop and disable `mcmod-siege`, put the FIRST backup `mcserver.bak-premods` back (the script keeps it on the first run and never overwrites it; the timestamped copies of a second run hold the new binary), then restart `minicraft-server` by exact name. The new tables stay unused. The host idles on 404 or 4007.
  What the kids see after (c): pack blocks are invisible, walk-through cells. Their builds are intact otherwise. Research of ver-3 clients is lost (§16).
- d. Put the previous `index.html` back first. Purge `/minicraft/`. Never put an old atlas under the new site.

## 16. Risks and accepted limits

- A modified client can forge research, `on`, `away` and `craft`. It only changes its own waves and crafts.
- The mod token is the weak point. A thief's damage is bounded (§11).
- **Version-3 clients lose research.** After rollback (a) or (c), a ver-3 client can join a world that had the siege. Its `extras` writes drop `research` and `mods`. Julien accepted this, the rollback loss and the atlas skew window in a side chat (commit 85531c9 kept the text). Default: accepted.
- A short session may not see the next wave after a host restart (B6).
- R and shift-replace look the same to the host (both `rotate`). Ammo refills when a defence is mined and placed again. Accepted (overview §8).
- Markers show to every player with the switch on. The colour tells whose they are.
- Two simultaneous waves is a hard cap. A third player waits.
- A pack that crashes ends the host for every world. The restart takes 5 s.
- `count` and `aim` return 0 and null in multiplayer.
- One host per mod. A second host on the same machine fights over the connection and exits (4001 rule).
- "Parents only" holds only where a PIN is set (§4.3). The PIN is per browser.
- A friend's fight is half as loud as your own (gain 0.5). A human checks the level at the rollout (Q10).
- A friend's turret must stand outside the owner's box (kingdoms R12), so it reaches the treasure only with a cannon. A friend helps mostly by ambush on the approach path.
- The owner away or in Esc freezes the mobs for up to 180 s. A friend sees them stand still.
- A switch-off player sees no blast or puff of a friend's fall, only the changed blocks.
- Bots pay the same chunk cost as the host (no fix in C).
- A hard fall can break a friend's blocks inside the owner's box if `mp.blastRadius` is raised above its default 0. It is allowed by R11. The first live version has radius 0 (C37).

## 17. Later (out of the first build)

- In-process restart of a crashed pack.
- `MOD_MOVE_EVERY` (moves every second tick).
- A server cache of the last `mod-up`.
- `--state` file for the host `bid`.
- `modhost-bench` and the `perf:bench` wave phases for the host.
- The §10 fuzz test of random events, and the SIGTERM drain test.
- A read-only `mcmod-siege` line in the bot panel (127.0.0.1:7777).
- Role-specific `key` fields (C sends `key` to everyone).
- B.2 content and a mod edit rule for diggers.
- A 40-minute two-player soak run with the host RSS and tick p95 trend.
- A name label ("Noah's gate") next to the colour on the map.

## 18. Questions only Julien can answer

Each has a safe default that holds if he does not answer.

- **Q1.** Who may switch the siege on for a world? Default: Parents only (a PIN helps; see §4.3).
- **Q2.** May a friend see Noah's monsters? Default: yes.
- **Q3.** Should a friend's turrets shoot Noah's monsters? Default: yes.
- **Q4.** Will more than two people play in a siege world at the same time, you included? Default: no.
- **Q5.** Is the first live test in a new world? Default: yes. The family world comes after.
- **Q6.** Do you tell the friend's family before the first live test? Default: yes.
- **Q7.** Keep `MC_MIN_CLIENT` at 3? Default: yes. The version gate covers siege worlds only.
- **Q8.** Which device does the friend use? Default: a laptop browser. A weaker device may show the colour bands and 20 mobs slowly; the playtest checks it.
- **Q9.** Should a hard fall break blocks around the treasure in multiplayer? Default: no (`mp.blastRadius` 0, C37).
- **Q10.** How loud should another player's fight be? Default: half (gain 0.5). A human decides at the rollout (§15 step 11).

Without an answer the defaults apply. The rollback loss, the atlas window and the ver-3 research loss are accepted (Julien, side chat); they are not open questions.
