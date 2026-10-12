/**
 * The pack lifecycle both hosts share (mod system spec §7.4): which packs run, the fixed step, the event queue, error
 * isolation, the HUD and toast plumbing, `notifyCraft`. A host (host-browser.ts over a real World and GameLoop, host-fake.ts over
 * an in-memory World) gives it a `CoreEnv`: how to build a pack's `ModApi`, how to listen to the world, where storage lives.
 *
 * Zero cost with no pack: until a pack is switched on there is no EditQueue, no world listener and no tracked index (`attach` is
 * not called), and `step` only returns. The last pack going off undoes all of it.
 *
 * A mod's own `mod` edits are not delivered back (spec §7.3, the host's rule); tracked add/remove go only to the pack that tracks that row.
 *
 * The roster (Mod API v3, spec C section 6). Solo: the roster is `[env.me()]` and exists before a pack's `init`, so an init-time HUD
 * line reaches the player; `onJoin(me)` runs after `init`, `stop()` calls `onLeave(me, why)` once. Multi (`env.multi`): the host
 * calls `playerJoined(p)` and `playerLeft(p, why)`; a player joins the roster BEFORE the `init` of a pack that starts later, and
 * `onJoin(p)` runs after `init` for every roster player; `stop()` calls `onLeave(p, why)` for EVERY roster player, then `dispose`.
 * A HUD line or toast for an id that is not on the roster is dropped.
 */
import { normalizeCode } from '../data/normalize-code';
import { EditQueue, type QueueItem } from './edit-queue';
import { Stepper, STEP_MS, createModStorage, seededRandom, type ApiCtx } from './api';
import type { Cell, HudBarOpts, HudRowOpts, ModApi, ModInstance, ModMarker, ModPlayer, PackDef, LeaveWhy } from './types';
import type { ModHost } from './host-browser';

/** How a host listens to its world. */
export interface WorldBinding {
	/** The first pack is on: start feeding `queue` from the world and build the tracked index (empty until `setRows`). */
	attach(queue: EditQueue): void;
	/** The last pack is off: unregister everything. */
	detach(): void;
	/** The union of the tracked rows of the packs that are on (base block names). */
	setRows(rows: readonly string[]): void;
	tracked(rows: readonly string[]): Iterable<Cell & { id: number }>;
}

export interface CoreEnv {
	/** The compiled packs. */
	packs: readonly PackDef[];
	seed: number;
	nowMs(): number;
	markDirty(): void;
	/** True on a multiplayer host: the roster comes from `playerJoined`/`playerLeft`, not from `me()`. Absent: solo. */
	multi?: boolean;
	/**
	 * The one live store of the mods record (read by autosave through getMods). `scope` is `''` (absent) for the world's storage, or a
	 * player's key (Mod API v3: one record per player).
	 */
	store: {
		load(pack: string, scope?: string): Record<string, unknown>; save(pack: string, rec: Record<string, unknown>, scope?: string): void; setEnabled(pack: string, on: boolean): void;
		/** True after the server refused a write of that scope (the node host sets it on a `mod-ack` refusal): `storage.set` on it returns false from then on. */
		refused?(pack: string, scope: string): boolean;
	};
	hud: {
		setLine(mod: string, text: string | null): void; setBar(mod: string, f: number | null): void;
		/**
		 * Mod API v2 rows (spec B §4); optional until the browser host fills them (B2h). Every `hud.line`/`hud.bar` call reaches
		 * here with its row ('main' included, which setLine/setBar also get in solo); `clearRows` drops every row of the mod, of every player.
		 * `playerId`: the player whose HUD it is (solo and the host: 0).
		 */
		row?: { line(mod: string, row: string, text: string | null, opts: HudRowOpts, playerId?: number): void; bar(mod: string, row: string, f: number | null, opts: HudBarOpts, playerId?: number): void };
		clearRows?(mod: string): void;
		/** A player left: drop every row of `mod` he had. */
		clearPlayer?(mod: string, playerId: number): void;
	};
	/** `playerId`: whose toast it is (given in multi only; solo toasts are the player's). */
	toast(text: string, opts?: { merge?: string; playerId?: number }): void;
	/** Drop the merge toasts whose key starts with `<mod>:`; with `playerId`, only that player's. */
	clearToasts(mod: string, playerId?: number): void;
	/**
	 * Takes down what a pack drew (its mobs, markers and `mod:<pack>:` cracks, spec B §4). Called when a pack stops, after the rules'
	 * `onLeave`/`dispose` and before its HUD rows go. Absent: nothing was drawn.
	 */
	clearDrawn?(pack: string): void;
	/** The live map markers of all packs on (`ModHost.markers()`). Absent: none. */
	markers?(): readonly ModMarker[];
	/** The mod write budget starts again (loop.beginModTick). */
	beginTick(): void;
	me(): ModPlayer;
	world: WorldBinding;
	createApi(ctx: ApiCtx): ModApi;
}

/** After this many throws in a row a hook is disabled until the pack is switched off and on. */
const HOOK_FAILS_MAX = 5;
/** A tick longer than this logs a warning, at most once a second. */
const SLOW_TICK_MS = 8;

/** The hooks that still run for a stopped pack: they undo what the pack did. */
const CLEANUP_HOOKS: ReadonlySet<string> = new Set(['onLeave', 'dispose']);

class HookGuard {
	private hooks = new Map<string, { fails: number; logged: boolean; off: boolean }>();

	constructor(private readonly pack: string, private readonly onStopped: () => void) {}

	private allOff = false;

	/** Stops every hook of the pack except the cleanup ones (`onLeave`, `dispose`), which still run when the player switches the pack off. */
	disableAll(): void {
		this.allOff = true;
	}

	/** Runs `fn`; a throw is counted, logged (once per hook) and swallowed. A disabled hook is not run, and when any hook is disabled none is. */
	run<T>(hook: string, fn: () => T): T | undefined {
		let s = this.hooks.get(hook);
		if (s === undefined) this.hooks.set(hook, (s = { fails: 0, logged: false, off: false }));
		if (s.off || (this.allOff && !CLEANUP_HOOKS.has(hook))) return undefined;
		try {
			const r = fn();
			s.fails = 0;
			return r;
		} catch (e) {
			s.fails++;
			if (!s.logged) {
				s.logged = true;
				console.error(`[mod ${this.pack}] ${hook} threw`, e);
			}
			if (s.fails >= HOOK_FAILS_MAX) {
				s.off = true;
				this.onStopped();
			}
			return undefined;
		}
	}
}

/** `stopped`: a hook was disabled (the pack shows its "stopped" line). `ended`: onLeave and dispose have run, once. */
type Running = {
	pack: PackDef; instance: ModInstance; guard: HookGuard; stopped: boolean; ended: boolean; api: ModApi | null;
	/** The open player scopes of this run, by player key (multi). A scope is dropped when its player leaves, and loaded again from the store if he returns. */
	scopes: Map<string, ModApi['storage']>;
};

/** A storage that reads empty and refuses every write: what `playerStorage` answers for an id that is not on the roster. */
function closedStorage(): ModApi['storage'] {
	return createModStorage({ get: () => ({}), set: () => undefined, refused: () => true }, () => undefined);
}

export class HostCore implements ModHost {
	readonly stats = { lastTickMs: 0 };
	private running: Running[] = [];
	private queue: EditQueue | null = null;
	private ticks = 0;
	private lastSlowWarn = -Infinity;
	private readonly stepper = new Stepper(() => this.tick());
	/** Multi only: the players on the roster, in join order. Solo has no list: the roster is `[env.me()]`. */
	private joined: ModPlayer[] = [];

	constructor(private readonly env: CoreEnv, activeNames: readonly string[]) {
		for (const name of activeNames) {
			const pack = env.packs.find((p) => p.name === name);
			if (pack !== undefined && !this.isOn(name)) this.start(pack);
		}
	}

	step(dtSeconds: number): void {
		if (this.running.length === 0) return;
		this.stepper.step(dtSeconds);
	}

	setPackEnabled(name: string, on: boolean): void {
		const pack = this.env.packs.find((p) => p.name === name);
		if (on) {
			if (pack === undefined || this.isOn(name)) return;
			this.env.store.setEnabled(name, true);
			this.start(pack);
		} else {
			this.env.store.setEnabled(name, false);
			this.stop(name);
		}
		this.env.markDirty();
	}

	notifyCraft(playerId: number, recipeId: string, kind: 'block' | 'pickaxe' | 'research'): void {
		for (const r of [...this.running]) r.guard.run('onCraft', () => r.instance.onCraft?.({ playerId, recipeId, kind }));
	}

	/**
	 * A code typed in the I screen that no core cheat matched. Each pack on hears `onCode` in turn; the first text returned is the answer (the
	 * toast), the rest do not hear it. A blank code, a pack without the hook and a pack that threw all answer nothing.
	 */
	notifyCode(playerId: number, text: string): string | undefined {
		const key = normalizeCode(text);
		if (key === '') return undefined;
		for (const r of [...this.running]) {
			const out = r.guard.run('onCode', () => r.instance.onCode?.({ playerId, text, key }));
			if (typeof out === 'string' && out !== '') return out;
		}
		return undefined;
	}

	// ---- the roster (Mod API v3) ----

	/** The roster now. Solo: `[me()]`, always. Multi: the players the host announced, by `playerJoined`. */
	roster(): ModPlayer[] {
		return this.env.multi === true ? [...this.joined] : [this.env.me()];
	}

	/**
	 * Multi: `p` joins the roster. A pack that is already running hears `onJoin(p)` now; a pack that starts later finds `p` on the roster
	 * BEFORE its `init` (so an init-time HUD line reaches him) and hears `onJoin(p)` after it. Solo: nothing (the roster is `[me()]`).
	 */
	playerJoined(p: ModPlayer): void {
		if (this.env.multi !== true) return;
		const at = this.joined.findIndex((q) => q.id === p.id);
		if (at >= 0) this.joined[at] = p;
		else this.joined.push(p);
		for (const r of [...this.running]) {
			if (r.ended) continue;
			r.guard.run('onJoin', () => r.instance.onJoin?.(p));
		}
	}

	/**
	 * Multi: `onLeave(p, why)` on every running pack (while `p` is still on the roster, so the pack can still write his HUD and his
	 * storage scope), then his HUD rows, his merge toasts and his open scope go, then `p` leaves the roster.
	 */
	playerLeft(p: ModPlayer, why: LeaveWhy): void {
		if (this.env.multi !== true) return;
		const mine = this.joined.find((q) => q.id === p.id);
		if (mine === undefined) return;
		for (const r of [...this.running]) {
			if (!r.ended) r.guard.run('onLeave', () => r.instance.onLeave?.(mine, why));
			this.env.hud.clearPlayer?.(r.pack.name, mine.id);
			this.env.clearToasts(r.pack.name, mine.id);
			r.scopes.delete(mine.key);
		}
		this.joined = this.joined.filter((q) => q.id !== p.id);
	}

	/** Multi: the player is away from the game (or back). `players()` shows it. */
	setAway(id: number, away: boolean): void {
		const at = this.joined.findIndex((q) => q.id === id);
		if (at >= 0) this.joined[at] = { ...this.joined[at], away };
	}

	private onRoster(id: number): boolean {
		return this.env.multi === true ? this.joined.some((q) => q.id === id) : id === 0;
	}

	/** Ends every pack; the enabled list is left alone (leaving a world is not a switch-off). */
	dispose(): void {
		for (const r of [...this.running]) this.stop(r.pack.name, 'exit');
	}

	enabledPacks(): string[] {
		return this.running.map((r) => r.pack.name);
	}

	/** For tests and the dev oracle (`window.__mc`): the `ModApi` a running pack received, so a debug session can call a verb the way the pack would. */
	apiOf(name: string): ModApi | undefined {
		return this.running.find((r) => r.pack.name === name)?.api ?? undefined;
	}

	/** The map markers of the packs on right now. */
	markers(): readonly ModMarker[] {
		return this.env.markers?.() ?? [];
	}

	/** For tests: what the host holds right now. */
	inspect(): { queue: boolean; running: string[] } {
		return { queue: this.queue !== null, running: this.enabledPacks() };
	}

	private isOn(name: string): boolean {
		return this.running.some((r) => r.pack.name === name);
	}

	private start(pack: PackDef): void {
		if (this.queue === null) {
			this.queue = new EditQueue();
			this.env.world.attach(this.queue);
		}
		const run: Running = { pack, instance: {}, guard: new HookGuard(pack.name, () => this.markStopped(run)), stopped: false, ended: false, api: null, scopes: new Map() };
		this.running.push(run);
		this.env.world.setRows(this.rows());
		let rec = this.env.store.load(pack.name);
		const { env } = this;
		const storage = createModStorage({ get: () => rec, set: (next) => { rec = next; env.store.save(pack.name, next); }, refused: () => env.store.refused?.(pack.name, '') === true }, () => env.markDirty());
		const ctx: ApiCtx = {
			pack,
			isPackOn: (name) => this.isOn(name),
			tracked: () => env.world.tracked(pack.trackedBlocks ?? []),
			now: () => this.ticks * STEP_MS,
			random: seededRandom(env.seed, pack.name),
			hud: {
				// A call for a player who is not on the roster is dropped. The `main` row also reaches the one-line HUD (setLine/setBar) in solo only: it has no player.
				line: (playerId, text, opts) => {
					if (run.stopped || !this.onRoster(playerId)) return;
					const row = opts?.row ?? 'main';
					if (row === 'main' && env.multi !== true) env.hud.setLine(pack.name, text);
					env.hud.row?.line(pack.name, row, text, { ...opts, row }, playerId);
				},
				bar: (playerId, f, opts) => {
					if (run.stopped || !this.onRoster(playerId)) return;
					const row = opts?.row ?? 'main';
					if (row === 'main' && env.multi !== true) env.hud.setBar(pack.name, f);
					env.hud.row?.bar(pack.name, row, f, { ...opts, row }, playerId);
				},
				toast: (playerId, text, merge) => {
					if (run.stopped || !this.onRoster(playerId)) return;
					const m = merge === undefined ? undefined : `${pack.name}:${merge}`;
					if (env.multi === true) env.toast(text, m === undefined ? { playerId } : { merge: m, playerId });
					else env.toast(text, m === undefined ? undefined : { merge: m });
				},
			},
			storage,
			playerStorage: (playerId) => {
				if (env.multi !== true) return playerId === 0 ? storage : closedStorage();
				const who = this.joined.find((q) => q.id === playerId);
				if (who === undefined || who.key === '') return closedStorage();
				let st = run.scopes.get(who.key);
				if (st === undefined) {
					const scope = who.key;
					let scoped = env.store.load(pack.name, scope);
					st = createModStorage({
						get: () => scoped, set: (next) => { scoped = next; env.store.save(pack.name, next, scope); }, refused: () => env.store.refused?.(pack.name, scope) === true,
					}, () => env.markDirty());
					run.scopes.set(scope, st);
				}
				return st;
			},
		};
		const api = env.createApi(ctx);
		run.api = api;
		const inst = run.guard.run('init', () => pack.rules?.().init(api));
		run.instance = inst ?? {};
		if (inst === undefined && pack.rules !== undefined) this.markStopped(run); // init threw
		for (const p of this.roster()) run.guard.run('onJoin', () => run.instance.onJoin?.(p));
	}

	private stop(name: string, why: LeaveWhy = 'off'): void {
		const run = this.running.find((r) => r.pack.name === name);
		if (run === undefined) return;
		this.end(run, why);
		this.env.hud.clearRows?.(name);
		this.env.hud.setLine(name, null);
		this.env.hud.setBar(name, null);
		this.env.clearToasts(name);
		this.running = this.running.filter((r) => r !== run);
		if (this.running.length === 0) {
			this.env.world.detach();
			this.queue = null;
			this.stepper.reset();
		} else this.env.world.setRows(this.rows());
	}

	/**
	 * The first half of every way a pack stops (spec B §4), once per run: the rules' `onLeave` and `dispose` (they flush what they
	 * hold, so they run while the pack's ports still work), then what the pack drew is taken down. A pack that crashed
	 * (`markStopped`) has already done this, so switching it off later does it no second time.
	 */
	private end(run: Running, why: LeaveWhy): void {
		if (run.ended) return;
		run.ended = true;
		for (const p of this.roster()) run.guard.run('onLeave', () => run.instance.onLeave?.(p, why));
		run.guard.run('dispose', () => run.instance.dispose?.());
		this.env.clearDrawn?.(run.pack.name);
	}

	private markStopped(run: Running): void {
		run.stopped = true;
		run.guard.disableAll(); // no half-stopped pack: the other hooks must not run under a "stopped" line
		this.end(run, 'off'); // flush first, then clear mobs, markers and cracks; the HUD rows and the "stopped" line come last
		this.env.hud.clearRows?.(run.pack.name);
		this.env.hud.setBar(run.pack.name, null);
		this.env.hud.setLine(run.pack.name, `${run.pack.label} stopped. Start the world again.`);
	}

	private rows(): string[] {
		return [...new Set(this.running.flatMap((r) => r.pack.trackedBlocks ?? []))];
	}

	private tick(): void {
		const t0 = this.env.nowMs();
		this.env.beginTick();
		const items: QueueItem[] = this.queue === null ? [] : this.queue.drain();
		for (const r of [...this.running]) {
			for (const e of items) {
				if (e.kind === 'tracked') {
					if (r.pack.trackedBlocks?.includes(e.row)) r.guard.run('onTracked', () => r.instance.onTracked?.({ x: e.x, y: e.y, z: e.z, id: e.id, added: e.added }));
				} else if (e.kind !== 'mod') r.guard.run('onBlockEdit', () => r.instance.onBlockEdit?.(e));
			}
			r.guard.run('tick', () => r.instance.tick?.(STEP_MS));
		}
		this.ticks++;
		const dur = this.env.nowMs() - t0;
		this.stats.lastTickMs = dur;
		if (dur > SLOW_TICK_MS && t0 - this.lastSlowWarn >= 1000) {
			this.lastSlowWarn = t0;
			console.warn(`[mods] a tick took ${dur.toFixed(1)} ms (more than ${SLOW_TICK_MS} ms)`);
		}
	}
}
