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
  The first won wave warns: "Be ready! Later, a big wave can break blocks near your treasure." A soft fall just before a hard one says "Next time it can break blocks near it."
  `blastBreaksFromWave: 1` and `blastNeedsWin: false` bring back the original dynamite.
- **Distance** (B4): a wave starts only while he is within 50 blocks of the treasure (horizontal). A running wave holds while he is farther than 50 and resumes within 40.
- **A wave is dropped when the game closes** (B6): mobs are not saved; a reload keeps `armed` and turns the rest into `idle` with a halved first countdown.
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
| `npm run e2e:siege` | three runs in a muted headless browser: a win with a Berry Turret, a soft fall with no defence placed, a hard fall on a hut after a won wave. Needs `MODS_E2E_SCRATCH=<dir>`. It rebuilds the atlas first |
| `npm run e2e:mods` | the mod system and the Mod API v2 verbs on the real renderer |
| `npm run perf:bench -- --phases wave --gl auto` | draw calls and p95 with 20 mobs, 3 gates and effects (run it headless: `env -u DISPLAY xvfb-run -a -s "-screen 0 1920x1080x24" ...`) |
| `npm run capture:golden` | re-captures `nopack.golden.json`. Only if a core change needs it; it sets `MC_NO_SHIPPED=1` and refuses otherwise |

## Release (spec §10.5; nothing here is done by the code)

`mobs` branched from staging and also carries spec A (the mod system), kingdoms, geotags and roads (none live). **Merging ships all of them**, and `server/README.md`
gives them **different orders**: geotags is server, bots, site; kingdoms is site, bots, server with `MC_MIN_CLIENT=3`; the roads bot is a local bot (see `docs/bots.md`).
**The combined order is Julien's decision.** The siege adds no step of its own to the server: CatalogMax stays 1009, there is no wire change, no `CLIENT_VERSION` or `MC_MIN_CLIENT` change,
and packs are off in multiplayer. The one rule that comes from the siege is the atlas rule (step 4).

The siege's own steps:

1. Merge to staging. Before the merge run `npx tsx scripts/check-mod-ids.ts --base <last deployed commit or tag>` (after the merge `--base staging` is vacuous; for the first release nothing has shipped ids, so it is a no-op).
   Then `npm run build-atlas`, `npm test`, `npm run test:bot`, `npm run bots:test`.
2. **API first**: `./deploy.sh`, then `./deploy.sh --verify` (it must print `modsField 1`).
3. Site: build in a clean worktree as in `server/README.md` "Kingdoms rollout" step 1; `npx tsx scripts/check-dist.ts` (it checks the siege tiles and label are in the bundle).
4. Upload the assets, **then `atlas.png` and `atlas.json`** (no-cache), **then `index.html`**; purge `/minicraft/`.
   (A new bundle with the old atlas crashes every world: "Atlas missing tile siege_...". An old bundle with the new atlas works: tiles are looked up by name.)
5. Verify: `curl .../atlas.json | grep -c '"siege_pebble_shooter_front"'` prints 1 (the unquoted word also matches the `_empty` key and prints 2).
6. The siege is OFF by default; "Treasure Siege" appears in the Esc menu of every solo world.

### Rollback

Rollback is safe for terrain and saves. Put the previous `index.html`, bundle and atlas back (atlas first or together with the bundle, never an old atlas under the new bundle), then purge `/minicraft/`.
A world that had the siege on keeps its `mods` record; an old build ignores it. In an old build the pop mines and shooters turn invisible and walk-through (their ids are unknown to it),
and the research and the bone and string counts stay in the save. Nothing needs to be repaired. The API needs no rollback: `modsField` is additive.
To stop the siege for everyone without a rollback, remove `siege` from `SHIPPED_ALL` in `src/mods/shipped.ts`: worlds that listed it in `mods.enabled` start nothing for it and keep their blocks.

## Known limits

- Balance needs Noah: the first values are in `tuning.ts`. Questions for Julien (spec §11): should he lose blocks at all on his first loss, should broken blocks come back as items, is the treasure usually inside his main house?
- Weak tablets may need a smaller search pool (`nav.pool`).
- Mobs vanish on reload; ammo refills on reload; a reload restarts the between-waves countdown (halved once).
- Not in this release: the Mole, the Bat, the Sky Cannon, research tiers 4 and 5, and multiplayer (spec B.2 and C).
