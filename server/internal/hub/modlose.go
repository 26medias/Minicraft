package hub

import (
	"encoding/json"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// CmdModLose is a `mod-lose` frame from the mod connection, as the reader got it. The world checks it.
type CmdModLose struct {
	S   Sender
	Raw []byte
}

// modLose ends an owner's kingdom because the host says the treasure fell (spec C §4.5). The server accepts it
// only when the owner is a human online with a kingdom, there are at most 4,096 cells, the call is not within
// 5 s of the owner's last accepted one, every cell is inside the owner's box, no cell is at y 0 or holds a stored
// bedrock id, and the cells include the treasure cell. Then, in this order: (1) kingdom-gone to everyone, (2) id 0
// in every cell, in edit frames of at most 2,000 ops (by 0), (3) the box is reserved for the owner, (4) the owner
// gets a `mod` frame with ["lo", note], (5) the host gets mod-ack ok. A refusal is mod-ack with an err and changes
// nothing. A frame that is not JSON is ignored (it has no rid to answer).
func (w *World) modLose(c CmdModLose) {
	m := w.modBySender(c.S)
	if m == nil {
		return
	}
	var l proto.ModLose
	if json.Unmarshal(c.Raw, &l) != nil {
		return
	}
	ack := func(err string) {
		if w.mods[m.name] == m && !m.sender.Send(enc(proto.ModAck{T: proto.TModAck, Rid: l.Rid, Ok: err == "", Err: err})) {
			w.dropMod(m, proto.CloseSlow, "slow")
		}
	}
	id, online := w.byName[l.Owner]
	owner := w.players[id]
	if !online || owner == nil || owner.Bot {
		ack(proto.ModErrNoOwner)
		return
	}
	k := w.kingdoms[l.Owner]
	if k == nil {
		ack(proto.ModErrNoKingdom)
		return
	}
	if len(l.Cells) > proto.MaxModLoseCells {
		ack(proto.ModErrTooMany)
		return
	}
	now := w.now()
	if last, ok := w.loseAt[l.Owner]; ok && now.Sub(last) < proto.ModLoseGap {
		ack(proto.ModErrRate)
		return
	}
	hasTreasure := false
	for _, cell := range l.Cells {
		x, y, z := cell[0], cell[1], cell[2]
		if x < 0 || x >= proto.WorldSize || z < 0 || z >= proto.WorldSize || y < 0 || y >= w.row.Height || !proto.BoxContains(k.Box, x, y, z) {
			ack(proto.ModErrOutside)
			return
		}
		if y == 0 || w.cells[cellKey(x, y, z)].ID == proto.BedrockID {
			ack(proto.ModErrBedrock)
			return
		}
		if x == k.X && y == k.Y && z == k.Z {
			hasTreasure = true
		}
	}
	if !hasTreasure {
		ack(proto.ModErrNoTreasure)
		return
	}

	// 1. The kingdom ends before the first edit, so every client has dropped the box when the cells change.
	delete(w.kingdoms, l.Owner)
	w.kingdomDirty[l.Owner] = nil
	w.broadcastAll(enc(proto.KingdomGone{T: proto.TKingdomGone, Owner: l.Owner}), 0)
	// 2. The cells become air, 2,000 ops to a frame (MaxOpsPerEdit).
	for from := 0; from < len(l.Cells); from += proto.MaxOpsPerEdit {
		to := min(from+proto.MaxOpsPerEdit, len(l.Cells))
		ops := make([]proto.Op, 0, to-from)
		for _, cell := range l.Cells[from:to] {
			ops = append(ops, proto.Op{int32(cell[0]), int32(cell[1]), int32(cell[2]), 0, 0, 0})
		}
		w.applyKept(ops, 0, 0)
	}
	// 3. The old box is the owner's for 2 minutes.
	w.reserved[l.Owner] = reserve{box: k.Box, until: now.Add(proto.ModReserve)}
	w.loseAt[l.Owner] = now
	// 4. The owner's browser shows the note. n is 0: this frame is the server's, not a host tick.
	note, _ := json.Marshal([][]string{{"lo", cutRunes(l.Note, proto.MaxModNote)}})
	if !owner.sender.Send(enc(proto.ModFrame{T: proto.TMod, Mod: m.name, N: 0, Ev: note})) {
		w.dropAll([]*Player{owner})
	}
	// 5. The host learns it worked.
	ack("")
}

func cellKey(x, y, z int) store.CellKey { return store.CellKey{X: int32(x), Y: int32(y), Z: int32(z)} }

// cutRunes cuts s to at most n characters.
func cutRunes(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}
