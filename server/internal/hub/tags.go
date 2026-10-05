package hub

import (
	"bytes"
	"encoding/json"
	"fmt"
	"sort"
	"sync/atomic"
	"time"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// Geotags (docs/superpowers/specs/2026-10-05-geotags-design.md): a bot-writable, tagger-owned set of
// 3D boxes per world. Everything here runs in run(), the world goroutine, like edits do.

// DefaultTagLimits are the spec §3.3 caps; welcome.tags tells an opted-in client about them. They are C1's
// numbers, not a copy, so the two cannot drift.
var DefaultTagLimits = proto.DefaultTagLimits()

// tagPageBytes bounds one `tags` page (spec §3.5), counting the page's own framing as tagPageSlack.
const (
	tagPageBytes = 128 << 10
	tagPageSlack = 64
)

// CmdTagSet creates or replaces a tag. In.Rid is the rid the connection read (0 when it read none). A
// non-empty Err is a verdict the connection already reached (bad-msg: it could not decode the body;
// too-big: the frame was over maxTagFrame and was never decoded): the world still answers it.
type CmdTagSet struct {
	ID  int
	S   Sender
	In  proto.TagSet
	Err string
}

// CmdTagRm removes a tag. Rm.Rid is always set; Err as for CmdTagSet.
type CmdTagRm struct {
	ID  int
	S   Sender
	Rm  proto.TagRm
	Err string
}

// cmdTagList copies the world's tags, ordered by id.
type cmdTagList struct{ reply chan []proto.Tag }

type tagKey struct{ tagger, key string }

type tagUse struct{ n, bytes int }

// tagView is who a tag list is built for: a client's bot flag and opt-in, taken from its (new) hello.
type tagView struct{ bot, tags bool }

// WithTags loads a world's stored tags (counted against the caps, never trimmed to them) and gives
// it the registry's id counter, shared by every world so an id is unique across the server. Without
// it a world numbers its own tags from 1. Each loaded tag is encoded once, by indexTag.
func WithTags(rows []store.TagRow, ids *atomic.Int64) Option {
	return func(w *World) {
		if ids != nil {
			w.tagIDs = ids
		}
		for _, r := range rows {
			w.indexTag(tagOfRow(r))
		}
	}
}

func tagOfRow(r store.TagRow) proto.Tag {
	data := json.RawMessage(r.Data)
	if len(data) == 0 || !json.Valid(data) {
		data = json.RawMessage(`{}`)
	}
	return proto.Tag{
		ID: r.ID, Type: r.Type, Key: r.Key, Box: r.Box, Visible: r.Visible, Label: r.Label,
		Tagger: r.Tagger, By: r.By, Rev: r.Rev, Created: r.Created, Updated: r.Updated, Data: data,
	}
}

func withTagLimits(l proto.TagLimits) Option { return func(w *World) { w.tagLimits = l } }

// frameTag wraps one tag's cached JSON (World.tagEnc) in a `tag` upsert frame. The bytes are exactly what
// enc(proto.TagMsg{T: proto.TTag, Tag: t}) writes (TestTagFrameMatchesMarshal pins it), without encoding the
// tag a second time.
func frameTag(tagJSON []byte) []byte {
	const head = `{"t":"` + proto.TTag + `","tag":`
	out := make([]byte, 0, len(head)+len(tagJSON)+1)
	out = append(out, head...)
	out = append(out, tagJSON...)
	return append(out, '}')
}

func rowOfTag(t proto.Tag) store.TagRow {
	return store.TagRow{
		ID: t.ID, Tagger: t.Tagger, By: t.By, Type: t.Type, Key: t.Key, Box: t.Box, Visible: t.Visible,
		Label: t.Label, Rev: t.Rev, Created: t.Created, Updated: t.Updated, Data: []byte(t.Data),
	}
}

// seesTag: an opted-in client sees a visible tag; an opted-in bot sees every tag.
func (p *Player) seesTag(t *proto.Tag) bool { return p.Tags && (t.Visible || p.Bot) }

// indexTag adds t to the set and its indexes, and encodes it ONCE: w.tagEnc[t.ID] is the tag's JSON
// (proto.Marshal: no HTML escaping, `data` always an object), which every frame that carries the tag reuses
// (the `tag` upsert, the join's `tags` pages). A replace is an unindexTag of the old tag and an indexTag of the
// new one, so the cached bytes never outlive the content they encode.
func (w *World) indexTag(t proto.Tag) {
	b, err := proto.Marshal(t)
	if err != nil {
		panic(fmt.Sprintf("hub: marshal tag %d: %v", t.ID, err))
	}
	w.tags[t.ID] = t
	w.tagEnc[t.ID] = b
	if t.Key != "" {
		w.tagByKey[tagKey{t.Tagger, t.Key}] = t.ID
	}
	u := w.tagUsage[t.Tagger]
	u.n++
	u.bytes += len(t.Data)
	w.tagUsage[t.Tagger] = u
	w.tagBytes += len(t.Data)
}

func (w *World) unindexTag(t proto.Tag) {
	delete(w.tags, t.ID)
	delete(w.tagEnc, t.ID)
	if t.Key != "" {
		delete(w.tagByKey, tagKey{t.Tagger, t.Key})
	}
	u := w.tagUsage[t.Tagger]
	u.n--
	u.bytes -= len(t.Data)
	if u.n <= 0 {
		delete(w.tagUsage, t.Tagger)
	} else {
		w.tagUsage[t.Tagger] = u
	}
	w.tagBytes -= len(t.Data)
}

// sortedTags returns every tag ordered by id.
func (w *World) sortedTags() []proto.Tag {
	out := make([]proto.Tag, 0, len(w.tags))
	for _, t := range w.tags {
		out = append(out, t)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// tagList asks run() for a copy of the world's tags (tests; the join pages are built the same way).
func (w *World) tagList() []proto.Tag {
	c := cmdTagList{reply: make(chan []proto.Tag, 1)}
	if !w.send(c) {
		return nil
	}
	r, _ := await(w, c.reply)
	return r
}

// tagPages builds the `tags` pages of every tag v may see: at most tagPageBytes each, ordered by id, the last
// one flagged. It encodes nothing: each page is the concatenation of the tags' cached JSON (w.tagEnc), so a
// 4,000-tag join allocates about the size of its pages (ruling 10). An empty list is one page with `tags: []`.
// A client that did not opt in gets none.
func (w *World) tagPages(v tagView) [][]byte {
	if !v.tags {
		return nil
	}
	ids := make([]int64, 0, len(w.tags))
	for id := range w.tags {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	const head, tail = `{"t":"` + proto.TTags + `","tags":[`, `],"last":`
	var pages [][]byte
	var page [][]byte // the cached JSON of the tags on the page being filled
	size := tagPageSlack
	flush := func(last bool) {
		n := len(head) + len(tail) + len("false}") + len(page) // one comma per tag is one too many, which is fine
		for _, e := range page {
			n += len(e)
		}
		out := make([]byte, 0, n)
		out = append(out, head...)
		for i, e := range page {
			if i > 0 {
				out = append(out, ',')
			}
			out = append(out, e...)
		}
		out = append(out, tail...)
		if last {
			out = append(out, "true}"...)
		} else {
			out = append(out, "false}"...)
		}
		pages = append(pages, out)
		page, size = page[:0], tagPageSlack
	}
	for _, id := range ids {
		if t := w.tags[id]; !v.bot && !t.Visible {
			continue
		}
		e := w.tagEnc[id]
		n := len(e) + 1
		if len(page) > 0 && size+n > tagPageBytes {
			flush(false)
		}
		page = append(page, e)
		size += n
	}
	flush(true)
	return pages
}

// ackTo queues a tag-ack on p, after whatever was queued before it. A tagger that was dropped in this
// step (its queue filled) gets nothing.
func (w *World) ackTo(p *Player, rid int64, tag *proto.Tag, code string) {
	if w.players[p.ID] != p {
		return
	}
	if !p.sender.Send(enc(proto.TagAck{T: proto.TTagAck, Rid: rid, Ok: code == "", Tag: tag, Err: code})) {
		w.dropAll([]*Player{p})
	}
}

// broadcastIf sends each player the frame pick returns for it (nil: nothing). Like broadcast, a
// player whose queue is full is dropped 4002. It never reaches a player pick skips, which is how an
// old client, or one that did not opt in, never sees a tag frame.
func (w *World) broadcastIf(pick func(p *Player) []byte) {
	var slow []*Player
	for _, p := range w.players {
		if m := pick(p); m != nil && !p.sender.Send(m) {
			slow = append(slow, p)
		}
	}
	w.dropAll(slow)
}

func sameTag(a, b proto.Tag) bool {
	return a.Type == b.Type && a.Key == b.Key && a.Box == b.Box && a.Visible == b.Visible &&
		a.Label == b.Label && bytes.Equal(a.Data, b.Data)
}

// tagSet handles tag-set: spec §3.4 (who may write, ownership), §3.5 (key idempotence, expectRev,
// total replace) and §3.3 (no-op replace, caps).
func (w *World) tagSet(c CmdTagSet) {
	p := w.current(c.ID, c.S)
	if p == nil || !p.Tags {
		return // gone, or never opted in: no tag frame at all, not even a refusal
	}
	rid := c.In.Rid
	fail := func(code string) { w.ackTo(p, rid, nil, code) }
	if !p.Bot {
		fail("denied")
		return
	}
	if c.Err != "" {
		fail(c.Err)
		return
	}
	f, code := proto.ValidateTag(c.In, w.row.Height)
	if code != "" {
		fail(code)
		return
	}
	norm := proto.Tag{Type: f.Type, Key: f.Key, Box: f.Box, Visible: f.Visible, Label: f.Label, Data: f.Data}
	var old proto.Tag
	var have bool
	if c.In.ID != 0 {
		if old, have = w.tags[c.In.ID]; !have {
			fail("no-such-tag")
			return
		}
		if old.Tagger != p.NameKey {
			fail("not-yours")
			return
		}
	} else if norm.Key != "" {
		if id, ok := w.tagByKey[tagKey{p.NameKey, norm.Key}]; ok {
			old, have = w.tags[id], true
		}
	}
	if c.In.ExpectRev != 0 && (!have || old.Rev != c.In.ExpectRev) {
		fail("stale")
		return
	}
	if have && norm.Key != "" {
		// A replace by id that takes a key another of the tagger's tags holds would break "unique per
		// tagger per world".
		if id, ok := w.tagByKey[tagKey{p.NameKey, norm.Key}]; ok && id != old.ID {
			fail("bad-key")
			return
		}
	}
	if have && sameTag(old, norm) {
		w.ackTo(p, rid, &old, "") // nothing changed: no rev bump, no broadcast
		return
	}
	lim, use, n := w.tagLimits, w.tagUsage[p.NameKey], len(norm.Data)
	if !have {
		if len(w.tags) >= lim.MaxPerWorld || use.n >= lim.MaxPerTagger ||
			w.tagBytes+n > lim.MaxBytesWorld || use.bytes+n > lim.MaxBytesTagger {
			fail("full")
			return
		}
	} else if grow := n - len(old.Data); grow > 0 && (w.tagBytes+grow > lim.MaxBytesWorld || use.bytes+grow > lim.MaxBytesTagger) {
		fail("full")
		return
	}

	now := time.Now().UnixMilli()
	t := norm
	t.Tagger, t.By, t.Updated = p.NameKey, p.Name, now
	if have {
		t.ID, t.Rev, t.Created = old.ID, old.Rev+1, old.Created
		w.unindexTag(old)
	} else {
		t.ID, t.Rev, t.Created = w.tagIDs.Add(1), 1, now
	}
	w.indexTag(t)
	if _, dirty := w.tagDirty[t.ID]; !dirty {
		w.tagDirty[t.ID] = !have // true: a row the database does not have yet
	}

	// The tagger's own tag frame is queued before its ack, so a client that resolves on the ack
	// already holds the tag.
	upsert := frameTag(w.tagEnc[t.ID])
	var gone []byte
	if have && old.Visible && !t.Visible {
		gone = enc(proto.TagGone{T: proto.TTagGone, ID: t.ID})
	}
	w.broadcastIf(func(q *Player) []byte {
		switch {
		case q.seesTag(&t):
			return upsert
		case gone != nil && q.seesTag(&old):
			return gone // visible → invisible: a player's copy goes, a bot's is updated
		}
		return nil
	})
	w.ackTo(p, rid, &t, "")
}

// tagRm handles tag-rm: only the tagger removes a tag.
func (w *World) tagRm(c CmdTagRm) {
	p := w.current(c.ID, c.S)
	if p == nil || !p.Tags {
		return
	}
	rid := c.Rm.Rid
	fail := func(code string) { w.ackTo(p, rid, nil, code) }
	if !p.Bot {
		fail("denied")
		return
	}
	if c.Err != "" {
		fail(c.Err)
		return
	}
	t, ok := w.tags[c.Rm.ID]
	if !ok {
		fail("no-such-tag")
		return
	}
	if t.Tagger != p.NameKey {
		fail("not-yours")
		return
	}
	w.unindexTag(t)
	if w.tagDirty[t.ID] {
		delete(w.tagDirty, t.ID) // created and removed inside one flush: the database never hears of it
	} else {
		w.tagDirty[t.ID] = false
	}
	gone := enc(proto.TagGone{T: proto.TTagGone, ID: t.ID})
	w.broadcastIf(func(q *Player) []byte {
		if q.seesTag(&t) {
			return gone
		}
		return nil
	})
	w.ackTo(p, rid, nil, "")
}
