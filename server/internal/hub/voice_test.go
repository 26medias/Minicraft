package hub

import (
	"encoding/json"
	"testing"

	"minicraft/server/internal/proto"
)

// Voice signalling reaches exactly its target, with by set and to cleared; the author and a third
// player see nothing.
func TestVoiceRelayedToTargetOnly(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	a, b, c := newSender(), newSender(), newSender()
	aid := mustJoin(t, w, "A", "a", a)
	bid := mustJoin(t, w, "B", "b", b)
	mustJoin(t, w, "C", "c", c)
	data := json.RawMessage(`{"sid":"s1","sdp":"v=0"}`)
	w.Submit(CmdVoice{ID: aid, S: a, Voice: proto.Voice{T: proto.TVoice, To: bid, Kind: proto.VoiceOffer, Data: data}})
	waitFor(t, "relay", func() bool { return b.count(proto.TVoice) == 1 })
	var got proto.Voice
	for _, m := range b.all() {
		if typeOf(m.data) == proto.TVoice {
			_ = json.Unmarshal(m.data, &got)
		}
	}
	if got.By != aid || got.To != 0 || got.Kind != proto.VoiceOffer || string(got.Data) != string(data) {
		t.Fatalf("relayed %+v", got)
	}
	_ = w.Online() // a round-trip through run(): everything submitted before it is handled
	if a.count(proto.TVoice) != 0 || c.count(proto.TVoice) != 0 {
		t.Fatal("voice reached someone other than its target")
	}
}

func TestVoiceInvalidDropped(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	a, b := newSender(), newSender()
	aid := mustJoin(t, w, "A", "a", a)
	bid := mustJoin(t, w, "B", "b", b)
	big := make([]byte, proto.MaxVoiceDataBytes+10)
	big[0], big[len(big)-1] = '"', '"'
	for i := 1; i < len(big)-1; i++ {
		big[i] = 'x'
	}
	for _, v := range []proto.Voice{
		{To: bid, Kind: "shout"},                               // unknown kind
		{To: aid, Kind: proto.VoiceReq},                        // to self
		{To: 99, Kind: proto.VoiceReq},                         // unknown player
		{To: bid, Kind: proto.VoiceIce, Data: big},             // oversized
		{To: bid, Kind: proto.VoiceIce, Data: []byte(`{bad`)},  // not JSON
		{To: bid, Kind: proto.VoiceIce, Data: []byte(`[1,2]`)}, // not an object
		{To: bid, Kind: proto.VoiceIce, Data: []byte(`"hi"`)},  // not an object
	} {
		v.T = proto.TVoice
		w.Submit(CmdVoice{ID: aid, S: a, Voice: v})
	}
	w.Submit(CmdVoice{ID: aid, S: a, Voice: proto.Voice{T: proto.TVoice, To: bid, Kind: proto.VoiceReq}})
	waitFor(t, "the valid one", func() bool { return b.count(proto.TVoice) >= 1 })
	_ = w.Online()
	if n := b.count(proto.TVoice) + a.count(proto.TVoice); n != 1 {
		t.Fatalf("%d voice messages delivered, want only the valid req", n)
	}
}

// Bots take no part in voice: nothing is relayed to or from them, and a bot's vstate is ignored.
func TestVoiceSkipsBots(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	a, bot := newSender(), newSender()
	aid := mustJoin(t, w, "A", "a", a)
	h := hello("Robo", "r")
	h.Bot = true
	r, err := w.Join(h, bot)
	if err != nil {
		t.Fatal(err)
	}
	w.Submit(CmdVoice{ID: aid, S: a, Voice: proto.Voice{T: proto.TVoice, To: r.ID, Kind: proto.VoiceReq}})
	w.Submit(CmdVoice{ID: r.ID, S: bot, Voice: proto.Voice{T: proto.TVoice, To: aid, Kind: proto.VoiceReq}})
	w.Submit(CmdVstate{ID: r.ID, S: bot, On: true})
	_ = w.Online()
	if bot.count(proto.TVoice) != 0 || a.count(proto.TVoice) != 0 || a.count(proto.TVstate) != 0 {
		t.Fatal("a bot took part in voice")
	}
}

// Vstate: a change is relayed to the others (not echoed), a repeat is not, On implies Ready, a later
// joiner sees both in welcome.players[], and a takeover (the page reloaded) turns both off.
func TestVstateRelayWelcomeAndTakeover(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	a, b := newSender(), newSender()
	aid := mustJoin(t, w, "A", "a", a)
	bid := mustJoin(t, w, "B", "b", b)
	w.Submit(CmdVstate{ID: bid, S: b, Ready: true})
	w.Submit(CmdVstate{ID: aid, S: a, On: true})
	w.Submit(CmdVstate{ID: aid, S: a, On: true, Ready: true}) // the same state: not relayed again
	waitFor(t, "vstate", func() bool { return b.count(proto.TVstate) == 1 && a.count(proto.TVstate) == 1 })
	_ = w.Online()
	if b.count(proto.TVstate) != 1 || a.count(proto.TVstate) != 1 {
		t.Fatalf("b got %d vstate, a got %d", b.count(proto.TVstate), a.count(proto.TVstate))
	}
	last := func(s *fakeSender) proto.Vstate {
		var v proto.Vstate
		for _, m := range s.all() {
			if typeOf(m.data) == proto.TVstate {
				_ = json.Unmarshal(m.data, &v)
			}
		}
		return v
	}
	if v := last(b); !v.On || !v.Ready || v.By != aid {
		t.Fatalf("A's vstate as B sees it: %+v (On must imply Ready)", v)
	}
	if v := last(a); v.On || !v.Ready || v.By != bid {
		t.Fatalf("B's ready-only vstate as A sees it: %+v", v)
	}

	c := newSender()
	mustJoin(t, w, "C", "c", c)
	var wel proto.Welcome
	for _, m := range c.all() {
		if typeOf(m.data) == proto.TWelcome {
			_ = json.Unmarshal(m.data, &wel)
		}
	}
	got := map[int][2]bool{}
	for _, p := range wel.Players {
		got[p.ID] = [2]bool{p.Voice, p.VoiceReady}
	}
	if got[aid] != [2]bool{true, true} || got[bid] != [2]bool{false, true} || len(got) != 2 {
		t.Fatalf("welcome voice flags %v", got)
	}

	a2 := newSender()
	if _, err := w.Join(hello("A", "a"), a2); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "off after takeover", func() bool { return b.count(proto.TVstate) == 2 && c.count(proto.TVstate) == 1 })
	if v := last(c); v.On || v.Ready || v.By != aid {
		t.Fatalf("takeover vstate %+v", v)
	}
}
