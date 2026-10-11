package net

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"minicraft/server/internal/config"
	"minicraft/server/internal/proto"
)

func TestWorldModsRace(t *testing.T) {
	unloadDelayRestore := unloadDelay
	unloadDelay = 20 * time.Millisecond
	t.Cleanup(func() { unloadDelay = unloadDelayRestore })
	h := newHarness(t)
	w := h.world("race")
	for i := 0; i < 40; i++ {
		on := i%2 == 0
		var wg sync.WaitGroup
		wg.Add(1)
		go func() { // t.Fatal is not allowed here: report with Errorf
			defer wg.Done()
			if code := h.putMods(w.UUID, on); code != http.StatusOK {
				t.Errorf("round %d: PUT answered %d", i, code)
			}
		}()
		cl := h.dial() // the hello runs in this goroutine, at the same time as the PUT
		cl.join(humanHello(w.UUID, fmt.Sprintf("P%d", i), fmt.Sprintf("b%d", i)))
		wg.Wait()
		stored, _ := h.st.WorldMods(w.WID)
		if loaded, ok := h.srv.reg.LoadedMods(w.UUID); ok && !reflect.DeepEqual(loaded, stored) {
			t.Fatalf("round %d: the loaded world lists %v but the store holds %v", i, loaded, stored)
		}
		cl.c.CloseNow()
		eventually(t, "unload", func() bool { _, ok := h.srv.reg.LoadedMods(w.UUID); return !ok })
	}
}

func TestVersionGate(t *testing.T) {
	h := newHarness(t)
	w := h.world("gate")
	old := func() *client { cl := h.dial(); cl.send(hello(w.UUID, "Old", "b-old")); return cl } // Ver 0
	h.switchOn(w)
	if code := old().closeCode(5 * time.Second); code != proto.CloseProto {
		t.Fatalf("ver 0 in a siege world: close %d, want 4004", code)
	}
	h.putMods(w.UUID, false) // the switch goes off: the row stays, the gate lifts
	cl := old()
	if m := cl.until(proto.TWelcome, 5*time.Second, nil); m.t != proto.TWelcome {
		t.Fatal("ver 0 must be admitted after the switch goes off")
	}
}

// The refusal says "outdated" and min 4, so the page reloads once.
func TestVersionGateSaysOutdated(t *testing.T) {
	h := newHarness(t)
	w := h.world("gate-msg")
	h.switchOn(w)
	cl := h.dial()
	h2 := hello(w.UUID, "Old", "b-old")
	h2.Ver = 3
	cl.send(h2)
	if em := readErrorMsg(t, cl, 3*time.Second); em.Code != proto.CloseProto || em.Message != "outdated" || em.Min != 4 {
		t.Fatalf("error = %+v, want 4004 outdated min 4", em)
	}
}

func TestWorldModsPut(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("put")
	put := func(path string, body any, tok string) int {
		t.Helper()
		var rd *bytesReader
		if s, ok := body.(string); ok {
			rd = newBytesReader([]byte(s))
		} else {
			b, _ := json.Marshal(body)
			rd = newBytesReader(b)
		}
		req, _ := http.NewRequest(http.MethodPut, h.ts.URL+path, rd)
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	p := "/worlds/" + w.UUID + "/mods"
	nine := []string{"siege", "siege", "siege", "siege", "siege", "siege", "siege", "siege", "siege"}
	for _, c := range []struct {
		name string
		path string
		body any
		tok  string
		want int
	}{
		{"not json", p, "nope", testToken, 400},
		{"no mods field", p, map[string]any{}, testToken, 400},
		{"null mods", p, "{\"mods\":null}", testToken, 400},
		{"unknown name", p, map[string]any{"mods": []string{"nope"}}, testToken, 400},
		{"nine names", p, map[string]any{"mods": nine}, testToken, 400},
		{"unknown world", "/worlds/no-such-world/mods", map[string]any{"mods": []string{}}, testToken, 404},
		{"the mod token", p, map[string]any{"mods": []string{"siege"}}, testModToken, 401},
		{"no token", p, map[string]any{"mods": []string{"siege"}}, "", 401},
	} {
		if got := put(c.path, c.body, c.tok); got != c.want {
			t.Errorf("%s: PUT answered %d, want %d", c.name, got, c.want)
		}
	}
	if m, _ := h.st.WorldMods(w.WID); len(m) != 0 {
		t.Fatalf("a refused PUT changed the store: %v", m)
	}

	// Humans: Old runs build 3, New runs build 4. The host is connected after the switch is on.
	old := h.dial()
	oh := hello(w.UUID, "Old", "b-old")
	oh.Ver = 3
	old.join(oh)
	neo, _ := h.joinHuman(w, "New")
	res, body := h.do(http.MethodPut, "/worlds/"+w.UUID+"/mods", map[string]any{"mods": []string{"siege"}})
	var row proto.WorldListing
	json.Unmarshal(body, &row)
	if res.StatusCode != 200 || row.UUID != w.UUID || !reflect.DeepEqual(row.Mods, []string{"siege"}) {
		t.Fatalf("PUT on: %d %s", res.StatusCode, body)
	}
	em := readErrorMsg(t, old, 3*time.Second)
	if em.Message != "outdated" || em.Min != 4 {
		t.Fatalf("the build 3 client got %+v, want outdated with min 4", em)
	}
	if code := old.closeCode(3 * time.Second); code != proto.CloseProto {
		t.Fatalf("the build 3 client closed with %d, want 4004", code)
	}
	if m := neo.until(proto.TMods, 3*time.Second, nil); string(m.data) != `{"t":"mods","mods":["siege"]}` {
		t.Fatalf("mods frame = %s", m.data)
	}
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	neo.until(proto.TModReset, 3*time.Second, nil)

	// Off: the row stays with enabled = 0, every human and the host get mods, the host is closed with 4010,
	// the humans get mod-reset.
	if code := h.putMods(w.UUID, false); code != 200 {
		t.Fatalf("PUT off: %d", code)
	}
	var rows, enabled int
	if err := h.st.DB().QueryRow(`SELECT count(*), coalesce(sum(enabled),0) FROM world_mods WHERE wid = ?`, w.WID).Scan(&rows, &enabled); err != nil || rows != 1 || enabled != 0 {
		t.Fatalf("world_mods after off: rows %d enabled %d err %v, want the row kept with enabled 0", rows, enabled, err)
	}
	if m := neo.until(proto.TMods, 3*time.Second, nil); string(m.data) != `{"t":"mods","mods":[]}` {
		t.Fatalf("mods frame after off = %s", m.data)
	}
	neo.until(proto.TModReset, 3*time.Second, nil)
	host.until(proto.TMods, 3*time.Second, nil)
	if code := host.closeCode(3 * time.Second); code != proto.CloseModOff {
		t.Fatalf("the host closed with %d, want 4010", code)
	}
}

func TestWorldModsCORS(t *testing.T) {
	h := newHarness(t)
	for _, path := range []string{"/worlds/some-uuid/mods", "/mod/worlds"} {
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
	h.joinHuman(w3, "Cleo") // a human online, but the switch is off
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
	if err := json.Unmarshal(body, &rows); err != nil || len(rows) != 1 || rows[0].UUID != w1.UUID || rows[0].Name != "one" || rows[0].Humans != 1 {
		t.Fatalf("GET /mod/worlds = %s, want only world one with 1 human", body)
	}
	if code, _ := h.getWith("/mod/worlds?mod=siege", testToken); code != 401 {
		t.Fatalf("the player token answered %d, want 401", code)
	}
	if code, _ := h.getWith("/mod/worlds?mod=siege", ""); code != 401 {
		t.Fatalf("no token answered %d, want 401", code)
	}
	// The mod token has no other power: it cannot create a world or switch a mod.
	req, _ := http.NewRequest(http.MethodPut, h.ts.URL+"/worlds/"+w3.UUID+"/mods", strings.NewReader(`{"mods":["siege"]}`))
	req.Header.Set("Authorization", "Bearer "+testModToken)
	if res, err := http.DefaultClient.Do(req); err != nil || res.StatusCode != 401 {
		t.Fatalf("the mod token switched a world: %v %v", res, err)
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
