package net

import (
	"errors"
	"log"
	"sync"
	"sync/atomic"
	"time"

	"minicraft/server/internal/hub"
	"minicraft/server/internal/proto"
	"minicraft/server/internal/store"
)

// unloadDelay is how long an empty world stays loaded (spec §3.1: 60 s). Tests shorten it.
var unloadDelay = hub.UnloadDelay

const flushQueue = 64

var (
	errUnknownWorld = errors.New("unknown world")
	errClosed       = errors.New("server shutting down")
	errOccupied     = errors.New("world has players online")
)

type entry struct{ w *hub.World }

// Registry holds the loaded worlds and the single persistence writer.
//
// Every load, join and unload happens under mu (spec §3.1, gate-2 B2): Join holds it from the
// lookup until the world's run() has registered the player, and tryUnload re-checks Empty under
// it, so a join either finds the live world or reloads it from the store. run() never takes mu:
// the unload timer is the world's time.AfterFunc goroutine.
type Registry struct {
	st      *store.Store
	flushCh chan store.FlushBatch
	syncCh  chan chan struct{}
	wdone   chan struct{}

	mu     sync.Mutex
	loaded map[string]*entry
	closed bool

	// tagIDs is the one counter every world takes geotag ids from (so an id is unique across the
	// server); seeded from the store on the first load (geotags spec §3.6).
	tagIDs    atomic.Int64
	idsSeeded bool

	// Test hooks and counters.
	afterGetBeforeJoin func()
	onTryUnload        func()
	loads, unloads     atomic.Int64

	// used is set on every load; Busy reads and clears it.
	used atomic.Bool

	// clock is the one clock of the mod rules (budgets, gaps, reserves, host seen). Tests replace it with
	// setClock; the 1 s host ticker reads it from its own goroutine, so it is an atomic pointer.
	clock atomic.Pointer[func() time.Time]

	// seen is the host-seen state of the mods; hostStop ends the 1 s ticker that publishes its changes.
	seen     *hostSeen
	hostStop chan struct{}
}

func newRegistry(st *store.Store) *Registry {
	r := &Registry{
		st:      st,
		flushCh: make(chan store.FlushBatch, flushQueue),
		syncCh:  make(chan chan struct{}),
		wdone:   make(chan struct{}),
		loaded:  map[string]*entry{},
	}
	r.seen = newHostSeen(r.now)
	r.hostStop = make(chan struct{})
	go r.writer()
	go r.hostLoop()
	return r
}

// now is the registry's clock (time.Now unless a test set another one).
func (r *Registry) now() time.Time {
	if f := r.clock.Load(); f != nil {
		return (*f)()
	}
	return time.Now()
}

// setClock replaces the clock of the mod rules. Tests only; worlds read r.now on every use, so it also
// reaches a world that is already loaded.
func (r *Registry) setClock(now func() time.Time) { r.clock.Store(&now) }

// writer is the one goroutine that writes world state to the store. A failed flush is logged;
// the loop never exits until flushCh is closed.
func (r *Registry) writer() {
	defer close(r.wdone)
	for {
		select {
		case b, ok := <-r.flushCh:
			if !ok {
				return
			}
			r.write(b)
		case ack := <-r.syncCh:
			// Everything handed over before the sync request is in flushCh's buffer (a batch
			// being written was received before this case ran).
			for drained := false; !drained; {
				select {
				case b, ok := <-r.flushCh:
					if !ok {
						close(ack)
						return
					}
					r.write(b)
				default:
					drained = true
				}
			}
			close(ack)
		}
	}
}

func (r *Registry) write(b store.FlushBatch) {
	if _, err := r.st.Flush(b); err != nil {
		log.Printf("registry: flush world %d: %v", b.WID, err)
	}
}

// sync waits until every batch handed to the writer so far is in the store.
func (r *Registry) sync() {
	ack := make(chan struct{})
	select {
	case r.syncCh <- ack:
		<-ack
	case <-r.wdone:
	}
}

// getLocked returns the loaded world, loading it from the store if needed. r.mu is held.
func (r *Registry) getLocked(uuid string) (*entry, error) {
	if r.closed {
		return nil, errClosed
	}
	if e := r.loaded[uuid]; e != nil {
		return e, nil
	}
	row, ok, err := r.st.GetWorld(uuid)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, errUnknownWorld
	}
	cells, lastSeq, err := r.st.LoadCells(row.WID)
	if err != nil {
		return nil, err
	}
	row.LastSeq = lastSeq
	tags, err := r.st.LoadTags(row.WID)
	if err != nil {
		return nil, err
	}
	// Kingdoms spec §5: WithKingdoms drops (and logs, and queues for deletion) a kingdom whose
	// treasure cell is no longer TreasureID; it needs the cells, which the world holds.
	kingdoms, err := r.st.LoadKingdoms(row.WID)
	if err != nil {
		return nil, err
	}
	mods, err := r.st.WorldMods(row.WID)
	if err != nil {
		return nil, err
	}
	modRows, err := r.st.LoadModStore(row.WID)
	if err != nil {
		return nil, err
	}
	if !r.idsSeeded {
		seed, err := r.st.TagIDSeed()
		if err != nil {
			return nil, err
		}
		r.tagIDs.Store(seed)
		r.idsSeeded = true
	}
	e := &entry{}
	e.w = hub.NewWorld(row, cells, r.st, r.flushCh,
		hub.WithTags(tags, &r.tagIDs),
		hub.WithKingdoms(kingdoms),
		hub.WithMods(mods),
		hub.WithModStore(modRows),
		hub.WithClock(r.now),
		hub.WithHosts(r.seen.published),
		hub.WithOnIdle(unloadDelay, func() { r.tryUnload(uuid, e) }))
	r.loaded[uuid] = e
	r.loads.Add(1)
	r.used.Store(true)
	return e, nil
}

// Join finds or loads the world and joins s to it, all under mu.
func (r *Registry) Join(uuid string, h proto.Hello, s hub.Sender) (*hub.World, hub.JoinResult, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	e, err := r.getLocked(uuid)
	if err != nil {
		return nil, hub.JoinResult{}, err
	}
	// Planet spec §4: an older client must not open a newer world (it would crash on its generator), and a
	// world this server can't host is refused to everyone. Checked before e.w.Join, so a stale tab never
	// takes over the kid's live session first. A newer client is never refused for its gen.
	if g := e.w.Gen(); !supportedGen[g] || h.Gen < g {
		return nil, hub.JoinResult{}, &hub.JoinError{Code: proto.CloseGenUnsupported, Message: "gen_unsupported"}
	}
	// Spec C §4.3: a world with a mod on admits only clients that read the mod frames. The gate looks at the
	// list as it is now, so a switch that went off lifts it; a row from the past gates nothing.
	if len(e.w.Mods()) > 0 && max(h.Ver, 0) < proto.MinClientWithMods {
		return nil, hub.JoinResult{}, &hub.JoinError{Code: proto.CloseProto, Message: "outdated", Min: proto.MinClientWithMods}
	}
	if r.afterGetBeforeJoin != nil {
		r.afterGetBeforeJoin()
	}
	res, err := e.w.Join(h, s)
	if err != nil {
		return nil, hub.JoinResult{}, err
	}
	return e.w, res, nil
}

// SetMods stores the world's enabled mod names and applies them to the loaded world, all under mu, so a hello
// cannot load the world with a stale list and a PUT cannot be lost between a load and its list. It holds mu
// while it waits for the world's run() (at most 5 s): joins wait for it. It returns the world's listing row.
func (r *Registry) SetMods(uuid string, names []string) (proto.WorldListing, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return proto.WorldListing{}, errClosed
	}
	row, ok, err := r.st.GetWorld(uuid)
	if err != nil {
		return proto.WorldListing{}, err
	}
	if !ok {
		return proto.WorldListing{}, errUnknownWorld
	}
	if err := r.st.SetWorldMods(row.WID, names); err != nil {
		return proto.WorldListing{}, err
	}
	var online []proto.PlayerInfo
	if e := r.loaded[uuid]; e != nil {
		e.w.SetMods(names)
		online = e.w.Online()
	}
	return listing(row, online, names), nil
}

// JoinMod joins a mod host to a loaded world. It never loads a world: a world that is not loaded is "mod off"
// (4010), so a host that polls cannot keep a world in memory. The refusals of the world's own checks (unknown
// pack, switch off, no human online, another bid) come back as JoinErrors.
func (r *Registry) JoinMod(uuid string, h proto.Hello, s hub.Sender) (*hub.World, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return nil, errClosed
	}
	e := r.loaded[uuid]
	if e == nil {
		return nil, &hub.JoinError{Code: proto.CloseModOff, Message: "mod_off"}
	}
	if err := e.w.JoinMod(h, s); err != nil {
		return nil, err
	}
	return e.w, nil
}

// LoadedMods lists the enabled mods of a loaded world. False when the world is not loaded. For tests.
func (r *Registry) LoadedMods(uuid string) ([]string, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	e := r.loaded[uuid]
	if e == nil {
		return nil, false
	}
	return e.w.Mods(), true
}

// HumansOnline counts the online non-bot players of a loaded world (0 when it is not loaded). For tests.
func (r *Registry) HumansOnline(uuid string) int {
	r.mu.Lock()
	defer r.mu.Unlock()
	if e := r.loaded[uuid]; e != nil {
		return e.w.HumanCount()
	}
	return 0
}

// tryUnload runs on the world's idle timer. Under mu it re-checks that e is still the loaded
// world and still empty, stops it (its final flush included), and waits for that flush to reach
// the store, so a reload reads it.
func (r *Registry) tryUnload(uuid string, e *entry) {
	if r.onTryUnload != nil {
		r.onTryUnload()
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed || r.loaded[uuid] != e || !e.w.Empty() {
		return
	}
	r.unloadLocked(uuid, e)
}

func (r *Registry) unloadLocked(uuid string, e *entry) {
	e.w.Stop()
	delete(r.loaded, uuid)
	r.sync()
	r.unloads.Add(1)
}

// Busy reports whether a world is loaded now or was loaded since the last call: the hourly
// backup runs "while any world is loaded" (spec §9), including one played between two ticks.
func (r *Registry) Busy() bool {
	used := r.used.Swap(false)
	r.mu.Lock()
	n := len(r.loaded)
	r.mu.Unlock()
	return used || n > 0
}

// Online returns the online players of each loaded world, by uuid.
func (r *Registry) Online() map[string][]proto.PlayerInfo {
	r.mu.Lock()
	ws := make(map[string]*hub.World, len(r.loaded))
	for uuid, e := range r.loaded {
		ws[uuid] = e.w
	}
	r.mu.Unlock()
	out := make(map[string][]proto.PlayerInfo, len(ws))
	for uuid, w := range ws {
		out[uuid] = w.Online()
	}
	return out
}

// Delete removes a world and its rows. A loaded world with a human player online is refused; a
// loaded world with only bots online has its bots kicked with 4006 first (spec §4: bots don't
// block deletion). Either way, once it's clear to proceed the world is unloaded (stopped
// unconditionally, not re-checking Empty()): the bot kick lands first via inbox FIFO order, and
// Stop's cmdStop goes through that same FIFO inbox and blocks on <-w.done, so the count it changes
// has already settled — not asynchronously — by the time Stop returns, and its final flush lands
// before the rows go.
func (r *Registry) Delete(uuid string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return errClosed
	}
	if e := r.loaded[uuid]; e != nil {
		if e.w.HumanCount() > 0 {
			return errOccupied
		}
		if !e.w.Empty() {
			// Only bots are online: kick them (queued before Stop, so FIFO guarantees it runs
			// first) and unload unconditionally.
			e.w.KickBots(proto.CloseUnknownWorld, "unknown_world")
		}
		r.unloadLocked(uuid, e)
	}
	row, ok, err := r.st.GetWorld(uuid)
	if err != nil {
		return err
	}
	if !ok {
		return errUnknownWorld
	}
	return r.st.DeleteWorld(row.WID)
}

// StopAll stops every loaded world (each hands over its final flush) and refuses any later
// load. It then closes the writer and waits for it to finish writing.
func (r *Registry) StopAll() {
	r.mu.Lock()
	if r.closed {
		r.mu.Unlock()
		<-r.wdone
		return
	}
	r.closed = true
	close(r.hostStop)
	var wg sync.WaitGroup
	for uuid, e := range r.loaded {
		wg.Add(1)
		go func() {
			defer wg.Done()
			e.w.Stop()
		}()
		delete(r.loaded, uuid)
	}
	wg.Wait()
	r.mu.Unlock()
	close(r.flushCh)
	<-r.wdone
}
