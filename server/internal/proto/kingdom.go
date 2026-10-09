package proto

// KingdomRadius is how far a kingdom reaches from its treasure on every axis: 31 cells a side
// (kingdoms spec §4.1).
const KingdomRadius = 15

// wrapX brings any x onto the 0…511 ring.
func wrapX(x int) int {
	return ((x % WorldSize) + WorldSize) % WorldSize
}

// KingdomBox is the inclusive box around the treasure cell (x, y, z), in the [6]int32 convention of
// BoxCheck: x wraps, so near the seam it is a seam box (x0 > x1); y is clamped to [0, height−1] and
// z to [0, 511] (R4: clamped, not refused). The TS twin is kingdomBox in src/net/kingdom-box.ts;
// both check src/net/kingdom-box.vectors.json.
func KingdomBox(x, y, z, height int) [6]int32 {
	return [6]int32{
		int32(wrapX(x - KingdomRadius)),
		int32(max(0, y-KingdomRadius)),
		int32(max(0, z-KingdomRadius)),
		int32(wrapX(x + KingdomRadius)),
		int32(min(height-1, y+KingdomRadius)),
		int32(min(WorldSize-1, z+KingdomRadius)),
	}
}

// BoxContains reports whether block (x, y, z) is inside the box. x is wrapped first, so a caller
// may pass it off the 0…511 range. The twin of boxContains in src/net/geotag-box.ts.
func BoxContains(b [6]int32, x, y, z int) bool {
	if y < int(b[1]) || y > int(b[4]) || z < int(b[2]) || z > int(b[5]) {
		return false
	}
	return wrapX(x-int(b[0])) < BoxSpanX(b)
}

// BoxOverlaps reports whether two boxes share at least one block, wrap-aware in x. Boxes that only
// touch (share a face but no cell) do not overlap. The twin of boxOverlaps in src/net/geotag-box.ts.
func BoxOverlaps(a, b [6]int32) bool {
	if a[1] > b[4] || b[1] > a[4] || a[2] > b[5] || b[2] > a[5] {
		return false
	}
	for _, ra := range seamRanges(a) {
		for _, rb := range seamRanges(b) {
			if ra[0] < rb[1] && rb[0] < ra[1] {
				return true
			}
		}
	}
	return false
}

// seamRanges is the canonical x ranges a box covers, as [from, toExclusive): one, or two for a seam
// box ([x0, 512) then [0, x1+1)). splitSeam in src/net/geotag-box.ts.
func seamRanges(b [6]int32) [][2]int {
	x0, x1 := int(b[0]), int(b[3])
	if x0 <= x1 {
		return [][2]int{{x0, x1 + 1}}
	}
	return [][2]int{{x0, WorldSize}, {0, x1 + 1}}
}
