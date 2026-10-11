package hub

import (
	"bytes"
	"encoding/json"
	"sort"

	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// Per-world mod storage (spec C §4.4). The rows live in memory (mod -> scope -> keys) and reach the disk in the
// next flush, in the transaction of the cells: a write is in memory at once and on disk within a second. A scope is
// "" (the world) or a player's NameKey. The backstop is 96 KiB of key and value bytes per (mod, scope) and 64 scopes
// per mod; the host checks its own, tighter cap first, so a refusal here means a host bug and comes back as a
// mod-ack.

// scopeData is one scope's keys (JSON text) and the bytes they count.
type scopeData struct {
	keys  map[string]string
	bytes int
}

// modKey addresses one row in the dirty set.
type modKey struct{ mod, scope, key string }

// WithModStore loads the world's stored rows (mod -> scope -> key -> JSON text). Loaded rows are not dirty.
func WithModStore(rows map[string]map[string]map[string]string) Option {
	return func(w *World) {
		for mod, scopes := range rows {
			for scope, keys := range scopes {
				if len(keys) == 0 {
					continue
				}
				sd := &scopeData{keys: map[string]string{}}
				for k, v := range keys {
					sd.keys[k] = v
					sd.bytes += len(k) + len(v)
				}
				if w.modStore[mod] == nil {
					w.modStore[mod] = map[string]*scopeData{}
				}
				w.modStore[mod][scope] = sd
			}
		}
	}
}

// CmdModSet is a `mod-set` frame from the mod connection, as the reader got it.
type CmdModSet struct {
	S   Sender
	Raw []byte
}

// modSet writes or deletes one key of the mod's storage. A write that works is not answered (a null value
// deletes). A refusal is mod-ack {rid, ok:false, err}: bad-scope (a scope that is not "" and not a known player's
// key, an empty key, a frame for another mod), scope-full (a new scope past 64, or more than 96 KiB in the scope)
// or too-big (one value over 64 KiB that still fits the scope).
func (w *World) modSet(c CmdModSet) {
	m := w.modBySender(c.S)
	if m == nil {
		return
	}
	var s proto.ModSet
	if json.Unmarshal(c.Raw, &s) != nil {
		return
	}
	refuse := func(err string) {
		if w.mods[m.name] == m && !m.sender.Send(enc(proto.ModAck{T: proto.TModAck, Rid: s.Rid, Ok: false, Err: err})) {
			w.dropMod(m, proto.CloseSlow, "slow")
		}
	}
	if s.Mod != m.name || s.Key == "" || len(s.Key) > 128 || !w.scopeKnown(m.name, s.Scope) {
		refuse(proto.ModErrBadScope)
		return
	}
	sd := w.modStore[m.name][s.Scope]
	del := len(s.Value) == 0 || string(bytes.TrimSpace(s.Value)) == "null"
	if del {
		if sd == nil {
			return
		}
		if old, ok := sd.keys[s.Key]; ok {
			sd.bytes -= len(s.Key) + len(old)
			delete(sd.keys, s.Key)
			w.modDirty[modKey{m.name, s.Scope, s.Key}] = struct{}{}
			if len(sd.keys) == 0 {
				delete(w.modStore[m.name], s.Scope)
			}
		}
		return
	}
	var val bytes.Buffer
	if json.Compact(&val, s.Value) != nil {
		refuse(proto.ModErrBadScope)
		return
	}
	if sd == nil && len(w.modStore[m.name]) >= proto.MaxModScopes {
		refuse(proto.ModErrScopeFull)
		return
	}
	used := 0
	if sd != nil {
		used = sd.bytes
		if old, ok := sd.keys[s.Key]; ok {
			used -= len(s.Key) + len(old)
		}
	}
	if used+len(s.Key)+val.Len() > proto.MaxModScopeBytes {
		refuse(proto.ModErrScopeFull)
		return
	}
	if val.Len() > proto.MaxModFrameBytes {
		refuse(proto.ModErrTooBig)
		return
	}
	if sd == nil {
		sd = &scopeData{keys: map[string]string{}}
		if w.modStore[m.name] == nil {
			w.modStore[m.name] = map[string]*scopeData{}
		}
		w.modStore[m.name][s.Scope] = sd
	}
	sd.keys[s.Key] = val.String()
	sd.bytes = used + len(s.Key) + val.Len()
	w.modDirty[modKey{m.name, s.Scope, s.Key}] = struct{}{}
}

// scopeKnown is true for the world scope, a scope that already holds data, an online player's key, a key the world
// remembers from a player who left, and a saved player of the world.
func (w *World) scopeKnown(mod, scope string) bool {
	if scope == "" || w.modStore[mod][scope] != nil {
		return true
	}
	if _, ok := w.byName[scope]; ok {
		return true
	}
	if _, ok := w.known[scope]; ok {
		return true
	}
	// Every stored player key is a NameKey. A scope that is not one cannot be a player, so it costs no DB read.
	if k, err := proto.NameKey(scope); err != nil || k != scope {
		return false
	}
	_, ok, err := w.loader.LoadPlayer(w.row.WID, scope)
	return err == nil && ok
}

// modStorePages are the forced mod-store frames sent to a joining host, one per stored scope, the world scope
// first, then the player scopes by key.
func (w *World) modStorePages(mod string) [][]byte {
	scopes := make([]string, 0, len(w.modStore[mod]))
	for sc := range w.modStore[mod] {
		scopes = append(scopes, sc)
	}
	sort.Strings(scopes)
	pages := make([][]byte, 0, len(scopes))
	for _, sc := range scopes {
		data := make(map[string]json.RawMessage, len(w.modStore[mod][sc].keys))
		for k, v := range w.modStore[mod][sc].keys {
			data[k] = json.RawMessage(v)
		}
		raw, _ := json.Marshal(data) // map keys are sorted by the encoder
		pages = append(pages, enc(proto.ModStore{T: proto.TModStore, Mod: mod, Scope: sc, Data: raw}))
	}
	return pages
}

// modFlush turns the dirty keys into the batch's upserts and deletes: a key that is in memory is an upsert, a key
// that is gone is a delete.
func (w *World) modFlush() (set []store.ModRow, del []store.ModKey) {
	for k := range w.modDirty {
		if sd := w.modStore[k.mod][k.scope]; sd != nil {
			if v, ok := sd.keys[k.key]; ok {
				set = append(set, store.ModRow{WID: w.row.WID, Mod: k.mod, Scope: k.scope, Key: k.key, Value: v})
				continue
			}
		}
		del = append(del, store.ModKey{WID: w.row.WID, Mod: k.mod, Scope: k.scope, Key: k.key})
	}
	return set, del
}
