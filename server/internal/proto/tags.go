package proto

import (
	"bytes"
	"encoding/json"
	"math"
	"regexp"
	"unicode/utf8"
)

// Geotag limits (docs/superpowers/specs/2026-10-05-geotags-design.md §3.3). All byte limits are
// UTF-8 bytes of the compacted `data`.
const (
	MaxTagsPerWorld   = 4000
	MaxTagsPerTagger  = 2000
	MaxTagData        = 4 << 10
	MaxTagBytesWorld  = 2 << 20
	MaxTagBytesTagger = 1 << 20
	// MaxTagPageBytes is the target size of one `tags` page frame (the hub splits at this size).
	MaxTagPageBytes = 128 << 10
	// MaxBoxSpan is the largest extent of a tag box on any axis, in blocks.
	MaxBoxSpan = 256
)

// Tag error codes, the `err` of a `tag-ack` (spec §3.5). The SDK adds `unsupported`, `timeout` and `closed` on its own (they never appear on the wire).
const (
	TagErrDenied    = "denied"
	TagErrNotYours  = "not-yours"
	TagErrNoSuchTag = "no-such-tag"
	TagErrBadMsg    = "bad-msg"
	TagErrBadBox    = "bad-box"
	TagErrBadType   = "bad-type"
	TagErrBadKey    = "bad-key"
	TagErrBadLabel  = "bad-label"
	TagErrBadData   = "bad-data"
	TagErrTooBig    = "too-big"
	TagErrFull      = "full"
	TagErrStale     = "stale"
)

// DefaultTagLimits is the `welcome.tags` a tag-capable server sends to an opted-in client.
func DefaultTagLimits() TagLimits {
	return TagLimits{
		MaxPerWorld:    MaxTagsPerWorld,
		MaxPerTagger:   MaxTagsPerTagger,
		MaxData:        MaxTagData,
		MaxBytesWorld:  MaxTagBytesWorld,
		MaxBytesTagger: MaxTagBytesTagger,
	}
}

var (
	tagTypeRule  = regexp.MustCompile(`^[a-z0-9-]{1,24}$`)
	tagKeyRule   = regexp.MustCompile(`^[A-Za-z0-9._/:-]{1,64}$`)
	tagLabelRule = regexp.MustCompile(`^[\p{L}\p{N} .,:;'#()/&+-]{0,32}$`)
)

// MarshalJSON writes a Tag with `data` always an object: a nil or empty Data is `{}`, never
// `null` (spec §3.1). The alias type has no methods, so this does not recurse.
func (t Tag) MarshalJSON() ([]byte, error) {
	type plain Tag
	p := plain(t)
	if len(p.Data) == 0 {
		p.Data = json.RawMessage(`{}`)
	}
	return Marshal(p)
}

// MarshalJSON writes a page with `tags` always an array: a nil slice is `[]`, never `null`.
func (m Tags) MarshalJSON() ([]byte, error) {
	type plain Tags
	p := plain(m)
	if p.Tags == nil {
		p.Tags = []Tag{}
	}
	return Marshal(p)
}

// DecodeTagSet decodes a tag-set frame leniently. The returned message always carries whatever
// `rid` the frame had, even when err is not nil, so the hub can answer every request with a
// tag-ack. A non-nil err (a field of the wrong JSON type, or a missing, zero or negative `rid`)
// is answered with `bad-msg`. The box stays raw so that a float, a string or a short box is
// `bad-box` from ValidateTag rather than a decode failure. A frame that is not JSON at all never
// gets here: the caller's Envelope decode has already dropped it.
func DecodeTagSet(frame []byte) (TagSet, error) {
	var m TagSet
	err := json.Unmarshal(frame, &m)
	if m.Rid <= 0 {
		// The ack echoes a positive rid, otherwise 0 (never a negative one).
		m.Rid = 0
		err = errBadRid
	}
	return m, err
}

// DecodeTagRm is DecodeTagSet for a tag-rm frame (a missing or non-positive `id` is also bad-msg).
func DecodeTagRm(frame []byte) (TagRm, error) {
	var m TagRm
	err := json.Unmarshal(frame, &m)
	if m.Rid <= 0 {
		m.Rid = 0
		err = errBadRid
	} else if err == nil && m.ID <= 0 {
		err = errBadRid
	}
	return m, err
}

type tagDecodeError string

func (e tagDecodeError) Error() string { return string(e) }

const errBadRid = tagDecodeError("tag request needs a positive rid (and id)")

// BoxCheck validates a decoded JSON box (spec §3.2): v is what encoding/json gives for the box
// value into an `any`, so a valid box is a []any of six float64. It returns the six integers
// [x0 y0 z0 x1 y1 z1] and "" when valid, otherwise a zero box and TagErrBadBox. height is the
// world's height (y ∈ [0, height−1]). The TS twin is boxError in src/net/geotag-box.ts; both
// load src/net/geotag-box.vectors.json.
func BoxCheck(v any, height int) ([6]int32, string) {
	var box [6]int32
	arr, ok := v.([]any)
	if !ok || len(arr) != 6 {
		return box, TagErrBadBox
	}
	var n [6]int
	for i, e := range arr {
		f, ok := e.(float64)
		// NaN fails f != Trunc(f); the range test also rejects ±Inf and any huge value.
		if !ok || f != math.Trunc(f) || f < 0 || f > 1<<20 {
			return box, TagErrBadBox
		}
		n[i] = int(f)
	}
	x0, y0, z0, x1, y1, z1 := n[0], n[1], n[2], n[3], n[4], n[5]
	switch {
	case x0 >= WorldSize || x1 >= WorldSize || z0 >= WorldSize || z1 >= WorldSize:
		return box, TagErrBadBox
	case y0 >= height || y1 >= height:
		return box, TagErrBadBox
	case y0 > y1 || z0 > z1:
		return box, TagErrBadBox
	case BoxSpanX([6]int32{int32(x0), 0, 0, int32(x1), 0, 0}) > MaxBoxSpan:
		return box, TagErrBadBox
	case y1-y0+1 > MaxBoxSpan || z1-z0+1 > MaxBoxSpan:
		return box, TagErrBadBox
	}
	for i := range n {
		box[i] = int32(n[i])
	}
	return box, ""
}

// BoxSpanX is the x extent of a (valid-range) box in blocks, seam boxes (x0 > x1) included:
// ((x1 − x0 + 512) mod 512) + 1.
func BoxSpanX(b [6]int32) int {
	return int((b[3]-b[0]+WorldSize)%WorldSize) + 1
}

// BoxJSON is the wire form of a box, for a TagSet.Box.
func BoxJSON(b [6]int32) json.RawMessage {
	out, _ := json.Marshal(b)
	return out
}

// TagFields is the validated, normalised content of a tag-set.
type TagFields struct {
	Type    string
	Key     string
	Box     [6]int32
	Visible bool
	Label   string
	// Data is the compacted JSON object, never empty (`{}` when the message had none).
	Data []byte
}

// ValidateTag checks a tag-set's content (spec §3.1–3.3) and returns it normalised, or a
// TagErr… code and a zero TagFields. Order: type, key, box, label, data (bad-data before
// too-big). Ownership, revision and the caps are the hub's: this is pure.
func ValidateTag(m TagSet, height int) (TagFields, string) {
	var f TagFields
	if !tagTypeRule.MatchString(m.Type) {
		return f, TagErrBadType
	}
	if m.Key != "" && !tagKeyRule.MatchString(m.Key) {
		return f, TagErrBadKey
	}
	var raw any
	if len(m.Box) == 0 || json.Unmarshal(m.Box, &raw) != nil {
		return f, TagErrBadBox
	}
	box, code := BoxCheck(raw, height)
	if code != "" {
		return f, code
	}
	if !tagLabelRule.MatchString(m.Label) {
		return f, TagErrBadLabel
	}
	data, code := compactTagData(m.Data)
	if code != "" {
		return f, code
	}
	return TagFields{Type: m.Type, Key: m.Key, Box: box, Visible: m.Visible, Label: m.Label, Data: data}, ""
}

// compactTagData returns data compacted, `{}` when absent, bad-data when it is not valid UTF-8 or not
// a JSON object (including an explicit null) and too-big above MaxTagData bytes once compacted.
func compactTagData(data json.RawMessage) ([]byte, string) {
	if len(data) == 0 {
		return []byte(`{}`), ""
	}
	// json.Valid accepts raw invalid UTF-8 inside a string, and a text frame carrying it makes a
	// browser close the socket (code 1007), so every site client joining the world would be
	// dropped. utf8.Valid comes first.
	if !utf8.Valid(data) || !json.Valid(data) {
		return nil, TagErrBadData
	}
	var buf bytes.Buffer
	if err := json.Compact(&buf, data); err != nil {
		return nil, TagErrBadData
	}
	out := buf.Bytes()
	if out[0] != '{' {
		return nil, TagErrBadData
	}
	if len(out) > MaxTagData {
		return nil, TagErrTooBig
	}
	return out, ""
}
