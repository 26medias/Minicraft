package config

import (
	"reflect"
	"testing"
)

func TestTokenRequired(t *testing.T) {
	t.Setenv("MC_TOKEN", "")
	if _, err := FromFlags(nil); err == nil {
		t.Fatal("expected an error when -token is missing and MC_TOKEN is unset")
	}
}

func TestTokenFromEnv(t *testing.T) {
	t.Setenv("MC_TOKEN", "envtok")
	c, err := FromFlags(nil)
	if err != nil {
		t.Fatal(err)
	}
	if c.Token != "envtok" {
		t.Fatalf("Token = %q, want envtok", c.Token)
	}
}

func TestTokenFlagBeatsEnv(t *testing.T) {
	t.Setenv("MC_TOKEN", "envtok")
	c, err := FromFlags([]string{"-token", "flagtok"})
	if err != nil {
		t.Fatal(err)
	}
	if c.Token != "flagtok" {
		t.Fatalf("Token = %q, want flagtok", c.Token)
	}
}

func TestDefaults(t *testing.T) {
	t.Setenv("MC_TOKEN", "")
	t.Setenv("MC_GCS_BUCKET", "")
	c, err := FromFlags([]string{"-token", "t"})
	if err != nil {
		t.Fatal(err)
	}
	// Same list as api/src/handlers.ts ALLOWED_ORIGINS.
	want := []string{
		"https://noah.leap-forward.ca",
		"http://localhost:5173",
		"http://127.0.0.1:5173",
		"http://localhost:4173",
		"http://127.0.0.1:4173",
	}
	if !reflect.DeepEqual(c.Origins, want) {
		t.Fatalf("Origins = %q, want %q", c.Origins, want)
	}
	if c.Addr != ":8080" {
		t.Fatalf("Addr = %q, want :8080", c.Addr)
	}
	if c.DB != "./mc.sqlite" {
		t.Fatalf("DB = %q, want ./mc.sqlite", c.DB)
	}
	if c.GCSBucket != "" {
		t.Fatalf("GCSBucket = %q, want empty (upload disabled)", c.GCSBucket)
	}
	if c.BackupDir != "." {
		t.Fatalf("BackupDir = %q, want the -db directory \".\"", c.BackupDir)
	}
}

// The systemd unit passes the bucket in /etc/mcserver.env; -backup-dir defaults to the -db dir.
func TestBackupDefaults(t *testing.T) {
	t.Setenv("MC_GCS_BUCKET", "minicraft-worlds")
	c, err := FromFlags([]string{"-token", "t", "-db", "/var/lib/mcserver/mc.sqlite"})
	if err != nil {
		t.Fatal(err)
	}
	if c.GCSBucket != "minicraft-worlds" || c.BackupDir != "/var/lib/mcserver" {
		t.Fatalf("GCSBucket %q BackupDir %q", c.GCSBucket, c.BackupDir)
	}
	c, err = FromFlags([]string{"-token", "t", "-gcs-bucket", "other"})
	if err != nil {
		t.Fatal(err)
	}
	if c.GCSBucket != "other" {
		t.Fatalf("flag lost to env: GCSBucket %q", c.GCSBucket)
	}
}

func TestOriginsFlag(t *testing.T) {
	c, err := FromFlags([]string{"-token", "t", "-origins", "a,b"})
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"a", "b"}; !reflect.DeepEqual(c.Origins, want) {
		t.Fatalf("Origins = %q, want %q", c.Origins, want)
	}
}

func TestAllFlags(t *testing.T) {
	c, err := FromFlags([]string{
		"-token", "t", "-addr", ":9000", "-db", "/tmp/x.sqlite",
		"-backup-dir", "/var/b", "-gcs-bucket", "bkt",
	})
	if err != nil {
		t.Fatal(err)
	}
	want := Config{
		Addr: ":9000", DB: "/tmp/x.sqlite", Token: "t", Origins: c.Origins,
		BackupDir: "/var/b", GCSBucket: "bkt",
	}
	if !reflect.DeepEqual(c, want) {
		t.Fatalf("got %+v, want %+v", c, want)
	}
}

func TestBadFlag(t *testing.T) {
	if _, err := FromFlags([]string{"-token", "t", "-nope"}); err == nil {
		t.Fatal("expected an error for an unknown flag")
	}
}

// ── MinClient (spec §4) ──

func TestMinClientFromEnv(t *testing.T) {
	t.Setenv("MC_MIN_CLIENT", "3")
	c, err := FromFlags([]string{"-token", "t"})
	if err != nil {
		t.Fatal(err)
	}
	if c.MinClient != 3 {
		t.Fatalf("MinClient = %d, want 3", c.MinClient)
	}
}

// The flag wins only when explicitly set, even when its value equals the zero default.
func TestMinClientFlagBeatsEnv(t *testing.T) {
	t.Setenv("MC_MIN_CLIENT", "3")
	c, err := FromFlags([]string{"-token", "t", "-min-client", "0"})
	if err != nil {
		t.Fatal(err)
	}
	if c.MinClient != 0 {
		t.Fatalf("MinClient = %d, want 0 (the explicit flag beats the env)", c.MinClient)
	}
}

func TestMinClientDefaultZero(t *testing.T) {
	t.Setenv("MC_MIN_CLIENT", "")
	c, err := FromFlags([]string{"-token", "t"})
	if err != nil {
		t.Fatal(err)
	}
	if c.MinClient != 0 {
		t.Fatalf("MinClient = %d, want 0 (no flag, no env)", c.MinClient)
	}
}

func TestMinClientBadEnv(t *testing.T) {
	t.Setenv("MC_MIN_CLIENT", "abc")
	if _, err := FromFlags([]string{"-token", "t"}); err == nil {
		t.Fatal("expected an error for MC_MIN_CLIENT=abc")
	}
}

func TestMinClientNegativeEnv(t *testing.T) {
	t.Setenv("MC_MIN_CLIENT", "-1")
	if _, err := FromFlags([]string{"-token", "t"}); err == nil {
		t.Fatal("expected an error for MC_MIN_CLIENT=-1")
	}
}

func TestMinClientNegativeFlag(t *testing.T) {
	t.Setenv("MC_MIN_CLIENT", "")
	if _, err := FromFlags([]string{"-token", "t", "-min-client", "-1"}); err == nil {
		t.Fatal("expected an error for -min-client -1")
	}
}

func TestTurnKeyFromEnv(t *testing.T) {
	t.Setenv("MC_TOKEN", "envtok")
	t.Setenv("MC_TURN_KEY_ID", "kid")
	t.Setenv("MC_TURN_KEY_TOKEN", "ktok")
	c, err := FromFlags(nil)
	if err != nil || c.TurnKeyID != "kid" || c.TurnKeyToken != "ktok" {
		t.Fatalf("%+v %v", c, err)
	}
	t.Setenv("MC_TURN_KEY_TOKEN", "")
	if _, err := FromFlags(nil); err == nil {
		t.Fatal("a key id without a token was accepted")
	}
}

// ── mod role (spec C §4.2) ──

func TestModTokenFromEnvOnly(t *testing.T) {
	t.Setenv("MC_TOKEN", "")
	t.Setenv("MC_MOD_TOKEN", "modtok")
	c, err := FromFlags([]string{"-token", "t"})
	if err != nil || c.ModToken != "modtok" {
		t.Fatalf("ModToken = %q, err %v, want modtok", c.ModToken, err)
	}
	// There is no flag for it: the token must stay out of `ps`.
	if _, err := FromFlags([]string{"-token", "t", "-mod-token", "x"}); err == nil {
		t.Fatal("a -mod-token flag exists")
	}
	t.Setenv("MC_MOD_TOKEN", "")
	if c, err := FromFlags([]string{"-token", "t"}); err != nil || c.ModToken != "" {
		t.Fatalf("with MC_MOD_TOKEN unset: ModToken = %q, err %v, want the role off", c.ModToken, err)
	}
}

func TestModTokenEqualToTokenRefused(t *testing.T) {
	t.Setenv("MC_MOD_TOKEN", "same")
	if _, err := FromFlags([]string{"-token", "same"}); err == nil {
		t.Fatal("equal tokens must be refused")
	}
	t.Setenv("MC_TOKEN", "same")
	if _, err := FromFlags(nil); err == nil {
		t.Fatal("equal tokens (env) must be refused")
	}
}
