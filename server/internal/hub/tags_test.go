package hub

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

var ridSeq atomic.Int64

func tagHello(name, bid string, bot, tags bool) proto.Hello {
	h := hello(name, bid)
	h.Bot, h.Tags = bot, tags
	return h
}

// tagClient is one joined connection with the helpers a tag test needs.
type tagClient struct {
	s  *fakeSender
	id int
	w  *World
}

func joinTags(t *testing.T, w *World, name, bid string, bot, tags bool) *tagClient {
	t.Helper()
	s := newSender()
	r, err := w.Join(tagHello(name, bid, bot, tags), s)
	if err != nil {
		t.Fatalf("join %s: %v", name, err)
	}
	return &tagClient{s: s, id: r.ID, w: w}
}

// fbox is a wire box: TagSet.Box is raw JSON (C1), so a test can send 1.5 or a short box as well as a good one.
func fbox(v ...float64) json.RawMessage {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}

// in builds a tag-set body with a valid box that changes with n (so two tags never overlap by accident).
func in(typ string, n int) proto.TagSet {
	x := float64(10 + n)
	return proto.TagSet{Type: typ, Box: fbox(x, 64, 10, x, 66, 12)}
}

// set sends a tag-set and waits for its ack.
func (c *tagClient) set(t *testing.T, m proto.TagSet) proto.TagAck {
	t.Helper()
	m.T, m.Rid = proto.TTagSet, ridSeq.Add(1)
	c.w.Submit(CmdTagSet{ID: c.id, S: c.s, In: m})
	return c.s.waitAck(t, m.Rid)
}

func (c *tagClient) rm(t *testing.T, id int64) proto.TagAck {
	t.Helper()
	m := proto.TagRm{T: proto.TTagRm, Rid: ridSeq.Add(1), ID: id}
	c.w.Submit(CmdTagRm{ID: c.id, S: c.s, Rm: m})
	return c.s.waitAck(t, m.Rid)
}

// mustSet is set that fails the test unless the ack is ok.
func (c *tagClient) mustSet(t *testing.T, m proto.TagSet) proto.Tag {
	t.Helper()
	a := c.set(t, m)
	if !a.Ok || a.Tag == nil {
		t.Fatalf("tag-set refused: %+v", a)
	}
	return *a.Tag
}

func (f *fakeSender) acks() []proto.TagAck {
	var out []proto.TagAck
	for _, m := range f.all() {
		if !m.bin && frameType(m.data) == proto.TTagAck {
			var a proto.TagAck
			if err := json.Unmarshal(m.data, &a); err != nil {
				panic(err)
			}
			out = append(out, a)
		}
	}
	return out
}

func (f *fakeSender) waitAck(t *testing.T, rid int64) proto.TagAck {
	t.Helper()
	needle := []byte(fmt.Sprintf(`"rid":%d,`, rid))
	var got proto.TagAck
	waitFor(t, fmt.Sprintf("ack %d", rid), func() bool {
		for _, m := range f.all() {
			// A cheap filter first: a sender that holds hundreds of acks is not re-parsed on every poll.
			if m.bin || frameType(m.data) != proto.TTagAck || !bytes.Contains(m.data, needle) {
				continue
			}
			var a proto.TagAck
			mustUnmarshal(m.data, &a)
			if a.Rid == rid {
				got = a
				return true
			}
		}
		return false
	})
	return got
}

// tagEvents lists every tag, tag-gone and tag-ack frame the sender got, in order, as short strings:
// tag:<id>/r<rev>, gone:<id>, ack:<rid>:ok|<err>. The `tags` pages of a join are not listed (see
// tagEventsAll).
func (f *fakeSender) tagEvents() []string { return f.events(false) }

func (f *fakeSender) events(withPages bool) []string {
	var out []string
	for _, m := range f.all() {
		if m.bin {
			continue
		}
		switch frameType(m.data) {
		case proto.TTag:
			var x proto.TagMsg
			mustUnmarshal(m.data, &x)
			out = append(out, fmt.Sprintf("tag:%d/r%d", x.Tag.ID, x.Tag.Rev))
		case proto.TTagGone:
			var x proto.TagGone
			mustUnmarshal(m.data, &x)
			out = append(out, fmt.Sprintf("gone:%d", x.ID))
		case proto.TTagAck:
			var x proto.TagAck
			mustUnmarshal(m.data, &x)
			r := "ok"
			if !x.Ok {
				r = x.Err
			}
			out = append(out, fmt.Sprintf("ack:%d:%s", x.Rid, r))
		case proto.TTags:
			if !withPages {
				continue
			}
			var x proto.Tags
			mustUnmarshal(m.data, &x)
			l := "more"
			if x.Last {
				l = "last"
			}
			out = append(out, fmt.Sprintf("tags:%d:%s", len(x.Tags), l))
		}
	}
	return out
}

// frameType reads a server frame's type from its prefix (every server struct marshals "t" first), so
// scanning a sender that holds megabytes of pages does not parse each frame.
func frameType(b []byte) string {
	const pre = `{"t":"`
	if !bytes.HasPrefix(b, []byte(pre)) {
		return ""
	}
	rest := b[len(pre):]
	if i := bytes.IndexByte(rest, '"'); i >= 0 {
		return string(rest[:i])
	}
	return ""
}

func mustUnmarshal(b []byte, v any) {
	if err := json.Unmarshal(b, v); err != nil {
		panic(err)
	}
}

func eq(t *testing.T, what string, got, want []string) {
	t.Helper()
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("%s:\n got  %v\n want %v", what, got, want)
	}
}

// The six-byte escapes json.Marshal writes for & and < (spelled so the source holds no escape itself).
const (
	escAmp = "\\" + "u0026"
	escLt  = "\\" + "u003c"
)

func raw(s string) json.RawMessage { return json.RawMessage(s) }

// A bot that opted in creates a tag: the ack carries the stored tag, and the tagger's own `tag` frame
// is queued BEFORE its ack (so an SDK that resolves on the ack already holds the tag).
// Red on: ackTo called before the broadcast in tagSet (the order assertion fails); an id or rev that
// is not server-assigned; tagger/by taken from the message instead of the sender.
func TestTagCreateAckOrder(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	bot := joinTags(t, w, "Robo", "r", true, true)
	m := in("road", 0)
	m.Visible, m.Label, m.Key, m.Data = true, "Main St", "town/1/road", raw(`{"dir":"n"}`)
	tag := bot.mustSet(t, m)
	if tag.ID <= 0 || tag.Rev != 1 || tag.Tagger != "robo" || tag.By != "Robo" || tag.Created == 0 || tag.Created != tag.Updated {
		t.Fatalf("stored tag = %+v", tag)
	}
	if tag.Box != [6]int32{10, 64, 10, 10, 66, 12} || !tag.Visible || tag.Label != "Main St" || string(tag.Data) != `{"dir":"n"}` {
		t.Fatalf("stored tag fields = %+v", tag)
	}
	eq(t, "tagger's frames", bot.s.tagEvents(), []string{
		fmt.Sprintf("tag:%d/r1", tag.ID), fmt.Sprintf("ack:%d:ok", ridSeq.Load()),
	})
	// An omitted data is {} (never null), an omitted visible is false.
	bare := bot.mustSet(t, in("road", 1))
	if string(bare.Data) != `{}` || bare.Visible || bare.Label != "" || bare.Key != "" {
		t.Fatalf("bare tag = %+v", bare)
	}
}

// Only a bot that opted in writes. A human that opted in is denied; a bot that did not opt in gets no
// frame at all and nothing is stored (a positive control from the same world stores).
// Red on: dropping the `!p.Bot` check (the human is acked ok); dropping the `!p.Tags` check (the
// non-opted bot is acked and its tag stored).
func TestTagWriteGate(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	human := joinTags(t, w, "Mia", "m", false, true)
	plain := joinTags(t, w, "Plain", "p", true, false)
	ctl := joinTags(t, w, "Ctl", "c", true, true)
	if a := human.set(t, in("road", 0)); a.Ok || a.Err != "denied" {
		t.Fatalf("human tag-set ack = %+v, want denied", a)
	}
	if a := human.rm(t, 1); a.Ok || a.Err != "denied" {
		t.Fatalf("human tag-rm ack = %+v, want denied", a)
	}
	plain.w.Submit(CmdTagSet{ID: plain.id, S: plain.s, In: proto.TagSet{T: proto.TTagSet, Rid: 900, Type: "road", Box: fbox(1, 1, 1, 1, 1, 1)}})
	plain.w.Submit(CmdTagRm{ID: plain.id, S: plain.s, Rm: proto.TagRm{T: proto.TTagRm, Rid: 901, ID: 1}})
	tag := ctl.mustSet(t, in("road", 5)) // a round trip: the two commands above have been handled
	if ev := plain.s.tagEvents(); len(ev) != 0 {
		t.Fatalf("a bot that did not opt in got tag frames: %v", ev)
	}
	if got := ctl.set(t, proto.TagSet{ID: tag.ID, Type: "road", Box: fbox(15, 64, 10, 15, 66, 12)}); !got.Ok {
		t.Fatalf("positive control: %+v", got)
	}
	if l := w.tagList(); len(l) != 1 || l[0].ID != tag.ID {
		t.Fatalf("world holds %+v after the gate test, want only the control's tag %d", l, tag.ID)
	}
}

// Every error code the hub produces, through the real validator and the hub's own checks.
// Red on: a branch that returns the wrong code or none (the table names the code each row must get);
// a float box accepted (bad-box row); a box element that is not a number, or a null one, accepted (the
// string and null rows); data that is not valid UTF-8 accepted (the utf8 row: C1's compactTagData is the
// check, this row pins that the hub reaches it).
func TestTagErrorCodes(t *testing.T) {
	w := newTestWorld(t, nil, nil, withTagLimits(proto.TagLimits{MaxPerWorld: 3, MaxPerTagger: 2, MaxData: 4096, MaxBytesWorld: 1 << 20, MaxBytesTagger: 1 << 20}))
	a := joinTags(t, w, "Ann", "a", true, true)
	b := joinTags(t, w, "Bob", "b", true, true)
	mine := a.mustSet(t, in("road", 0))
	mk := func(f func(m *proto.TagSet)) proto.TagSet { m := in("road", 1); f(&m); return m }
	cases := []struct {
		name string
		by   *tagClient
		in   proto.TagSet
		err  string
	}{
		{"float box", a, mk(func(m *proto.TagSet) { m.Box = fbox(1.5, 64, 10, 11, 66, 12) }), "bad-box"},
		{"box too short", a, mk(func(m *proto.TagSet) { m.Box = fbox(11, 64, 10, 11, 66) }), "bad-box"},
		{"y above the world", a, mk(func(m *proto.TagSet) { m.Box = fbox(11, 64, 10, 11, 256, 12) }), "bad-box"},
		{"box of strings", a, mk(func(m *proto.TagSet) { m.Box = raw(`["a",64,10,11,66,12]`) }), "bad-box"},
		{"box with a null element", a, mk(func(m *proto.TagSet) { m.Box = raw(`[11,null,10,11,66,12]`) }), "bad-box"},
		{"box is not an array", a, mk(func(m *proto.TagSet) { m.Box = raw(`{"x":1}`) }), "bad-box"},
		{"no box at all", a, mk(func(m *proto.TagSet) { m.Box = nil }), "bad-box"},
		{"bad type", a, mk(func(m *proto.TagSet) { m.Type = "Road!" }), "bad-type"},
		{"bad key", a, mk(func(m *proto.TagSet) { m.Key = "a b" }), "bad-key"},
		{"bad label", a, mk(func(m *proto.TagSet) { m.Label = "x<y" }), "bad-label"},
		{"data not an object", a, mk(func(m *proto.TagSet) { m.Data = raw(`[1]`) }), "bad-data"},
		{"data null", a, mk(func(m *proto.TagSet) { m.Data = raw(`null`) }), "bad-data"},
		{"data with invalid UTF-8", a, mk(func(m *proto.TagSet) { m.Data = raw("{\"a\":\"x\xff\xfey\"}") }), "bad-data"},
		{"data too big", a, mk(func(m *proto.TagSet) { m.Data = raw(`{"x":"` + strings.Repeat("y", 4100) + `"}`) }), "too-big"},
		{"no such id", a, mk(func(m *proto.TagSet) { m.ID = 99999 }), "no-such-tag"},
		{"someone else's id", b, mk(func(m *proto.TagSet) { m.ID = mine.ID }), "not-yours"},
		{"stale", a, mk(func(m *proto.TagSet) { m.ID, m.ExpectRev = mine.ID, 7 }), "stale"},
		{"expectRev on a create", a, mk(func(m *proto.TagSet) { m.ExpectRev = 1 }), "stale"},
	}
	for _, c := range cases {
		if got := c.by.set(t, c.in); got.Ok || got.Err != c.err || got.Tag != nil {
			t.Errorf("%s: ack = %+v, want %s", c.name, got, c.err)
		}
	}
	// bad-msg is the connection's verdict on an undecodable body; the world still answers the rid.
	w.Submit(CmdTagSet{ID: a.id, S: a.s, In: proto.TagSet{Rid: 777}, Err: "bad-msg"})
	if got := a.s.waitAck(t, 777); got.Ok || got.Err != "bad-msg" {
		t.Errorf("bad-msg: ack = %+v", got)
	}
	w.Submit(CmdTagRm{ID: a.id, S: a.s, Rm: proto.TagRm{Rid: 778}, Err: "bad-msg"})
	if got := a.s.waitAck(t, 778); got.Ok || got.Err != "bad-msg" {
		t.Errorf("bad-msg on rm: ack = %+v", got)
	}
	// tag-rm codes.
	if got := b.rm(t, mine.ID); got.Ok || got.Err != "not-yours" {
		t.Errorf("rm of someone else's tag: %+v", got)
	}
	if got := a.rm(t, 99999); got.Ok || got.Err != "no-such-tag" {
		t.Errorf("rm of a missing tag: %+v", got)
	}
	// A rejection never kicked anyone, and nothing was stored beyond `mine`.
	if len(a.s.kicked())+len(b.s.kicked()) != 0 {
		t.Fatalf("a refusal kicked a connection")
	}
	if l := w.tagList(); len(l) != 1 || l[0].ID != mine.ID {
		t.Fatalf("refusals changed the world: %+v", l)
	}
}

// `full` for each of the four caps, an update inside the existing budget at a full cap, a growing
// update past the byte cap, and room freed by a removal.
// Red on: removing any one of the four conditions in the create branch (its row fails); applying the
// create check to a replace (the "update at cap" assertions fail); not subtracting on removal (the
// last assertion fails).
func TestTagCaps(t *testing.T) {
	data := func(n int) json.RawMessage { return raw(`{"p":"` + strings.Repeat("x", n-8) + `"}`) } // exactly n bytes
	newW := func(l proto.TagLimits) *World { return newTestWorld(t, nil, nil, withTagLimits(l)) }
	big := proto.TagLimits{MaxPerWorld: 1000, MaxPerTagger: 1000, MaxData: 4096, MaxBytesWorld: 1 << 20, MaxBytesTagger: 1 << 20}

	t.Run("per world count", func(t *testing.T) {
		l := big
		l.MaxPerWorld = 2
		w := newW(l)
		a, b := joinTags(t, w, "Ann", "a", true, true), joinTags(t, w, "Bob", "b", true, true)
		a.mustSet(t, in("road", 0))
		b.mustSet(t, in("road", 1))
		if got := a.set(t, in("road", 2)); got.Err != "full" {
			t.Fatalf("third tag: %+v, want full", got)
		}
	})
	t.Run("per tagger count", func(t *testing.T) {
		l := big
		l.MaxPerTagger = 2
		w := newW(l)
		a, b := joinTags(t, w, "Ann", "a", true, true), joinTags(t, w, "Bob", "b", true, true)
		first := a.mustSet(t, in("road", 0))
		a.mustSet(t, in("road", 1))
		if got := a.set(t, in("road", 2)); got.Err != "full" {
			t.Fatalf("Ann's third tag: %+v, want full", got)
		}
		b.mustSet(t, in("road", 3)) // another tagger is unaffected
		// A replace at the cap is not a create.
		up := in("road", 0)
		up.ID, up.Label = first.ID, "renamed"
		if got := a.set(t, up); !got.Ok {
			t.Fatalf("update at the count cap: %+v", got)
		}
	})
	t.Run("per world bytes", func(t *testing.T) {
		l := big
		l.MaxBytesWorld = 100
		w := newW(l)
		a, b := joinTags(t, w, "Ann", "a", true, true), joinTags(t, w, "Bob", "b", true, true)
		m := in("road", 0)
		m.Data = data(60)
		a.mustSet(t, m)
		m2 := in("road", 1)
		m2.Data = data(60)
		if got := b.set(t, m2); got.Err != "full" {
			t.Fatalf("60+60 > 100 bytes: %+v, want full", got)
		}
		m2.Data = data(40)
		b.mustSet(t, m2) // exactly 100: the cap is inclusive
	})
	t.Run("per tagger bytes and growth", func(t *testing.T) {
		l := big
		l.MaxBytesTagger = 100
		w := newW(l)
		a, b := joinTags(t, w, "Ann", "a", true, true), joinTags(t, w, "Bob", "b", true, true)
		m := in("road", 0)
		m.Data = data(60)
		first := a.mustSet(t, m)
		m2 := in("road", 1)
		m2.Data = data(60)
		if got := a.set(t, m2); got.Err != "full" {
			t.Fatalf("Ann's second 60 bytes: %+v, want full", got)
		}
		b.mustSet(t, m2) // Bob has his own budget
		grow := in("road", 0)
		grow.ID, grow.Data = first.ID, data(101)
		if got := a.set(t, grow); got.Err != "full" {
			t.Fatalf("growing past the tagger budget: %+v, want full", got)
		}
		shrink := in("road", 0)
		shrink.ID, shrink.Data = first.ID, data(20)
		if got := a.set(t, shrink); !got.Ok {
			t.Fatalf("shrinking: %+v", got)
		}
		fit := in("road", 0)
		fit.ID, fit.Data = first.ID, data(100)
		if got := a.set(t, fit); !got.Ok {
			t.Fatalf("growing to exactly the budget: %+v", got)
		}
		// Removal frees the room.
		if got := a.rm(t, first.ID); !got.Ok {
			t.Fatal(got)
		}
		m3 := in("road", 4)
		m3.Data = data(100)
		a.mustSet(t, m3)
	})
	t.Run("removal frees count and both byte budgets while the tagger keeps another tag", func(t *testing.T) {
		l := big
		l.MaxPerTagger, l.MaxBytesTagger, l.MaxBytesWorld = 2, 100, 100
		w := newW(l)
		a := joinTags(t, w, "Ann", "a", true, true)
		m := in("road", 0)
		m.Data = data(50)
		first := a.mustSet(t, m)
		m2 := in("road", 1)
		m2.Data = data(50)
		a.mustSet(t, m2)
		m3 := in("road", 2)
		m3.Data = data(50)
		if got := a.set(t, m3); got.Err != "full" {
			t.Fatalf("at every cap: %+v, want full", got)
		}
		if got := a.rm(t, first.ID); !got.Ok {
			t.Fatal(got)
		}
		a.mustSet(t, m3) // Ann still holds m2, so her counters were kept and must have been reduced
	})
}

// A tag-set with a key the sender already has replaces that tag (so a retry after a lost ack, or a
// restarted producer, never duplicates); an identical retry changes and broadcasts nothing; another
// tagger's same key is a different tag.
// Red on: dropping the key lookup (the second set creates a second tag: ids differ, two pages entries);
// sameTag always false (the retry bumps rev to 2 and the observer gets a second `tag`).
func TestTagKeyIdempotentRetry(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	a, b := joinTags(t, w, "Ann", "a", true, true), joinTags(t, w, "Bob", "b", true, true)
	watch := joinTags(t, w, "Watch", "w", false, true)
	m := in("door", 0)
	m.Key, m.Visible, m.Data = "town/1/door", true, raw(`{"facing":"n"}`)
	first := a.mustSet(t, m)
	retry := a.mustSet(t, m) // the ack was lost; the producer sends the same thing again
	if retry.ID != first.ID || retry.Rev != 1 || retry.Updated != first.Updated {
		t.Fatalf("identical retry: %+v vs first %+v", retry, first)
	}
	eq(t, "observer saw one tag", watch.s.tagEvents(), []string{fmt.Sprintf("tag:%d/r1", first.ID)})

	m.Label = "Front"
	changed := a.mustSet(t, m)
	if changed.ID != first.ID || changed.Rev != 2 || changed.Created != first.Created || changed.Label != "Front" {
		t.Fatalf("changed retry: %+v", changed)
	}
	other := b.mustSet(t, m)
	if other.ID == first.ID || other.Tagger != "bob" || other.Rev != 1 {
		t.Fatalf("Bob's tag with Ann's key: %+v", other)
	}
	if l := w.tagList(); len(l) != 2 {
		t.Fatalf("world holds %+v, want exactly 2 tags", l)
	}
}

// Resending the same key with exactly ONE field changed is a real replace: rev 2, a `tag` frame to a
// watching bot (and `tag-gone` to a human when visible goes true to false), and the row in the next flush.
// Red on: dropping any one field from sameTag (that edit is skipped as a no-op: no rev bump, no frame,
// no flush; a bot that only hides or shows a tag is never heard).
func TestTagReplaceEachFieldAlone(t *testing.T) {
	for _, c := range []struct {
		field  string
		change func(m *proto.TagSet)
		human  string // what the human watcher must see: "tag" or "gone"
	}{
		{"type", func(m *proto.TagSet) { m.Type = "wall" }, "tag"},
		{"box", func(m *proto.TagSet) { m.Box = fbox(11, 64, 10, 11, 66, 12) }, "tag"},
		{"visible", func(m *proto.TagSet) { m.Visible = false }, "gone"},
		{"label", func(m *proto.TagSet) { m.Label = "M" }, "tag"},
		{"data", func(m *proto.TagSet) { m.Data = raw(`{"a":2}`) }, "tag"},
	} {
		t.Run(c.field, func(t *testing.T) {
			flushCh := make(chan store.FlushBatch, 16)
			w := newTestWorld(t, nil, flushCh, withoutTickers())
			a := joinTags(t, w, "Ann", "a", true, true)
			bot := joinTags(t, w, "Bot", "b", true, true)
			human := joinTags(t, w, "Human", "h", false, true)
			m := in("road", 0)
			m.Key, m.Visible, m.Label, m.Data = "k", true, "L", raw(`{"a":1}`)
			first := a.mustSet(t, m)
			if b, ok := flushBatch(t, w, flushCh); !ok || len(b.Tags) != 1 {
				t.Fatalf("create flush = %+v, ok %v", b, ok)
			}
			bMark, hMark := len(bot.s.tagEvents()), len(human.s.tagEvents())
			c.change(&m)
			got := a.mustSet(t, m)
			if got.ID != first.ID || got.Rev != 2 {
				t.Fatalf("changing only %s: %+v, want id %d rev 2", c.field, got, first.ID)
			}
			eq(t, "bot", bot.s.tagEvents()[bMark:], []string{fmt.Sprintf("tag:%d/r2", first.ID)})
			want := fmt.Sprintf("tag:%d/r2", first.ID)
			if c.human == "gone" {
				want = fmt.Sprintf("gone:%d", first.ID)
			}
			eq(t, "human", human.s.tagEvents()[hMark:], []string{want})
			if b, ok := flushBatch(t, w, flushCh); !ok || len(b.Tags) != 1 || b.Tags[0].Rev != 2 {
				t.Fatalf("flush after changing only %s = %+v, ok %v", c.field, b, ok)
			}
		})
	}
}

// An id-replace is total (omitted visible is false, omitted data is {}), takes expectRev, and refuses a
// key another of the tagger's tags holds.
// Red on: ignoring expectRev (the stale row's tag changes); a partial merge instead of a total replace
// (the label survives); no byKey collision check (the last assertion gets ok).
func TestTagReplaceRules(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	a := joinTags(t, w, "Ann", "a", true, true)
	m := in("road", 0)
	m.Key, m.Visible, m.Label, m.Data = "k1", true, "Old", raw(`{"a":1}`)
	t1 := a.mustSet(t, m)
	m2 := in("road", 1)
	m2.Key = "k2"
	t2 := a.mustSet(t, m2)

	rep := in("road", 0)
	rep.ID, rep.ExpectRev, rep.Key = t1.ID, 1, "k1"
	got := a.mustSet(t, rep)
	if got.Rev != 2 || got.Visible || got.Label != "" || string(got.Data) != `{}` {
		t.Fatalf("total replace left %+v", got)
	}
	rep.ExpectRev = 1 // now stale
	rep.Label = "again"
	if s := a.set(t, rep); s.Err != "stale" {
		t.Fatalf("stale replace: %+v", s)
	}
	rep.ExpectRev = 2
	if s := a.set(t, rep); !s.Ok || s.Tag.Rev != 3 {
		t.Fatalf("fresh expectRev: %+v", s)
	}
	steal := in("road", 1)
	steal.ID, steal.Key = t2.ID, "k1"
	if s := a.set(t, steal); s.Err != "bad-key" {
		t.Fatalf("taking another tag's key: %+v, want bad-key", s)
	}
	move := in("road", 1)
	move.ID, move.Key = t2.ID, "k3"
	if s := a.set(t, move); !s.Ok {
		t.Fatalf("moving to a free key: %+v", s)
	}
	reuse := in("road", 7)
	reuse.Key = "k2" // k2 was freed by the move: a create with it makes a NEW tag
	if s := a.set(t, reuse); !s.Ok || s.Tag.ID == t2.ID || s.Tag.Rev != 1 {
		t.Fatalf("a freed key: %+v", s)
	}
}

// Only the tagger removes or edits; a bot that reconnects (takeover) or rejoins under its name keeps its
// tags; removal broadcasts tag-gone and frees the key.
// Red on: comparing Tagger to the display name instead of NameKey, or dropping the owner check.
func TestTagOwnershipAndReconnect(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	a, b := joinTags(t, w, "Ann", "a", true, true), joinTags(t, w, "Bob", "b", true, true)
	m := in("road", 0)
	m.Key = "k"
	mine := a.mustSet(t, m)
	steal := in("road", 0)
	steal.ID = mine.ID
	if g := b.set(t, steal); g.Err != "not-yours" {
		t.Fatalf("Bob editing Ann's tag: %+v", g)
	}
	if g := b.rm(t, mine.ID); g.Err != "not-yours" {
		t.Fatalf("Bob removing Ann's tag: %+v", g)
	}
	// Ann reconnects (same bid: a takeover) and still owns it.
	a2s := newSender()
	if _, err := w.Join(tagHello("ann", "a", true, true), a2s); err != nil {
		t.Fatal(err)
	}
	a2 := &tagClient{s: a2s, id: a.id, w: w}
	up := in("road", 0)
	up.ID, up.Label = mine.ID, "mine"
	if g := a2.set(t, up); !g.Ok || g.Tag.Rev != 2 {
		t.Fatalf("Ann's edit after the takeover: %+v", g)
	}
	// ... and after leaving and rejoining under a new connection id.
	w.Submit(CmdLeave{ID: a2.id, S: a2.s})
	a3 := joinTags(t, w, "ANN", "a", true, true)
	if g := a3.rm(t, mine.ID); !g.Ok {
		t.Fatalf("Ann's removal after a rejoin: %+v", g)
	}
	if n := b.s.count(proto.TTagGone); n != 1 {
		t.Fatalf("Bob saw %d tag-gone, want 1", n)
	}
	if g := a3.set(t, m); !g.Ok || g.Tag.ID == mine.ID {
		t.Fatalf("the removed key's create made %+v, want a new tag", g)
	}
}

// Frames are encoded with HTML escaping off: a label with & and a data with < > & stay literal in the
// tag frame and the ack.
// Red on: proto.Marshal with HTML escaping switched back on (the tag frame and the ack carry the six-byte
// escapes for & and <); an index that encodes a tag with json.Marshal instead of proto.Marshal.
func TestTagFramesNotHTMLEscaped(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	a := joinTags(t, w, "Ann", "a", true, true)
	m := in("road", 0)
	m.Visible, m.Label, m.Data = true, "A & B", raw(`{"s":"<b>&</b>"}`)
	a.mustSet(t, m)
	var checked int
	for _, f := range a.s.all() {
		switch frameType(f.data) {
		case proto.TTag, proto.TTagAck:
			if bytes.Contains(f.data, []byte(escAmp)) || bytes.Contains(f.data, []byte(escLt)) {
				t.Fatalf("escaped %s frame: %s", frameType(f.data), f.data)
			}
			if !bytes.Contains(f.data, []byte(`"label":"A & B"`)) || !bytes.Contains(f.data, []byte(`"s":"<b>&</b>"`)) {
				t.Fatalf("%s frame lacks the literal label or data: %s", frameType(f.data), f.data)
			}
			checked++
		}
	}
	if checked != 2 {
		t.Fatalf("checked %d frames, want the tag and the ack", checked)
	}
}

// The `tag` frame a watcher receives (the tag's cached bytes in frameTag) is byte-for-byte what marshalling the
// message gives, for a tag with HTML characters and one with an empty data, and the same again after a replace.
// Red on: frameTag with a different head or tail; an index that caches something other than proto.Marshal(t).
func TestTagFrameMatchesMarshal(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	a := joinTags(t, w, "Ann", "a", true, true)
	watch := joinTags(t, w, "Watch", "w", false, true)
	m := in("road", 0)
	m.Visible, m.Label, m.Key, m.Data = true, "A & B", "k", raw(`{"s":"<b>&</b>"}`)
	first := a.mustSet(t, m)
	m.Label, m.Data = "C & D", raw(`{"s":"<i>&</i>"}`)
	second := a.mustSet(t, m)
	bare := in("road", 1)
	bare.Visible = true
	third := a.mustSet(t, bare)
	var frames [][]byte
	for _, f := range watch.s.all() {
		if !f.bin && frameType(f.data) == proto.TTag {
			frames = append(frames, f.data)
		}
	}
	if len(frames) != 3 {
		t.Fatalf("watcher got %d tag frames, want 3", len(frames))
	}
	for i, tg := range []proto.Tag{first, second, third} {
		want, err := proto.Marshal(proto.TagMsg{T: proto.TTag, Tag: tg})
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(frames[i], want) {
			t.Fatalf("frame %d = %s\nwant     %s", i, frames[i], want)
		}
	}
}

// A client whose queue is full is dropped 4002 by a tag broadcast, like an edit broadcast.
// Red on: broadcastIf ignoring a failed Send.
func TestTagBroadcastDropsSlowClient(t *testing.T) {
	w := newTestWorld(t, nil, nil, withoutTickers()) // no tick may do the dropping instead
	a := joinTags(t, w, "Ann", "a", true, true)
	slow := joinTags(t, w, "Slow", "s", false, true)
	slow.s.full.Store(true)
	m := in("road", 0)
	m.Visible = true
	a.mustSet(t, m)
	waitFor(t, "the slow client's kick", func() bool { return len(slow.s.kicked()) == 1 })
	if k := slow.s.kicked(); k[0] != proto.CloseSlow {
		t.Fatalf("kicked with %v, want 4002", k)
	}
}
