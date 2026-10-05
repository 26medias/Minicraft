package net

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"minicraft/server/internal/config"
	"minicraft/server/internal/hub"
	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// recSender is a hub.Sender that records what the world sends it, for tests that join through the
// registry without a socket.
type recSender struct {
	mu     sync.Mutex
	frames [][]byte // Send
	forced [][]byte // SendForced
}

func (r *recSender) Send(b []byte) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.frames = append(r.frames, append([]byte(nil), b...))
	return true
}

func (r *recSender) SendSnapshot([]byte) {}

func (r *recSender) SendForced(b []byte) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.forced = append(r.forced, append([]byte(nil), b...))
}

func (r *recSender) Kick(int, string) {}

func (r *recSender) ID() int { return 0 }

// ack waits for the tag-ack with this rid.
func (r *recSender) ack(t *testing.T, rid int64) proto.TagAck {
	t.Helper()
	needle := []byte(fmt.Sprintf(`"rid":%d,`, rid))
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		r.mu.Lock()
		for _, f := range r.frames {
			if bytes.HasPrefix(f, []byte(`{"t":"tag-ack"`)) && bytes.Contains(f, needle) {
				r.mu.Unlock()
				var a proto.TagAck
				if err := json.Unmarshal(f, &a); err != nil {
					t.Fatal(err)
				}
				return a
			}
		}
		r.mu.Unlock()
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("no tag-ack with rid %d", rid)
	return proto.TagAck{}
}

// joinBot joins the world through the registry as an opted-in bot named name.
func joinBot(t *testing.T, h *harness, uuid, name string) (*hub.World, int, *recSender) {
	t.Helper()
	hl := hello(uuid, name, "bid-"+name)
	hl.Bot, hl.Tags = true, true
	s := &recSender{}
	w, res, err := h.srv.reg.Join(uuid, hl, s)
	if err != nil {
		t.Fatal(err)
	}
	return w, res.ID, s
}

func setBody(rid int64, key string, x int32) proto.TagSet {
	return proto.TagSet{T: proto.TTagSet, Rid: rid, Type: "road", Key: key, Box: proto.BoxJSON([6]int32{x, 1, 1, x, 1, 1}), Visible: true, Label: "L" + key, Data: json.RawMessage(`{"n":1}`)}
}

// restart stops the harness's server the way SIGTERM does (final flush, sockets closed) and starts a new
// one over the same database file.
func restart(t *testing.T, h *harness) *harness {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	h.srv.Shutdown(ctx)
	h.st.Close()
	st, err := store.Open(h.db)
	if err != nil {
		t.Fatal(err)
	}
	cfg := config.Config{Token: testToken, Origins: strings.Split(config.DefaultOrigins, ",")}
	srv := NewServer(cfg, st)
	ts := httptest.NewServer(srv.Handler())
	h2 := &harness{t: t, db: h.db, srv: srv, ts: ts, st: st}
	t.Cleanup(func() {
		srv.Shutdown(context.Background())
		ts.CloseClientConnections()
		ts.Close()
		st.Close()
	})
	return h2
}

// Tags survive a stop and start (SIGTERM semantics: the final flush), a removal is persisted, the new
// server's registry loads the stored tags (a re-assert by key finds the old tag: same id, rev not
// bumped), and the next id is above every id handed out before, the removed highest one included.
// Red on: Flush ignoring tags (the stored rows are missing); the removal not persisted (the removed row
// is still there); a registry that never seeds the counter or ignores it (the new id is 1, below the old
// ones); WithTags not indexing by key (the re-assert creates a duplicate).
func TestTagsSurviveRestart(t *testing.T) {
	h := newHarness(t)
	row := h.world("keep")
	w, id, s := joinBot(t, h, row.UUID, "Robo")
	var ids []int64
	for i, key := range []string{"a", "b", "c"} {
		w.Submit(hub.CmdTagSet{ID: id, S: s, In: setBody(int64(i+1), key, int32(i+1))})
		a := s.ack(t, int64(i+1))
		if !a.Ok {
			t.Fatalf("tag %s: %+v", key, a)
		}
		ids = append(ids, a.Tag.ID)
	}
	if !(ids[0] < ids[1] && ids[1] < ids[2]) {
		t.Fatalf("ids %v are not increasing", ids)
	}
	w.Submit(hub.CmdTagRm{ID: id, S: s, Rm: proto.TagRm{T: proto.TTagRm, Rid: 4, ID: ids[2]}}) // the highest
	if a := s.ack(t, 4); !a.Ok {
		t.Fatal(a)
	}

	h2 := restart(t, h)
	rows, err := h2.st.LoadTags(row.WID)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || rows[0].ID != ids[0] || rows[1].ID != ids[1] || rows[0].Label != "La" || string(rows[0].Data) != `{"n":1}` || !rows[0].Visible || rows[0].Tagger != "robo" {
		t.Fatalf("stored rows after the restart = %+v, want tags %d and %d (the removed %d gone)", rows, ids[0], ids[1], ids[2])
	}
	w2, id2, s2 := joinBot(t, h2, row.UUID, "Robo")
	w2.Submit(hub.CmdTagSet{ID: id2, S: s2, In: setBody(1, "a", 1)})
	if a := s2.ack(t, 1); !a.Ok || a.Tag.ID != ids[0] || a.Tag.Rev != 1 {
		t.Fatalf("re-assert after the restart: %+v, want tag %d unchanged at rev 1", a, ids[0])
	}
	w2.Submit(hub.CmdTagSet{ID: id2, S: s2, In: setBody(2, "new", 9)})
	if a := s2.ack(t, 2); !a.Ok || a.Tag.ID <= ids[2] {
		t.Fatalf("the first new id after a restart is %+v, want above %d", a.Tag, ids[2])
	}
}
