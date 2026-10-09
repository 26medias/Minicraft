package hub

import (
	"bytes"
	"encoding/json"
	"fmt"
	"reflect"
	"testing"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// Kingdoms (docs/superpowers/specs/2026-10-08-kingdoms-design.md §5). Every test asserts on what
// ANOTHER player receives, and that a deny reaches only its sender.

// kc is one joined connection.
type kc struct {
	s  *fakeSender
	id int
	w  *World
}

func joinK(t *testing.T, w *World, name string, bot bool) kc {
	t.Helper()
	s := newSender()
	h := hello(name, "bid-"+name)
	h.Bot = bot
	r, err := w.Join(h, s)
	if err != nil {
		t.Fatalf("join %s: %v", name, err)
	}
	return kc{s: s, id: r.ID, w: w}
}

// send submits one edit batch and waits for run() to have handled it (Online is a round trip).
func (c kc) send(cid int64, ops ...proto.Op) {
	c.w.Submit(edit(c.id, c.s, cid, ops...))
	_ = c.w.Online()
}

func (c kc) leave() {
	c.w.Submit(CmdLeave{ID: c.id, S: c.s})
	_ = c.w.Online()
}

func tre(x, y, z int32) proto.Op   { return proto.Op{x, y, z, proto.TreasureID, 0, 0} }
func air(x, y, z int32) proto.Op   { return proto.Op{x, y, z, 0, 0, 0} }
func stone(x, y, z int32) proto.Op { return proto.Op{x, y, z, 1, 0, 0} }

// kevents lists the kingdom, kingdom-gone, edit and deny frames a sender got, in order, as
// "kingdom:owner", "kingdom-gone:owner", "edit:seq:by" and "deny:cid".
func (f *fakeSender) kevents() []string {
	var out []string
	for _, m := range f.all() {
		if m.bin {
			continue
		}
		switch typeOf(m.data) {
		case proto.TKingdom:
			var k proto.KingdomMsg
			mustUnmarshal(m.data, &k)
			out = append(out, "kingdom:"+k.Kingdom.Owner)
		case proto.TKingdomGone:
			var g proto.KingdomGone
			mustUnmarshal(m.data, &g)
			out = append(out, "kingdom-gone:"+g.Owner)
		case proto.TEdit:
			var e proto.EditOut
			mustUnmarshal(m.data, &e)
			out = append(out, fmt.Sprintf("edit:%d:%d", e.Seq, e.By))
		case proto.TDeny:
			var d proto.Deny
			mustUnmarshal(m.data, &d)
			out = append(out, fmt.Sprintf("deny:%d", d.Cid))
		}
	}
	return out
}

func (f *fakeSender) denies() []proto.Deny {
	var out []proto.Deny
	for _, m := range f.all() {
		if !m.bin && typeOf(m.data) == proto.TDeny {
			var d proto.Deny
			mustUnmarshal(m.data, &d)
			out = append(out, d)
		}
	}
	return out
}

func (f *fakeSender) kingdomMsgs() []proto.Kingdom {
	var out []proto.Kingdom
	for _, m := range f.all() {
		if !m.bin && typeOf(m.data) == proto.TKingdom {
			var k proto.KingdomMsg
			mustUnmarshal(m.data, &k)
			out = append(out, k.Kingdom)
		}
	}
	return out
}

func (f *fakeSender) lastEdit(t *testing.T) proto.EditOut {
	t.Helper()
	es := f.edits()
	if len(es) == 0 {
		t.Fatalf("sender %d got no edit", f.id)
	}
	return es[len(es)-1]
}

// since returns the events after the first n.
func since(ev []string, n int) []string { return append([]string{}, ev[n:]...) }

// newKingdomWorld is a world with no tickers (no tick or ping frames in the way) and a big flush channel.
func newKingdomWorld(t *testing.T, opts ...Option) (*World, chan store.FlushBatch) {
	t.Helper()
	ch := make(chan store.FlushBatch, 64)
	return newTestWorld(t, nil, ch, append([]Option{withoutTickers()}, opts...)...), ch
}

// A places a treasure: B learns about the kingdom BEFORE the edit carrying the cell, and so does A.
// Red on: no lifecycle at all (no kingdom frame); broadcasting the kingdom after the edit.
func TestKingdomCreateOrder(t *testing.T) {
	w, _ := newKingdomWorld(t)
	a := joinK(t, w, "Ann", false)
	b := joinK(t, w, "Bob", false)
	a.send(1, tre(100, 64, 200))
	eq(t, "B's frames", b.s.kevents(), []string{"kingdom:ann", fmt.Sprintf("edit:1:%d", a.id)})
	eq(t, "A's frames", a.s.kevents(), []string{"kingdom:ann", fmt.Sprintf("edit:1:%d", a.id)})
	k := b.s.kingdomMsgs()[0]
	want := proto.Kingdom{Owner: "ann", Name: "Ann", Skin: "skin-ann", X: 100, Y: 64, Z: 200, Box: proto.KingdomBox(100, 64, 200, 256), Created: k.Created}
	if k != want || k.Created == 0 {
		t.Fatalf("kingdom = %+v\nwant %+v", k, want)
	}
}

// One op inside A's kingdom and one outside, from B: only the outside op is broadcast, only B gets
// the deny, and the inside cell is never written.
// Red on: a filter that keeps every op.
func TestKingdomForeignOpDenied(t *testing.T) {
	w, ch := newKingdomWorld(t)
	a := joinK(t, w, "Ann", false)
	b := joinK(t, w, "Bob", false)
	a.send(1, tre(100, 64, 200))
	nb := len(b.s.kevents())
	b.send(7, stone(105, 64, 200), stone(200, 64, 200))
	for _, c := range []kc{a, b} {
		if got := c.s.lastEdit(t).Ops; !reflect.DeepEqual(got, []proto.Op{stone(200, 64, 200)}) {
			t.Fatalf("sender %d: broadcast ops = %v, want only the outside op", c.id, got)
		}
	}
	if d := b.s.denies(); len(d) != 1 || d[0].T != proto.TDeny || d[0].Cid != 7 || !reflect.DeepEqual(d[0].Cells, [][3]int{{105, 64, 200}}) {
		t.Fatalf("B's denies = %+v, want one deny{cid 7, [[105 64 200]]}", d)
	}
	if d := a.s.denies(); len(d) != 0 {
		t.Fatalf("A got a deny: %+v", d)
	}
	if got := since(b.s.kevents(), nb); len(got) != 2 {
		t.Fatalf("B's frames for its batch = %v, want one edit and one deny", got)
	}
	fb, ok := flushBatch(t, w, ch)
	if !ok {
		t.Fatal("no flush")
	}
	for _, c := range fb.Cells {
		if c.X == 105 && c.Y == 64 && c.Z == 200 {
			t.Fatalf("the denied cell was written: %+v", c)
		}
	}
	if len(fb.Cells) != 2 {
		t.Fatalf("flushed cells = %+v, want the treasure and the outside cell", fb.Cells)
	}
}

// An all-denied batch broadcasts nothing and does not move seq.
// Red on: seq++ before the filter; broadcasting an empty edit.
func TestKingdomAllDeniedNoSeq(t *testing.T) {
	w, _ := newKingdomWorld(t)
	a := joinK(t, w, "Ann", false)
	b := joinK(t, w, "Bob", false)
	a.send(1, tre(100, 64, 200))
	s1 := a.s.lastEdit(t).Seq
	na := len(a.s.kevents())
	b.send(2, stone(101, 64, 200), air(100, 64, 200))
	if got := since(a.s.kevents(), na); len(got) != 0 {
		t.Fatalf("A got %v for an all-denied batch", got)
	}
	if d := b.s.denies(); len(d) != 1 || len(d[0].Cells) != 2 {
		t.Fatalf("B's denies = %+v", d)
	}
	b.send(3, stone(300, 64, 300))
	if s2 := a.s.lastEdit(t).Seq; s2 != s1+1 {
		t.Fatalf("next seq = %d, want %d", s2, s1+1)
	}
}

// A second treasure from the same player is denied: in a later batch, and in the same batch.
// Red on: no already-own check; checking only kingdoms created before the batch.
func TestKingdomSecondTreasureDenied(t *testing.T) {
	t.Run("later batch", func(t *testing.T) {
		w, _ := newKingdomWorld(t)
		a := joinK(t, w, "Ann", false)
		b := joinK(t, w, "Bob", false)
		a.send(1, tre(100, 64, 200))
		nb := len(b.s.kevents())
		a.send(2, tre(300, 64, 300))
		if got := since(b.s.kevents(), nb); len(got) != 0 {
			t.Fatalf("B got %v for A's second treasure", got)
		}
		if d := a.s.denies(); len(d) != 1 || !reflect.DeepEqual(d[0].Cells, [][3]int{{300, 64, 300}}) {
			t.Fatalf("A's denies = %+v", d)
		}
	})
	t.Run("same batch", func(t *testing.T) {
		w, _ := newKingdomWorld(t)
		a := joinK(t, w, "Ann", false)
		b := joinK(t, w, "Bob", false)
		a.send(1, tre(100, 64, 200), tre(300, 64, 300))
		eq(t, "B's frames", b.s.kevents(), []string{"kingdom:ann", fmt.Sprintf("edit:1:%d", a.id)})
		if ks := b.s.kingdomMsgs(); ks[0].X != 100 {
			t.Fatalf("kingdom = %+v, want the first treasure's", ks[0])
		}
		if got := b.s.lastEdit(t).Ops; !reflect.DeepEqual(got, []proto.Op{tre(100, 64, 200)}) {
			t.Fatalf("broadcast ops = %v", got)
		}
		if d := a.s.denies(); len(d) != 1 || !reflect.DeepEqual(d[0].Cells, [][3]int{{300, 64, 300}}) {
			t.Fatalf("A's denies = %+v", d)
		}
	})
}

// A bot never makes a kingdom.
// Red on: no bot check on treasure placement.
func TestKingdomBotTreasureDenied(t *testing.T) {
	w, _ := newKingdomWorld(t)
	b := joinK(t, w, "Bob", false)
	bot := joinK(t, w, "Robo", true)
	bot.send(4, tre(100, 64, 200))
	if got := b.s.kevents(); len(got) != 0 {
		t.Fatalf("B got %v for a bot's treasure", got)
	}
	if d := bot.s.denies(); len(d) != 1 || d[0].Cid != 4 {
		t.Fatalf("bot's denies = %+v", d)
	}
}

// A bot whose name matches the owner's is still denied inside the kingdom, and cannot end it.
// Red on: a filter that keeps every op; an ownership test on the name key alone.
func TestKingdomBotSameNameDenied(t *testing.T) {
	w, _ := newKingdomWorld(t)
	a := joinK(t, w, "Ann", false)
	b := joinK(t, w, "Bob", false)
	a.send(1, tre(100, 64, 200))
	a.leave()
	bot := joinK(t, w, "Ann", true)
	nb := len(b.s.kevents())
	bot.send(5, stone(101, 64, 200), air(100, 64, 200))
	if got := since(b.s.kevents(), nb); len(got) != 0 {
		t.Fatalf("B got %v for a bot named like the owner editing inside", got)
	}
	if d := bot.s.denies(); len(d) != 1 || len(d[0].Cells) != 2 {
		t.Fatalf("bot's denies = %+v", d)
	}
}

// Overlapping boxes are denied (interior, across the seam, y-clamped); touching boxes are accepted
// (also across the seam).
// Red on: a filter that keeps every op; an overlap test that ignores the seam or the y range.
func TestKingdomOverlap(t *testing.T) {
	cases := []struct {
		name   string
		a, b   proto.Op
		accept bool
	}{
		{"interior overlap", tre(100, 64, 200), tre(120, 64, 200), false},
		{"seam overlap (A at 505, B at 20)", tre(505, 64, 200), tre(20, 64, 200), false},
		{"seam overlap (A at 3, B at 488)", tre(3, 64, 200), tre(488, 64, 200), false},
		{"touching across the seam the other way (A 500..18, B 469..499)", tre(3, 64, 200), tre(484, 64, 200), true},
		{"y-clamped overlap", tre(100, 5, 200), tre(110, 30, 200), false},
		{"z overlap", tre(100, 64, 200), tre(100, 64, 225), false},
		{"touching on x (B's box starts at A's x1+1)", tre(100, 64, 200), tre(131, 64, 200), true},
		{"touching across the seam (A 490..8, B 9..39)", tre(505, 64, 200), tre(24, 64, 200), true},
		{"touching on y", tre(100, 64, 200), tre(100, 95, 200), true},
		{"y-disjoint (clamped)", tre(100, 5, 200), tre(100, 36, 200), true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w, _ := newKingdomWorld(t)
			a := joinK(t, w, "Ann", false)
			b := joinK(t, w, "Bob", false)
			c := joinK(t, w, "Cara", false)
			a.send(1, tc.a)
			// B's own treasure cell is never inside A's box here: these are overlap verdicts, not foreign ones.
			if proto.BoxContains(proto.KingdomBox(int(tc.a[0]), int(tc.a[1]), int(tc.a[2]), 256), int(tc.b[0]), int(tc.b[1]), int(tc.b[2])) {
				t.Fatalf("bad case: B's cell is inside A's box")
			}
			nc := len(c.s.kevents())
			b.send(2, tc.b)
			got := since(c.s.kevents(), nc)
			if tc.accept {
				eq(t, "C's frames", got, []string{"kingdom:bob", fmt.Sprintf("edit:2:%d", b.id)})
				if d := b.s.denies(); len(d) != 0 {
					t.Fatalf("B was denied: %+v", d)
				}
			} else {
				if len(got) != 0 {
					t.Fatalf("C got %v for an overlapping treasure", got)
				}
				if d := b.s.denies(); len(d) != 1 || d[0].Cid != 2 {
					t.Fatalf("B's denies = %+v", d)
				}
			}
		})
	}
}

// A 1009 write onto your own center is kept, as a no-op: no deny, no lifecycle frame.
// Red on: treating it as a second treasure (deny); ending and re-creating the kingdom.
func TestKingdomOwnCenterNoop(t *testing.T) {
	w, _ := newKingdomWorld(t)
	a := joinK(t, w, "Ann", false)
	b := joinK(t, w, "Bob", false)
	a.send(1, tre(100, 64, 200))
	nb := len(b.s.kevents())
	a.send(2, tre(100, 64, 200))
	eq(t, "B's frames", since(b.s.kevents(), nb), []string{fmt.Sprintf("edit:2:%d", a.id)})
	if d := a.s.denies(); len(d) != 0 {
		t.Fatalf("A was denied: %+v", d)
	}
}

// The owner mines the center: B gets kingdom-gone before the edit, and may then edit inside.
// Red on: no end on a center write; the gone frame after the edit.
func TestKingdomOwnerMinesCenter(t *testing.T) {
	w, _ := newKingdomWorld(t)
	a := joinK(t, w, "Ann", false)
	b := joinK(t, w, "Bob", false)
	a.send(1, tre(100, 64, 200))
	// The owner edits inside freely.
	a.send(2, stone(101, 64, 200))
	nb := len(b.s.kevents())
	a.send(3, air(100, 64, 200))
	eq(t, "B's frames", since(b.s.kevents(), nb), []string{"kingdom-gone:ann", fmt.Sprintf("edit:3:%d", a.id)})
	b.send(4, air(101, 64, 200))
	if got := b.s.lastEdit(t); got.Seq != 4 || !reflect.DeepEqual(got.Ops, []proto.Op{air(101, 64, 200)}) {
		t.Fatalf("B's edit after the end = %+v", got)
	}
	if d := b.s.denies(); len(d) != 0 {
		t.Fatalf("B was denied after the end: %+v", d)
	}
	if d := a.s.denies(); len(d) != 0 {
		t.Fatalf("A was denied in its own kingdom: %+v", d)
	}
}

// A moves its kingdom in one batch: [air on the old center, 1009 far away]. B gets kingdom-gone, then
// kingdom (op order), and the server ends with exactly A's new kingdom, in memory and in the flush.
// Red on: broadcasting every kingdom before every kingdom-gone; the second op denied as "already own".
func TestKingdomMoveInOneBatch(t *testing.T) {
	w, ch := newKingdomWorld(t)
	a := joinK(t, w, "Ann", false)
	b := joinK(t, w, "Bob", false)
	a.send(1, tre(100, 64, 200))
	if _, ok := flushBatch(t, w, ch); !ok {
		t.Fatal("no first flush")
	}
	nb := len(b.s.kevents())
	a.send(2, air(100, 64, 200), tre(300, 64, 300))
	eq(t, "B's frames", since(b.s.kevents(), nb), []string{"kingdom-gone:ann", "kingdom:ann", fmt.Sprintf("edit:2:%d", a.id)})
	c := joinK(t, w, "Cara", false)
	ks := c.s.welcome(t).Kingdoms
	if len(ks) != 1 || ks[0].Owner != "ann" || ks[0].X != 300 || ks[0].Z != 300 {
		t.Fatalf("kingdoms after the move = %+v", ks)
	}
	fb, ok := flushBatch(t, w, ch)
	if !ok || len(fb.Kingdoms) != 1 || fb.Kingdoms[0].X != 300 || len(fb.KingdomDel) != 0 {
		t.Fatalf("flush after the move = %+v (want the new row, no delete)", fb)
	}
	// Nobody may edit at the new kingdom; the old place is free.
	b.send(3, stone(301, 64, 300), stone(101, 64, 200))
	if d := b.s.denies(); len(d) != 1 || !reflect.DeepEqual(d[0].Cells, [][3]int{{301, 64, 300}}) {
		t.Fatalf("B's denies = %+v", d)
	}
}

// welcome.kingdoms is always an array, and youKey is the receiver's own name key.
// Red on: Kingdoms left nil (null on the wire); YouKey not set; the list not filled.
func TestKingdomWelcome(t *testing.T) {
	w, _ := newKingdomWorld(t)
	a := joinK(t, w, "Ann", false)
	var raw []byte
	for _, m := range a.s.all() {
		if !m.bin && typeOf(m.data) == proto.TWelcome {
			raw = m.data
		}
	}
	if !bytes.Contains(raw, []byte(`"kingdoms":[]`)) || !bytes.Contains(raw, []byte(`"youKey":"ann"`)) {
		t.Fatalf("empty world's welcome = %s", raw)
	}
	a.send(1, tre(100, 64, 200))
	c := joinK(t, w, "Cara", false)
	wc := c.s.welcome(t)
	if wc.YouKey != "cara" || len(wc.Kingdoms) != 1 || wc.Kingdoms[0] != a.s.kingdomMsgs()[0] {
		t.Fatalf("welcome kingdoms = %+v youKey %q", wc.Kingdoms, wc.YouKey)
	}
	bot := joinK(t, w, "Robo", true)
	if wb := bot.s.welcome(t); len(wb.Kingdoms) != 1 {
		t.Fatalf("a bot's welcome has %d kingdoms, want 1", len(wb.Kingdoms))
	}
}

// The dirty set: a create is an upsert row, an end is a delete, a kingdom unchanged since the last
// flush is not re-sent, and a loaded kingdom is not dirty.
// Red on: batch() not reading the kingdom dirty set; flushed() not clearing it.
func TestKingdomFlush(t *testing.T) {
	w, ch := newKingdomWorld(t)
	a := joinK(t, w, "Ann", false)
	a.send(1, tre(100, 64, 200))
	fb, ok := flushBatch(t, w, ch)
	if !ok || len(fb.Kingdoms) != 1 || len(fb.KingdomDel) != 0 {
		t.Fatalf("flush after create = %+v", fb)
	}
	r := fb.Kingdoms[0]
	if r.Owner != "ann" || r.Name != "Ann" || r.Skin != "skin-ann" || r.X != 100 || r.Y != 64 || r.Z != 200 || r.Created == 0 {
		t.Fatalf("row = %+v", r)
	}
	a.send(2, stone(101, 64, 200))
	if fb, ok := flushBatch(t, w, ch); !ok || len(fb.Kingdoms) != 0 || len(fb.KingdomDel) != 0 {
		t.Fatalf("flush after an ordinary edit = %+v (the kingdom re-sent?)", fb)
	}
	a.send(3, air(100, 64, 200))
	if fb, ok := flushBatch(t, w, ch); !ok || len(fb.Kingdoms) != 0 || !reflect.DeepEqual(fb.KingdomDel, []string{"ann"}) {
		t.Fatalf("flush after the end = %+v", fb)
	}
}

// Loading: a kingdom whose treasure cell is 1009 is restored (box recomputed for the world's
// height); one whose cell is anything else is dropped and queued as a delete, so it is not dropped
// again at every load.
// Red on: no orphan check (bob's kingdom is in the welcome); a drop that is not queued (no delete
// in the flush); loaded rows marked dirty (ann re-sent).
func TestKingdomOrphanDroppedAtLoad(t *testing.T) {
	cells := map[store.CellKey]proto.Cell{
		key(100, 64, 200): {X: 100, Y: 64, Z: 200, ID: proto.TreasureID},
		key(300, 64, 300): {X: 300, Y: 64, Z: 300, ID: 1},
	}
	rows := []store.KingdomRow{
		{Owner: "ann", Name: "Ann", Skin: "s1", X: 100, Y: 64, Z: 200, Created: 11},
		{Owner: "bob", Name: "Bob", Skin: "s2", X: 300, Y: 64, Z: 300, Created: 12},
		{Owner: "cara", Name: "Cara", Skin: "s3", X: 400, Y: 64, Z: 100, Created: 13}, // no cell at all: generated terrain
	}
	ch := make(chan store.FlushBatch, 8)
	w := newTestWorld(t, cells, ch, withoutTickers(), WithKingdoms(rows))
	d := joinK(t, w, "Dan", false)
	ks := d.s.welcome(t).Kingdoms
	want := []proto.Kingdom{{Owner: "ann", Name: "Ann", Skin: "s1", X: 100, Y: 64, Z: 200, Box: proto.KingdomBox(100, 64, 200, 256), Created: 11}}
	if !reflect.DeepEqual(ks, want) {
		t.Fatalf("loaded kingdoms = %+v\nwant %+v", ks, want)
	}
	fb, ok := flushBatch(t, w, ch)
	if !ok || len(fb.Kingdoms) != 0 || !reflect.DeepEqual(sortedStrings(fb.KingdomDel), []string{"bob", "cara"}) {
		t.Fatalf("flush after load = %+v, want deletes for bob and cara only", fb)
	}
	// The loaded kingdom protects its cells.
	d.send(1, stone(101, 64, 200), stone(301, 64, 300))
	if dn := d.s.denies(); len(dn) != 1 || !reflect.DeepEqual(dn[0].Cells, [][3]int{{101, 64, 200}}) {
		t.Fatalf("Dan's denies = %+v", dn)
	}
}

func sortedStrings(s []string) []string {
	out := append([]string{}, s...)
	for i := range out {
		for j := i + 1; j < len(out); j++ {
			if out[j] < out[i] {
				out[i], out[j] = out[j], out[i]
			}
		}
	}
	return out
}

// The frames are the T1 structs, as JSON (spot check: the deny's cells are [[x,y,z]]).
func TestKingdomDenyWire(t *testing.T) {
	w, _ := newKingdomWorld(t)
	a := joinK(t, w, "Ann", false)
	b := joinK(t, w, "Bob", false)
	a.send(1, tre(100, 64, 200))
	b.send(9, stone(100, 65, 200))
	for _, m := range b.s.all() {
		if !m.bin && typeOf(m.data) == proto.TDeny {
			var v map[string]any
			if err := json.Unmarshal(m.data, &v); err != nil {
				t.Fatal(err)
			}
			if string(m.data) != `{"t":"deny","cid":9,"cells":[[100,65,200]]}` {
				t.Fatalf("deny frame = %s", m.data)
			}
			return
		}
	}
	t.Fatal("no deny")
}
