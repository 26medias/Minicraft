package net

import "testing"

// The tag id counter is seeded once and shared by every world: two worlds loaded in the same process must
// never hand out the same id (a flush upserts on id alone, so a shared id would overwrite the other world's row).
// Red on: registry.getLocked re-seeding on every world load (deleting r.idsSeeded = true): both worlds hand out 10001.
func TestTagIDsAreUniqueAcrossWorlds(t *testing.T) {
	h := newHarness(t)
	wa, wb := h.world("pa"), h.world("pb")
	// World A hands out its id before world B is loaded, so a re-seed at B's load drops below it.
	a, b := h.dial(), h.dial()
	a.tagJoin(wa.UUID, "Ann", "a", true, true)
	a.sendRaw([]byte(tagBody(1, "k", `[1,64,1,1,64,1]`, "")))
	ta := a.ack(1)
	b.tagJoin(wb.UUID, "Bob", "b", true, true)
	b.sendRaw([]byte(tagBody(1, "k", `[1,64,1,1,64,1]`, "")))
	tb := b.ack(1)
	if !ta.Ok || ta.Tag == nil || !tb.Ok || tb.Tag == nil {
		t.Fatalf("acks = %+v, %+v", ta, tb)
	}
	if ta.Tag.ID == tb.Tag.ID {
		t.Fatalf("same id %d in two worlds", ta.Tag.ID)
	}
}
