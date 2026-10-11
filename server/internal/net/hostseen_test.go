package net

import (
	"bytes"
	"testing"
	"time"

	"minicraft/server/internal/config"
	"minicraft/server/internal/proto"
)

func TestHostSeen(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	clk := newFakeClock()
	h.srv.reg.setClock(clk.Now)
	w := h.world("seen")
	h.switchOn(w)
	human, wel := h.joinHuman(w, "Noah")
	if len(wel.Hosts) != 0 {
		t.Fatalf("hosts = %v before any host, want []", wel.Hosts)
	}
	upOf := func(m msg) bool { return bytes.Contains(m.data, []byte(`"up":true`)) }
	h.getModWorlds(testModToken) // the first poll after the server start flips seen false -> true
	h.srv.reg.tickHosts()
	if m := human.until(proto.TModHost, 3*time.Second, nil); !upOf(m) {
		t.Fatal("the first poll must send mod-host up:true (a human who joined with hosts: [] needs it)")
	}
	clk.Advance(14 * time.Second)
	h.srv.reg.tickHosts()
	if m, ok := human.next(300 * time.Millisecond); ok && m.t == proto.TModHost {
		t.Fatal("14 s without a poll must not flip the host")
	}
	clk.Advance(2 * time.Second) // 16 s
	h.srv.reg.tickHosts()
	if m := human.until(proto.TModHost, 3*time.Second, nil); upOf(m) {
		t.Fatal("mod-host must be up:false after 15 s with no poll")
	}
	h.getModWorlds(testModToken)
	h.srv.reg.tickHosts()
	if m := human.until(proto.TModHost, 3*time.Second, nil); !upOf(m) {
		t.Fatal("the next poll must send up:true")
	}
	late, lwel := h.joinHuman(w, "Ben") // a human who joins now sees the host in welcome.hosts
	_ = late
	if len(lwel.Hosts) != 1 || lwel.Hosts[0] != "siege" {
		t.Fatalf("welcome.hosts = %v, want [siege]", lwel.Hosts)
	}
}

// A human who is online when a parent turns the world switch on joined with hosts: [] (the world listed no mod, so no host was
// "enabled" for it). The host has been seen for a long time, so no flip comes. The switch-on itself must tell him: mod-host up:true.
func TestHostSeenWhenTheSwitchTurnsOn(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	clk := newFakeClock()
	h.srv.reg.setClock(clk.Now)
	w := h.world("seen-on")
	human, wel := h.joinHuman(w, "Noah") // the switch is off
	if len(wel.Hosts) != 0 {
		t.Fatalf("hosts = %v, want []", wel.Hosts)
	}
	h.getModWorlds(testModToken) // the host is seen (it polls)
	h.srv.reg.tickHosts()
	if m, ok := human.next(300 * time.Millisecond); ok && m.t == proto.TModHost {
		t.Fatalf("the world lists no mod, so no mod-host is due: %s", m.data)
	}
	if code := h.putMods(w.UUID, true); code != 200 {
		t.Fatalf("PUT on: %d", code)
	}
	human.until(proto.TMods, 3*time.Second, nil)
	if m := human.until(proto.TModHost, 3*time.Second, nil); !bytes.Contains(m.data, []byte(`"up":true`)) || !bytes.Contains(m.data, []byte(`"mod":"siege"`)) {
		t.Fatalf("the switch-on must send mod-host up:true for a host that is seen, got %s", m.data)
	}
}

// A connected host stays seen with no poll at all (a host that is connected does not poll), and its 15 s start
// when the connection ends.
func TestHostSeenWhileConnected(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	clk := newFakeClock()
	h.srv.reg.setClock(clk.Now)
	w := h.world("seen-conn")
	h.switchOn(w)
	human, _ := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	h.srv.reg.tickHosts()
	if m := human.until(proto.TModHost, 3*time.Second, nil); !bytes.Contains(m.data, []byte(`"up":true`)) {
		t.Fatal("a connection must flip the host to seen")
	}
	clk.Advance(5 * time.Minute)
	h.srv.reg.tickHosts()
	if m, ok := human.next(300 * time.Millisecond); ok && m.t == proto.TModHost {
		t.Fatalf("a connected host went unseen: %s", m.data)
	}
	host.c.CloseNow()
	eventually(t, "the host connection to end", func() bool { return !h.srv.reg.hostConnected("siege") })
	clk.Advance(14 * time.Second)
	h.srv.reg.tickHosts()
	if m, ok := human.next(300 * time.Millisecond); ok && m.t == proto.TModHost {
		t.Fatalf("the 15 s must start at the close, but the host flipped after 14 s: %s", m.data)
	}
	clk.Advance(2 * time.Second)
	h.srv.reg.tickHosts()
	if m := human.until(proto.TModHost, 3*time.Second, nil); bytes.Contains(m.data, []byte(`"up":true`)) {
		t.Fatal("15 s after the close the host must be unseen")
	}
}

// mod-reset goes to every human when the host's connection opens, closes, and is taken over.
func TestModResetOnOpenCloseTakeover(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("reset")
	h.switchOn(w)
	human, _ := h.joinHuman(w, "Noah")
	a := h.dialMod()
	a.join(modHello(w.UUID, "host"))
	human.until(proto.TModReset, 3*time.Second, nil) // open
	b := h.dialMod()
	b.join(modHello(w.UUID, "host")) // same bid: takeover
	if code := a.closeCode(3 * time.Second); code != proto.CloseReplaced {
		t.Fatalf("taken-over connection closed with %d, want 4001", code)
	}
	human.until(proto.TModReset, 3*time.Second, nil) // takeover
	b.c.CloseNow()
	human.until(proto.TModReset, 3*time.Second, nil) // close
	// The late leave of the replaced connection must not have sent a reset of its own: exactly nothing more arrives.
	if m, ok := human.next(300 * time.Millisecond); ok && m.t == proto.TModReset {
		t.Fatalf("a stray mod-reset: %s", m.data)
	}
}

// hostConnected is a test accessor: whether a host connection of the mod is open.
func (r *Registry) hostConnected(mod string) bool {
	r.seen.mu.Lock()
	defer r.seen.mu.Unlock()
	return r.seen.conns[mod] > 0
}
