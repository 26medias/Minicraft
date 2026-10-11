package net

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"minicraft/server/internal/config"
	"minicraft/server/internal/proto"
)

func TestModEditRules(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("edit")
	h.switchOn(w)
	h.seedCells(w, []proto.Cell{{X: 10, Y: 70, Z: 10, ID: 1108}, {X: 11, Y: 70, Z: 10, ID: 1108}, {X: 12, Y: 70, Z: 10, ID: 1}, {X: 13, Y: 70, Z: 10, ID: 1108}, {X: 14, Y: 70, Z: 10, ID: 1108}})
	human, _ := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	for _, c := range []struct {
		name string
		op   proto.Op
		kept bool
	}{
		{"pack to pack (the full to empty swap, 1108 to 1112)", proto.Op{10, 70, 10, 1112, 0, 0}, true},
		{"pack to pack (a rotate, 1108 to 1109)", proto.Op{14, 70, 10, 1109, 0, 0}, true},
		{"pack to air", proto.Op{11, 70, 10, 0, 0, 0}, false},
		{"air to pack on an unedited cell", proto.Op{20, 70, 20, 1108, 0, 0}, false},
		{"stone to pack", proto.Op{12, 70, 10, 1108, 0, 0}, false},
		{"pack to the treasure id", proto.Op{13, 70, 10, 1009, 0, 0}, false},
		{"pack to an id above the range", proto.Op{13, 70, 10, 1300, 0, 0}, false},
	} {
		cid := h.nextCid()
		host.send(proto.Edit{T: proto.TEdit, Cid: cid, Ops: []proto.Op{c.op}})
		if c.kept {
			e := host.waitEcho(cid, 3*time.Second)
			if e.By != 0 || len(e.Ops) != 1 {
				t.Errorf("%s: echo by=%d ops=%v, want by 0 and one op", c.name, e.By, e.Ops)
			}
			human.until(proto.TEdit, 3*time.Second, nil) // every client sees it
		} else {
			d := host.until(proto.TDeny, 3*time.Second, nil)
			var dm proto.Deny
			json.Unmarshal(d.data, &dm)
			if dm.Cid != cid || len(dm.Cells) != 1 {
				t.Errorf("%s: deny = %+v, want cid %d and one cell", c.name, dm, cid)
			}
		}
	}
	// The host stayed connected through every denial (a denial never closes).
	select {
	case <-host.done:
		t.Fatalf("the host was disconnected: %v", host.err)
	default:
	}
}

// The echo of a host edit and the stored cell carry fluid 0 and colour 0 on a pack to pack write, whatever the host sent.
func TestModEditEchoHasNoFluidOrColour(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("noflow")
	h.switchOn(w)
	h.seedCells(w, []proto.Cell{{X: 10, Y: 70, Z: 10, ID: 1108}})
	human, _ := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	cid := h.nextCid()
	host.send(proto.Edit{T: proto.TEdit, Cid: cid, Ops: []proto.Op{{10, 70, 10, 1112, 0x85, 0x1ff8a00}}})
	e := host.waitEcho(cid, 3*time.Second)
	if len(e.Ops) != 1 || e.Ops[0] != (proto.Op{10, 70, 10, 1112, 0, 0}) {
		t.Fatalf("echo ops = %v, want [[10 70 10 1112 0 0]]", e.Ops)
	}
	human.until(proto.TEdit, 3*time.Second, func(m msg) bool { return strings.Contains(string(m.data), "1112,0,0") })
}

func TestUnlistedPackID(t *testing.T) {
	h := newHarness(t)
	w := h.world("unlisted") // the switch stays off
	cl, _ := h.joinHuman(w, "Noah")
	cid := h.nextCid()
	cl.send(proto.Edit{T: proto.TEdit, Cid: cid, Ops: []proto.Op{{5, 70, 5, 1108, 0, 0}}})
	cl.until(proto.TDeny, 3*time.Second, nil) // denied, not kicked
	cid = h.nextCid()
	cl.send(proto.Edit{T: proto.TEdit, Cid: cid, Ops: []proto.Op{{5, 70, 5, 1500, 0, 0}}})
	if code := cl.closeCode(5 * time.Second); code != proto.CloseResync {
		t.Fatalf("an id above every pack: close %d, want 4003", code)
	}
}

// A listed pack's blocks are legal for a player, and a mixed batch keeps the core ops while it denies the
// unlisted ones cell by cell.
func TestUnlistedPackIDMixedBatch(t *testing.T) {
	h := newHarness(t)
	w := h.world("mixed")
	cl, _ := h.joinHuman(w, "Noah")
	cid := h.nextCid()
	cl.send(proto.Edit{T: proto.TEdit, Cid: cid, Ops: []proto.Op{{5, 70, 5, 1, 0, 0}, {6, 70, 5, 1108, 0, 0}}})
	e := cl.waitEcho(cid, 3*time.Second)
	if len(e.Ops) != 1 || e.Ops[0][0] != 5 {
		t.Fatalf("echo ops = %v, want only the core op", e.Ops)
	}
	d := cl.until(proto.TDeny, 3*time.Second, nil)
	var dm proto.Deny
	json.Unmarshal(d.data, &dm)
	if len(dm.Cells) != 1 || dm.Cells[0] != [3]int{6, 70, 5} {
		t.Fatalf("deny cells = %v, want [[6 70 5]]", dm.Cells)
	}
	h.putMods(w.UUID, true) // the switch turns on: the same op is now legal for a build 4 client
	cid = h.nextCid()
	cl.send(proto.Edit{T: proto.TEdit, Cid: cid, Ops: []proto.Op{{6, 70, 5, 1108, 0, 0}}})
	if e := cl.waitEcho(cid, 3*time.Second); len(e.Ops) != 1 {
		t.Fatalf("a listed pack id: echo ops = %v", e.Ops)
	}
}

func TestModEditBudget(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	clk := newFakeClock()
	h.srv.reg.setClock(clk.Now)
	w := h.world("budget")
	h.switchOn(w)
	h.seedPackCells(w, 4097+1) // 4,098 cells of id 1108 at y 70
	h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	// batch sends n ops and reads EVERY frame of that cid for 700 ms: the echo (kept ops) and the deny (denied ops).
	// The order of the two frames is not pinned (World.edit sends the echo first today); reading by cid works for both orders and
	// never takes a frame that belongs to an earlier batch.
	batch := func(from, n int) (kept, denied int) {
		cid := h.nextCid()
		host.send(proto.Edit{T: proto.TEdit, Cid: cid, Ops: h.packOps(from, n, 1109)})
		for deadline := time.After(700 * time.Millisecond); ; {
			select {
			case m := <-host.msgs:
				switch {
				case m.t == proto.TEdit && hasCid(m, cid):
					var e proto.EditOut
					json.Unmarshal(m.data, &e)
					kept = len(e.Ops)
				case m.t == proto.TDeny && hasCid(m, cid):
					var d proto.Deny
					json.Unmarshal(m.data, &d)
					denied = len(d.Cells)
				}
				continue
			case <-deadline:
			}
			return
		}
	}
	if k, d := batch(0, 2000); k != 2000 || d != 0 {
		t.Fatalf("first 2,000 ops: kept %d denied %d, want 2000 and 0 (a kept batch gets no deny)", k, d)
	}
	if k, d := batch(2000, 2000); k != 2000 || d != 0 {
		t.Fatalf("second 2,000 ops: kept %d denied %d, want 2000 and 0", k, d)
	}
	if k, d := batch(4000, 97); k != 96 || d != 1 {
		t.Fatalf("the 4,097th op of one second: kept %d denied %d, want 96 and 1", k, d)
	}
	clk.Advance(time.Second)
	if k, d := batch(4096, 1); k != 1 || d != 0 {
		t.Fatalf("the next second: kept %d denied %d, want 1 and 0 (the budget is back)", k, d)
	}
	host.send(proto.Edit{T: proto.TEdit, Cid: h.nextCid(), Ops: h.packOps(0, 2001, 1109)})
	if code := host.closeCode(5 * time.Second); code != proto.CloseResync {
		t.Fatalf("a batch over 2,000 ops: close %d, want 4003", code)
	}
}

func TestModUpLimits(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("upl")
	h.switchOn(w)
	human, _ := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	human.sendRaw([]byte(`{"t":"mod-up","mod":"siege","kind":"state","data":{"pad":"` + strings.Repeat("x", 1100) + `"}}`)) // over 1 KiB
	for i := 0; i < 20; i++ {
		human.send(proto.ModUp{T: proto.TModUp, Mod: "siege", Kind: "state", Data: json.RawMessage(`{"on":true,"away":false,"research":[],"fresh":false}`)})
	}
	got := 0
	for deadline := time.After(700 * time.Millisecond); ; {
		select {
		case m := <-host.msgs:
			if m.t == proto.TModUp {
				got++
				if bytes.Contains(m.data, []byte("xxxx")) {
					t.Fatal("a mod-up over 1 KiB reached the host")
				}
			}
			continue
		case <-deadline:
		}
		break
	}
	if got == 0 || got > proto.ModUpBurst {
		t.Fatalf("host got %d mod-up frames from a burst of 20, want 1..%d", got, proto.ModUpBurst)
	}
	human.send(proto.Ping{T: proto.TPing}) // the human connection stays open
	select {
	case <-human.done:
		t.Fatalf("the human was disconnected: %v", human.err)
	case <-time.After(300 * time.Millisecond):
	}
}

func TestModSecondHost(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("second")
	h.switchOn(w)
	h.joinHuman(w, "Noah")
	first := h.dialMod()
	first.join(modHello(w.UUID, "host-a"))
	other := h.dialMod()
	other.send(modHello(w.UUID, "host-b"))
	if code := other.closeCode(5 * time.Second); code != proto.CloseNameTaken {
		t.Fatalf("another bid: close %d, want 4009", code)
	}
	again := h.dialMod()
	again.join(modHello(w.UUID, "host-a"))
	if code := first.closeCode(5 * time.Second); code != proto.CloseReplaced {
		t.Fatalf("the old connection of a taken-over bid: close %d, want 4001", code)
	}
}

// What the host sees of the players, and what it never sees (spec C §4.2, the relay table).
func TestModRelayScope(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("relay")
	h.switchOn(w)
	human, wel := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	bot := h.dial()
	bh := humanHello(w.UUID, "Robo", "b-bot")
	bh.Bot = true
	botWel := bot.join(bh)

	// The human does everything: pos (so the tick has a pose), fx, vstate, leaving, extras, voice, an edit that
	// makes a kingdom and one that ends it, and a mod-up. The bot sends a mod-up too.
	human.send(proto.Pos{T: proto.TPos, X: 1, Y: 70, Z: 2})
	human.send(proto.Fx{T: proto.TFx, Kind: "mine", X: 5, Y: 70, Z: 5})
	human.send(proto.Vstate{T: proto.TVstate, On: true, Ready: true})
	human.send(proto.Leaving{T: proto.TLeaving, SecondsLeft: 30})
	human.send(proto.Extras{T: proto.TExtras, Data: json.RawMessage(`{"inventory":[]}`)})
	human.send(proto.Voice{T: proto.TVoice, To: botWel.You, Kind: proto.VoiceReq})
	h.placeTreasure(human, 100, 64, 100)
	cid := h.nextCid()
	human.send(proto.Edit{T: proto.TEdit, Cid: cid, Ops: []proto.Op{{100, 64, 100, 0, 0, 0}}}) // the owner removes it
	human.waitEcho(cid, 3*time.Second)
	human.send(proto.ModUp{T: proto.TModUp, Mod: "siege", Kind: "state", Data: json.RawMessage(`{"on":true,"away":false,"research":[],"fresh":true}`)})
	bot.send(proto.ModUp{T: proto.TModUp, Mod: "siege", Kind: "state", Data: json.RawMessage(`{"on":true,"away":false,"research":[],"fresh":true}`)})
	time.Sleep(400 * time.Millisecond)

	var frames []msg
	for {
		m, ok := host.next(300 * time.Millisecond)
		if !ok {
			break
		}
		frames = append(frames, m)
	}
	var types []string
	for _, m := range frames {
		types = append(types, m.t)
	}
	for _, want := range []string{proto.TJoin, proto.TEdit, proto.TKingdom, proto.TKingdomGone, proto.TModUp} {
		if !contains(types, want) {
			t.Errorf("the host never got %q; got %v", want, types)
		}
	}
	for _, never := range []string{proto.TFx, proto.TVoice, proto.TVstate, proto.TLeaving, proto.TExtras, proto.TTags, proto.TTag, proto.TTagAck} {
		if contains(types, never) {
			t.Errorf("the host got %q; it must never", never)
		}
	}
	if n := count(types, proto.TModUp); n != 1 {
		t.Errorf("the host got %d mod-up frames, want 1 (the bot's is dropped)", n)
	}
	for _, m := range frames {
		if m.t == proto.TModUp {
			var up proto.ModUp
			json.Unmarshal(m.data, &up)
			if up.By != wel.You || up.Mod != "siege" || up.Kind != "state" {
				t.Errorf("mod-up = %+v, want by %d", up, wel.You)
			}
		}
	}
	// Ticks: the host counts them through tickTimes (they never reach msgs). They flow with ONE human online.
	if n := len(host.tickTimes()); n < 3 {
		t.Errorf("the host got %d ticks in about a second with one human online, want at least 3", n)
	}
}

func TestModOverRate(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("rate")
	h.switchOn(w)
	human, _ := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	human.until(proto.TModReset, 3*time.Second, nil) // the connection opened

	big := `{"t":"mod","mod":"siege","n":1,"ev":[` + strings.Repeat(`["mh",1],`, 8200) + `["mh",1]]}` // over 64 KiB
	host.sendRaw([]byte(big))
	if code := host.closeCode(5 * time.Second); code != 1008 {
		t.Fatalf("a 65 KiB frame: close %d, want 1008", code)
	}
	human.until(proto.TModReset, 3*time.Second, nil) // the connection closed

	host = h.dialMod() // an over-rate burst of valid frames
	host.join(modHello(w.UUID, "host2"))
	frame := `{"t":"mod","mod":"siege","n":1,"ev":[` + strings.Repeat(`["mh",1],`, 4000) + `["mh",1]]}` // about 40 KiB
	for i := 0; i < 40; i++ {
		host.sendRaw([]byte(frame)) // 1.6 MB at once; burst 512 KiB plus 256 KiB/s refill cannot cover it
	}
	if code := host.closeCode(5 * time.Second); code != 1008 {
		t.Fatalf("an over-rate burst: close %d, want 1008", code)
	}
}

// What the browsers get of a `mod` frame: everyone, or the one in `to`, never a bot; a human cannot send one.
func TestModFrameToHumans(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("frames")
	h.switchOn(w)
	noah, nw := h.joinHuman(w, "Noah")
	ben, bw := h.joinHuman(w, "Ben")
	bot := h.dial()
	bh := humanHello(w.UUID, "Robo", "b-bot")
	bh.Bot = true
	rw := bot.join(bh)
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	noah.until(proto.TModReset, 3*time.Second, nil)
	ben.until(proto.TModReset, 3*time.Second, nil)

	host.sendRaw([]byte(`{"t":"mod","mod":"siege","n":1,"ev":[["mc"]]}`))
	host.sendRaw([]byte(fmt.Sprintf(`{"t":"mod","mod":"siege","n":2,"to":%d,"ev":[["hc"]]}`, bw.You)))
	host.sendRaw([]byte(fmt.Sprintf(`{"t":"mod","mod":"siege","n":3,"to":%d,"ev":[["hc"]]}`, rw.You))) // a bot: dropped
	host.sendRaw([]byte(`{"t":"mod","mod":"siege","n":4,"to":99,"ev":[["hc"]]}`))                      // nobody: dropped
	noah.send(map[string]any{"t": "mod", "mod": "siege", "n": 5, "ev": [][]any{{"mc"}}})               // a human's: ignored
	_ = nw
	nTypes := frameTypes(noah, 400*time.Millisecond)
	bTypes := frameTypes(ben, 400*time.Millisecond)
	rTypes := frameTypes(bot, 400*time.Millisecond)
	if count(nTypes, proto.TMod) != 1 {
		t.Errorf("Noah got %v, want one mod frame", nTypes)
	}
	if count(bTypes, proto.TMod) != 2 {
		t.Errorf("Ben got %v, want two mod frames", bTypes)
	}
	if contains(rTypes, proto.TMod) {
		t.Errorf("the bot got a mod frame: %v", rTypes)
	}
	if contains(frameTypes(host, 300*time.Millisecond), proto.TMod) {
		t.Error("a human's mod frame reached the host")
	}
}

func TestModLose(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	clk := newFakeClock()
	h.srv.reg.setClock(clk.Now) // before the world loads: the world takes the registry's clock
	w := h.world("lose")
	h.switchOn(w)
	noah, _ := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	h.placeTreasure(noah, 100, 64, 100)    // a human edit of id 1009 makes the kingdom (box x 85-115, y 49-79, z 85-115)
	frameTypes(noah, 300*time.Millisecond) // drain the placement frames

	cells := [][3]int{{100, 64, 100}}
	for x := 90; x <= 110 && len(cells) < 2501; x++ { // 2,501 cells inside the box: the edits must split at 2,000
		for y := 56; y <= 71 && len(cells) < 2501; y++ {
			for z := 90; z <= 97 && len(cells) < 2501; z++ {
				cells = append(cells, [3]int{x, y, z})
			}
		}
	}
	host.send(proto.ModLose{T: proto.TModLose, Rid: 1, Owner: "noah", Cells: cells, Note: "Next time it can break blocks near it."})

	order := frameTypes(noah, 500*time.Millisecond)
	gone, firstEdit := indexOf(order, proto.TKingdomGone), indexOf(order, proto.TEdit)
	if gone < 0 || firstEdit < 0 || gone > firstEdit {
		t.Fatalf("kingdom-gone must come before the first edit; got %v", order)
	}
	if n := count(order, proto.TEdit); n != 2 {
		t.Fatalf("2,501 cells must split into 2 edit frames, got %d", n)
	}
	if !contains(order, proto.TMod) {
		t.Fatalf("the owner must get a mod frame with the lo event; got %v", order)
	}
	ack := host.until(proto.TModAck, 3*time.Second, nil)
	if !bytes.Contains(ack.data, []byte(`"ok":true`)) {
		t.Fatalf("ack = %s", ack.data)
	}
	// Refusals. The rate rule is per owner: Noah puts a new treasure down (his own placement ends the reserve) and the host asks again at once.
	h.placeTreasure(noah, 100, 64, 100)
	ben, _ := h.joinHuman(w, "Ben")
	_ = ben
	frameTypes(noah, 300*time.Millisecond)
	for _, c := range []struct {
		name string
		msg  proto.ModLose
		err  string
	}{
		{"a second call for the same owner inside 5 s (a new treasure stands)", proto.ModLose{Rid: 2, Owner: "noah", Cells: [][3]int{{100, 64, 100}}}, proto.ModErrRate},
		{"an owner online with no kingdom", proto.ModLose{Rid: 3, Owner: "ben", Cells: [][3]int{{1, 1, 1}}}, proto.ModErrNoKingdom},
		{"an owner who is not online", proto.ModLose{Rid: 4, Owner: "nobody", Cells: [][3]int{{1, 1, 1}}}, proto.ModErrNoOwner},
	} {
		c.msg.T = proto.TModLose
		host.send(c.msg)
		a := host.until(proto.TModAck, 3*time.Second, func(m msg) bool { return bytes.Contains(m.data, []byte(fmt.Sprintf(`"rid":%d,`, c.msg.Rid))) })
		if !bytes.Contains(a.data, []byte(`"err":"`+c.err+`"`)) {
			t.Errorf("%s: ack = %s, want err %s", c.name, a.data, c.err)
		}
	}
	clk.Advance(5*time.Second + time.Millisecond) // the gap is over (the rule: a call is refused while less than 5 s have passed since the last accepted one; the test stays off the exact boundary)
	host.send(proto.ModLose{T: proto.TModLose, Rid: 5, Owner: "noah", Cells: [][3]int{{100, 64, 100}}})
	if a := host.until(proto.TModAck, 3*time.Second, func(m msg) bool { return bytes.Contains(m.data, []byte(`"rid":5,`)) }); !bytes.Contains(a.data, []byte(`"ok":true`)) {
		t.Fatalf("after 5 s the call must be accepted; ack = %s", a.data)
	}
}

// A note over 120 characters reaches the owner cut to 120.
func TestModNoteCut(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("note")
	h.switchOn(w)
	noah, _ := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	h.placeTreasure(noah, 100, 64, 100)
	host.send(proto.ModLose{T: proto.TModLose, Rid: 1, Owner: "noah", Cells: [][3]int{{100, 64, 100}}, Note: strings.Repeat("n", 121)})
	m := noah.until(proto.TMod, 3*time.Second, nil)
	var f proto.ModFrame
	var ev [][]string
	if err := json.Unmarshal(m.data, &f); err != nil || json.Unmarshal(f.Ev, &ev) != nil || len(ev) != 1 || ev[0][0] != "lo" || len(ev[0][1]) != 120 {
		t.Fatalf("lo frame = %s, want one lo event with a 120 character note", m.data)
	}
}
