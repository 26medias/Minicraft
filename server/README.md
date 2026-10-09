# mcserver — runbook

`mcserver` is the multiplayer relay: one Go binary with a SQLite database. It orders, stores and
relays block edits and player poses. It never generates terrain. The design is
`docs/superpowers/specs/2026-09-24-multiplayer-design.md` (§3 and §9).

**Live since 2026-09-24:** it runs at home, on Julien's desktop ("Beast"), behind a Cloudflare
Tunnel. The VM setup further down is an alternative that is not in use.

```
browser ──wss──▶ Cloudflare (minicraft-server.leap-forward.ca) ──tunnel──▶ Beast: cloudflared ──▶ mcserver 127.0.0.1:8080
                                                                                            └── ~/minicraft-mp/mc.sqlite
```

The machine has **no inbound ports**. The tunnel is an outbound connection, so the router needs
no changes, and Cloudflare handles HTTPS and WebSockets.

Every command below is run by Julien. Nothing here runs from a test or from an agent.

## Current setup: at home, behind a Cloudflare Tunnel

### What is where

| Thing | Where |
|---|---|
| Public address | `https://minicraft-server.leap-forward.ca` (DNS CNAME to the tunnel) |
| Tunnel | Cloudflare Tunnel `minicraft-server`, id `38f8b798-e322-4123-9166-ce068040dbe6`; credentials in `~/.cloudflared/38f8b798-….json` |
| `cloudflared` login | `~/.cloudflared/cert.pem`, for the **leap-forward.ca** zone (only needed to create tunnels and DNS records, not to run) |
| Binary | `~/minicraft-mp/mcserver` |
| Worlds | `~/minicraft-mp/mc.sqlite` (plus its `-wal`/`-shm` files while running) |
| Backup | `~/minicraft-mp/backup.sqlite` (see [Backups at home](#backups-at-home)) |
| Token | `~/minicraft-mp/token` and `~/minicraft-mp/env` (`MC_TOKEN=…`, mode 600) |
| Services | `~/.config/systemd/user/minicraft-server.service` and `minicraft-tunnel.service` |

Both services are systemd **user** units: no sudo. They start with Julien's login session and
restart on failure. When the machine sleeps or he logs out, the server is gone. The kids then see
"The multiplayer server is sleeping", and Single Player keeps working.

### Status, start, stop, logs

```bash
systemctl --user status minicraft-server minicraft-tunnel
systemctl --user stop minicraft-tunnel minicraft-server     # SIGTERM: the server flushes and backs up first
systemctl --user start minicraft-server minicraft-tunnel
journalctl --user -u minicraft-server -f                    # server log
journalctl --user -u minicraft-tunnel -n 20                 # tunnel: look for "Registered tunnel connection … location=yyz"
curl -s https://minicraft-server.leap-forward.ca/health     # → ok
```

To stop them starting at login: `systemctl --user disable minicraft-server minicraft-tunnel`.
Never stop the server with `kill -9` or `fuser -k` (SIGKILL): it skips the final flush, and up to
1 s of edits is lost.

### Updating the server

```bash
cd ~/Projects/Minicraft/server
~/.local/go/bin/go test -race ./...
~/.local/go/bin/go build -o ~/minicraft-mp/mcserver ./cmd/mcserver
systemctl --user restart minicraft-server
```

The kids' clients reconnect on their own and come back where they were.

### Building and deploying the site for it

Pass the URL and token on the command line. **Do not put them in `.env.local`**: `npm run dev`
would then talk to the live server, and tests must never do that.

```bash
cd ~/Projects/Minicraft
VITE_MINICRAFT_MP_URL=https://minicraft-server.leap-forward.ca \
VITE_MINICRAFT_MP_TOKEN=$(cat ~/minicraft-mp/token) npm run build
grep -l minicraft-server.leap-forward.ca dist/assets/index-*.js   # must print the bundle
```

Then upload as for any site release (see the deploy notes: assets first, `index.html` last,
`CLOUDSDK_CORE_ACCOUNT=julien@leap-forward.ca`):

```bash
export CLOUDSDK_CORE_ACCOUNT=julien@leap-forward.ca
gcloud storage cp --cache-control="public, max-age=31536000, immutable" dist/assets/* gs://noah.leap-forward.ca/minicraft/assets/
gcloud storage cp --cache-control="no-cache, must-revalidate" dist/index.html gs://noah.leap-forward.ca/minicraft/index.html
curl -s https://noah.leap-forward.ca/minicraft/ | grep -o 'index-[A-Za-z0-9_]*\.js'
```

Deploy the site and the server together. A new site on an old server works, but it misses
fields the server adds (`welcome.hasPos`, the mining `fx` `dur`).

**Changing the token:** write the new one to `~/minicraft-mp/token` and `~/minicraft-mp/env`,
restart the server, then rebuild and redeploy the site. Clients built with the old token get
`4007 bad_token`.

### Forcing a client update

`docs/protocol.md` §6 (Versioning): a cached bundle from before a breaking change (in practice,
mostly the bot SDK falling behind the game) needs to be refused rather than let it desync from
the server. This is what `CLIENT_VERSION`/`ver` and `MC_MIN_CLIENT`/`MinClient` are for — kept
separate from `proto`, which only moves for an actual wire-shape change.

1. **Bump `CLIENT_VERSION`** in `src/net/protocol.ts`.
2. **Build and deploy the site** — see [Building and deploying the site for
   it](#building-and-deploying-the-site-for-it) above.
3. **Check that the bare `/minicraft/` URL serves the new bundle hash:**
   ```bash
   curl -s https://noah.leap-forward.ca/minicraft/ | grep -o 'index-[A-Za-z0-9_]*\.js'
   ```
   If it still serves the old bundle, purge `/minicraft/` in Cloudflare and re-check before
   raising `MC_MIN_CLIENT` — a cached `index.html` would otherwise point kids (and bots) at a
   build the new minimum is about to refuse.
4. **Rebuild the bots** — anyone running `minicraft-bot` needs `npm run build:bot` again
   (see [`packages/minicraft-bot/README.md`](../packages/minicraft-bot/README.md)); an old build
   now gets `OutdatedClientError`.
5. **Set `MC_MIN_CLIENT=<new>`** in `~/minicraft-mp/env`, alongside the existing `MC_TOKEN` line.
6. **`systemctl --user restart minicraft-server`.**

A client below `MC_MIN_CLIENT` gets the `error {code: 4004, message: "outdated", min}` refusal
then a matching close. The game client gets one guarded automatic reload if its cached bundle was
already rebuilt (a stale one still shows the click-to-reload screen); a bot gets
`OutdatedClientError` and has to be rebuilt by hand — see `docs/protocol.md` for exactly which
close codes and messages this involves.

On the VM path (below, not in use), `vm-setup.sh` writes `/etc/mcserver.env` with only `MC_TOKEN`
and `MC_GCS_BUCKET`: **`MC_MIN_CLIENT` has to be added to that file by hand** if the VM setup is
ever brought back into use. This has no effect on the live Beast unit above.

### Planet worlds rollout (gen 4, client 2)

Planet worlds (`docs/planet.md`) add generator 4 and make every world with gen ≥ 3 wrap east–west. Old and new
clients must **never share a wrap world**: an old client treats the seam as a wall and drains the water a new
client spreads across it, about twice a second, and the server stores every round (planet gate 1, measured). Do
the three steps in order, in one sitting. Everything below is run by Julien by hand.

**Which commit.** Build everything from the exact planet merge commit, never from whatever the shared checkout
`~/Projects/Minicraft` happens to have checked out (other sessions switch its branch). Note the commit first:

```bash
git -C ~/Projects/Minicraft rev-parse <planet-merge-ref>      # the commit you are shipping, e.g. staging after the merge
git -C ~/Projects/Minicraft worktree add /tmp/mc-ship <that-commit>
```

The planet branch sits on staging c4ed8d3, so it **includes** the 2026-09-30 "no delete anywhere" change: the
server has no `DELETE /worlds/{uuid}` route. `TestG13Worlds` asserts that (`DELETE` → 405, world still listed); it
runs as part of `go test` below, so a build that brought deletion back fails before it is installed.

1. **Server first.**

   ```bash
   cp -n ~/minicraft-mp/mcserver ~/minicraft-mp/mcserver.bak-preplanet   # FIRST: the live binary, for the rollback (-n: re-running this block never overwrites the backup with the planet binary)
   cd /tmp/mc-ship/server
   ~/.local/go/bin/go test -race ./...
   ~/.local/go/bin/go build -o ~/minicraft-mp/mcserver.new ./cmd/mcserver
   mv -f ~/minicraft-mp/mcserver.new ~/minicraft-mp/mcserver   # rename into place: cp onto a running binary fails ("Text file busy")
   systemctl --user restart minicraft-server
   journalctl --user -u minicraft-server -n 20
   ```

   If a `.bak-preplanet` already exists from an older attempt, check it is the pre-planet binary (or remove it
   by hand) before running the block. The backup line comes first on purpose: taken after the build, `.bak-preplanet` would hold the planet binary and
   a rollback would restore the same bug. It now hosts gen {3, 4}, refuses only a client older than the world
   (4005, checked before any takeover), and never refuses a newer client. Old clients keep playing gen-3 worlds;
   nothing else changes yet.

2. **Bots second** — only after step 1 is running. The live `mcbot-*` units are transient units started by the bot
   panel (`systemd-run`, `Restart=on-failure`, `RestartSec=60`, at most 5 starts an hour); they run `npm --prefix
   bots run bot` from the `bot-brain` worktree's source, so **merging into `bot-brain` is a live deploy** at the
   next restart, and a restart between the merge and the rebuild crash-loops on the new SDK imports.
   1. In the panel (http://127.0.0.1:7777) press **Stop** on each running bot. Note which ones ran. (The panel
      stops each unit by its exact name and clears its failed state. Never use a `minicraft-*` or `mcbot-*` glob
      by hand: `minicraft-*` matches the live server and tunnel.)
   2. The `bot-brain` worktree is shared with other sessions: `git -C <bot-brain worktree> status --short` must
      print nothing before you merge (and before any `reset --hard` in the rollback). Then note
      `git rev-parse HEAD` (the rollback resets to it) and merge the planet branch. Expect a clean merge (checked
      with `git merge-tree` against bot-brain ae87891); if it is not clean, resolve it keeping both sides.
   3. `npm run bots:install` (rebuilds the SDK into `packages/minicraft-bot/dist` and installs `bots/`).
   4. `npm --prefix bots run typecheck` and `npm run bots:test` — both must pass before anything starts. One test,
      `test/landscaper/blast-plan.test.ts` "holds over 300 random worlds", takes about 3.5 s against its 5 s
      limit and can time out when the machine is busy: if that is the only failure, rerun it alone
      (`npx vitest run test/landscaper/blast-plan.test.ts` in `bots/`) before deciding anything is wrong.
   5. In the panel press **Start** on the bots you noted. (A stopped transient unit is unloaded, so
      `systemctl --user start mcbot-<name>` cannot bring it back; the panel's Start recreates it with the same
      arguments.)

   New-SDK bots send `hello.gen 4` and `ver 2`; the step-1 server admits them everywhere. Old-bundle kids and
   new bots can share a world: the SDK runs no liquid simulation, so there is no ping-pong.

3. **Site and `MC_MIN_CLIENT=2` together.** Build the site in `/tmp/mc-ship`. A fresh worktree has no
   `node_modules` and no `.env.local`, and the cloud-save address lives only in the main checkout's `.env.local` —
   built without it the site would ship **local-only** (no cloud saves, cloud-only worlds missing on other devices,
   no play log). Pass it on the command line with the multiplayer variables; **never copy `.env.local` into a
   worktree** (that points its dev server at the production save API):

   ```bash
   (   # a subshell: a failed check ends this block, not your terminal
     set -e
     cd /tmp/mc-ship
     npm ci
     API_URL=$(grep '^VITE_MINICRAFT_API_URL=' ~/Projects/Minicraft/.env.local | cut -d= -f2-)
     test -n "$API_URL" || { echo "no VITE_MINICRAFT_API_URL in ~/Projects/Minicraft/.env.local"; exit 1; }
     VITE_MINICRAFT_API_URL=$API_URL \
     VITE_MINICRAFT_MP_URL=https://minicraft-server.leap-forward.ca \
     VITE_MINICRAFT_MP_TOKEN=$(cat ~/minicraft-mp/token) npm run build
     grep -l minicraft-server.leap-forward.ca dist/assets/index-*.js                      # must print the bundle
     grep -l "$(echo "$API_URL" | sed -E 's#^https?://([^/]+).*#\1#')" dist/assets/index-*.js   # must print the bundle too
   )
   ```

   Then upload as in "Building and deploying the site for it" (assets first, `index.html` last), check that the
   bare `/minicraft/` URL serves the new bundle hash ("Forcing a client update", step 3; purge `/minicraft/` in
   Cloudflare if not), then add `MC_MIN_CLIENT=2` to `~/minicraft-mp/env` and
   `systemctl --user restart minicraft-server`. Open tabs on the old bundle get 4004 and reload once into the new
   one. From here on, new worlds are gen 4, and every gen-3 and gen-4 world wraps.

4. **Optional, any order: the save API's identity guard.** `./deploy.sh` (API only; never the site) ships
   `api/src/handlers.ts`'s refusal of a PUT that changes an existing world's `height` or `genVersion`. It only adds
   a refusal. Nothing depends on it: the live API schema already accepts `genVersion` 4, so gen-4 cloud saves work
   without it.

Then `git -C ~/Projects/Minicraft worktree remove /tmp/mc-ship`.

**Rollback — site and server together, and `MC_MIN_CLIENT` with them.** An old server admits an old client into a
gen-4 world (which then crashes on its generator), and a new site on an old server is refused on every world. So:

1. In the panel, **Stop** every bot by its exact unit (new-SDK bots would be refused 4005 by the old server on every
   world, hit the 5-starts-an-hour limit and stay failed).
2. Remove the `MC_MIN_CLIENT=2` line from `~/minicraft-mp/env` (or set `MC_MIN_CLIENT=1`). The old binary honours
   it too: left at 2, every old-bundle tab is refused 4004, reloads into the same old bundle and lands on the
   click-to-reload screen — multiplayer would be dead for the kids.
3. Restore the old binary by renaming a copy into place (a plain `cp` onto the running binary fails with "Text file
   busy", and with `&&` the restart would then be skipped, leaving the planet server running):

   ```bash
   cp ~/minicraft-mp/mcserver.bak-preplanet ~/minicraft-mp/mcserver.new \
     && mv -f ~/minicraft-mp/mcserver.new ~/minicraft-mp/mcserver \
     && systemctl --user restart minicraft-server
   journalctl --user -u minicraft-server -n 20
   ```
4. Redeploy the previous site bundle (its `index.html`, assets first, as for any release).
5. Undo the planet merge in `bot-brain` (its `git status --short` must be empty first), `npm run bots:install`,
   `npm --prefix bots run typecheck`, `npm run bots:test`, then **Start** the bots in the
   panel. `bot-brain` is local-only (never pushed), so prefer `git reset --hard <the commit before the merge>` (note
   it before merging). If you use `git revert -m 1 <merge>` instead, remember that re-merging planet later brings
   **nothing** back until that revert is itself reverted.

What the rolled-back stack does with gen-4 worlds (they are **not damaged**: planet test 9 shows the old bundle
writes nothing to them; re-deploying planet opens them again):
- multiplayer: the old server admits an old client into a gen-4 world, and the client then crashes on its generator
  ("Unknown generator version 4") — tell the kids not to open gen-4 multiplayer worlds until planet is back;
- solo: the old bundle shows "Couldn't open <world> (RangeError). Nothing was changed.", and a gen-4 world with no
  saved chunks opens to a blank screen (nothing written). Rolling back the site alone (server untouched) is safe for solo
saves, but in multiplayer the old bundle meets `MC_MIN_CLIENT=2` and is refused 4004 — so for multiplayer always do
steps 2–4 together.

### Geotags rollout and housekeeping

Geotags (`docs/geotags.md`, `docs/superpowers/specs/2026-10-05-geotags-design.md`) add a `geotags` table and
six wire messages (`tag-set`, `tag-rm` up; `tag-ack`, `tags`, `tag`, `tag-gone` down). Planet is live
(`MC_MIN_CLIENT=2`); geotags ships **after** it, from a branch that contains planet's wrap and gen-4 rules.
There is no `MC_MIN_CLIENT` bump: an old client is never sent a tag message, and an old server ignores
`hello.tags` and drops `tag-set`. Julien runs every step by hand; no agent or test touches `~/minicraft-mp/mc.sqlite`.
Do the steps in order, in one sitting.

**Which commit.** Build everything from the exact merge commit, never from whatever the shared checkout
`~/Projects/Minicraft` happens to have checked out (other sessions switch its branch):

```bash
git -C ~/Projects/Minicraft rev-parse <geotags-merge-ref>      # the commit you are shipping
git -C ~/Projects/Minicraft worktree add /tmp/mc-ship <that-commit>
```

1. **Server first.**

   ```bash
   cp -n ~/minicraft-mp/mcserver ~/minicraft-mp/mcserver.bak-pregeotags   # FIRST: the live (planet) binary, for the rollback (-n: re-running this block never overwrites the backup with the geotags binary)
   cd /tmp/mc-ship/server
   ~/.local/go/bin/go test -race ./...
   ~/.local/go/bin/go build -o ~/minicraft-mp/mcserver.new ./cmd/mcserver
   mv -f ~/minicraft-mp/mcserver.new ~/minicraft-mp/mcserver   # rename into place: cp onto a running binary fails ("Text file busy")
   systemctl --user restart minicraft-server
   journalctl --user -u minicraft-server -n 20
   ```

   If a `.bak-pregeotags` already exists from an older attempt, check it is the pre-geotags binary (or remove it by
   hand) before running the block. The backup line comes first on purpose: taken after the build, it would hold the
   geotags binary and a rollback would restore the same bug (the older `.bak-preplanet` would undo planet). The new
   binary creates the `geotags` table by itself on start (`CREATE TABLE IF NOT EXISTS`, no migration). Until the
   bots and the site are deployed nothing opts in, so nothing sends or receives a tag.

2. **Bots second** (only after step 1 is running). The live `mcbot-<slug-of-name>` units are transient units
   started by the bot panel from the checkout it lives in (today the `bot-brain` worktree, `docs/bots.md`), so merging
   the geotags branch there is a live deploy at the next restart. A restart between the merge and the SDK rebuild
   crash-loops the bots, so stop first:
   1. List what runs (the `mcbot-*` glob is safe; never use `minicraft-*`, it matches the live server and tunnel):
      `systemctl --user list-units 'mcbot-*'`. Note the names. In the panel (http://127.0.0.1:7777) press **Stop** on
      each; or by exact name, `systemctl --user stop mcbot-<slug>` then `systemctl --user reset-failed mcbot-<slug>`.
   2. In the panel's checkout `git status --short` must print nothing. Then merge the geotags branch.
   3. `npm run bots:install` (rebuilds the SDK into `packages/minicraft-bot/dist` and installs `bots/`).
   4. `npm --prefix bots run typecheck && npm run bots:test` — both must pass before anything starts. (One test,
      `test/landscaper/blast-plan.test.ts` "holds over 300 random worlds", takes about 3.5 s against its 5 s limit and
      can time out when the machine is busy: if that is the only failure, rerun it alone in `bots/`.)
   5. In the panel press **Start** on the bots you noted. (A stopped transient unit is unloaded, so `systemctl
      --user start mcbot-<slug>` cannot bring it back; the panel's Start recreates it with the same arguments.)

3. **Site** (no `MC_MIN_CLIENT` change; it can go before or after step 2). Build in `/tmp/mc-ship`. A fresh
   worktree has no `node_modules` and no `.env.local`, and the cloud-save address lives only in the main
   checkout's `.env.local`: built without it the site would ship **local-only**. Pass it on the command line with the
   multiplayer variables; **never copy `.env.local` into a worktree**:

   ```bash
   (   # a subshell: a failed check ends this block, not your terminal
     set -e
     cd /tmp/mc-ship
     npm ci
     API_URL=$(grep '^VITE_MINICRAFT_API_URL=' ~/Projects/Minicraft/.env.local | cut -d= -f2-)
     test -n "$API_URL" || { echo "no VITE_MINICRAFT_API_URL in ~/Projects/Minicraft/.env.local"; exit 1; }
     VITE_MINICRAFT_API_URL=$API_URL \
     VITE_MINICRAFT_MP_URL=https://minicraft-server.leap-forward.ca \
     VITE_MINICRAFT_MP_TOKEN=$(cat ~/minicraft-mp/token) npm run build
     grep -l minicraft-server.leap-forward.ca dist/assets/index-*.js                      # must print the bundle
     grep -l "$(echo "$API_URL" | sed -E 's#^https?://([^/]+).*#\1#')" dist/assets/index-*.js   # must print the bundle too
   )
   ```

   Then upload, assets first and `index.html` last, and check the bare URL serves the new bundle hash (purge
   `/minicraft/` in Cloudflare if not, as in "Forcing a client update", step 3):

   ```bash
   export CLOUDSDK_CORE_ACCOUNT=julien@leap-forward.ca
   gcloud storage cp --cache-control="public, max-age=31536000, immutable" /tmp/mc-ship/dist/assets/* gs://noah.leap-forward.ca/minicraft/assets/
   gcloud storage cp --cache-control="no-cache, must-revalidate" /tmp/mc-ship/dist/index.html gs://noah.leap-forward.ca/minicraft/index.html
   curl -s https://noah.leap-forward.ca/minicraft/ | grep -o 'index-[A-Za-z0-9_]*\.js'
   ```

   Open tabs on the old bundle keep working (they never opt in) and pick the new one up on their next load. Then
   `git -C ~/Projects/Minicraft worktree remove /tmp/mc-ship`.

**Rollback.** The server alone is enough; bots and site need none, because an old server ignores `hello.tags`: a
new site on an old server draws nothing, and a new SDK on an old server rejects tagging with `unsupported`. Rename a
copy of the backup into place (a plain `cp` onto the running binary fails with "Text file busy", and with `&&` the
restart would then be skipped), leaving `.bak-pregeotags` in place for a second rollback:

```bash
cp ~/minicraft-mp/mcserver.bak-pregeotags ~/minicraft-mp/mcserver.new \
  && mv -f ~/minicraft-mp/mcserver.new ~/minicraft-mp/mcserver \
  && systemctl --user restart minicraft-server
journalctl --user -u minicraft-server -n 20
```

An old server ignores the extra table; its rows are still there when geotags is deployed again, which is intended.

**Removing a retired bot's tags (or a deleted world's).** No client path does this: only the tagger may remove
its tags, and a world is never deleted from the site. The hub serves the tags it holds in memory, so deleting
rows under a running server does nothing, and the next update of a tag rewrites it. Stop the server first
(SIGTERM: it flushes, then writes `backup.sqlite`; see "Backups at home"), copy that backup somewhere dated, count,
delete, start. Replace `<wid>` and `<tagger>` before pasting (if you forget, `sqlite3` rejects the literal `<wid>` with a syntax
error, and the `set -e` subshell stops before the DELETE: nothing is deleted); the tagger is the bot's NameKey, its name NFC-lowercased:

```bash
(   # a subshell with set -e: if the stop or the backup fails, nothing is deleted
  set -e
  systemctl --user stop minicraft-tunnel minicraft-server      # SIGTERM: flushes and backs up first; never kill -9
  mkdir -p ~/minicraft-mp-backups
  ls -l --time-style=full-iso ~/minicraft-mp/backup.sqlite     # written just now by the stop
  find ~/minicraft-mp/backup.sqlite -mmin -5 | grep -q .       # fails (and stops here) unless it was written in the last 5 minutes
  cp ~/minicraft-mp/backup.sqlite ~/minicraft-mp-backups/mc-pre-tagdelete-$(date +%F-%H%M).sqlite
  sqlite3 ~/minicraft-mp/mc.sqlite "SELECT wid, name FROM worlds"                                      # find the wid
  sqlite3 ~/minicraft-mp/mc.sqlite "SELECT tagger, count(*) FROM geotags WHERE wid = <wid> GROUP BY tagger"
  sqlite3 ~/minicraft-mp/mc.sqlite "SELECT count(*) FROM geotags WHERE wid = <wid> AND tagger = '<tagger>'"   # what the DELETE will remove
  sqlite3 ~/minicraft-mp/mc.sqlite "DELETE FROM geotags WHERE wid = <wid> AND tagger = '<tagger>'"
)
systemctl --user start minicraft-server minicraft-tunnel
```

A world's `wid` is reused after a manual `DELETE FROM worlds`, so deleting a world by hand must also run
`DELETE FROM geotags WHERE wid = <wid>`; otherwise the next world given that `wid` inherits its tags. Tag ids are
never reused (the registry's counter is seeded from `max(sqlite_sequence, MAX(id)) + 10000`), so deleting rows
by hand is safe. A kill -9 or a crash loses up to about a second of recent tags and removals, as it does blocks.

### Kingdoms rollout (treasure block, client 3)

Kingdoms (`docs/kingdoms.md`, `docs/superpowers/specs/2026-10-08-kingdoms-design.md`) add block 1009 (the treasure
block, with a new atlas tile), a `kingdoms` table, `welcome.kingdoms` / `welcome.youKey`, and three messages down
(`kingdom`, `kingdom-gone`, `deny`). `CLIENT_VERSION` goes to **3**, and the server must then refuse older clients
(`MC_MIN_CLIENT=3`): an old client ignores `deny` and would keep editing inside kingdoms and being corrected. The new
site copes with the old server (no `welcome.kingdoms`: no treasure, no kingdom UI), so the site goes **first**. Julien
runs every step by hand, in order, in one sitting; no agent or test touches the live server, its units or
`~/minicraft-mp`.

**Which commit.** Build everything from the exact merge commit, never from whatever the shared checkout has checked out:

```bash
git -C ~/Projects/Minicraft rev-parse <kingdoms-merge-ref>      # the commit you are shipping
git -C ~/Projects/Minicraft worktree add /tmp/mc-ship <that-commit>
```

1. **Site first, with the new atlas.** Build in `/tmp/mc-ship` exactly as in the geotags rollout, step 3 (the
   `set -e` subshell with `VITE_MINICRAFT_API_URL`, the multiplayer URL and the token on the command line, and its two
   `grep` checks). Then upload the assets, **then the atlas** (it gained the treasure tile; `atlas.png` and
   `atlas.json` have fixed names, and a new bundle with the old atlas fails to start with `Atlas missing tile`), and
   `index.html` last:

   ```bash
   export CLOUDSDK_CORE_ACCOUNT=julien@leap-forward.ca
   gcloud storage cp --cache-control="public, max-age=31536000, immutable" /tmp/mc-ship/dist/assets/* gs://noah.leap-forward.ca/minicraft/assets/
   gcloud storage cp --cache-control="no-cache, must-revalidate" /tmp/mc-ship/dist/atlas.png /tmp/mc-ship/dist/atlas.json gs://noah.leap-forward.ca/minicraft/
   gcloud storage cp --cache-control="no-cache, must-revalidate" /tmp/mc-ship/dist/index.html gs://noah.leap-forward.ca/minicraft/index.html
   ```

   **Purge `/minicraft/` in Cloudflare** (the whole path, so the atlas and `index.html` both refresh), then check:

   ```bash
   curl -s https://noah.leap-forward.ca/minicraft/ | grep -o 'index-[A-Za-z0-9_]*\.js'          # the new bundle hash
   curl -s https://noah.leap-forward.ca/minicraft/atlas.json | grep -c treasure_block            # must print 1
   ```

   On the old server the new site plays as before: no treasure block, no field, no label.

2. **Bots second.** The bots share `CLIENT_VERSION`, so an old bot would be refused once step 3 raises the minimum.
   Stop them, merge, rebuild and restart them exactly as in the geotags rollout, step 2 (list with the `mcbot-*` glob,
   never `minicraft-*`; Stop in the panel; a clean `git status`; merge; `npm run bots:install`; typecheck and
   `npm run bots:test`; Start in the panel). On the old server they run as before.

3. **Server last, one restart with the new binary and `MC_MIN_CLIENT=3` together.**

   ```bash
   cp -n ~/minicraft-mp/mcserver ~/minicraft-mp/mcserver.bak-prekingdoms   # FIRST: the live binary, for the rollback
   cd /tmp/mc-ship/server
   ~/.local/go/bin/go test -race ./...
   ~/.local/go/bin/go build -o ~/minicraft-mp/mcserver.new ./cmd/mcserver
   mv -f ~/minicraft-mp/mcserver.new ~/minicraft-mp/mcserver   # rename into place: cp onto a running binary fails ("Text file busy")
   sed -i 's/^MC_MIN_CLIENT=.*/MC_MIN_CLIENT=3/' ~/minicraft-mp/env
   grep MC_MIN_CLIENT ~/minicraft-mp/env                       # must print MC_MIN_CLIENT=3
   systemctl --user restart minicraft-server
   journalctl --user -u minicraft-server -n 20
   ```

   The new binary creates the `kingdoms` table by itself (`CREATE TABLE IF NOT EXISTS`, no migration). A tab still on
   the old bundle gets the "outdated" refusal and reloads once onto the new one. Every player gets a treasure block on
   their next join; existing worlds and builds are unchanged.

   Then `git -C ~/Projects/Minicraft worktree remove /tmp/mc-ship`.

**Rollback.** Put the old binary back and the minimum back to 2, in one restart (the new site and bots work against
the old server: no kingdoms):

```bash
cp ~/minicraft-mp/mcserver.bak-prekingdoms ~/minicraft-mp/mcserver.new \
  && mv -f ~/minicraft-mp/mcserver.new ~/minicraft-mp/mcserver \
  && sed -i 's/^MC_MIN_CLIENT=.*/MC_MIN_CLIENT=2/' ~/minicraft-mp/env \
  && systemctl --user restart minicraft-server
journalctl --user -u minicraft-server -n 20
```

The old server ignores the `kingdoms` table; its rows (and the treasure blocks in the world, ordinary blocks to the
old server) are still there if kingdoms is deployed again.

### Voice (TURN relay)

Voice ([`docs/voice.md`](../docs/voice.md)) connects the players' browsers directly; the audio never
touches this machine. `GET /ice` hands out the ICE servers. Without a key it serves STUN only,
which works whenever the two homes can connect directly. To add a relay for when they can't:

1. In the Cloudflare dashboard: **Realtime → TURN Server → Create**, and keep the key id and its
   API token (the first 1,000 GB a month are free).
2. Add both to `~/minicraft-mp/env`, next to `MC_TOKEN`:
   ```
   MC_TURN_KEY_ID=<key id>
   MC_TURN_KEY_TOKEN=<api token>
   ```
   They are env-only (no flags), so the token never shows in `ps`. Setting one without the other
   refuses to start.
3. `systemctl --user restart minicraft-server`, then check:
   ```bash
   curl -s -H "Authorization: Bearer $(cat ~/minicraft-mp/token)" http://127.0.0.1:8080/ice
   ```
   The answer lists `turn:` URLs with a `username` and `credential`. If Cloudflare can't be
   reached, the log says `GET /ice: TURN credentials: … (serving STUN only)` and it retries a
   minute later.

### Backups at home

The server writes `~/minicraft-mp/backup.sqlite` (a consistent `VACUUM INTO` copy) every hour
while anyone is playing, and on every stop. There is no GCS upload here (`-gcs-bucket` is not set)
and **only one copy is kept**, so copy it somewhere dated now and then:

```bash
cp ~/minicraft-mp/backup.sqlite ~/minicraft-mp-backups/mc-$(date +%F).sqlite
```

To restore:

```bash
systemctl --user stop minicraft-server
cp <the backup> ~/minicraft-mp/mc.sqlite && rm -f ~/minicraft-mp/mc.sqlite-wal ~/minicraft-mp/mc.sqlite-shm
systemctl --user start minicraft-server
```

### Recreating the tunnel from scratch

Only needed on a new machine, or if the tunnel is deleted. `cloudflared tunnel login` must pick
the **leap-forward.ca** zone: a certificate for another zone cannot create this hostname.

```bash
cloudflared tunnel login
cloudflared tunnel create minicraft-server
cloudflared tunnel route dns minicraft-server minicraft-server.leap-forward.ca
```

Then put the new tunnel id in `minicraft-tunnel.service`, where it appears twice: in
`--credentials-file` and as the tunnel to run. Then run
`systemctl --user daemon-reload && systemctl --user restart minicraft-tunnel`.

### The unit files

`~/.config/systemd/user/minicraft-server.service`:

```ini
[Unit]
Description=Minicraft multiplayer server (mcserver)

[Service]
EnvironmentFile=%h/minicraft-mp/env
ExecStart=%h/minicraft-mp/mcserver -db %h/minicraft-mp/mc.sqlite -addr 127.0.0.1:8080
Restart=on-failure
KillSignal=SIGTERM
TimeoutStopSec=30

[Install]
WantedBy=default.target
```

`~/.config/systemd/user/minicraft-tunnel.service`:

```ini
[Unit]
Description=Cloudflare Tunnel for minicraft-server.leap-forward.ca
After=minicraft-server.service

[Service]
ExecStart=/usr/local/bin/cloudflared tunnel --no-autoupdate run --credentials-file %h/.cloudflared/38f8b798-e322-4123-9166-ce068040dbe6.json --url http://127.0.0.1:8080 38f8b798-e322-4123-9166-ce068040dbe6
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
```

## Local development

```bash
export PATH=$HOME/.local/go/bin:$PATH
cd server
go run ./cmd/mcserver -db ./mc.sqlite -addr :8080 -token dev
go test -race ./...
```

In the site's `.env.local`, set `VITE_MINICRAFT_MP_URL=http://localhost:8080` and
`VITE_MINICRAFT_MP_TOKEN=dev`.

### Flags

| Flag | Default | |
|---|---|---|
| `-addr` | `:8080` | listen address (`127.0.0.1:8080` on the VM) |
| `-db` | `./mc.sqlite` | database |
| `-token` | env `MC_TOKEN` | shared access token, required |
| `-origins` | the site, `localhost:5173`, `localhost:4173` | allowed browser origins |
| `-min-client` | env `MC_MIN_CLIENT`, else `0` | lowest client build (`hello.ver`) admitted; the flag wins only when explicitly passed (see [Forcing a client update](#forcing-a-client-update)) |
| `-backup-dir` | the `-db` directory | where `backup.sqlite` is written |
| `-gcs-bucket` | env `MC_GCS_BUCKET` | backup upload bucket; empty disables the upload |
| (env only) | `MC_TURN_KEY_ID`, `MC_TURN_KEY_TOKEN` | a Cloudflare Realtime TURN key for voice; both or neither (see [Voice](#voice-turn-relay)) |

## Alternative: on a VM (not in use)

Everything below is the original VM plan (spec §9). It works, but the live setup is the home one
above. On the VM the hostname was planned as `mc.leap-forward.ca`, and the worlds would live in
`/var/lib/mcserver`.

### First-time setup

The project is `qs-trading` and the zone is `us-central1-a`.

#### 1. Service account

The VM backs up to `gs://minicraft-worlds/mp-backups/`. Give it its own account with object
access to that bucket only:

```bash
gcloud iam service-accounts create mcserver --project=qs-trading \
	--display-name="Minicraft multiplayer VM"
gcloud storage buckets add-iam-policy-binding gs://minicraft-worlds --project=qs-trading \
	--member=serviceAccount:mcserver@qs-trading.iam.gserviceaccount.com \
	--role=roles/storage.objectAdmin
```

#### 2. The VM

The VM is an e2-micro (free tier in us-central1) with a 10 GB disk and Debian 12. It keeps its
ephemeral external IPv4 for outbound traffic only. No firewall rule is added.

```bash
gcloud compute instances create mcserver --project=qs-trading --zone=us-central1-a \
	--machine-type=e2-micro \
	--image-family=debian-12 --image-project=debian-cloud \
	--boot-disk-size=10GB --boot-disk-type=pd-standard \
	--service-account=mcserver@qs-trading.iam.gserviceaccount.com \
	--scopes=cloud-platform
```

`--scopes=cloud-platform` is safe here. The service account's IAM roles are what limit it.

#### 3. The Cloudflare Tunnel

1. In the Cloudflare dashboard, go to **Zero Trust → Networks → Tunnels → Create a tunnel**.
   Choose the **Cloudflared** type and name it `mcserver`.
2. Copy the **tunnel token** (the long string after `--token` in the install command). Do not
   run Cloudflare's install command; `vm-setup.sh` does that part.
3. Under **Public hostnames**, add `mc.leap-forward.ca` with service `HTTP` and URL
   `localhost:8080`. Cloudflare creates the DNS record. WebSockets work through tunnels without
   any extra setting.

#### 4. Pick the game token

`MC_TOKEN` is the shared secret that the site sends. The site build reads it as
`VITE_MINICRAFT_MP_TOKEN`, so it is not a real secret. It keeps strangers out, but it does not
stop someone who reads the bundle.

```bash
openssl rand -hex 16
```

#### 5. Run vm-setup.sh on the VM

```bash
gcloud compute scp --project=qs-trading --zone=us-central1-a --recurse \
	server/vm-setup.sh server/systemd mcserver:~
gcloud compute ssh mcserver --project=qs-trading --zone=us-central1-a -- \
	sudo ./vm-setup.sh --token <MC_TOKEN> --tunnel-token <TUNNEL_TOKEN> --bucket minicraft-worlds
```

The script is idempotent. Run it again to change a token. It installs cloudflared (and the
Google Cloud CLI, if the image lacks it), creates the `mcserver` user and `/var/lib/mcserver`, and
writes `/etc/mcserver.env` and `/etc/cloudflared.env`. It then installs and enables
`mcserver.service` and `cloudflared.service`.

#### 6. Deploy the binary

See [Deploying](#deploying). Then check it from anywhere:

```bash
curl https://mc.leap-forward.ca/health    # ok
```

#### 7. Build the site with multiplayer

In `.env.local`, set:

```
VITE_MINICRAFT_MP_URL=https://mc.leap-forward.ca
VITE_MINICRAFT_MP_TOKEN=<MC_TOKEN>
```

Then build and upload the site by hand, as usual. Without `VITE_MINICRAFT_MP_URL`, the
Multiplayer button is hidden.

### Starting and stopping

```bash
gcloud compute instances start mcserver --project=qs-trading --zone=us-central1-a
gcloud compute instances stop  mcserver --project=qs-trading --zone=us-central1-a
```

Both units start on boot. After about a minute the menu stops saying "The multiplayer server is
sleeping". The client retries on its own.

Stopping the VM sends `SIGTERM`. mcserver then shuts down in this order:

1. It stops accepting connections.
2. It writes every world's final flush.
3. It closes the sockets, taking 2 s at most.
4. It takes a backup: an upload of up to 20 s, and a prune of up to 5 s.
5. It exits.

The unit allows 30 s. Players in the middle of a game see "Reconnecting…", and they rejoin by
themselves once the VM is back.

Logs:

```bash
gcloud compute ssh mcserver --project=qs-trading --zone=us-central1-a -- \
	sudo journalctl -u mcserver -n 100 --no-pager
```

### Deploying

```bash
server/deploy.sh          # prints the plan, deploys nothing, exits 1
server/deploy.sh --yes    # build linux/amd64, scp, install, systemctl restart
```

The restart is a graceful `SIGTERM`, as above. `MC_PROJECT`, `MC_ZONE` and `MC_VM` override the
defaults.

### Backups

mcserver takes a backup on every `SIGTERM`, and every hour while any world is loaded. Each
backup:

- runs `VACUUM INTO /var/lib/mcserver/backup.sqlite`, a consistent copy that is safe while the
  server runs;
- uploads it to `gs://minicraft-worlds/mp-backups/<UTC timestamp>.sqlite`;
- keeps the newest 48 uploads and deletes the rest.

A failed upload is logged and does not stop the server.

```bash
gcloud storage ls gs://minicraft-worlds/mp-backups/
```

#### Restoring a backup

Stop the unit, copy the file back, then start the unit:

```bash
gcloud compute ssh mcserver --project=qs-trading --zone=us-central1-a
# on the VM:
sudo systemctl stop mcserver
sudo -u mcserver cp /var/lib/mcserver/mc.sqlite /var/lib/mcserver/mc.sqlite.before-restore
sudo rm -f /var/lib/mcserver/mc.sqlite-wal /var/lib/mcserver/mc.sqlite-shm
sudo -u mcserver env CLOUDSDK_CONFIG=/var/lib/mcserver/.gcloud \
	gcloud storage cp gs://minicraft-worlds/mp-backups/<timestamp>.sqlite /var/lib/mcserver/mc.sqlite
sudo systemctl start mcserver
```

To restore the latest local snapshot, use `/var/lib/mcserver/backup.sqlite` as the source instead.

Always remove the `-wal` and `-shm` files. They belong to the old database.

### Costs

| Item | Cost |
|---|---|
| e2-micro in us-central1 | free tier (one per billing account) |
| 10 GB standard persistent disk | free tier (30 GB) |
| Ephemeral external IPv4 | about $0.005 per hour, billed only while the VM runs |
| Egress | mostly the 10 Hz pose `tick`. At 10 players that is about 150 MB/h, so a few cents per play session |
| Backups in `minicraft-worlds` | 48 small files: pennies |
| Cloudflare Tunnel | free |

A stopped VM costs only its disk, which the free tier covers.
