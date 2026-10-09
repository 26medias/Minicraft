# Kingdoms (treasure block) — design

Date: 2026-10-08. Branch `kingdoms` (worktree `.claude/worktrees/kingdoms`, cut from `staging` fbe1656).
Status: spec, light Anvil (Julien is AFK and asked for autonomous work; the rulings he did not make are marked **R#**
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
- **It is immune to every area effect (R3):** TNT and the blast toys never remove it, never chain-light anything
  through it, and the multi-block pickaxes skip it. Only a single-block mine by its owner removes it.
- `npm run gen-server-catalog` regenerates the server's `CatalogMax` and also emits `TreasureID` (1009), so the Go
  constant can never drift from the TS row. A test asserts that they are equal.

### 3.1 How many a player has (the grant)

The invariant is checked **when the player joins a world** (after the snapshot and kingdoms are received, and after
`resolvePlayerExtras`): `inventory.treasure_block = (this player owns a kingdom in this world) ? 0 : 1`. It is
enforced in both directions:

- A new player gets one.
- A player who placed theirs and then reconnected before their extras were flushed does not get a second one.
- A player whose treasure placement was refused by a race gets theirs back (§6.3).

Mining your own treasure block gives +1 through the normal mining path, so the count goes back to 1. The count is
also clamped to at most 1 wherever the inventory is loaded.

- **First-time hint:** at join, when the count is 1 and the player owns no kingdom, a toast in the player's colour
  says *"You have a Treasure Block! Place it to make your kingdom."* It shows once per session. When the player's own
  kingdom is created, a toast says *"You made the Kingdom of {name}!"*.
- Bots never have one. `BotClient.placeable` refuses id 1009, and the server refuses it from a bot (§5).

## 4. The kingdom

### 4.1 Shape

`kingdomBox(cx, cy, cz)` is the cube of radius **15** around the treasure cell (31 cells on each side). It is clamped
to the world on y (0…255) and z (0…511) **(R4: clamped, not refused)**. It wraps on x, so a kingdom near the seam is a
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

- **Who may change a cell:** a cell inside kingdom K may be changed only by K's owner. This applies to every change:
  placing, mining, TNT, blast toys, area tools, buckets, the liquid simulation, sponges, ignition, and bots.
- **Placing a treasure block** at cell c by player P succeeds only when all of these hold:
  - P is not a bot;
  - P owns no kingdom in this world;
  - c is outside every other player's kingdom;
  - `kingdomBox(c)` overlaps no existing kingdom.

  Touching is allowed: boxes that share a face but no cell are fine.
- **Removing it:** when the treasure cell is changed to anything else (only the owner can do this), the kingdom
  ends at once.
- **Liquids (R5):** a liquid never flows from a cell outside a kingdom into a cell inside it, on any client. Inside a
  kingdom, only the owner's client simulates liquid. The force field is a wall to water and lava coming from outside;
  liquid may flow out.
- Walking, flying and standing are never restricted. The force field is not solid.

## 5. Server (`server/`)

- **Storage:** a new `kingdoms` table, `(wid, owner)` primary key, holding `name, skin, x, y, z, created`. It is
  created with `CREATE TABLE IF NOT EXISTS`, so no migration is needed. Kingdom upserts and deletes are written in the
  **same 1 s flush transaction as the cells**, so a treasure cell and its kingdom row are always saved together.
- **Load:** kingdoms load with the world. A kingdom whose treasure cell is not id 1009 in `cells` is dropped (and the
  drop is logged). This self-heals any inconsistency.
- **Edit filter (per op, not per batch):** in `World.edit`, after `ValidateOps`, each op in order goes through the
  rules of §4.3, using the kingdom set as it stands after the earlier ops of the same batch:
  - An op on a cell in someone else's kingdom is **denied**.
  - An op that places 1009 creates the kingdom if §4.3 allows it, and is denied otherwise.
  - An op that rewrites a center cell (by its owner) to anything but 1009 ends that kingdom.
  - Everything else is accepted.

  Accepted ops are written, sequenced and broadcast exactly as today, with one `seq` per batch. If every op of a batch
  is denied, nothing is broadcast and `seq` does not move. A denial never closes the connection.
- **New messages down** (additive):
  - `welcome.kingdoms: Kingdom[]` (always sent, and ignored by old clients).
  - `kingdom {k}` on create.
  - `kingdom-gone {owner}` on end.
  - `deny {cid, cells: [[x,y,z], …]}`, sent only to the sender, listing the denied ops' cells.

  `kingdom` and `kingdom-gone` are broadcast **before** the `edit` broadcast of the same batch, so every client
  learns about the kingdom before it sees the treasure cell. No new message goes up: a kingdom is created by placing
  the block.
- **Versioning:** `CLIENT_VERSION` 2 → **3**. The rollout raises `MC_MIN_CLIENT` to 3 with the site (R6), because a
  client that does not know about kingdoms would keep breaking blocks it then has to be corrected on. `proto` stays at
  1 (the change is additive).
- `docs/protocol.md` gets the rows. Every protocol checklist item applies: `wireRoots`, goldens, `wire-fields.ts`, and
  the docs test.

## 6. Client

### 6.1 State

`src/net/kingdoms.ts` holds `KingdomStore`. It is filled from `welcome.kingdoms`, `kingdom` and `kingdom-gone`, and
cleared on disconnect. It exposes:

- `at(x, y, z)`: the kingdom containing the cell, or null.
- `mayEdit(x, y, z)`: true when the cell is in no kingdom, or in the local player's own.
- `mine()`: the local player's kingdom.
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
   `removableCells`): cells in a foreign kingdom are skipped, and treasure cells are always skipped.
5. **Liquids** (`liquid-scheduler.ts`: spread/fall/commit writes, sponge drain, lava→obsidian): the §4.3 liquid rule.
   This covers both "never write a cell in a foreign kingdom" and "never flow from outside a kingdom into it".
6. **Backstop:** `World` gets an optional `editGuard(x, y, z): boolean`, set only in multiplayer, which local writes
   (`setBlock`, `setBlockFlow`) consult. A refused write changes nothing and is not sent. In dev it logs once per path.
   `writeRemote` never consults it.

### 6.3 A denial (races only)

A denial happens only when a write was sent before the client knew about a kingdom. The client then restores every
denied cell that has **no newer pending write** to the server's truth: the overlay value if the overlay has the cell,
otherwise the generated value for that cell (generated from the seed when needed). The cell's pending entry is
cleared. A denied **treasure** op restores the count to 1 (§3.1). Other inventory effects of a denied op (a spent
block, a mined block) are accepted as they are, the same as the "two kids mine the same block" rule in
`docs/multiplayer.md`.

### 6.4 The red target

`FaceHighlight` gets a third colour, `HIGHLIGHT_DENIED`, a clear red. The loop shows it when any of these holds:

- the aimed cell is in a foreign kingdom;
- the cell a place would fill is in a foreign kingdom;
- the selected hotbar block is the treasure block and `treasureRefusal` is non-null for the place cell. This includes
  "its kingdom would overlap", which is what Julien asked for.

### 6.5 The force field

`src/engine/render/kingdom-fields.ts` draws one mesh per kingdom whose box is within the render distance:

- A subdivided box (so it bends with planet worlds), spanning the box's cell bounds.
- Positioned through `RENDER_SPACE` every tick, so the seam and the wrap are right.
- The material is `MeshBasicMaterial`: transparent, `depthWrite: false`, `DoubleSide` (visible from inside and
  outside), `fog: false`.
- It uses the owner's colour at about 12 % opacity, with a faint grid of brighter lines one block apart (a "force
  field", not a fog), and a slow shimmer.
- `renderOrder` is about 5, and the shader is warmed on creation.
- It is not solid and does not affect lighting or the minimap's column colours.

### 6.6 The maps

- **Minimap** (multiplayer only): the kingdom's footprint is drawn as an outline in the owner's colour with a faint
  fill. *"Kingdom of {name}"* is written upright at its centre in small text, clipped to the round map. Kingdoms are
  drawn before players and above geotags.
- **M map:** the footprint rectangle (split at the seam) in the owner's colour, labelled *"Kingdom of {name}"*.
  **The label shows at every zoom (R7),** not only at scale ≥ 6 like geotag labels. It is drawn under the player
  markers.

## 7. Bots

- **SDK** (`packages/minicraft-bot`):
  - It reads `welcome.kingdoms`, `kingdom` and `kingdom-gone` into the same `KingdomStore`.
  - It skips cells in any kingdom in `place`, `break`, `breakMany`, `placeMany` and `mine`, beside `insideKid`. A bot
    never owns a kingdom.
  - `placeable` refuses 1009.
  - On `deny` it restores its `BotWorld` copy and drops the journal entries for those cells.
  - It exposes `kingdoms()` / `inKingdom(x, y, z)`.
- **Build engine** (`bots/src/build`): kingdom boxes count as protected builds, so planners never plan within
  `KID_BUILD_GAP` of one, and ops inside one are `'skip'`. If there is no single hook for this, the SDK guard alone is
  acceptable, and the remaining gap is written in `docs/kingdoms.md`.

## 8. Docs

- A new `docs/kingdoms.md` holding the player rules, the server rules, the wire messages, and the rollout.
- `docs/protocol.md` (rows), `docs/multiplayer.md` (a Kingdoms paragraph), and `docs/map.md` (the bullet).
- The bot builder's guide gets a line, and the README feature list gets an entry.
- `server/README.md` gets the **rollout**: build and restart the server first (new `CatalogMax`, the kingdoms table),
  then deploy the site, then set `MC_MIN_CLIENT=3`. **Nothing is deployed by this work.**

## 9. Tests (each one must be able to go red)

- **Go hub:** each test must fail if the filter is removed.
  - A foreign op is denied and not broadcast, while the rest of the batch is.
  - Create, and the `kingdom` frame comes before the `edit`.
  - A second treasure from the same player is denied.
  - A bot's treasure is denied.
  - Overlap is denied: an interior overlap, a seam overlap and a y-clamped overlap.
  - Touching boxes are accepted.
  - The owner mines the center: `kingdom-gone`, after which others may edit.
  - An all-denied batch does not move `seq`.
  - Flush, reload and the drop on load.
  - `welcome.kingdoms`.
- **Shared vectors** for `kingdomBox` and the overlap test, read by both Go and TS.
- **TS unit:**
  - `KingdomStore`;
  - the place/mine/ignite refusals (no count spent);
  - the area-write and blast filter (a treasure survives TNT);
  - the liquid rule: no inflow from outside, and outflow allowed;
  - the `editGuard` backstop;
  - the grant invariant (all three cases);
  - deny restore (overlay value, generated value, a newer pending write kept);
  - the highlight colour;
  - the minimap and M map label models.
- **e2e:** a new scenario E18 in `scripts/mp-e2e.ts`, with two browsers on a local `mcserver`:
  - A places the treasure, and B's state shows the kingdom.
  - B cannot mine a block inside it: the block is unchanged in both worlds after B holds the mouse for the mine time.
  - B cannot place inside it.
  - B's red highlight shows inside it.
  - B's attempt to place its own treasure so that the boxes overlap is refused.
  - A mines its treasure (count back to 1), after which B can mine inside it.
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
| R9 | Toasts: the first-time hint and "You made the Kingdom of …" | The treasure is hidden in the inventory, so a 7-year-old needs a hint | Two strings |
