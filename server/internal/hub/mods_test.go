package hub

import (
	"testing"
	"time"

	"minicraft/server/internal/proto"
)

func modHelloFor(bid string) proto.Hello {
	return proto.Hello{T: proto.THello, World: testRow.UUID, Bid: bid, Proto: proto.Proto, Gen: 3, Ver: 4, Mod: "siege"}
}

// The mod is not a player: it is in no player list, no join or left, not in the counts, and the world
// unloads around it (spec C §4.2).
func TestModInvisible(t *testing.T) {
	w := newTestWorld(t, nil, nil, WithMods([]string{"siege"}))
	human := newSender()
	hid := mustJoin(t, w, "Noah", "b-noah", human)
	host := newSender()
	if err := w.JoinMod(modHelloFor("host"), host); err != nil {
		t.Fatalf("JoinMod: %v", err)
	}
	if got := w.Online(); len(got) != 1 || got[0].Name != "Noah" {
		t.Fatalf("Online() = %+v, want only Noah", got)
	}
	if w.Empty() || w.HumanCount() != 1 {
		t.Fatalf("Empty %v HumanCount %d with one human and a mod", w.Empty(), w.HumanCount())
	}
	wel := host.welcome(t)
	if wel.You != 0 || len(wel.Players) != 1 || wel.Players[0].Name != "Noah" || wel.Players[0].Key != "noah" {
		t.Fatalf("mod welcome: you %d players %+v, want you 0 and Noah", wel.You, wel.Players)
	}
	if wel.Mods == nil || wel.Hosts == nil {
		t.Fatal("mod welcome has a null mods or hosts")
	}
	if !w.HasMod("siege") {
		t.Fatal("HasMod(siege) = false")
	}
	// The human saw no join for the mod; it saw one mod-reset (the host connected).
	if human.count(proto.TJoin) != 0 || human.count(proto.TModReset) != 1 {
		t.Fatalf("human frames = %v, want no join and one mod-reset", human.types())
	}
	// A second human joins: the host (not the other human) sees the join with a key.
	b := newSender()
	mustJoin(t, w, "Ben", "b-ben", b)
	waitFor(t, "join relayed to the host", func() bool { return host.count(proto.TJoin) == 1 })
	// The last human leaves: the world is Empty, the mod's connection does not keep it loaded.
	w.Submit(CmdLeave{ID: hid, S: human})
	w.Submit(CmdLeave{ID: 2, S: b})
	waitFor(t, "empty", w.Empty)
	if w.HumanCount() != 0 {
		t.Fatalf("HumanCount = %d after both left", w.HumanCount())
	}
	if host.count(proto.TLeft) != 2 {
		t.Fatalf("host got %d left frames, want 2", host.count(proto.TLeft))
	}
	w.Stop()
	if k := host.kicked(); len(k) != 1 || k[0] != 1001 {
		t.Fatalf("mod kicks at Stop = %v, want [1001]", k)
	}
}

func TestModJoinRules(t *testing.T) {
	w := newTestWorld(t, nil, nil, WithMods([]string{"siege"}))
	if err := w.JoinMod(modHelloFor("a"), newSender()); jerr(err) != proto.CloseModOff {
		t.Fatalf("no human online: %v, want 4010", err)
	}
	mustJoin(t, w, "Noah", "b", newSender())
	bad := modHelloFor("a")
	bad.Mod = "nope"
	if err := w.JoinMod(bad, newSender()); jerr(err) != proto.CloseModOff {
		t.Fatalf("unknown mod: %v, want 4010", err)
	}
	first := newSender()
	if err := w.JoinMod(modHelloFor("a"), first); err != nil {
		t.Fatal(err)
	}
	if err := w.JoinMod(modHelloFor("b"), newSender()); jerr(err) != proto.CloseNameTaken {
		t.Fatalf("another bid: %v, want 4009", err)
	}
	second := newSender()
	if err := w.JoinMod(modHelloFor("a"), second); err != nil {
		t.Fatalf("same bid: %v", err)
	}
	if k := first.kicked(); len(k) != 1 || k[0] != proto.CloseReplaced {
		t.Fatalf("taken-over connection kicks = %v, want [4001]", k)
	}
	// The old connection's late leave must not remove the new one.
	w.Submit(CmdModLeave{S: first})
	w.Submit(CmdTick{})
	time.Sleep(20 * time.Millisecond)
	if !w.HasMod("siege") {
		t.Fatal("a stale leave removed the new connection")
	}
}

func jerr(err error) int {
	if je, ok := err.(*JoinError); ok {
		return je.Code
	}
	return -1
}
