package net

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"minicraft/server/internal/config"
	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// supportedGen is the set of generator versions the server hosts, with each one's world height
// (src/engine/world/generation.ts worldProfile). A hello is refused only when its gen is older than the
// world's, or the world's gen is not hosted here (Registry.Join): a newer client is never refused (planet
// spec §4).
var supportedGen = map[int]bool{3: true, 4: true}

var genHeight = map[int]int{3: 256, 4: 256}

// Server is the HTTP and WebSocket front of mcserver.
type Server struct {
	cfg     config.Config
	reg     *Registry
	allowed map[string]bool
	mux     *http.ServeMux

	mu      sync.Mutex
	conns   map[*Conn]struct{}
	wg      sync.WaitGroup // tracked connections; none are added once closing is set
	closing bool

	shutdownOnce sync.Once

	ice *iceCache

	// onKick is a test hook: called on every kick with the player's name key ("" before hello).
	onKick func(name string, code int)
}

// NewServer builds the server over an open store.
func NewServer(cfg config.Config, st *store.Store) *Server {
	s := &Server{
		cfg:     cfg,
		reg:     newRegistry(st),
		allowed: map[string]bool{},
		mux:     http.NewServeMux(),
		conns:   map[*Conn]struct{}{},
	}
	for _, o := range cfg.Origins {
		s.allowed[o] = true
	}
	s.ice = newICECache(cfg.TurnKeyID, cfg.TurnKeyToken, cloudflareTURNURL)
	s.mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Write([]byte("ok"))
	})
	s.mux.HandleFunc("GET /ws", s.handleWS)
	s.mux.HandleFunc("GET /worlds", s.apiAny(s.listWorlds))
	s.mux.HandleFunc("POST /worlds", s.api(s.createWorld))
	s.mux.HandleFunc("PUT /worlds/{uuid}/mods", s.api(s.putMods))
	s.mux.HandleFunc("OPTIONS /worlds/{uuid}/mods", s.preflight)
	s.mux.HandleFunc("GET /mod/worlds", s.apiMod(s.modWorlds))
	s.mux.HandleFunc("OPTIONS /mod/worlds", s.preflight)
	s.mux.HandleFunc("GET /ice", s.api(s.iceServers))
	s.mux.HandleFunc("OPTIONS /ice", s.preflight)
	s.mux.HandleFunc("OPTIONS /worlds", s.preflight)
	s.mux.HandleFunc("OPTIONS /worlds/{uuid}", s.preflight)
	return s
}

// Handler returns the HTTP handler.
func (s *Server) Handler() http.Handler { return s.mux }

// Busy reports whether any world is loaded, or was since the last call (the backup ticker).
func (s *Server) Busy() bool { return s.reg.Busy() }

// Shutdown stops every world (each hands its final flush to the writer), waits for the writer to
// write it, then signals every connection to close with 1001 and waits for them at most 2 s
// (spec §3.1 steps 2-4; the caller stops the listener first). Closing comes after the flush, so
// a half-open peer cannot delay it. Calls after the first return at once.
func (s *Server) Shutdown(ctx context.Context) error {
	s.shutdownOnce.Do(func() {
		s.reg.StopAll()
		s.mu.Lock()
		s.closing = true
		for c := range s.conns {
			c.Kick(int(websocket.StatusGoingAway), "server shutting down")
		}
		s.mu.Unlock()
		done := make(chan struct{})
		go func() {
			s.wg.Wait()
			close(done)
		}()
		t := time.NewTimer(closeTimeout)
		defer t.Stop()
		select {
		case <-done:
		case <-t.C:
		case <-ctx.Done():
		}
	})
	return nil
}

// ── auth and CORS ──

// role is what a token lets a connection be. The zero value is "no valid token".
type role int

const (
	rolePlayer role = iota + 1
	roleMod
)

func tokenOf(r *http.Request) string {
	tok := r.URL.Query().Get("token")
	if tok == "" {
		if a, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer "); ok {
			tok = a
		}
	}
	return tok
}

// tokenRole compares the request's token, in constant time, with the player token and then the mod token
// (spec C §4.2). The role comes from the token and nowhere else. With no MC_MOD_TOKEN the mod role is off.
func (s *Server) tokenRole(r *http.Request) (role, bool) {
	tok := tokenOf(r)
	if tok == "" {
		return 0, false
	}
	player := subtle.ConstantTimeCompare([]byte(tok), []byte(s.cfg.Token)) == 1
	mod := s.cfg.ModToken != "" && subtle.ConstantTimeCompare([]byte(tok), []byte(s.cfg.ModToken)) == 1
	switch {
	case player:
		return rolePlayer, true
	case mod:
		return roleMod, true
	}
	return 0, false
}

// tokenOK is true for the player token only: the routes that change things (POST /worlds, the world switch).
func (s *Server) tokenOK(r *http.Request) bool {
	rl, ok := s.tokenRole(r)
	return ok && rl == rolePlayer
}

// roleOf is the role of a WebSocket request: 0 for a bad or missing token.
func (s *Server) roleOf(r *http.Request) role {
	rl, _ := s.tokenRole(r)
	return rl
}

func (s *Server) cors(w http.ResponseWriter, r *http.Request) {
	if o := r.Header.Get("Origin"); o != "" && s.allowed[o] {
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", o)
		h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
		h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		h.Add("Vary", "Origin")
	}
}

func (s *Server) preflight(w http.ResponseWriter, r *http.Request) {
	s.cors(w, r)
	w.WriteHeader(http.StatusNoContent)
}

// api serves a route for the player token only.
func (s *Server) api(f http.HandlerFunc) http.HandlerFunc {
	return s.guard(func(r *http.Request) bool { return s.tokenOK(r) }, f)
}

// apiAny serves a route for the player token and the mod token (GET /worlds).
func (s *Server) apiAny(f http.HandlerFunc) http.HandlerFunc {
	return s.guard(func(r *http.Request) bool { _, ok := s.tokenRole(r); return ok }, f)
}

// apiMod serves a route for the mod token only (GET /mod/worlds).
func (s *Server) apiMod(f http.HandlerFunc) http.HandlerFunc {
	return s.guard(func(r *http.Request) bool { rl, ok := s.tokenRole(r); return ok && rl == roleMod }, f)
}

func (s *Server) guard(allowed func(*http.Request) bool, f http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		s.cors(w, r)
		if !allowed(r) {
			http.Error(w, "bad token", http.StatusUnauthorized)
			return
		}
		f(w, r)
	}
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

// ── /worlds ──

// listing is one GET /worlds row. mods are the enabled mod names (the world switch); nil sends [].
func listing(row store.WorldRow, online []proto.PlayerInfo, mods []string) proto.WorldListing {
	if mods == nil {
		mods = []string{}
	}
	l := proto.WorldListing{UUID: row.UUID, Name: row.Name, MustMine: row.MustMine, CreatedAt: row.CreatedAt, Online: []proto.OnlinePlayer{}, Mods: mods}
	for _, p := range online {
		l.Online = append(l.Online, proto.OnlinePlayer{Name: p.Name, Skin: p.Skin})
	}
	return l
}

func (s *Server) listWorlds(w http.ResponseWriter, _ *http.Request) {
	rows, err := s.reg.st.ListWorlds()
	if err != nil {
		log.Printf("GET /worlds: %v", err)
		http.Error(w, "store error", http.StatusInternalServerError)
		return
	}
	mods, err := s.reg.st.AllWorldMods()
	if err != nil {
		log.Printf("GET /worlds: %v", err)
		http.Error(w, "store error", http.StatusInternalServerError)
		return
	}
	online := s.reg.Online()
	out := make([]proto.WorldListing, 0, len(rows))
	for _, row := range rows {
		out = append(out, listing(row, online[row.UUID], mods[row.WID]))
	}
	sort.SliceStable(out, func(i, j int) bool {
		if a, b := len(out[i].Online), len(out[j].Online); a != b {
			return a > b
		}
		return out[i].CreatedAt > out[j].CreatedAt
	})
	writeJSON(w, out)
}

type createReq struct {
	Name     string `json:"name"`
	Seed     int64  `json:"seed"`
	MustMine bool   `json:"mustMine"`
	Gen      int    `json:"gen"`
}

func (s *Server) createWorld(w http.ResponseWriter, r *http.Request) {
	var req createReq
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || len([]rune(req.Name)) > 40 {
		http.Error(w, "name must be 1-40 characters", http.StatusBadRequest)
		return
	}
	if !supportedGen[req.Gen] {
		http.Error(w, "unsupported gen", http.StatusBadRequest)
		return
	}
	row, err := s.reg.st.CreateWorld(req.Name, req.Seed, req.Gen, genHeight[req.Gen], req.MustMine)
	if err != nil {
		log.Printf("POST /worlds: %v", err)
		http.Error(w, "store error", http.StatusInternalServerError)
		return
	}
	writeJSON(w, listing(row, nil, nil))
}

// putMods is PUT /worlds/{uuid}/mods {"mods":["siege"]}: the world switch (spec C §4.3). The body is at most 4096
// bytes, holds at most 8 names, and every name must be a known multiplayer pack. The answer is the world's row.
func (s *Server) putMods(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Mods *[]string `json:"mods"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil || req.Mods == nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	names, ok := cleanModNames(*req.Mods)
	if !ok {
		http.Error(w, "unknown mod or too many", http.StatusBadRequest)
		return
	}
	row, err := s.reg.SetMods(r.PathValue("uuid"), names)
	switch {
	case errors.Is(err, errUnknownWorld):
		http.Error(w, "unknown world", http.StatusNotFound)
	case errors.Is(err, errClosed):
		http.Error(w, "shutting down", http.StatusServiceUnavailable)
	case err != nil:
		log.Printf("PUT /worlds/%s/mods: %v", r.PathValue("uuid"), err)
		http.Error(w, "store error", http.StatusInternalServerError)
	default:
		writeJSON(w, row)
	}
}

// modWorlds is GET /mod/worlds?mod=siege (the mod token only): the loaded worlds that list the mod and have a
// human online. A call for a known mod also marks the host process seen. An unknown or missing mod gives [].
func (s *Server) modWorlds(w http.ResponseWriter, r *http.Request) {
	mod := r.URL.Query().Get("mod")
	for _, p := range proto.ModPacks {
		if p.Name == mod {
			s.reg.seen.mark(mod)
			writeJSON(w, s.reg.ModWorlds(mod))
			return
		}
	}
	writeJSON(w, []modWorldRow{})
}

// cleanModNames checks the names of a world switch request and returns them sorted, without repeats. False for
// more than proto.MaxModsPerWorld names (counted before the repeats go) or a name that is no known pack.
func cleanModNames(names []string) ([]string, bool) {
	if len(names) > proto.MaxModsPerWorld {
		return nil, false
	}
	out := []string{}
	for _, n := range names {
		known := false
		for _, p := range proto.ModPacks {
			known = known || p.Name == n
		}
		if !known {
			return nil, false
		}
		if !slices.Contains(out, n) {
			out = append(out, n)
		}
	}
	sort.Strings(out)
	return out, true
}

// ── /ws ──

// originPatterns turns the allowed origins into coder/websocket patterns. A pattern with a
// scheme is matched against "scheme://host", so http://noah.leap-forward.ca is not let in by
// the https entry (G1: without OriginPatterns, the default Accept returned 403 for the real site).
func (s *Server) originPatterns() []string {
	return append([]string(nil), s.cfg.Origins...)
}

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: s.originPatterns()})
	if err != nil {
		return // Accept has written the error response
	}
	c := newConn(ws, s)
	s.mu.Lock()
	if s.closing {
		s.mu.Unlock()
		// Too late: the registry refuses the join with 1001.
		c.serve(s.roleOf(r))
		return
	}
	s.conns[c] = struct{}{}
	s.wg.Add(1)
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.conns, c)
		s.mu.Unlock()
		s.wg.Done()
	}()
	// The token is checked after the upgrade: a browser only sees close codes, not HTTP statuses.
	c.serve(s.roleOf(r))
}
