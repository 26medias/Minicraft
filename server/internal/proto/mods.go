package proto

import (
	"encoding/json"
	"sort"
	"time"
)

// Mod wire (spec C §5): the frames a mod host, the server and the browsers exchange for a mod such
// as Treasure Siege. All additive; Proto stays 1. The JSON names are pinned by testdata/msg-mod*.json.

// Message types (the "t" field).
const (
	TModUp    = "mod-up"
	TModSet   = "mod-set"
	TModLose  = "mod-lose"
	TMod      = "mod"
	TMods     = "mods"
	TModHost  = "mod-host"
	TModReset = "mod-reset"
	TModStore = "mod-store"
	TModAck   = "mod-ack"
)

// ModUp is a browser's report to the mod host (kind: state | craft | code). The server relays it to the
// host with By set; Data is opaque to the server and at most MaxModUpBytes.
type ModUp struct {
	T    string          `json:"t"`
	Mod  string          `json:"mod"`
	Kind string          `json:"kind"`
	Data json.RawMessage `json:"data"`
	By   int             `json:"by,omitempty"`
}

// ModSet is the host's write to the mod storage (scope "" is the world scope). Rid is echoed in the
// ModAck.
type ModSet struct {
	T     string          `json:"t"`
	Mod   string          `json:"mod"`
	Scope string          `json:"scope"`
	Key   string          `json:"key"`
	Value json.RawMessage `json:"value"`
	Rid   int64           `json:"rid"`
}

// ModLose is the host's request to end an owner's kingdom (the treasure fell). Cells are the
// treasure cells the host believes are gone; Note is a short text for the owner.
type ModLose struct {
	T     string   `json:"t"`
	Rid   int64    `json:"rid"`
	Owner string   `json:"owner"`
	Cells [][3]int `json:"cells"`
	Note  string   `json:"note,omitempty"`
}

// ModFrame is the `mod` frame in both directions: N is the host tick number, To the one player it
// is for (0 or absent: everyone), Ev the event list (opaque to the server).
type ModFrame struct {
	T   string          `json:"t"`
	Mod string          `json:"mod"`
	N   int64           `json:"n"`
	To  int             `json:"to,omitempty"`
	Ev  json.RawMessage `json:"ev"`
}

// Mods tells the clients which mods the world switch enables now.
type Mods struct {
	T    string   `json:"t"`
	Mods []string `json:"mods"`
}

// ModHost tells the clients that a mod's host came up or went down.
type ModHost struct {
	T   string `json:"t"`
	Mod string `json:"mod"`
	Up  bool   `json:"up"`
}

// ModReset tells the clients to drop everything they drew for a mod (the host went away or restarted).
type ModReset struct {
	T   string `json:"t"`
	Mod string `json:"mod"`
}

// ModStore is the stored data of one (mod, scope), sent to the host.
type ModStore struct {
	T     string          `json:"t"`
	Mod   string          `json:"mod"`
	Scope string          `json:"scope"`
	Data  json.RawMessage `json:"data"`
}

// ModAck answers every ModSet and ModLose. On a rejection Err is one of the ModErr… codes.
type ModAck struct {
	T   string `json:"t"`
	Rid int64  `json:"rid"`
	Ok  bool   `json:"ok"`
	Err string `json:"err,omitempty"`
}

// ModAck.Err codes. src/net/protocol.ts MOD_ACK_ERRS lists the same ten.
const (
	ModErrNoOwner    = "no-owner"
	ModErrNoKingdom  = "no-kingdom"
	ModErrOutside    = "outside"
	ModErrNoTreasure = "no-treasure"
	ModErrBedrock    = "bedrock"
	ModErrTooMany    = "too-many"
	ModErrRate       = "rate"
	ModErrScopeFull  = "scope-full"
	ModErrTooBig     = "too-big"
	ModErrBadScope   = "bad-scope"
)

// Limits (spec C §5, §12).
const (
	MaxModFrameBytes    = 64 << 10  // one `mod` frame
	MaxModUpBytes       = 1 << 10   // one `mod-up`
	MaxModEvents        = 512       // events in one `mod` frame
	MaxModScopeBytes    = 96 << 10  // per (world, mod, scope)
	MaxModScopes        = 64        // per (world, mod)
	MaxModLoseCells     = 4096      // cells in one `mod-lose`
	MaxModNote          = 120       // characters in a `mod-lose` note
	MaxModsPerWorld     = 8         // mods a world can enable
	ModEditOpsPerSec    = 4096      // mod edit budget, ops per second per world
	ModFrameBytesPerSec = 256 << 10 // `mod` frame rate per world
	ModFrameBurstBytes  = 512 << 10 // burst of the same
	ModUpPerSec         = 4         // `mod-up` per player
	ModUpBurst          = 8
	MinClientWithMods   = 4 // the client version that understands the mod frames
)

// Timing (spec C §4.5, §7).
const (
	ModLoseGap  = 5 * time.Second  // one `mod-lose` per owner per this long
	ModReserve  = 2 * time.Minute  // the old box of a fallen treasure stays reserved
	HostSeenFor = 15 * time.Second // a host process is "seen" this long after a poll or a connection
)

// KnownPackOf returns the shipped multiplayer pack whose id range [Lo, Hi] holds id (mods_gen.go).
func KnownPackOf(id int32) (ModPack, bool) {
	for _, p := range ModPacks {
		if id >= p.Lo && id <= p.Hi {
			return p, true
		}
	}
	return ModPack{}, false
}

// KnownModNames lists the names of the shipped multiplayer packs, sorted. A world has no switch (2026-10-12): every world
// lists all of them. It is never nil, and the caller may keep the slice.
func KnownModNames() []string {
	out := make([]string, 0, len(ModPacks))
	for _, p := range ModPacks {
		out = append(out, p.Name)
	}
	sort.Strings(out)
	return out
}

// LegalIDs returns the block-id predicate of a world whose enabled mods are the given names: an id is legal when it is a core
// id (at most CatalogMax) or lies in the range of an enabled known pack. A name that is not a known pack lists nothing. An id
// in the gap between the core and the first pack, or between two packs, is never legal (ValidateOps then rejects the batch).
func LegalIDs(enabled []string) func(id int32) bool {
	on := make(map[string]bool, len(enabled))
	for _, n := range enabled {
		on[n] = true
	}
	return func(id int32) bool {
		if id <= CatalogMax {
			return true
		}
		p, ok := KnownPackOf(id)
		return ok && on[p.Name]
	}
}
