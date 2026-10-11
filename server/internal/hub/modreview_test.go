package hub

import (
	"encoding/json"
	"testing"
	"time"

	"minicraft/server/internal/proto"
)

// Tests added by the independent C1 review. Each pins a rule that a mutation broke without a red test.

// The owner's `lo` frame is the server's own frame, not a host tick: n is 0 (spec C §4.5 step 4).
func TestReviewLoFrameNIsZero(t *testing.T) {
	r := newLoseRig(t, 64, nil)
	if a := r.lose("noah", "Next time.", [3]int{100, 64, 100}); !a.Ok {
		t.Fatalf("ack = %+v", a)
	}
	frames := modFramesOf(r.noah)
	if len(frames) != 1 {
		t.Fatalf("Noah got %d mod frames, want 1", len(frames))
	}
	var f proto.ModFrame
	if err := json.Unmarshal(frames[0].data, &f); err != nil {
		t.Fatal(err)
	}
	if f.N != 0 || f.Mod != "siege" || string(f.Ev) != `[["lo","Next time."]]` {
		t.Fatalf("lo frame = %s, want n 0, mod siege, ev [[\"lo\",\"Next time.\"]]", frames[0].data)
	}
}

// mod-up: burst 8, then 4 a second (spec C §5). The net test sends one burst only, so the refill rate is not pinned.
func TestReviewModUpRefillRate(t *testing.T) {
	clk := &testClock{t: time.Unix(1_700_000_000, 0)}
	w, host, humans, ids := newModWorld(t, clk)
	upsOf := func() int {
		n := 0
		for _, m := range host.all() {
			if !m.bin && typeOf(m.data) == proto.TModUp {
				n++
			}
		}
		return n
	}
	raw := []byte(`{"t":"mod-up","mod":"siege","kind":"state","data":{"on":true,"away":false,"research":[],"fresh":false}}`)
	send := func(k int) {
		for i := 0; i < k; i++ {
			w.Submit(CmdModUp{ID: ids["Noah"], S: humans["Noah"], Raw: raw})
		}
		w.Online()
	}
	send(20)
	if n := upsOf(); n != proto.ModUpBurst {
		t.Fatalf("a burst of 20 relayed %d, want %d", n, proto.ModUpBurst)
	}
	clk.Advance(time.Second)
	send(20)
	if n := upsOf() - proto.ModUpBurst; n != proto.ModUpPerSec {
		t.Fatalf("one second later 20 more relayed %d, want %d", n, proto.ModUpPerSec)
	}
	if len(humans["Noah"].kicked()) != 0 {
		t.Fatalf("Noah was kicked: %v", humans["Noah"].kicked())
	}
}

// The host's tick carries human poses only (spec C §4.2: "human poses"). A bot's pose is not sent.
func TestReviewHostTickHasNoBotPose(t *testing.T) {
	clk := &testClock{t: time.Unix(1_700_000_000, 0)}
	w, host, humans, ids := newModWorld(t, clk)
	w.Submit(CmdPos{ID: ids["Noah"], S: humans["Noah"], Pos: proto.Pos{T: proto.TPos, X: 1, Y: 70, Z: 1}})
	w.Submit(CmdPos{ID: ids["Robo"], S: humans["Robo"], Pos: proto.Pos{T: proto.TPos, X: 9, Y: 70, Z: 9}})
	w.Submit(CmdTick{})
	w.Online()
	var last proto.Tick
	seen := false
	for _, m := range host.all() {
		if !m.bin && typeOf(m.data) == proto.TTick {
			json.Unmarshal(m.data, &last)
			seen = true
		}
	}
	if !seen {
		t.Fatal("the host got no tick")
	}
	for _, p := range last.Poses {
		if int(p[0]) == ids["Robo"] {
			t.Fatalf("the host tick holds the bot's pose: %v", last.Poses)
		}
	}
	if len(last.Poses) != 1 || int(last.Poses[0][0]) != ids["Noah"] {
		t.Fatalf("host tick poses = %v, want only Noah (%d)", last.Poses, ids["Noah"])
	}
}

// welcome.hosts lists only the mods the world switch enables (spec C §5), even when the host is seen.
func TestReviewWelcomeHostsCutToEnabled(t *testing.T) {
	w := newTestWorld(t, nil, nil, WithHosts(func() []string { return []string{"siege"} }))
	s := newSender()
	mustJoin(t, w, "Noah", "b-noah", s)
	for _, m := range s.all() {
		if !m.bin && typeOf(m.data) == proto.TWelcome {
			var wel proto.Welcome
			json.Unmarshal(m.data, &wel)
			if len(wel.Hosts) != 0 {
				t.Fatalf("welcome.hosts = %v in a world with the switch off, want []", wel.Hosts)
			}
			return
		}
	}
	t.Fatal("no welcome")
}
