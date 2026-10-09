# Kingdoms (treasure block) — design

Date: 2026-10-08. Branch `kingdoms` (worktree `.claude/worktrees/kingdoms`, cut from `staging` fbe1656).
Status: spec after gate 1 (one reviewer, all four lenses; findings incorporated, see §11), light Anvil (Julien is AFK and asked for autonomous work; the rulings he did not make are marked **R#**
and listed at the end with their cost).

## 1. What Julien asked for

> Each player would have one treasure block. They can place it once and they're out. It can't be crafted.
> It can't be mined by another player. It can be mined by the owner, so they can place it somewhere else.
>
> If that block is placed:
> - An exclusive area, 31x31x31 cubic area with that cube at the center of it, is created. It makes the area belong to
>   the player: No other player or bot can mine or place blocks within that area.
> - That area shows up within the game as a thin transparent barrier, like glass or a force field. Players can go thru
>   it, but within it, mining & placing blocks isn't permitted except to the zone owner.
> - It marks the zone as "Kingdom of {name}" on the mini-map & the world map.
>
> Exclusive areas of 2 players can touch but can't intersect. A player can't place a treasure block (target shows as
> red) if its area would intersect with another player's area.

## 2. Scope

- **Multiplayer only (R1).** "Each player", "other player or bot", the minimap and the exclusive area all mean a
  shared world. In solo, nobody is given a treasure block, so it never appears. Solo saves, the solo save codec and
  the cloud API are unchanged.
- No new keys, screens or settings. There is no "abandon kingdom" button: you mine the treasure block.

## 3. The treasure block

- A new hand-written block in `src/data/blocks.extra.data.ts`: id **1009**, name `treasure_block`, label **Treasure
  Block**. It is a solid, opaque cube with `hardness: 1` (mined like other blocks), `lightLevel: 10` (it glows, so it
  is easy to find again) and group `basics`.
- **Texture (R2):** derived at build time like the toys (`src/data/atlas-derive.ts`). It is the `gold_block` tile
  with a crown icon drawn on every face: an original 8×7 or 16×16 pixel icon in the same style as `TOY_ICONS`, never
  Mojang art. If a derivation needs a new helper (an icon over a uniform tile instead of the TNT plate), add a pure one
  next to `toySide`, with a test.
- **It is never crafted:** it is added to `CRAFTED_ONLY` (`src/data/crafting.data.ts`). That makes it counted in every
  world, spends one count to place, gives +1 when mined, and hides its Blocks-tab tile at 0. It has no recipe and is
  never an ingredient. No cheat row grants it, and a test enforces that. `docs/crafting.md` lists it (its docs test
  requires that).
- **It is immune to every area effect (R3):** TNT and the blast toys never remove it, and the multi-block pickaxes skip
  it when it is one of the *extra* cells of an area break. **When the aimed cell of a mine is the miner's own
  treasure, only that cell is mined, whatever the pickaxe tier** (copper and better pickaxes mine through
  `removeBlocks(areaCells)`, `loop.ts:842-850`; the cheat codes hand out iron and diamond ones, so this is the common
  case). The owner can always mine it back, with any tool.
- `npm run gen-server-catalog` regenerates the server's `CatalogMax` and also emits `TreasureID` (1009), so the Go
  constant can never drift from the TS row. A test asserts that they are equal.

### 3.1 How many a player has (the grant)

The invariant is checked **when the player joins a world** (after the snapshot and kingdoms are received, and after
`resolvePlayerExtras` *and* the sessionStorage stash override in `main.ts`), and again on every denied treasure op:
`inventory.treasure_block = (this player owns a kingdom in this world) ? 0 : 1`. Ownership is decided by the name key
the server sends in `welcome.youKey` (§5), never by a key the client computes (JS and Go case-fold some names
differently, e.g. "ΝΟΑΣ"). Against a server that sends no `welcome.kingdoms` (an old server) or whose `catalogMax` is
below 1009, there is **no grant** and no kingdom UI. It is
enforced in both directions:

- A new player gets one.
- A player who placed theirs and then reconnected before their extras were flushed does not get a second one.
- A player whose treasure placement was refused by a race gets theirs back (§6.3); one whose refused op was a stale
  write onto their own kingdom does not get a phantom second one.

Mining your own treasure block gives +1 through the normal mining path, so the count goes back to 1. The count is
also clamped to at most 1 wherever the inventory is loaded.

- **Hotbar:** when the grant gives the block, it is also put on the hotbar, the way a crafted result is
  (`craft-apply`): the selected slot if it is empty, else the first empty slot, else the selected slot. A 7-year-old
  will not find it in the inventory from a toast alone.
- **First-time hint:** at join, when the count is 1 and the player owns no kingdom, a toast in the player's colour
  says *"You have a Treasure Block! Place it to make your kingdom."* It shows once per session. When the player's own
  kingdom is created, a toast says *"You made the Kingdom of {name}!"*.
- Bots never have one. `BotClient.placeable` refuses id 1009, and the server refuses it from a bot (§5).

## 4. The kingdom

### 4.1 Shape

`kingdomBox(cx, cy, cz)` is the cube of radius **15** around the treasure cell (31 cells on each side). It is clamped
to the world on y (0…height − 1, the world's height, 256 for gen 3/4) and z (0…511) **(R4: clamped, not refused)**. It wraps on x, so a kingdom near the seam is a
seam box with `x0 > x1`, as in `src/net/geotag-box.ts`.

The box is inclusive and is computed in one shared function on each side (TS and Go). A shared vectors JSON checks
that both sides agree, in the pattern of `geotag-box.vectors.json`.

### 4.2 Data

```
Kingdom {
	owner: string,   // the owner's NameKey (identity, as for geotags)
	name:  string,   // the owner's display name when placed (the label is "Kingdom of {name}")
	skin:  string,   // the owner's skin when placed (the colour comes from skinColor(skin))
	x, y, z: int,    // the treasure cell, canonical
	box: [x0, y0, z0, x1, y1, z1],
	created: int     // unix ms
}
```

At most one kingdom exists per (world, owner). There is no cap on the number of kingdoms in a world: they cannot
overlap, so their number is bounded by space.

### 4.3 Rules

- **Who may change a cell:** a cell inside kingdom K may be changed only by K's owner, and **never by a bot**, even one
  whose name matches the owner's. This applies to every change:
  placing, mining, TNT, blast toys, area tools, buckets, the liquid simulation, sponges, ignition, and bots.
- **Placing a treasure block** at cell c by player P succeeds only when all of these hold:
  - P is not a bot;
  - P owns no kingdom in this world;
  - c is outside every other player's kingdom;
  - `kingdomBox(c)` overlaps no existing kingdom.

  Touching is allowed: boxes that share a face but no cell are fine.
- **Removing it:** when the treasure cell is changed to anything else (only the owner can do this), the kingdom
  ends at once.
- **Liquids (R5):** a liquid never flows from cell `from` into cell `to` when `K(to) ≠ null && K(to) ≠ K(from)` (this
  also covers two touching kingdoms), on any client. Liquid cells inside a foreign kingdom are not simulated at all by
  a non-owner's client (U8): they are left out of the frontier, and blocked cells are dropped from the active set, so
  nothing stays awake forever. The force field is a wall to water and lava coming from outside; liquid may flow out.
  When the owner is away, liquid inside their kingdom freezes until they come back (documented).
- **Spawning and getting out (R10, gate 1 B2):** an owner can wall a friend in, and the friend cannot dig out. So:
  - A spawn spot (any mode: first, return, near) that lands inside a kingdom the player does not own is moved to the
    nearest safe surface spot just outside that kingdom's box, on the side nearest the spot. The client does this; it
    already computes the spot from the seed and terrain, and `welcome.kingdoms` arrives with the snapshot.
  - The Esc menu shows **"Leave this kingdom"** while the player stands inside a kingdom that is not theirs. It puts
    them on the same kind of spot, and closes the menu.
- **A kingdom over a friend's house (R11, gate 1 B3): accepted.** The server records no author per cell, so it cannot
  tell. The defence is the game itself: put your treasure in your house first. `docs/kingdoms.md` says so.
- **Identity is the name (R12):** whoever joins as "Noah" while Noah is offline owns Noah's kingdom. That is the
  accepted no-auth model of this private server (`docs/geotags.md`), written down in `docs/kingdoms.md`.
- Walking, flying and standing are never restricted. The force field is not solid.

## 5. Server (`server/`)

- **Storage:** a new `kingdoms` table, `(wid, owner)` primary key, holding `name, skin, x, y, z, created`. It is
  created with `CREATE TABLE IF NOT EXISTS`, so no migration is needed. Kingdom upserts and deletes are written in the
  **same 1 s flush transaction as the cells**, so a treasure cell and its kingdom row are always saved together.
- **Load:** kingdoms load with the world. A kingdom whose treasure cell is not id 1009 in `cells` is dropped (and the
  drop is logged). A 1009 cell with no kingdom row stays an ordinary block with no kingdom (its miner gets +1 treasure,
  clamped to 1). `DeleteWorld` deletes the world's kingdoms rows too.
- **Dirty set:** the per-world kingdom dirty set holds the **final state per owner** for the flush window (upsert or
  delete), so a move (end, then create, for the same owner within 1 s) is saved as the new row, never as a delete.
- **Edit filter (per op, not per batch):** in `World.edit`, after `ValidateOps`, each op in order goes through the
  rules of §4.3, using the kingdom set as it stands after the earlier ops of the same batch:
  - An op on a cell in someone else's kingdom is **denied**.
  - An op that writes 1009 onto the sender's own treasure cell is an accepted no-op (a stale or repeated write).
  - Any op from a bot on a cell in any kingdom is denied.
  - An op that places 1009 creates the kingdom if §4.3 allows it, and is denied otherwise.
  - An op that rewrites a center cell (by its owner) to anything but 1009 ends that kingdom.
  - Everything else is accepted.

  Accepted ops are written, sequenced and broadcast exactly as today, with one `seq` per batch. If every op of a batch
  is denied, nothing is broadcast and `seq` does not move. A denial never closes the connection.
- **New messages down** (additive):
  - `welcome.kingdoms: Kingdom[]` (always sent, and ignored by old clients) and `welcome.youKey: string`, the receiver's
    own name key.
  - `kingdom {k}` on create.
  - `kingdom-gone {owner}` on end.
  - `deny {cid, cells: [[x,y,z], …]}`, sent only to the sender, listing the denied ops' cells.

  `kingdom` and `kingdom-gone` are broadcast **before** the `edit` broadcast of the same batch, so every client
  learns about the kingdom before it sees the treasure cell. Ordering guarantees (U7): frames on one socket are FIFO,
  so a `deny` always arrives after the `kingdom` frame that caused it; for a partly denied batch, the order of `deny`
  and the sender's `edit` echo does not matter because their cells differ. No new message goes up: a kingdom is created by placing
  the block.
- **Versioning:** `CLIENT_VERSION` 2 → **3**. The rollout raises `MC_MIN_CLIENT` to 3 (R6), because a client that does
  not know about kingdoms would ignore `deny` and drift. **Order (gate 1 N1):** deploy the site first (the new client
  copes with the old server: no grant, no kingdom UI), restart any live bots on the new code (they share
  `CLIENT_VERSION`), then restart the server **once** with the new binary and `MC_MIN_CLIENT=3` together. `proto` stays at
  1 (the change is additive).
- `docs/protocol.md` gets the rows. Every protocol checklist item applies: `wireRoots`, goldens, `wire-fields.ts`, and
  the docs test.

## 6. Client

### 6.1 State

`src/net/kingdoms.ts` holds `KingdomStore`. Every query wraps x itself (callers pass x off the 0…511 range: the
area cells, the highlight). It is filled from `welcome.kingdoms`, `kingdom` and `kingdom-gone`, and
cleared on disconnect. It exposes:

- `at(x, y, z)`: the kingdom containing the cell, or null.
- `mayEdit(x, y, z)`: true when the cell is in no kingdom, or in the local player's own.
- `mine()`: the local player's kingdom (matched by `welcome.youKey`).
- `treasureRefusal(x, y, z)`: why a treasure cannot go here, or null.

It is pure: no three.js imports, so the bot SDK can import it.

### 6.2 Enforcing it (the same rule in every write path)

These are explicit checks, so the game reacts properly: no count spent, no item gained, no crack, a "nope" sound.

1. **Place / replace** (`tryPlace`, `placeBlock`, `replaceBlock`): refused with a new reason `'kingdom'`. A refusal
   plays the existing "nope" sound and spends nothing. Placing a treasure block is also refused for any
   `treasureRefusal`.
2. **Mining** (`updateMining`): a cell in a foreign kingdom never starts a mine (no crack). The "nope" sound plays
   once per click.
3. **Ignite:** a TNT in a foreign kingdom cannot be lit.
4. **Area writes** (`removeBlocks`, `placeBlocks`, `detonateAt`'s `primed`, and the area highlight's
   `removableCells`): cells in a foreign kingdom are skipped, and treasure cells are always skipped, except the aimed
   cell of the owner's own mine (§3). Blasts filter **inside `detonate()`** (it takes a `mayEdit` predicate), so Lake
   TNT's crater and Block Bomb's dome see the real, filtered crater (U6). A skipped treasure is never reported to
   `onBlocksRemoved`, so nobody gets a +1.
5. **Liquids** (`liquid-scheduler.ts`): the §4.3 liquid rule.
   - The inflow check goes in the spread step, per source, **before** commit merges duplicate writes (U9): `commit()`
     no longer knows where water came from.
   - Cells in a foreign kingdom are left out of the frontier entirely and are never written.
   - The drain step chooses its "farthest ring" among the cells this client may write, so outside water still drains
     when part of it touches a foreign kingdom. Its reachability search does not cross into a kingdom from outside.
   - The lava/water reaction is all-or-nothing: if any cell it would write is forbidden, nothing is written.
   - Sponges skip cells in a foreign kingdom.
6. **Backstop:** `World` gets an optional `editGuard(x, y, z): boolean`, set only in multiplayer, which local writes
   (`setBlock`, `setBlockFlow`) consult. A refused write changes nothing and is not sent. In dev it logs once per path.
   `writeRemote` never consults it.

### 6.3 A denial (races only)

A denial happens only when a write was sent before the client knew about a kingdom (or by a stale write). The client
restores every denied cell that has **no newer pending write**, counting a write still waiting in `MpSync.touched`
(not yet sent) as newer. The restore:

- **Value:** the server's truth, which is the overlay value if the overlay has the cell. Otherwise it is the generated
  value. There is no per-cell generator, so the chunk is generated into a **scratch** chunk, never through
  `ensureChunk`, at about 27–51 ms per chunk, once per chunk per `deny`. This is done only for loaded chunks: an
  unloaded chunk rebuilds correctly from the seed plus the overlay. The generated value is **not** written into the
  overlay.
- **Path:** the remote-apply path (`applyRemoteOp`, with its lamp registry, primed TNT, relight, remesh and player
  lift), never `setBlock`.
- **Pending:** the entry is cleared.

On a denied **treasure** op, the client re-applies the §3.1 invariant from its current `KingdomStore`. It does not
simply set the count to 1.

The client does not end its own kingdom locally when the owner mines the center (U3). It waits for `kingdom-gone`, so
for one round trip a re-placement shows red. Other inventory effects of a denied op (a spent
block, a mined block) are accepted as they are, the same as the "two kids mine the same block" rule in
`docs/multiplayer.md`.

### 6.4 The red target

`FaceHighlight` gets a third colour, `HIGHLIGHT_DENIED`, a clear red. The loop shows it when any of these holds:

- the aimed cell is in a foreign kingdom;
- the cell a place would fill is in a foreign kingdom (holding a placeable block);
- the selected hotbar block is the treasure block and `treasureRefusal` is non-null for the place cell. This includes
  "its kingdom would overlap", which is what Julien asked for.

One outline serves both actions, so at a kingdom's edge it can be red while mining the aimed block (just outside) is
still allowed. This is accepted: the place would be refused, and the red tells the kid so.

### 6.5 The force field

`src/engine/render/kingdom-fields.ts` draws one mesh per kingdom whose box is within the render distance:

- A subdivided box (so it bends with planet worlds), spanning the box's cell bounds.
- Positioned through `RENDER_SPACE` every tick, so the seam and the wrap are right.
- The material is `MeshBasicMaterial`: transparent, `depthWrite: false`, `DoubleSide` (visible from inside and
  outside), `fog: false`.
- It uses the owner's colour at about 12 % opacity for others' kingdoms and about 5 % for your own (you live there,
  so it must not tint your whole view), with a faint grid of brighter lines one block apart (a "force field", not a
  fog), and a slow shimmer. The grid is a small texture, and the shimmer is an animated opacity. It stays a
  `MeshBasicMaterial`, because `planet-bend` patches built-in materials only (`planet-bend.ts:4-8`). A
  `ShaderMaterial` would not bend.
- `renderOrder` is about 5, and the shader is warmed on creation.
- It is not solid and does not affect lighting or the minimap's column colours.

### 6.6 The maps

- **Minimap** (multiplayer only): the kingdom's footprint is drawn as an outline in the owner's colour with a faint
  fill. *"Kingdom of {name}"* is written upright at its centre in small text, clipped to the round map. Kingdoms are
  drawn before players and above geotags.
- **M map:** the footprint rectangle (split at the seam) in the owner's colour, labelled *"Kingdom of {name}"*.
  **The label shows at every zoom (R7),** not only at scale ≥ 6 like geotag labels, except that a label that would
  overlap one already drawn is skipped. It is drawn under the player markers. Two kids with the same skin get the
  same colour (accepted).

## 7. Bots

- **SDK** (`packages/minicraft-bot`):
  - It reads `welcome.kingdoms`, `kingdom` and `kingdom-gone` into the same `KingdomStore`.
  - It skips cells in any kingdom in `place`, `break`, `breakMany`, `placeMany`, `mine` and `revert`, beside
    `insideKid`. A bot never owns a kingdom.
  - `placeable` refuses 1009.
  - On `deny` it restores its `BotWorld` copy and drops only the denied journal entries (that `cid`), not every entry
    for those cells.
  - It exposes `kingdoms()` / `inKingdom(x, y, z)`.
- **Build engine** (`bots/src/build`): kingdom boxes count as protected builds, so planners never plan within
  `KID_BUILD_GAP` of one, and ops inside one are `'skip'`. If there is no single hook for this, the SDK guard alone is
  acceptable, and the remaining gap is written in `docs/kingdoms.md`.

## 8. Docs

- A new `docs/kingdoms.md` holding the player rules, the server rules, the wire messages, and the rollout.
- `docs/protocol.md` (rows), `docs/multiplayer.md` (a Kingdoms paragraph), and `docs/map.md` (the bullet).
- The bot builder's guide gets a line, and the README feature list gets an entry.
- `server/README.md` gets the **rollout** of §5: site first, live bots restarted on the new code, then one server
  restart with the new binary and `MC_MIN_CLIENT=3`. **Nothing is deployed by this work.**

## 9. Tests (each one must be able to go red)

- **Go hub:** each test must fail if the filter is removed. Frame order is checked on *another* player's
  connection, and `deny` is checked to reach only the sender.
  - A foreign op is denied and not broadcast, while the rest of the batch is.
  - Create, and the `kingdom` frame comes before the `edit`.
  - A second treasure from the same player is denied.
  - A bot's treasure is denied.
  - Overlap is denied: an interior overlap, a seam overlap and a y-clamped overlap.
  - Touching boxes are accepted.
  - The owner mines the center: `kingdom-gone`, after which others may edit.
  - A 1009 write onto your own center is an accepted no-op.
  - A bot with the owner's name is denied.
  - An all-denied batch does not move `seq`.
  - Flush and reload: a kingdom survives, a deleted kingdom stays deleted, a move within one flush window saves the new
    row, the drop on load, and `DeleteWorld`.
  - `welcome.kingdoms`.
- **Shared vectors** for `kingdomBox` and the overlap test, read by both Go and TS. Each side asserts that the count is
  above zero. They include seam boxes, the y and z clamps, and boxes touching across the seam.
- **TS unit:**
  - `KingdomStore`;
  - the place/mine/ignite refusals (no count spent);
  - the owner mines their treasure with a tier-6 pickaxe: count 1, the cell is air;
  - the area-write and blast filter: a treasure survives the owner's TNT and a foreign TNT, and is not in
    `onBlocksRemoved`; Lake TNT filters its crater;
  - the liquid rule, run through `LiquidScheduler.tick` on a real `World` (not a predicate alone): no inflow from
    outside, outflow allowed, the drain does not stall, the reaction is all-or-nothing, no cell stays awake forever;
  - the `editGuard` backstop, including that `onLocalWrite` is not called;
  - the grant invariant, where `main.ts` applies it (after the stash override): new player, owner reconnect, denied
    treasure, stale write, old server;
  - deny restore (overlay value, generated value, a newer pending write kept, an unsent write in `touched` kept);
  - the spawn move and "Leave this kingdom" target;
  - the highlight colour;
  - the minimap and M map label models.
- **e2e:** a new scenario E18 in `scripts/mp-e2e.ts`, with two browsers on a local `mcserver`:
  - A places the treasure, and B's state shows the kingdom.
  - B cannot mine a block inside it: the block is unchanged in both worlds after B holds the mouse for the mine time.
    A **positive control** runs the same procedure one cell outside the box and must remove that block.
  - A raw edit inside the box, sent from B's page through `page.evaluate`, gets a `deny`, and B's cell is restored.
  - B cannot place inside it.
  - B's red highlight shows inside it.
  - B's attempt to place its own treasure so that the boxes overlap is refused.
  - A mines its treasure **with a tier ≥ 3 pickaxe** (count back to 1), after which B can mine inside it.
  - It ends with a screenshot of the force field and the map label.
- `cd server && go test -race ./...`, `npx vitest run`, `npm run build`, and the e2e all pass.

## 10. Rulings made without Julien (R#), with their cost

| # | Ruling | Why | Cost if wrong |
|---|---|---|---|
| R1 | Multiplayer only, no treasure in solo | "other player or bot", minimap: a shared-world feature; lean scope | Later: a solo store + a save field |
| R2 | Gold block + a crown icon, glows (10) | Must read as special, be findable, and be license-clean | A texture row |
| R3 | Treasure is immune to TNT and area tools | Otherwise the owner's own TNT would end the kingdom by accident | One filter line |
| R4 | The box is clamped at y/z world limits, not refused | A kid placing near bedrock or the world edge should still get a kingdom | The box shape |
| R5 | Liquids cannot flow into a kingdom from outside | Otherwise a friend floods a castle, which is "placing blocks inside" in effect | The scheduler rule |
| R6 | `MC_MIN_CLIENT` → 3 at rollout | An old client would keep editing and being corrected | A forced reload for stale tabs |
| R7 | Map labels at every zoom | The kingdom name is the point of the map feature | A zoom threshold |
| R8 | The owner's colour comes from their skin at placement | Matches the player list and the avatars | Stored per kingdom |
| R9 | Toasts: the first-time hint and "You made the Kingdom of …"; the grant also puts it on the hotbar | The treasure is hidden in the inventory, so a 7-year-old needs a hint | Two strings |
| R10 | No spawn inside a foreign kingdom; Esc "Leave this kingdom" | An owner could wall a friend in, the first stuck state with no way out | A button and a spawn rule |
| R11 | A kingdom may be placed over a friend's house | The server records no author per cell; the defence is to claim your own house first | An author column on `cells` |
| R12 | The name is the identity (no auth) | The server's existing model | — |

## 11. Gate 1 (2026-10-08): what changed

One reviewer (senior-spec-reviewer) covered all four lenses against the code.

| Finding | What it said | Resolution |
|---|---|---|
| B1 | An owner holding a copper or better pickaxe could not mine their own treasure | Accepted (§3) |
| B2 | A kid could be trapped inside a kingdom | Resolved by R10 |
| B3 | A kingdom can capture a friend's house | Accepted as a risk (R11) and documented |
| B4 | A refused treasure op could give the owner a phantom second treasure | Accepted: an own-center write is a no-op, and the invariant is re-applied |
| N1 | The rollout order left a window for stale tabs | Accepted |
| N2 | The name key differs between JS and Go | Accepted: `welcome.youKey` |
| N3 | A bot with the owner's name could edit | Accepted: bots are denied |
| N4 | Storage: the move, the orphan cell, `DeleteWorld` | Accepted |
| N5 | The liquid rule as written | Accepted (§6.2.5) |
| N6 | Restoring a denied cell | Accepted (§6.3) |
| N7 | The treasure belongs on the hotbar | Accepted |
| N8 | The red target at a kingdom's edge | Kept a single outline, documented |
| N9 | The force field | A fainter field for the owner; it stays a `MeshBasicMaterial` |
| N10 | The bot SDK | Accepted |
| N11 | Map labels | The overlap skip is accepted; the same-colour case is accepted as is |
| N12 | Identity | R12 |
| N13 | The world height | Accepted |
| U1–U9 | Open questions | Each is decided inline |
| Tests | Instrument gaps | Every gap was added to §9 |
