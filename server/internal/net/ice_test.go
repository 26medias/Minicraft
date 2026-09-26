package net

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"minicraft/server/internal/config"
)

func getICE(t *testing.T, h *harness, token string) (int, iceReply) {
	t.Helper()
	req, _ := http.NewRequest(http.MethodGet, h.ts.URL+"/ice", nil)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var r iceReply
	if res.StatusCode == http.StatusOK {
		if err := json.NewDecoder(res.Body).Decode(&r); err != nil {
			t.Fatal(err)
		}
	}
	return res.StatusCode, r
}

// Without a TURN key, /ice answers STUN only; it needs the token like /worlds.
func TestICEStunOnlyWithoutKey(t *testing.T) {
	h := newHarness(t)
	if code, _ := getICE(t, h, ""); code != http.StatusUnauthorized {
		t.Fatalf("no token: %d", code)
	}
	code, r := getICE(t, h, testToken)
	if code != http.StatusOK || len(r.IceServers) != 1 || r.IceServers[0].Username != "" {
		t.Fatalf("%d %+v", code, r)
	}
	for _, u := range r.IceServers[0].URLs {
		if !strings.HasPrefix(u, "stun:") {
			t.Fatalf("non-STUN url %q", u)
		}
	}
}

// With a key: one Cloudflare call (key id in the path, token as bearer, ttl in the body) serves
// many requests; port-53 URLs are filtered out.
func TestICEFetchesAndCachesTURN(t *testing.T) {
	var calls atomic.Int32
	cf := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		var body map[string]int
		_ = json.NewDecoder(r.Body).Decode(&body)
		if r.Method != http.MethodPost || r.URL.Path != "/keys/kid/gen" || r.Header.Get("Authorization") != "Bearer ktok" || body["ttl"] != 86400 {
			http.Error(w, "bad request", 400)
			return
		}
		w.WriteHeader(http.StatusCreated)
		w.Write([]byte(`{"iceServers":[{"urls":["stun:stun.cloudflare.com:3478","stun:stun.cloudflare.com:53"]},
			{"urls":["turn:turn.cloudflare.com:3478?transport=udp","turn:turn.cloudflare.com:53?transport=udp","turns:turn.cloudflare.com:443?transport=tcp"],"username":"u","credential":"c"}]}`))
	}))
	defer cf.Close()
	h := newHarnessCfg(t, config.Config{TurnKeyID: "kid", TurnKeyToken: "ktok"})
	h.srv.ice = newICECache("kid", "ktok", cf.URL+"/keys/%s/gen")

	for i := 0; i < 3; i++ {
		code, r := getICE(t, h, testToken)
		if code != http.StatusOK || len(r.IceServers) != 2 {
			t.Fatalf("%d %+v", code, r)
		}
		turn := r.IceServers[1]
		if turn.Username != "u" || turn.Credential != "c" || len(turn.URLs) != 2 {
			t.Fatalf("turn %+v", turn)
		}
		for _, s := range r.IceServers {
			for _, u := range s.URLs {
				if strings.Contains(u, ":53") {
					t.Fatalf("port 53 kept: %q", u)
				}
			}
		}
	}
	if n := calls.Load(); n != 1 {
		t.Fatalf("%d Cloudflare calls, want 1", n)
	}
}

// Cloudflare failing: STUN only, and a retry only after iceRetry.
func TestICEFallbackOnError(t *testing.T) {
	var calls atomic.Int32
	cf := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		http.Error(w, "nope", http.StatusInternalServerError)
	}))
	defer cf.Close()
	c := newICECache("kid", "ktok", cf.URL+"/%s")
	now := time.Unix(1000, 0)
	c.now = func() time.Time { return now }
	if s := c.get(); len(s) != 1 || s[0].Username != "" {
		t.Fatalf("%+v", s)
	}
	c.get()
	if calls.Load() != 1 {
		t.Fatalf("retried at once: %d calls", calls.Load())
	}
	now = now.Add(iceRetry + time.Second)
	c.get()
	if calls.Load() != 2 {
		t.Fatalf("no retry after iceRetry: %d calls", calls.Load())
	}
}
