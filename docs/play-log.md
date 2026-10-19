# Play log

A record of each game played, solo or multiplayer: who, where from, how long. No UI yet; the data
sits in `gs://minicraft-sessions`, one JSON object per game.

## What is recorded

`sessions/<game uuid>.json`:

| Field | Meaning |
|---|---|
| `mode` | `solo` or `mp` |
| `worldId`, `worldName` | the world played |
| `name`, `skin` | multiplayer: the ones picked on the name/skin screen. Solo has none of its own: the ones remembered from Multiplayer on this browser, or `null` |
| `bid` | this browser's id (`minicraft:v1:mp`), so games from one device group together |
| `ip` | the rightmost `X-Forwarded-For` entry, the address Cloud Run accepted the connection from |
| `country` | ISO code from the DB-IP Lite country database, looked up once at the first report; `null` when unknown |
| `userAgent`, `origin` | from the first report |
| `startedAt`, `lastSeenAt`, `endedAt` | server clock (ms). `clientStartedAt` is the browser's clock |
| `durationMs` | `lastSeenAt − startedAt`: wall time from the first report to the last |
| `activeMs` | time in the game with the tab visible, counted by the browser |
| `endReason` | `quit` (Quit in the Esc menu), `timeup` (the play-time limit froze the game), `closed` (tab closed or reloaded), or `null` while running or when the end never arrived |
| `beats` | reports received |
| `earn` | the week-one numbers: `{ mined, placed, crafted, cards, stickers, pinned }`. Only in a world with the progress layer R2 on (see below); absent otherwise |

The object's metadata repeats `mode`, `name`, `country`, `startedAt` and `durationMs`, so a
listing can summarise without downloading bodies.

## The week-one numbers (`earn`)

R2 worlds only (`docs/earn-blocks.md`, "R2: counters, stickers and the Block Book"). The `beat` and `end` reports carry
`earn`, so Julien can see how Noah is doing without a new screen. The `start` report does not. The numbers:

| Field | Meaning |
|---|---|
| `mined`, `placed`, `crafted` | the counters of the world (`player.stats`) |
| `cards` | PAID research cards learned (the three free root cards, the Wide Placing cards and the siege research do not count) |
| `stickers` | how many stickers he has earned |
| `pinned` | `1` when a pin is set on the tracker, `0` when none is set or he cleared it |

The client builds the report in `src/game/earn-report.ts` (`earnReport(player, r2On)` is `null` when R2 is off, so a world that is not an R2
world sends no `earn`). `cleanEarnReport` checks it before it leaves: six integers, 0 to 1e9, `pinned` 0 or 1, other keys dropped.
The API (`earnReportSchema` in `api/src/sessions.ts`) checks it again and keeps the LATEST `earn` it received (the numbers only grow, so the
last one is the best); a report without `earn` keeps the one already stored. A bad `earn` is dropped alone: the time data of the report is
still stored. The API keeps no other key of `earn` (zod strips them).

An old API (before this change) strips the unknown `earn` key, so the client can ship before the API deploy without harm; the numbers
then go nowhere. In the release order of `docs/earn-blocks.md` the API goes before the site. The API deploy is Julien's.

Test: `api/src/sessions.earn.test.ts` (it never imports `geo.ts`, so it runs where `api/src/sessions.test.ts` cannot load because the
`maxmind` package is missing) and `src/game/earn-report.test.ts`, `src/persistence/play-log.test.ts`.

## How

The browser (`src/persistence/play-log.ts`, wired in `startGame`) sends `POST /sessions/<uuid>` to
the save API: `start` when the game begins, `beat` every minute while the tab is visible, `end` on
Quit, on the time-up freeze, and on `pagehide`. PLAY AGAIN after a freeze, or a page coming back
from the back/forward cache, is a new game with a new id. A game already frozen at its first tick
is not recorded. Reports are `text/plain` keepalive fetches: a CORS simple request, so the last
one leaves even as the page closes. Every failure is swallowed.

The API (`api/src/sessions.ts`) keeps the first start, the first end, the largest `activeMs` and the latest `earn`; a
beat or end whose start was lost opens the record itself. Writes are conditional on the generation
read, so a start and an end landing together do not overwrite each other.

**Only production builds on a real host report** (`import.meta.env.PROD` and not localhost, a LAN
address or `.local`): dev, `vite preview` and the tests never write to the log. Bots are not in it
either, as they do not run the browser client.

## Deploying

`./deploy.sh` creates `gs://minicraft-sessions` (no versioning, public access prevented), grants
the function's service account, downloads this month's DB-IP Lite country database into
`api/geo/` (gitignored, uploaded with the function source) and sets `SESSIONS_BUCKET`. Without
that variable the `/sessions` route does not exist; without the database, countries are `null`.
`/health` reports `playLog` and `geo`, and `./deploy.sh --verify` checks both.

IP geolocation by DB-IP (https://db-ip.com), CC BY 4.0.

## Reading it

```sh
gcloud storage ls -L gs://minicraft-sessions/sessions/ | less     # metadata of every game
gcloud storage cat 'gs://minicraft-sessions/sessions/*.json' | jq -s 'sort_by(.startedAt)'
```
