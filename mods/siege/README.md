# The siege pack (mods/siege)

Treasure Siege: monsters walk to the Treasure Block and the child builds defences that pop them. Spec:
`docs/superpowers/specs/2026-10-10-siege-mod-design.md`. The pack SHIPS (`src/mods/shipped.ts`) and is on for every player in every world (no switches, 2026-10-12); the overview is `docs/siege.md`.

| File | What it holds |
|---|---|
| `pack.ts` | the one pure call that builds the pack (read the header before you edit it) |
| `tiles.ts` | the 7 blocks and their 56 code-drawn tiles |
| `research.ts`, `recipes.ts` | the three research tiers, the five defence recipes, the two craft tabs |
| `models.ts` | mob models (`zombie`, `runner`, `crawler`, `gate`) and projectile looks (`pebble`, `berry`, `ball`) |
| `sounds.ts` | the synthesized sounds; `SOUND` lists the names the rules play |
| `tuning.ts` | every number; `resolveTuning(storage.get('tuning'))` validates and clamps an override |
| `defences.ts`, `mobs.ts` | `defenceDefs(tuning)` and `mobDefs(tuning)`: the rule tables, built from the tuning |
| `refs.ts` | the model, look and sound names the rules data uses (the pack check proves each has a row) |
| `rules/` | the rules code: `index.ts` composes the director and mob AI (`siege.ts`), the defences (`defence-ai.ts`), the navigator and the mob book; `siege.sim.test.ts` plays whole waves on a generated world |

**Multiplayer (spec C).** The same rules run in the Node host with a roster. `rules/index.ts` keeps one director per owner; the navigator is shared. `siege.mp.sim.test.ts` holds the named
multi-owner tests (each is red on a build that uses player id 0 for everyone). The pack has `multiplayer: true`, so the server lists its id range (`mods_gen.go`). See `docs/siege.md` ("Multiplayer").

Rules code imports only `src/mods/types`, `src/mods/tiles` and type-only `src/data/*`. Keep top-level code free of calls in every
file the rules reach, so a production build can drop the pack.

A model box is written by the bottom-centre of the box (`pos`), in whole units of 1/16 block, from the middle of the mob's feet;
the front looks toward -z. A `pivot` is a point in the same frame.

## Test codes for parents

"Small wave" (3 mobs), "Medium wave" (8), "Big wave" (20) and "Wave now" (the normal size) typed in the I screen's search box start a wave now, with a warning of about 5 s.
Solo and multiplayer (since 2026-10-12): in multiplayer the browser sends the text as `mod-up` kind `code` (the keys are `PackDef.codes` in `pack.ts`, from `WAVE_CODE_KEYS`), and the host calls `onCode` for the roster player. The code table and the texts are in `rules/director.ts` (`WAVE_CODES`, `Director.code`); the sizes and the warning are `codeSmall`, `codeMedium`, `codeBig` and `codeWarnMs`
in `tuning.ts`. The hook is `onCode` in `rules/index.ts`. Tests: `rules/codes.test.ts` and the last block of `siege.sim.test.ts`. The player-facing list is in `docs/siege.md` ("Test codes for parents").

## Rules a child (and a reader) can trip on

- **A won wave fills every defence again**, with no menu and no toast: gray ones are swapped back to their loaded block (facing kept),
  half-used ones are full. This includes the **Pop Mine**: a spent mine is armed again for free after a win. That is on purpose.
  A lost wave refills nothing. See `Defences.refill()` in `rules/defence-ai.ts`.
- **The blast is a hemisphere** (the treasure's level and above) and never breaks a defence block of the pack, nor the block directly under one (a defence never floats over a hole).
- **Line of sight** sees through the Treasure Block and the pack's own defence blocks. Walls and ground block it.
- The **Pebble Shooter** fires inside a 150 degree cone each side of its facing, and its shot is drawn toward the mob.
