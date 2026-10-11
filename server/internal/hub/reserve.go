package hub

import (
	"time"

	"minicraft/server/internal/proto"
)

// The reserve (spec C §4.5, C34): after a treasure falls, its old box stays reserved for the owner for
// proto.ModReserve while the owner is online. Another player's treasure whose box overlaps it is denied. The
// owner's own placement ends the reserve, and so does his leave. It lives in memory only (it is not saved).

type reserve struct {
	box   [6]int32
	until time.Time
}

// reservedAgainst reports whether a treasure of `owner` with this box overlaps the live reserve of another owner.
// An expired entry is dropped on the way.
func (w *World) reservedAgainst(owner string, box [6]int32) bool {
	now := w.now()
	hit := false
	for o, r := range w.reserved {
		if !now.Before(r.until) {
			delete(w.reserved, o)
			continue
		}
		if o != owner && proto.BoxOverlaps(r.box, box) {
			hit = true
		}
	}
	return hit
}
