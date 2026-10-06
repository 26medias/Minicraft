package store

import (
	"reflect"
	"testing"
)

func tagRow(id int64, tagger, key string) TagRow {
	return TagRow{
		ID: id, Tagger: tagger, By: "By " + tagger, Type: "road", Key: key,
		Box: [6]int32{505, 64, 10, 6, 66, 12}, Visible: id%2 == 1, Label: "Main St",
		Rev: 3, Created: 1000 + id, Updated: 2000 + id, Data: []byte(`{"dir":"n","half":2}`),
	}
}

func loadTags(t *testing.T, s *Store, wid int64) []TagRow {
	t.Helper()
	got, err := s.LoadTags(wid)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

// A tag-only batch (no cells, no players) is written, upserted by id on the next batch, and deleted by
// TagDel; LoadTags returns every column, ordered by id.
// Red on: Flush that never calls flushTags (nothing loads back); LoadTags that leaves a column out
// of its SELECT or Scan order (the struct comparison differs); a flushTags without the DELETE loop (the
// removed id is still there).
func TestTagsRoundTrip(t *testing.T) {
	s, _ := openTemp(t)
	defer s.Close()
	w := mustCreate(t, s, "Home")
	a, b, c := tagRow(10001, "ann", "a"), tagRow(10002, "ann", ""), tagRow(10003, "bob", "a")
	if _, err := s.Flush(FlushBatch{WID: w.WID, Tags: []TagRow{c, a, b}}); err != nil {
		t.Fatal(err)
	}
	if got := loadTags(t, s, w.WID); !reflect.DeepEqual(got, []TagRow{a, b, c}) {
		t.Fatalf("loaded %+v, want %+v", got, []TagRow{a, b, c})
	}
	a.Rev, a.Label, a.Box = 4, "Elm St", [6]int32{1, 2, 3, 4, 5, 6}
	if _, err := s.Flush(FlushBatch{WID: w.WID, Tags: []TagRow{a}, TagDel: []int64{10002}}); err != nil {
		t.Fatal(err)
	}
	if got := loadTags(t, s, w.WID); !reflect.DeepEqual(got, []TagRow{a, c}) {
		t.Fatalf("after upsert+delete loaded %+v, want %+v", got, []TagRow{a, c})
	}
	if empty := loadTags(t, s, w.WID+99); len(empty) != 0 {
		t.Fatalf("another wid loaded %d tags", len(empty))
	}
	// Empty data is stored as {}.
	d := tagRow(10004, "ann", "d")
	d.Data = nil
	if _, err := s.Flush(FlushBatch{WID: w.WID, Tags: []TagRow{d}}); err != nil {
		t.Fatal(err)
	}
	if got := loadTags(t, s, w.WID); string(got[len(got)-1].Data) != `{}` {
		t.Fatalf("empty data stored as %q, want {}", got[len(got)-1].Data)
	}
}

// Moving a key between two tags of one tagger inside one batch (the swap) must not trip the unique
// index half-way, or the whole flush, cells included, rolls back.
// Red on: removing the `UPDATE geotags SET key = ”` pre-clear in flushTags.
func TestTagKeySwapInOneFlush(t *testing.T) {
	s, _ := openTemp(t)
	defer s.Close()
	w := mustCreate(t, s, "Home")
	a, b := tagRow(10001, "ann", "a"), tagRow(10002, "ann", "b")
	if _, err := s.Flush(FlushBatch{WID: w.WID, Tags: []TagRow{a, b}}); err != nil {
		t.Fatal(err)
	}
	a.Key, b.Key = "b", "a"
	if _, err := s.Flush(FlushBatch{WID: w.WID, LastSeq: 1, Cells: cellsBox(3, 4), Tags: []TagRow{a, b}}); err != nil {
		t.Fatalf("key swap flush failed: %v", err)
	}
	if got := loadTags(t, s, w.WID); !reflect.DeepEqual(got, []TagRow{a, b}) {
		t.Fatalf("after swap loaded %+v", got)
	}
	if cells, _, _ := s.LoadCells(w.WID); len(cells) != 3 {
		t.Fatalf("the cells of the swap batch did not land: %d", len(cells))
	}
}

// (wid, tagger, key) is unique where key != ”: the same key is fine for another tagger, another
// world, or an empty key.
// Red on: dropping the unique index from the schema (the duplicate insert succeeds).
func TestTagKeyUnique(t *testing.T) {
	s, _ := openTemp(t)
	defer s.Close()
	w1, w2 := mustCreate(t, s, "One"), mustCreate(t, s, "Two")
	if _, err := s.Flush(FlushBatch{WID: w1.WID, Tags: []TagRow{tagRow(10001, "ann", "k"), tagRow(10002, "bob", "k"), tagRow(10003, "ann", ""), tagRow(10004, "ann", "")}}); err != nil {
		t.Fatalf("legal duplicates refused: %v", err)
	}
	if _, err := s.Flush(FlushBatch{WID: w2.WID, Tags: []TagRow{tagRow(10005, "ann", "k")}}); err != nil {
		t.Fatalf("same key in another world refused: %v", err)
	}
	if _, err := s.Flush(FlushBatch{WID: w1.WID, Tags: []TagRow{tagRow(10006, "ann", "k")}}); err == nil {
		t.Fatal("a second tag with the same (wid, tagger, key) was accepted")
	}
}

// DeleteWorld removes the world's tags in the same transaction and leaves other worlds' alone.
// Red on: removing the geotags clause from DeleteWorld.
func TestTagsDeleteWorld(t *testing.T) {
	s, _ := openTemp(t)
	defer s.Close()
	w1, w2 := mustCreate(t, s, "One"), mustCreate(t, s, "Two")
	if _, err := s.Flush(FlushBatch{WID: w1.WID, Tags: []TagRow{tagRow(10001, "ann", "a")}}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Flush(FlushBatch{WID: w2.WID, Tags: []TagRow{tagRow(10002, "ann", "a")}}); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteWorld(w1.WID); err != nil {
		t.Fatal(err)
	}
	if got := loadTags(t, s, w1.WID); len(got) != 0 {
		t.Fatalf("deleted world still has %d tags", len(got))
	}
	if got := loadTags(t, s, w2.WID); len(got) != 1 {
		t.Fatalf("the other world has %d tags, want 1", len(got))
	}
}

// A batch that fails after its tags were written leaves no tag behind.
// Red on: writing the tags outside the flush transaction.
func TestFlushTagsAtomic(t *testing.T) {
	s, _ := openTemp(t)
	defer s.Close()
	w := mustCreate(t, s, "Home")
	if _, err := s.db.Exec(`CREATE TRIGGER boom BEFORE INSERT ON players BEGIN SELECT RAISE(ABORT, 'boom'); END`); err != nil {
		t.Fatal(err)
	}
	_, err := s.Flush(FlushBatch{WID: w.WID, Tags: []TagRow{tagRow(10001, "ann", "a")}, Players: []PlayerRow{{NameKey: "a", Name: "A", Skin: "s"}}})
	if err == nil {
		t.Fatal("Flush should fail")
	}
	if got := loadTags(t, s, w.WID); len(got) != 0 {
		t.Fatalf("a failed flush left %d tags", len(got))
	}
}

// The id seed is max(sqlite_sequence, MAX(id)) + 10,000, so removing the highest id and restarting
// never reuses it, and an empty database seeds at 10,000.
// Red on: a seed of MAX(id)+10000 only (the exact check after the delete fails: 20002 != 20003); a
// seed without the gap (10003 != 20003); a seed from sqlite_sequence only (the unflushed-id case is
// the gap's job, covered by the first assertion's MAX(id) leg when the sequence row is absent).
func TestTagIDSeed(t *testing.T) {
	s, path := openTemp(t)
	w := mustCreate(t, s, "Home")
	if got, err := s.TagIDSeed(); err != nil || got != 10000 {
		t.Fatalf("empty seed = %d, %v; want 10000", got, err)
	}
	if _, err := s.Flush(FlushBatch{WID: w.WID, Tags: []TagRow{tagRow(10001, "a", "a"), tagRow(10002, "a", "b"), tagRow(10003, "a", "c")}}); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.TagIDSeed(); got != 20003 {
		t.Fatalf("seed = %d, want 20003", got)
	}
	if _, err := s.Flush(FlushBatch{WID: w.WID, TagDel: []int64{10003}}); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s2, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	if got, err := s2.TagIDSeed(); err != nil || got != 20003 {
		t.Fatalf("seed after deleting the highest id and reopening = %d, %v; want 20003 (AUTOINCREMENT remembers 10003)", got, err)
	}
	// Rows with the highest id present but no sequence row yet (a database written by hand): MAX(id) leg.
	if _, err := s2.db.Exec(`DELETE FROM sqlite_sequence WHERE name = 'geotags'`); err != nil {
		t.Fatal(err)
	}
	if got, _ := s2.TagIDSeed(); got != 20002 {
		t.Fatalf("seed from MAX(id) alone = %d, want 20002", got)
	}
}
