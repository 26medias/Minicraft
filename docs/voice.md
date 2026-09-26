# Voice

In multiplayer, players can talk to each other. **M** turns your microphone on or off. The
player list on top of the minimap shows everyone in the world, one row each: their face, 🔊 while
they stream their microphone (🔇 otherwise), and their name. You are the first row.

The research behind the choices is [`talking-research.md`](talking-research.md).

## How it works

- **Browser to browser.** Each pair of human players has one audio-only WebRTC connection
  (`RTCPeerConnection`, no library). The audio never goes through `mcserver` or the Cloudflare
  Tunnel, which cannot carry it anyway (the tunnel does not forward UDP).
- **`mcserver` only relays the setup messages** (`voice`: offer, answer, ICE candidates) to the one
  player they are for, and remembers who is streaming (`vstate`, and `voice` in
  `welcome.players[]`). See [`protocol.md`](protocol.md).
- **Listening needs no microphone.** Each connection is negotiated once, when a player joins, with
  a send-and-receive audio slot. M only puts the microphone track into that slot or takes it out
  (`replaceTrack`), with no renegotiation. The first M asks the browser for the microphone.
- **Echo.** The microphone is opened with `echoCancellation`, `noiseSuppression` and
  `autoGainControl`, because the kids play on laptop speakers.
- **Bots** take no part: nothing is relayed to or from them, and they always show 🔇.

### Who connects to whom

For each pair, the **lower player id makes the offer**. The page that joins drives it: it offers to
every higher id listed in `welcome`, and sends `req` to every lower id, which then offers. A reload
(same player id, no `left`/`join`) goes through the same path and replaces the old connection.
Every offer carries a fresh session id (`sid`); an answer or ICE candidate for another `sid` is
stale and dropped. When a connection fails, the offerer retries after 3 s, doubling up to 60 s.

The client is `src/net/voice.ts` (`VoiceMesh`); the list is `src/ui/player-list.ts`.

### Getting through home networks: STUN and TURN

A direct connection works on most home networks. When it doesn't, the audio has to go through a
TURN relay. `GET /ice` (same token as `/worlds`) hands the browser its ICE servers:

- **Without a TURN key:** STUN only (`stun.cloudflare.com`, `stun.l.google.com`). Voice works
  whenever a direct connection is possible.
- **With a Cloudflare Realtime TURN key:** STUN plus short-lived TURN credentials (asked for 24 h,
  refreshed every 12 h; the key itself never leaves the server). Cloudflare's first 1,000 GB a
  month are free; an hour of two kids talking, fully relayed, is about 45 MB. Setup is in
  [`server/README.md`](../server/README.md#voice-turn-relay).

If `/ice` fails, the browser falls back to the same STUN list.

## When voice is not available

Voice needs `RTCPeerConnection`, `navigator.mediaDevices.getUserMedia` and a secure page (https or
localhost). A browser without them gets no voice at all: M shows "Talking doesn't work in this
browser", and the player shows 🔇 to everyone. A refused microphone shows "The microphone is
blocked. Ask a grown-up to allow it." Pressing M again while the permission prompt is open cancels
the request.

The first M, while the browser has not been asked yet, leaves pointer lock so the kid has a cursor
to click "Allow" (the pause menu opens behind the prompt) and says "Click “Allow” so your friends
can hear you". Firefox cannot report whether it will ask, so there the kid presses Esc.

## When the game ends on this screen

Time's up, a lost or fatal connection, or the tab being replaced by the same player's new tab: voice
hangs up at once and the microphone is released (the browser's recording dot goes away). The
player list is hidden on windows shorter than 480 px, where the toasts would cover it.

## Testing

- Unit: `src/net/voice.test.ts` (who offers, `req`, `sid` checks, ICE queueing, M, retries) with a
  fake `RTCPeerConnection`; `src/ui/player-list-model.test.ts`; Go
  `server/internal/hub/voice_test.go` (relay to the target only, invalid messages dropped, bots
  excluded, `vstate` relay, welcome flag, takeover reset) and `server/internal/net/ice_test.go`.
- End to end: `E14` in `scripts/mp-e2e.ts`, headless Chromium with a fake microphone (a beep).
  A and B connect; M makes each one's audio arrive at the other (bytes and audio energy from
  `getStats`) and shows 🔊 on both lists; a third player joining while both talk sees 🔊 from
  `welcome` and hears both at once; that player's tab being replaced hangs it up and shows 🔇; its
  leaving removes its row, connection and `<audio>`; M again stops the audio. Breaking the
  answerer's send direction, the `left` wiring, the welcome flag or the hang-up on a fatal close
  each turns E14 red.

## Not done (on purpose, for now)

- No proximity or 3D voice: everyone hears everyone at the same volume.
- No per-player volume or "mute this friend".
- No speaking indicator beyond the 🔊 icon.
