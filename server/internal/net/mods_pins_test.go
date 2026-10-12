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

// The mod token is not a player token: it gets 401 on every route that is for players. (The routes POST /worlds and
// GET /ice are checked here; the mod routes are checked in mods_routes_test.go.)
// Red on: http.go `s.api(s.createWorld)` or `s.api(s.iceServers)` becoming `s.apiAny(...)` (N1, N2, N3).
func TestModTokenIsRefusedOnPlayerRoutes(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	_ = h.world("pins-routes")
	for _, c := range []struct{ method, path, body string }{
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
	// The player token still works on a route that is for players (a positive control: the 401 above is about the token, not the request).
	if code, _ := h.getWith("/worlds", testToken); code != 200 {
		t.Fatalf("GET /worlds with the player token: %d", code)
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
