package store

import (
	"reflect"
	"testing"

	"minicraft/server/internal/proto"
)

// Kingdoms (docs/superpowers/specs/2026-10-08-kingdoms-design.md §5): one row per (world, owner),
// written in the same flush transaction as the cells.

func kingdomRow(owner string, x, y, z int, created int64) KingdomRow {
	return KingdomRow{Owner: owner, Name: "Name " + owner, Skin: "skin-" + owner, X: x, Y: y, Z: z, Created: created}
}

func treasureCell(x, y, z int) proto.Cell {
	return proto.Cell{X: int32(x), Y: int32(y), Z: int32(z), ID: proto.TreasureID}
}

func loadKingdoms(t *testing.T, s *Store, wid int64) []KingdomRow {
	t.Helper()
	got, err := s.LoadKingdoms(wid)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func mustFlush(t *testing.T, s *Store, b FlushBatch) {
	t.Helper()
	if _, err := s.Flush(b); err != nil {
		t.Fatal(err)
	}
}

// A flushed kingdom survives a reopen with every column, ordered by creation time.
// Red on: Flush that never writes the kingdoms; LoadKingdoms that drops or swaps a column.
func TestKingdomsFlushReload(t *testing.T) {
	s, path := openTemp(t)
	w := mustCreate(t, s, "Home")
	ann, bob := kingdomRow("ann", 505, 64, 200, 20), kingdomRow("bob", 100, 5, 300, 10)
	mustFlush(t, s, FlushBatch{WID: w.WID, LastSeq: 1, Cells: []proto.Cell{treasureCell(505, 64, 200), treasureCell(100, 5, 300)},
		Kingdoms: []KingdomRow{ann, bob}})
	s.Close()
	s2, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	if got := loadKingdoms(t, s2, w.WID); !reflect.DeepEqual(got, []KingdomRow{bob, ann}) {
		t.Fatalf("reloaded kingdoms = %+v\nwant %+v", got, []KingdomRow{bob, ann})
	}
	if got := loadKingdoms(t, s2, w.WID+1); len(got) != 0 {
		t.Fatalf("another world has kingdoms: %+v", got)
	}
}

// A kingdom ended and flushed stays gone after a reload.
// Red on: Flush that ignores KingdomDel.
func TestKingdomsEndStaysGone(t *testing.T) {
	s, path := openTemp(t)
	w := mustCreate(t, s, "Home")
	mustFlush(t, s, FlushBatch{WID: w.WID, LastSeq: 1, Kingdoms: []KingdomRow{kingdomRow("ann", 1, 2, 3, 1), kingdomRow("bob", 100, 2, 3, 2)}})
	mustFlush(t, s, FlushBatch{WID: w.WID, LastSeq: 2, KingdomDel: []string{"ann"}})
	s.Close()
	s2, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	if got := loadKingdoms(t, s2, w.WID); len(got) != 1 || got[0].Owner != "bob" {
		t.Fatalf("after ann's end: %+v, want bob's only", got)
	}
}

// A move (end, then create, for the same owner within one flush window) reloads as the new kingdom:
// the hub hands the final state (an upsert over the old row), and even a batch carrying both the
// delete and the upsert for one owner ends with the upsert (deletes run first).
// Red on: an INSERT without ON CONFLICT (the move fails on the primary key); deletes applied after
// the upserts (the second case loses the kingdom).
func TestKingdomsMoveInOneFlush(t *testing.T) {
	s, _ := openTemp(t)
	defer s.Close()
	w := mustCreate(t, s, "Home")
	mustFlush(t, s, FlushBatch{WID: w.WID, LastSeq: 1, Kingdoms: []KingdomRow{kingdomRow("ann", 100, 64, 200, 1)}})
	moved := kingdomRow("ann", 300, 70, 300, 2)
	mustFlush(t, s, FlushBatch{WID: w.WID, LastSeq: 2, Kingdoms: []KingdomRow{moved}})
	if got := loadKingdoms(t, s, w.WID); !reflect.DeepEqual(got, []KingdomRow{moved}) {
		t.Fatalf("after the move: %+v", got)
	}
	again := kingdomRow("ann", 50, 60, 70, 3)
	mustFlush(t, s, FlushBatch{WID: w.WID, LastSeq: 3, KingdomDel: []string{"ann"}, Kingdoms: []KingdomRow{again}})
	if got := loadKingdoms(t, s, w.WID); !reflect.DeepEqual(got, []KingdomRow{again}) {
		t.Fatalf("after a delete+upsert batch: %+v", got)
	}
}

// DeleteWorld removes the world's kingdoms, and only its.
// Red on: DeleteWorld without the kingdoms DELETE.
func TestKingdomsDeleteWorld(t *testing.T) {
	s, _ := openTemp(t)
	defer s.Close()
	w1, w2 := mustCreate(t, s, "One"), mustCreate(t, s, "Two")
	mustFlush(t, s, FlushBatch{WID: w1.WID, Kingdoms: []KingdomRow{kingdomRow("ann", 1, 2, 3, 1)}})
	mustFlush(t, s, FlushBatch{WID: w2.WID, Kingdoms: []KingdomRow{kingdomRow("ann", 1, 2, 3, 1)}})
	if err := s.DeleteWorld(w1.WID); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := s.db.QueryRow(`SELECT count(*) FROM kingdoms WHERE wid = ?`, w1.WID).Scan(&n); err != nil || n != 0 {
		t.Fatalf("deleted world has %d kingdom rows (err %v)", n, err)
	}
	if got := loadKingdoms(t, s, w2.WID); len(got) != 1 {
		t.Fatalf("the other world has %d kingdoms, want 1", len(got))
	}
}

// A batch that fails after its kingdoms were written leaves no kingdom behind (and no cell): a
// treasure cell and its row are saved together or not at all.
// Red on: writing the kingdoms outside the flush transaction.
func TestKingdomsFlushAtomic(t *testing.T) {
	s, _ := openTemp(t)
	defer s.Close()
	w := mustCreate(t, s, "Home")
	// The last_seq UPDATE is the flush's last write, after the kingdoms.
	if _, err := s.db.Exec(`CREATE TRIGGER boom BEFORE UPDATE ON worlds BEGIN SELECT RAISE(ABORT, 'boom'); END`); err != nil {
		t.Fatal(err)
	}
	_, err := s.Flush(FlushBatch{WID: w.WID, LastSeq: 1, Cells: []proto.Cell{treasureCell(1, 2, 3)},
		Kingdoms: []KingdomRow{kingdomRow("ann", 1, 2, 3, 1)}})
	if err == nil {
		t.Fatal("Flush should fail")
	}
	if got := loadKingdoms(t, s, w.WID); len(got) != 0 {
		t.Fatalf("a failed flush left %d kingdoms", len(got))
	}
}
