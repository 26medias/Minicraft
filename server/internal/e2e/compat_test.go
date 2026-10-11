package e2e

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// TestSchemaCompat is spec C §13.1 and R8: a database written by the new server (the siege tables, a pack cell, a
// switch row, mod storage) must open and serve under the OLD binary, built from the pinned base commit, and the old
// binary must be able to save an edit into it. The old binary ignores the new tables, so what must hold is that
// nothing in the new schema stops it from writing (a trigger on `cells`, or a rebuilt `players` table, would).
//
// It never skips: a missing git or go, or a base commit that is not in the repository, fails the test. The old
// binary runs on a free port of 127.0.0.1, with an empty environment (no MC_* variable) and `-gcs-bucket ”`: it
// listens on :8080 by default, which is the live server's port.
func TestSchemaCompat(t *testing.T) {
	dir := t.TempDir()
	db := filepath.Join(dir, "mc.sqlite")

	// 1. A post-C database, made with the new store.
	st, err := store.Open(db)
	if err != nil {
		t.Fatal(err)
	}
	w, err := st.CreateWorld("Compat", 42, 3, 256, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetWorldMods(w.WID, []string{"siege"}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.Flush(store.FlushBatch{WID: w.WID, LastSeq: 1,
		Cells:  []proto.Cell{{X: 10, Y: 70, Z: 10, ID: 1108}, {X: 11, Y: 70, Z: 10, ID: 3}},
		ModSet: []store.ModRow{{WID: w.WID, Mod: "siege", Scope: "", Key: "ammo", Value: `{"v":1}`}, {WID: w.WID, Mod: "siege", Scope: "noah", Key: "director", Value: `{"wave":2}`}},
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}

	// 2. The old server, built from the pinned commit.
	script, err := filepath.Abs("../../scripts/compat-check.sh")
	if err != nil {
		t.Fatal(err)
	}
	build := exec.Command("bash", script, filepath.Join(dir, "old"))
	var buildOut bytes.Buffer
	build.Stdout, build.Stderr = &buildOut, &buildOut
	if err := build.Run(); err != nil {
		t.Fatalf("compat-check.sh failed (a missing git, go or base commit fails the test, it never skips): %v\n%s", err, buildOut.String())
	}
	lines := strings.Split(strings.TrimSpace(buildOut.String()), "\n")
	oldBin := strings.TrimSpace(lines[len(lines)-1])
	if _, err := os.Stat(oldBin); err != nil {
		t.Fatalf("the script printed %q, which is not a file: %v", oldBin, err)
	}

	// 3. Start it on a free port, with a clean environment, on the new database.
	addr := freePort(t)
	backup := filepath.Join(dir, "backup")
	if err := os.Mkdir(backup, 0o755); err != nil {
		t.Fatal(err)
	}
	p := &proc{addr: addr, out: &bytes.Buffer{}, done: make(chan struct{})}
	p.cmd = exec.Command(oldBin, "-addr", addr, "-db", db, "-token", token, "-gcs-bucket", "", "-backup-dir", backup)
	p.cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + dir} // no MC_TOKEN, MC_GCS_BUCKET, MC_MIN_CLIENT, MC_MOD_TOKEN
	p.cmd.Stdout, p.cmd.Stderr = p.out, p.out
	if err := p.cmd.Start(); err != nil {
		t.Fatal(err)
	}
	go func() { p.err = p.cmd.Wait(); close(p.done) }()
	t.Cleanup(func() {
		select {
		case <-p.done:
		default:
			p.cmd.Process.Kill()
			<-p.done
		}
	})
	waitHealthy(t, p)

	// 4. A client joins the world and edits a core cell (and sends a pose, so the flush also writes the player row).
	cl := dial(t, addr)
	cells := cl.join(t, w.UUID, "Noah")
	sawPack := false
	for _, c := range cells {
		sawPack = sawPack || (c.X == 10 && c.Y == 70 && c.Z == 10 && c.ID == 1108)
	}
	if !sawPack {
		t.Fatalf("the old server did not serve the pack cell in its snapshot: %v", cells)
	}
	cl.send(t, proto.Pos{T: proto.TPos, X: 1, Y: 71, Z: 1})
	cl.send(t, proto.Edit{T: proto.TEdit, Cid: 1, Ops: []proto.Op{{12, 70, 10, 1, 0, 0}}})
	for {
		if f := cl.next(t, 3*time.Second); f.t == proto.TEdit {
			break
		}
	}

	// 5. SIGTERM: a clean exit with status 0.
	if err := p.cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	select {
	case <-p.done:
	case <-time.After(15 * time.Second):
		t.Fatalf("the old server did not exit\n%s", p.out)
	}
	if p.err != nil {
		t.Fatalf("the old server exited with %v\n%s", p.err, p.out)
	}

	// 6. The new store reads it back. The edit is the proof: with an abort trigger on `cells` or a rebuilt `players`
	// table the old binary still exits 0, and only the missing row shows the loss.
	st, err = store.Open(db)
	if err != nil {
		t.Fatalf("the new store cannot reopen the database the old binary wrote: %v", err)
	}
	defer st.Close()
	got, _, err := st.LoadCells(w.WID)
	if err != nil {
		t.Fatal(err)
	}
	if c := got[store.CellKey{X: 12, Y: 70, Z: 10}]; c.ID != 1 {
		t.Fatalf("the edit the old server echoed is not in the database (cell = %+v)\n%s", c, p.out)
	}
	if c := got[store.CellKey{X: 10, Y: 70, Z: 10}]; c.ID != 1108 {
		t.Fatalf("the pack cell changed: %+v", c)
	}
	if mods, _ := st.WorldMods(w.WID); fmt.Sprint(mods) != "[siege]" {
		t.Fatalf("world_mods = %v, want [siege]", mods)
	}
	rows, err := st.LoadModStore(w.WID)
	if err != nil || rows["siege"][""]["ammo"] != `{"v":1}` || rows["siege"]["noah"]["director"] != `{"wave":2}` {
		t.Fatalf("mod_store = %v (%v), want both rows intact", rows, err)
	}
	if _, ok, err := st.LoadPlayer(w.WID, "noah"); err != nil || !ok {
		t.Fatalf("the player row the old server wrote is missing: %v %v", ok, err)
	}
}

func waitHealthy(t *testing.T, p *proc) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		select {
		case <-p.done:
			t.Fatalf("the old server stopped at start: %v\n%s", p.err, p.out)
		default:
		}
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		req, _ := newGet(ctx, "http://"+p.addr+"/health")
		if res, err := httpDo(req); err == nil {
			res.Body.Close()
			cancel()
			if res.StatusCode == 200 {
				return
			}
		}
		cancel()
		if time.Now().After(deadline) {
			t.Fatalf("the old server did not come up on %s\n%s", p.addr, p.out)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func newGet(ctx context.Context, url string) (*http.Request, error) {
	return http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
}

func httpDo(req *http.Request) (*http.Response, error) { return http.DefaultClient.Do(req) }
