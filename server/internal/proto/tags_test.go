package proto

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// boxVectorsPath is the file src/net/geotag-box.test.ts loads too: one set of box cases, two
// implementations (BoxCheck here, boxError there), so they cannot drift.
var boxVectorsPath = filepath.Join("..", "..", "..", "src", "net", "geotag-box.vectors.json")

type boxVector struct {
	Name   string          `json:"name"`
	Box    json.RawMessage `json:"box"`
	Height int             `json:"height"`
	Err    *string         `json:"err"`
	SpanX  *int            `json:"spanX"`
}

func loadBoxVectors(t *testing.T) []boxVector {
	t.Helper()
	b, err := os.ReadFile(boxVectorsPath)
	if err != nil {
		t.Fatalf("box vectors missing: %v", err)
	}
	var vs []boxVector
	if err := json.Unmarshal(b, &vs); err != nil {
		t.Fatal(err)
	}
	if len(vs) < 40 {
		t.Fatalf("only %d box vectors", len(vs))
	}
	return vs
}

func TestBoxVectors(t *testing.T) {
	for _, v := range loadBoxVectors(t) {
		t.Run(v.Name, func(t *testing.T) {
			var raw any
			if err := json.Unmarshal(v.Box, &raw); err != nil {
				t.Fatal(err)
			}
			box, code := BoxCheck(raw, v.Height)
			want := ""
			if v.Err != nil {
				want = *v.Err
			}
			if code != want {
				t.Fatalf("BoxCheck(%s, %d) = %q, want %q", v.Box, v.Height, code, want)
			}
			if code != "" && box != ([6]int32{}) {
				t.Fatalf("a rejected box must come back zero, got %v", box)
			}
			if v.SpanX != nil {
				if got := BoxSpanX(box); got != *v.SpanX {
					t.Fatalf("BoxSpanX(%v) = %d, want %d", box, got, *v.SpanX)
				}
			}
			// ValidateTag reaches the same verdict through the wire path.
			f, vcode := ValidateTag(TagSet{Type: "road", Box: v.Box}, v.Height)
			if vcode != want {
				t.Fatalf("ValidateTag box verdict = %q, want %q", vcode, want)
			}
			if want == "" && f.Box != box {
				t.Fatalf("ValidateTag box = %v, want %v", f.Box, box)
			}
		})
	}
}

func okSet() TagSet {
	return TagSet{T: TTagSet, Rid: 1, Type: "road", Box: BoxJSON([6]int32{1, 2, 3, 4, 5, 6})}
}

func TestValidateTagNormalises(t *testing.T) {
	f, code := ValidateTag(okSet(), 256)
	if code != "" {
		t.Fatalf("code = %q", code)
	}
	if string(f.Data) != `{}` || f.Visible || f.Label != "" || f.Key != "" || f.Type != "road" || f.Box != [6]int32{1, 2, 3, 4, 5, 6} {
		t.Fatalf("fields = %+v", f)
	}
	m := okSet()
	m.Data = json.RawMessage("{ \"a\" : [ 1, 2 ],\n \"b\": \"x\" }")
	m.Visible, m.Key, m.Label = true, "city-1/seg-3/road", "Main St"
	f, code = ValidateTag(m, 256)
	if code != "" || string(f.Data) != `{"a":[1,2],"b":"x"}` || !f.Visible || f.Key != m.Key || f.Label != "Main St" {
		t.Fatalf("code=%q fields=%+v", code, f)
	}
}

// Compaction must not re-escape: "<" in data is stored (and counted against the 4 KiB) as one byte.
func TestValidateTagKeepsHTMLCharsInData(t *testing.T) {
	m := okSet()
	m.Data = json.RawMessage(`{"a": "<b>&"}`)
	f, code := ValidateTag(m, 256)
	if code != "" || string(f.Data) != `{"a":"<b>&"}` {
		t.Fatalf("code=%q data=%s", code, f.Data)
	}
}

func TestValidateTagCodes(t *testing.T) {
	cases := []struct {
		name string
		edit func(m *TagSet)
		want string
	}{
		{"type empty", func(m *TagSet) { m.Type = "" }, TagErrBadType},
		{"type upper case", func(m *TagSet) { m.Type = "Road" }, TagErrBadType},
		{"type underscore", func(m *TagSet) { m.Type = "road_end" }, TagErrBadType},
		{"type 25 chars", func(m *TagSet) { m.Type = strings.Repeat("a", 25) }, TagErrBadType},
		{"type 24 chars ok", func(m *TagSet) { m.Type = strings.Repeat("a", 24) }, ""},
		{"type with digits and dash ok", func(m *TagSet) { m.Type = "road-end2" }, ""},
		{"type trailing newline", func(m *TagSet) { m.Type = "road\n" }, TagErrBadType},
		{"key space", func(m *TagSet) { m.Key = "a b" }, TagErrBadKey},
		{"key 65 chars", func(m *TagSet) { m.Key = strings.Repeat("k", 65) }, TagErrBadKey},
		{"key 64 chars ok", func(m *TagSet) { m.Key = strings.Repeat("k", 64) }, ""},
		{"key punctuation ok", func(m *TagSet) { m.Key = "Town-1/seg.3:road_x" }, ""},
		{"key with unicode", func(m *TagSet) { m.Key = "caf\U000000e9" }, TagErrBadKey},
		{"key empty ok", func(m *TagSet) { m.Key = "" }, ""},
		{"box missing", func(m *TagSet) { m.Box = nil }, TagErrBadBox},
		{"box float", func(m *TagSet) { m.Box = json.RawMessage(`[1.5,2,3,4,5,6]`) }, TagErrBadBox},
		{"box not json", func(m *TagSet) { m.Box = json.RawMessage(`[1,2`) }, TagErrBadBox},
		{"label 33 runes", func(m *TagSet) { m.Label = strings.Repeat("a", 33) }, TagErrBadLabel},
		{"label 32 runes ok", func(m *TagSet) { m.Label = strings.Repeat("\U000000e9", 32) }, ""},
		{"label 32 runes multibyte ok", func(m *TagSet) { m.Label = strings.Repeat("\U00004e2d", 32) }, ""},
		{"label emoji", func(m *TagSet) { m.Label = "hi \U0001F600" }, TagErrBadLabel},
		{"label control char", func(m *TagSet) { m.Label = "a\tb" }, TagErrBadLabel},
		{"label newline", func(m *TagSet) { m.Label = "a\nb" }, TagErrBadLabel},
		{"label markup", func(m *TagSet) { m.Label = "<b>x</b>" }, TagErrBadLabel},
		{"label quote", func(m *TagSet) { m.Label = `say "hi"` }, TagErrBadLabel},
		{"label invalid utf-8", func(m *TagSet) { m.Label = "a\xffb" }, TagErrBadLabel},
		{"label every allowed punctuation", func(m *TagSet) { m.Label = "A1 .,:;'#()/&+-" }, ""},
		{"data array", func(m *TagSet) { m.Data = json.RawMessage(`[1]`) }, TagErrBadData},
		{"data string", func(m *TagSet) { m.Data = json.RawMessage(`"x"`) }, TagErrBadData},
		{"data number", func(m *TagSet) { m.Data = json.RawMessage(`5`) }, TagErrBadData},
		{"data null", func(m *TagSet) { m.Data = json.RawMessage(`null`) }, TagErrBadData},
		{"data not json", func(m *TagSet) { m.Data = json.RawMessage(`{"a":`) }, TagErrBadData},
		{"data invalid utf-8", func(m *TagSet) { m.Data = json.RawMessage("{\"a\":\"x\xff\xfey\"}") }, TagErrBadData},
		{"data invalid utf-8 in a key", func(m *TagSet) { m.Data = json.RawMessage("{\"\xc3\":1}") }, TagErrBadData},
		{"data escaped \\u00ff ok", func(m *TagSet) { m.Data = json.RawMessage(`{"a":"\u00ff caf\u00e9 \u4e2d","b":"\u00e9\u4e2d"}`) }, ""},
		// An interpreted string, so the bytes that reach the validator are real UTF-8 (the raw-string row above
		// only carries six-character JSON escapes). Red on: a check that rejects every raw non-ASCII byte.
		{"data real multibyte utf-8 ok", func(m *TagSet) { m.Data = json.RawMessage("{\"a\":\"café 中\",\"é\":1}") }, ""},
		{"data 4096 bytes ok", func(m *TagSet) { m.Data = dataOfSize(MaxTagData) }, ""},
		{"data 4097 bytes", func(m *TagSet) { m.Data = dataOfSize(MaxTagData + 1) }, TagErrTooBig},
		{"data 4097 bytes only before compacting ok", func(m *TagSet) {
			m.Data = json.RawMessage(`{"a":` + strings.Repeat(" ", 5000) + `1}`)
		}, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			m := okSet()
			c.edit(&m)
			_, got := ValidateTag(m, 256)
			if got != c.want {
				t.Fatalf("code = %q, want %q", got, c.want)
			}
		})
	}
}

// dataOfSize is a compact JSON object of exactly n bytes.
func dataOfSize(n int) json.RawMessage {
	const head, tail = `{"a":"`, `"}`
	return json.RawMessage(head + strings.Repeat("x", n-len(head)-len(tail)) + tail)
}

func TestValidateTagReportsTheFirstFailureInOrder(t *testing.T) {
	m := TagSet{Type: "BAD", Key: "bad key", Box: json.RawMessage(`[1]`), Label: "<", Data: json.RawMessage(`[]`)}
	for _, want := range []string{TagErrBadType, TagErrBadKey, TagErrBadBox, TagErrBadLabel, TagErrBadData} {
		_, got := ValidateTag(m, 256)
		if got != want {
			t.Fatalf("code = %q, want %q", got, want)
		}
		switch want {
		case TagErrBadType:
			m.Type = "road"
		case TagErrBadKey:
			m.Key = "k"
		case TagErrBadBox:
			m.Box = BoxJSON([6]int32{1, 2, 3, 4, 5, 6})
		case TagErrBadLabel:
			m.Label = "ok"
		}
	}
}

func TestDecodeTagSetIsLenient(t *testing.T) {
	// A well-formed frame decodes with its box raw.
	m, err := DecodeTagSet([]byte(`{"t":"tag-set","rid":7,"type":"road","box":[1,2,3,4,5,6],"visible":true}`))
	if err != nil || m.Rid != 7 || !m.Visible || string(m.Box) != `[1,2,3,4,5,6]` {
		t.Fatalf("m=%+v err=%v", m, err)
	}
	// A float box decodes: it is bad-box later, from ValidateTag, not bad-msg here.
	m, err = DecodeTagSet([]byte(`{"t":"tag-set","rid":8,"type":"road","box":[1.5,2,3,4,5,6]}`))
	if err != nil || m.Rid != 8 {
		t.Fatalf("float box: m=%+v err=%v", m, err)
	}
	if _, code := ValidateTag(m, 256); code != TagErrBadBox {
		t.Fatalf("code = %q", code)
	}
	// A field of the wrong JSON type is an error, but the rid survives so the ack can carry it.
	for _, frame := range []string{
		`{"t":"tag-set","rid":9,"type":5,"box":[1,2,3,4,5,6]}`,
		`{"t":"tag-set","rid":9,"type":"road","box":[1,2,3,4,5,6],"visible":"yes"}`,
		`{"t":"tag-set","rid":9,"type":"road","box":[1,2,3,4,5,6],"label":["x"]}`,
		`{"t":"tag-set","rid":9,"type":"road","box":[1,2,3,4,5,6],"id":"7"}`,
	} {
		m, err := DecodeTagSet([]byte(frame))
		if err == nil || m.Rid != 9 {
			t.Fatalf("%s: rid=%d err=%v, want an error with rid 9", frame, m.Rid, err)
		}
	}
	// A missing, zero, negative or non-numeric rid is an error with rid 0.
	for _, frame := range []string{
		`{"t":"tag-set","type":"road","box":[1,2,3,4,5,6]}`,
		`{"t":"tag-set","rid":0,"type":"road","box":[1,2,3,4,5,6]}`,
		`{"t":"tag-set","rid":-3,"type":"road","box":[1,2,3,4,5,6]}`,
		`{"t":"tag-set","rid":"3","type":"road","box":[1,2,3,4,5,6]}`,
	} {
		m, err := DecodeTagSet([]byte(frame))
		if err == nil || m.Rid != 0 {
			t.Fatalf("%s: rid=%d err=%v, want an error with rid 0", frame, m.Rid, err)
		}
	}
	// A negative rid is 0 in the returned message even when another field is also wrong, so the
	// hub never echoes it.
	if m, err := DecodeTagSet([]byte(`{"t":"tag-set","rid":-3,"type":5,"box":[1,2,3,4,5,6]}`)); err == nil || m.Rid != 0 {
		t.Fatalf("negative rid with a bad field: rid=%d err=%v, want an error with rid 0", m.Rid, err)
	}
}

func TestDecodeTagRm(t *testing.T) {
	m, err := DecodeTagRm([]byte(`{"t":"tag-rm","rid":4,"id":42}`))
	if err != nil || m.Rid != 4 || m.ID != 42 {
		t.Fatalf("m=%+v err=%v", m, err)
	}
	// Without a positive id (or a positive rid) it is bad-msg; a positive rid is still echoed.
	for _, frame := range []string{`{"t":"tag-rm","rid":4}`, `{"t":"tag-rm","rid":4,"id":0}`, `{"t":"tag-rm","rid":4,"id":-1}`, `{"t":"tag-rm","rid":4,"id":"x"}`} {
		if m, err := DecodeTagRm([]byte(frame)); err == nil || m.Rid != 4 {
			t.Fatalf("%s: rid=%d err=%v, want an error with rid 4", frame, m.Rid, err)
		}
	}
	for _, frame := range []string{`{"t":"tag-rm","id":42}`, `{"t":"tag-rm","rid":-2,"id":42}`} {
		if m, err := DecodeTagRm([]byte(frame)); err == nil || m.Rid != 0 {
			t.Fatalf("%s: rid=%d err=%v, want an error with rid 0", frame, m.Rid, err)
		}
	}
}

func TestTagMarshalNormalises(t *testing.T) {
	b, err := json.Marshal(Tag{ID: 1})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), `"data":{}`) || strings.Contains(string(b), "null") {
		t.Fatalf("a Tag with no data must carry {}: %s", b)
	}
	b, _ = json.Marshal(Tag{ID: 1, Data: json.RawMessage{}})
	if !strings.Contains(string(b), `"data":{}`) {
		t.Fatalf("empty data must carry {}: %s", b)
	}
	// Through the pointer in a TagAck and the value in a TagMsg too.
	b, _ = json.Marshal(TagAck{T: TTagAck, Rid: 1, Ok: true, Tag: &Tag{ID: 1}})
	if !strings.Contains(string(b), `"data":{}`) {
		t.Fatalf("ack: %s", b)
	}
	b, _ = json.Marshal(TagMsg{T: TTag, Tag: Tag{ID: 1}})
	if !strings.Contains(string(b), `"data":{}`) {
		t.Fatalf("tag: %s", b)
	}
}

func TestTagsPageMarshalsAnEmptyArray(t *testing.T) {
	for _, page := range []Tags{{T: TTags, Last: true}, {T: TTags, Tags: []Tag{}, Last: true}} {
		b, err := json.Marshal(page)
		if err != nil {
			t.Fatal(err)
		}
		if string(b) != `{"t":"tags","tags":[],"last":true}` {
			t.Fatalf("page = %s", b)
		}
	}
	b, _ := json.Marshal(Tags{T: TTags, Tags: []Tag{{ID: 5}}})
	if !strings.Contains(string(b), `"tags":[{"id":5,`) || !strings.Contains(string(b), `"data":{}`) {
		t.Fatalf("page = %s", b)
	}
}

func TestMarshalDoesNotEscapeHTML(t *testing.T) {
	data := json.RawMessage(`{"note":"a<b>&c"}`)
	for name, v := range map[string]any{
		"tag":    TagMsg{T: TTag, Tag: Tag{ID: 1, Label: "A&B", Data: data}},
		"tags":   Tags{T: TTags, Tags: []Tag{{ID: 1, Label: "A&B", Data: data}}, Last: true},
		"tagack": TagAck{T: TTagAck, Rid: 1, Ok: true, Tag: &Tag{ID: 1, Label: "A&B", Data: data}},
	} {
		b, err := Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Contains(b, []byte(`"a<b>&c"`)) || !bytes.Contains(b, []byte(`"A&B"`)) {
			t.Fatalf("%s: escaped: %s", name, b)
		}
		if bytes.Contains(b, []byte(`\u00`)) || bytes.HasSuffix(b, []byte("\n")) {
			t.Fatalf("%s: stray escape or newline: %q", name, b)
		}
		// The unescaped frame is the same JSON value.
		var back map[string]any
		if err := json.Unmarshal(b, &back); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}
	// A 4 KiB data of "<" is 4 KiB on the wire, not 24 KiB.
	big := json.RawMessage(`{"a":"` + strings.Repeat("<", MaxTagData-8) + `"}`)
	b, _ := Marshal(TagMsg{T: TTag, Tag: Tag{ID: 1, Data: big}})
	if len(b) > MaxTagData+300 {
		t.Fatalf("frame is %d bytes for 4 KiB of data", len(b))
	}
	// The default encoder would have escaped it: the instrument can fail.
	esc, _ := json.Marshal(map[string]string{"a": "<"})
	if string(esc) == `{"a":"<"}` {
		t.Fatal("encoding/json no longer escapes HTML: this test proves nothing")
	}
}

func TestHelloAndWelcomeTagsAreOptional(t *testing.T) {
	b, _ := json.Marshal(Hello{T: THello})
	if strings.Contains(string(b), `"tags"`) {
		t.Fatalf("a hello without tags must not carry the field: %s", b)
	}
	b, _ = json.Marshal(Welcome{T: TWelcome})
	if strings.Contains(string(b), `"tags"`) {
		t.Fatalf("a welcome without tags must not carry the field: %s", b)
	}
	// An old client's hello (no tags) and a newer one's both decode.
	var h Hello
	if err := json.Unmarshal([]byte(`{"t":"hello","world":"w","name":"n","tags":true,"somethingNew":1}`), &h); err != nil || !h.Tags {
		t.Fatalf("h=%+v err=%v", h, err)
	}
	if got := DefaultTagLimits(); got != (TagLimits{4000, 2000, 4096, 2 << 20, 1 << 20}) {
		t.Fatalf("limits = %+v", got)
	}
}

func TestTagWireConstants(t *testing.T) {
	got := []string{TTagSet, TTagRm, TTagAck, TTags, TTag, TTagGone}
	want := []string{"tag-set", "tag-rm", "tag-ack", "tags", "tag", "tag-gone"}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("constant %d = %q, want %q", i, got[i], want[i])
		}
	}
	codes := []string{TagErrDenied, TagErrNotYours, TagErrNoSuchTag, TagErrBadMsg, TagErrBadBox, TagErrBadType,
		TagErrBadKey, TagErrBadLabel, TagErrBadData, TagErrTooBig, TagErrFull, TagErrStale}
	wantCodes := []string{"denied", "not-yours", "no-such-tag", "bad-msg", "bad-box", "bad-type",
		"bad-key", "bad-label", "bad-data", "too-big", "full", "stale"}
	for i := range wantCodes {
		if codes[i] != wantCodes[i] {
			t.Errorf("err code %d = %q, want %q", i, codes[i], wantCodes[i])
		}
	}
}
