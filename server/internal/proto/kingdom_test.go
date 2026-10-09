package proto

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// kingdomVectorsPath is the file src/net/kingdom-box.test.ts loads too: one set of cases, two
// implementations (KingdomBox / BoxOverlaps here, kingdomBox / boxOverlaps there).
var kingdomVectorsPath = filepath.Join("..", "..", "..", "src", "net", "kingdom-box.vectors.json")

type kingdomVectors struct {
	Boxes []struct {
		Name   string   `json:"name"`
		Centre [3]int   `json:"centre"`
		Height int      `json:"height"`
		Box    [6]int32 `json:"box"`
	} `json:"boxes"`
	Overlaps []struct {
		Name    string   `json:"name"`
		A       [6]int32 `json:"a"`
		B       [6]int32 `json:"b"`
		Overlap bool     `json:"overlap"`
	} `json:"overlaps"`
}

func loadKingdomVectors(t *testing.T) kingdomVectors {
	t.Helper()
	b, err := os.ReadFile(kingdomVectorsPath)
	if err != nil {
		t.Fatalf("kingdom vectors missing: %v", err)
	}
	var v kingdomVectors
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	if len(v.Boxes) == 0 || len(v.Overlaps) == 0 {
		t.Fatalf("kingdom vectors: %d boxes, %d overlaps", len(v.Boxes), len(v.Overlaps))
	}
	return v
}

func TestKingdomBoxVectors(t *testing.T) {
	for _, v := range loadKingdomVectors(t).Boxes {
		t.Run(v.Name, func(t *testing.T) {
			got := KingdomBox(v.Centre[0], v.Centre[1], v.Centre[2], v.Height)
			if got != v.Box {
				t.Fatalf("KingdomBox(%v, %d) = %v, want %v", v.Centre, v.Height, got, v.Box)
			}
			// The centre is always inside its own box, and so is every corner of the box.
			if !BoxContains(got, v.Centre[0], v.Centre[1], v.Centre[2]) {
				t.Fatalf("the centre %v is not in its box %v", v.Centre, got)
			}
			for _, x := range []int{int(got[0]), int(got[3])} {
				for _, y := range []int{int(got[1]), int(got[4])} {
					for _, z := range []int{int(got[2]), int(got[5])} {
						if !BoxContains(got, x, y, z) {
							t.Fatalf("corner %d,%d,%d not in %v", x, y, z, got)
						}
					}
				}
			}
			// One step outside on each side is out (unless that side is clamped to the world).
			if out := int(got[0]) - 1; BoxSpanX(got) < WorldSize && BoxContains(got, (out+WorldSize)%WorldSize, v.Centre[1], v.Centre[2]) {
				t.Fatalf("x0-1 is inside %v", got)
			}
			if out := int(got[3]) + 1; BoxSpanX(got) < WorldSize && BoxContains(got, out%WorldSize, v.Centre[1], v.Centre[2]) {
				t.Fatalf("x1+1 is inside %v", got)
			}
			if BoxContains(got, v.Centre[0], int(got[4])+1, v.Centre[2]) || BoxContains(got, v.Centre[0], int(got[1])-1, v.Centre[2]) {
				t.Fatalf("a cell just above or below %v is inside", got)
			}
			if BoxContains(got, v.Centre[0], v.Centre[1], int(got[5])+1) || BoxContains(got, v.Centre[0], v.Centre[1], int(got[2])-1) {
				t.Fatalf("a cell just north or south of %v is inside", got)
			}
		})
	}
}

func TestKingdomOverlapVectors(t *testing.T) {
	for _, v := range loadKingdomVectors(t).Overlaps {
		t.Run(v.Name, func(t *testing.T) {
			if got := BoxOverlaps(v.A, v.B); got != v.Overlap {
				t.Fatalf("BoxOverlaps(%v, %v) = %v, want %v", v.A, v.B, got, v.Overlap)
			}
			if got := BoxOverlaps(v.B, v.A); got != v.Overlap {
				t.Fatalf("BoxOverlaps(%v, %v) = %v, want %v (swapped)", v.B, v.A, got, v.Overlap)
			}
		})
	}
}

// A cell at x=3 is inside a kingdom centred at x=505 (review focus 2), and x off the 0…511 range
// is wrapped by BoxContains itself.
func TestKingdomBoxContainsAcrossSeam(t *testing.T) {
	box := KingdomBox(505, 64, 100, 256)
	for _, x := range []int{3, 8, 490, 511, 0, 515, -10} {
		if !BoxContains(box, x, 64, 100) {
			t.Fatalf("x=%d not in seam box %v", x, box)
		}
	}
	for _, x := range []int{9, 489, 250} {
		if BoxContains(box, x, 64, 100) {
			t.Fatalf("x=%d wrongly in seam box %v", x, box)
		}
	}
}
