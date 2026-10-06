package proto

import (
	"bytes"
	"encoding/json"
)

// Marshal encodes a wire message the way every frame must be encoded: with HTML escaping off,
// so a tag's `data` of 4 KiB is about 4 KiB on the wire (the default encoder turns <, > and &
// into six-byte \u00xx escapes). The result is the same JSON value, so no reader changes. The
// hub's enc() and the Tag/Tags marshallers all go through here.
func Marshal(v any) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(buf.Bytes(), []byte("\n")), nil
}
