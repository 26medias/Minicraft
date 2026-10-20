# Persistence

Worlds are stored in two places at once: this browser's `localStorage`, and a
Google Cloud Storage bucket behind an unauthenticated Cloud Function. The point
of the whole subsystem is that **a world is never lost**, so the rules below are
stricter than the feature itself would otherwise need.

## The one rule

> **No code path may discard a copy of a world that has edits the other copy
> lacks.** When two copies disagree and neither is provably derived from the
> other, both are kept and the user sees both. Arbitration never deletes.

## Durability layers

1. **Independent legs.** Every autosave attempts localStorage *and* the cloud.
   Neither failing prevents the other. A full localStorage does not block the
   cloud write; a cloud outage degrades to exactly the old local-only behaviour.
2. **Object versioning + 90-day soft delete** on the bucket, so an overwrite or
   a delete — including one from the open API — is recoverable.
3. **The server never stores a world it cannot parse.** Every chunk and every
   `fluidMeta` is decoded before the write, and a suspicious shrink is refused.
4. **Autosave retries.** The dirty flag survives a failed save, and an edit made
   *during* a save keeps its flag because the snapshot does not contain it.
5. **v1 world keys are read-only, forever.** Nothing in this subsystem writes or
   deletes a `minicraft:v1:world:*` key. (Options and the play-time limit are
   separate subsystems with their own `minicraft:v1:options` and
   `minicraft:v1:playtime` keys, which they do write.)

## Storage formats

### v1 (legacy, read-only)

```
minicraft:v1:world:{seed}:meta
minicraft:v1:world:{seed}:chunk:{cx}:{cz}
```

Identity was the *seed* — a user-typed six-digit number, so two worlds with the
same seed overwrote each other. Chunk values are either `{blocks, fluidMeta?}`
JSON or, for pre-Task-6 saves, a bare base64 blocks string. Both still load.

### v2 (current)

```
minicraft:v2:world:{uuid}:meta
minicraft:v2:world:{uuid}:chunk:{cx}:{cz}
minicraft:v2:legacy-map:{seed}   -> uuid this legacy world was adopted under
```

Identity is an immutable uuid; the seed is worldgen input only. The meta record
also carries `lastSyncedGeneration`, the GCS generation this local copy matches.

**Meta is written last.** A save interrupted by a quota error leaves a mix of
old and new chunks. Every chunk still decodes individually, so nothing downstream
can tell it is torn — but written last, the meta keeps the *previous*
`updatedAt`, and the torn copy loses any comparison against a good one.

### v3 (tall worlds)

```
minicraft:v3:world:{uuid}:meta        (+ height, genVersion)
minicraft:v3:world:{uuid}:chunk:{cx}:{cz}
```

Same codec, chunk length 16 × height × 16. Cloud objects live under `worlds3/`
behind `/v3/worlds*`; the old routes and prefix never see them, so a stale
bundle cannot open a tall world. A world's version is fixed for life — nothing
migrates. Load fails closed: a v3 meta without a valid height, any chunk that
does not decode to the record's length, or local/cloud copies that disagree on
height, refuse to open (the menu says so; nothing is written). localStorage now
carries the same shrink guard as the API: a save with fewer than half the stored
chunks (when more than 4 are stored) writes what it has, prunes nothing, and
reports "Saved on this device: error" — and keeps reporting it for the rest of
that session, because the snapshot never grows back until reload. It is not
data loss: on the next launch every surviving chunk loads and is marked
modified again, and saves go back to normal.

### Generator 4 and the save guards (planet worlds)

Generator 4 worlds use the v3 storage namespace and format unchanged (`genVersion: 4`, `height: 256`); the API
stores and returns them like any v3 world and refuses a PUT that changes an existing record's `genVersion` or
`height`.

- **Unknown generators fail closed, before anything is written.** `DualAdapter.loadWorld` checks both copies'
  `genVersion` (`unknownGen` in `src/persistence/gen-guard.ts`) before arbitration, adoption, forking or stamping,
  zero-chunk worlds included; the menu shows `NEWER_GAME_MESSAGE` and nothing is written. Multiplayer refuses an
  unknown `welcome.world.gen` in `MpClient` (fatal 4005).
- **Saves refuse non-canonical chunks.** `checkSnapshot` (`src/persistence/save-guard.ts`) runs before any key is
  touched in `saveWorld`, `saveLocalSync` and `forkLocalCopy`: a chunk with `cx`/`cz` outside 0…31 or the wrong
  length refuses the whole snapshot (status `error`, the previous copy intact, logged). One such chunk would
  otherwise make the world unopenable (`applySave` throws `SaveCorrupt`). On a wrap world the player's x is wrapped
  to canonical on save rather than refused.
- An old (pre-planet) bundle meeting a gen-4 world never changes or deletes that world's chunks; it may fork a
  "copy from this device" when the copies diverge (checked by `scripts/planet-gen-guard.ts`).

### Legacy adoption

A v1 world is adopted under a fresh uuid the first time it is played, recorded in
`legacy-map`. Writing v2 records under a `legacy:{seed}` id would make both
namespaces yield the same id on the next launch: the v1 copy would win the load,
and the prune sweep would then delete the newer session's chunks. Adoption is
recorded *before* the first load, so `loadWorld` falls back to the v1 record when
the v2 one does not exist yet.

The v1 keys stay where they are, permanently, as a cold backup.

### Crafting fields (both namespaces)

The meta record carries `mustMine`, which is always written, `false` included.
The `player` object is stored whole and carries `inventory` (counts by block
name) and `tools` (`owned` tiers, `equipped`). A record from before crafting has
none of them. On load, `resolvePlayerExtras` (`src/game/player-extras.ts`, next
to `resolveHotbar`) turns whatever is there into usable values:
- unknown block names, negative or fractional counts, and unknown tiers are dropped;
- zero counts are kept, so a block used up to 0 does not come back at a later start value;
- tier 0 is always owned;
- an equipped tier that is not owned becomes the highest owned tier.

The cloud wire carries the same fields unchanged.

### Mod fields (both namespaces)

Three more optional fields (mod system spec §6; the mod system is described in
`docs/mods.md`). All are absent from every save that predates the mod system.

| Field | Where | Meaning |
|---|---|---|
| `mods` | top level of `WorldSave`, in the meta record and the cloud body | `{ enabled: string[]; storage: Record<pack, Record<key, json>> }`: which packs are on in this world, and their keyed storage (at most 64 KiB per pack) |
| `research` | `player` | learned research ids; unknown ids are kept on load |
| `treasure` | `player` | the solo treasure block: `undefined` = never granted, `null` = granted but not placed, `{x,y,z}` = where it stands |

**The omit rule.** A field is sent once the world has *ever* had a value, and is
omitted only when it is `undefined`. So `mods` is written from the first write of a pack to its storage (the siege saves only at state changes, so an idle world has none)
(as `{ enabled: [], storage: {...} }` after the last pack goes off), `treasure: null`
after the first grant, and `research` from the first research. Omission therefore
means "never set". Every layer follows it, because the API guard and
`fillMissingFrom` refill an *omitted* field from the other copy and must not be able
to bring back a value the player removed:

| Layer | Behaviour |
|---|---|
| `LocalStorageAdapter` | `mods` is added to the meta record only when defined; `research` and `treasure` ride in `player`, which is stored whole. |
| `CloudAdapter` | `mods` is added to the PUT body only when defined, and decoded only when present. `null`, `[]` and an empty `mods` record go out as themselves. |
| `AutoSave` | The snapshot takes `mods` from the optional last constructor parameter `getMods?: () => WorldSave['mods']` (like `getPlayer`) and adds the key only when it is defined. `research` and `treasure` come inside `getPlayer()`. |
| `DualAdapter` | `samePlayerAndMode` compares the three RAW (not through `resolvePlayerExtras`, which would turn "never set" into a default): `undefined`, `null`, `[]` and an empty record are all different states; object key order is ignored, array order is not. `fillMissingFrom` refills a field from the cloud copy only when the local copy's value is `undefined`. |

A world that never had a pack writes a byte-identical meta record, cloud body and
autosave snapshot: no `mods`, `research` or `treasure` key, not even `null`
(`src/persistence/persistence.nopack.test.ts`, run in the no-pack vitest project
against strings captured before the fields existed).

Two saves that must REPLACE the stored value, and do (this is where review found
bugs): switching the **last pack off** saves `mods: { enabled: [], storage: {...} }`,
and **mining the treasure back** saves `treasure: null`. Neither is omitted, so
neither the API guard nor the dual store's refill can resurrect the old value.

**Old cached client.** A bundle from before the mod system re-saves local storage
*without* the fields. Its copy is not lost: the cloud keeps them (the API guard,
below) and, on the next load, the dual store refills what the local copy lacks
from the cloud copy before it compares. Offline, the next load may lack them (the
local record stays stripped until a cloud load happens). Pack block ids in the
chunks are unknown cells to that bundle: they draw as nothing and survive a
re-save.

### Earn fields (both namespaces)

Four more optional fields in `player` (earn-every-block spec §5; the system is described in `docs/earn-blocks.md`). All are absent from every save that predates the earn rule.

| Field | Meaning |
|---|---|
| `stats` | counters: `mined`, `placed`, `crafted` (numbers) and `made` (block names he crafted). Written only in an R2 world (`EARN_R2`, off until the release steps in `docs/earn-blocks.md` are done) |
| `stickers` | ids of the stickers he earned. Written only in an R2 world, like `stats` |
| `quests` | `{ done: string[], pinned?: string }`: the done quest ids, and the pin (`quest:<id>`, `card:<id>` or `none`) |
| `earn` | `{ v: 1 }`: the mark that the birth kit or the one-time gift ran. A world with no mark gets the gift once |

Each is a record or a list of at most 32768 bytes of JSON (`EARN_FIELD_MAX_BYTES` in `src/game/player-extras.ts` and in `api/src/schema.ts`; a test keeps them equal).
A field over the cap is dropped on load and left out of a save, and the API keeps its stored copy, so a save never gets a 400.
On load, a bad value inside a field is dropped and the rest is kept: `quests.done` stays only as a list of strings, `quests.pinned` only as a string or null,
`stats.mined`, `placed` and `crafted` only as numbers, and `stats.made` only as a list of strings (`resolvePlayerExtras`). Without this, `done: 5` threw in the quest step and the world could not open.
`earn: {}` is not a mark: the mark needs a `v` (`isEarnMarked` in `src/game/earn-birth.ts`), so a save with `earn: {}` gets the birth or the gift like a save with none.
The omit rule is the same as for the mod fields: a key is written once it has a value, and only `undefined` means "never set". `{}` and `[]` are values.
The API schema is loose on purpose (`earnFieldSchema`): a record or a list of anything, so a later release can add keys inside `stats` without a new API.
**Old cached client:** `keepStoredExtras` carries a stored earn field over when a save omits it. The order rule is in the "Order for a release" section above:
the API must print `earnField 1` before a site with `EARN_ALL = true` ships.

## Adapters

All three implement one interface (`src/persistence/adapter.ts`).

| Adapter | Role |
|---|---|
| `LocalStorageAdapter` | Both namespaces. Also `saveLocalSync` for the unload path. |
| `CloudAdapter` | `fetch` against the API; owns generation preconditions. |
| `DualAdapter` | What the game uses. Composes the other two. |

`DualAdapter` encodes chunks **once** and passes them to both legs — the
interface exchanges decoded chunks, so a naive composition would encode the whole
world twice per save (~137 ms per pass on desktop, several times that on a
tablet).

## Concurrency

Every PUT carries a precondition; the server rejects one that does not (428).

- The generation sent is **the one the world was loaded from**, never one
  refreshed by a comparison fetch. Refreshing it would let a stale copy upload
  with a matching precondition and silently overwrite another device.
- A world loaded offline is *unsynced* and sends `If-None-Match: *` rather than
  adopting a generation it never saw.
- **A 409 is not automatically a conflict.** A committed PUT whose response was
  lost looks identical to one on retry, so the client re-reads: a matching
  `updatedAt` means the write was ours.
- A genuine divergence forks the local copy into an ordinary, visible world named
  `<name> (copy from this device)`. After a successful save the local copy is
  stamped with the cloud's generation — without that, every subsequent load reads
  as a divergence and the menu fills with duplicates.

Ordering uses the GCS generation, never `Date.now()`: a tablet with a drifted
clock must not win or lose an arbitration. `updatedAt` is for display, with one
exception.

The exception is two copies with **identical chunks** but a different player or
mode: a craft, a pickaxe switch or a walk. They are compared after load-time
defaulting, and `lights` are not compared. There is nothing to fork, so the copy
with the newer `updatedAt` wins whole, and a tie goes to the cloud. When two
machines craft at once, clock skew decides which copy wins; that is accepted
(crafting spec §10).

When the local copy wins:
- It is **not** re-stamped. A local copy carrying the cloud's stamp reads as
  "in sync" and would lose to the cloud on the next reload.
- Any of `player.inventory`, `player.tools` or `mustMine` that the raw local copy
  lacks is taken from the cloud copy, before the compare. This mirrors the API's
  old-client guard: a copy an old cached bundle wrote offline can still win on
  what it changed without wiping counts, pickaxes or the mode. Fields the local
  copy carries, `{}` and `false` included, are kept.
- `loadWorld` returns it with `localWon: true`. `main.ts` then calls
  `autosave.markDirty()` right after building `AutoSave`, so the copy uploads
  even if nothing else happens. The PUT carries `If-Match` on the generation the
  cloud leg loaded, and the local copy is stamped only after that PUT succeeds.

`localWon` is never set on a fork, an offline load or a corrupt cloud copy.
Those paths already mark the world unsynced. Without this rule, every offline
save clears the local stamp, so each pickaxe switch made offline would fork a
"(copy from this device)" world on the next reload.

## Save cadence

- **Local: 5 s** debounce, plus `blur` and `visibilitychange`.
- **Cloud: 30 s.** Not a storage-cost decision (versions are pennies) — it is
  tablet uplink. A 1 MB world at 5 s needs a sustained ~1.6 Mbps; at 30 s it
  needs ~267 kbps.
- **`pagehide` writes locally and synchronously**, then flags the world for
  upload. An awaited write during teardown is a dropped continuation.
  `fetch(keepalive)` and `sendBeacon` are *not* usable here: both cap bodies at
  64 KiB and a world is 3–16× that.

Autosave is armed by block place/break, the light picker, **and** `onWorldMutated`
— TNT detonation and liquid spread mutate chunks directly, and before that hook
existed a crater or a water spread was lost on tab close.

## API

`https://minicraft-api-uv67ojrpvq-uc.a.run.app` — GCP project `qs-trading`,
region `us-central1`, bucket `gs://minicraft-worlds`. No auth by design.

| Method | Path | Notes |
|---|---|---|
| GET | `/worlds` | Derived from GCS custom metadata; no bodies downloaded |
| GET | `/worlds/:id` | Returns the world plus its generation |
| PUT | `/worlds/:id` | Requires `If-Match` or `If-None-Match: *` |
| DELETE | `/worlds/:id` | Plain delete — leaves a recoverable version |
| GET | `/v3/worlds` | Tall worlds (`worlds3/` prefix); `height`/`genVersion` read from custom metadata |
| GET | `/v3/worlds/:id` | Same as `/worlds/:id`, strict v3 schema (`version: 3`, `height`, `genVersion`) |
| PUT | `/v3/worlds/:id` | Same preconditions; stores `height` and `genVersion` as custom metadata |
| DELETE | `/v3/worlds/:id` | Plain delete — leaves a recoverable version |
| GET | `/health` | Liveness; reports `codec: 3`, `playerExtras: 1` (crafting fields + old-client guard) and `modsField: 1` (mod fields + their guard) and `earnField: 1` (`player.stats`, `player.stickers`, `player.quests`, `player.earn`: loose records or lists of at most 32 KiB each, kept for an old client that omits them) |

One object per world at `worlds/{uuid}.json` (v2) or `worlds3/{uuid}.json` (v3).
The old routes never list or open a `worlds3/` object, so a stale bundle cannot
touch a tall world. **There is no index object**: an
index would make every save two writes with no transaction between them, and an
index disagreeing with reality is a world that looks lost. A world whose metadata
is unreadable is listed as `degraded`, never skipped, for the same reason.

**Never issue a generation-targeted delete** — that destroys the version
permanently. Use `ifGenerationMatch` as a precondition on a plain delete.

### Crafting fields and the old-client guard

Both namespaces accept three optional fields (crafting spec §10):
`player.inventory` (block name → integer ≥ 0, at most 2000 keys),
`player.tools` (`owned`: up to 16 tiers, each 0–15; `equipped`: 0–15) and the
top-level `mustMine` (boolean). The bounds are loose on purpose, so a later
pickaxe tier needs no redeploy. v3 stays strict: any other unknown key is refused.

A bundle from before crafting sends none of them, and a PUT replaces the object
whole. So on an `If-Match` PUT the handler reads the stored object first (the
read the shrink guard already did), and each field the save **omits** is carried
over from it when the stored value is itself valid. A field that is sent always
wins, `{}` and `false` included. The read fails closed. Any download error
other than a 404 answers **503**, which the client retries. Treating an error
as "nothing stored", as the shrink guard used to, would let the stale bundle's
save wipe the counts. A stored body that does not parse is overwritten, as
before. `If-None-Match: *` (a new world) never reads.

### Mod fields and their guard

Both namespaces accept `mods` at the top level (`baseShape`, so v2 and v3 alike;
v3 stays strict for every other unknown key) and `player.research` and
`player.treasure`. The same bounds apply to a body and to a stored value:

| Field | Bounds |
|---|---|
| `player.research` | at most 512 strings, each at most 64 characters |
| `player.treasure` | `{ x, y, z }` integers, or `null` |
| `mods.enabled` | at most 32 pack names, each `^[a-z0-9_-]{1,32}$` |
| `mods.storage` | at most 32 packs (same name pattern); each pack's record has keys `^[A-Za-z0-9_:.-]{1,64}$` minus `__proto__`, `constructor`, `prototype`; **at most 65536 bytes per pack, measured as the UTF-8 byte length of `JSON.stringify(storage[pack])`** |

The byte measure and the key pattern exist twice (`src/mods/storage-size.ts` in the
game and `api/src/schema.ts`, because `api/` deploys alone and cannot import `src/`).
`src/mods/storage-size.vectors.json` is read by both test suites, so they cannot
drift: a record at exactly 65536 bytes is accepted, `'é'` repeated 40000 times
(80 000 bytes, 40 000 characters) is refused.

`keepStoredExtras` extends the old-client guard to the three fields, on an
`If-Match` PUT only. A field is carried over from the stored object only when the
save **omits** it (`=== undefined`) and the stored value passes the same sub-schema
(`safeParse`). A field that is sent wins: `treasure: null`, `research: []` and
`mods: { enabled: [], storage: {} }` replace the stored value. A stored
`treasure: null` is a valid value and is kept for an old client that omits it.

**What an API from before this change does.** A v3 PUT with a top-level `mods` is
refused with **400** (strict schema). The existing `AutoSave` retries the whole PUT
for ever on any 4xx (`cloud: 'failed'` sets the world dirty again with back-off up
to 8 s); that behaviour is old and accepted, and this is why the API is deployed
before the site. `player.research` and `player.treasure` get a 200 and are silently
stripped, and `mods` on v2 is stripped. The site used to read `/health` before it
let a pack be switched **on** (ruling A14: an answer without `modsField` greyed the
switch, "Not ready yet"). The Mods panel is gone (no switches, 2026-10-12), so nothing checks it now:
the release order (API first, `modsField 1` verified) is the only protection.

## Size

Only modified chunks are stored. Measured with the real codec over a full
32×32 world:

| Content | Total wire size |
|---|---|
| Realistic heavily-played world | 1.03 MB |
| Aperiodic building, real block palette | 15.6 MB |

The cap is **32 MB**, the Cloud Functions gen2 platform limit, leaving 2× headroom
over the realistic worst case. Above it the client keeps saving locally and raises
a persistent warning — it must never fail silently. Note the cap can only be a
policy check: functions-framework body-parses at 1024 MB before the handler runs,
so `express.json({limit})` is a no-op.

## Deploying

```bash
./deploy.sh            # provision the bucket + deploy the function
./deploy.sh --verify   # assert the deployed state matches this document
```

`--verify` is not optional ceremony: `gcloud functions deploy` reports success for
a function that cannot start, so the `/health` check is what actually catches a
broken build.

**`deploy.sh` never touches `gs://noah.leap-forward.ca`.** The website is
deployed by hand, separately.

**Order for a release that adds save fields (mod system):** the API first, always.
`./deploy.sh`, then `./deploy.sh --verify`, which must print
`ok: …/health -> modsField 1` and `ok: …/health -> earnField 1`. Then the site, by hand (steps 2 to 4 below). A new
bundle against the old API gets 400 on every v3 save that carries `mods`, and the
client retries it for ever (see above). The old pack switch was gated on `modsField`
for exactly this reason (the gate is gone), and a world that already has `mods` in local storage is
not protected by that gate.

**Order for a release that adds save fields (crafting):**
1. The API first: `./deploy.sh`, then `./deploy.sh --verify`, which must print
   `ok: …/health -> playerExtras 1`. A new bundle against the old API gets its
   v3 saves refused (the strict schema rejects `mustMine`) and its counts
   stripped from v2 saves. The dev server at `localhost:5173` talks to the same
   API, so it is affected too.
2. The site, by hand, with cache-control set on the objects. Upload `atlas.json`
   and the atlas image **before or with** the bundle: a new bundle with a stale
   atlas fails to start with `Atlas missing tile`.
   Also upload the texture credits (CC BY-SA attribution, linked from the pause menu):
   `CLOUDSDK_CORE_ACCOUNT=julien@leap-forward.ca gcloud storage cp --cache-control="no-cache, must-revalidate" dist/CREDITS.txt gs://noah.leap-forward.ca/minicraft/CREDITS.txt`
3. Purge Cloudflare's `/minicraft/` cache.
4. Hard-refresh on Noah's laptop.
