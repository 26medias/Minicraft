// Package proto holds the multiplayer wire protocol (spec §5): message structs, close codes, op
// validation, name keys and the snapshot codec. The JSON field names are the contract with the
// TS client in src/net/protocol.ts; testdata/msg-*.json pins them.
package proto

import "encoding/json"

// Protocol version. The server accepts a hello whose proto is in [MinProto, MaxProto].
const (
	Proto    = 1
	MinProto = 1
	MaxProto = 1
)

// Limits (spec §5).
const (
	MaxOpsPerEdit = 2000
	// MaxExtrasBytes: a larger extras is ignored. The stored extras ride in the welcome, a Send
	// counted against the 1 MiB queue cap, so an unbounded one would 4002 every later join.
	MaxExtrasBytes = 256 << 10
	WorldSize      = 512 // 0 ≤ x, z < WorldSize
	// MaxVoiceDataBytes: a `voice` whose data is larger is dropped. An SDP offer is a few KiB.
	MaxVoiceDataBytes = 16 << 10
	// FirstPlayerID: player ids start at 1, so `by,omitempty` never drops a real id.
	FirstPlayerID = 1
)

// Close and error codes (spec §5).
const (
	CloseReplaced       = 4001 // a newer connection from this browser took over
	CloseSlow           = 4002 // the send queue filled up
	CloseResync         = 4003 // the server rejected a batch
	CloseProto          = 4004 // proto version out of range
	CloseGenUnsupported = 4005 // generator version not supported
	CloseUnknownWorld   = 4006 // the world doesn't exist
	CloseBadToken       = 4007 // wrong token
	CloseBadName        = 4008 // name failed the name rule
	CloseNameTaken      = 4009 // the name is online from another browser
	CloseModOff         = 4010 // the world's mod switch went off (spec C §5); a mod host leaves the world
)

// Message types (the "t" field).
const (
	THello   = "hello"
	TPos     = "pos"
	TPing    = "ping"
	TEdit    = "edit"
	TFx      = "fx"
	TExtras  = "extras"
	TLeaving = "leaving"
	TVoice   = "voice"
	TVstate  = "vstate"
	TWelcome = "welcome"
	TTick    = "tick"
	TJoin    = "join"
	TLeft    = "left"
	TError   = "error"
	TTagSet  = "tag-set"
	TTagRm   = "tag-rm"
	TTagAck  = "tag-ack"
	TTags    = "tags"
	TTag     = "tag"
	TTagGone = "tag-gone"
	// Kingdoms (kingdoms spec §5), server → client only.
	TKingdom     = "kingdom"
	TKingdomGone = "kingdom-gone"
	TDeny        = "deny"
)

// Spawn modes (spec §7.2).
const (
	SpawnFirst  = "first"
	SpawnReturn = "return"
	SpawnNear   = "near"
)

// Op is one cell write: x, y, z, id, fluid (raw fluidMeta: 0 = none/source, 0x80|d = flow at
// distance d), color (0 = none, else 0x1000000|rgb). It marshals as a 6-number JSON array.
type Op [6]int32

// Envelope reads only the message type, to dispatch on.
type Envelope struct {
	T string `json:"t"`
}

// ── client → server ──

type Hello struct {
	T      string `json:"t"`
	World  string `json:"world"`
	Name   string `json:"name"`
	Skin   string `json:"skin"`
	Bid    string `json:"bid"`
	Proto  int    `json:"proto"`
	Gen    int    `json:"gen"`
	Resume bool   `json:"resume"`
	// Ver is the client build version (src/net/protocol.ts CLIENT_VERSION). Missing counts as 0.
	Ver int `json:"ver"`
	// Bot marks a bot connection (spec §4). Only true is sent.
	Bot bool `json:"bot,omitempty"`
	// Tags opts in to geotags: only true is sent. A server that supports tags then answers with
	// Welcome.Tags and the tag frames; an older server ignores the field.
	Tags bool `json:"tags,omitempty"`
	// Mod names the mod a host joins as (spec C §5). Only the mod host sends it, with the mod token.
	Mod string `json:"mod,omitempty"`
}

type Pos struct {
	T     string  `json:"t"`
	X     float64 `json:"x"`
	Y     float64 `json:"y"`
	Z     float64 `json:"z"`
	Yaw   float64 `json:"yaw"`
	Pitch float64 `json:"pitch"`
}

// Ping is sent both ways (spec §3.1).
type Ping struct {
	T string `json:"t"`
}

// Edit is a client batch; the server echoes it to everyone as EditOut (same "t").
type Edit struct {
	T   string `json:"t"`
	Cid int64  `json:"cid"`
	Ops []Op   `json:"ops"`
}

// Fx is cosmetic (kind: prime|boom|firework|mine|mine-stop). By is set by the server on relay.
// Dur is a `mine`'s full mining time in ms; receivers animate the cracks from it. Tool (the miner's
// pickaxe tier) and Face (the aimed face, one of ValidFxFace's six) are only sent with a multi-block
// Tool, so a friend can crack the whole area; the relay strips a Face ValidFxFace rejects (and its
// Tool with it — see world.go CmdFx), so no arbitrary string reaches other clients.
type Fx struct {
	T    string `json:"t"`
	Kind string `json:"kind"`
	X    int    `json:"x"`
	Y    int    `json:"y"`
	Z    int    `json:"z"`
	Tier int    `json:"tier,omitempty"`
	Dur  int    `json:"dur,omitempty"`
	By   int    `json:"by,omitempty"`
	Tool int    `json:"tool,omitempty"`
	Face string `json:"face,omitempty"`
}

// Extras carries {inventory, tools, hotbar, selected}, opaque to the server.
type Extras struct {
	T    string          `json:"t"`
	Data json.RawMessage `json:"data"`
}

// Leaving announces the sender's play-time countdown (spec §7.4). By is set on relay.
type Leaving struct {
	T           string `json:"t"`
	SecondsLeft int    `json:"secondsLeft"`
	By          int    `json:"by,omitempty"`
}

// Voice is WebRTC signalling between two players (docs/voice.md). The client sends To (the
// player it is for); the server relays it to that player only, with By set and To cleared. Kind is
// one of ValidVoiceKind's; Data is opaque to the server (an SDP or an ICE candidate, with the
// offerer's session id), capped at MaxVoiceDataBytes.
type Voice struct {
	T    string          `json:"t"`
	To   int             `json:"to,omitempty"`
	By   int             `json:"by,omitempty"`
	Kind string          `json:"kind"`
	Data json.RawMessage `json:"data,omitempty"`
}

// Voice kinds: req asks the receiver to (re)start the pair with an offer.
const (
	VoiceReq    = "req"
	VoiceOffer  = "offer"
	VoiceAnswer = "answer"
	VoiceIce    = "ice"
)

// ValidVoiceKind reports whether k is one of the four voice kinds.
func ValidVoiceKind(k string) bool {
	return k == VoiceReq || k == VoiceOffer || k == VoiceAnswer || k == VoiceIce
}

// Vstate is a player's voice state. Ready: voice is turned on in their game menu (they hear the
// others and take part in the WebRTC mesh). On: they stream their microphone (the V key); On implies
// Ready. The server keeps both per player (PlayerInfo.VoiceReady, PlayerInfo.Voice) and relays a
// change to the others with By set.
type Vstate struct {
	T     string `json:"t"`
	On    bool   `json:"on"`
	Ready bool   `json:"ready"`
	By    int    `json:"by,omitempty"`
}

// TagSet creates or replaces a geotag (spec §3.5). Rid is the client's request id (> 0), echoed in
// the TagAck. ID is 0 for "create" (ids are positive); a Key that the sender already has replaces
// that tag. Box is kept raw so a malformed one is `bad-box` rather than a decode error: see
// DecodeTagSet and ValidateTag. Visible, Label and Data are optional (a replace is total: omitted
// means false, "" and {}). ExpectRev is 0 for "no check" (revisions start at 1).
type TagSet struct {
	T         string          `json:"t"`
	Rid       int64           `json:"rid"`
	ID        int64           `json:"id,omitempty"`
	Type      string          `json:"type"`
	Key       string          `json:"key,omitempty"`
	Box       json.RawMessage `json:"box"`
	Visible   bool            `json:"visible,omitempty"`
	Label     string          `json:"label,omitempty"`
	Data      json.RawMessage `json:"data,omitempty"`
	ExpectRev int64           `json:"expectRev,omitempty"`
}

// TagRm removes the sender's own tag.
type TagRm struct {
	T   string `json:"t"`
	Rid int64  `json:"rid"`
	ID  int64  `json:"id"`
}

// ── server → client ──

type Welcome struct {
	T          string          `json:"t"`
	You        int             `json:"you"`
	World      WorldInfo       `json:"world"`
	Spawn      Spawn           `json:"spawn"`
	Extras     json.RawMessage `json:"extras"`
	Players    []PlayerInfo    `json:"players"`
	Seq        uint32          `json:"seq"`
	CatalogMax int             `json:"catalogMax"`
	// Tags is the geotag limits, sent only to a client whose hello had tags: true.
	Tags *TagLimits `json:"tags,omitempty"`
	// Kingdoms is every kingdom of the world (kingdoms spec §5). Never nil: always an array, so a
	// client tells this server from an old one (which sends no kingdoms) by the field's presence.
	Kingdoms []Kingdom `json:"kingdoms"`
	// YouKey is the receiver's own NameKey: the client matches its kingdom by it, never by a key it
	// computes (JS and Go case-fold some names differently).
	YouKey string `json:"youKey"`
	// Mods lists the mods the world switch enables, Hosts the ones with a host process seen in the
	// last 15 s (spec C §5). Never nil: always arrays (no omitempty), so a null never reaches a client.
	Mods  []string `json:"mods"`
	Hosts []string `json:"hosts"`
}

type WorldInfo struct {
	UUID     string `json:"uuid"`
	Name     string `json:"name"`
	Seed     int64  `json:"seed"`
	Gen      int    `json:"gen"`
	Height   int    `json:"height"`
	MustMine bool   `json:"mustMine"`
}

// Spawn: Mode is first|return|near; Target is the player id for near.
type Spawn struct {
	Mode   string  `json:"mode"`
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Z      float64 `json:"z"`
	Yaw    float64 `json:"yaw"`
	Pitch  float64 `json:"pitch"`
	Target int     `json:"target,omitempty"`
}

type PlayerInfo struct {
	ID    int     `json:"id"`
	Name  string  `json:"name"`
	Skin  string  `json:"skin"`
	X     float64 `json:"x"`
	Y     float64 `json:"y"`
	Z     float64 `json:"z"`
	Yaw   float64 `json:"yaw"`
	Pitch float64 `json:"pitch"`
	// HasPos is false for a player who joined but has not sent `pos` yet: x..pitch are then
	// meaningless and the client does not place the avatar until the first tick.
	HasPos bool `json:"hasPos"`
	// Bot marks a bot player (spec §4). Only true is sent.
	Bot bool `json:"bot,omitempty"`
	// Voice is true while the player streams their microphone (see Vstate). Only true is sent.
	Voice bool `json:"voice,omitempty"`
	// VoiceReady is true while the player has voice turned on (see Vstate). Only true is sent.
	VoiceReady bool `json:"voiceReady,omitempty"`
	// Key is the player's NameKey (spec C §5): the mod host and the browsers match players by it.
	Key string `json:"key,omitempty"`
}

// EditOut is the server-ordered edit sent to everyone, author included.
type EditOut struct {
	T   string `json:"t"`
	Seq uint32 `json:"seq"`
	By  int    `json:"by"`
	Cid int64  `json:"cid,omitempty"`
	Ops []Op   `json:"ops"`
}

// Tick: poses are [id, x, y, z, yaw, pitch]; x/y/z rounded to 0.01, yaw/pitch to 0.001.
type Tick struct {
	T     string       `json:"t"`
	Poses [][6]float64 `json:"poses"`
}

type Join struct {
	T    string `json:"t"`
	ID   int    `json:"id"`
	Name string `json:"name"`
	Skin string `json:"skin"`
	// Bot marks a bot player (spec §4). Only true is sent.
	Bot bool `json:"bot,omitempty"`
	// Key is the player's NameKey (spec C §5).
	Key string `json:"key,omitempty"`
}

type Left struct {
	T  string `json:"t"`
	ID int    `json:"id"`
}

type ErrorMsg struct {
	T       string `json:"t"`
	Code    int    `json:"code"`
	Message string `json:"message"`
	// Min is the server's minimum client version (spec §4), sent only with the "outdated" refusal.
	Min int `json:"min,omitempty"`
}

// Tag is one geotag as it travels (spec §3.1): the tags pages, the tag upsert and the tag-ack body.
// Box is [x0 y0 z0 x1 y1 z1]; x0 > x1 is a box across the east–west seam. Tagger is the tagger's
// NameKey, By their display name. Data is always a JSON object: a nil Data marshals as {} (see
// Tag.MarshalJSON in tags.go).
type Tag struct {
	ID      int64           `json:"id"`
	Type    string          `json:"type"`
	Key     string          `json:"key"`
	Box     [6]int32        `json:"box"`
	Visible bool            `json:"visible"`
	Label   string          `json:"label"`
	Tagger  string          `json:"tagger"`
	By      string          `json:"by"`
	Rev     int64           `json:"rev"`
	Created int64           `json:"created"`
	Updated int64           `json:"updated"`
	Data    json.RawMessage `json:"data"`
}

// TagAck answers every TagSet and TagRm. On success Ok is true and Tag is the stored tag; on a
// rejection Err is one of the TagErr… codes (the connection stays open).
type TagAck struct {
	T   string `json:"t"`
	Rid int64  `json:"rid"`
	Ok  bool   `json:"ok"`
	Tag *Tag   `json:"tag,omitempty"`
	Err string `json:"err,omitempty"`
}

// Tags is one page of the join's full tag list (≤ MaxTagPageBytes). Last is true on the final
// page, which may be empty (`tags: []`, never null: see Tags.MarshalJSON).
type Tags struct {
	T    string `json:"t"`
	Tags []Tag  `json:"tags"`
	Last bool   `json:"last"`
}

// TagMsg is an upsert of one tag, to every opted-in client entitled to see its new state.
type TagMsg struct {
	T   string `json:"t"`
	Tag Tag    `json:"tag"`
}

// TagGone removes a tag from the clients that could have seen it.
type TagGone struct {
	T  string `json:"t"`
	ID int64  `json:"id"`
}

// Kingdom is one kingdom as it travels (kingdoms spec §4.2). Owner is the owner's NameKey; Name and
// Skin are the owner's display name and skin when the treasure was placed. X, Y, Z is the treasure
// cell; Box is [x0 y0 z0 x1 y1 z1], inclusive, x0 > x1 across the east–west seam. Created is unix ms.
type Kingdom struct {
	Owner   string   `json:"owner"`
	Name    string   `json:"name"`
	Skin    string   `json:"skin"`
	X       int      `json:"x"`
	Y       int      `json:"y"`
	Z       int      `json:"z"`
	Box     [6]int32 `json:"box"`
	Created int64    `json:"created"`
}

// KingdomMsg announces a new (or moved) kingdom to everyone, before the edit that placed its treasure.
type KingdomMsg struct {
	T       string  `json:"t"`
	Kingdom Kingdom `json:"kingdom"`
}

// KingdomGone ends a kingdom (its treasure cell changed), before the edit that changed it.
type KingdomGone struct {
	T     string `json:"t"`
	Owner string `json:"owner"`
}

// Deny lists the cells of an edit batch's denied ops, sent to the sender only. It never closes the
// connection.
type Deny struct {
	T     string   `json:"t"`
	Cid   int64    `json:"cid"`
	Cells [][3]int `json:"cells"`
}

// TagLimits is Welcome.Tags: the numbers of MaxTags… and MaxTagData.
type TagLimits struct {
	MaxPerWorld    int `json:"maxPerWorld"`
	MaxPerTagger   int `json:"maxPerTagger"`
	MaxData        int `json:"maxData"`
	MaxBytesWorld  int `json:"maxBytesWorld"`
	MaxBytesTagger int `json:"maxBytesTagger"`
}

// ── HTTP ──

// WorldListing is one row of GET /worlds.
type WorldListing struct {
	UUID      string         `json:"uuid"`
	Name      string         `json:"name"`
	MustMine  bool           `json:"mustMine"`
	CreatedAt int64          `json:"createdAt"`
	Online    []OnlinePlayer `json:"online"`
	// Mods lists the mods the world switch enables (spec C §5). The server always sends an array.
	Mods []string `json:"mods"`
}

type OnlinePlayer struct {
	Name string `json:"name"`
	Skin string `json:"skin"`
}
