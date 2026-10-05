package net

import (
	"encoding/json"

	"minicraft/server/internal/proto"
)

// maxTagFrame is the largest tag-set or tag-rm frame the connection decodes and queues: 16 KiB. A legal tag-set
// is far smaller (its data is at most 4,096 compacted bytes); the margin leaves room for a pretty-printed one.
// A bigger frame is answered without reaching the hub: the hub inbox holds 4,096 commands and the read limit is
// 4 MiB, so queuing bodies for the validator to reject would park hundreds of MiB in front of it.
const maxTagFrame = 16 << 10

// echoRid is the rid an ack carries: the frame's when it is positive, else 0 (spec §8).
func echoRid(rid int64) int64 {
	if rid < 0 {
		return 0
	}
	return rid
}

// peekRid reads only the rid of a frame too big to decode. The body is scanned by the JSON reader, but nothing
// except the rid is kept, so no memory proportional to the body is allocated. A missing, non-integer or
// negative rid is 0.
func peekRid(b []byte) int64 {
	var r struct {
		Rid int64 `json:"rid"`
	}
	_ = json.Unmarshal(b, &r)
	return echoRid(r.Rid)
}

// tagSetOf decodes a tag-set frame for the hub. The second result is the verdict the connection already
// reached ("" when it has none): bad-msg when C1's decoder rejects the frame, too-big when it is over
// maxTagFrame (then it is not decoded at all and the message carries only its rid).
func tagSetOf(b []byte) (proto.TagSet, string) {
	if len(b) > maxTagFrame {
		return proto.TagSet{Rid: peekRid(b)}, proto.TagErrTooBig
	}
	m, err := proto.DecodeTagSet(b)
	if err != nil {
		m.Rid = echoRid(m.Rid)
		return m, proto.TagErrBadMsg
	}
	return m, ""
}

// tagRmOf is tagSetOf for a tag-rm frame. A tag-rm is about 40 bytes, so one over maxTagFrame is bad-msg.
func tagRmOf(b []byte) (proto.TagRm, string) {
	if len(b) > maxTagFrame {
		return proto.TagRm{Rid: peekRid(b)}, proto.TagErrBadMsg
	}
	m, err := proto.DecodeTagRm(b)
	if err != nil {
		m.Rid = echoRid(m.Rid)
		return m, proto.TagErrBadMsg
	}
	return m, ""
}
