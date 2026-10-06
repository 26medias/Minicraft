package hub

import (
	"bytes"
	"fmt"
	"reflect"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// tagEventsAll is tagEvents with the join's `tags` pages listed too, as tags:<n>:last|more.
func (f *fakeSender) tagEventsAll() []string { return f.events(true) }

// pages returns the decoded `tags` pages the sender got, in order.
func (f *fakeSender) pages() []proto.Tags {
	var out []proto.Tags
	for _, m := range f.all() {
		if !m.bin && frameType(m.data) == proto.TTags {
			var x proto.Tags
			mustUnmarshal(m.data, &x)
			out = append(out, x)
		}
	}
	return out
}

// pagesRaw returns the raw `tags` page frames the sender got, in order.
func (f *fakeSender) pagesRaw() [][]byte {
	var out [][]byte
	for _, m := range f.all() {
		if !m.bin && frameType(m.data) == proto.TTags {
			out = append(out, m.data)
		}
	}
	return out
}

// The pages: at most 128 KiB each, ordered by id, exactly the last one flagged, `[]` when empty, and
// opted-in only. A human gets only the visible tags.
// Red on: dropping the page-size test in tagPages (one page over 128 KiB); an empty list sent as no
// page, or as `"tags":null`; flagging every page last.
func TestTagPages(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	a := joinTags(t, w, "Ann", "a", true, true)
	empty := a.s.all()
	var firstPage []byte
	for _, m := range empty {
		if !m.bin && frameType(m.data) == proto.TTags {
			firstPage = m.data
		}
	}
	if string(firstPage) != `{"t":"tags","tags":[],"last":true}` {
		t.Fatalf("empty world page = %s", firstPage)
	}
	eq(t, "empty join order", a.s.types(), []string{"welcome", "<snapshot>", "tags"})

	const n = 400
	pad := strings.Repeat("p", 1500)
	for i := 0; i < n; i++ {
		m := in("road", i%200)
		m.Box = fbox(float64(10+i%200), 64, float64(i/200), float64(10+i%200), 66, float64(i/200))
		m.Visible = i%2 == 0
		m.Key = fmt.Sprintf("k%d", i)
		m.Data = raw(`{"pad":"` + pad + `"}`)
		a.mustSet(t, m)
	}
	check := func(who string, c *tagClient, want int) {
		t.Helper()
		var frames [][]byte
		for _, m := range c.s.all() {
			if !m.bin && frameType(m.data) == proto.TTags {
				frames = append(frames, m.data)
			}
		}
		if len(frames) < 3 {
			t.Fatalf("%s: %d pages for %d tags of 1.5 KiB, want several", who, len(frames), want)
		}
		total, prev := 0, int64(0)
		for i, f := range frames {
			if len(f) > 128<<10 {
				t.Fatalf("%s: page %d is %d bytes, over 128 KiB", who, i, len(f))
			}
			var pg proto.Tags
			mustUnmarshal(f, &pg)
			if pg.Last != (i == len(frames)-1) {
				t.Fatalf("%s: page %d of %d has last=%v", who, i, len(frames), pg.Last)
			}
			for _, tg := range pg.Tags {
				if tg.ID <= prev {
					t.Fatalf("%s: ids not ascending: %d after %d", who, tg.ID, prev)
				}
				prev = tg.ID
				total++
			}
		}
		if total != want {
			t.Fatalf("%s: %d tags in the pages, want %d", who, total, want)
		}
	}
	check("bot", joinTags(t, w, "Bot2", "b2", true, true), n)
	check("human", joinTags(t, w, "Mia", "m", false, true), n/2)
}

// fullWorld returns a world filled to every cap: 4,000 tags, two taggers at 2,000 each, 508 bytes of data per
// tag (about 2 MB of data and 2.8 MB of pages), all visible, and checks the 4,001st is refused `full`.
func fullWorld(t *testing.T) (*World, *tagClient, *tagClient) {
	t.Helper()
	w := newTestWorld(t, nil, nil)
	a, b := joinTags(t, w, "Ann", "a", true, true), joinTags(t, w, "Bob", "b", true, true)
	d := raw(`{"p":"` + strings.Repeat("x", 500) + `"}`) // 508 bytes: 2,000 of them stay under 1 MiB
	for i := 0; i < 2000; i++ {
		for _, c := range []*tagClient{a, b} {
			box := fbox(float64(10+i%250), 64, float64(i/250), float64(10+i%250), 66, float64(i/250))
			w.Submit(CmdTagSet{ID: c.id, S: c.s, In: proto.TagSet{T: proto.TTagSet, Rid: ridSeq.Add(1), Type: "road",
				Key: fmt.Sprintf("k%d", i), Box: box, Visible: true, Data: d}})
		}
	}
	waitFor(t, "4000 acks", func() bool { return len(a.s.acks()) == 2000 && len(b.s.acks()) == 2000 })
	for _, c := range []*tagClient{a, b} {
		for _, k := range c.s.acks() {
			if !k.Ok {
				t.Fatalf("filling the world: %+v", k)
			}
		}
	}
	if g := a.set(t, in("road", 249)); g.Err != "full" {
		t.Fatalf("the 4001st tag: %+v, want full", g)
	}
	return w, a, b
}

// A world filled to every cap (4,000 tags, two taggers at 2,000 and 508 bytes each: 2 MB of data, about
// 2.8 MB of pages) is joinable by a bot behind a 1 MiB queue cap: the pages are forced frames, so no 4002 and
// every tag arrives. The precondition is computed from the pages the world actually builds for the viewer
// (w.tagPages), BEFORE the join, so a failure of the join itself is not masked by it.
// Red on: tagPages sent with s.Send instead of s.SendForced: the capped queue refuses every page after the
// first 1,500 or so tags, so the viewer holds "1521 tags (last page seen: false), want 4000". (The precondition
// still passes there: it is computed from w.tagPages, not from what the viewer received.)
func TestTagFullWorldJoinable(t *testing.T) {
	w, a, _ := fullWorld(t)
	view := tagView{bot: true, tags: true}
	var pageBytes int
	for _, pg := range w.tagPages(view) {
		pageBytes += len(pg)
	}
	if pageBytes <= 1<<20 {
		t.Fatalf("precondition: the pages of this world total %d bytes, want over 1 MiB (the queue cap)", pageBytes)
	}

	viewer := newSender()
	viewer.capBytes = 1 << 20
	if _, err := w.Join(tagHello("Viewer", "v", true, true), viewer); err != nil {
		t.Fatalf("joining a full world: %v", err)
	}
	if k := viewer.kicked(); len(k) != 0 {
		t.Fatalf("joining a full world kicked %v", k)
	}
	tags, lastSeen := 0, false
	for _, pg := range viewer.pages() {
		tags += len(pg.Tags)
		lastSeen = pg.Last
	}
	if tags != 4000 || !lastSeen {
		t.Fatalf("viewer got %d tags (last page seen: %v), want 4000", tags, lastSeen)
	}
	// An ordinary frame after the join still fits: the forced bytes did not count toward the cap.
	if g := a.set(t, in("road", 249)); g.Err != "full" {
		t.Fatalf("world changed: %+v", g)
	}
	w.Submit(CmdTick{})
	_ = w.Online()
	if k := viewer.kicked(); len(k) != 0 {
		t.Fatalf("the viewer was kicked after the join: %v", k)
	}
}

// Encoding is once per tag, not once per page build: the pages of a full world allocate about the size of the
// pages. (The join runs in run(), under Registry.mu, so a slow build stalls the world and every other join:
// see rulings 10 and 12 for the numbers.)
// Red on: tagPages or the page-size probe encoding each tag again instead of reading w.tagEnc (20 MB, seven
// times the pages and nearly four times the bound).
func TestTagPagesAllocation(t *testing.T) {
	w, _, _ := fullWorld(t)
	view := tagView{bot: true, tags: true}
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	start := time.Now()
	pages := w.tagPages(view)
	took := time.Since(start)
	runtime.ReadMemStats(&after)
	total := 0
	for _, pg := range pages {
		total += len(pg)
	}
	alloc := int(after.TotalAlloc - before.TotalAlloc)
	t.Logf("tagPages: %d pages, %d bytes of pages, %d bytes allocated, %v", len(pages), total, alloc, took)
	if total < 2<<20 {
		t.Fatalf("precondition: only %d bytes of pages", total)
	}
	if alloc > 2*total {
		t.Fatalf("building the pages allocated %d bytes for %d bytes of pages: each tag is being encoded again", alloc, total)
	}
}

// The pages carry each tag's CURRENT content: a replace refreshes the cached bytes, a removal drops them, and
// every tag on a page decodes to exactly what the world holds.
// Red on: an index that keeps the first encoding of an id (the replaced tag's old label and data come back on
// the page); an unindex that leaves the bytes behind (the cache holds three entries for two tags).
func TestTagPagesFollowReplace(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	a := joinTags(t, w, "Ann", "a", true, true)
	m := in("road", 0)
	m.Key, m.Visible, m.Label, m.Data = "k", true, "Old", raw(`{"v":1}`)
	first := a.mustSet(t, m)
	m.Label, m.Data = "New & 1", raw(`{"v":"<2>"}`)
	second := a.mustSet(t, m)
	doomed := a.mustSet(t, in("door", 1))
	keep := in("road", 2)
	keep.Key = "x"
	a.mustSet(t, keep)
	if g := a.rm(t, doomed.ID); !g.Ok {
		t.Fatal(g)
	}
	if second.ID != first.ID || second.Rev != 2 {
		t.Fatalf("replace: %+v then %+v", first, second)
	}
	late := joinTags(t, w, "Late", "l", true, true)
	var got []proto.Tag
	for _, pg := range late.s.pages() {
		got = append(got, pg.Tags...)
	}
	if want := w.tagList(); len(got) != 2 || !reflect.DeepEqual(got, want) {
		t.Fatalf("pages hold %+v, the world holds %+v", got, want)
	}
	if len(w.tags) != 2 || len(w.tagEnc) != 2 { // run() is idle: the join above was its last command
		t.Fatalf("the world holds %d tags and %d cached encodings, want 2 and 2", len(w.tags), len(w.tagEnc))
	}
	if got[0].Label != "New & 1" || string(got[0].Data) != `{"v":"<2>"}` || got[0].Rev != 2 {
		t.Fatalf("the replaced tag's page entry = %+v, want label `New & 1`, data {\"v\":\"<2>\"}, rev 2", got[0])
	}
}

// A world built over stored rows pages them: WithTags encodes each loaded tag too (a row with an empty data
// pages as `{}`).
// Red on: WithTags putting rows in the set without going through indexTag (no cached bytes: the pages
// carry empty entries and do not decode).
func TestTagPagesOverLoadedRows(t *testing.T) {
	rows := []store.TagRow{
		{ID: 40, Tagger: "ann", By: "Ann", Type: "road", Key: "k", Box: [6]int32{1, 1, 1, 1, 1, 1}, Visible: true, Label: "A & B", Rev: 5, Created: 1, Updated: 2, Data: []byte(`{"a":1}`)},
		{ID: 41, Tagger: "ann", By: "Ann", Type: "door", Box: [6]int32{2, 2, 2, 2, 2, 2}, Rev: 1, Created: 1, Updated: 1},
	}
	w := NewWorld(testRow, map[store.CellKey]proto.Cell{}, &fakeLoader{rows: map[string]store.PlayerRow{}}, make(chan store.FlushBatch, 4),
		withoutTickers(), WithTags(rows, nil))
	t.Cleanup(w.Stop)
	bot := joinTags(t, w, "Bot", "b", true, true)
	pg := bot.s.pages()
	if len(pg) != 1 || len(pg[0].Tags) != 2 {
		t.Fatalf("pages = %+v", pg)
	}
	a, b := pg[0].Tags[0], pg[0].Tags[1]
	if a.ID != 40 || a.Rev != 5 || a.Label != "A & B" || string(a.Data) != `{"a":1}` || b.ID != 41 || string(b.Data) != `{}` {
		t.Fatalf("loaded tags on the page = %+v and %+v", a, b)
	}
}

// The pages are sent inside the join step: a tag removed by a request queued right behind the join
// reaches the joiner as a tag-gone AFTER the pages that still list it, never before them, so its final
// state has no ghost; a tag added in the same gap arrives as a `tag`. (run() is parked by an earlier
// join so the removal and the creation are queued behind the joiner's cmdJoin.)
// Red on: a build that queues the pages as a later inbox command instead of sending them in the join
// step (the stale page arrives after the tag-gone and resurrects the tag: the ghost assertion fails).
func TestTagPagesAtomicWithSubscribe(t *testing.T) {
	var armed atomic.Bool
	parked, release := make(chan struct{}), make(chan struct{})
	hook := func() {
		if armed.CompareAndSwap(true, false) {
			close(parked)
			<-release
		}
	}
	w := newTestWorld(t, nil, nil, withBeforeSubscribe(hook))
	a := joinTags(t, w, "Ann", "a", true, true)
	m := in("road", 0)
	m.Visible = true
	gone := a.mustSet(t, m)
	keep := a.mustSet(t, in("road", 1))

	armed.Store(true)
	parker := make(chan error, 1)
	go func() { _, err := w.Join(hello("Parker", "p"), newSender()); parker <- err }()
	<-parked // run() is inside Parker's join step
	joiner := newSender()
	done := make(chan error, 1)
	go func() { _, err := w.Join(tagHello("Late", "l", true, true), joiner); done <- err }()
	waitFor(t, "the joiner's cmdJoin in the inbox", func() bool { return len(w.inbox) == 1 })
	rid1, rid2 := ridSeq.Add(1), ridSeq.Add(1)
	w.Submit(CmdTagRm{ID: a.id, S: a.s, Rm: proto.TagRm{T: proto.TTagRm, Rid: rid1, ID: gone.ID}})
	w.Submit(CmdTagSet{ID: a.id, S: a.s, In: proto.TagSet{T: proto.TTagSet, Rid: rid2, Type: "road", Box: fbox(50, 1, 1, 50, 1, 1)}})
	close(release)
	if err := <-parker; err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	added := a.s.waitAck(t, rid2).Tag.ID
	waitFor(t, "the joiner's tag frames", func() bool { return len(joiner.tagEventsAll()) >= 3 })
	state := map[int64]bool{}
	for _, m := range joiner.all() {
		if m.bin {
			continue
		}
		switch frameType(m.data) {
		case proto.TTags:
			var pg proto.Tags
			mustUnmarshal(m.data, &pg)
			for _, tg := range pg.Tags {
				state[tg.ID] = true
			}
		case proto.TTag:
			var x proto.TagMsg
			mustUnmarshal(m.data, &x)
			state[x.Tag.ID] = true
		case proto.TTagGone:
			var x proto.TagGone
			mustUnmarshal(m.data, &x)
			delete(state, x.ID)
		}
	}
	if state[gone.ID] || !state[keep.ID] || !state[added] || len(state) != 2 {
		t.Fatalf("joiner's final tag set = %v (removed %d, kept %d, added %d): events %v", state, gone.ID, keep.ID, added, joiner.tagEventsAll())
	}
	ev := joiner.tagEventsAll()
	if !strings.HasPrefix(ev[0], "tags:") || ev[1] != fmt.Sprintf("gone:%d", gone.ID) {
		t.Fatalf("event order = %v, want the page first, then the removal", ev)
	}
}

// Who receives what, with positive controls: an old client (no hello.tags) and a bot that did not opt in
// get no tag frame of any kind and no welcome.tags, on each send path (tag, tag-gone, pages); an
// opted-in human gets visible tags only; an opted-in bot gets everything.
// Red on: seesTag without the p.Tags test (the old client and the plain bot receive frames); a pages
// send that does not check view.tags (late joiners get a page); a welcome that always carries limits.
func TestTagOptInMatrix(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	tagger := joinTags(t, w, "Tagger", "t", true, true)
	old := joinTags(t, w, "Old", "o", false, false)
	plain := joinTags(t, w, "Plain", "p", true, false)
	human := joinTags(t, w, "Human", "h", false, true)
	bot := joinTags(t, w, "Bot", "b", true, true)

	v := in("road", 0)
	v.Key, v.Visible = "v", true
	vis := tagger.mustSet(t, v)
	i := in("road", 1)
	i.Key = "i"
	inv := tagger.mustSet(t, i)
	v.Label = "hidden"
	v.Visible = false
	tagger.mustSet(t, v) // visible -> invisible
	v.Label, v.Visible = "shown", true
	tagger.mustSet(t, v) // invisible -> visible
	tagger.rm(t, vis.ID)
	tagger.rm(t, inv.ID)
	v2 := in("road", 2)
	v2.Key, v2.Visible = "v2", true
	keepV := tagger.mustSet(t, v2)
	i2 := in("road", 3)
	i2.Key = "i2"
	keepI := tagger.mustSet(t, i2)

	eq(t, "old client", old.s.tagEventsAll(), nil)
	eq(t, "bot that did not opt in", plain.s.tagEventsAll(), nil)
	eq(t, "opted-in human", human.s.tagEventsAll(), []string{
		"tags:0:last",
		fmt.Sprintf("tag:%d/r1", vis.ID), fmt.Sprintf("gone:%d", vis.ID), fmt.Sprintf("tag:%d/r3", vis.ID), fmt.Sprintf("gone:%d", vis.ID),
		fmt.Sprintf("tag:%d/r1", keepV.ID),
	})
	eq(t, "opted-in bot", bot.s.tagEventsAll(), []string{
		"tags:0:last",
		fmt.Sprintf("tag:%d/r1", vis.ID), fmt.Sprintf("tag:%d/r1", inv.ID), fmt.Sprintf("tag:%d/r2", vis.ID), fmt.Sprintf("tag:%d/r3", vis.ID),
		fmt.Sprintf("gone:%d", vis.ID), fmt.Sprintf("gone:%d", inv.ID),
		fmt.Sprintf("tag:%d/r1", keepV.ID), fmt.Sprintf("tag:%d/r1", keepI.ID),
	})
	if old.s.welcome(t).Tags != nil || plain.s.welcome(t).Tags != nil {
		t.Fatal("welcome.tags sent to a client that did not opt in")
	}
	for _, c := range []*tagClient{human, bot} {
		if l := c.s.welcome(t).Tags; l == nil || *l != DefaultTagLimits {
			t.Fatalf("welcome.tags = %+v, want %+v", l, DefaultTagLimits)
		}
	}

	// The pages path: late joiners of each kind.
	lateOld := joinTags(t, w, "LateOld", "lo", false, false)
	latePlain := joinTags(t, w, "LatePlain", "lp", true, false)
	lateHuman := joinTags(t, w, "LateHuman", "lh", false, true)
	lateBot := joinTags(t, w, "LateBot", "lb", true, true)
	eq(t, "late old client", lateOld.s.tagEventsAll(), nil)
	eq(t, "late plain bot", latePlain.s.tagEventsAll(), nil)
	eq(t, "late human", lateHuman.s.tagEventsAll(), []string{"tags:1:last"})
	eq(t, "late bot", lateBot.s.tagEventsAll(), []string{"tags:2:last"})
	if p := lateHuman.s.pages(); p[0].Tags[0].ID != keepV.ID {
		t.Fatalf("late human's page = %+v, want the visible tag %d", p, keepV.ID)
	}
	// Positive control for the tag-gone path after the late joins.
	tagger.rm(t, keepV.ID)
	if n := lateHuman.s.count(proto.TTagGone); n != 1 {
		t.Fatalf("late human saw %d tag-gone, want 1", n)
	}
	if n := lateOld.s.count(proto.TTagGone) + latePlain.s.count(proto.TTagGone); n != 0 {
		t.Fatalf("%d tag-gone frames reached clients that did not opt in", n)
	}
}

// All four visibility transitions, seen by an opted-in human and an opted-in bot.
// Red on: dropping the `gone` branch in tagSet (visible -> invisible leaves the ghost on the human's map);
// sending the invisible -> visible update to bots only.
func TestTagVisibilityFlips(t *testing.T) {
	for _, c := range []struct {
		from, to   bool
		human, bot string
	}{
		{false, false, "", "tag"},
		{false, true, "tag", "tag"},
		{true, false, "gone", "tag"},
		{true, true, "tag", "tag"},
	} {
		t.Run(fmt.Sprintf("%v-to-%v", c.from, c.to), func(t *testing.T) {
			w := newTestWorld(t, nil, nil)
			tagger := joinTags(t, w, "Tagger", "t", true, true)
			human := joinTags(t, w, "Human", "h", false, true)
			bot := joinTags(t, w, "Bot", "b", true, true)
			m := in("road", 0)
			m.Key, m.Visible = "k", c.from
			tag := tagger.mustSet(t, m)
			hMark, bMark := len(human.s.tagEvents()), len(bot.s.tagEvents())
			m.Visible, m.Label = c.to, "v2"
			tagger.mustSet(t, m)
			want := func(kind string) []string {
				switch kind {
				case "tag":
					return []string{fmt.Sprintf("tag:%d/r2", tag.ID)}
				case "gone":
					return []string{fmt.Sprintf("gone:%d", tag.ID)}
				}
				return nil
			}
			eq(t, "human", human.s.tagEvents()[hMark:], want(c.human))
			eq(t, "bot", bot.s.tagEvents()[bMark:], want(c.bot))
		})
	}
}

// A takeover builds the pages and the welcome from the NEW hello's bot and tags flags, and later tag
// frames follow the new flags: bot+opted -> human+opted (only visible tags) -> human, not opted (no
// pages, no frames, no welcome.tags) -> bot+opted again (everything).
// Red on: a takeover that reads p.Bot / p.Tags (the old values) when it builds the pages; one that never
// updates p.Tags (the third step still receives frames).
func TestTagTakeoverFollowsNewHello(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	tagger := joinTags(t, w, "Tagger", "t", true, true)
	m := in("road", 0)
	m.Key, m.Visible = "v", true
	vis := tagger.mustSet(t, m)
	inv := tagger.mustSet(t, in("road", 1))

	s1 := newSender()
	r, err := w.Join(tagHello("Rover", "r", true, true), s1)
	if err != nil {
		t.Fatal(err)
	}
	cur := func(h proto.Hello) *fakeSender {
		s := newSender()
		if _, err := w.Join(h, s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	eq(t, "bot+opted", s1.tagEventsAll(), []string{"tags:2:last"})

	s2 := cur(tagHello("rover", "r", false, true))
	eq(t, "takeover to human+opted", s2.tagEventsAll(), []string{"tags:1:last"})
	if p := s2.pages(); p[0].Tags[0].ID != vis.ID {
		t.Fatalf("human page = %+v", p)
	}
	if s2.welcome(t).Tags == nil {
		t.Fatal("welcome.tags missing for an opted-in takeover")
	}
	if w.HumanCount() != 1 || len(w.Online()) != 1 { // Rover is a human now; Tagger is a bot
		t.Fatalf("human count %d, online %d", w.HumanCount(), len(w.Online()))
	}
	tagger.mustSet(t, in("road", 2)) // invisible: the human gets nothing
	eq(t, "human after a new invisible tag", s2.tagEventsAll(), []string{"tags:1:last"})

	s3 := cur(tagHello("Rover", "r", false, false))
	eq(t, "takeover to not opted", s3.tagEventsAll(), nil)
	if s3.welcome(t).Tags != nil {
		t.Fatal("welcome.tags sent after a takeover that did not opt in")
	}
	v3 := in("road", 3)
	v3.Visible = true
	tagger.mustSet(t, v3)
	eq(t, "not opted, after a visible tag", s3.tagEventsAll(), nil)

	s4 := cur(tagHello("Rover", "r", true, true))
	eq(t, "takeover back to bot+opted", s4.tagEventsAll(), []string{"tags:4:last"})
	_ = r
	_ = inv
}

// The pages are encoded with HTML escaping off too.
// Red on: the index caching json.Marshal(t) (HTML escaping on) instead of proto.Marshal(t), or proto.Marshal
// with escaping switched back on (the page carries the escapes for & and <).
func TestTagPagesNotHTMLEscaped(t *testing.T) {
	w := newTestWorld(t, nil, nil)
	a := joinTags(t, w, "Ann", "a", true, true)
	m := in("road", 0)
	m.Visible, m.Label, m.Data = true, "A & B", raw(`{"s":"<b>&</b>"}`)
	a.mustSet(t, m)
	late := joinTags(t, w, "Late", "l", true, true)
	pg := late.s.pagesRaw()
	if len(pg) != 1 || bytes.Contains(pg[0], []byte(escAmp)) || bytes.Contains(pg[0], []byte(escLt)) ||
		!bytes.Contains(pg[0], []byte(`"label":"A & B"`)) || !bytes.Contains(pg[0], []byte(`"s":"<b>&</b>"`)) {
		t.Fatalf("page = %s", pg)
	}
}
