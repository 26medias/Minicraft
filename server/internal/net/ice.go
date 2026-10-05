package net

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"
)

// cloudflareTURNURL is Cloudflare Realtime TURN's credential endpoint; %s is the key id
// (https://developers.cloudflare.com/realtime/turn/generate-credentials/).
const cloudflareTURNURL = "https://rtc.live.cloudflare.com/v1/turn/keys/%s/credentials/generate-ice-servers"

const (
	// turnTTL is the lifetime asked of Cloudflare; the cache refreshes at half of it, so a
	// credential handed out is always good for at least turnTTL/2 (longer than any play session).
	turnTTL = 24 * time.Hour
	// iceRetry: after a failed fetch, the STUN fallback is served for this long before trying again.
	iceRetry = time.Minute
)

// stunOnly is the answer without a TURN key, or when Cloudflare cannot be reached.
var stunOnly = []iceServer{{URLs: []string{"stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"}}}

type iceServer struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

type iceReply struct {
	IceServers []iceServer `json:"iceServers"`
}

// iceCache hands out ICE servers for WebRTC voice (GET /ice), fetching short-lived TURN
// credentials from Cloudflare at most once per turnTTL/2. The key never leaves the server.
type iceCache struct {
	keyID, token, urlFmt string
	client               *http.Client
	now                  func() time.Time

	mu      sync.Mutex
	servers []iceServer
	until   time.Time
}

func newICECache(keyID, token, urlFmt string) *iceCache {
	return &iceCache{keyID: keyID, token: token, urlFmt: urlFmt, client: &http.Client{Timeout: 5 * time.Second}, now: time.Now}
}

// get returns the servers to hand out: STUN only without a key, else cached TURN credentials.
func (c *iceCache) get() []iceServer {
	if c.keyID == "" {
		return stunOnly
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.servers != nil && c.now().Before(c.until) {
		return c.servers
	}
	servers, err := c.fetch()
	if err != nil {
		log.Printf("GET /ice: TURN credentials: %v (serving STUN only)", err)
		c.servers, c.until = stunOnly, c.now().Add(iceRetry)
		return c.servers
	}
	c.servers, c.until = servers, c.now().Add(turnTTL/2)
	return c.servers
}

func (c *iceCache) fetch() ([]iceServer, error) {
	body, _ := json.Marshal(map[string]int{"ttl": int(turnTTL / time.Second)})
	req, err := http.NewRequest(http.MethodPost, fmt.Sprintf(c.urlFmt, c.keyID), bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("Content-Type", "application/json")
	res, err := c.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		return nil, fmt.Errorf("status %d", res.StatusCode)
	}
	var r iceReply
	if err := json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&r); err != nil {
		return nil, err
	}
	out := make([]iceServer, 0, len(r.IceServers))
	for _, s := range r.IceServers {
		// Browsers block port 53; a URL on it only delays ICE until it times out (Cloudflare's docs).
		urls := make([]string, 0, len(s.URLs))
		for _, u := range s.URLs {
			if !strings.Contains(u, ":53?") && !strings.HasSuffix(u, ":53") {
				urls = append(urls, u)
			}
		}
		if len(urls) > 0 {
			s.URLs = urls
			out = append(out, s)
		}
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("no ICE servers in the reply")
	}
	return out, nil
}

func (s *Server) iceServers(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, iceReply{IceServers: s.ice.get()})
}
