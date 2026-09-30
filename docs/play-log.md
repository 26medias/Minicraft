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

The object's metadata repeats `mode`, `name`, `country`, `startedAt` and `durationMs`, so a
listing can summarise without downloading bodies.

## How

The browser (`src/persistence/play-log.ts`, wired in `startGame`) sends `POST /sessions/<uuid>` to
the save API: `start` when the game begins, `beat` every minute while the tab is visible, `end` on
Quit, on the time-up freeze, and on `pagehide`. PLAY AGAIN after a freeze, or a page coming back
from the back/forward cache, is a new game with a new id. A game already frozen at its first tick
is not recorded. Reports are `text/plain` keepalive fetches: a CORS simple request, so the last
one leaves even as the page closes. Every failure is swallowed.

The API (`api/src/sessions.ts`) keeps the first start, the first end and the largest `activeMs`; a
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
