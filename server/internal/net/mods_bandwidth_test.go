package net

import (
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"minicraft/server/internal/config"
	"minicraft/server/internal/proto"
)

// The committed fixture is the wire traffic of the TS bandwidth scene (spec C §12): one `mod` frame per line, 100 ticks
// of 100 ms. The replay feeds it to the real server as a host would, and counts what the browsers receive.
const bandwidthFixture = "../../../src/net/testdata/mod-bandwidth.ndjson"

var toField = regexp.MustCompile(`"to":(\d+),`)

// bytesBySecond sums the bytes of each client frame by the fixture second its `n` belongs to (ticks 1-10 are
// second 0). Frames with no n (a ping) count in second 0.
func bytesBySecond(frames []msg) map[int]int {
	out := map[int]int{}
	nRe := regexp.MustCompile(`"n":(\d+)`)
	for _, f := range frames {
		sec := 0
		if m := nRe.FindSubmatch(f.data); m != nil {
			n, _ := strconv.Atoi(string(m[1]))
			sec = (n - 1) / 10
		}
		out[sec] += len(f.data)
	}
	return out
}

func drain(cl *client, quiet time.Duration) []msg {
	var out []msg
	for {
		m, ok := cl.next(quiet)
		if !ok {
			return out
		}
		out = append(out, m)
	}
}

func TestModBandwidth(t *testing.T) {
	raw, err := os.ReadFile(bandwidthFixture)
	if err != nil {
		t.Fatalf("the committed fixture is missing: %v", err)
	}
	lines := strings.Split(strings.TrimRight(string(raw), "\n"), "\n")
	if len(lines) < 100 {
		t.Fatalf("the fixture has %d lines, want the whole 10 s scene", len(lines))
	}
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("bw")
	h.switchOn(w)
	// The scene sends per-player frames to players 2 and 3: Noah is 1, Ben is 2, Cleo is 3. Noah is "the other client"
	// that gets no per-player frame.
	noah, _ := h.joinHuman(w, "Noah")
	ben, bw := h.joinHuman(w, "Ben")
	cleo, cw := h.joinHuman(w, "Cleo")
	if bw.You != 2 || cw.You != 3 {
		t.Fatalf("player ids %d and %d, want 2 and 3", bw.You, cw.You)
	}
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	for _, c := range []*client{noah, ben, cleo} {
		c.until(proto.TModReset, 3*time.Second, nil)
	}

	for _, l := range lines {
		host.sendRaw([]byte(l))
	}
	got := map[string][]msg{}
	for name, c := range map[string]*client{"noah": noah, "ben": ben, "cleo": cleo} {
		for _, f := range drain(c, 600*time.Millisecond) {
			if f.t == proto.TMod {
				got[name] = append(got[name], f)
			}
		}
	}
	// Each client's stream is the fixture in order, without the frames meant for another player and without the
	// `to` field of its own: the relay must add nothing, byte for byte.
	check := func(name string, player string) {
		t.Helper()
		var want []string
		for _, l := range lines {
			if m := toField.FindStringSubmatch(l); m == nil || m[1] == player {
				want = append(want, toField.ReplaceAllString(l, ""))
			}
		}
		if len(want) == len(lines) || len(want) == 0 {
			t.Fatalf("%s: the fixture filter kept %d of %d lines; the scene must hold broadcast and per-player frames", name, len(want), len(lines))
		}
		if len(got[name]) != len(want) {
			t.Fatalf("%s got %d mod frames, want %d", name, len(got[name]), len(want))
		}
		for i, f := range got[name] {
			if string(f.data) != want[i] {
				t.Fatalf("%s frame %d differs from the fixture (the relay must add nothing):\n got  %.120s\n want %.120s", name, i, f.data, want[i])
			}
		}
		for sec, n := range bytesBySecond(got[name]) {
			if n > 10_000 {
				t.Errorf("%s got %d bytes in fixture second %d, want at most 10,000", name, n, sec)
			}
		}
	}
	check("noah", "none") // gets the broadcast frames only
	check("ben", "2")
	check("cleo", "3")
}

// An idle siege sends nothing on its own: a client gets at most 1 KB/s of anything but ticks.
func TestModBandwidthIdle(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("bw-idle")
	h.switchOn(w)
	noah, _ := h.joinHuman(w, "Noah")
	h.joinHuman(w, "Ben")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	noah.until(proto.TModReset, 3*time.Second, nil)
	const secs = 4
	frames := drain(noah, secs*time.Second) // the host sends nothing; ticks are not in msgs
	total := 0
	for _, f := range frames {
		total += len(f.data)
	}
	if rate := total / secs; rate > 1000 {
		t.Fatalf("an idle siege cost %d bytes a second (%d frames), want at most 1,000", rate, len(frames))
	}
}
