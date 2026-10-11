package hub

import (
	"log"
	"sort"
	"time"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// Kingdoms (docs/superpowers/specs/2026-10-08-kingdoms-design.md §4.3, §5): a treasure block claims
// the 31³ box around it for its owner. Everything here runs in run(), the world goroutine, like edits
// do. The world holds at most one kingdom per owner (by NameKey); the boxes never overlap.

// WithKingdoms loads a world's stored kingdoms. Each box is recomputed from the treasure cell and
// the world's height. A kingdom whose treasure cell is not TreasureID (an orphan: the cell changed
// without its row) is dropped, logged, and queued as a delete, so it is not dropped again at every
// load. Loaded kingdoms are not dirty. It reads the cells, which NewWorld sets before the options run.
func WithKingdoms(rows []store.KingdomRow) Option {
	return func(w *World) {
		for _, r := range rows {
			c, ok := w.cells[store.CellKey{X: int32(r.X), Y: int32(r.Y), Z: int32(r.Z)}]
			if !ok || c.ID != proto.TreasureID {
				log.Printf("hub: world %d: dropping the kingdom of %q at %d,%d,%d: its treasure cell is gone", w.row.WID, r.Owner, r.X, r.Y, r.Z)
				w.kingdomDirty[r.Owner] = nil
				continue
			}
			w.kingdoms[r.Owner] = &proto.Kingdom{
				Owner: r.Owner, Name: r.Name, Skin: r.Skin, X: r.X, Y: r.Y, Z: r.Z,
				Box: proto.KingdomBox(r.X, r.Y, r.Z, w.row.Height), Created: r.Created,
			}
		}
	}
}

// kingdomAt is the kingdom whose box holds the cell, or nil. The boxes never overlap, so there is at
// most one.
func (w *World) kingdomAt(x, y, z int) *proto.Kingdom {
	for _, k := range w.kingdoms {
		if proto.BoxContains(k.Box, x, y, z) {
			return k
		}
	}
	return nil
}

// kingdomOverlaps reports whether box shares a cell with any kingdom's box.
func (w *World) kingdomOverlaps(box [6]int32) bool {
	for _, k := range w.kingdoms {
		if proto.BoxOverlaps(k.Box, box) {
			return true
		}
	}
	return false
}

// filterOps applies the §4.3 rules to one edit batch from p, op by op, against the kingdom set as it
// stands after the batch's earlier ops. It returns the kept ops, the denied ops' cells, and the
// lifecycle frames (`kingdom` / `kingdom-gone`) in op order; the kingdom set and its dirty set are
// already updated. The caller broadcasts life first, then the kept ops' edit.
func (w *World) filterOps(p *Player, ops []proto.Op) (kept []proto.Op, denied [][3]int, life [][]byte) {
	kept = make([]proto.Op, 0, len(ops))
	for _, o := range ops {
		x, y, z := int(o[0]), int(o[1]), int(o[2])
		k := w.kingdomAt(x, y, z)
		// 1. Someone else's kingdom, or any kingdom for a bot (even one named like the owner).
		if k != nil && (p.Bot || k.Owner != p.NameKey) {
			denied = append(denied, [3]int{x, y, z})
			continue
		}
		atCenter := k != nil && k.X == x && k.Y == y && k.Z == z
		if o[3] == proto.TreasureID {
			if atCenter {
				// 2a. A stale or repeated write onto the sender's own treasure: an accepted no-op.
				kept = append(kept, o)
				continue
			}
			box := proto.KingdomBox(x, y, z, w.row.Height)
			if p.Bot || w.kingdoms[p.NameKey] != nil || w.kingdomOverlaps(box) || w.reservedAgainst(p.NameKey, box) {
				// 2b. Bots never own one, one per player (counting one made earlier in this batch), no overlap.
				denied = append(denied, [3]int{x, y, z})
				continue
			}
			// 2c. A new kingdom.
			nk := &proto.Kingdom{Owner: p.NameKey, Name: p.Name, Skin: p.Skin, X: x, Y: y, Z: z, Box: box, Created: time.Now().UnixMilli()}
			delete(w.reserved, p.NameKey) // the owner's own placement ends the reserve of his fallen box
			w.kingdoms[p.NameKey] = nk
			w.kingdomDirty[p.NameKey] = nk
			life = append(life, enc(proto.KingdomMsg{T: proto.TKingdom, Kingdom: *nk}))
			kept = append(kept, o)
			continue
		}
		if atCenter {
			// 3. The owner changed its treasure cell: the kingdom ends at once.
			delete(w.kingdoms, k.Owner)
			w.kingdomDirty[k.Owner] = nil
			life = append(life, enc(proto.KingdomGone{T: proto.TKingdomGone, Owner: k.Owner}))
		}
		kept = append(kept, o)
	}
	return kept, denied, life
}

// kingdomList is every kingdom of the world, for welcome.kingdoms: never nil, ordered by creation
// time then owner so that two welcomes list them alike.
func (w *World) kingdomList() []proto.Kingdom {
	out := make([]proto.Kingdom, 0, len(w.kingdoms))
	for _, k := range w.kingdoms {
		out = append(out, *k)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Created != out[j].Created {
			return out[i].Created < out[j].Created
		}
		return out[i].Owner < out[j].Owner
	})
	return out
}

// kingdomFlush turns the dirty set (the final state per owner since the last flush) into the batch's
// upserts and deletes.
func (w *World) kingdomFlush() (rows []store.KingdomRow, del []string) {
	for owner, k := range w.kingdomDirty {
		if k == nil {
			del = append(del, owner)
			continue
		}
		rows = append(rows, store.KingdomRow{Owner: k.Owner, Name: k.Name, Skin: k.Skin, X: k.X, Y: k.Y, Z: k.Z, Created: k.Created})
	}
	return rows, del
}
