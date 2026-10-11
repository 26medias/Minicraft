package net

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"minicraft/server/internal/config"
	"minicraft/server/internal/proto"
)

// Tests added by the independent C1 review. Each pins a rule that a mutation broke without a red test.

// PUT /worlds/{uuid}/mods reads at most 4096 bytes of body (spec C plan C1.2).
func TestReviewPutModsBodyCap(t *testing.T) {
	h := newHarness(t)
	w := h.world("cap")
	res, b := h.do(http.MethodPut, "/worlds/"+w.UUID+"/mods", map[string]any{"mods": []string{"siege"}, "pad": strings.Repeat("x", 5000)})
	if res.StatusCode != http.StatusBadRequest {
		t.Fatalf("a 5 KB body: %d %s, want 400", res.StatusCode, b)
	}
	if mods, _ := h.st.WorldMods(w.WID); len(mods) != 0 {
		t.Fatalf("the oversize PUT changed the switch: %v", mods)
	}
}

// The host's player-only frames (pos, fx, extras, leaving, voice, vstate, tag-set, mod-up) are dropped and the
// connection stays open (spec C §4.2 table). Nothing reaches the human.
func TestReviewHostPlayerFramesDropped(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("drop")
	h.switchOn(w)
	human, _ := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	frameTypes(human, 300*time.Millisecond) // the mod-reset of the open
	for _, raw := range []string{
		`{"t":"pos","x":1,"y":70,"z":1}`,
		`{"t":"fx","kind":"mine","x":5,"y":70,"z":5}`,
		`{"t":"extras","data":{"inventory":[]}}`,
		`{"t":"leaving","secondsLeft":30}`,
		`{"t":"voice","to":1,"kind":"req"}`,
		`{"t":"vstate","on":true,"ready":true}`,
		`{"t":"tag-set","rid":1,"box":[0,0,0,1,1,1],"label":"x"}`,
		`{"t":"mod-up","mod":"siege","kind":"state","data":{"on":true}}`,
		`{"t":"no-such-frame"}`,
	} {
		host.sendRaw([]byte(raw))
	}
	host.send(proto.Ping{T: proto.TPing})
	select {
	case <-host.done:
		t.Fatalf("the host was closed: %v", host.err)
	case <-time.After(500 * time.Millisecond):
	}
	var got []string
	for _, ty := range frameTypes(human, 300*time.Millisecond) {
		if ty != proto.TModHost { // the 1 s host-seen ticker runs on the real clock
			got = append(got, ty)
		}
	}
	if len(got) != 0 {
		t.Fatalf("the human got %v from the host's player-only frames, want nothing", got)
	}
	// The host still works: a mod frame reaches the human.
	host.sendRaw([]byte(`{"t":"mod","mod":"siege","n":1,"ev":[["mh",1]]}`))
	m := human.until(proto.TMod, 3*time.Second, nil)
	var f proto.ModFrame
	if json.Unmarshal(m.data, &f) != nil || !bytes.Equal(f.Ev, []byte(`[["mh",1]]`)) {
		t.Fatalf("mod frame = %s", m.data)
	}
}
