# Kingdoms (the treasure block)

Multiplayer only. Each player has one **Treasure Block** (id 1009, `treasure_block`). Placing it claims a **kingdom**:
the 31 × 31 × 31 box around it, where only its owner may change blocks. The kingdom shows as a faint force field in the
owner's colour and as *"Kingdom of {name}"* on the minimap and the M map. Spec:
`docs/superpowers/specs/2026-10-08-kingdoms-design.md`; plan: `docs/superpowers/plans/2026-10-08-kingdoms.md`.

## For players

- **You have one.** The first time you join a world you get a Treasure Block, put on your hotbar, and a toast says
  *"You have a Treasure Block! Place it to make your kingdom."* (once per session). It cannot be crafted, and no cheat
  code gives one. It is a gold block with a red crown, and it glows, so you can find it again.
- **Place it** to make your kingdom: *"You made the Kingdom of {name}!"*. The count goes to 0.
- **Inside a friend's kingdom** you can walk, fly and stand, but you cannot mine, place, light TNT, pour water or
  lava in, or blow anything up. The target outline turns **red** and you hear the soft "nope".
- **Your target is red** when you hold your treasure where its kingdom would overlap a friend's. Kingdoms may touch,
  but not overlap.
- **Moving it:** mine your treasure block (with any pickaxe: a big pickaxe mines it alone, never the blocks around
  it). The kingdom ends at once and the count goes back to 1. Place it again somewhere else.
- **TNT and big pickaxes never remove a treasure block**, even yours: only a plain mine of the treasure itself does.
- **Stuck?** If a friend walls you in, press **Esc → Leave this kingdom**: you land just outside it, on solid ground.
  You never spawn inside a friend's kingdom either.
- **Single Player** has no kingdoms. It has a treasure block only when a mod pack that uses it is on: one per player, no zone (R1).

## The rulings (R1–R12)

- **R1** Kingdoms are multiplayer only. In solo nobody gets a treasure unless a pack with `usesTreasure` is on (mod system spec §8): then `player.treasure` (undefined = never granted, null = granted and not placed, a cell = placed) is granted once per world at load or at switch-on, the block can be placed anywhere (no box, no `KingdomStore`), and mining it back returns it. A world with no pack is unchanged: nothing is granted and 1009 stays refused. The solo rules live in `src/game/treasure-grant.ts` and the `GameLoop` hooks (`kingdomRefuses`, `placeBlock`, `replaceBlock`, `updateMining`, `loseTreasure`).
- **R2** Texture: the gold block tile with an original crown icon, glowing (light 10).
- **R3** The treasure is immune to TNT, the blast toys and area pickaxes; an aimed treasure is mined alone.
- **R4** The box is clamped at the world's floor, ceiling and z edges (not refused); it wraps east–west.
- **R5** Liquids never flow into a kingdom from outside (nor between two touching kingdoms); they may flow out.
- **R6** `MC_MIN_CLIENT` goes to 3 at rollout: an old client would ignore `deny` and drift.
- **R7** The M map labels every kingdom at every zoom (a label that would overlap another is skipped).
- **R8** The kingdom's colour is the owner's skin colour when placed (stored in the kingdom).
- **R9** Two toasts (the first-time hint, "You made the Kingdom of …"), and the grant puts the block on the hotbar.
- **R10** No spawn inside a foreign kingdom; Esc → "Leave this kingdom" gets a walled-in friend out.
- **R11** A kingdom may be placed over a friend's house: the server records no author per cell.
- **R12** The name is the identity: whoever joins as "Noah" owns Noah's kingdom (the server's no-auth model).

## Accepted risks

- **A kingdom over a friend's house** (R11). The defence is the game itself: put your treasure in your house first.
- **The name is the identity** (R12), as for geotags (`docs/geotags.md`): this is a private two-family server.
- **Liquid freezes while the owner is away.** A non-owner's client never simulates liquid inside a foreign kingdom,
  so water or lava there stays still until the owner comes back (or the kingdom ends, which wakes it).
- **Water pools on a kingdom's invisible wall.** Water poured or falling onto the top of a friend's kingdom cannot
  enter it, so it spreads sideways on the air there (up to 4 cells), as on a glass roof.
- **The same colour for the same skin.** Two kids with the same skin get kingdoms of the same colour.
- **One outline serves both actions.** At a kingdom's edge the target can be red (the place would land inside) while
  mining the aimed block, just outside, still works.
- **A denied place or mine keeps its inventory effect** (a spent block, a mined block), as in "two kids mine the same
  block" (`docs/multiplayer.md`). A denial only happens in a race.

## How many treasures (the grant)

`inventory.treasure_block = (you own a kingdom in this world) ? 0 : 1`, checked when you join (after the server's
extras and the reconnect stash) and again after every denied treasure op (`src/game/treasure-grant.ts`, applied in
`main.ts`). Ownership comes from the server (`welcome.youKey` against each kingdom's `owner`), never from the
inventory, so a reload right after placing (before the extras reach the server) does not give a second one. A
treasure op still in flight counts as owning. Against an old server (no `welcome.kingdoms`, or `catalogMax` below
1009) there is no grant and no kingdom UI.

## Server rules and messages

The server (`server/internal/hub/kingdoms.go`) filters every `edit` op, in order, against the kingdoms as they stand
after the earlier ops of the same batch:

- an op on a cell in someone else's kingdom is **denied**; so is any op from a bot inside any kingdom (even one named
  like the owner);
- 1009 written onto your own treasure cell is an accepted no-op;
- 1009 elsewhere creates your kingdom if you are not a bot, own none, the cell is in no other kingdom and the new box
  overlaps none (touching is fine); otherwise it is denied;
- changing your own treasure cell to anything else ends your kingdom;
- everything else is accepted.

Accepted ops are written, sequenced and broadcast as usual; an all-denied batch broadcasts nothing and does not move
`seq`. A denial never closes the connection. Kingdoms live in the `kingdoms` table, `(wid, owner)` key, written in the
same flush transaction as the cells; a kingdom whose treasure cell is not 1009 is dropped at load (and logged).

Messages (`docs/protocol.md`): `welcome.kingdoms` (always an array) and `welcome.youKey`; `kingdom {k}` on create and
`kingdom-gone {owner}` on end, both broadcast **before** the `edit` of the same batch, in op order; `deny {cid, cells}`
to the sender only. On a `deny` the client restores each denied cell it has not written since, to the overlay's value
or else the seed's (a scratch chunk, never written into the overlay), through the remote-apply path.

## The treasure falls (`mod-lose`, the Treasure Siege)

In a world that runs a mod, the **mod host** can make an owner's treasure fall (`docs/siege.md`). The host sends `mod-lose { rid, owner, cells, note? }`. The server accepts it only when:
the owner is a human online with a kingdom; there are at most 4,096 cells; every cell is inside the owner's 31³ box; no cell has y = 0 or holds bedrock; the cells include the treasure cell;
and at least 5 s have passed since the last accepted call for that owner (`rate`).

Then the server writes id 0 to every cell (`edit` frames of at most 2,000 ops, `by: 0`). It sends `kingdom-gone` before them (the same effect as the owner changing the treasure cell).
It sends the owner a `mod` frame with `["lo", note]`, and answers the host with `mod-ack`. **The old box stays reserved for its owner for 2 minutes while he is online.** Another player's treasure that overlaps
it is denied. The owner's own placement ends the reserve. The reserve is in memory only. R11 still holds: a hard fall may break a friend's blocks inside the box. The first multiplayer version has
blast radius 0 (`mp.blastRadius`), so a fall returns only the treasure.

The owner's browser handles `lo` at all times. It also puts the block back when it sees its own `kingdom-gone`, so a lost `lo` frame costs nothing.

## Client

- `src/net/kingdoms.ts`: `KingdomStore`, the one pure rule (`mayEdit`, `treasureRefusal`); the bot SDK uses it too.
- `src/game/loop.ts`, `place.ts`, `blast-shapes.ts`: hand, area and blast checks, the red target. `World.editGuard`
  is the backstop on every local write (`writeRemote` never asks it).
- `src/game/liquid-scheduler.ts`: the liquid rule (no inflow, a drain that does not stall, all-or-nothing reactions).
- `src/engine/render/kingdom-fields.ts`: the force fields; `src/ui/minimap.ts`, `world-map.ts`: the maps.
- `src/net/deny.ts`, `src/game/treasure-grant.ts`, `src/game/kingdom-exit.ts`: deny restore, the grant, the way out.

## Bots

- Bots never own a kingdom: `BotClient.placeable(1009)` is false, and the server denies a bot's treasure.
- The SDK reads the kingdoms into the same `KingdomStore` and refuses every edit inside one (`place`, `break`,
  `breakMany`, `placeMany`, `mine`, `revert`); `BotClient.kingdoms()` and `inKingdom(x, y, z)` expose them. On a
  `deny` it restores its world copy and drops only that batch's journal entries.
- The build engine treats kingdom boxes like Noah's builds: nothing is planned within `KID_BUILD_GAP` of one, and an op
  inside one is skipped. The CLI passes `kingdoms: () => client.kingdoms()` to `runBuildBot` (`TownOpts.kingdoms`).
  The planning avoid is column-based, so a kingdom keeps plans off its whole column (every height): conservative.

## Tests

- `cd server && go test ./internal/hub/ -run Kingdom`, `./internal/store/`, `./internal/proto/` (shared box vectors in
  `src/net/kingdom-box.vectors.json`).
- `npx vitest run src/net/kingdoms.test.ts src/game/kingdom-rules.test.ts src/game/liquid-scheduler.test.ts`, and the
  deny, grant, exit, field and map model tests next to their modules.
- `npm run e2e:mp`, scenario **E18**: two browsers; A places its treasure, B can neither mine nor place inside (with a
  positive control one cell outside), a raw write is denied and restored, B's overlapping treasure is refused, a quick
  rejoin keeps A at 0, and A mines it back with an iron pickaxe. Screenshots `e18-field.png` and `e18-map.png`.

## Rollout

See `server/README.md`, *Kingdoms rollout*: the site first (with the new atlas, then a Cloudflare purge), then the
live bots restarted on the new code, then one server restart with the new binary and `MC_MIN_CLIENT=3`. Nothing is
deployed by the branch itself.
