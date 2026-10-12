package net

import (
	"bytes"
	"encoding/json"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"minicraft/server/internal/config"
	"minicraft/server/internal/proto"
)

// No switches (2026-10-12): the route that switched a world is gone, and the row of an old switch is not read.
// Red on: the PUT route coming back (the answer is 200, not 404/405) or the list reading the world_mods table (the old off row hides the siege).
func TestNoWorldSwitch(t *testing.T) {
	h := newHarness(t)
	w := h.world("no-switch")
	res, _ := h.do(http.MethodPut, "/worlds/"+w.UUID+"/mods", map[string]any{"mods": []string{}})
	if res.StatusCode != http.StatusNotFound && res.StatusCode != http.StatusMethodNotAllowed {
		t.Fatalf("PUT /worlds/{uuid}/mods answered %d, want 404 or 405", res.StatusCode)
	}
	if _, err := h.st.DB().Exec(`INSERT INTO world_mods (wid, mod, enabled, since) VALUES (?, 'siege', 0, 1)`, w.WID); err != nil {
		t.Fatal(err)
	}
	_, b := h.do(http.MethodGet, "/worlds", nil)
	var rows []proto.WorldListing
	if err := json.Unmarshal(b, &rows); err != nil || len(rows) != 1 || !reflect.DeepEqual(rows[0].Mods, []string{"siege"}) {
		t.Fatalf("GET /worlds = %s, want the siege listed in every world", b)
	}
	cl := h.dial() // a client with no version: the server's MC_MIN_CLIENT is the only version rule
	cl.send(hello(w.UUID, "Old", "b-old"))
	wel := cl.until(proto.TWelcome, 5*time.Second, nil)
	if !bytes.Contains(wel.data, []byte(`"mods":["siege"]`)) {
		t.Fatalf("welcome = %s, want mods [siege]", wel.data)
	}
	if loaded, ok := h.srv.reg.LoadedMods(w.UUID); !ok || !reflect.DeepEqual(loaded, []string{"siege"}) {
		t.Fatalf("the loaded world lists %v, want [siege]", loaded)
	}
}

func TestWorldModsCORS(t *testing.T) {
	h := newHarness(t)
	for _, path := range []string{"/mod/worlds"} {
		req, _ := http.NewRequest(http.MethodOptions, h.ts.URL+path, nil)
		req.Header.Set("Origin", "http://localhost:5173")
		req.Header.Set("Access-Control-Request-Method", "PUT")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusNoContent {
			t.Errorf("OPTIONS %s = %d, want 204", path, res.StatusCode)
		}
		if got := res.Header.Get("Access-Control-Allow-Methods"); got != "GET, POST, PUT, OPTIONS" {
			t.Errorf("OPTIONS %s: Allow-Methods = %q", path, got)
		}
	}
}

func TestModWorldsRoute(t *testing.T) {
	plain := newHarness(t)
	if code, _ := plain.getWith("/mod/worlds?mod=siege", testModToken); code != 401 {
		t.Fatalf("with no MC_MOD_TOKEN the route answered %d, want 401", code)
	}

	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	h.srv.reg.setClock(newFakeClock().Now)
	w1, w2, w3, w4 := h.world("one"), h.world("two"), h.world("three"), h.world("four")
	h.switchOn(w1)
	h.switchOn(w2)
	h.switchOn(w4)
	human, _ := h.joinHuman(w1, "Noah") // listed, loaded, a human online: the only row
	gone, _ := h.joinHuman(w2, "Ben")   // listed and loaded, but the human leaves
	gone.c.CloseNow()
	eventually(t, "no human in two", func() bool { return h.srv.reg.HumansOnline(w2.UUID) == 0 })
	h.joinHuman(w3, "Cleo") // a human online: listed too, there is no switch
	// w4: listed, never loaded.
	bot := h.dial()
	bh := humanHello(w1.UUID, "Robo", "b-bot")
	bh.Bot = true
	bot.join(bh) // a bot is not a human

	var rows []struct {
		UUID   string `json:"uuid"`
		Name   string `json:"name"`
		Humans int    `json:"humans"`
	}
	body := h.getModWorlds(testModToken)
	if err := json.Unmarshal(body, &rows); err != nil || len(rows) != 2 {
		t.Fatalf("GET /mod/worlds = %s, want worlds one and three with 1 human each", body)
	}
	for _, r := range rows {
		if (r.UUID != w1.UUID && r.UUID != w3.UUID) || r.Humans != 1 {
			t.Fatalf("GET /mod/worlds = %s, want worlds one and three with 1 human each", body)
		}
	}
	if code, _ := h.getWith("/mod/worlds?mod=siege", testToken); code != 401 {
		t.Fatalf("the player token answered %d, want 401", code)
	}
	if code, _ := h.getWith("/mod/worlds?mod=siege", ""); code != 401 {
		t.Fatalf("no token answered %d, want 401", code)
	}
	if code, b := h.getWith("/mod/worlds?mod=nope", testModToken); code != 200 || strings.TrimSpace(string(b)) != "[]" {
		t.Fatalf("unknown mod: %d %s, want 200 []", code, b)
	}
	if code, b := h.getWith("/mod/worlds", testModToken); code != 200 || strings.TrimSpace(string(b)) != "[]" {
		t.Fatalf("no mod parameter: %d %s, want 200 []", code, b)
	}

	// A call for an unknown mod does not mark anything seen; one for the siege does.
	h2 := newHarnessCfg(t, config.Config{ModToken: testModToken})
	h2.srv.reg.setClock(newFakeClock().Now)
	w := h2.world("marks")
	h2.switchOn(w)
	hm, _ := h2.joinHuman(w, "Noah")
	h2.getWith("/mod/worlds?mod=nope", testModToken)
	h2.srv.reg.tickHosts()
	if m, ok := hm.next(300 * time.Millisecond); ok && m.t == proto.TModHost {
		t.Fatal("a poll for an unknown mod marked the siege seen")
	}
	h2.getModWorlds(testModToken)
	h2.srv.reg.tickHosts()
	hm.until(proto.TModHost, 3*time.Second, nil)
	_ = human
}

// The mod storage end to end (spec C §4.4): a write reaches the disk with the cells, survives an unload and a
// reload, and comes back to the host as one forced mod-store frame per scope, after the snapshot.
func TestModStore(t *testing.T) {
	unloadDelayRestore := unloadDelay
	unloadDelay = 50 * time.Millisecond
	t.Cleanup(func() { unloadDelay = unloadDelayRestore })
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("store")
	h.switchOn(w)
	noah, _ := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	host.send(proto.ModSet{T: proto.TModSet, Mod: "siege", Scope: "", Key: "ammo", Value: json.RawMessage(`{"v":9}`), Rid: 1})
	host.send(proto.ModSet{T: proto.TModSet, Mod: "siege", Scope: "noah", Key: "director", Value: json.RawMessage(`{"wave":4}`), Rid: 2})
	host.send(proto.ModSet{T: proto.TModSet, Mod: "siege", Scope: "stranger", Key: "k", Value: json.RawMessage(`1`), Rid: 3})
	ack := host.until(proto.TModAck, 3*time.Second, nil) // the only ack is the refusal
	if !bytes.Contains(ack.data, []byte(`"rid":3,`)) || !bytes.Contains(ack.data, []byte(`"err":"bad-scope"`)) {
		t.Fatalf("ack = %s, want the bad-scope refusal of rid 3", ack.data)
	}
	// Reload: everybody leaves, the world unloads (its final flush reaches the store), and it loads again.
	noah.c.CloseNow()
	eventually(t, "unload", func() bool { _, ok := h.srv.reg.LoadedMods(w.UUID); return !ok })
	rows, err := h.st.LoadModStore(w.WID)
	if err != nil || rows["siege"][""]["ammo"] != `{"v":9}` || rows["siege"]["noah"]["director"] != `{"wave":4}` || len(rows["siege"]) != 2 {
		t.Fatalf("the store holds %v (%v), want both writes", rows, err)
	}
	noah2, _ := h.joinHuman(w, "Noah")
	_ = noah2
	host2 := h.dialMod()
	host2.send(modHello(w.UUID, "host"))
	host2.until(proto.TWelcome, 3*time.Second, nil)
	bin, ok := host2.next(3 * time.Second)
	if !ok || !bin.bin {
		t.Fatal("the snapshot must follow the welcome")
	}
	var pages []proto.ModStore
	for len(pages) < 2 {
		m := host2.until(proto.TModStore, 3*time.Second, nil)
		var p proto.ModStore
		json.Unmarshal(m.data, &p)
		pages = append(pages, p)
	}
	if pages[0].Scope != "" || string(pages[0].Data) != `{"ammo":{"v":9}}` || pages[1].Scope != "noah" || string(pages[1].Data) != `{"director":{"wave":4}}` {
		t.Fatalf("pages = %+v, want the world scope and noah", pages)
	}
	// A delete reaches the disk too.
	host2.send(proto.ModSet{T: proto.TModSet, Mod: "siege", Scope: "", Key: "ammo", Value: json.RawMessage(`null`), Rid: 4})
	eventually(t, "the delete on disk", func() bool {
		r, _ := h.st.LoadModStore(w.WID)
		return len(r["siege"][""]) == 0
	})
}
