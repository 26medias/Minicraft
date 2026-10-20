# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Vision

Minicraft is a **deliberately minimal** Minecraft-style voxel sandbox for a 7-year-old. The whole point is what it *doesn't* do. Before adding anything, check it against the non-goals below.

**Core loop:** mine blocks, place blocks. That's it.

**Hard non-goals** (do not add, do not suggest adding unless asked):
- Player combat, health, hunger, damage to players
- Accounts, public servers, matchmaking, text chat (voice between the players of a private world exists: `docs/voice.md`)
- Survival mechanics (day/night gameplay, weather effects, hunger)
- Redstone, command blocks, automation, farming, except mod defence blocks (blocks that a pack's rules run, such as a shooter)
- Mod loading by players, custom resource packs

**Mobs exist only as the Treasure Siege mod.** Treasure Siege exists in solo (specs A and B, released from the local tag `siege-ab-21bdf8f`) and in private
multiplayer worlds (spec C: built on branch `mobs`, **not released**; only Julien merges and deploys it). It ships in the bundle and is on for every player in every world: there is no switch, no Esc entry and no Parents panel (Julien, 2026-10-12; the shipped list `src/mods/shipped.ts` is the one place to enable, disable or upgrade a mod). Overview and release steps: `docs/siege.md`; the mod system: `docs/mods.md`. Mobs never hurt players; players cannot hit them; only defence blocks do.
Mods are folders in the repo (`mods/`), built into the site. The siege's research tree is the one progression system for mobs and defences. Do not add other mobs, combat or progression outside the Treasure Siege pack.
One core exception, asked for by Julien (2026-10-12): the Build tab of the Craft screen holds research for the placing shapes (T and R keys, `docs/crafting.md`). It only changes how many blocks one right click places. Research is a core mechanic (`src/data/research.data.ts`); it works with no pack and in multiplayer.

**Earn every block** (asked for by Julien, 2026-10-18; spec `docs/superpowers/specs/2026-10-18-earn-every-block-design.md`; the rule is built and on in the code since 2026-10-19 (`EARN_ALL = true`, release R1; it reaches the kid when Julien deploys the site. The counters, stickers and Block Book of R2 are built but off (`EARN_R2 = false`) until the version bump. The generated art of R3 is built and ships with R1. See `docs/earn-blocks.md`): in a must-mine world every placeable block must be mined or crafted, and research cards unlock recipe families. Core research, stickers (achievements), quests and the Block Book are allowed for this and only for this. Guardrails: no streaks, no daily rewards, no timers, no leaderboards, no random loot, no currency, nothing that can be lost or missed. They exist only in earn worlds (must-mine worlds made with worldgen 3 or newer). Quests are suggestions with no failure. Rewards are cosmetic. Do not add other progression systems.

**Multiplayer exists as a private two-family feature** (Noah and a friend in the same world, on a server Julien starts by hand). It is not a platform: keep it that small. See `docs/multiplayer.md` (design and UX) and `docs/protocol.md` (the wire protocol).

When in doubt about scope, lean toward removing features, not adding them. See `README.md` for the full feature list and target UX.

## Repo State

The project is **implemented and deployed**. TypeScript + Vite + Three.js, with
vitest for tests. `npm run dev` serves it at `localhost:5173`; the built bundle
is hosted at `https://noah.leap-forward.ca/minicraft/`.

Layout: `src/engine/` (world, render, input), `src/game/` (loop, player,
liquids, TNT), `src/ui/`, `src/persistence/`, `src/data/` (`*.data.ts` are pure
data), `src/net/` (multiplayer client: protocol, snapshot codec, socket, sync).
`api/` holds the Cloud Function for cloud saves and deploys separately. `server/`
holds `mcserver`, the Go + SQLite multiplayer relay (runbook: `server/README.md`;
Go is at `~/.local/go/bin`). The multiplayer siege rules run in the Node mod host `mcmod-siege`
(`packages/minicraft-bot/src/`, built by `npm run build:modhost` into `dist-modhost/modhost.mjs`; runbook: `server/README.md`, "Treasure Siege in multiplayer").
`bots/` holds local TypeScript bots that join a
world as players (brain2 companion, builders, decorator, village, town, city, smartcity, mansion, roman, helper,
architect, foreman, landscaper; overview: `docs/bots.md`; runbook:
`bots/README.md`). `bots/panel/` is their local control panel
(http://127.0.0.1:7777, user unit `botpanel`). Building a bot? Read
`docs/bot-builders-guide.md` first; a bot that builds whole places starts at `bots/src/build/README.md`.

Per-subsystem docs live in `docs/`: `lighting.md`, `liquids.md`, `movement.md`, `worldgen.md`, `worldgen-from-seed.md` (rebuild reference), `performance.md`,
`persistence.md`, `inventory.md`, `crafting.md`, `playtime.md`, `play-log.md`, `multiplayer.md`, `protocol.md`, `bots.md`, `bot-builders-guide.md`, `voice.md`, `map.md`, `geotags.md`, `kingdoms.md`, `earn-blocks.md`, `siege.md`, `mods.md` (the mod system: packs, the Mod API, the hosts; the pack how-to is `mods/README.md`). `docs/specs.md` is the source of truth for the tech stack.

⚠ **The kid's real worlds live in the localStorage of
`https://noah.leap-forward.ca` and in `gs://minicraft-worlds`. Never point tests
at the production site.** Test at `localhost:5173`. `./deploy.sh` deploys the API
only — the website is deployed by hand.

⚠ **Never point tests at `minicraft-server.leap-forward.ca`.** The live multiplayer
server runs on Julien's desktop (systemd user units `minicraft-server` and
`minicraft-tunnel`, worlds in `~/minicraft-mp/mc.sqlite`); runbook in
`server/README.md`. Multiplayer tests start their own local `mcserver` on a temp
database. Never write the live multiplayer URL or token to `.env.local`: they are
passed to the production build only. Never stop the live server with SIGKILL.

⚠ **The mod host is a live unit too.** It is `mcmod-siege` (user unit, token in `~/minicraft-mp/mod-token`). Never name a new unit `minicraft-*`, never glob `minicraft-*`,
never stop the host with SIGKILL, and never read a token file in a test. The server steps of the multiplayer siege are one script, `server/scripts/siege-mp-rollout.sh`
(`--live` is for Julien only; tests use stubs). `CLIENT_VERSION` is 4 and `MC_MIN_CLIENT` stays 3.

⚠ `bots/` holds local bots (never deployed); the live token for bots is
`bots/.env.live` or `~/minicraft-mp/token` (read by the bot at runtime for
`--target live` only; tests and agents never read it), never `.env.local`.
Live bots run as systemd user units `mcbot-<name>`: ⚠ never stop, restart or
list them with a `minicraft-*` glob — it also matches `minicraft-server` and
`minicraft-tunnel`, the live server.

## Assets

Block textures in `src/assets/blocks/` (and the crack stages) are CC BY-SA 4.0 adaptations of Pixel Perfection CE, REFI, Bauniclonia and Mineclonia; see `CREDITS.md`, `src/assets/blocks/LICENSE.md` and `SOURCES.json`. They are written by `npm run import-textures` from `src/data/texture-sources.data.ts` (one row per file, packs pinned by commit). Never hand-edit a PNG there and never add Mojang art: swap a tile by editing its row and re-running the import (`npm run import-textures -- --sheet <name>` shows candidates). `npm run audit-textures` (needs the local Minecraft jar) is the pre-merge provenance check.

Player skins in `src/assets/skins/` and the menu art in `src/assets/menu/` are still not licensed for redistribution.

## Extensibility Expectations

The README commits to "easy to extend." In practice this means new work should:
- Treat the block catalog as data, not hardcoded enums — adding a block should be adding a row, not editing ten files.
- Keep crafting recipes as data too (crafting is a tab in the inventory screen; recipes are data in `src/data/recipes.data.ts`).
- Keep persistence behind a narrow interface so the Phase 1 (`localStorage`) → Phase 2 (remote API) swap is local.
- The block catalog is a hand-written base (`blocks.base.data.ts`, ids 0–19 frozen) plus a generated, committed catalog (`npm run gen-catalog`) with frozen ids; never renumber.
- Mod packs (`mods/<folder>/`, see `docs/mods.md`) add blocks as data too. Id ranges: core 0–1099, shipped packs 1100–64999, dev packs (the test pack, dev flag only) 65000–65099. Pack ids are written by `npm run gen-mod-ids`, append-only, never renumbered. The catalog max for the multiplayer server stays the highest core id (1009).

## Deployment Target

Final artifact is a **static bundle** hosted in a GCP Cloud Storage bucket behind Cloudflare. No server-side runtime in Phase 1. Keep this in mind when picking libraries or designing persistence — anything that requires a backend is Phase 2.
