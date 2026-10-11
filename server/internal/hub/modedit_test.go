package hub

import (
	"reflect"
	"testing"
	"time"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

var siegePack = proto.ModPack{Name: "siege", Lo: 1100, Hi: 1299}

// The edit rule of spec C §4.2 (C5), as a pure table: an op is kept only when the old id and the new id both lie
// in the pack's range. An unedited cell is not a pack block.
func TestModEditFilter(t *testing.T) {
	cells := map[store.CellKey]proto.Cell{
		key(10, 70, 10): {X: 10, Y: 70, Z: 10, ID: 1108},
		key(11, 70, 10): {X: 11, Y: 70, Z: 10, ID: 1108},
		key(12, 70, 10): {X: 12, Y: 70, Z: 10, ID: 1},
		key(13, 70, 10): {X: 13, Y: 70, Z: 10, ID: 1108},
		key(14, 70, 10): {X: 14, Y: 70, Z: 10, ID: 1108},
	}
	for _, c := range []struct {
		name string
		op   proto.Op
		kept bool
	}{
		{"pack to pack (the full to empty swap, 1108 to 1112)", proto.Op{10, 70, 10, 1112, 0, 0}, true},
		{"pack to pack (a rotate, 1108 to 1109)", proto.Op{14, 70, 10, 1109, 0, 0}, true},
		{"the first id of the range", proto.Op{14, 70, 10, 1100, 0, 0}, true},
		{"the last id of the range", proto.Op{14, 70, 10, 1299, 0, 0}, true},
		{"pack to air", proto.Op{11, 70, 10, 0, 0, 0}, false},
		{"air to pack on an unedited cell", proto.Op{20, 70, 20, 1108, 0, 0}, false},
		{"stone to pack", proto.Op{12, 70, 10, 1108, 0, 0}, false},
		{"pack to the treasure id", proto.Op{13, 70, 10, 1009, 0, 0}, false},
		{"pack to an id above the range", proto.Op{13, 70, 10, 1300, 0, 0}, false},
		{"pack to the id below the range", proto.Op{13, 70, 10, 1099, 0, 0}, false},
	} {
		kept, denied := ModEditFilter(cells, siegePack, []proto.Op{c.op})
		if c.kept && (len(kept) != 1 || len(denied) != 0) {
			t.Errorf("%s: kept %v denied %v, want the op kept", c.name, kept, denied)
		}
		if !c.kept && (len(kept) != 0 || !reflect.DeepEqual(denied, [][3]int{{int(c.op[0]), int(c.op[1]), int(c.op[2])}})) {
			t.Errorf("%s: kept %v denied %v, want the cell denied", c.name, kept, denied)
		}
	}
	// Two ops on one cell in one batch: the second sees the first (a rotate and then air: air is denied).
	kept, denied := ModEditFilter(cells, siegePack, []proto.Op{{10, 70, 10, 1109, 0, 0}, {10, 70, 10, 0, 0, 0}})
	if len(kept) != 1 || len(denied) != 1 {
		t.Errorf("a rotate then air: kept %v denied %v, want one of each", kept, denied)
	}
	// The cell map is not changed by the filter (the world applies the kept ops).
	if cells[key(10, 70, 10)].ID != 1108 {
		t.Error("ModEditFilter wrote to the cell map")
	}
}

// A pack block is no liquid and no lamp, and the browser's own write of one carries fluid 0 and colour 0. A host op that names a flow
// or a colour on a pack to pack write keeps its id and loses both.
func TestModEditFilterClearsFluidAndColour(t *testing.T) {
	cells := map[store.CellKey]proto.Cell{key(10, 70, 10): {X: 10, Y: 70, Z: 10, ID: 1108}, key(11, 70, 10): {X: 11, Y: 70, Z: 10, ID: 1108}}
	kept, denied := ModEditFilter(cells, siegePack, []proto.Op{{10, 70, 10, 1112, 0x85, 0x1ff8a00}, {11, 70, 10, 1109, 0x80, 0}})
	if len(denied) != 0 || len(kept) != 2 {
		t.Fatalf("kept %v denied %v, want both kept", kept, denied)
	}
	if kept[0] != (proto.Op{10, 70, 10, 1112, 0, 0}) || kept[1] != (proto.Op{11, 70, 10, 1109, 0, 0}) {
		t.Fatalf("kept ops = %v, want the same ids with fluid 0 and colour 0", kept)
	}
}

func TestBucket(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	b := newBucket(4, 8) // 4 a second, burst 8
	if g := b.grant(now, 5); g != 5 {
		t.Fatalf("a full bucket granted %d of 5", g)
	}
	if g := b.grant(now, 5); g != 3 {
		t.Fatalf("3 left, granted %d", g)
	}
	if g := b.grant(now, 1); g != 0 {
		t.Fatalf("an empty bucket granted %d", g)
	}
	if g := b.grant(now.Add(500*time.Millisecond), 5); g != 2 {
		t.Fatalf("half a second at 4 a second gives 2, granted %d", g)
	}
	if g := b.grant(now.Add(time.Hour), 100); g != 8 {
		t.Fatalf("the burst caps the refill at 8, granted %d", g)
	}
}
