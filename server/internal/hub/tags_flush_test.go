package hub

import (
	"fmt"
	"sync/atomic"
	"testing"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

func flushBatch(t *testing.T, w *World, ch chan store.FlushBatch) (store.FlushBatch, bool) {
	t.Helper()
	w.Submit(CmdFlush{})
	_ = w.Online() // a round trip: the flush has run
	select {
	case b := <-ch:
		return b, true
	default:
		return store.FlushBatch{}, false
	}
}

// A tag-only change (no pos, no edit) is flushed, once, and an idle flush after it hands nothing over.
// Red on: dropping `len(w.tagDirty) == 0` from batch()'s nothing-to-write test (no batch at all);
// flushed() not clearing tagDirty (the idle flush re-sends the row).
func TestTagOnlyChangeIsFlushed(t *testing.T) {
	flushCh := make(chan store.FlushBatch, 16)
	w := newTestWorld(t, nil, flushCh, withoutTickers())
	a := joinTags(t, w, "Ann", "a", true, true)
	m := in("road", 0)
	m.Key, m.Visible, m.Label, m.Data = "k", true, "Main", raw(`{"d":1}`)
	tag := a.mustSet(t, m)
	b, ok := flushBatch(t, w, flushCh)
	if !ok || len(b.Cells) != 0 || len(b.Players) != 0 || len(b.TagDel) != 0 || len(b.Tags) != 1 {
		t.Fatalf("tag-only flush = %+v, ok %v", b, ok)
	}
	want := store.TagRow{ID: tag.ID, Tagger: "ann", By: "Ann", Type: "road", Key: "k", Box: tag.Box, Visible: true, Label: "Main", Rev: 1, Created: tag.Created, Updated: tag.Updated, Data: []byte(`{"d":1}`)}
	if fmt.Sprintf("%+v", b.Tags[0]) != fmt.Sprintf("%+v", want) {
		t.Fatalf("row = %+v\nwant %+v", b.Tags[0], want)
	}
	if b2, ok := flushBatch(t, w, flushCh); ok {
		t.Fatalf("an idle flush handed over %+v", b2)
	}
	// An update re-sends just that row; the final flush at Stop carries a pending change too.
	up := in("road", 0)
	up.ID = tag.ID
	a.mustSet(t, up)
	w.Stop()
	if b3 := <-flushCh; len(b3.Tags) != 1 || b3.Tags[0].Rev != 2 || len(b3.TagDel) != 0 {
		t.Fatalf("final flush = %+v", b3)
	}
}

// A tag created and removed inside one flush writes nothing (no row, no DELETE, no batch); one removed
// after it reached the store is a TagDel; a removed-then-recreated key is a new id.
// Red on: tagRm marking every removal dirty-false (the first case hands over a TagDel for a row the
// store never had); tagRm not marking at all (the second case hands over nothing and the row stays).
func TestTagCreateRemoveFlushes(t *testing.T) {
	flushCh := make(chan store.FlushBatch, 16)
	w := newTestWorld(t, nil, flushCh, withoutTickers())
	a := joinTags(t, w, "Ann", "a", true, true)
	m := in("road", 0)
	m.Key = "k"
	t1 := a.mustSet(t, m)
	if g := a.rm(t, t1.ID); !g.Ok {
		t.Fatal(g)
	}
	if b, ok := flushBatch(t, w, flushCh); ok {
		t.Fatalf("create+remove in one flush handed over %+v", b)
	}
	// With an unrelated edit in the same flush, the batch still has no tag work.
	t2 := a.mustSet(t, m)
	a.rm(t, t2.ID)
	w.Submit(edit(a.id, a.s, 1, proto.Op{1, 2, 3, 4, 0, 0}))
	if b, ok := flushBatch(t, w, flushCh); !ok || len(b.Cells) != 1 || len(b.Tags) != 0 || len(b.TagDel) != 0 {
		t.Fatalf("flush with a cancelled tag = %+v, ok %v", b, ok)
	}
	// Separate flushes: the row is written, then deleted.
	t3 := a.mustSet(t, m)
	if b, ok := flushBatch(t, w, flushCh); !ok || len(b.Tags) != 1 || b.Tags[0].ID != t3.ID {
		t.Fatalf("flush 1 = %+v, ok %v", b, ok)
	}
	a.rm(t, t3.ID)
	b, ok := flushBatch(t, w, flushCh)
	if !ok || len(b.Tags) != 0 || len(b.TagDel) != 1 || b.TagDel[0] != t3.ID {
		t.Fatalf("flush 2 = %+v, ok %v", b, ok)
	}
	// Updated after a flush then removed before the next: a TagDel, not a stale upsert.
	t4 := a.mustSet(t, m)
	flushBatch(t, w, flushCh)
	up := in("road", 0)
	up.ID, up.Label = t4.ID, "x"
	a.mustSet(t, up)
	a.rm(t, t4.ID)
	if b, ok := flushBatch(t, w, flushCh); !ok || len(b.Tags) != 0 || len(b.TagDel) != 1 || b.TagDel[0] != t4.ID {
		t.Fatalf("flush 3 = %+v, ok %v", b, ok)
	}
	if t4.ID == t1.ID || t4.ID == t3.ID || t3.ID == t1.ID {
		t.Fatalf("an id was reused: %d %d %d", t1.ID, t3.ID, t4.ID)
	}
}

// A world built over stored rows holds them, counts them against the caps, takes ids from the
// shared counter, and does not re-flush them.
// Red on: WithTags that skips indexTag's counters (the cap row gets ok); ignoring the shared counter
// (the new id is 1, not 501); marking loaded rows dirty (the idle flush returns a batch).
func TestTagReloadFromRows(t *testing.T) {
	rows := []store.TagRow{
		{ID: 40, Tagger: "ann", By: "Ann", Type: "road", Key: "k", Box: [6]int32{1, 1, 1, 1, 1, 1}, Visible: true, Rev: 5, Created: 1, Updated: 2, Data: []byte(`{"a":1}`)},
		{ID: 41, Tagger: "ann", By: "Ann", Type: "door", Box: [6]int32{2, 2, 2, 2, 2, 2}, Rev: 1, Created: 1, Updated: 1},
	}
	ids := new(atomic.Int64)
	ids.Store(500)
	flushCh := make(chan store.FlushBatch, 4)
	w := NewWorld(testRow, map[store.CellKey]proto.Cell{}, &fakeLoader{rows: map[string]store.PlayerRow{}}, flushCh,
		withoutTickers(), WithTags(rows, ids), withTagLimits(proto.TagLimits{MaxPerWorld: 3, MaxPerTagger: 2, MaxData: 4096, MaxBytesWorld: 1 << 20, MaxBytesTagger: 1 << 20}))
	t.Cleanup(w.Stop)
	a := joinTags(t, w, "Ann", "a", true, true)
	list := w.tagList()
	if len(list) != 2 || list[0].ID != 40 || list[0].Rev != 5 || string(list[1].Data) != `{}` {
		t.Fatalf("world over loaded rows holds %+v", list)
	}
	if g := a.set(t, in("road", 3)); g.Err != "full" {
		t.Fatalf("Ann holds 2 loaded tags and her cap is 2: %+v, want full", g)
	}
	b := joinTags(t, w, "Bob", "b", true, true)
	if tag := b.mustSet(t, in("road", 4)); tag.ID != 501 {
		t.Fatalf("new id = %d, want 501 (the shared counter)", tag.ID)
	}
	if g := a.set(t, proto.TagSet{Type: "road", Key: "k", Box: fbox(1, 1, 1, 1, 1, 1), Visible: true, Data: raw(`{"a":1}`), Label: ""}); !g.Ok || g.Tag.ID != 40 || g.Tag.Rev != 5 {
		t.Fatalf("a restarted producer re-asserting its stored tag: %+v (want the same id, rev 5, no bump)", g)
	}
	b2, ok := flushBatch(t, w, flushCh)
	if !ok || len(b2.Tags) != 1 || b2.Tags[0].ID != 501 {
		t.Fatalf("flush = %+v, ok %v: only Bob's new tag is dirty", b2, ok)
	}
}
