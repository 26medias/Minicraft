package hub

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// loseRig is a world with a siege host and Noah, who owns a treasure at (100, y, 100).
type loseRig struct {
	t     *testing.T
	w     *World
	clk   *testClock
	host  *fakeSender
	noah  *fakeSender
	nid   int
	rid   int64
	cells map[store.CellKey]proto.Cell
}

func newLoseRig(t *testing.T, y int32, cells map[store.CellKey]proto.Cell) *loseRig {
	t.Helper()
	r := &loseRig{t: t, clk: &testClock{t: time.Unix(1_700_000_000, 0)}, host: newSender(), noah: newSender(), cells: cells}
	r.w = newTestWorld(t, cells, nil, WithMods([]string{"siege"}), WithClock(r.clk.Now))
	r.nid = mustJoin(t, r.w, "Noah", "b-noah", r.noah)
	if err := r.w.JoinMod(modHelloFor("host"), r.host); err != nil {
		t.Fatal(err)
	}
	r.place(r.noah, r.nid, 100, y, 100)
	return r
}

func (r *loseRig) place(s *fakeSender, id int, x, y, z int32) {
	r.t.Helper()
	r.w.Submit(edit(id, s, 1, proto.Op{x, y, z, proto.TreasureID, 0, 0}))
	r.w.Online()
}

// lose sends a mod-lose and returns the ack.
func (r *loseRig) lose(owner string, note string, cells ...[3]int) proto.ModAck {
	r.t.Helper()
	r.rid++
	raw, _ := json.Marshal(proto.ModLose{T: proto.TModLose, Rid: r.rid, Owner: owner, Cells: cells, Note: note})
	r.w.Submit(CmdModLose{S: r.host, Raw: raw})
	r.w.Online()
	for _, m := range r.host.all() {
		if !m.bin && typeOf(m.data) == proto.TModAck {
			var a proto.ModAck
			json.Unmarshal(m.data, &a)
			if a.Rid == r.rid {
				return a
			}
		}
	}
	r.t.Fatalf("no mod-ack for rid %d", r.rid)
	return proto.ModAck{}
}

func (r *loseRig) cellID(x, y, z int32) int32 {
	r.t.Helper()
	reply := make(chan preSnapshot, 1)
	r.w.Submit(cmdSnapshotCopy{reply: reply})
	_, cells, err := proto.DecodeSnapshot((<-reply).frame)
	if err != nil {
		r.t.Fatal(err)
	}
	for _, c := range cells {
		if c.X == x && c.Y == y && c.Z == z {
			return c.ID
		}
	}
	return -1 // not in the world's cell map
}

func TestModLoseRefusals(t *testing.T) {
	bedrockCells := map[store.CellKey]proto.Cell{key(101, 64, 100): {X: 101, Y: 64, Z: 100, ID: proto.BedrockID}}
	big := [][3]int{{100, 64, 100}}
	for i := 0; len(big) < proto.MaxModLoseCells+1; i++ {
		big = append(big, [3]int{90 + i%20, 60 + (i/20)%10, 90 + (i/200)%20})
	}
	for _, c := range []struct {
		name  string
		y     int32
		cells map[store.CellKey]proto.Cell
		owner string
		list  [][3]int
		err   string
	}{
		{"a cell outside the 31 cube", 64, nil, "noah", [][3]int{{100, 64, 100}, {116, 64, 100}}, proto.ModErrOutside},
		{"a cell above the box", 64, nil, "noah", [][3]int{{100, 64, 100}, {100, 80, 100}}, proto.ModErrOutside},
		{"a cell with x off the map", 64, nil, "noah", [][3]int{{100, 64, 100}, {600, 64, 100}}, proto.ModErrOutside},
		{"a cell with a negative x", 64, nil, "noah", [][3]int{{100, 64, 100}, {-1, 64, 100}}, proto.ModErrOutside},
		{"a cell at y 0 (the treasure stands at y 14 so the box reaches y 0)", 14, nil, "noah", [][3]int{{100, 14, 100}, {100, 0, 100}}, proto.ModErrBedrock},
		{"a stored bedrock cell", 64, bedrockCells, "noah", [][3]int{{100, 64, 100}, {101, 64, 100}}, proto.ModErrBedrock},
		{"the treasure cell missing", 64, nil, "noah", [][3]int{{101, 64, 100}}, proto.ModErrNoTreasure},
		{"4,097 cells", 64, nil, "noah", big, proto.ModErrTooMany},
		{"an owner who is not online", 64, nil, "nobody", [][3]int{{100, 64, 100}}, proto.ModErrNoOwner},
		{"an owner with no kingdom (the bot-free roster has only Noah)", 64, nil, "", [][3]int{{100, 64, 100}}, proto.ModErrNoOwner},
	} {
		t.Run(c.name, func(t *testing.T) {
			r := newLoseRig(t, c.y, c.cells)
			a := r.lose(c.owner, "", c.list...)
			if a.Ok || a.Err != c.err {
				t.Fatalf("ack = %+v, want err %q", a, c.err)
			}
			// A refusal changes nothing: the kingdom stands and the cells are as they were.
			if r.noah.count(proto.TKingdomGone) != 0 {
				t.Fatal("a refused call sent kingdom-gone")
			}
			if id := r.cellID(100, c.y, 100); id != proto.TreasureID {
				t.Fatalf("the treasure cell became %d after a refusal", id)
			}
		})
	}
}

func TestModLoseAccepted(t *testing.T) {
	r := newLoseRig(t, 64, nil)
	note := strings.Repeat("é", 121)
	a := r.lose("noah", note, [3]int{100, 64, 100}, [3]int{101, 64, 100})
	if !a.Ok || a.Err != "" {
		t.Fatalf("ack = %+v, want ok", a)
	}
	if r.cellID(100, 64, 100) != 0 || r.cellID(101, 64, 100) != 0 {
		t.Fatal("the cells were not set to air")
	}
	types := r.noah.types()
	gone, firstEdit := -1, -1
	for i, ty := range types {
		if ty == proto.TKingdomGone && gone < 0 {
			gone = i
		}
		if ty == proto.TEdit && i > gone && gone >= 0 && firstEdit < 0 {
			firstEdit = i
		}
	}
	if gone < 0 || firstEdit < 0 {
		t.Fatalf("frames %v: want kingdom-gone and then an edit", types)
	}
	// The owner got the lo event with the note cut to 120 characters; the host got the same edit and the ack.
	var lo proto.ModFrame
	for _, m := range r.noah.all() {
		if !m.bin && typeOf(m.data) == proto.TMod {
			json.Unmarshal(m.data, &lo)
		}
	}
	var ev [][]any
	if err := json.Unmarshal(lo.Ev, &ev); err != nil || len(ev) != 1 || ev[0][0] != "lo" || len([]rune(ev[0][1].(string))) != 120 {
		t.Fatalf("lo frame = %+v (%v), want one lo event with a 120 character note", lo, err)
	}
	if lo.Mod != "siege" || lo.To != 0 {
		t.Fatalf("lo frame = %+v", lo)
	}
	if r.host.count(proto.TKingdomGone) != 1 {
		t.Fatalf("the host got %d kingdom-gone frames, want 1", r.host.count(proto.TKingdomGone))
	}
	// A kingdom that is gone cannot fall again.
	if a := r.lose("noah", "", [3]int{100, 64, 100}); a.Ok || a.Err != proto.ModErrNoKingdom {
		t.Fatalf("second call: %+v, want no-kingdom", a)
	}
}

func TestModLoseSplitsAt2000(t *testing.T) {
	r := newLoseRig(t, 64, nil)
	cells := [][3]int{{100, 64, 100}}
	for x := 90; len(cells) < 2501; x++ {
		for z := 90; z < 100 && len(cells) < 2501; z++ {
			for y := 56; y < 72 && len(cells) < 2501; y++ {
				cells = append(cells, [3]int{x, y, z})
			}
		}
	}
	if a := r.lose("noah", "", cells...); !a.Ok {
		t.Fatalf("ack = %+v", a)
	}
	eds := r.noah.edits()
	if len(eds) != 3 { // the treasure placement, then 2,000 and 501
		t.Fatalf("edit frames = %d, want 3 (placement + 2000 + 501)", len(eds))
	}
	if len(eds[1].Ops) != 2000 || len(eds[2].Ops) != 501 || eds[1].By != 0 || eds[2].By != 0 {
		t.Fatalf("edit sizes %d and %d by %d/%d, want 2000 and 501 by 0", len(eds[1].Ops), len(eds[2].Ops), eds[1].By, eds[2].By)
	}
}

func TestModLoseRate(t *testing.T) {
	r := newLoseRig(t, 64, nil)
	if a := r.lose("noah", "", [3]int{100, 64, 100}); !a.Ok {
		t.Fatalf("first: %+v", a)
	}
	// Noah puts a new treasure down (his own placement ends the reserve); the host asks again at once.
	r.place(r.noah, r.nid, 100, 64, 100)
	if a := r.lose("noah", "", [3]int{100, 64, 100}); a.Ok || a.Err != proto.ModErrRate {
		t.Fatalf("second inside 5 s: %+v, want rate", a)
	}
	r.clk.Advance(5*time.Second - time.Millisecond)
	if a := r.lose("noah", "", [3]int{100, 64, 100}); a.Ok || a.Err != proto.ModErrRate {
		t.Fatalf("at 4.999 s: %+v, want rate", a)
	}
	r.clk.Advance(time.Millisecond) // exactly 5 s: "refused while less than 5 s have passed", so this one passes
	if a := r.lose("noah", "", [3]int{100, 64, 100}); !a.Ok {
		t.Fatalf("at exactly 5 s: %+v, want ok", a)
	}
	// The gap is per owner and counts accepted calls only: a refusal did not move it (the third call above was
	// refused at 4.999 s and the fourth passed 1 ms later).
}

// The old box stays reserved for the owner for 2 minutes while he is online (spec §4.5, C34).
func TestModReserve(t *testing.T) {
	setup := func() (*loseRig, *fakeSender, int) {
		r := newLoseRig(t, 64, nil)
		ben := newSender()
		bid := mustJoin(t, r.w, "Ben", "b-ben", ben)
		return r, ben, bid
	}
	benPlaces := func(r *loseRig, ben *fakeSender, bid int, x int32) bool {
		t.Helper()
		before := ben.count(proto.TDeny)
		r.place(ben, bid, x, 64, 100)
		return ben.count(proto.TDeny) == before
	}
	// Before the fall Ben's treasure overlaps Noah's kingdom: denied by the ordinary rule.
	r, ben, bid := setup()
	if benPlaces(r, ben, bid, 120) {
		t.Fatal("Ben placed a treasure inside Noah's kingdom")
	}
	if a := r.lose("noah", "", [3]int{100, 64, 100}); !a.Ok {
		t.Fatalf("ack = %+v", a)
	}
	if benPlaces(r, ben, bid, 120) {
		t.Fatal("Ben placed a treasure inside the reserved box right after the fall")
	}
	r.clk.Advance(ModReserveForTest - time.Second)
	if benPlaces(r, ben, bid, 120) {
		t.Fatal("Ben placed a treasure inside the reserved box at 1:59")
	}
	r.clk.Advance(2 * time.Second)
	if !benPlaces(r, ben, bid, 120) {
		t.Fatal("the reserve did not end after 2 minutes")
	}

	// The owner's own placement (anywhere) ends the reserve at once.
	r, ben, bid = setup()
	r.lose("noah", "", [3]int{100, 64, 100})
	r.place(r.noah, r.nid, 60, 64, 100) // box x 45-75: it does not touch Ben's box x 105-135 or the old box x 85-115
	if !benPlaces(r, ben, bid, 120) {
		t.Fatal("the owner's placement did not end the reserve")
	}

	// The owner's leave ends it too.
	r, ben, bid = setup()
	r.lose("noah", "", [3]int{100, 64, 100})
	r.w.Submit(CmdLeave{ID: r.nid, S: r.noah})
	r.w.Online()
	if !benPlaces(r, ben, bid, 120) {
		t.Fatal("the owner's leave did not end the reserve")
	}

	// Noah's own placement over the old box is never denied by his own reserve.
	r, _, _ = setup()
	r.lose("noah", "", [3]int{100, 64, 100})
	before := r.noah.count(proto.TDeny)
	r.place(r.noah, r.nid, 100, 64, 100)
	if r.noah.count(proto.TDeny) != before {
		t.Fatal("Noah was denied by his own reserve")
	}
	_ = fmt.Sprint
}

// ModReserveForTest is the 2 minutes of the spec, pinned here so a change of the constant shows in a test.
const ModReserveForTest = 2 * time.Minute
