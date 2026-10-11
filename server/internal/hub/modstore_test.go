package hub

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

type storeRig struct {
	t       *testing.T
	w       *World
	host    *fakeSender
	flushCh chan store.FlushBatch
	rid     int64
}

func newStoreRig(t *testing.T, opts ...Option) *storeRig {
	t.Helper()
	r := &storeRig{t: t, host: newSender(), flushCh: make(chan store.FlushBatch, 64)}
	r.w = newTestWorld(t, nil, r.flushCh, append([]Option{WithMods([]string{"siege"})}, opts...)...)
	mustJoin(t, r.w, "Noah", "b-noah", newSender())
	if err := r.w.JoinMod(modHelloFor("host"), r.host); err != nil {
		t.Fatal(err)
	}
	return r
}

// set sends a mod-set and returns the ack if there is one (a successful write has none).
func (r *storeRig) set(scope, key, value string) (ack proto.ModAck, answered bool) {
	r.t.Helper()
	r.rid++
	raw := fmt.Sprintf(`{"t":"mod-set","mod":"siege","scope":%q,"key":%q,"value":%s,"rid":%d}`, scope, key, value, r.rid)
	r.w.Submit(CmdModSet{S: r.host, Raw: []byte(raw)})
	r.w.Online()
	for _, m := range r.host.all() {
		if !m.bin && typeOf(m.data) == proto.TModAck {
			var a proto.ModAck
			json.Unmarshal(m.data, &a)
			if a.Rid == r.rid {
				return a, true
			}
		}
	}
	return proto.ModAck{}, false
}

func (r *storeRig) flush() store.FlushBatch {
	r.t.Helper()
	r.w.Submit(CmdFlush{})
	r.w.Online()
	select {
	case b := <-r.flushCh:
		return b
	default:
		r.t.Fatal("no flush batch")
		return store.FlushBatch{}
	}
}

func pagesOf(s *fakeSender) []proto.ModStore {
	var out []proto.ModStore
	for _, m := range s.all() {
		if !m.bin && typeOf(m.data) == proto.TModStore {
			var p proto.ModStore
			json.Unmarshal(m.data, &p)
			out = append(out, p)
		}
	}
	return out
}

func TestModStoreWritesAndCaps(t *testing.T) {
	r := newStoreRig(t)
	// A good write has no ack. The world scope and a known player's scope both work.
	if a, ok := r.set("", "ammo", `{"v":1}`); ok {
		t.Fatalf("a good write was answered: %+v", a)
	}
	if a, ok := r.set("noah", "director", `{"wave":2}`); ok {
		t.Fatalf("a good write for noah was answered: %+v", a)
	}
	b := r.flush()
	if len(b.ModSet) != 2 || len(b.ModDel) != 0 {
		t.Fatalf("flush batch: %d sets %d dels, want 2 and 0", len(b.ModSet), len(b.ModDel))
	}
	for _, row := range b.ModSet {
		if row.WID != testRow.WID || row.Mod != "siege" {
			t.Fatalf("row %+v has the wrong wid or mod", row)
		}
	}
	// An unchanged world flushes nothing.
	r.w.Submit(CmdFlush{})
	r.w.Online()
	select {
	case b := <-r.flushCh:
		if len(b.ModSet) != 0 {
			t.Fatalf("the second flush repeated rows: %+v", b.ModSet)
		}
	default:
	}
	// A null value deletes.
	r.set("", "ammo", `null`)
	b = r.flush()
	if len(b.ModDel) != 1 || b.ModDel[0].Key != "ammo" || len(b.ModSet) != 0 {
		t.Fatalf("delete batch: %+v", b)
	}

	// A scope that is not "" and not a known player's key is bad-scope; so is an empty key.
	if a, ok := r.set("stranger", "k", `1`); !ok || a.Ok || a.Err != proto.ModErrBadScope {
		t.Fatalf("unknown scope: %+v %v, want bad-scope", a, ok)
	}
	if a, ok := r.set("", "", `1`); !ok || a.Err != proto.ModErrBadScope {
		t.Fatalf("empty key: %+v %v, want bad-scope", a, ok)
	}
	// 96 KiB per scope: the backstop counts key and value bytes. 60 KiB fits; 40 KiB more does not and the old value stays.
	big := func(n int) string { return `"` + strings.Repeat("x", n-2) + `"` }
	if _, ok := r.set("", "a", big(60*1024)); ok {
		t.Fatal("60 KiB was refused")
	}
	if a, ok := r.set("", "b", big(40*1024)); !ok || a.Err != proto.ModErrScopeFull {
		t.Fatalf("100 KiB in one scope: %+v %v, want scope-full", a, ok)
	}
	if a, ok := r.set("", "huge", big(97*1024)); !ok || a.Err != proto.ModErrScopeFull {
		t.Fatalf("one 97 KiB value: %+v %v, want scope-full", a, ok)
	}
	// A value over 64 KiB that still fits the scope is too-big.
	r2 := newStoreRig(t)
	if a, ok := r2.set("", "v", big(70*1024)); !ok || a.Err != proto.ModErrTooBig {
		t.Fatalf("70 KiB value: %+v %v, want too-big", a, ok)
	}
	// Replacing a key counts the new size, not old plus new: 60 KiB replaced by 60 KiB still fits.
	if _, ok := r.set("", "a", big(60*1024)); ok {
		t.Fatal("rewriting the same key was refused")
	}
	// Freeing a key frees its bytes.
	r.set("", "a", `null`)
	if _, ok := r.set("", "b", big(40*1024)); ok {
		t.Fatal("after the delete, 40 KiB must fit")
	}
}

// A mod-set to a scope that cannot be a player key is refused before any DB read. A well-formed key of nobody still reads once.
func TestModSetUnknownScopeCostsNoRead(t *testing.T) {
	r := newStoreRig(t)
	loader := r.w.loader.(*fakeLoader)
	count := func() int {
		loader.mu.Lock()
		defer loader.mu.Unlock()
		return loader.loads
	}
	base := count()
	for _, scope := range []string{"Stranger", "a/b", strings.Repeat("a", 17), " stranger", "a\tb", strings.Repeat("z", 5000)} {
		if a, ok := r.set(scope, "k", `1`); !ok || a.Err != proto.ModErrBadScope {
			t.Fatalf("scope %.20q: %+v %v, want bad-scope", scope, a, ok)
		}
	}
	if n := count() - base; n != 0 {
		t.Fatalf("%d DB reads for scopes that are no name key, want 0", n)
	}
	if a, ok := r.set("stranger", "k", `1`); !ok || a.Err != proto.ModErrBadScope {
		t.Fatalf("a well-formed unknown key: %+v %v, want bad-scope", a, ok)
	}
	if n := count() - base; n != 1 {
		t.Fatalf("%d DB reads for a well-formed unknown key, want 1", n)
	}
}

// The scope cap is 96 KiB of key plus value bytes, to the byte: a scope that holds exactly 96 KiB is full, and one more byte is refused.
func TestModStoreScopeCapIsExact(t *testing.T) {
	big := func(n int) string { return `"` + strings.Repeat("x", n-2) + `"` }
	const scopeCap = 96 * 1024
	// "a" (1 key byte) + a 60 KiB value, then "b" (1 key byte) + a value that brings the scope to cap + extra.
	for _, c := range []struct {
		extra  int
		wantOK bool
	}{{0, true}, {1, false}} {
		r := newStoreRig(t)
		if _, ok := r.set("", "a", big(60*1024)); ok {
			t.Fatal("60 KiB was refused")
		}
		bval := scopeCap - (1 + 60*1024) - 1 + c.extra
		a, answered := r.set("", "b", big(bval))
		if c.wantOK && answered {
			t.Fatalf("a scope of exactly 96 KiB was refused: %+v", a)
		}
		if !c.wantOK && (!answered || a.Err != proto.ModErrScopeFull) {
			t.Fatalf("a scope of 96 KiB + %d byte: %+v %v, want scope-full", c.extra, a, answered)
		}
	}
}

func TestModStoreScopeCount(t *testing.T) {
	r := newStoreRig(t)
	// Known players: join 64 more so each can have a scope. (The world scope "" is scope number 1.)
	var keys []string
	for i := 0; i < 64; i++ {
		n := fmt.Sprintf("P%02d", i)
		mustJoin(t, r.w, n, "b-"+n, newSender())
		keys = append(keys, strings.ToLower(n))
	}
	if _, ok := r.set("", "k", `1`); ok {
		t.Fatal("the world scope was refused")
	}
	for i := 0; i < 63; i++ { // scopes 2..64
		if a, ok := r.set(keys[i], "k", `1`); ok {
			t.Fatalf("scope %d refused: %+v", i+2, a)
		}
	}
	if a, ok := r.set(keys[63], "k", `1`); !ok || a.Err != proto.ModErrScopeFull {
		t.Fatalf("scope 65: %+v %v, want scope-full", a, ok)
	}
	// Writing to an existing scope still works, and emptying a scope frees its slot.
	if _, ok := r.set(keys[0], "k2", `1`); ok {
		t.Fatal("an existing scope was refused at the cap")
	}
	r.set(keys[1], "k", `null`)
	if _, ok := r.set(keys[63], "k", `1`); ok {
		t.Fatal("after a scope was emptied its slot must be free")
	}
}

// A joining host gets one forced mod-store frame per scope, after the snapshot (spec C §4.4).
func TestModStorePagesAtJoin(t *testing.T) {
	rows := map[string]map[string]map[string]string{"siege": {
		"":     {"ammo": `{"v":1}`, "tuning": `{"t":2}`},
		"noah": {"director": `{"wave":3}`},
	}}
	w := newTestWorld(t, nil, nil, WithMods([]string{"siege"}), WithModStore(rows))
	mustJoin(t, w, "Noah", "b-noah", newSender())
	host := newSender()
	if err := w.JoinMod(modHelloFor("host"), host); err != nil {
		t.Fatal(err)
	}
	types := host.types()
	if len(types) < 4 || types[0] != proto.TWelcome || types[1] != "<snapshot>" {
		t.Fatalf("host frames %v, want welcome, snapshot, then the pages", types)
	}
	pages := pagesOf(host)
	if len(pages) != 2 || pages[0].Scope != "" || pages[1].Scope != "noah" || pages[0].Mod != "siege" {
		t.Fatalf("pages = %+v, want the world scope then noah", pages)
	}
	if string(pages[0].Data) != `{"ammo":{"v":1},"tuning":{"t":2}}` || string(pages[1].Data) != `{"director":{"wave":3}}` {
		t.Fatalf("page data = %s and %s", pages[0].Data, pages[1].Data)
	}
}
