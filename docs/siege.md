# Treasure Siege

Treasure Siege is an optional pack. Monsters walk to the child's Treasure Block. He researches and crafts defences that pop them.
It runs in single-player worlds. It also runs in private multiplayer worlds, when a parent switches it on (see "Multiplayer" below).
It ships in the production bundle and is **off by default in every world**. A world that never switches it on plays as it did before.

Design: `docs/superpowers/specs/2026-10-10-siege-mod-design.md` (spec B; section numbers below are its). Plan: `docs/superpowers/plans/2026-10-10-siege-mod.md`.
The pack format, the Mod API and the hosts are in `docs/mods.md`. The pack's files are in `mods/siege/README.md`.

Mobs exist only here. The non-goals of the project (no mobs, no combat, no health) stay true for the rest of the game.
In multiplayer the rules run in a separate Node process, the host `mcmod-siege` (spec C:
`docs/superpowers/specs/2026-10-10-siege-multiplayer-design.md`; plan: `docs/superpowers/plans/2026-10-10-siege-multiplayer.md`).
Text that says "solo" describes spec B. The section "Multiplayer" describes spec C.

## What the child sees

1. Esc, then **Treasure Siege**: the switch. Switching it on gives one Treasure Block (on the bar, or in the bag with a hint). He puts it down where his base is.
2. In the Craft screen two tabs appear: Research and Defence. **Shooters** is the first research (8 iron ore, 24 stone). The toast names what he learned.
3. He crafts a Berry Turret (the Defence tab lists it first). The first defence craft says "Waves are coming! Put your <block> next to your treasure."
4. A horn, a tall mint-green beam over a stone-green portal arch where the gate is, and "A wave is coming!" in big letters. The M map shows the Gate and the Treasure.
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
  In multiplayer the blast radius is `mp.blastRadius`, 0 by default: a fall removes only the treasure, so the win toast and the soft-fall note leave these sentences out. They show again when the radius is above 0.
  `blastBreaksFromWave: 1` and `blastNeedsWin: false` bring back the original dynamite.
- **Distance** (B4): a wave starts only while he is within 50 blocks of the treasure (horizontal). A running wave holds while he is farther than 50 and resumes within 40.
- **A wave is dropped when the game closes** (B6): mobs are not saved; a reload keeps `armed` and turns the rest into `idle` with a halved first countdown.
  A Quit (leaving the world) keeps the saved state, so this rule runs after a Quit too. Switching the pack off, a crash, a lost wave, and the treasure being mined or moved all write `off`. Only a Quit keeps the state.
- **Caps** (B8): 20 live mobs, 3 gates, 260 drawn boxes. **Mobs never hurt, block or collide with players** (B7).
- **Idle play writes nothing**: the director saves only at state changes. Persisted records carry `v: 1` and are frozen at release (B12): storage keys `director`, `ammo`, `tuning`, the research ids.
- A sealed box round the treasure beats every walker wave (stuck mobs are removed and drop nothing). That is accepted.

## For parents

This part is for the adults who own a world.

- The siege is **off** in every world until someone switches it on.
- **Solo:** the child switches it on in the Esc menu. It is one switch for one world.
- **Multiplayer:** there are two switches. You turn the world on in **Parents** (home screen, "Treasure Siege"). Then each player turns on his own switch in the Esc menu.
  The player switch starts OFF. A friend who joins a world that is already on starts OFF too.
- A player with his switch OFF sees no monster, no HUD row and no marker, and hears no siege sound. A friend's wave does not reach him.
- Parents asks for the PIN only if you set one. **The PIN belongs to one browser.** A device with no PIN lets anyone flip a world switch. Set a PIN in every browser that can open Parents.
- When you turn a world on, a player whose page is old reloads once. A page that already runs the new build does not reload.
- When you turn a world off, the monsters stop at once. Every block stays. A player with his switch on sees "The siege is off. Your blocks stay."
- The rules run on Julien's desktop. When that program is not running, the Esc panel says "The siege is sleeping." Nothing breaks: building and mining go on. No wave runs until it is awake again.
- A build that is too old to know the siege blocks shows them as invisible, walk-through cells. Take a backup before you switch the family world on (the runbook says how).
- A site that has no multiplayer server address shows no siege panel in Parents. A server that does not answer shows "The multiplayer server is sleeping."

## Test codes for parents

Four secret codes start a wave on demand, so you can test the siege without waiting for a countdown. Type one in the search box of the I screen (Blocks tab) and press Enter,
the same way as a cheat code (`docs/cheats.md`). Case, spaces and punctuation do not matter. The game never lists them. They are in the production bundle.

| code | the wave |
|---|---|
| Small wave | 3 mobs |
| Medium wave | 8 mobs |
| Big wave | 20 mobs (the most that can be alive at once) |
| Wave now | the size a normal wave has now (2 + 1 for each research level, +1 every 2 waves) |

- The wave starts now. There is no countdown. The warning (horn, purple gate beam, big text) lasts about 5 seconds. A normal warning is 90 or 45 seconds.
- It is a normal wave in every other way. It uses the normal gate search. The mobs are the kinds that the **current** research level allows (zombies only at level 1).
  The attack, the blast, the bones, the refill and the "far from the treasure" hold are the normal ones. At most 20 mobs are alive at once: a wave of 20 still counts 20, and the rest come out as the first ones are popped.
- It counts as a wave: when it ends, `wave` goes up by one, and a win counts as a win. After it, the normal countdown of `idle` runs and the normal waves go on. Blocks break only from wave 3 after a win (the blast rule), so the codes can move that point earlier.
- The record on disk keeps its shape (`v: 1`, same keys). A code wave is not saved while it runs: if you leave, the world loads in `idle`, like after any wave.
- The siege must be on in this world. If it is off, a code does nothing at all (no toast, so nothing shows that the codes exist). **Multiplayer: the codes do nothing.** The rules run on the server, which never hears them.
- The toast tells why a code did not start a wave: "Put your treasure down first.", "Make a defence first.", "Learn Shooters first." (research level 0), "Go to your treasure first." (farther than 50 blocks),
  and "A wave is already coming!" when a wave is in its warning or running.
- The numbers (3, 8, 20 and the 5 second warning) are `codeSmall`, `codeMedium`, `codeBig` and `codeWarnMs` in the `director` group of `mods/siege/tuning.ts`.
- How it works: the engine offers a code to the packs that are on only when no core cheat matches it (Mod API `onCode`, see `docs/mods.md`). The siege answers in `Director.code` (`rules/director.ts`).

## Multiplayer (spec C)

**Where the rules run.** In the host `mcmod-siege`. It is a Node process on the same machine as the server. It joins a world as a client with a second token and runs the
same rules code as solo. It sends events. The Go server relays them unread. The browsers only draw. Details: `docs/mods.md` ("Multiplayer: Mod API v3 and the host"),
`docs/protocol.md` section 12 (the wire) and `server/README.md` ("Treasure Siege in multiplayer: rollout and the host", the runbook).

**What each player has.** His own Treasure Block (a kingdom), waves, research and HUD. A friend's defences shoot at every monster. A monster has a colour band of its owner
(Orange, Blue, Pink, Cyan). The host gives each player the first colour that no other player on its roster has, so a colour is not tied to the join order.
A colour stays with the player while the host runs; after a host restart the players get colours again, and a player can get another colour. A drop and its toast go to the owner of the monster, even when a friend's turret killed it. A friend's fight sounds half as loud as your own.

**Rule changes for several owners** (solo is unchanged; the spec B sim guards it):

| Rule | Value |
|---|---|
| Waves at the same time | 2 (`wavesMax`, tuning key, clamp 1-3). A third owner waits and reads "Other waves go first. Yours is next." |
| Live monsters in total, gates in total | 20 and 3 |
| A gate site | never inside another owner's kingdom box, and never within 8 blocks of it |
| An owner who is away (tab hidden, Esc open, play-time freeze, no connection) | His wave holds. After `awayReleaseMs` (default 180 s, clamp 30-1800 s) it ends: the monsters puff, nothing is lost, `wave` does not rise |
| A hard fall | `mp.blastRadius` (tuning key, default **0**, clamp 0-3): only the treasure cell goes. The hut and the defences stay |
| A defence refill after a won wave | Only defences within `nearDistance` of the winner's treasure |
| An owner mines his treasure back | Only his wave ends. A friend's wave goes on |

**The treasure falls.** The host sends `mod-lose`. The server writes air to the cells, ends the kingdom and keeps the old box reserved for the owner for 2 minutes, while the owner is online. The owner's
browser puts the block back on his bar. Three events still end with the block on the bar: a lost `lo` frame, a reload between `mod-lose` and the answer, and a host crash during the fall.

**A defence made while the host sleeps.** `mod-up craft` is one frame. The server drops it when no host is connected, and the host ignores a craft of a player who is not on its roster. So a block craft of a
siege recipe also puts the recipe id (for example `siege_berry_turret`) in the player's research list (the *craft mark*; `MpModLink.sendCraft`, `markCrafted` in `main.ts`). The list is saved with the extras and
sent in every `mod-up state`. The host reads it with `hasResearch`: a mark of a defence recipe counts as the craft that was missed (the same flags, the same first-defence toast, one write). The player is armed when
the host comes up, when he joins its roster, and after a host restart, with no new craft. A player who never crafted a defence has no mark and stays off. Solo has no mark. The mark is an ordinary string in `research`:
an older build keeps it and ignores it, and no record changes its shape.

**The host stops.** These events clear the monsters, HUD rows, markers and cracks in the browsers (`mod-reset`): SIGTERM, SIGKILL, a dropped socket, a pack that stops, and an unloaded world.
After 15 s without a poll, the players with the switch on see "The siege is sleeping." A restart that takes under 15 s shows no toast. A running wave is gone after a restart:
`warn`, `active` and `won` read as `idle` with the first countdown halved. `armed` stays. A treasure is safe: blocks go only at the instant a treasure falls.

**Limits and accepted costs** (spec C section 16):
- A modified client can forge its own research, `on`, `away` and `craft`. It changes only its own waves and crafts.
- **A client below version 4 loses research.** After a rollback, such a client can join a world that had the siege. Its `extras` writes drop `research` and `mods`.
  Julien accepted this loss, and the atlas skew window (see "Release"), on 2026-10-10. Both stay **accepted**. They are not open questions.
- A short session may not see the next wave after a host restart.
- `count` and `aim` return 0 and null in multiplayer.
- There is one host per mod. A second host fights over the connection and exits (code 4).
- A friend's turret must stand outside the owner's box (kingdoms R12). It reaches the treasure only with a cannon. A friend helps by ambush on the approach path.
- An owner who is away or in Esc freezes the monsters for up to 180 s. A friend sees them stand still.
- A player with his switch OFF sees no blast or puff of a friend's fall. He sees only the changed blocks.
- Bots pay the same chunk cost as the host.

**Checks for multiplayer**

| Command | What it proves |
|---|---|
| `npm run build:modhost` | builds `dist-modhost/modhost.mjs`, the one file the unit runs |
| `npm run smoke:modhost` | the real Go server, the real `ModClient` and the built bundle meet (no browser). Needs `MODS_E2E_SCRATCH=<dir>` |
| `npm run e2e:siege-mp` | two headless browsers, a local server and the built host run scenarios M1 to M13. Needs `MODS_E2E_SCRATCH=<dir>`. The script comes from slice C4b |
| `npx tsx scripts/check-dist.ts --canary` | builds the site, the SDK and the host with canary token values. The mod canary must be in no bundle (see `server/README.md`, "The canary check") |
| `server/scripts/compat-check.sh <dir>` | builds the server from before the mods (commit `ff27317`) into `<dir>`. The Go test `TestSchemaCompat` opens a new database with it (R8) |

## Tuning

Every number is in `mods/siege/tuning.ts`. The pack's storage key `tuning` (in the world's meta record at `mods.storage.siege.tuning`) overrides them.
`resolveTuning` validates each value and clamps it to a range (`TUNING_RANGES`), so a bad value falls back or is clamped. It is read when the pack starts.
The main groups: `director` (countdowns `armedMs`, `idleMs`, `warnMs`; wave size terms; gate distance; `nearDistance`/`resumeDistance`; `attackMs`; `blastBreaksFromWave`, `blastNeedsWin`, `blastRadius`, the test-code numbers `codeWarnMs`, `codeSmall`, `codeMedium`, `codeBig`),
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

There are two release units. Do not mix them.

**Unit 1: spec A and spec B (solo).** Release it from the local annotated tag **`siege-ab-21bdf8f`** (on commit `21bdf8f`). Never release it from the moving tip of `mobs`.
The tag is local. Nobody pushes it. This text describes the tag only.

`mobs` branched from `staging` at ff27317. That commit is the kingdoms merge, which is **already deployed**. Geotags and roads (068e7f7) are ancestors of `staging`.
At the tag, `git diff staging siege-ab-21bdf8f -- server bots` is empty. So **a merge of the tag ships spec A (the mod system) and spec B (the siege) only**: there is no server step and no bot step.
CatalogMax stays 1009, there is no wire change, no `CLIENT_VERSION` or `MC_MIN_CLIENT` change, and packs are off in multiplayer.
The rules that come from the siege are the API rule (step 2) and the atlas rule (step 4).

**The sentence "a merge ships A and B only: no server step" holds only for the tag `siege-ab-21bdf8f`. It does not hold for the moving tip of `mobs`.**
The tip of `mobs` holds spec C. A merge of the tip changes `server/` and `bots/` and raises `CLIENT_VERSION` to 4. It needs the server steps of the rollout
script (see "Release of multiplayer" below). Check with `git diff staging <ref> -- server bots` before you say "no server step" for any ref other than the tag.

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
   This window is accepted; the procedure above (atlas first, purge at once after `index.html`) is the whole mitigation. A placeholder tile for packs that are off, or a hash in the atlas file name, would remove it; neither is done.
5. Verify: `curl .../atlas.json | grep -c '"siege_pebble_shooter_front"'` prints 1 (the unquoted word also matches the `_empty` key and prints 2).
6. The siege is OFF by default; "Treasure Siege" appears in the Esc menu of every solo world.

### Rollback

Rollback keeps the terrain and the research. It does **not** keep the pack items. Julien has accepted this loss (2026-10-10), so no code protects the counts.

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

## Release of multiplayer (spec C; nothing here is done by the branch)

Unit 1 goes first, from the tag, by the steps above. Unit 2 (spec C) follows from the final `mobs` tip. **Only Julien merges it into `staging` and deploys.**
Julien runs every step from a clean worktree of the exact merge commit. No test and no agent touches the live server, its units or `~/minicraft-mp`.

- The server steps are one script: `server/scripts/siege-mp-rollout.sh`. A bare run does nothing on the live machine: it needs `--live`. `--dry-run` changes nothing and reads nothing live.
  `--rollback` undoes the server part. The runbook (`server/README.md`, "Treasure Siege in multiplayer: rollout and the host") lists the steps, the questions Q1 to Q10 with their defaults,
  the rollback options (a) to (d) and the human checklist.
- `MC_MIN_CLIENT` stays 3. `CLIENT_VERSION` is 4. A world whose switch is on refuses a client below version 4. A world whose switch is off is unchanged.
- The canary check (`check-dist --canary`) runs before the site is uploaded. It proves that the mod token is in no bundle.
- **Rollback loss (accepted).** Research of a client below version 4 is lost after a rollback of the server (see "Limits and accepted costs").
- **Atlas skew window (accepted).** The window described in step 4 of unit 1 is the same for unit 2. The procedure there is the whole mitigation.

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
- Not in this release: the Mole, the Bat, the Sky Cannon and research tiers 4 and 5 (spec B.2). Multiplayer is spec C (section "Multiplayer"; it ships as unit 2, after unit 1).
