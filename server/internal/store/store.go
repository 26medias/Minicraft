// Package store persists worlds, their edited cells and their players in SQLite (spec §4).
//
// A Store is safe for exactly one writer goroutine (the persistence writer, which calls Flush)
// plus concurrent reads and the occasional world create or delete from HTTP handlers. WAL mode
// keeps readers off the writer's back; busy_timeout covers the rare write/write overlap.
package store

import (
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"time"

	_ "modernc.org/sqlite"

	"minicraft/server/internal/proto"
)

// Schema is spec §4, verbatim.
const schema = `
CREATE TABLE IF NOT EXISTS worlds (
	wid INTEGER PRIMARY KEY,
	uuid TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
	seed INTEGER NOT NULL, gen_version INTEGER NOT NULL, height INTEGER NOT NULL,
	must_mine INTEGER NOT NULL, created_at INTEGER NOT NULL, last_seq INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cells (
	wid INTEGER NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL, z INTEGER NOT NULL,
	id INTEGER NOT NULL, fluid INTEGER NOT NULL, color INTEGER NOT NULL, seq INTEGER NOT NULL,
	PRIMARY KEY (wid, x, z, y)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS players (
	wid INTEGER NOT NULL, name_key TEXT NOT NULL, name TEXT NOT NULL, skin TEXT NOT NULL,
	x REAL, y REAL, z REAL, yaw REAL, pitch REAL,
	extras TEXT NOT NULL DEFAULT '{}',
	last_seen INTEGER NOT NULL,
	PRIMARY KEY (wid, name_key)
);
CREATE TABLE IF NOT EXISTS geotags (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	wid INTEGER NOT NULL, tagger TEXT NOT NULL, by TEXT NOT NULL,
	type TEXT NOT NULL, key TEXT NOT NULL DEFAULT '',
	x0 INTEGER NOT NULL, y0 INTEGER NOT NULL, z0 INTEGER NOT NULL,
	x1 INTEGER NOT NULL, y1 INTEGER NOT NULL, z1 INTEGER NOT NULL,
	visible INTEGER NOT NULL, label TEXT NOT NULL DEFAULT '',
	rev INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
	data TEXT NOT NULL DEFAULT '{}'
);
CREATE UNIQUE INDEX IF NOT EXISTS geotags_key ON geotags (wid, tagger, key) WHERE key != '';
CREATE INDEX IF NOT EXISTS geotags_wid ON geotags (wid);
CREATE TABLE IF NOT EXISTS kingdoms (
	wid INTEGER NOT NULL, owner TEXT NOT NULL, name TEXT NOT NULL, skin TEXT NOT NULL,
	x INTEGER NOT NULL, y INTEGER NOT NULL, z INTEGER NOT NULL, created INTEGER NOT NULL,
	PRIMARY KEY (wid, owner)
);
CREATE TABLE IF NOT EXISTS world_mods (
	wid INTEGER NOT NULL, mod TEXT NOT NULL, enabled INTEGER NOT NULL, since INTEGER NOT NULL,
	PRIMARY KEY (wid, mod)
);
CREATE TABLE IF NOT EXISTS mod_store (
	wid INTEGER NOT NULL, mod TEXT NOT NULL, scope TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
	PRIMARY KEY (wid, mod, scope, key)
);
`

// CellKey addresses one cell of a world.
type CellKey struct{ X, Y, Z int32 }

// WorldRow is one row of the worlds table. CreatedAt is Unix milliseconds.
type WorldRow struct {
	WID       int64
	UUID      string
	Name      string
	Seed      int64
	Gen       int
	Height    int
	MustMine  bool
	CreatedAt int64
	LastSeq   uint32
}

// PlayerRow is one row of the players table. HasPos is false until the player's first leave or
// flush with a position, and the coordinates are stored as NULL while it is false. Extras is the
// raw JSON of the client's PlayerSave extras; empty means '{}'. LastSeen is Unix milliseconds.
type PlayerRow struct {
	NameKey, Name, Skin string
	X, Y, Z, Yaw, Pitch float64
	HasPos              bool
	Extras              []byte
	LastSeen            int64
}

// TagRow is one row of the geotags table (geotags spec §3.6). Box is x0, y0, z0, x1, y1, z1; Data is
// the compacted JSON object of the tag (empty means '{}'); Created and Updated are Unix milliseconds.
type TagRow struct {
	ID                    int64
	Tagger, By, Type, Key string
	Box                   [6]int32
	Visible               bool
	Label                 string
	Rev, Created, Updated int64
	Data                  []byte
}

// KingdomRow is one row of the kingdoms table (kingdoms spec §5): at most one per (world, owner).
// Owner is the owner's NameKey; X, Y, Z is the treasure cell. The box is not stored: it is
// proto.KingdomBox of the cell and the world's height. Created is Unix milliseconds.
type KingdomRow struct {
	Owner, Name, Skin string
	X, Y, Z           int
	Created           int64
}

// FlushBatch is what the world goroutine hands the persistence writer: a copy of the cells and
// players dirtied since the last flush, and the world's seq as of the copy. Tags are upserted by id
// and TagDel ids are deleted, in the same transaction as the cells. Kingdoms are upserted by owner
// and KingdomDel owners deleted, in that transaction too, so a treasure cell and its kingdom row are
// always saved together (kingdoms spec §5).
type FlushBatch struct {
	WID        int64
	LastSeq    uint32
	Cells      []proto.Cell
	Players    []PlayerRow
	Tags       []TagRow
	TagDel     []int64
	Kingdoms   []KingdomRow
	KingdomDel []string
	// ModSet and ModDel are the mod storage rows (spec C §4.4) written and deleted in the same transaction.
	ModSet []ModRow
	ModDel []ModKey
}

// ModRow is one row of the mod_store table: a mod's value (JSON text) for a key in a scope ("" is the world
// scope, else a player's NameKey).
type ModRow struct {
	WID                    int64
	Mod, Scope, Key, Value string
}

// ModKey names a mod_store row to delete.
type ModKey struct {
	WID             int64
	Mod, Scope, Key string
}

// Store is an open SQLite database.
type Store struct {
	db *sql.DB
}

// Open opens (creating if needed) the database at path, in WAL mode with a 5 s busy timeout.
func Open(path string) (*Store, error) {
	// _txlock=immediate: every transaction here writes, so take the write lock up front and let
	// busy_timeout wait for it, instead of failing on a deferred read-to-write upgrade.
	dsn := "file:" + path + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_txlock=immediate"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("store: open %s: %w", path, err)
	}
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("store: schema: %w", err)
	}
	return &Store{db: db}, nil
}

// DB returns the underlying database, for the backup's VACUUM INTO.
func (s *Store) DB() *sql.DB { return s.db }

// Close closes the database.
func (s *Store) Close() error {
	return s.db.Close()
}

func newUUID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16]), nil
}

// CreateWorld inserts a new world with a fresh UUID.
func (s *Store) CreateWorld(name string, seed int64, gen, height int, mustMine bool) (WorldRow, error) {
	id, err := newUUID()
	if err != nil {
		return WorldRow{}, err
	}
	w := WorldRow{UUID: id, Name: name, Seed: seed, Gen: gen, Height: height, MustMine: mustMine, CreatedAt: time.Now().UnixMilli()}
	res, err := s.db.Exec(
		`INSERT INTO worlds (uuid, name, seed, gen_version, height, must_mine, created_at, last_seq) VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
		w.UUID, w.Name, w.Seed, w.Gen, w.Height, boolInt(w.MustMine), w.CreatedAt)
	if err != nil {
		return WorldRow{}, fmt.Errorf("store: create world: %w", err)
	}
	if w.WID, err = res.LastInsertId(); err != nil {
		return WorldRow{}, err
	}
	return w, nil
}

const worldCols = `wid, uuid, name, seed, gen_version, height, must_mine, created_at, last_seq`

type scanner interface{ Scan(dest ...any) error }

func scanWorld(r scanner) (WorldRow, error) {
	var w WorldRow
	var mustMine int
	var lastSeq int64
	err := r.Scan(&w.WID, &w.UUID, &w.Name, &w.Seed, &w.Gen, &w.Height, &mustMine, &w.CreatedAt, &lastSeq)
	w.MustMine = mustMine != 0
	w.LastSeq = uint32(lastSeq)
	return w, err
}

// ListWorlds returns every world, newest first. (The /worlds ordering by online count is the
// registry's job; it knows who is online.)
func (s *Store) ListWorlds() ([]WorldRow, error) {
	rows, err := s.db.Query(`SELECT ` + worldCols + ` FROM worlds ORDER BY created_at DESC, wid DESC`)
	if err != nil {
		return nil, fmt.Errorf("store: list worlds: %w", err)
	}
	defer rows.Close()
	var out []WorldRow
	for rows.Next() {
		w, err := scanWorld(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

// GetWorld looks a world up by UUID. A missing world is (zero, false, nil).
func (s *Store) GetWorld(uuid string) (WorldRow, bool, error) {
	w, err := scanWorld(s.db.QueryRow(`SELECT `+worldCols+` FROM worlds WHERE uuid = ?`, uuid))
	if errors.Is(err, sql.ErrNoRows) {
		return WorldRow{}, false, nil
	}
	if err != nil {
		return WorldRow{}, false, fmt.Errorf("store: get world: %w", err)
	}
	return w, true, nil
}

// DeleteWorld removes a world's rows from every table in one transaction.
func (s *Store) DeleteWorld(wid int64) error {
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("store: delete world: %w", err)
	}
	defer tx.Rollback()
	for _, q := range []string{
		`DELETE FROM cells WHERE wid = ?`,
		`DELETE FROM players WHERE wid = ?`,
		`DELETE FROM geotags WHERE wid = ?`,
		`DELETE FROM kingdoms WHERE wid = ?`,
		`DELETE FROM world_mods WHERE wid = ?`,
		`DELETE FROM mod_store WHERE wid = ?`,
		`DELETE FROM worlds WHERE wid = ?`,
	} {
		if _, err := tx.Exec(q, wid); err != nil {
			return fmt.Errorf("store: delete world: %w", err)
		}
	}
	return tx.Commit()
}

// SetWorldMods makes enabled the list of mods the world switch turns on (spec C §4.3): a listed name gets an
// enabled row (its `since` is set when it turns on), and a name that leaves the list keeps its row with
// enabled = 0. One transaction.
func (s *Store) SetWorldMods(wid int64, enabled []string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("store: set world mods: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE world_mods SET enabled = 0 WHERE wid = ?`, wid); err != nil {
		return fmt.Errorf("store: set world mods: %w", err)
	}
	now := time.Now().UnixMilli()
	for _, name := range enabled {
		if _, err := tx.Exec(`INSERT INTO world_mods (wid, mod, enabled, since) VALUES (?, ?, 1, ?)
			ON CONFLICT(wid, mod) DO UPDATE SET enabled = 1, since = CASE WHEN world_mods.enabled = 1 THEN world_mods.since ELSE excluded.since END`,
			wid, name, now); err != nil {
			return fmt.Errorf("store: set world mods: %w", err)
		}
	}
	return tx.Commit()
}

// WorldMods lists the enabled mod names of a world, sorted. It is never nil.
func (s *Store) WorldMods(wid int64) ([]string, error) {
	all, err := s.queryWorldMods(wid)
	if err != nil {
		return nil, err
	}
	if l := all[wid]; l != nil {
		return l, nil
	}
	return []string{}, nil
}

// AllWorldMods lists the enabled mod names of every world that has any, by wid (GET /worlds).
func (s *Store) AllWorldMods() (map[int64][]string, error) {
	return s.queryWorldMods(0)
}

// queryWorldMods reads the enabled rows of one world (wid > 0) or of every world (wid 0; wids start at 1).
func (s *Store) queryWorldMods(wid int64) (map[int64][]string, error) {
	rows, err := s.db.Query(`SELECT wid, mod FROM world_mods WHERE enabled = 1 AND (? = 0 OR wid = ?) ORDER BY wid, mod`, wid, wid)
	if err != nil {
		return nil, fmt.Errorf("store: world mods: %w", err)
	}
	defer rows.Close()
	out := map[int64][]string{}
	for rows.Next() {
		var w int64
		var name string
		if err := rows.Scan(&w, &name); err != nil {
			return nil, fmt.Errorf("store: world mods: %w", err)
		}
		out[w] = append(out[w], name)
	}
	return out, rows.Err()
}

// LoadCells returns every stored cell of a world and the world's last flushed seq.
func (s *Store) LoadCells(wid int64) (map[CellKey]proto.Cell, uint32, error) {
	var lastSeq int64
	err := s.db.QueryRow(`SELECT last_seq FROM worlds WHERE wid = ?`, wid).Scan(&lastSeq)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, 0, fmt.Errorf("store: load cells: no world %d", wid)
	}
	if err != nil {
		return nil, 0, fmt.Errorf("store: load cells: %w", err)
	}
	rows, err := s.db.Query(`SELECT x, y, z, id, fluid, color FROM cells WHERE wid = ?`, wid)
	if err != nil {
		return nil, 0, fmt.Errorf("store: load cells: %w", err)
	}
	defer rows.Close()
	out := make(map[CellKey]proto.Cell)
	for rows.Next() {
		var c proto.Cell
		if err := rows.Scan(&c.X, &c.Y, &c.Z, &c.ID, &c.Fluid, &c.Color); err != nil {
			return nil, 0, err
		}
		out[CellKey{c.X, c.Y, c.Z}] = c
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	return out, uint32(lastSeq), nil
}

// LoadTags returns every geotag of a world, ordered by id. Any error fails the world's load.
func (s *Store) LoadTags(wid int64) ([]TagRow, error) {
	rows, err := s.db.Query(`SELECT id, tagger, by, type, key, x0, y0, z0, x1, y1, z1, visible, label, rev, created, updated, data
		FROM geotags WHERE wid = ? ORDER BY id`, wid)
	if err != nil {
		return nil, fmt.Errorf("store: load tags: %w", err)
	}
	defer rows.Close()
	var out []TagRow
	for rows.Next() {
		var t TagRow
		var visible int
		var data string
		if err := rows.Scan(&t.ID, &t.Tagger, &t.By, &t.Type, &t.Key,
			&t.Box[0], &t.Box[1], &t.Box[2], &t.Box[3], &t.Box[4], &t.Box[5],
			&visible, &t.Label, &t.Rev, &t.Created, &t.Updated, &data); err != nil {
			return nil, fmt.Errorf("store: load tags: %w", err)
		}
		t.Visible = visible != 0
		t.Data = []byte(data)
		out = append(out, t)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: load tags: %w", err)
	}
	return out, nil
}

// LoadKingdoms returns every kingdom row of a world, ordered by creation time then owner. Any error
// fails the world's load. The orphan check (a treasure cell that is no longer TreasureID) is the hub's.
func (s *Store) LoadKingdoms(wid int64) ([]KingdomRow, error) {
	rows, err := s.db.Query(`SELECT owner, name, skin, x, y, z, created FROM kingdoms WHERE wid = ? ORDER BY created, owner`, wid)
	if err != nil {
		return nil, fmt.Errorf("store: load kingdoms: %w", err)
	}
	defer rows.Close()
	var out []KingdomRow
	for rows.Next() {
		var k KingdomRow
		if err := rows.Scan(&k.Owner, &k.Name, &k.Skin, &k.X, &k.Y, &k.Z, &k.Created); err != nil {
			return nil, fmt.Errorf("store: load kingdoms: %w", err)
		}
		out = append(out, k)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: load kingdoms: %w", err)
	}
	return out, nil
}

// tagIDGap is added to the highest tag id ever assigned when the id counter is seeded: it covers an id
// handed out in memory whose row never reached the disk before a crash (geotags spec §3.6).
const tagIDGap = 10000

// TagIDSeed returns the value to seed the server's tag id counter with: the first id handed out is
// the seed plus one. It is max(sqlite_sequence, MAX(id)) + 10,000. AUTOINCREMENT's sequence survives
// the deletion of the highest row, so an id is never reused across restarts.
func (s *Store) TagIDSeed() (int64, error) {
	var seq, maxID int64
	if err := s.db.QueryRow(`SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'geotags'), 0)`).Scan(&seq); err != nil {
		return 0, fmt.Errorf("store: tag id seed: %w", err)
	}
	if err := s.db.QueryRow(`SELECT COALESCE(MAX(id), 0) FROM geotags`).Scan(&maxID); err != nil {
		return 0, fmt.Errorf("store: tag id seed: %w", err)
	}
	return max(seq, maxID) + tagIDGap, nil
}

// LoadPlayer returns a world's saved player by name key. A missing player is (zero, false, nil).
func (s *Store) LoadPlayer(wid int64, nameKey string) (PlayerRow, bool, error) {
	var p PlayerRow
	var x, y, z, yaw, pitch sql.NullFloat64
	var extras string
	err := s.db.QueryRow(
		`SELECT name_key, name, skin, x, y, z, yaw, pitch, extras, last_seen FROM players WHERE wid = ? AND name_key = ?`,
		wid, nameKey).Scan(&p.NameKey, &p.Name, &p.Skin, &x, &y, &z, &yaw, &pitch, &extras, &p.LastSeen)
	if errors.Is(err, sql.ErrNoRows) {
		return PlayerRow{}, false, nil
	}
	if err != nil {
		return PlayerRow{}, false, fmt.Errorf("store: load player: %w", err)
	}
	if x.Valid && y.Valid && z.Valid {
		p.HasPos = true
		p.X, p.Y, p.Z, p.Yaw, p.Pitch = x.Float64, y.Float64, z.Float64, yaw.Float64, pitch.Float64
	}
	p.Extras = []byte(extras)
	return p, true, nil
}

// Flush upserts exactly b.Cells, b.Players, b.Tags and b.Kingdoms, deletes b.TagDel and b.KingdomDel,
// and sets worlds.last_seq, all in one transaction, and returns
// the number of cell rows written. It never touches cells outside the batch (the differential
// rule, spec §4). Each cell row records b.LastSeq as its seq: the batch does not carry per-cell
// seqs, and the batch's seq is an upper bound on each cell's last write.
func (s *Store) Flush(b FlushBatch) (int, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, fmt.Errorf("store: flush: %w", err)
	}
	defer tx.Rollback()

	upserts := 0
	if len(b.Cells) > 0 {
		st, err := tx.Prepare(`INSERT INTO cells (wid, x, y, z, id, fluid, color, seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(wid, x, z, y) DO UPDATE SET id = excluded.id, fluid = excluded.fluid, color = excluded.color, seq = excluded.seq`)
		if err != nil {
			return 0, fmt.Errorf("store: flush: %w", err)
		}
		defer st.Close()
		for _, c := range b.Cells {
			res, err := st.Exec(b.WID, c.X, c.Y, c.Z, c.ID, c.Fluid, c.Color, int64(b.LastSeq))
			if err != nil {
				return 0, fmt.Errorf("store: flush cell: %w", err)
			}
			n, err := res.RowsAffected()
			if err != nil {
				return 0, err
			}
			upserts += int(n)
		}
	}

	if len(b.Players) > 0 {
		st, err := tx.Prepare(`INSERT INTO players (wid, name_key, name, skin, x, y, z, yaw, pitch, extras, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(wid, name_key) DO UPDATE SET name = excluded.name, skin = excluded.skin,
				x = excluded.x, y = excluded.y, z = excluded.z, yaw = excluded.yaw, pitch = excluded.pitch,
				extras = excluded.extras, last_seen = excluded.last_seen`)
		if err != nil {
			return 0, fmt.Errorf("store: flush: %w", err)
		}
		defer st.Close()
		for _, p := range b.Players {
			var x, y, z, yaw, pitch any
			if p.HasPos {
				x, y, z, yaw, pitch = p.X, p.Y, p.Z, p.Yaw, p.Pitch
			}
			extras := string(p.Extras)
			if extras == "" {
				extras = "{}"
			}
			if _, err := st.Exec(b.WID, p.NameKey, p.Name, p.Skin, x, y, z, yaw, pitch, extras, p.LastSeen); err != nil {
				return 0, fmt.Errorf("store: flush player: %w", err)
			}
		}
	}

	if err := flushTags(tx, b); err != nil {
		return 0, err
	}
	if err := flushKingdoms(tx, b); err != nil {
		return 0, err
	}
	if err := flushModStore(tx, b); err != nil {
		return 0, err
	}
	res, err := tx.Exec(`UPDATE worlds SET last_seq = ? WHERE wid = ?`, int64(b.LastSeq), b.WID)
	if err != nil {
		return 0, fmt.Errorf("store: flush last_seq: %w", err)
	}
	if n, err := res.RowsAffected(); err != nil || n != 1 {
		return 0, fmt.Errorf("store: flush: no world %d", b.WID)
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("store: flush commit: %w", err)
	}
	return upserts, nil
}

// flushTags applies a batch's tag deletions, then its upserts. Every upserted row first has its key
// cleared (all of them, before any upsert), so a batch that moves a key from one tag to another, or
// swaps two, never trips the unique (wid, tagger, key) index half-way: the in-memory set is
// consistent, and so are the final rows.
func flushTags(tx *sql.Tx, b FlushBatch) error {
	for _, id := range b.TagDel {
		if _, err := tx.Exec(`DELETE FROM geotags WHERE id = ? AND wid = ?`, id, b.WID); err != nil {
			return fmt.Errorf("store: flush tag delete: %w", err)
		}
	}
	if len(b.Tags) == 0 {
		return nil
	}
	unkey, err := tx.Prepare(`UPDATE geotags SET key = '' WHERE id = ? AND wid = ?`)
	if err != nil {
		return fmt.Errorf("store: flush tags: %w", err)
	}
	defer unkey.Close()
	up, err := tx.Prepare(`INSERT INTO geotags (id, wid, tagger, by, type, key, x0, y0, z0, x1, y1, z1, visible, label, rev, created, updated, data)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET tagger = excluded.tagger, by = excluded.by, type = excluded.type, key = excluded.key,
			x0 = excluded.x0, y0 = excluded.y0, z0 = excluded.z0, x1 = excluded.x1, y1 = excluded.y1, z1 = excluded.z1,
			visible = excluded.visible, label = excluded.label, rev = excluded.rev, created = excluded.created,
			updated = excluded.updated, data = excluded.data`)
	if err != nil {
		return fmt.Errorf("store: flush tags: %w", err)
	}
	defer up.Close()
	for _, t := range b.Tags {
		if _, err := unkey.Exec(t.ID, b.WID); err != nil {
			return fmt.Errorf("store: flush tag: %w", err)
		}
	}
	for _, t := range b.Tags {
		data := string(t.Data)
		if data == "" {
			data = "{}"
		}
		if _, err := up.Exec(t.ID, b.WID, t.Tagger, t.By, t.Type, t.Key,
			t.Box[0], t.Box[1], t.Box[2], t.Box[3], t.Box[4], t.Box[5],
			boolInt(t.Visible), t.Label, t.Rev, t.Created, t.Updated, data); err != nil {
			return fmt.Errorf("store: flush tag: %w", err)
		}
	}
	return nil
}

// flushKingdoms applies a batch's kingdom deletions, then its upserts (by owner). The hub hands the
// final state per owner, so a move within one flush window is a single upsert over the old row; the
// deletes still go first, so a batch that names one owner in both ends with the upsert.
func flushKingdoms(tx *sql.Tx, b FlushBatch) error {
	for _, owner := range b.KingdomDel {
		if _, err := tx.Exec(`DELETE FROM kingdoms WHERE wid = ? AND owner = ?`, b.WID, owner); err != nil {
			return fmt.Errorf("store: flush kingdom delete: %w", err)
		}
	}
	if len(b.Kingdoms) == 0 {
		return nil
	}
	up, err := tx.Prepare(`INSERT INTO kingdoms (wid, owner, name, skin, x, y, z, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(wid, owner) DO UPDATE SET name = excluded.name, skin = excluded.skin,
			x = excluded.x, y = excluded.y, z = excluded.z, created = excluded.created`)
	if err != nil {
		return fmt.Errorf("store: flush kingdoms: %w", err)
	}
	defer up.Close()
	for _, k := range b.Kingdoms {
		if _, err := up.Exec(b.WID, k.Owner, k.Name, k.Skin, k.X, k.Y, k.Z, k.Created); err != nil {
			return fmt.Errorf("store: flush kingdom: %w", err)
		}
	}
	return nil
}

// LoadModStore returns every mod storage row of a world as mod -> scope -> key -> JSON text.
func (s *Store) LoadModStore(wid int64) (map[string]map[string]map[string]string, error) {
	rows, err := s.db.Query(`SELECT mod, scope, key, value FROM mod_store WHERE wid = ?`, wid)
	if err != nil {
		return nil, fmt.Errorf("store: load mod store: %w", err)
	}
	defer rows.Close()
	out := map[string]map[string]map[string]string{}
	for rows.Next() {
		var mod, scope, key, value string
		if err := rows.Scan(&mod, &scope, &key, &value); err != nil {
			return nil, fmt.Errorf("store: load mod store: %w", err)
		}
		if out[mod] == nil {
			out[mod] = map[string]map[string]string{}
		}
		if out[mod][scope] == nil {
			out[mod][scope] = map[string]string{}
		}
		out[mod][scope][key] = value
	}
	return out, rows.Err()
}

// flushModStore applies a batch's mod storage deletions, then its upserts.
func flushModStore(tx *sql.Tx, b FlushBatch) error {
	for _, k := range b.ModDel {
		if _, err := tx.Exec(`DELETE FROM mod_store WHERE wid = ? AND mod = ? AND scope = ? AND key = ?`, k.WID, k.Mod, k.Scope, k.Key); err != nil {
			return fmt.Errorf("store: flush mod delete: %w", err)
		}
	}
	if len(b.ModSet) == 0 {
		return nil
	}
	up, err := tx.Prepare(`INSERT INTO mod_store (wid, mod, scope, key, value) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(wid, mod, scope, key) DO UPDATE SET value = excluded.value`)
	if err != nil {
		return fmt.Errorf("store: flush mod store: %w", err)
	}
	defer up.Close()
	for _, r := range b.ModSet {
		if _, err := up.Exec(r.WID, r.Mod, r.Scope, r.Key, r.Value); err != nil {
			return fmt.Errorf("store: flush mod row: %w", err)
		}
	}
	return nil
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}
