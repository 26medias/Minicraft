package proto

import (
	"os"
	"regexp"
	"strconv"
	"testing"
)

// The generated table equals the range written in mods/siege/pack.ts (spec C C26). A range changed in Go only, or in TS only
// (then `gen-server-catalog --check` fails), is red.
func TestModsGen(t *testing.T) {
	src, err := os.ReadFile("../../../mods/siege/pack.ts")
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`idRange:\s*\[(\d+),\s*(\d+)\]`).FindSubmatch(src)
	if m == nil {
		t.Fatal("no idRange in mods/siege/pack.ts")
	}
	lo, _ := strconv.Atoi(string(m[1]))
	hi, _ := strconv.Atoi(string(m[2]))
	p, ok := KnownPackOf(int32(lo))
	if !ok || p.Name != "siege" || int(p.Lo) != lo || int(p.Hi) != hi {
		t.Fatalf("ModPacks = %+v, want siege %d-%d", ModPacks, lo, hi)
	}
	if p.Lo <= CatalogMax {
		t.Fatalf("a pack range must lie above CatalogMax %d", CatalogMax)
	}
	if _, ok := KnownPackOf(CatalogMax + 1); ok {
		t.Fatal("the id after CatalogMax belongs to no pack")
	}
}
