package hub

// Fix pass B, item D and E: pins for the load-bearing lines that the second reviewer of the multiplayer siege found
// untested (mutation survivors). Each test names the line it guards ("Red on:") and the mutation that makes it fail.

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// A player cannot set `by` on a mod-up: the host sees the id of the sender.
// Red on: modedit.go `Data: m.Data, By: p.ID` becoming `By: m.By`.
func TestModUpByIsTheSender(t *testing.T) {
	clk := &testClock{t: time.Unix(1_700_000_000, 0)}
	w, host, hs, ids := newModWorld(t, clk)
	raw := []byte(fmt.Sprintf(`{"t":"mod-up","mod":"siege","kind":"state","data":{"on":true},"by":%d}`, ids["Noah"]))
	w.Submit(CmdModUp{ID: ids["Ben"], S: hs["Ben"], Raw: raw})
	w.Online()
	got := 0
	for _, m := range host.all() {
		if !m.bin && typeOf(m.data) == proto.TModUp {
			var u proto.ModUp
			json.Unmarshal(m.data, &u)
			if u.By != ids["Ben"] {
				t.Fatalf("by = %d, want Ben %d", u.By, ids["Ben"])
			}
			got++
		}
	}
	if got != 1 {
		t.Fatalf("host got %d mod-up, want 1", got)
	}
}

func modUpsAt(s *fakeSender) []proto.ModUp {
	var out []proto.ModUp
	for _, m := range s.all() {
		if !m.bin && typeOf(m.data) == proto.TModUp {
			var u proto.ModUp
			json.Unmarshal(m.data, &u)
			out = append(out, u)
		}
	}
	return out
}

// A mod-up whose `data` is not a JSON object, or whose `kind` is not state, craft or code, is dropped on the server and the connection stays open.
// Red on: modedit.go `m.Data[0] != '{'` removed (H1), and `if m.Kind != "state" && m.Kind != "craft" && m.Kind != "code"` made `if false` (H2).
func TestModUpDropsDataThatIsNotAnObjectAndUnknownKinds(t *testing.T) {
	clk := &testClock{t: time.Unix(1_700_000_000, 0)}
	w, host, hs, ids := newModWorld(t, clk)
	send := func(i int, body string) {
		clk.Advance(time.Second) // a new second: the rate of 4 a second never gets in the way of this test
		w.Submit(CmdModUp{ID: ids["Ben"], S: hs["Ben"], Raw: []byte(body)})
		w.Online()
		_ = i
	}
	bad := []string{
		`{"t":"mod-up","mod":"siege","kind":"state","data":"x"}`,
		`{"t":"mod-up","mod":"siege","kind":"state","data":[1]}`,
		`{"t":"mod-up","mod":"siege","kind":"state","data":5}`,
		`{"t":"mod-up","mod":"siege","kind":"state","data":null}`,
		`{"t":"mod-up","mod":"siege","kind":"state"}`,
		`{"t":"mod-up","mod":"siege","kind":"bogus","data":{"on":true}}`,
		`{"t":"mod-up","mod":"siege","kind":"","data":{"on":true}}`,
		`{"t":"mod-up","mod":"siege","kind":"mod-reset","data":{}}`,
	}
	for i, b := range bad {
		send(i, b)
	}
	if n := len(modUpsAt(host)); n != 0 {
		t.Fatalf("the host got %d malformed mod-up frames: %+v", n, modUpsAt(host))
	}
	if k := hs["Ben"].kicked(); len(k) != 0 {
		t.Fatalf("a malformed mod-up closed the player's connection: %v", k)
	}
	// The same shapes with a good object and a good kind pass (a positive control: the loop above was not blocked by something else).
	send(100, `{"t":"mod-up","mod":"siege","kind":"state","data":{"on":true}}`)
	send(101, `{"t":"mod-up","mod":"siege","kind":"craft","data":{"recipe":"siege_berry_turret","kind":"block"}}`)
	send(102, `{"t":"mod-up","mod":"siege","kind":"code","data":{"text":"Small wave"}}`)
	got := modUpsAt(host)
	if len(got) != 3 || got[0].Kind != "state" || got[1].Kind != "craft" || got[2].Kind != "code" || got[2].By != ids["Ben"] || string(got[2].Data) != `{"text":"Small wave"}` {
		t.Fatalf("the good frames were not relayed: %+v", got)
	}
}

// A `mod` frame with the name of another mod is ignored: the humans see nothing of it.
// Red on: mods.go `if f.Mod != m.name {` made `if false {`.
func TestModFrameOfAnotherModIsIgnored(t *testing.T) {
	clk := &testClock{t: time.Unix(1_700_000_000, 0)}
	w, host, hs, _ := newModWorld(t, clk)
	n0 := len(modFramesOf(hs["Noah"]))
	w.Submit(CmdModFrame{S: host, Raw: []byte(`{"t":"mod","mod":"other","n":1,"ev":[["mh",1]]}`)})
	w.Online()
	if n := len(modFramesOf(hs["Noah"])) - n0; n != 0 {
		t.Fatalf("a frame for another mod reached Noah (%d frames)", n)
	}
	w.Submit(CmdModFrame{S: host, Raw: []byte(`{"t":"mod","mod":"siege","n":2,"ev":[["mh",1]]}`)})
	w.Online()
	if n := len(modFramesOf(hs["Noah"])) - n0; n != 1 {
		t.Fatalf("the frame of the right mod: %d frames at Noah, want 1", n)
	}
}

// When the switch turns off and no host is connected, the humans still get a mod-reset (a ghost mob would stay otherwise).
// Red on: mods.go setMods, the `else` branch of the turned-off loop removed (H12).
func TestSwitchOffWithNoHostResetsTheHumans(t *testing.T) {
	w := newTestWorld(t, nil, nil, WithMods([]string{"siege"}))
	noah := newSender()
	mustJoin(t, w, "Noah", "b-noah", noah)
	w.SetMods(nil)
	var resets, mods int
	for _, m := range noah.all() {
		switch typeOf(m.data) {
		case proto.TModReset:
			resets++
		case proto.TMods:
			mods++
		}
	}
	if mods != 1 || resets != 1 {
		t.Fatalf("Noah got %d mods and %d mod-reset frames, want 1 and 1", mods, resets)
	}
}

// A mod-lose for an owner who is an online bot is refused as "no owner", not as "no kingdom".
// Red on: modlose.go `|| owner.Bot` removed (H17).
func TestModLoseOfABotIsNoOwner(t *testing.T) {
	r := newLoseRig(t, 40, nil)
	bot := newSender()
	if _, err := r.w.Join(botHello("Robo", "b-bot"), bot); err != nil {
		t.Fatal(err)
	}
	a := r.lose("robo", "", [3]int{100, 40, 100})
	if a.Ok || a.Err != proto.ModErrNoOwner {
		t.Fatalf("lose for a bot: %+v, want %s", a, proto.ModErrNoOwner)
	}
}

// The cell count of a mod-lose: exactly MaxModLoseCells passes, one more is too-many.
// Red on: modlose.go `len(l.Cells) > proto.MaxModLoseCells` becoming `>=` (H18).
func TestModLoseCellCountBoundary(t *testing.T) {
	cells := func(n int) [][3]int {
		out := [][3]int{{100, 40, 100}} // the treasure
		for y := 41; len(out) < n; y++ {
			for x := 90; x <= 110 && len(out) < n; x++ {
				for z := 90; z <= 110 && len(out) < n; z++ {
					out = append(out, [3]int{x, y, z})
				}
			}
		}
		return out
	}
	r := newLoseRig(t, 40, nil)
	if a := r.lose("noah", "", cells(proto.MaxModLoseCells)...); !a.Ok {
		t.Fatalf("%d cells refused: %+v", proto.MaxModLoseCells, a)
	}
	r2 := newLoseRig(t, 40, nil)
	if a := r2.lose("noah", "", cells(proto.MaxModLoseCells+1)...); a.Ok || a.Err != proto.ModErrTooMany {
		t.Fatalf("%d cells: %+v, want %s", proto.MaxModLoseCells+1, a, proto.ModErrTooMany)
	}
}

// A cell at y == height is outside the world: refused as outside (the top row is height-1). The treasure stands near the top, so the
// box of its kingdom reaches the top row. NOTE: the box is cut at height-1 (proto.KingdomBox), so BoxContains refuses the cell first;
// `y >= w.row.Height` in modlose.go is a second guard that a kingdom made by this code cannot reach. Changing it to `y > w.row.Height`
// (reviewer mutation H45) is an equivalent mutant: no test can tell, and this one does not claim to.
func TestModLoseCellAtTheWorldHeightIsOutside(t *testing.T) {
	h := int(testRow.Height)
	r := newLoseRig(t, int32(h-2), nil)
	if a := r.lose("noah", "", [3]int{100, h - 2, 100}, [3]int{100, h, 100}); a.Ok || a.Err != proto.ModErrOutside {
		t.Fatalf("a cell at y=%d: %+v, want %s", h, a, proto.ModErrOutside)
	}
}

// After a fall the kingdom row leaves the database: the flush that follows holds a KingdomDel for the owner.
// Red on: modlose.go `w.kingdomDirty[l.Owner] = nil` removed (H21).
func TestModLoseDeletesTheKingdomRow(t *testing.T) {
	ch := make(chan store.FlushBatch, 64)
	clk := &testClock{t: time.Unix(1_700_000_000, 0)}
	w := newTestWorld(t, nil, ch, WithMods([]string{"siege"}), WithClock(clk.Now))
	noah := newSender()
	nid := mustJoin(t, w, "Noah", "b-noah", noah)
	host := newSender()
	if err := w.JoinMod(modHelloFor("host"), host); err != nil {
		t.Fatal(err)
	}
	w.Submit(edit(nid, noah, 1, proto.Op{100, 40, 100, proto.TreasureID, 0, 0}))
	flushBatch(t, w, ch)
	raw, _ := json.Marshal(proto.ModLose{T: proto.TModLose, Rid: 1, Owner: "noah", Cells: [][3]int{{100, 40, 100}}})
	w.Submit(CmdModLose{S: host, Raw: raw})
	fb, ok := flushBatch(t, w, ch)
	if !ok || len(fb.KingdomDel) != 1 || fb.KingdomDel[0] != "noah" {
		t.Fatalf("the fallen kingdom is not deleted from the store: ok=%v del=%v", ok, fb.KingdomDel)
	}
}

// The scope cap counts the rows that were loaded from the database: a 20 KiB write on top of 90 KiB loaded rows is refused.
// Red on: modstore.go WithModStore `sd.bytes += len(k) + len(v)` becoming `+= 0` (H29).
func TestScopeCapCountsLoadedRows(t *testing.T) {
	clk := &testClock{t: time.Unix(1_700_000_000, 0)}
	big := strings.Repeat("a", 90<<10)
	rows := map[string]map[string]map[string]string{"siege": {"": {"old": `"` + big + `"`}}}
	w := newTestWorld(t, nil, nil, WithMods([]string{"siege"}), WithClock(clk.Now), WithModStore(rows))
	mustJoin(t, w, "Noah", "b-noah", newSender())
	host := newSender()
	if err := w.JoinMod(modHelloFor("host"), host); err != nil {
		t.Fatal(err)
	}
	v := strings.Repeat("b", 20<<10)
	w.Submit(CmdModSet{S: host, Raw: []byte(`{"t":"mod-set","mod":"siege","scope":"","key":"new","value":"` + v + `","rid":9}`)})
	w.Online()
	for _, m := range host.all() {
		if !m.bin && typeOf(m.data) == proto.TModAck {
			var a proto.ModAck
			json.Unmarshal(m.data, &a)
			if a.Ok || a.Err != proto.ModErrScopeFull {
				t.Fatalf("ack = %+v, want scope-full", a)
			}
			return
		}
	}
	t.Fatal("a 20 KiB write on top of 90 KiB of loaded rows was accepted (no scope-full)")
}

// A mod-set frame that names another mod is refused as bad-scope.
// Red on: modstore.go `s.Mod != m.name ||` removed (H23).
func TestModSetOfAnotherModIsRefused(t *testing.T) {
	r := newStoreRig(t)
	r.rid++
	raw := fmt.Sprintf(`{"t":"mod-set","mod":"other","scope":"","key":"k","value":1,"rid":%d}`, r.rid)
	r.w.Submit(CmdModSet{S: r.host, Raw: []byte(raw)})
	r.w.Online()
	var got []proto.ModAck
	for _, m := range r.host.all() {
		if !m.bin && typeOf(m.data) == proto.TModAck {
			var a proto.ModAck
			json.Unmarshal(m.data, &a)
			got = append(got, a)
		}
	}
	if len(got) != 1 || got[0].Ok || got[0].Err != proto.ModErrBadScope {
		t.Fatalf("acks = %+v, want one bad-scope", got)
	}
	if rows := pagesOf(r.host); len(rows) != 0 {
		t.Fatalf("pages = %+v", rows)
	}
}

// A key is at most 128 bytes: 128 passes, 129 is bad-scope.
// Red on: modstore.go ` || len(s.Key) > 128` removed (H24).
func TestModSetKeyLength(t *testing.T) {
	r := newStoreRig(t)
	if a, answered := r.set("", strings.Repeat("k", 128), `1`); answered {
		t.Fatalf("a key of 128 bytes was refused: %+v", a)
	}
	if a, answered := r.set("", strings.Repeat("k", 129), `1`); !answered || a.Err != proto.ModErrBadScope {
		t.Fatalf("a key of 129 bytes: %+v answered=%v, want bad-scope", a, answered)
	}
}

// The scope of a player who left is still a known scope (the world remembers him), and the scope of a saved player of the world is known
// from the database. A stranger is not.
// Red on: modstore.go scopeKnown `if _, ok := w.known[scope]; ok {` made `if false {` (H27), and `return err == nil && ok` made `return false` (H28b).
func TestScopeKnownForAPlayerWhoLeftAndASavedPlayer(t *testing.T) {
	r := newStoreRig(t)
	ben := newSender()
	bid := mustJoin(t, r.w, "Ben", "b-ben", ben)
	r.w.Submit(CmdLeave{ID: bid, S: ben})
	r.w.Online()
	if a, answered := r.set("ben", "k", `1`); answered {
		t.Fatalf("the scope of a player who left was refused: %+v", a)
	}
	loader := r.w.loader.(*fakeLoader)
	loader.mu.Lock()
	loader.rows["lea"] = store.PlayerRow{}
	loader.mu.Unlock()
	if a, answered := r.set("lea", "k", `1`); answered {
		t.Fatalf("the scope of a saved player was refused: %+v", a)
	}
	if a, answered := r.set("stranger", "k", `1`); !answered || a.Err != proto.ModErrBadScope {
		t.Fatalf("a stranger's scope: %+v answered=%v, want bad-scope", a, answered)
	}
}

// A client below the minimum that is online when a mod turns on is kicked, and the other players are told it left.
// Red on: mods.go dropOutdated, the `broadcastAll(Left)` removed (H47).
func TestSwitchOnKicksAnOldClientAndTellsTheOthers(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	noah, ben := newSender(), newSender()
	hn := hello("Noah", "b-noah")
	hn.Ver = proto.MinClientWithMods
	mustJoin2(t, w, hn, noah)
	hb := hello("Ben", "b-ben")
	hb.Ver = proto.MinClientWithMods - 1
	bid := mustJoin2(t, w, hb, ben)
	w.SetMods([]string{"siege"})
	if k := ben.kicked(); len(k) != 1 || k[0] != proto.CloseProto {
		t.Fatalf("Ben's kicks = %v, want [%d]", k, proto.CloseProto)
	}
	if k := noah.kicked(); len(k) != 0 {
		t.Fatalf("Noah (new enough) was kicked: %v", k)
	}
	left := 0
	for _, m := range noah.all() {
		if !m.bin && typeOf(m.data) == proto.TLeft {
			var l proto.Left
			json.Unmarshal(m.data, &l)
			if l.ID == bid {
				left++
			}
		}
	}
	if left != 1 {
		t.Fatalf("Noah got %d `left` frames for Ben, want 1", left)
	}
}

func mustJoin2(t *testing.T, w *World, h proto.Hello, s Sender) int {
	t.Helper()
	r, err := w.Join(h, s)
	if err != nil {
		t.Fatalf("join %s: %v", h.Name, err)
	}
	return r.ID
}

// A cell write of a lose across the east-west seam: a treasure at x 510 has a box that holds x 2.
func TestModLoseAcrossTheSeam(t *testing.T) {
	r := &loseRig{t: t, clk: &testClock{t: time.Unix(1_700_000_000, 0)}, host: newSender(), noah: newSender()}
	r.w = newTestWorld(t, nil, nil, WithMods([]string{"siege"}), WithClock(r.clk.Now))
	r.nid = mustJoin(t, r.w, "Noah", "b-noah", r.noah)
	if err := r.w.JoinMod(modHelloFor("host"), r.host); err != nil {
		t.Fatal(err)
	}
	r.place(r.noah, r.nid, 510, 40, 100)
	if a := r.lose("noah", "", [3]int{510, 40, 100}, [3]int{20, 40, 100}); a.Ok || a.Err != proto.ModErrOutside {
		t.Fatalf("a cell at x 20 (outside the box): %+v, want outside", a)
	}
	r.clk.Advance(time.Minute)
	if a := r.lose("noah", "", [3]int{510, 40, 100}, [3]int{2, 40, 100}); !a.Ok {
		t.Fatalf("a cell at x 2 across the seam refused: %+v", a)
	}
}

// The owner is offline when the host's mod-lose arrives: refused as no-owner, and the treasure stays.
func TestModLoseWithTheOwnerOffline(t *testing.T) {
	r := newLoseRig(t, 40, nil)
	r.w.Submit(CmdLeave{ID: r.nid, S: r.noah})
	r.w.Online()
	if a := r.lose("noah", "", [3]int{100, 40, 100}); a.Ok || a.Err != proto.ModErrNoOwner {
		t.Fatalf("lose with the owner offline: %+v", a)
	}
	mustJoin(t, r.w, "Noah", "b-noah", newSender())
	if id := r.cellID(100, 40, 100); id != proto.TreasureID {
		t.Fatalf("treasure cell %d after the offline lose", id)
	}
}
