package net

// Fix pass B, items D and E: pins for the load-bearing lines of the net layer that the second reviewer of the multiplayer siege found
// untested (mutation survivors). Each test names the line it guards ("Red on:").

import (
	"net/http"
	"testing"
	"time"

	"minicraft/server/internal/config"
	"minicraft/server/internal/proto"
)

// An old tab (client version 3) with Noah's name, in a siege world while Noah (version 4) plays: refused, and it does not take Noah's
// session over first.
// Red on: the version gate running after the same-name takeover.
func TestOldTabDoesNotTakeOver(t *testing.T) {
	h := newHarness(t)
	w := h.world("pins-gate")
	h.switchOn(w)
	noah := h.dial()
	hn := hello(w.UUID, "Noah", "b-noah")
	hn.Ver = 4
	noah.send(hn)
	if m := noah.until(proto.TWelcome, 5*time.Second, nil); m.t != proto.TWelcome {
		t.Fatal("Noah ver 4 not admitted")
	}
	old := h.dial()
	ho := hello(w.UUID, "Noah", "b-old-tab")
	ho.Ver = 3
	old.send(ho)
	if code := old.closeCode(5 * time.Second); code != proto.CloseProto {
		t.Fatalf("old tab close %d, want 4004", code)
	}
	select {
	case <-noah.done:
		t.Fatalf("Noah's live session was closed (%v) by the refused old tab", noah.err)
	case <-time.After(1500 * time.Millisecond):
	}
}

// The mod token is not a player token: it gets 401 on every route that is for players. (The routes PUT /worlds/{uuid}/mods, POST /worlds and
// GET /ice are checked here; the mod routes are checked in mods_routes_test.go.)
// Red on: http.go `s.api(s.putMods)`, `s.api(s.createWorld)` or `s.api(s.iceServers)` becoming `s.apiAny(...)` (N1, N2, N3).
func TestModTokenIsRefusedOnPlayerRoutes(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("pins-routes")
	for _, c := range []struct{ method, path, body string }{
		{http.MethodPut, "/worlds/" + w.UUID + "/mods", `{"mods":["siege"]}`},
		{http.MethodPost, "/worlds", `{"name":"x","seed":1,"gen":3}`},
		{http.MethodGet, "/ice", ``},
	} {
		req, _ := http.NewRequest(c.method, h.ts.URL+c.path, newBytesReader([]byte(c.body)))
		req.Header.Set("Authorization", "Bearer "+testModToken)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusUnauthorized {
			t.Errorf("%s %s with the mod token: %d, want 401", c.method, c.path, res.StatusCode)
		}
	}
	// The player token still works on the same routes (a positive control: the 401 above is about the token, not the request).
	if code := h.putMods(w.UUID, true); code != 200 {
		t.Fatalf("PUT mods with the player token: %d", code)
	}
}

// A host that sends an `edit` frame that is not valid JSON for an edit is closed with 4003, like any bad batch: its screen would be wrong.
// Red on: conn.go routeMod, the `c.refuse(proto.CloseResync, "resync")` of a bad edit removed (N15).
func TestModHostWithABadEditIsClosed(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("pins-badedit")
	h.switchOn(w)
	h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	host.sendRaw([]byte(`{"t":"edit","cid":"not a number","ops":5}`))
	if code := host.closeCode(5 * time.Second); code != proto.CloseResync {
		t.Fatalf("a bad edit from the host: close %d, want %d", code, proto.CloseResync)
	}
}

// The 15 s of "host seen" end at exactly 15 s: 14.999999999 s after the last sighting the host is still seen, 15 s after it is not.
// Red on: hostseen.go `h.now().Sub(t) < proto.HostSeenFor` becoming `<=` (N23).
func TestHostSeenBoundaryIsExact(t *testing.T) {
	clk := newFakeClock()
	hs := newHostSeen(clk.Now)
	hs.mark("siege")
	if !hs.up("siege") {
		t.Fatal("a host just seen is not up")
	}
	clk.Advance(proto.HostSeenFor - time.Nanosecond)
	if !hs.up("siege") {
		t.Fatal("a host seen 15 s minus 1 ns ago is not up")
	}
	clk.Advance(time.Nanosecond)
	if hs.up("siege") {
		t.Fatal("a host seen exactly 15 s ago is still up")
	}
}

// When a parent turns the siege on and NO host process has been seen, the humans get `mods` and no mod-host up:true (a host that does not
// run cannot be announced as awake).
// Red on: mods.go setMods `slices.Contains(seen, n)` replaced by true (H46b).
func TestNoHostSeenWhenTheSwitchTurnsOn(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	clk := newFakeClock()
	h.srv.reg.setClock(clk.Now)
	w := h.world("pins-seen-off")
	human, _ := h.joinHuman(w, "Noah")
	if code := h.putMods(w.UUID, true); code != 200 {
		t.Fatalf("PUT on: %d", code)
	}
	human.until(proto.TMods, 3*time.Second, nil)
	for deadline := time.Now().Add(600 * time.Millisecond); time.Now().Before(deadline); {
		m, ok := human.next(100 * time.Millisecond)
		if ok && m.t == proto.TModHost {
			t.Fatalf("no host was ever seen, but the switch-on sent %s", m.data)
		}
	}
}
