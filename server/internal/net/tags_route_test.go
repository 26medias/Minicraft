package net

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"

	"minicraft/server/internal/proto"
)

// tagJoin joins cl with the bot and tags flags set.
func (cl *client) tagJoin(world, name, bid string, bot, tags bool) proto.Welcome {
	cl.t.Helper()
	h := hello(world, name, bid)
	h.Bot, h.Tags = bot, tags
	return cl.join(h)
}

// ack waits for the tag-ack with this rid.
func (cl *client) ack(rid int64) proto.TagAck {
	cl.t.Helper()
	needle := []byte(fmt.Sprintf(`"rid":%d,`, rid))
	m := cl.until(proto.TTagAck, 5*time.Second, func(m msg) bool { return bytes.Contains(m.data, needle) })
	var a proto.TagAck
	if err := json.Unmarshal(m.data, &a); err != nil {
		cl.t.Fatal(err)
	}
	return a
}

// untilEcho collects every frame up to and including the echo of this edit cid: the frames queued before
// it, in order (the edit shares the world's inbox with the tag requests sent before it).
func (cl *client) untilEcho(cid int64) []msg {
	cl.t.Helper()
	needle := []byte(fmt.Sprintf(`"cid":%d,`, cid))
	var out []msg
	deadline := time.After(10 * time.Second)
	for {
		select {
		case m := <-cl.msgs:
			out = append(out, m)
			if m.t == proto.TEdit && bytes.Contains(m.data, needle) {
				return out
			}
		case <-cl.done:
			cl.t.Fatalf("connection ended before the echo of edit %d: %v", cid, cl.err)
		case <-deadline:
			cl.t.Fatalf("no echo of edit %d", cid)
		}
	}
}

// The six-byte escapes json.Marshal writes for & and < (spelled so the source holds no escape itself).
const (
	escAmp = "\\" + "u0026"
	escLt  = "\\" + "u003c"
)

func tagTypes(ms []msg) []string {
	var out []string
	for _, m := range ms {
		switch m.t {
		case proto.TTag, proto.TTagGone, proto.TTags, proto.TTagAck:
			out = append(out, m.t)
		}
	}
	return out
}

func tagBody(rid int, key string, box string, extra string) string {
	return fmt.Sprintf(`{"t":"tag-set","rid":%d,"type":"road","key":%q,"box":%s%s}`, rid, key, box, extra)
}

// Every tag request is answered, whatever is wrong with it: the route uses C1's decoders, which keep the rid
// the frame had and the box raw, so any malformed box (a float, a string, a null element) is a bad-box ack and
// a body of the wrong JSON shape is a bad-msg ack with the rid echoed when positive, else 0. A tag-rm needs a
// positive id. A frame that is not JSON at all is dropped as before (no ack, the connection lives on).
// Red on: a route that decodes into proto.TagSet itself and returns on error (the bad-msg rows time out); a
// box decoded into numbers (the string row becomes bad-msg, the null row is accepted as 0); C1's decoder
// accepting a missing rid (the missing-rid rows are acked ok); a tag-rm decoded without C1's check (the no-id
// rows get no-such-tag); a non-opted client that is answered (the silence check at the end sees a tag-ack).
// A route that does not clamp a negative rid is NOT caught here: C1's decoders clamp it first, so the clamp in
// echoRid never fires on a decoded frame. The oversize frames skip the decoder, so that mutant is carried by
// the "oversize negative rid" row of TestTagRouteOversizeFrame.
func TestTagRouteAnswersEveryRequest(t *testing.T) {
	h := newHarness(t)
	w := h.world("tags")
	bot := h.dial()
	bot.tagJoin(w.UUID, "Robo", "r", true, true)
	human := h.dial()
	human.tagJoin(w.UUID, "Mia", "m", false, true)

	good := `[10,64,10,12,66,12]`
	bot.sendRaw([]byte(tagBody(1, "k", good, `,"visible":true,"label":"Main St","data":{"a":1}`)))
	a := bot.ack(1)
	if !a.Ok || a.Tag == nil || a.Tag.ID <= 0 || a.Tag.Tagger != "robo" {
		t.Fatalf("good tag-set ack = %+v", a)
	}
	for _, c := range []struct {
		name string
		body string
		rid  int64
		err  string
	}{
		{"float box", tagBody(2, "f", `[1.5,64,10,12,66,12]`, ``), 2, "bad-box"},
		{"box of strings", tagBody(3, "s", `["a",1,1,1,1,1]`, ``), 3, "bad-box"},
		{"box with a null element", tagBody(13, "n", `[1,null,1,1,1,1]`, ``), 13, "bad-box"},
		{"box that is not an array", tagBody(15, "o", `{"x":1}`, ``), 15, "bad-box"},
		{"label is a number", tagBody(4, "l", good, `,"label":5`), 4, "bad-msg"},
		{"missing rid", `{"t":"tag-set","type":"road","box":[1,1,1,1,1,1]}`, 0, "bad-msg"},
		{"rid of the wrong type", `{"t":"tag-set","rid":"x","type":"road","box":[1,1,1,1,1,1]}`, 0, "bad-msg"},
		{"negative rid", `{"t":"tag-set","rid":-3,"type":"road","box":[1,1,1,1,1,1]}`, 0, "bad-msg"},
		{"unknown type string", tagBody(6, "t", good, `,"type":"Bad Type"`), 6, "bad-type"},
		{"rm of a missing id", `{"t":"tag-rm","rid":7,"id":424242}`, 7, "no-such-tag"},
		{"rm without a rid", `{"t":"tag-rm","id":1}`, 0, "bad-msg"},
		{"rm with a string id", `{"t":"tag-rm","rid":8,"id":"x"}`, 8, "bad-msg"},
		{"rm without an id", `{"t":"tag-rm","rid":11}`, 11, "bad-msg"},
		{"rm with id 0", `{"t":"tag-rm","rid":12,"id":0}`, 12, "bad-msg"},
		{"rm with a negative id", `{"t":"tag-rm","rid":14,"id":-5}`, 14, "bad-msg"},
		{"rm with a negative rid", `{"t":"tag-rm","rid":-4,"id":1}`, 0, "bad-msg"},
	} {
		bot.sendRaw([]byte(c.body))
		if got := bot.ack(c.rid); got.Ok || got.Err != c.err {
			t.Errorf("%s: ack = %+v, want %s", c.name, got, c.err)
		}
	}
	// Not JSON: dropped like any unparseable frame, the connection stays usable.
	bot.sendRaw([]byte(`{"t":"tag-set", nope`))
	bot.sendRaw([]byte(tagBody(9, "after", good, ``)))
	if got := bot.ack(9); !got.Ok {
		t.Fatalf("a request after a non-JSON frame: %+v", got)
	}
	// A human that opted in is denied; nothing it sent was stored.
	human.sendRaw([]byte(tagBody(1, "h", good, ``)))
	if got := human.ack(1); got.Ok || got.Err != "denied" {
		t.Fatalf("human tag-set ack = %+v, want denied", got)
	}
	// Removal over the wire.
	bot.sendRaw([]byte(fmt.Sprintf(`{"t":"tag-rm","rid":10,"id":%d}`, a.Tag.ID)))
	if got := bot.ack(10); !got.Ok {
		t.Fatalf("tag-rm: %+v", got)
	}
	// A client that did not opt in (an old bot) is never answered, whatever it sends: a malformed frame, a
	// negative-rid frame and a valid one get no tag-ack, no tag frame of any kind. The edit sent last is
	// handled after them (one inbox), so its echo closes the window.
	quiet := h.dial()
	quiet.tagJoin(w.UUID, "Old", "o", true, false)
	quiet.sendRaw([]byte(`{"t":"tag-set","rid":5,"type":"road","box":"nope"}`))
	quiet.sendRaw([]byte(`{"t":"tag-set","rid":-3,"type":"road","box":[1,1,1,1,1,1]}`))
	quiet.sendRaw([]byte(`{"t":"tag-rm","rid":6}`))
	quiet.sendRaw([]byte(tagBody(7, "q", good, `,"visible":true`)))
	quiet.send(proto.Edit{T: proto.TEdit, Cid: 1, Ops: editOps(1, 1)})
	if g := tagTypes(quiet.untilEcho(1)); len(g) != 0 {
		t.Fatalf("a client that did not opt in was sent %v, want nothing", g)
	}
}

// A bot's tag-set whose `data` holds invalid UTF-8 (a raw 0xff inside a string, which json.Valid accepts) is
// refused `bad-data` over a real socket: nothing is stored, nothing is relayed to the opted-in human (a text
// frame carrying it makes a browser close the socket, 1007, so every site client joining that world would be
// dropped), and a client that joins afterwards pages no such tag. A valid tag from the same bot, with non-ASCII
// text, is the positive control: acked, relayed and paged.
// Red on: C1's utf8.Valid check removed from compactTagData (the ack is ok, the human is sent the frame, the late
// joiner's page holds the bad bytes).
func TestTagInvalidUTF8Data(t *testing.T) {
	h := newHarness(t)
	w := h.world("utf8")
	bot := h.dial()
	bot.tagJoin(w.UUID, "Robo", "r", true, true)
	human := h.dial()
	human.tagJoin(w.UUID, "Mia", "m", false, true)

	bot.sendRaw([]byte(`{"t":"tag-set","rid":1,"type":"road","visible":true,"box":[1,1,1,1,1,1],"data":{"a":"x` + "\xff\xfe" + `y"}}`))
	if got := bot.ack(1); got.Ok || got.Err != "bad-data" || got.Tag != nil {
		t.Fatalf("tag-set with invalid UTF-8 in data: ack = %+v, want bad-data", got)
	}
	bot.sendRaw([]byte(tagBody(2, "ok", `[2,1,1,2,1,1]`, `,"visible":true,"data":{"a":"é"}`)))
	ok := bot.ack(2)
	if !ok.Ok || ok.Tag == nil {
		t.Fatalf("the control tag-set: %+v", ok)
	}
	bot.send(proto.Edit{T: proto.TEdit, Cid: 1, Ops: editOps(1, 1)})
	ms := human.untilEcho(1)
	for _, m := range ms {
		if bytes.IndexByte(m.data, 0xff) >= 0 {
			t.Fatalf("a %s frame relayed to the human holds the invalid byte: %q", m.t, m.data)
		}
	}
	if g := fmt.Sprint(tagTypes(ms)); g != "[tags tag]" {
		t.Fatalf("the human got %s, want [tags tag] (the empty page, then only the control tag)", g)
	}
	late := h.dial()
	late.tagJoin(w.UUID, "Late", "l", true, true)
	late.send(proto.Edit{T: proto.TEdit, Cid: 2, Ops: editOps(1, 1)})
	var pg proto.Tags
	for _, m := range late.untilEcho(2) {
		if bytes.IndexByte(m.data, 0xff) >= 0 {
			t.Fatalf("a %s frame to the late joiner holds the invalid byte: %q", m.t, m.data)
		}
		if m.t == proto.TTags {
			_ = json.Unmarshal(m.data, &pg)
		}
	}
	if len(pg.Tags) != 1 || pg.Tags[0].ID != ok.Tag.ID || string(pg.Tags[0].Data) != `{"a":"é"}` {
		t.Fatalf("the late joiner's page = %+v, want only the control tag %d", pg, ok.Tag.ID)
	}
}

// padded returns a tag-set frame of exactly n bytes with an invalid type (the validator would say bad-type) and
// the given rid, padded by an ignored field.
func padded(rid, n int) string {
	head := fmt.Sprintf(`{"t":"tag-set","rid":%d,"type":"Bad Type","box":[1,1,1,1,1,1],"pad":"`, rid)
	return head + strings.Repeat("z", n-len(head)-len(`"}`)) + `"}`
}

// paddedRm is padded for a tag-rm: a frame of exactly n bytes for a tag that does not exist (id 1), padded by an
// ignored field.
func paddedRm(rid, n int) string {
	head := fmt.Sprintf(`{"t":"tag-rm","rid":%d,"id":1,"pad":"`, rid)
	return head + strings.Repeat("z", n-len(head)-len(`"}`)) + `"}`
}

// A tag-set frame over maxTagFrame is answered too-big by the connection and never reaches the validator; the
// rid is still acked. How the test tells the connection's answer from the validator's: the body has an invalid
// type, which only the validator would call (bad-type), so too-big can only be the size check. The frame of
// exactly maxTagFrame bytes still goes to the validator, a pretty-printed legal frame of 12 KiB is stored, a
// human that opted in is still denied and a tag-rm over the limit is bad-msg with its rid.
// The "oversize negative rid" row is the only one that reaches echoRid's clamp (the decoded frames are clamped
// by C1's decoders first); a client that did not opt in is never answered, oversize or not.
// Red on: the size check removed from tagSetOf (the oversize rows get bad-type); `>` made `>=` (the exact-size
// row gets too-big); peekRid returning 0 (the oversize acks carry rid 0 and the waits time out); the clamp in
// echoRid removed (the "oversize negative rid" row is acked with rid -7 and times out: `no "tag-ack" within
// 5s`); the tag-rm check removed or off by one (the exact-limit tag-rm row gets bad-msg, or the one-over row
// gets no-such-tag); the non-opted gate moved after the too-big ack (the silence check sees a tag-ack).
func TestTagRouteOversizeFrame(t *testing.T) {
	h := newHarness(t)
	w := h.world("oversize")
	bot := h.dial()
	bot.tagJoin(w.UUID, "Robo", "r", true, true)
	human := h.dial()
	human.tagJoin(w.UUID, "Mia", "m", false, true)

	for _, c := range []struct {
		name string
		body string
		rid  int64
		err  string
	}{
		{"one byte over", padded(21, maxTagFrame+1), 21, "too-big"},
		{"4 MiB", padded(22, 4<<20-1024), 22, "too-big"},
		{"exactly the limit", padded(23, maxTagFrame), 23, "bad-type"},
		{"oversize negative rid", padded(-7, maxTagFrame+1), 0, "too-big"},
		{"oversize tag-rm", fmt.Sprintf(`{"t":"tag-rm","rid":24,"id":1,"pad":"%s"}`, strings.Repeat("z", maxTagFrame)), 24, "bad-msg"},
		{"tag-rm exactly the limit", paddedRm(27, maxTagFrame), 27, "no-such-tag"},
		{"tag-rm one byte over", paddedRm(28, maxTagFrame+1), 28, "bad-msg"},
	} {
		bot.sendRaw([]byte(c.body))
		if got := bot.ack(c.rid); got.Ok || got.Err != c.err {
			t.Errorf("%s: ack = %+v, want %s", c.name, got, c.err)
		}
	}
	human.sendRaw([]byte(padded(25, maxTagFrame+1)))
	if got := human.ack(25); got.Ok || got.Err != "denied" {
		t.Errorf("an oversize frame from a human: ack = %+v, want denied", got)
	}
	// A legal frame, pretty-printed to 12 KiB, is not mistaken for an oversize one.
	bot.sendRaw([]byte(tagBody(26, "pretty", `[3,1,1,3,1,1]`, `,"data":{"a":1`+strings.Repeat(" ", 12<<10)+`}`)))
	if got := bot.ack(26); !got.Ok || got.Tag == nil || string(got.Tag.Data) != `{"a":1}` {
		t.Fatalf("a pretty-printed 12 KiB tag-set: ack = %+v", got)
	}
	// A client that did not opt in gets nothing for an oversize frame (nor for a negative-rid one), then a valid
	// frame, and still nothing; the echo of the edit sent last closes the window.
	quiet := h.dial()
	quiet.tagJoin(w.UUID, "Old", "o", true, false)
	quiet.sendRaw([]byte(padded(31, maxTagFrame+1)))
	quiet.sendRaw([]byte(padded(-3, maxTagFrame+1)))
	quiet.sendRaw([]byte(paddedRm(32, maxTagFrame+1)))
	quiet.sendRaw([]byte(tagBody(33, "q", `[4,1,1,4,1,1]`, `,"visible":true`)))
	quiet.send(proto.Edit{T: proto.TEdit, Cid: 1, Ops: editOps(1, 1)})
	if g := tagTypes(quiet.untilEcho(1)); len(g) != 0 {
		t.Fatalf("a client that did not opt in was sent %v, want nothing", g)
	}
}

// The frames on the wire are not HTML-escaped: a label with & and a data with <, > and & arrive literally
// in the tag frame, the ack and the pages of a later join.
// Red on: hub frames built with json.Marshal (& and < appear).
func TestTagWireNotEscaped(t *testing.T) {
	h := newHarness(t)
	w := h.world("tags")
	bot := h.dial()
	bot.tagJoin(w.UUID, "Robo", "r", true, true)
	bot.sendRaw([]byte(tagBody(1, "k", `[1,1,1,1,1,1]`, `,"visible":true,"label":"A & B","data":{"s":"<b>&</b>"}`)))
	bot.send(proto.Edit{T: proto.TEdit, Cid: 1, Ops: editOps(1, 1)})
	own := bot.untilEcho(1) // the tag frame, then the ack, then the echo
	late := h.dial()
	late.tagJoin(w.UUID, "Late", "l", true, true)
	late.send(proto.Edit{T: proto.TEdit, Cid: 2, Ops: editOps(1, 1)})
	saw := 0
	for _, m := range append(own, late.untilEcho(2)...) {
		if m.t != proto.TTag && m.t != proto.TTags && m.t != proto.TTagAck {
			continue
		}
		if bytes.Contains(m.data, []byte(escAmp)) || bytes.Contains(m.data, []byte(escLt)) {
			t.Fatalf("escaped %s frame: %s", m.t, m.data)
		}
		if bytes.Contains(m.data, []byte(`"s":"<b>&</b>"`)) {
			saw++
		}
	}
	if saw < 3 {
		t.Fatalf("saw the literal data in %d frames, want the tag, the ack and the page (3)", saw)
	}
}

// An old client (no hello.tags) and a bot that did not opt in receive no tag frame on any path (tag,
// tag-gone, the join pages); the opted-in human gets visible tags only and the opted-in bot gets all, as
// positive controls. Every client is read up to the echo of an edit sent after the tag traffic.
// Red on: seesTag without the p.Tags test, a pages send without the view.tags test, or a broadcast that
// does not go through broadcastIf (the old client's frame list is not empty).
func TestTagOptInOverWebSocket(t *testing.T) {
	h := newHarness(t)
	w := h.world("tags")
	tagger := h.dial()
	tagger.tagJoin(w.UUID, "Tagger", "t", true, true)
	old, plain, human, bot := h.dial(), h.dial(), h.dial(), h.dial()
	old.join(hello(w.UUID, "Old", "o"))
	plain.tagJoin(w.UUID, "Plain", "p", true, false)
	if welcome := human.tagJoin(w.UUID, "Human", "h", false, true); welcome.Tags == nil || welcome.Tags.MaxPerWorld != 4000 {
		t.Fatalf("opted-in welcome.tags = %+v", welcome.Tags)
	}
	bot.tagJoin(w.UUID, "Bot", "b", true, true)

	tagger.sendRaw([]byte(tagBody(1, "v", `[1,1,1,1,1,1]`, `,"visible":true`)))
	vis := tagger.ack(1).Tag
	tagger.sendRaw([]byte(tagBody(2, "i", `[2,1,1,2,1,1]`, ``)))
	inv := tagger.ack(2).Tag
	tagger.sendRaw([]byte(tagBody(3, "v", `[1,1,1,1,1,1]`, `,"visible":false`))) // visible -> invisible
	tagger.ack(3)
	tagger.sendRaw([]byte(tagBody(4, "v", `[1,1,1,1,1,1]`, `,"visible":true`))) // and back
	tagger.ack(4)
	tagger.sendRaw([]byte(fmt.Sprintf(`{"t":"tag-rm","rid":5,"id":%d}`, inv.ID)))
	tagger.ack(5)
	tagger.send(proto.Edit{T: proto.TEdit, Cid: 1, Ops: editOps(1, 1)})
	got := func(cl *client) []string { return tagTypes(cl.untilEcho(1)) }
	if g := got(old); len(g) != 0 {
		t.Fatalf("old client got %v", g)
	}
	if g := got(plain); len(g) != 0 {
		t.Fatalf("bot that did not opt in got %v", g)
	}
	if g := got(human); fmt.Sprint(g) != "[tags tag tag-gone tag]" {
		t.Fatalf("opted-in human got %v, want [tags tag tag-gone tag]", g)
	}
	if g := got(bot); fmt.Sprint(g) != "[tags tag tag tag tag tag-gone]" {
		t.Fatalf("opted-in bot got %v, want [tags tag tag tag tag tag-gone]", g)
	}

	// Late joiners: the pages path (the visible tag is the only one left).
	var lates []*client
	for i, f := range []struct{ bot, tags bool }{{false, false}, {true, false}, {false, true}, {true, true}} {
		cl := h.dial()
		if f.tags || f.bot {
			cl.tagJoin(w.UUID, fmt.Sprintf("Late%d", i), fmt.Sprintf("l%d", i), f.bot, f.tags)
		} else {
			cl.join(hello(w.UUID, fmt.Sprintf("Late%d", i), fmt.Sprintf("l%d", i)))
		}
		lates = append(lates, cl)
	}
	tagger.send(proto.Edit{T: proto.TEdit, Cid: 2, Ops: editOps(1, 1)})
	for i, want := range []string{"[]", "[]", "[tags]", "[tags]"} {
		ms := lates[i].untilEcho(2)
		if g := fmt.Sprint(tagTypes(ms)); g != want {
			t.Fatalf("late joiner %d got %s, want %s", i, g, want)
		}
		if want == "[tags]" {
			var pg proto.Tags
			for _, m := range ms {
				if m.t == proto.TTags {
					_ = json.Unmarshal(m.data, &pg)
				}
			}
			if len(pg.Tags) != 1 || pg.Tags[0].ID != vis.ID || !pg.Last {
				t.Fatalf("late joiner %d page = %+v, want the one visible tag %d", i, pg, vis.ID)
			}
		}
	}
	// tag-gone path with the late joiners present: only the opted-in ones are told.
	tagger.sendRaw([]byte(fmt.Sprintf(`{"t":"tag-rm","rid":6,"id":%d}`, vis.ID)))
	tagger.ack(6)
	tagger.send(proto.Edit{T: proto.TEdit, Cid: 3, Ops: editOps(1, 1)})
	for i, want := range []string{"[]", "[]", "[tag-gone]", "[tag-gone]"} {
		if g := fmt.Sprint(tagTypes(lates[i].untilEcho(3))); g != want {
			t.Fatalf("late joiner %d got %s after the removal, want %s", i, g, want)
		}
	}
}

// Tag requests share the world's inbox with edits. While a bot sends 1,500 tag-sets back to back, a
// player's edit still echoes quickly. (The numbers: a baseline echo is a few ms; the bound is 250 ms.)
// Red on: any per-request cost of about 1 ms inside run() (a sleep at the top of tagSet turns a 1,500-
// request burst into 1.5 s of queue in front of the edit), such as a synchronous store write.
func TestEditLatencyDuringTagBurst(t *testing.T) {
	h := newHarness(t)
	w := h.world("burst")
	bot := h.dial()
	bot.tagJoin(w.UUID, "Robo", "r", true, true)
	player := h.dial()
	player.join(hello(w.UUID, "Noah", "n"))

	echo := func(cid int64) time.Duration {
		start := time.Now()
		player.send(proto.Edit{T: proto.TEdit, Cid: cid, Ops: editOps(1, 2)})
		player.waitEcho(cid, 10*time.Second)
		return time.Since(start)
	}
	base := echo(1)

	const n = 1500
	pad := strings.Repeat("d", 100)
	var sent atomic.Int64
	go func() {
		for i := 0; i < n; i++ {
			body := fmt.Sprintf(`{"t":"tag-set","rid":%d,"type":"road","key":"k%d","box":[%d,64,%d,%d,65,%d],"data":{"p":%q}}`,
				i+1, i, i%256, i/256, i%256, i/256, pad)
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			err := bot.c.Write(ctx, websocket.MessageText, []byte(body))
			cancel()
			if err != nil {
				return
			}
			sent.Add(1)
		}
	}()
	var worst time.Duration
	for sent.Load() < n {
		time.Sleep(time.Millisecond)
	}
	for cid := int64(2); cid < 6; cid++ {
		if d := echo(cid); d > worst {
			worst = d
		}
	}
	t.Logf("baseline echo %v, worst echo during the burst %v (%d tag-sets)", base, worst, sent.Load())
	if worst > 250*time.Millisecond {
		t.Fatalf("an edit took %v to echo during a tag burst, want under 250 ms", worst)
	}
	// The whole burst was accepted.
	for rid := int64(1); rid <= n; rid++ {
		if a := bot.ack(rid); !a.Ok {
			t.Fatalf("rid %d: %+v", rid, a)
		}
	}
}
