package hub

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"minicraft/server/internal/proto"
)

type testClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *testClock) Advance(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

// modFrameOf builds a valid `mod` frame of about size bytes ("mh" events of one mob).
func modFrameOf(n int64, size int, to int) []byte {
	ev := "[" + strings.Repeat(`["mh",1],`, max(0, (size-80)/9)) + `["mh",1]]`
	toPart := ""
	if to != 0 {
		toPart = fmt.Sprintf(`"to":%d,`, to)
	}
	return []byte(fmt.Sprintf(`{"t":"mod","mod":"siege","n":%d,%s"ev":%s}`, n, toPart, ev))
}

func newModWorld(t *testing.T, clk *testClock) (w *World, host *fakeSender, humans map[string]*fakeSender, ids map[string]int) {
	t.Helper()
	w = newTestWorld(t, nil, nil, WithMods([]string{"siege"}), WithClock(clk.Now))
	humans, ids = map[string]*fakeSender{}, map[string]int{}
	for _, n := range []string{"Noah", "Ben"} {
		humans[n] = newSender()
		ids[n] = mustJoin(t, w, n, "b-"+n, humans[n])
	}
	bot := newSender()
	r, err := w.Join(botHello("Robo", "b-bot"), bot)
	if err != nil {
		t.Fatal(err)
	}
	humans["Robo"], ids["Robo"] = bot, r.ID
	host = newSender()
	if err := w.JoinMod(modHelloFor("host"), host); err != nil {
		t.Fatal(err)
	}
	return w, host, humans, ids
}

func modFramesOf(s *fakeSender) []sent {
	var out []sent
	for _, m := range s.all() {
		if !m.bin && typeOf(m.data) == proto.TMod {
			out = append(out, m)
		}
	}
	return out
}

// The relay of a `mod` frame (spec C §4.2): to every human or to one, never to a bot, `to` dropped, `ev` kept.
func TestModFrameRouting(t *testing.T) {
	clk := &testClock{t: time.Unix(1_700_000_000, 0)}
	w, host, hs, ids := newModWorld(t, clk)
	w.Submit(CmdModFrame{S: host, Raw: []byte(`{"t":"mod","mod":"siege","n":7,"ev":[["mm",1,2.5,3,4,0.5],["mh",9]]}`)})
	w.Submit(CmdModFrame{S: host, Raw: modFrameOf(8, 100, ids["Ben"])})
	w.Submit(CmdModFrame{S: host, Raw: modFrameOf(9, 100, ids["Robo"])}) // to a bot: dropped
	w.Submit(CmdModFrame{S: host, Raw: modFrameOf(10, 100, 999)})        // to nobody: dropped
	w.Online()                                                           // a round trip through the inbox: every frame above is done
	if n := len(modFramesOf(hs["Noah"])); n != 1 {
		t.Fatalf("Noah got %d mod frames, want 1 (the one for everyone)", n)
	}
	if n := len(modFramesOf(hs["Ben"])); n != 2 {
		t.Fatalf("Ben got %d mod frames, want 2", n)
	}
	if n := len(modFramesOf(hs["Robo"])); n != 0 {
		t.Fatalf("a bot got %d mod frames", n)
	}
	first := string(modFramesOf(hs["Noah"])[0].data)
	if first != `{"t":"mod","mod":"siege","n":7,"ev":[["mm",1,2.5,3,4,0.5],["mh",9]]}` {
		t.Fatalf("relayed frame = %s", first)
	}
	var second proto.ModFrame
	json.Unmarshal(modFramesOf(hs["Ben"])[1].data, &second)
	if second.To != 0 || strings.Contains(string(modFramesOf(hs["Ben"])[1].data), `"to"`) {
		t.Fatalf("the `to` field must be dropped before the relay: %s", modFramesOf(hs["Ben"])[1].data)
	}
	if len(host.kicked()) != 0 {
		t.Fatalf("the host was kicked: %v", host.kicked())
	}
}

// A bigger frame, an over-rate frame and a frame whose ev is no array close the host with 1008 and send
// mod-reset; the bucket refills with the clock.
func TestModFrameLimits(t *testing.T) {
	cases := []struct {
		name string
		run  func(w *World, host *fakeSender, clk *testClock)
		kick bool
	}{
		{"65 KiB", func(w *World, host *fakeSender, clk *testClock) {
			w.Submit(CmdModFrame{S: host, Raw: modFrameOf(1, 65*1024, 0)})
		}, true},
		{"64 KiB less a little passes", func(w *World, host *fakeSender, clk *testClock) {
			w.Submit(CmdModFrame{S: host, Raw: modFrameOf(1, 64*1024-200, 0)})
		}, false},
		{"ev is an object", func(w *World, host *fakeSender, clk *testClock) {
			w.Submit(CmdModFrame{S: host, Raw: []byte(`{"t":"mod","mod":"siege","n":1,"ev":{"a":1}}`)})
		}, true},
		{"no ev", func(w *World, host *fakeSender, clk *testClock) {
			w.Submit(CmdModFrame{S: host, Raw: []byte(`{"t":"mod","mod":"siege","n":1}`)})
		}, true},
		{"a burst over 512 KiB", func(w *World, host *fakeSender, clk *testClock) {
			for i := 0; i < 10; i++ {
				w.Submit(CmdModFrame{S: host, Raw: modFrameOf(int64(i), 60_000, 0)})
			}
		}, true},
		{"a burst of 512 KiB passes, and the bucket refills with the clock", func(w *World, host *fakeSender, clk *testClock) {
			for i := 0; i < 8; i++ {
				w.Submit(CmdModFrame{S: host, Raw: modFrameOf(int64(i), 60_000, 0)})
			}
			w.Online()                   // a round trip through the inbox: the 8 frames above are done
			clk.Advance(2 * time.Second) // 512 KiB at 256 KiB a second
			for i := 0; i < 8; i++ {
				w.Submit(CmdModFrame{S: host, Raw: modFrameOf(int64(100+i), 60_000, 0)})
			}
		}, false},
		{"a frame for another mod is ignored", func(w *World, host *fakeSender, clk *testClock) {
			w.Submit(CmdModFrame{S: host, Raw: []byte(`{"t":"mod","mod":"other","n":1,"ev":[]}`)})
		}, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			clk := &testClock{t: time.Unix(1_700_000_000, 0)}
			w, host, hs, _ := newModWorld(t, clk)
			resets := hs["Noah"].count(proto.TModReset)
			c.run(w, host, clk)
			w.Online() // a round trip through the inbox: every frame above is done
			if c.kick {
				waitFor(t, "kick", func() bool { return len(host.kicked()) > 0 })
				if k := host.kicked(); k[0] != 1008 {
					t.Fatalf("kicked with %v, want 1008", k)
				}
				waitFor(t, "mod-reset", func() bool { return hs["Noah"].count(proto.TModReset) == resets+1 })
				if w.HasHost("siege") {
					t.Fatal("the dropped host is still registered")
				}
			} else if len(host.kicked()) != 0 {
				t.Fatalf("the host was kicked: %v", host.kicked())
			}
		})
	}
}

// paddedModFrame is a valid `mod` frame of exactly size bytes (spaces before the closing brace are legal JSON), so a test can sit on the
// edge of the byte bucket.
func paddedModFrame(n int64, size int) []byte {
	head := fmt.Sprintf(`{"t":"mod","mod":"siege","n":%d,"ev":[]`, n)
	return []byte(head + strings.Repeat(" ", size-len(head)-1) + "}")
}

// The byte bucket sits exactly on 512 KiB of burst and 256 KiB a second (spec C §5, §12). Each case sends whole frames of exactly
// 64 KiB, then one small frame, so a burst or a rate that is off by 16 KiB or more flips the answer (a window of 480..600 KB did not).
func TestModFrameBucketEdges(t *testing.T) {
	const full = proto.MaxModFrameBytes
	cases := []struct {
		name string
		run  func(w *World, host *fakeSender, clk *testClock)
		kick bool
	}{
		{"exactly 512 KiB at once passes", func(w *World, host *fakeSender, clk *testClock) {
			for i := 0; i < 8; i++ {
				w.Submit(CmdModFrame{S: host, Raw: paddedModFrame(int64(i), full)})
			}
		}, false},
		{"512 KiB and one more small frame is refused", func(w *World, host *fakeSender, clk *testClock) {
			for i := 0; i < 8; i++ {
				w.Submit(CmdModFrame{S: host, Raw: paddedModFrame(int64(i), full)})
			}
			w.Submit(CmdModFrame{S: host, Raw: paddedModFrame(99, 64)})
		}, true},
		{"after the burst, one second gives exactly 256 KiB", func(w *World, host *fakeSender, clk *testClock) {
			for i := 0; i < 8; i++ {
				w.Submit(CmdModFrame{S: host, Raw: paddedModFrame(int64(i), full)})
			}
			w.Online()
			clk.Advance(time.Second)
			for i := 0; i < 4; i++ {
				w.Submit(CmdModFrame{S: host, Raw: paddedModFrame(int64(100+i), full)})
			}
		}, false},
		{"one second gives no more than 256 KiB", func(w *World, host *fakeSender, clk *testClock) {
			for i := 0; i < 8; i++ {
				w.Submit(CmdModFrame{S: host, Raw: paddedModFrame(int64(i), full)})
			}
			w.Online()
			clk.Advance(time.Second)
			for i := 0; i < 4; i++ {
				w.Submit(CmdModFrame{S: host, Raw: paddedModFrame(int64(100+i), full)})
			}
			w.Submit(CmdModFrame{S: host, Raw: paddedModFrame(199, 64)})
		}, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			clk := &testClock{t: time.Unix(1_700_000_000, 0)}
			w, host, _, _ := newModWorld(t, clk)
			c.run(w, host, clk)
			w.Online()
			if c.kick {
				waitFor(t, "kick", func() bool { return len(host.kicked()) > 0 })
			} else if k := host.kicked(); len(k) != 0 {
				t.Fatalf("the host was kicked: %v", k)
			}
		})
	}
}

// A human with a full send queue is kicked 4002 and the world goes on: the host keeps its connection and the other
// human still gets the frame (spec C §12, the world goroutine never blocks on a slow client).
func TestSlowHumanIsKickedNotTheHost(t *testing.T) {
	clk := &testClock{t: time.Unix(1_700_000_000, 0)}
	w, host, hs, ids := newModWorld(t, clk)
	hs["Ben"].full.Store(true)
	w.Submit(CmdModFrame{S: host, Raw: modFrameOf(1, 100, 0)})
	w.Online()
	if k := hs["Ben"].kicked(); len(k) != 1 || k[0] != proto.CloseSlow {
		t.Fatalf("Ben (full queue) kicks = %v, want [4002]", k)
	}
	if n := len(modFramesOf(hs["Noah"])); n != 1 {
		t.Fatalf("Noah got %d mod frames, want 1", n)
	}
	if len(host.kicked()) != 0 || !w.HasHost("siege") {
		t.Fatalf("the host lost its connection: kicks %v", host.kicked())
	}
	if host.count(proto.TLeft) != 1 {
		t.Fatalf("the host got %d left frames, want 1 (Ben)", host.count(proto.TLeft))
	}
	_ = ids
}

// A host with a full send queue is kicked 4002 like a bot, and every human gets mod-reset: it returns to the poll.
func TestSlowHostIsKicked(t *testing.T) {
	clk := &testClock{t: time.Unix(1_700_000_000, 0)}
	w, host, hs, _ := newModWorld(t, clk)
	resets := hs["Noah"].count(proto.TModReset)
	host.full.Store(true)
	w.Submit(CmdTick{}) // the tick goes to the host: its queue is full
	w.Online()
	if k := host.kicked(); len(k) != 1 || k[0] != proto.CloseSlow {
		t.Fatalf("slow host kicks = %v, want [4002]", k)
	}
	if hs["Noah"].count(proto.TModReset) != resets+1 {
		t.Fatalf("Noah got %d mod-reset frames after the kick, want 1", hs["Noah"].count(proto.TModReset)-resets)
	}
	if w.HasHost("siege") {
		t.Fatal("the kicked host is still registered")
	}
}
