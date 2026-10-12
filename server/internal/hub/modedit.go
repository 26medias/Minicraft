package hub

import (
	"encoding/json"
	"time"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// The mod's edit rule and the limits on what a mod and a browser may send it (spec C §4.2).

// bucket is a token bucket on the world's clock: rate tokens a second, at most burst at once. It is owned by
// run(), so it has no lock.
type bucket struct {
	rate, burst, tokens float64
	at                  time.Time
}

func newBucket(rate, burst float64) *bucket { return &bucket{rate: rate, burst: burst, tokens: burst} }

func (b *bucket) refill(now time.Time) {
	if !b.at.IsZero() && now.After(b.at) {
		b.tokens = min(b.burst, b.tokens+now.Sub(b.at).Seconds()*b.rate)
	}
	b.at = now
}

// grant takes up to n whole tokens and returns how many it took.
func (b *bucket) grant(now time.Time, n int) int {
	b.refill(now)
	g := min(n, int(b.tokens))
	b.tokens -= float64(g)
	return g
}

// take takes exactly n tokens or none: false when the bucket holds fewer.
func (b *bucket) take(now time.Time, n float64) bool {
	b.refill(now)
	if b.tokens < n {
		return false
	}
	b.tokens -= n
	return true
}

// ModEditFilter applies the mod edit rule (spec C §4.2, C5) to a batch. The cell's current id comes from cells
// (a cell that is not there is air: an unedited cell is not a pack block). An op is kept only when the old id and
// the new id both lie in the pack's [Lo, Hi]; any other op is denied. A later op of the batch sees the earlier
// ones. A kept op leaves with fluid 0 and colour 0 (a pack block is no liquid and no lamp). cells is not changed: the caller applies the kept ops.
func ModEditFilter(cells map[store.CellKey]proto.Cell, pack proto.ModPack, ops []proto.Op) (kept []proto.Op, denied [][3]int) {
	inPack := func(id int32) bool { return id >= pack.Lo && id <= pack.Hi }
	var over map[store.CellKey]int32 // ids written earlier in this batch
	kept = make([]proto.Op, 0, len(ops))
	for _, o := range ops {
		k := store.CellKey{X: o[0], Y: o[1], Z: o[2]}
		old, seen := over[k]
		if !seen {
			old = cells[k].ID
		}
		if !inPack(old) || !inPack(o[3]) {
			denied = append(denied, [3]int{int(o[0]), int(o[1]), int(o[2])})
			continue
		}
		if over == nil {
			over = map[store.CellKey]int32{}
		}
		over[k] = o[3]
		// A pack block is no liquid and no lamp, and the browser's own write of one carries neither: fluid and colour are 0 whatever the
		// host sent. (Spec C §4.2: the host picks ids; it does not pick flow state or light colour.)
		o[4], o[5] = 0, 0
		kept = append(kept, o)
	}
	return kept, denied
}

// CmdModEdit is an edit batch from the mod connection.
type CmdModEdit struct {
	S   Sender
	Cid int64
	Ops []proto.Op
}

// CmdModUp is a browser's mod-up frame, as the reader got it. The world checks it, sets `by` and relays it.
type CmdModUp struct {
	ID  int
	S   Sender
	Raw []byte
}

// modEdit applies a mod's batch: structure first (a bad batch closes the host 4003, like a player), then the
// budget of proto.ModEditOpsPerSec ops a second per world (the ops past it are denied), then the pack rule. Kept
// ops skip the kingdom filter, are sequenced and echoed to everyone with by 0, and the host gets the denied cells
// in one `deny`.
func (w *World) modEdit(c CmdModEdit) {
	m := w.modBySender(c.S)
	if m == nil {
		return
	}
	pack, _ := knownPack(m.name)
	// Any id is structurally fine here: the pack rule below denies the ones outside the range, and a mod that
	// asks for one is not a protocol error.
	if err := proto.ValidateOps(c.Ops, w.row.Height, func(int32) bool { return true }); err != nil {
		w.dropMod(m, proto.CloseResync, "resync")
		return
	}
	allowed := w.modOps.grant(w.now(), len(c.Ops))
	kept, denied := ModEditFilter(w.cells, pack, c.Ops[:allowed])
	for _, o := range c.Ops[allowed:] {
		denied = append(denied, [3]int{int(o[0]), int(o[1]), int(o[2])})
	}
	if len(kept) > 0 {
		w.applyKept(kept, 0, c.Cid)
	}
	if len(denied) > 0 && w.mods[m.name] == m && !m.sender.Send(enc(proto.Deny{T: proto.TDeny, Cid: c.Cid, Cells: denied})) {
		w.dropMod(m, proto.CloseSlow, "slow")
	}
}

// applyKept writes ops to the cell map, sequences them and sends the echo (author by) to every client and every mod.
func (w *World) applyKept(kept []proto.Op, by int, cid int64) {
	w.seq++
	for _, o := range kept {
		k := store.CellKey{X: o[0], Y: o[1], Z: o[2]}
		w.cells[k] = proto.Cell{X: o[0], Y: o[1], Z: o[2], ID: o[3], Fluid: o[4], Color: o[5]}
		w.dirty[k] = struct{}{}
	}
	w.broadcastAll(enc(proto.EditOut{T: proto.TEdit, Seq: w.seq, By: by, Cid: cid, Ops: kept}), 0)
}

// modUp relays a browser's report to the mod host with `by` set (spec C §5). Dropped, with the connection left
// open: a bot's, one whose data is over proto.MaxModUpBytes or not a JSON object, one past the rate (4 a
// second, burst 8, per player), one for a mod that has no host here, and one with a kind that is not
// state, craft or code (code: a test code typed in the I screen, relayed unread like craft).
func (w *World) modUp(c CmdModUp) {
	p := w.current(c.ID, c.S)
	if p == nil || p.Bot || len(c.Raw) > 2*proto.MaxModUpBytes {
		return
	}
	var m proto.ModUp
	if json.Unmarshal(c.Raw, &m) != nil || len(m.Data) > proto.MaxModUpBytes || len(m.Data) == 0 || m.Data[0] != '{' || !json.Valid(m.Data) {
		return
	}
	if m.Kind != "state" && m.Kind != "craft" && m.Kind != "code" {
		return
	}
	mc := w.mods[m.Mod]
	if mc == nil {
		return
	}
	if p.upRate == nil {
		p.upRate = newBucket(proto.ModUpPerSec, proto.ModUpBurst)
	}
	if !p.upRate.take(w.now(), 1) {
		return
	}
	if !mc.sender.Send(enc(proto.ModUp{T: proto.TModUp, Mod: m.Mod, Kind: m.Kind, Data: m.Data, By: p.ID})) {
		w.dropMod(mc, proto.CloseSlow, "slow")
	}
}
