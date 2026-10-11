package net

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"

	"minicraft/server/internal/config"
	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// ── helpers shared by the mod tests (spec C §13.1) ──

const testModToken = "m"

// humanHello is a hello of a client that knows the mod frames (ver 4).
func humanHello(world, name, bid string) proto.Hello {
	h := hello(world, name, bid)
	h.Ver = 4
	return h
}

// modHello is the hello of a mod host.
func modHello(world, bid string) proto.Hello {
	return proto.Hello{T: proto.THello, World: world, Bid: bid, Proto: proto.Proto, Gen: 3, Ver: 4, Mod: "siege"}
}

func (h *harness) dialToken(tok string) *client {
	h.t.Helper()
	url := "ws" + strings.TrimPrefix(h.ts.URL, "http") + "/ws?token=" + tok
	cl, err := dialURL(h.t, url, nil)
	if err != nil {
		h.t.Fatal(err)
	}
	cl.startReader()
	return cl
}

func (h *harness) dialMod() *client { return h.dialToken(testModToken) }

func (h *harness) joinHuman(w store.WorldRow, name string) (*client, proto.Welcome) {
	h.t.Helper()
	cl := h.dial()
	return cl, cl.join(humanHello(w.UUID, name, "b-"+name))
}

// switchOn turns the siege on for a world in the store. Call it before the world loads, or use putMods.
func (h *harness) switchOn(w store.WorldRow) {
	h.t.Helper()
	if err := h.st.SetWorldMods(w.WID, []string{"siege"}); err != nil {
		h.t.Fatal(err)
	}
}

// frameTypes reads the client's frames until it is quiet for d and returns the type of each, in order.
func frameTypes(cl *client, d time.Duration) []string {
	var out []string
	for {
		m, ok := cl.next(d)
		if !ok {
			return out
		}
		if m.bin {
			out = append(out, "<snapshot>")
		} else {
			out = append(out, m.t)
		}
	}
}

func indexOf(types []string, t string) int {
	for i, x := range types {
		if x == t {
			return i
		}
	}
	return -1
}

func count(types []string, t string) int {
	n := 0
	for _, x := range types {
		if x == t {
			n++
		}
	}
	return n
}

func contains(types []string, t string) bool { return indexOf(types, t) >= 0 }

// eventually polls cond for 5 s. (The name waitFor is taken in this package.)
func eventually(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(2 * time.Millisecond)
	}
}

type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func newFakeClock() *fakeClock { return &fakeClock{t: time.Unix(1_700_000_000, 0)} }

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

// putMods calls PUT /worlds/{uuid}/mods with the player token and returns the status.
func (h *harness) putMods(uuid string, on bool) int {
	h.t.Helper()
	list := []string{}
	if on {
		list = []string{"siege"}
	}
	res, _ := h.do(http.MethodPut, "/worlds/"+uuid+"/mods", map[string]any{"mods": list})
	return res.StatusCode
}

// getModWorlds calls GET /mod/worlds?mod=siege with the given token and returns the body.
func (h *harness) getModWorlds(tok string) []byte {
	h.t.Helper()
	_, b := h.getWith("/mod/worlds?mod=siege", tok)
	return b
}

// getWith is GET path with a bearer token ("" sends none).
func (h *harness) getWith(path, tok string) (int, []byte) {
	h.t.Helper()
	req, _ := http.NewRequest(http.MethodGet, h.ts.URL+path, nil)
	if tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	b, _ := io.ReadAll(res.Body)
	res.Body.Close()
	return res.StatusCode, b
}

var cidCounter atomic.Int64

func (h *harness) nextCid() int64 { return cidCounter.Add(1) }

// seedCells writes cells to the store before the world loads.
func (h *harness) seedCells(w store.WorldRow, cells []proto.Cell) {
	h.t.Helper()
	if _, err := h.st.Flush(store.FlushBatch{WID: w.WID, Cells: cells}); err != nil {
		h.t.Fatal(err)
	}
}

// packCell is the place of seeded pack cell i: a flat strip at y 70.
func packCell(i int) (x, y, z int32) { return int32(i % 256), 70, int32(i / 256) }

// seedPackCells seeds n cells of id 1108 at y 70.
func (h *harness) seedPackCells(w store.WorldRow, n int) {
	h.t.Helper()
	cells := make([]proto.Cell, n)
	for i := range cells {
		x, y, z := packCell(i)
		cells[i] = proto.Cell{X: x, Y: y, Z: z, ID: 1108}
	}
	h.seedCells(w, cells)
}

// packOps are ops on the seeded cells from..from+n, each with the new id.
func (h *harness) packOps(from, n int, newID int32) []proto.Op {
	ops := make([]proto.Op, n)
	for i := range ops {
		x, y, z := packCell(from + i)
		ops[i] = proto.Op{x, y, z, newID, 0, 0}
	}
	return ops
}

// placeTreasure is a human edit of the treasure id; it waits for the echo.
func (h *harness) placeTreasure(cl *client, x, y, z int32) {
	h.t.Helper()
	cid := h.nextCid()
	cl.send(proto.Edit{T: proto.TEdit, Cid: cid, Ops: []proto.Op{{x, y, z, proto.TreasureID, 0, 0}}})
	cl.waitEcho(cid, 3*time.Second)
}

func hasCid(m msg, cid int64) bool {
	return bytes.Contains(m.data, []byte(fmt.Sprintf(`"cid":%d,`, cid)))
}

// ── C1.1: the role comes from the token ──

func TestModRoleAuth(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("auth")
	h.switchOn(w)
	h.joinHuman(w, "Noah")

	cl := h.dial() // the player token with hello.mod
	cl.send(modHello(w.UUID, "host-1"))
	if code := cl.closeCode(5 * time.Second); code != proto.CloseBadToken {
		t.Fatalf("player token + hello.mod: close %d, want 4007", code)
	}

	cl = h.dialMod() // the mod token without hello.mod
	nm := modHello(w.UUID, "host-2")
	nm.Mod = ""
	cl.send(nm)
	if code := cl.closeCode(5 * time.Second); code != 1008 {
		t.Fatalf("mod token without hello.mod: close %d, want 1008", code)
	}

	cl = h.dialMod() // the mod token with hello.mod joins
	if wel := cl.join(modHello(w.UUID, "host-3")); wel.You != 0 {
		t.Fatalf("welcome.you = %d, want 0", wel.You)
	}
}

func TestModRoleOffWithoutToken(t *testing.T) { // no MC_MOD_TOKEN: the mod role is off
	h := newHarness(t)
	w := h.world("off")
	cl := h.dialToken("m")
	// The server refuses a bad token before it reads the hello, so this write can race the close: ignore its error.
	b, _ := json.Marshal(modHello(w.UUID, "host-1"))
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	_ = cl.c.Write(ctx, websocket.MessageText, b)
	cancel()
	if code := cl.closeCode(5 * time.Second); code != proto.CloseBadToken {
		t.Fatalf("close %d, want 4007", code)
	}
}

func TestEqualTokensRefuseToStart(t *testing.T) {
	t.Setenv("MC_MOD_TOKEN", "same")
	if _, err := config.FromFlags([]string{"-token", "same"}); err == nil {
		t.Fatal("equal tokens must be refused")
	}
}

func TestModHelloRefused(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("refuse")
	try := func(name string, mut func(*proto.Hello)) {
		t.Helper()
		cl := h.dialMod()
		m := modHello(w.UUID, "host-"+name)
		mut(&m)
		cl.send(m)
		if code := cl.closeCode(5 * time.Second); code != proto.CloseModOff {
			t.Errorf("%s: close %d, want 4010", name, code)
		}
	}
	try("world not loaded and switch off", func(*proto.Hello) {})
	if n := h.srv.reg.loads.Load(); n != 0 {
		t.Fatalf("a mod hello loaded the world (%d loads)", n)
	}
	h.switchOn(w)
	try("world switched on but not loaded", func(*proto.Hello) {})
	if n := h.srv.reg.loads.Load(); n != 0 {
		t.Fatalf("a mod hello loaded the world (%d loads)", n)
	}
	human, _ := h.joinHuman(w, "Noah")
	try("unknown mod", func(m *proto.Hello) { m.Mod = "nope" })
	human.c.CloseNow()
	eventually(t, "no human online", func() bool { return h.srv.reg.HumansOnline(w.UUID) == 0 })
	try("no human online", func(*proto.Hello) {})

	w2 := h.world("switch-off") // loaded, a human online, but the world switch stays off
	h.joinHuman(w2, "Ben")
	cl2 := h.dialMod()
	cl2.send(modHello(w2.UUID, "host-sw"))
	if code := cl2.closeCode(5 * time.Second); code != proto.CloseModOff {
		t.Errorf("switch off, world loaded, human online: close %d, want 4010", code)
	}
}

// A mod with a client version below 4 is refused with "outdated" (min 4).
func TestModHelloOutdated(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("old-host")
	h.switchOn(w)
	h.joinHuman(w, "Noah")
	cl := h.dialMod()
	m := modHello(w.UUID, "host")
	m.Ver = 3
	cl.send(m)
	em := readErrorMsg(t, cl, 3*time.Second)
	if em.Code != proto.CloseProto || em.Message != "outdated" || em.Min != 4 {
		t.Fatalf("error = %+v, want 4004 outdated min 4", em)
	}
}

func TestJoinKeyIsNameKey(t *testing.T) {
	h := newHarness(t)
	w := h.world("keys")
	composed, decomposed := "Léa", "Léa" // é in one rune, and e + U+0301
	a := h.dial()
	a.join(humanHello(w.UUID, composed, "b1"))
	b := h.dial()
	wb := b.join(humanHello(w.UUID, "Ben", "b2"))
	if len(wb.Players) != 1 || wb.Players[0].Key != "léa" {
		t.Fatalf("welcome.players = %+v, want one player with key %q", wb.Players, "léa")
	}
	jm := a.until(proto.TJoin, 3*time.Second, nil)
	var j proto.Join
	json.Unmarshal(jm.data, &j)
	if j.Key != "ben" {
		t.Fatalf("join.key = %q, want ben", j.Key)
	}
	// The decomposed twin from another browser is the same name: refused, never a second player.
	twin := h.dial()
	twin.send(humanHello(w.UUID, decomposed, "other-bid"))
	if code := twin.closeCode(5 * time.Second); code != proto.CloseNameTaken {
		t.Fatalf("twin from another bid: close %d, want 4009", code)
	}
	// From the same browser it is a takeover: still one player with that key.
	again := h.dial()
	again.join(humanHello(w.UUID, decomposed, "b1"))
	c := h.dial()
	wc := c.join(humanHello(w.UUID, "Cleo", "b3"))
	keys := map[string]int{}
	for _, p := range wc.Players {
		keys[p.Key]++
	}
	if len(wc.Players) != 2 || keys["léa"] != 1 || keys["ben"] != 1 {
		t.Fatalf("players after the twin = %+v, want exactly léa and ben", wc.Players)
	}
}

func TestWelcomeModsNeverNull(t *testing.T) {
	h := newHarness(t)
	w := h.world("plain")
	cl := h.dial()
	cl.send(humanHello(w.UUID, "Noah", "b"))
	m := cl.until(proto.TWelcome, 5*time.Second, nil)
	for _, want := range []string{`"mods":[]`, `"hosts":[]`} {
		if !bytes.Contains(m.data, []byte(want)) {
			t.Errorf("welcome lacks %s: %s", want, m.data)
		}
	}
	_, b := h.do(http.MethodGet, "/worlds", nil)
	if !bytes.Contains(b, []byte(`"mods":[]`)) || bytes.Contains(b, []byte(`"mods":null`)) {
		t.Errorf("GET /worlds row lacks mods: [] : %s", b)
	}
}

// bytesReader is a tiny io.Reader over a byte slice, for request bodies in tests.
type bytesReader = bytes.Reader

func newBytesReader(b []byte) *bytesReader { return bytes.NewReader(b) }
