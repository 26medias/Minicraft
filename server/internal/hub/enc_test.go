package hub

import (
	"bytes"
	"encoding/json"
	"testing"

	"minicraft/server/internal/proto"
)

// Every outgoing frame is built by enc, and enc must not escape HTML: a geotag's 4 KiB of data
// has to stay about 4 KiB on the wire.
func TestEncDoesNotEscapeHTML(t *testing.T) {
	b := enc(proto.Voice{T: proto.TVoice, By: 1, Kind: proto.VoiceOffer, Data: json.RawMessage(`{"sdp":"a<b>&c"}`)})
	if !bytes.Contains(b, []byte(`a<b>&c`)) || bytes.Contains(b, []byte("\x5cu003c")) || bytes.HasSuffix(b, []byte("\n")) {
		t.Fatalf("enc escaped or added a newline: %q", b)
	}
	b = enc(proto.TagMsg{T: proto.TTag, Tag: proto.Tag{ID: 1, Label: "A&B"}})
	if !bytes.Contains(b, []byte(`"A&B"`)) {
		t.Fatalf("enc escaped a tag label: %q", b)
	}
}
