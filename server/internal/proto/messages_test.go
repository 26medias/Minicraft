package proto

import (
	"encoding/json"
	"reflect"
	"testing"
)

// Golden JSON per message type (testdata/msg-<t>.json), the field-name contract with the TS
// client (Task C1 parses each file with its own types).
func sampleMessages() map[string]any {
	tag := sampleTag()
	kingdom := sampleKingdom()
	return map[string]any{
		"hello": Hello{T: THello, World: "7f3c2a1e-0000-4000-8000-000000000001", Name: "Noah",
			Skin: "sky", Bid: "b-123", Proto: Proto, Gen: 3, Resume: true, Ver: 1, Bot: true, Tags: true, Mod: "siege"},
		"pos":  Pos{T: TPos, X: 1.25, Y: 70, Z: -3.5, Yaw: 1.571, Pitch: -0.25},
		"ping": Ping{T: TPing},
		"edit": Edit{T: TEdit, Cid: 17, Ops: []Op{{1, 2, 3, 13, 0x80, 0}, {4, 5, 6, 1000, 0, 0x1FFF5E0}}},
		"fx":   Fx{T: TFx, Kind: "mine", X: 10, Y: 64, Z: 12, Tier: 2, Dur: 1500, By: 3, Tool: 4, Face: "pz"},
		"extras": Extras{T: TExtras,
			Data: json.RawMessage(`{"inventory":{"1":5},"tools":[],"hotbar":[1,2],"selected":0}`)},
		"leaving": Leaving{T: TLeaving, SecondsLeft: 120, By: 2},
		"voice":   Voice{T: TVoice, To: 1, By: 2, Kind: VoiceOffer, Data: json.RawMessage(`{"sid":"a1b2","sdp":"v=0"}`)},
		"vstate":  Vstate{T: TVstate, On: true, Ready: true, By: 2},
		"welcome": Welcome{T: TWelcome, You: 2,
			World: WorldInfo{UUID: "7f3c2a1e-0000-4000-8000-000000000001", Name: "Castle",
				Seed: 123456789, Gen: 3, Height: 256, MustMine: true},
			Spawn:   Spawn{Mode: SpawnNear, X: 10.5, Y: 70, Z: 20.5, Yaw: 0.5, Pitch: 0, Target: 1},
			Extras:  json.RawMessage(`{}`),
			Players: []PlayerInfo{{ID: 1, Name: "Emma", Skin: "rose", X: 11, Y: 70, Z: 21, Yaw: 3.14, Pitch: 0.1, HasPos: true, Bot: true, Voice: true, VoiceReady: true, Key: "emma"}},
			Seq:     4242, CatalogMax: CatalogMax, Tags: &TagLimits{MaxPerWorld: MaxTagsPerWorld,
				MaxPerTagger: MaxTagsPerTagger, MaxData: MaxTagData, MaxBytesWorld: MaxTagBytesWorld,
				MaxBytesTagger: MaxTagBytesTagger},
			Kingdoms: []Kingdom{kingdom}, YouKey: "emma", Mods: []string{"siege"}, Hosts: []string{"siege"}},
		"edit-out": EditOut{T: TEdit, Seq: 4243, By: 2, Cid: 17,
			Ops: []Op{{1, 2, 3, 13, 0x8F, 0}, {4, 5, 6, 1000, 0, 0x1000000}}},
		"tick":  Tick{T: TTick, Poses: [][6]float64{{1, 11.25, 70, 21.5, 3.142, -0.1}}},
		"join":  Join{T: TJoin, ID: 3, Name: "Léa", Skin: "leaf", Bot: true, Key: "léa"},
		"left":  Left{T: TLeft, ID: 3},
		"error": ErrorMsg{T: TError, Code: CloseNameTaken, Message: "name_taken", Min: 2},
		"worlds-row": WorldListing{UUID: "7f3c2a1e-0000-4000-8000-000000000001", Name: "Castle",
			MustMine: false, CreatedAt: 1790000000000,
			Online: []OnlinePlayer{{Name: "Emma", Skin: "rose"}}, Mods: []string{"siege"}},
		"tag-set": TagSet{T: TTagSet, Rid: 9, ID: 42, Type: "road", Key: "city-1/seg-3/road",
			Box: json.RawMessage(`[505,60,100,6,70,110]`), Visible: true, Label: "Main St",
			Data: json.RawMessage(`{"segment":"s3","dir":"e","half":2}`), ExpectRev: 2},
		"tag-rm":       TagRm{T: TTagRm, Rid: 10, ID: 42},
		"tag-ack":      TagAck{T: TTagAck, Rid: 9, Ok: false, Tag: &tag, Err: TagErrStale},
		"tags":         Tags{T: TTags, Tags: []Tag{tag}, Last: true},
		"tag":          TagMsg{T: TTag, Tag: tag},
		"tag-gone":     TagGone{T: TTagGone, ID: 42},
		"kingdom":      KingdomMsg{T: TKingdom, Kingdom: kingdom},
		"kingdom-gone": KingdomGone{T: TKingdomGone, Owner: "noah"},
		"deny":         Deny{T: TDeny, Cid: 17, Cells: [][3]int{{1, 2, 3}, {505, 64, 100}}},
		// Mods (spec C §5)
		"mod-up":    ModUp{T: TModUp, Mod: "siege", Kind: "state", By: 2, Data: json.RawMessage(`{"on":true,"away":false,"research":["siege_shooters"],"fresh":true}`)},
		"mod-set":   ModSet{T: TModSet, Mod: "siege", Scope: "noah", Key: "director", Rid: 7, Value: json.RawMessage(`{"v":1}`)},
		"mod-lose":  ModLose{T: TModLose, Rid: 8, Owner: "noah", Cells: [][3]int{{505, 64, 100}}, Note: "Next time it can break blocks near it."},
		"mod":       ModFrame{T: TMod, Mod: "siege", N: 1234, To: 2, Ev: json.RawMessage(`[["mm",5,12.5,64,30.25,1.57]]`)},
		"mods":      Mods{T: TMods, Mods: []string{"siege"}},
		"mod-host":  ModHost{T: TModHost, Mod: "siege", Up: true},
		"mod-reset": ModReset{T: TModReset, Mod: "siege"},
		"mod-store": ModStore{T: TModStore, Mod: "siege", Scope: "", Data: json.RawMessage(`{"ammo":{"v":1}}`)},
		"mod-ack":   ModAck{T: TModAck, Rid: 8, Ok: false, Err: ModErrOutside},
	}
}

// sampleKingdom has every field set; its treasure is at x=505, so its box crosses the seam (490 → 8).
func sampleKingdom() Kingdom {
	return Kingdom{Owner: "noah", Name: "Noah", Skin: "sky", X: 505, Y: 64, Z: 100,
		Box: [6]int32{490, 49, 85, 8, 79, 115}, Created: 1790000000000}
}

// sampleTag has every field set; its box crosses the seam (505 → 6).
func sampleTag() Tag {
	return Tag{ID: 42, Type: "road", Key: "city-1/seg-3/road", Box: [6]int32{505, 60, 100, 6, 70, 110},
		Visible: true, Label: "Main St", Tagger: "mayor", By: "Mayor", Rev: 3,
		Created: 1790000000000, Updated: 1790000005000,
		Data: json.RawMessage(`{"segment":"s3","dir":"e","half":2}`)}
}

func TestGoldenMessages(t *testing.T) {
	for name, msg := range sampleMessages() {
		b, err := json.MarshalIndent(msg, "", "\t")
		if err != nil {
			t.Fatal(err)
		}
		golden(t, "msg-"+name+".json", append(b, '\n'))

		// Every committed file round-trips through the Go type unchanged.
		ptr := reflect.New(reflect.TypeOf(msg))
		if err := json.Unmarshal(readTestdata(t, "msg-"+name+".json"), ptr.Interface()); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if !reflect.DeepEqual(normalizeRaw(ptr.Elem().Interface()), normalizeRaw(msg)) {
			t.Fatalf("%s: decode(golden) != sample", name)
		}
	}
}

// normalizeRaw re-marshals compactly so indented json.RawMessage fields compare equal.
func normalizeRaw(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// Field names are lowercase and exact: a Go field without a tag would marshal as "X", "Yaw", ….
func TestMessageFieldNames(t *testing.T) {
	want := map[string][]string{
		"hello":        {"t", "world", "name", "skin", "bid", "proto", "gen", "resume", "ver", "bot", "tags", "mod"},
		"pos":          {"t", "x", "y", "z", "yaw", "pitch"},
		"ping":         {"t"},
		"edit":         {"t", "cid", "ops"},
		"fx":           {"t", "kind", "x", "y", "z", "tier", "dur", "by", "tool", "face"},
		"extras":       {"t", "data"},
		"leaving":      {"t", "secondsLeft", "by"},
		"voice":        {"t", "to", "by", "kind", "data"},
		"vstate":       {"t", "on", "ready", "by"},
		"welcome":      {"t", "you", "world", "spawn", "extras", "players", "seq", "catalogMax", "tags", "kingdoms", "youKey", "mods", "hosts"},
		"edit-out":     {"t", "seq", "by", "cid", "ops"},
		"tick":         {"t", "poses"},
		"join":         {"t", "id", "name", "skin", "bot", "key"},
		"left":         {"t", "id"},
		"error":        {"t", "code", "message", "min"},
		"worlds-row":   {"uuid", "name", "mustMine", "createdAt", "online", "mods"},
		"tag-set":      {"t", "rid", "id", "type", "key", "box", "visible", "label", "data", "expectRev"},
		"tag-rm":       {"t", "rid", "id"},
		"tag-ack":      {"t", "rid", "ok", "tag", "err"},
		"tags":         {"t", "tags", "last"},
		"tag":          {"t", "tag"},
		"tag-gone":     {"t", "id"},
		"kingdom":      {"t", "kingdom"},
		"kingdom-gone": {"t", "owner"},
		"deny":         {"t", "cid", "cells"},
		"mod-up":       {"t", "mod", "kind", "data", "by"},
		"mod-set":      {"t", "mod", "scope", "key", "value", "rid"},
		"mod-lose":     {"t", "rid", "owner", "cells", "note"},
		"mod":          {"t", "mod", "n", "to", "ev"},
		"mods":         {"t", "mods"},
		"mod-host":     {"t", "mod", "up"},
		"mod-reset":    {"t", "mod"},
		"mod-store":    {"t", "mod", "scope", "data"},
		"mod-ack":      {"t", "rid", "ok", "err"},
	}
	nested := map[string][]string{
		"world":   {"uuid", "name", "seed", "gen", "height", "mustMine"},
		"spawn":   {"mode", "x", "y", "z", "yaw", "pitch", "target"},
		"player":  {"id", "name", "skin", "x", "y", "z", "yaw", "pitch", "hasPos", "bot", "voice", "voiceReady", "key"},
		"online":  {"name", "skin"},
		"tag":     {"id", "type", "key", "box", "visible", "label", "tagger", "by", "rev", "created", "updated", "data"},
		"limits":  {"maxPerWorld", "maxPerTagger", "maxData", "maxBytesWorld", "maxBytesTagger"},
		"kingdom": {"owner", "name", "skin", "x", "y", "z", "box", "created"},
	}
	msgs := sampleMessages()
	for name, keys := range want {
		assertKeys(t, name, msgs[name], keys)
	}
	w := msgs["welcome"].(Welcome)
	assertKeys(t, "welcome.world", w.World, nested["world"])
	assertKeys(t, "welcome.spawn", w.Spawn, nested["spawn"])
	assertKeys(t, "welcome.players[0]", w.Players[0], nested["player"])
	assertKeys(t, "worlds-row.online[0]", msgs["worlds-row"].(WorldListing).Online[0], nested["online"])
	assertKeys(t, "welcome.tags", *w.Tags, nested["limits"])
	assertKeys(t, "tag-ack.tag", *msgs["tag-ack"].(TagAck).Tag, nested["tag"])
	assertKeys(t, "tags.tags[0]", msgs["tags"].(Tags).Tags[0], nested["tag"])
	assertKeys(t, "tag.tag", msgs["tag"].(TagMsg).Tag, nested["tag"])
	assertKeys(t, "welcome.kingdoms[0]", w.Kingdoms[0], nested["kingdom"])
	assertKeys(t, "kingdom.kingdom", msgs["kingdom"].(KingdomMsg).Kingdom, nested["kingdom"])
}

// Kingdoms spec §5: welcome.kingdoms is always an array. A nil slice would marshal as null, which the
// client reads as "an old server" (no grant, no kingdom UI), so the hub always fills it.
func TestWelcomeKingdomsIsAnArray(t *testing.T) {
	b, _ := json.Marshal(Welcome{T: TWelcome, Kingdoms: []Kingdom{}, YouKey: "noah"})
	var m map[string]json.RawMessage
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	if string(m["kingdoms"]) != "[]" || string(m["youKey"]) != `"noah"` {
		t.Fatalf("welcome kingdoms = %s, youKey = %s", m["kingdoms"], m["youKey"])
	}
}

func assertKeys(t *testing.T, name string, v any, keys []string) {
	t.Helper()
	b, _ := json.Marshal(v)
	var m map[string]json.RawMessage
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	if len(m) != len(keys) {
		t.Errorf("%s: got keys %v, want %v", name, keysOf(m), keys)
		return
	}
	for _, k := range keys {
		if _, ok := m[k]; !ok {
			t.Errorf("%s: missing key %q (got %v)", name, k, keysOf(m))
		}
	}
}

func keysOf(m map[string]json.RawMessage) []string {
	var ks []string
	for k := range m {
		ks = append(ks, k)
	}
	return ks
}

// Omitempty drops only absent optionals: by/tier/cid/target of 0 vanish, which is why player
// ids start at FirstPlayerID = 1.
func TestOmitEmpty(t *testing.T) {
	if FirstPlayerID < 1 {
		t.Fatal("player ids must start at 1 so by,omitempty never drops a real id")
	}
	b, _ := json.Marshal(Fx{T: TFx, Kind: "prime"})
	if string(b) != `{"t":"fx","kind":"prime","x":0,"y":0,"z":0}` {
		t.Fatalf("fx = %s", b)
	}
	b, _ = json.Marshal(EditOut{T: TEdit, Seq: 1, By: FirstPlayerID, Ops: []Op{}})
	if string(b) != `{"t":"edit","seq":1,"by":1,"ops":[]}` {
		t.Fatalf("edit = %s", b)
	}
}

// ops-roundtrip.json: fluid 0x80/0x8F and packed colours survive JSON both ways (the fluid bug
// in spec §4 G1 was a dropped field in transit).
func TestOpsRoundTrip(t *testing.T) {
	ops := []Op{
		{0, 0, 0, 0, 0, 0},
		{1, 64, 1, 13, 0x80, 0},
		{2, 64, 2, 13, 0x8F, 0},
		{3, 64, 3, 13, 0x83, 0},
		{4, 70, 4, 1000, 0, 0x1FFF5E0},
		{5, 70, 5, 1000, 0, 0x1000000},
		{511, 255, 511, CatalogMax, 0, 0x1FFFFFF},
	}
	msg := EditOut{T: TEdit, Seq: 9, By: 1, Cid: 5, Ops: ops}
	b, err := json.MarshalIndent(msg, "", "\t")
	if err != nil {
		t.Fatal(err)
	}
	golden(t, "ops-roundtrip.json", append(b, '\n'))
	var back EditOut
	if err := json.Unmarshal(readTestdata(t, "ops-roundtrip.json"), &back); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(back, msg) {
		t.Fatalf("round-trip: %+v", back)
	}
	if err := ValidateOps(back.Ops, 256, LegalIDs(nil)); err != nil {
		t.Fatal(err)
	}
}

func TestCloseCodes(t *testing.T) {
	got := []int{CloseReplaced, CloseSlow, CloseResync, CloseProto, CloseGenUnsupported,
		CloseUnknownWorld, CloseBadToken, CloseBadName, CloseNameTaken}
	for i, c := range got {
		if c != 4001+i {
			t.Errorf("close code %d = %d, want %d", i, c, 4001+i)
		}
	}
	if CloseModOff != 4010 {
		t.Errorf("CloseModOff = %d, want 4010", CloseModOff)
	}
	if Proto != 1 || MinProto != 1 || MaxProto != 1 {
		t.Fatalf("proto range = %d [%d, %d]", Proto, MinProto, MaxProto)
	}
}
