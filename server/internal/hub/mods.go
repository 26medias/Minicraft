package hub

import (
	"encoding/json"
	"slices"
	"sort"
	"time"

	"minicraft/server/internal/proto"
)

// Mods (docs/superpowers/specs/2026-10-10-siege-multiplayer-design.md §4.2): a mod host is a connection
// that is not a player. It lives in World.mods, never in World.players, so every count, list, voice
// target and spawn target ignores it. Everything here runs in run() unless a comment says otherwise.

// modConn is the one live connection of a mod in a world.
type modConn struct {
	name   string
	bid    string
	sender Sender
}

// WithMods starts the world with the mod names its world switch enables (the registry passes the stored list).
func WithMods(names []string) Option {
	return func(w *World) { w.setModList(names) }
}

// WithClock sets the world's clock (the edit budget, the frame rate, the mod-lose gap and the reserve read it).
// The registry passes its own, so a test sets one clock for every world.
func WithClock(now func() time.Time) Option {
	return func(w *World) { w.now = now }
}

// WithHosts sets the function that tells the welcome which mods have a host process seen now (spec C §5).
// The result is cut to the world's enabled mods. A nil function means no host is seen.
func WithHosts(f func() []string) Option {
	return func(w *World) { w.hosts = f }
}

func (w *World) setModList(names []string) {
	l := slices.Clone(names)
	if l == nil {
		l = []string{}
	}
	sort.Strings(l)
	w.modList.Store(&l)
}

// Mods lists the mod names the world switch enables. It is never nil, and the caller may keep the slice. The
// list lives in an atomic pointer: Registry.Join reads it under Registry.mu while SetMods writes it in run().
func (w *World) Mods() []string {
	if p := w.modList.Load(); p != nil {
		return slices.Clone(*p)
	}
	return []string{}
}

// HasMod reports whether the world switch enables the mod.
func (w *World) HasMod(name string) bool {
	if p := w.modList.Load(); p != nil {
		return slices.Contains(*p, name)
	}
	return false
}

// hostsNow is welcome.hosts: the mods with a host seen, cut to the enabled ones. Never nil.
func (w *World) hostsNow() []string {
	out := []string{}
	if w.hosts == nil {
		return out
	}
	for _, m := range w.hosts() {
		if w.HasMod(m) && !slices.Contains(out, m) {
			out = append(out, m)
		}
	}
	sort.Strings(out)
	return out
}

// ── commands ──

// CmdModLeave says the mod's connection ended: the world forgets it and sends mod-reset to every human.
// Conn.serve and route assume a player id, so the mod needs its own leave path.
type CmdModLeave struct{ S Sender }

type cmdModJoin struct {
	hello proto.Hello
	s     Sender
	reply chan error
}

// JoinMod registers a mod host (spec C §4.2). It never loads a world. The refusals are JoinErrors: 4010 when
// the pack is unknown, the world switch is off or no human is online; 4009 for another bid. The same bid takes
// over (the old connection gets 4001). On success the welcome, the snapshot and the stored mod pages have
// been queued on s, and every human has had a mod-reset.
func (w *World) JoinMod(h proto.Hello, s Sender) error {
	c := cmdModJoin{hello: h, s: s, reply: make(chan error, 1)}
	if !w.send(c) {
		return ErrStopped
	}
	err, aerr := await(w, c.reply)
	if aerr != nil {
		return aerr
	}
	return err
}

func (w *World) modJoin(c cmdModJoin) {
	name := c.hello.Mod
	if _, known := knownPack(name); !known || !w.HasMod(name) || w.humanCount.Load() == 0 {
		c.reply <- &JoinError{Code: proto.CloseModOff, Message: "mod_off"}
		return
	}
	old := w.mods[name]
	if old != nil && old.bid != c.hello.Bid {
		c.reply <- &JoinError{Code: proto.CloseNameTaken, Message: "name_taken"}
		return
	}
	if !c.s.Send(w.modWelcome()) {
		c.reply <- &JoinError{Code: proto.CloseSlow, Message: "slow"}
		return
	}
	c.s.SendSnapshot(proto.EncodeSnapshot(w.seq, w.cellSlice()))
	for _, pg := range w.modStorePages(name) {
		c.s.SendForced(pg)
	}
	if old != nil {
		old.sender.Kick(proto.CloseReplaced, "replaced") // the takeover; its late CmdModLeave is stale
	}
	w.mods[name] = &modConn{name: name, bid: c.hello.Bid, sender: c.s}
	w.toHumans(enc(proto.ModReset{T: proto.TModReset, Mod: name}))
	c.reply <- nil
}

// modWelcome is the mod's welcome: you is 0, the extras are empty, and players lists everyone online (the host
// reads each player's key, and the bot flag to leave bots out of its roster).
func (w *World) modWelcome() []byte {
	return enc(proto.Welcome{
		T: proto.TWelcome, You: 0,
		World: proto.WorldInfo{UUID: w.row.UUID, Name: w.row.Name, Seed: w.row.Seed, Gen: w.row.Gen, Height: w.row.Height, MustMine: w.row.MustMine},
		Spawn: proto.Spawn{Mode: proto.SpawnFirst}, Extras: []byte(`{}`),
		Players: w.infos(0), Seq: w.seq, CatalogMax: proto.CatalogMax,
		Kingdoms: w.kingdomList(),
		Mods:     w.Mods(), Hosts: w.hostsNow(),
	})
}

func knownPack(name string) (proto.ModPack, bool) {
	for _, p := range proto.ModPacks {
		if p.Name == name {
			return p, true
		}
	}
	return proto.ModPack{}, false
}

// modBySender is the mod connection s belongs to, or nil (a stale reader after a takeover or a drop).
func (w *World) modBySender(s Sender) *modConn {
	for _, m := range w.mods {
		if m.sender == s {
			return m
		}
	}
	return nil
}

func (w *World) modLeave(c CmdModLeave) {
	if m := w.modBySender(c.S); m != nil {
		delete(w.mods, m.name)
		w.toHumans(enc(proto.ModReset{T: proto.TModReset, Mod: m.name}))
	}
}

// dropMod kicks a mod's connection, forgets it and sends mod-reset to every human, so no client keeps a ghost.
func (w *World) dropMod(m *modConn, code int, reason string) {
	if w.mods[m.name] != m {
		return
	}
	m.sender.Kick(code, reason)
	delete(w.mods, m.name)
	w.toHumans(enc(proto.ModReset{T: proto.TModReset, Mod: m.name}))
}

// toMods sends msg to every mod connection. A mod whose queue is full is kicked 4002 and forgotten, like a slow
// player; the world never waits on it.
func (w *World) toMods(msg []byte) {
	for _, m := range w.mods {
		if !m.sender.Send(msg) {
			w.dropMod(m, proto.CloseSlow, "slow")
		}
	}
}

// toHumans sends msg to every online player that is not a bot.
func (w *World) toHumans(msg []byte) {
	var slow []*Player
	for _, p := range w.players {
		if !p.Bot && !p.sender.Send(msg) {
			slow = append(slow, p)
		}
	}
	w.dropAll(slow)
}

// broadcastAll is broadcast plus the mod connections: the frames a mod host needs (edit, join, left,
// kingdom, kingdom-gone). Never fx, voice, vstate, leaving, extras or tags.
func (w *World) broadcastAll(msg []byte, except int) {
	w.broadcast(msg, except)
	w.toMods(msg)
}

// stopMods closes every mod connection with 1001 when the world unloads.
func (w *World) stopMods() {
	for name, m := range w.mods {
		m.sender.Kick(1001, "world stopped")
		delete(w.mods, name)
	}
}

// tickMods sends the mod hosts the poses of the online humans, every tick while any human is online (even one
// human: the host needs the poses to place a window and a wave). A bot's pose is not sent.
func (w *World) tickMods() {
	if len(w.mods) == 0 || w.humanCount.Load() == 0 {
		return
	}
	poses := make([][6]float64, 0, len(w.players))
	for _, p := range w.players {
		if !p.Bot && p.HasPos {
			poses = append(poses, [6]float64{float64(p.ID), round(p.X, 100), round(p.Y, 100), round(p.Z, 100), round(p.Yaw, 1000), round(p.Pitch, 1000)})
		}
	}
	w.toMods(enc(proto.Tick{T: proto.TTick, Poses: poses}))
}

// ── the world switch (spec C §4.3) ──

type cmdSetMods struct {
	names []string
	reply chan struct{}
}

// SetMods applies a new enabled list (the registry has stored the rows already). It waits for run() to apply
// it, so the list Mods() returns is the new one when it comes back. When a name turns on, every client below
// proto.MinClientWithMods is kicked ("outdated", min 4) before the humans and the host get `mods`. When a name
// turns off, the host is closed with 4010 and every human gets mod-reset.
func (w *World) SetMods(names []string) {
	c := cmdSetMods{names: names, reply: make(chan struct{}, 1)}
	if !w.send(c) {
		return
	}
	await(w, c.reply)
}

func (w *World) setMods(names []string) {
	before := w.Mods()
	w.setModList(names)
	now := w.Mods()
	turnedOn, turnedOff := false, []string{}
	for _, n := range now {
		if !slices.Contains(before, n) {
			turnedOn = true
		}
	}
	for _, n := range before {
		if !slices.Contains(now, n) {
			turnedOff = append(turnedOff, n)
		}
	}
	if turnedOn {
		var old []*Player
		for _, p := range w.players {
			if p.Ver < proto.MinClientWithMods {
				old = append(old, p)
			}
		}
		for _, p := range old {
			w.dropOutdated(p)
		}
	}
	msg := enc(proto.Mods{T: proto.TMods, Mods: now})
	w.toHumans(msg)
	w.toMods(msg)
	// A human who is online joined with hosts: [] (the world listed no mod then). A host that is seen for a while sends no flip, so
	// the switch-on tells him itself.
	seen := w.hostsNow()
	for _, n := range now {
		if !slices.Contains(before, n) && slices.Contains(seen, n) {
			w.toHumans(enc(proto.ModHost{T: proto.TModHost, Mod: n, Up: true}))
		}
	}
	for _, n := range turnedOff {
		if m := w.mods[n]; m != nil {
			w.dropMod(m, proto.CloseModOff, "mod_off") // sends mod-reset
		} else {
			w.toHumans(enc(proto.ModReset{T: proto.TModReset, Mod: n}))
		}
	}
}

// dropOutdated kicks a player whose client cannot read the mod frames: the "outdated" error with the minimum
// version (the page reloads once), then the close, then the usual removal.
func (w *World) dropOutdated(p *Player) {
	p.sender.Send(enc(proto.ErrorMsg{T: proto.TError, Code: proto.CloseProto, Message: "outdated", Min: proto.MinClientWithMods}))
	p.sender.Kick(proto.CloseProto, "outdated")
	w.remove(p)
	w.broadcastAll(enc(proto.Left{T: proto.TLeft, ID: p.ID}), 0)
}

// ── `mod` frames (spec C §4.2, §5) ──

// CmdModFrame is a `mod` frame from the mod connection, as the reader got it. The world checks it.
type CmdModFrame struct {
	S   Sender
	Raw []byte
}

// CmdModHost tells the humans that a mod's host process was seen again or not seen for 15 s (the registry sends it).
type CmdModHost struct {
	Mod string
	Up  bool
}

type cmdHasHost struct {
	mod   string
	reply chan bool
}

// HasHost reports whether a host connection of the mod is registered in this world. It asks run(), so it also
// works as a barrier: every command submitted before it has been handled when it returns.
func (w *World) HasHost(mod string) bool {
	c := cmdHasHost{mod: mod, reply: make(chan bool, 1)}
	if !w.send(c) {
		return false
	}
	v, _ := await(w, c.reply)
	return v
}

// Name is the world's display name.
func (w *World) Name() string { return w.row.Name }

// modFrame relays one `mod` frame. The server reads the envelope and nothing of `ev` (C13) but its shape: a
// JSON array. The host is closed with 1008, and every human gets mod-reset (so no client keeps a ghost mob),
// for a frame over 64 KiB, an `ev` that is not an array, or a rate over 256 KiB a second (burst 512 KiB).
// A frame for another mod name is ignored. `to` must be a human online, else the frame is dropped; a frame with
// no `to` goes to every human, never to a bot. `to` is cut before the relay.
func (w *World) modFrame(c CmdModFrame) {
	m := w.modBySender(c.S)
	if m == nil {
		return
	}
	if len(c.Raw) > proto.MaxModFrameBytes {
		w.dropMod(m, 1008, "mod frame too big")
		return
	}
	var f proto.ModFrame
	if json.Unmarshal(c.Raw, &f) != nil || !isJSONArray(f.Ev) {
		w.dropMod(m, 1008, "bad mod frame")
		return
	}
	if !w.modBytes.take(w.now(), float64(len(c.Raw))) {
		w.dropMod(m, 1008, "mod frame rate")
		return
	}
	if f.Mod != m.name {
		return
	}
	out := enc(proto.ModFrame{T: proto.TMod, Mod: m.name, N: f.N, Ev: f.Ev})
	if f.To != 0 {
		if p := w.players[f.To]; p != nil && !p.Bot && !p.sender.Send(out) {
			w.dropAll([]*Player{p})
		}
		return
	}
	w.toHumans(out)
}

// isJSONArray reports whether raw is a (valid, since it was decoded) JSON array.
func isJSONArray(raw json.RawMessage) bool {
	for _, b := range raw {
		switch b {
		case ' ', '\t', '\r', '\n':
			continue
		}
		return b == '['
	}
	return false
}
