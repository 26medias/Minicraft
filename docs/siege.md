# Treasure Siege

Treasure Siege is an optional pack for single-player worlds. Monsters walk to the child's Treasure Block. He researches and crafts defences that pop them.
It ships in the production bundle and is **off by default in every world**. A world that never switches it on plays as it did before.

Design: `docs/superpowers/specs/2026-10-10-siege-mod-design.md` (spec B; section numbers below are its). Plan: `docs/superpowers/plans/2026-10-10-siege-mod.md`.
The pack format, the Mod API and the hosts are in `docs/mods.md`. The pack's files are in `mods/siege/README.md`.

Mobs exist only here. The non-goals of the project (no mobs, no combat, no health) stay true for the rest of the game.
Multiplayer has no siege: every pack is off in a multiplayer world (spec C is a later project).

## What the child sees

1. Esc, then **Treasure Siege**: the switch. Switching it on gives one Treasure Block (on the bar, or in the bag with a hint). He puts it down where his base is.
2. In the Craft screen two tabs appear: Research and Defence. **Shooters** is the first research (8 iron ore, 24 stone). The toast names what he learned.
3. He crafts a Berry Turret (the Defence tab lists it first). The first defence craft says "Waves are coming! Put your <block> next to your treasure."
4. A horn, a tall purple beam where the gate is, and "A wave is coming!" in big letters. The M map shows the Gate and the Treasure.
5. Zombies walk out of the gate. His defences pop them into smoke; they drop bones (and later string). A won wave says so, fills the defences again, and starts a new countdown.
6. A wave that mines the treasure for 10 s makes it fall: the block comes back to his bar (or bag). He puts it down again.

| Defence | How it works |
|---|---|
| Pebble Shooter | fixed aim, **150 degree** cone each side of its facing (R turns it), range 12 |
| Berry Turret | aims itself, range 10, no line needed |
| Pop Mine | a ground mob on top of it or beside it: blast radius 2.5, once (a won wave arms it again) |
| Arc Cannon | aims itself, lobbed, splash 2, range 16 (research Cannons) |
| Big Berry Turret | stronger auto turret (research Big Berries) |

Mobs: Zombie (walker), Runner (fast walker, from research level 2), Crawler (climber, from level 2). Research: Shooters (1), Cannons (2, needs bone), Big Berries (3, needs string).

## The rules that matter (spec B)

- **The first waves cannot hurt the base** (B9). The treasure "falls" (sound, puff, the block returns), but no block is removed, unless it is wave 3 or later **and** he has won a wave.
  Then the blast is a radius-3 **hemisphere** (the treasure's level and above, so the ground stays flat). It keeps every defence block and the block directly under each of them.
  The first won wave warns: "Big waves can break blocks near your treasure." A soft fall just before a hard one says "Next time it can break blocks near it."
  `blastBreaksFromWave: 1` and `blastNeedsWin: false` bring back the original dynamite.
- **Distance** (B4): a wave starts only while he is within 50 blocks of the treasure (horizontal). A running wave holds while he is farther than 50 and resumes within 40.
- **A wave is dropped when the game closes** (B6): mobs are not saved; a reload keeps `armed` and turns the rest into `idle` with a halved first countdown.
  A Quit (leaving the world) keeps the saved state, so this rule runs after a Quit too. Switching the pack off, a crash, a lost wave, and the treasure being mined or moved all write `off`. Only a Quit keeps the state.
- **Caps** (B8): 20 live mobs, 3 gates, 260 drawn boxes. **Mobs never hurt, block or collide with players** (B7).
- **Idle play writes nothing**: the director saves only at state changes. Persisted records carry `v: 1` and are frozen at release (B12): storage keys `director`, `ammo`, `tuning`, the research ids.
- A sealed box round the treasure beats every walker wave (stuck mobs are removed and drop nothing). That is accepted.

## Tuning

Every number is in `mods/siege/tuning.ts`. The pack's storage key `tuning` (in the world's meta record at `mods.storage.siege.tuning`) overrides them.
`resolveTuning` validates each value and clamps it to a range (`TUNING_RANGES`), so a bad value falls back or is clamped. It is read when the pack starts.
The main groups: `director` (countdowns `armedMs`, `idleMs`, `warnMs`; wave size terms; gate distance; `nearDistance`/`resumeDistance`; `attackMs`; `blastBreaksFromWave`, `blastNeedsWin`, `blastRadius`),
`ai` (stuck and fall rules), `nav` (search pool and cap), `combat`, `mobs.<name>` (hp, speed, fromLevel, weight) and `defences.<block>` (range, cone, damage, rate, ammo).
The end-to-end test shortens the timers this way (`scripts/siege-e2e.ts`).

## Checks

| Command | What it proves |
|---|---|
| `npm test` | three projects: root (test pack on; the siege rules, sim and unit tests), nopack (shipped list aliased away; the **unchanged** golden), shipped (flag off, siege compiled in, off in the world: equals the golden for the core) |
| `npm run e2e:siege` | first the pack-off checks on a new world (no `mods` key in the save, no `research` or `treasure` in the player, no pack item on the bar or in the bag, Craft tabs exactly pickaxes, boom and toys, no page error); then three runs in a muted headless browser: a win with a Berry Turret, a soft fall with no defence placed, a hard fall on a hut after a won wave. Needs `MODS_E2E_SCRATCH=<dir>`. It rebuilds the atlas first |
| `npm run e2e:mods` | the mod system and the Mod API v2 verbs on the real renderer |
| `npm run perf:bench -- --phases wave --gl auto` | draw calls and p95 with 20 mobs, 3 gates and effects (run it headless: `env -u DISPLAY xvfb-run -a -s "-screen 0 1920x1080x24" ...`) |
| `npm run capture:golden` | re-captures `nopack.golden.json`. Only if a core change needs it; it sets `MC_NO_SHIPPED=1` and refuses otherwise |

## Release (spec §10.5; nothing here is done by the code)

`mobs` branched from `staging` at ff27317. That commit is the kingdoms merge, which is **already deployed**. Geotags and roads (068e7f7) are ancestors of `staging`.
`git diff staging mobs -- server bots` is empty. So **a merge ships spec A (the mod system) and spec B (the siege) only**: there is no server step and no bot step.
CatalogMax stays 1009, there is no wire change, no `CLIENT_VERSION` or `MC_MIN_CLIENT` change, and packs are off in multiplayer.
The rules that come from the siege are the API rule (step 2) and the atlas rule (step 4).

The siege's own steps:

1. Merge to staging. Before the merge run `npx tsx scripts/check-mod-ids.ts --base <last deployed commit or tag>` (after the merge `--base staging` is vacuous; for the first release nothing has shipped ids, so it is a no-op).
   Then `npm run build-atlas`, `npm test`, `npm run test:bot`, `npm run bots:test`.
2. **API first**: `./deploy.sh`, then `./deploy.sh --verify` (it must print `modsField 1`). Run `./deploy.sh` from the checkout of the commit you ship (a clean worktree of that commit):
   it deploys `--source=api` from the current directory, so a stale checkout deploys a stale API. (An agent does not run it.)
   **Do not skip this step.** The old API schema refuses a save that has `mods` ("Unrecognized key(s)"), so the cloud saves of any world that has the siege on would fail.
3. Site: build in a clean worktree as in `server/README.md` "Kingdoms rollout" step 1. The build runs `check-dist --site-only` by itself (the postbuild step).
   For the full check run `npm run build:bot` first, then `./node_modules/.bin/tsx scripts/check-dist.ts` (without `npm run build:bot` it fails closed: "packages/minicraft-bot/dist: does not exist").
   It checks that the siege tiles are in `atlas.json` and that the label "Treasure Siege" is in the entry bundle (the script that `index.html` loads and its static imports; a worker, a lazy chunk, an HTML comment or a source map does not count).
4. Upload the assets, **then `atlas.png` and `atlas.json`** (no-cache), **then `index.html`**; **purge `/minicraft/` at once after `index.html`**.
   **The new bundle needs the new atlas even in a world with the siege off**: `buildUvTable` throws "Atlas missing tile siege_..." for the tile of every shipped pack, and the atlas files have fixed names.
   An old bundle with the new atlas works: tiles are looked up by name.
   **The skew window** runs from the atlas upload to the end of the purge. An edge that still holds the old `atlas.json` can serve it under the new `index.html`; then every world fails to start until the purge reaches that edge (a reload then works).
   So do not wait between the `index.html` upload and the purge.
   This window is an open risk for Julien to accept or remove. Today the procedure above (atlas first, purge at once after `index.html`) is the whole mitigation. A placeholder tile for packs that are off, or a hash in the atlas file name, would remove it; neither is built.
5. Verify: `curl .../atlas.json | grep -c '"siege_pebble_shooter_front"'` prints 1 (the unquoted word also matches the `_empty` key and prints 2).
6. The siege is OFF by default; "Treasure Siege" appears in the Esc menu of every solo world.

### Rollback

Rollback keeps the terrain and the research. It does **not** keep the pack items. No code protects the counts. Julien has not yet decided whether this loss is acceptable (open question).

1. Put the previous `index.html` back **first**, then purge `/minicraft/`. The new atlas may stay: the old bundle reads tiles by name.
   **Never put an old atlas back under the new `index.html`**: the new bundle throws "Atlas missing tile" at start and every world fails (siege on or off).
2. The API needs no rollback: `modsField` is additive.

What an old build does with a world that had the siege on:

- Its `mods` record stays in the save. The old build ignores it. The **research** and the **treasure** (`player.research`, `player.treasure`) survive **in the cloud copy only**: the API keeps a field the old build does not send (see the localStorage point below).
- The **counts of bone, string and every pack item are NOT kept.** The old build does not know their ids. It strips them from the inventory and from the hotbar when it loads a world,
  and its next save writes the stripped copy to **both stores** (localStorage and the cloud). They do not come back after a roll-forward.
- **The localStorage copy loses the siege data on its next save.** The old build writes a fixed payload, so it drops the `mods` record (the siege state and its storage), the research and the treasure pointer from the localStorage copy.
  Only the **cloud copy** keeps them: the new build fills them back in from the cloud copy when it loads the world. A world that has **no cloud copy** loses them for good.
  Such a world can then be given a second treasure.
- The pop mines and shooters that stand in the world turn invisible and walk-through (their block ids are unknown to the old build). The ids stay in the chunks.
- A treasure that stands in a solo world can be mined in the old build. The cell becomes air, and `player.treasure` still points at that cell until the new build runs again.

The kill switch has the **same loss**. To stop the siege for everyone without a rollback, remove `siege` from `SHIPPED_ALL` in `src/mods/shipped.ts`:
worlds that listed it in `mods.enabled` start nothing for it, but a build without the pack does not know its items either, so bone, string and the pack items are stripped in the same way.

## Known costs

- **The three workers carry the siege rules.** `chunk.worker`, `map.worker` and `world-map.worker` import the pack tables, so each grew by about half; the main bundle grew by 12 %.
  A world with the siege off downloads and parses this code too. Measured against `staging` (build output):

  | File | staging | `mobs` | growth |
  |---|---|---|---|
  | `chunk.worker` | 99.8 KB | 153 KB | +53 % |
  | `map.worker` | 115 KB | 169 KB | +46 % |
  | `world-map.worker` | 96.7 KB | 150 KB | +55 % |
  | main bundle (`index-*.js`) | 949 KB | 1059 KB | +12 % |

  No behaviour changes. A later idea: make the workers import only the core block tables, not the whole pack registry. Not done in this release.

## Known gaps

- **A treasure that no walker can reach** (for example on an island, in a sealed room, or on a pillar with no path) gives a silent free win, or no mobs at all. The playtest suggested a toast, "No monster can reach your treasure." It is not built.

## Known limits

- Balance needs Noah: the first values are in `tuning.ts`. Questions for Julien (spec §11): should he lose blocks at all on his first loss, should broken blocks come back as items, is the treasure usually inside his main house?
- Weak tablets may need a smaller search pool (`nav.pool`).
- Mobs vanish on reload; ammo refills on reload; a reload restarts the between-waves countdown (halved once).
- Not in this release: the Mole, the Bat, the Sky Cannon, research tiers 4 and 5, and multiplayer (spec B.2 and C).
