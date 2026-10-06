package net

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// A world filled to every cap (4,000 tags, two taggers, 512-byte data: about 2.8 MB of pages) joined by an
// opted-in client that does not read at all while the server queues the join: no 4002, no closed socket,
// and when the client starts reading every tag and the last flag arrive. The precondition asserts the
// pages total more than 1 MiB, and the rows are loaded from the store, which also exercises LoadTags.
// Red on: tagPages sent with Send instead of SendForced (the capped queue refuses the pages: the connection
// ends after about 1,570 tags with "the connection ended after 1570 tags (kicks [])": the hub never calls Kick
// for it, the kick log stays empty, and the client sees the socket close).
func TestTagFullWorldJoinSlowReader(t *testing.T) {
	h := newHarness(t)
	kicks := h.logKicks()
	w := h.world("full")
	d := `{"p":"` + strings.Repeat("x", 500) + `"}`
	var rows []store.TagRow
	for i := 0; i < 4000; i++ {
		tagger := "ann"
		if i%2 == 1 {
			tagger = "bob"
		}
		rows = append(rows, store.TagRow{
			ID: int64(10001 + i), Tagger: tagger, By: tagger, Type: "road", Key: fmt.Sprintf("k%d", i),
			Box: [6]int32{int32(i % 256), 64, int32(i / 256), int32(i % 256), 65, int32(i / 256)}, Visible: true,
			Rev: 1, Created: 1, Updated: 1, Data: []byte(d),
		})
	}
	if _, err := h.st.Flush(store.FlushBatch{WID: w.WID, Tags: rows}); err != nil {
		t.Fatal(err)
	}

	cl, err := dialURL(t, h.wsURL(), nil)
	if err != nil {
		t.Fatal(err)
	}
	hv := hello(w.UUID, "viewer", "v")
	hv.Tags = true
	cl.send(hv) // joins, but nothing reads: the server's writer is stuck behind a full socket
	deadline := time.Now().Add(5 * time.Second)
	for len(h.srv.reg.onlineOf(w.UUID)) != 1 {
		if time.Now().After(deadline) {
			t.Fatal("the viewer never joined")
		}
		time.Sleep(10 * time.Millisecond)
	}
	time.Sleep(300 * time.Millisecond)
	if k := kicks.of("viewer"); len(k) != 0 {
		t.Fatalf("the viewer was kicked %v while the join was queued", k)
	}

	cl.startReader()
	var welcome *proto.Welcome
	var snap bool
	tags, pageBytes, last := map[int64]bool{}, 0, false
	end := time.After(20 * time.Second)
	for !last {
		select {
		case m := <-cl.msgs:
			switch {
			case m.bin:
				snap = true
			case m.t == proto.TWelcome:
				welcome = &proto.Welcome{}
				_ = json.Unmarshal(m.data, welcome)
			case m.t == proto.TTags:
				pageBytes += len(m.data)
				var pg proto.Tags
				if err := json.Unmarshal(m.data, &pg); err != nil {
					t.Fatal(err)
				}
				for _, tg := range pg.Tags {
					tags[tg.ID] = true
				}
				last = pg.Last
			}
		case <-cl.done:
			t.Fatalf("the connection ended after %d tags (kicks %v): %v", len(tags), kicks.of("viewer"), cl.err)
		case <-end:
			t.Fatalf("only %d tags arrived", len(tags))
		}
	}
	if welcome == nil || !snap || welcome.Tags == nil {
		t.Fatalf("welcome %+v, snapshot %v", welcome, snap)
	}
	if pageBytes <= 1<<20 {
		t.Fatalf("precondition: the pages total %d bytes, want over 1 MiB", pageBytes)
	}
	if len(tags) != 4000 {
		t.Fatalf("%d distinct tags arrived, want 4000", len(tags))
	}
	if k := kicks.of("viewer"); len(k) != 0 {
		t.Fatalf("the viewer was kicked %v", k)
	}
	select {
	case <-cl.done:
		t.Fatalf("the connection closed: %v", cl.err)
	default:
	}
}
