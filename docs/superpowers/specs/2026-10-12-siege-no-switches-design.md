# Siege without switches (design delta)

Date: 2026-10-12. Owner decision (Julien): "If the mod is enabled, every player gets to play the mod without any extra switch to access."
This file changes spec B (`2026-10-10-siege-mod-design.md`) and spec C (`2026-10-10-siege-multiplayer-design.md`, sections 4.3, C9, C33). It is short on purpose.

## Goal

- A mod is **enabled** when its pack is in the shipped list (`SHIPPED_ALL` in `src/mods/shipped.ts`). In multiplayer its host process must also run.
- That list is the one place to enable, disable or upgrade a mod.
- No per-world, per-player or parent switch exists. Not in solo. Not in multiplayer.
- The test codes (Small wave, Medium wave, Big wave, Wave now) work in multiplayer.

## Decisions

- Solo: the host starts every shipped pack at load. `mods.enabled` in a save is still read (it may name a dev pack) and is never written for a shipped pack.
- Multiplayer: the server lists every known multiplayer pack (`proto.ModPacks`) as enabled in every world. `welcome.mods` and `GET /worlds` show it.
- The browser treats a listed pack that its build knows as on. It sends `mod-up state` with `on: true` once, as before. The host rules are unchanged.
- The Treasure Block: in solo the load-time grant already gives it once (`soloTreasure.grant`). In multiplayer the kingdom grant at join already gives it. No change.
- `CLIENT_VERSION` stays 4. The change is additive (an older server or host drops the new `code` kind). The per-world version gate (`MinClientWithMods` in `Registry.Join`) is removed: with no switch every world would refuse a client below 4, and every old test hello would need a version. The rollout sets `MC_MIN_CLIENT=4` by hand instead (one rule, one place).

## REMOVE / KEEP-UNUSED / CHANGE

| Piece | Action |
|---|---|
| Esc entry "Treasure Siege" / "Mods", `buildModsPanel`, `buildMpModsPanel`, `PauseMenu.modsPanel/modsPacks/showMods`, view `mods` | REMOVE |
| Parents panel `#parents-siege-panel`, `siegePanels/siegePanel/siegeRow`, `MpApi.setWorldMods`, strings `PARENTS_*`, `OFF_TOAST` use | REMOVE |
| Server route `PUT /worlds/{uuid}/mods`, `Registry.SetMods`, `cleanModNames`, the per-world version gate in `Registry.Join` | REMOVE |
| `hub.World.SetMods` / `cmdSetMods` (used by hub tests only) | KEEP-UNUSED |
| Server table `world_mods`, `Store.SetWorldMods/WorldMods/AllWorldMods` | KEEP-UNUSED (the table stays readable; the code no longer reads the rows for the list) |
| Player switch: `mpModsOn`, `setMpPackSwitch`, `mpSwitchIsOn`, `extras.mods.on` input | REMOVE as input. `extras.mods.on` is still written (the listed packs) so an older build still plays. |
| `mod-up state` field `on` | KEEP (always true from this client). The host still joins a player to the roster on `on: true`. |
| `mod-set`, `mods` message, `MpModLink.onMods/onPackOff/setSwitch`, `ModsStore.setEnabled`, `HostCore.setPackEnabled` | KEEP-UNUSED (internal machinery) |
| `src/ui/mods-panel.ts` (panels, `packGateAllows`, `switchPack`); `createCraftView` moves to `src/ui/craft-view.ts` | REMOVE / MOVE |
| HUD crash line "<label> stopped. Switch it off and on." | CHANGE to "<label> stopped. Start the world again." (no switch to use) |
| `mpActivePacks(listed, extras)` | CHANGE: `mpActivePacks(listed)`; the extras argument is gone |
| `activePackNames(save, mp)` | CHANGE: solo returns the shipped pack names plus `save.mods.enabled` |
| `Registry.Join` / `World.Mods()` | CHANGE: the list is the known packs (not the stored rows) |
| "The siege is sleeping." toast and line | KEEP |
| `routeCode` / `inventory.onSearchEnter` | CHANGE: in multiplayer an unknown code that matches a pack code is sent to the host |
| Host rules, caps, owner colours, craft mark, kingdoms rules | KEEP |

## Multiplayer test codes

- Wire (browser to server to host): `{ "t": "mod-up", "mod": "siege", "kind": "code", "data": { "text": "<typed text, 1..40 characters>" } }`. The server adds `by`.
- Browser: `MpModLink.sendCode(text)`. It sends only when `normalizeCode(text)` is in the `codes` list of a served pack (`PackDef.codes`, new, optional). So a normal search is not sent and not swallowed.
  It returns true when it consumed the text (the box empties). If the host is known to be down it shows "The siege is sleeping." and sends nothing.
- Server (`hub/modedit.go`): the kind filter allows `code`. The frame is relayed unread with `by` set. All the old limits apply: bot dropped, data over 1 KiB dropped, 4 per second with burst 8, no host connected means drop.
- Host: `ModClient` validates `{ text: string, 1..64 characters }` and emits `code`. `HostRunner` calls `host.code(rosterId, text)` for a roster player only; a non-roster player is ignored.
  `NodeHost.code` calls `core.notifyCode(id, text)` and sends the answer as a toast to that player through the existing `to` toast event.
- The refusals are the solo ones, because `Director.code` is the same function: "Put your treasure down first.", "Make a defence first.", "Learn Shooters first.", "Go to your treasure first.", "A wave is already coming!", and "Other waves go first. Yours is next." when two owners already fight.
- No host: the toast "The siege is sleeping." Nothing is lost.

## Data and save compatibility

- Saves keep `mods` (`enabled`, `storage`) and extras keep `mods.on`. Nothing is renumbered. An older build ignores what it does not know.
- A solo world that had the siege off now plays it. Its storage record is empty, so the director starts `off`, and `off` waits for a placed treasure and a crafted defence. A player who does nothing sees no change except the Research and Defence tabs and the Treasure Block.
- The DB table `world_mods` stays. Old rows are ignored.

## What could break silently

- A test that builds a host from `{}` and expects no pack. Fixed by passing the list.
- The nopack golden: the shipped list is empty there, so the answer stays "no pack".
- A dev pack (`probe`) is not shipped. It is on only when a save lists it.

## Test plan (how each goes red)

- Go: a world with no stored rows lists `siege` (`Registry` / `GET /worlds`). Red if the list reads the table. A `mod-up code` frame reaches the host with `by` (red if the filter drops it). `PUT /worlds/x/mods` answers 404/405 (red if the route stays).
- TS unit: `activePackNames({}, false)` returns the shipped names (red if it returns `[]`); `mpActivePacks(['siege'])` returns `['siege']` with no extras (red if it needs `on`); `sendCode` sends a code, skips a non-code, shows the sleeping toast when the host is down (red on each mutation); `ModClient` emits `code` for a valid frame and drops a bad one; the runner ignores a non-roster player; `NodeHost.code` toasts the answer to the player.
- Changed old tests: the shipped project golden (siege off in the world) becomes "siege on, core behaviour unchanged" (Research and Defence tabs, Treasure Block, no changed core row); the nopack golden stays.
- Proof run: own stack, fresh player, no switch; Craft tabs, Treasure Block on the bar, and "Small wave" starts a wave in solo and in multiplayer.

## Docs

`docs/siege.md`, `docs/mods.md`, `docs/protocol.md` (`code` kind), `docs/multiplayer.md` (mentions), `server/README.md`, `mods/README.md`, `mods/siege/README.md` if it names a switch.

## Risks

- Every existing world refuses a client below version 4 after the server deploy. A page reloads once.
- A world that Noah has in solo now has the siege. It starts only after he places the treasure and crafts a defence.
- E2E scripts that press the old switch (`scripts/siege-e2e.ts`, `siege-mp-e2e.ts`, `mods-e2e.ts`) need an update before they run again.

## Tasks (one agent, sequential)

1. Server: list known mods, remove the PUT route, allow `code`. (M)
2. Host: `ModClient` `code` event, `HostRunner`, `NodeHost.code`. (S)
3. Browser: remove panels and switches, `activePackNames`, `mpActivePacks`, `sendCode`, `PackDef.codes`. (L)
4. Fix tests, typecheck, build the host. (M)
5. Docs. (S)
6. Proof run with screenshots. (M)
