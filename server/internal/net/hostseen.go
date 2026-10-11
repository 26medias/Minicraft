package net

import (
	"sort"
	"sync"
	"time"

	"minicraft/server/internal/hub"
	"minicraft/server/internal/proto"
)

// hostSeen is the "host seen" state of the mods (spec C §5, C32). A host process is *seen* from a poll of
// GET /mod/worlds or a connection until proto.HostSeenFor after the last of them: a connected host is seen for
// as long as it is connected, and its 15 s start when the connection ends. It has its own mutex: the HTTP poll,
// the registry's 1 s ticker and the worlds' goroutines all touch it.
//
// `pub` is the state the humans were last told (welcome.hosts and mod-host): false at start, so the first poll
// after a server start flips it to true and sends mod-host up:true. A human who joined before that poll has
// hosts: [] and needs the frame.
type hostSeen struct {
	mu    sync.Mutex
	now   func() time.Time
	last  map[string]time.Time
	conns map[string]int
	pub   map[string]bool
}

func newHostSeen(now func() time.Time) *hostSeen {
	return &hostSeen{now: now, last: map[string]time.Time{}, conns: map[string]int{}, pub: map[string]bool{}}
}

// mark records a poll of the mod.
func (h *hostSeen) mark(mod string) {
	h.mu.Lock()
	h.last[mod] = h.now()
	h.mu.Unlock()
}

// connect and disconnect bracket a host's connection. Both count as a sighting.
func (h *hostSeen) connect(mod string) {
	h.mu.Lock()
	h.conns[mod]++
	h.last[mod] = h.now()
	h.mu.Unlock()
}

func (h *hostSeen) disconnect(mod string) {
	h.mu.Lock()
	h.conns[mod]--
	h.last[mod] = h.now()
	h.mu.Unlock()
}

func (h *hostSeen) upLocked(mod string) bool {
	if h.conns[mod] > 0 {
		return true
	}
	t, ok := h.last[mod]
	return ok && h.now().Sub(t) < proto.HostSeenFor
}

// up reports whether the mod's host is seen now.
func (h *hostSeen) up(mod string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.upLocked(mod)
}

// published lists the mods whose published state is up (welcome.hosts), sorted.
func (h *hostSeen) published() []string {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := []string{}
	for m, up := range h.pub {
		if up {
			out = append(out, m)
		}
	}
	sort.Strings(out)
	return out
}

type hostFlip struct {
	mod string
	up  bool
}

// flips compares the seen state of each known mod with the published one, publishes the difference and returns it.
func (h *hostSeen) flips() []hostFlip {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []hostFlip
	for _, p := range proto.ModPacks {
		if up := h.upLocked(p.Name); up != h.pub[p.Name] {
			h.pub[p.Name] = up
			out = append(out, hostFlip{p.Name, up})
		}
	}
	return out
}

// tickHosts is one pass of the registry's 1 s host ticker: it sends mod-host to the humans of each world that
// lists a mod whose seen state changed. Tests call it directly.
func (r *Registry) tickHosts() {
	flips := r.seen.flips()
	if len(flips) == 0 {
		return
	}
	r.mu.Lock()
	if r.closed {
		r.mu.Unlock()
		return
	}
	type target struct {
		w *hub.World
		f hostFlip
	}
	var targets []target
	for _, e := range r.loaded {
		for _, f := range flips {
			if e.w.HasMod(f.mod) {
				targets = append(targets, target{e.w, f})
			}
		}
	}
	r.mu.Unlock()
	for _, t := range targets {
		t.w.Submit(hub.CmdModHost{Mod: t.f.mod, Up: t.f.up})
	}
}

// hostLoop runs tickHosts every second until the registry stops.
func (r *Registry) hostLoop() {
	tk := time.NewTicker(time.Second)
	defer tk.Stop()
	for {
		select {
		case <-tk.C:
			r.tickHosts()
		case <-r.hostStop:
			return
		}
	}
}

// ModWorlds lists the loaded worlds that list the mod and have a human online: what the host polls.
func (r *Registry) ModWorlds(mod string) []modWorldRow {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []modWorldRow{}
	for uuid, e := range r.loaded {
		if e.w.HasMod(mod) && e.w.HumanCount() > 0 {
			out = append(out, modWorldRow{UUID: uuid, Name: e.w.Name(), Humans: e.w.HumanCount()})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].UUID < out[j].UUID })
	return out
}

type modWorldRow struct {
	UUID   string `json:"uuid"`
	Name   string `json:"name"`
	Humans int    `json:"humans"`
}
