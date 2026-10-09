package net

import (
	"testing"
	"time"

	"github.com/coder/websocket"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// Kingdoms through the registry (kingdoms spec §5): a kingdom survives an unload and reload (the
// flush writes it, the load reads it back into the world), and a stored kingdom whose treasure cell
// is gone is dropped at load and deleted from the store.
// Red on: the registry not loading the kingdoms or not passing WithKingdoms (Noah's kingdom is gone
// after the reload); an orphan not queued as a delete (its row is still in the store).
func TestKingdomsSurviveReloadAndOrphansGo(t *testing.T) {
	old := unloadDelay
	unloadDelay = 20 * time.Millisecond
	defer func() { unloadDelay = old }()

	h := newHarness(t)
	w := h.world("kingdoms")
	// An orphan row, as a crash between two writers could never leave it but an old database might:
	// a kingdom whose treasure cell is ordinary terrain.
	if _, err := h.st.Flush(store.FlushBatch{WID: w.WID, Kingdoms: []store.KingdomRow{{Owner: "ghost", Name: "Ghost", Skin: "red", X: 400, Y: 64, Z: 400, Created: 1}}}); err != nil {
		t.Fatal(err)
	}

	cl := h.dial()
	wel := cl.join(hello(w.UUID, "Noah", "b"))
	if len(wel.Kingdoms) != 0 || wel.YouKey != "noah" {
		t.Fatalf("first welcome: kingdoms %+v, youKey %q (the orphan must be dropped)", wel.Kingdoms, wel.YouKey)
	}
	cl.send(proto.Edit{T: proto.TEdit, Cid: 1, Ops: []proto.Op{{100, 64, 200, proto.TreasureID, 0, 0}}})
	cl.until(proto.TKingdom, 3*time.Second, nil)
	cl.waitEcho(1, 3*time.Second)
	cl.c.Close(websocket.StatusNormalClosure, "")
	waitEmpty(t, h.srv.reg, w.UUID)
	deadline := time.Now().Add(5 * time.Second)
	for h.srv.reg.unloads.Load() == 0 {
		if time.Now().After(deadline) {
			t.Fatal("the world never unloaded")
		}
		time.Sleep(5 * time.Millisecond)
	}

	rows, err := h.st.LoadKingdoms(w.WID)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Owner != "noah" || rows[0].X != 100 {
		t.Fatalf("stored kingdoms after the unload = %+v, want Noah's only", rows)
	}

	cl2 := h.dial()
	wel2 := cl2.join(hello(w.UUID, "Mia", "m"))
	if h.srv.reg.loads.Load() < 2 {
		t.Fatal("the world was not reloaded")
	}
	want := proto.Kingdom{Owner: "noah", Name: "Noah", Skin: "red", X: 100, Y: 64, Z: 200, Box: proto.KingdomBox(100, 64, 200, 256), Created: rows[0].Created}
	if len(wel2.Kingdoms) != 1 || wel2.Kingdoms[0] != want {
		t.Fatalf("welcome after the reload = %+v\nwant [%+v]", wel2.Kingdoms, want)
	}
	// The reloaded kingdom still protects its cells.
	cl2.send(proto.Edit{T: proto.TEdit, Cid: 2, Ops: []proto.Op{{101, 64, 200, 1, 0, 0}}})
	m := cl2.until(proto.TDeny, 3*time.Second, nil)
	if string(m.data) != `{"t":"deny","cid":2,"cells":[[101,64,200]]}` {
		t.Fatalf("deny = %s", m.data)
	}
}
