/**
 * ModClient (spec C section 7.1, C2a.2): the SDK client of the mod host. One client is one connection to one world.
 *
 * - `listWorlds()` is `GET /mod/worlds?mod=<mod>` with the mod token. A call also marks the host *seen* on the server.
 * - `connect(uuid)` opens the socket with the mod token and `hello.mod`, builds the world model (`createWorld`: snapshot, the overlay,
 *   the echo rule, the `deny` restore, all in `WorldCore`) and the `KingdomStore`, and keeps the player table, the `mod-up` states and the
 *   `mod-store` pages. It resolves after a short settle, so the pages that follow the snapshot are in `storagePages()` before a pack starts.
 * - ONE EDIT PATH (C38). `NodePort` writes `session.world` inside `withKind('mod')`; `world.onLocalWrite` is `MpSync.record`; `flushEdits()`
 *   is `MpSync.flushFrame()`. `ModClient` never builds an `edit` frame. It never sends a frame the mod role may not send (`pos`, `fx`, `extras`).
 * - No reconnect. A close ends the session (`close` event) and the runner goes back to its poll (C18).
 * - The token is never logged: every text that leaves this class passes through `redactToken`.
 */
import { MpClient, type MpHandlers } from '../../../src/net/mp-client';
import { CLIENT_VERSION, PROTO, type DenyMsg, type EditOut, type Hello, type Kingdom, type ModUpCode, type ModUpCraft, type ModUpMsg, type ModUpState, type PlayerInfo, type ServerMsg, type Welcome } from '../../../src/net/protocol';
import { NEWEST_GEN_VERSION } from '../../../src/engine/world/generation';
import { KingdomStore } from '../../../src/net/kingdoms';
import type { StorageLike } from '../../../src/net/mp-sync';
import type { World } from '../../../src/engine/world/world';
import type { ModLink } from '../../../src/mods/loopback';
import { createWorld, type WorldCore } from './bot-world';
import type { WebSocketCtor } from './bot-client';

export type ModClientOptions = {
	url: string; token: string; mod: string; bid: string; WebSocket?: WebSocketCtor;
	/** How long the connect waits for the `mod-store` pages that follow the snapshot, in ms (default 100). Each page restarts the clock. */
	settleMs?: number;
	/** Where an internal error line goes (default `console.error`). It is redacted first. */
	log?: (line: string) => void;
	/** The time-out of `listWorlds`, in ms (default 4,000). */
	httpTimeoutMs?: number;
};
export type ModWorldRow = { uuid: string; name: string; humans: number };
export type PlayerRecord = { serverId: number; key: string; name: string; skin: string; hasPose: boolean; x: number; y: number; z: number; state: ModUpState | null };

/** One edit that changed the world, from a server `edit` frame. `oldId` is null when the chunk was not built (the overlay holds the new value). */
export type ModEditEvent = { x: number; y: number; z: number; oldId: number | null; newId: number; by: number };

type Listener = (...a: any[]) => void;
export type ModSessionEvent = 'join' | 'left' | 'state' | 'craft' | 'code' | 'tick' | 'kingdom' | 'edit' | 'reset' | 'close' | 'mods' | 'refused';
export type ModSession = {
	readonly uuid: string; readonly world: World; readonly kingdoms: KingdomStore; readonly seed: number;
	players(): readonly PlayerRecord[];
	storagePages(): ReadonlyMap<string, Record<string, unknown>>;            // scope -> record, from `mod-store`
	/**
	 * Events and their arguments: join(rec), left(rec), state(rec), craft(rec, { recipe, kind }), code(rec, text), tick(), kingdom(), edit(ModEditEvent),
	 * reset(), close(code), mods(names), refused(scope, key, err) (the server refused a `mod-set`).
	 */
	on(ev: ModSessionEvent, cb: Listener): () => void;
	close(): void;
};

/** A close before the welcome (or a malformed snapshot): the server refused this host. `code` is the WebSocket close code (1006: no code). */
export class ModRefusedError extends Error {
	constructor(readonly code: number) {
		super(`the server refused the mod host (close ${code})`);
		this.name = 'ModRefusedError';
	}
}

/** A plain HTTP answer that is not 2xx (`status` 404: an old server; 401: a bad token). */
export class ModHttpError extends Error {
	constructor(readonly status: number, what: string) {
		super(`${what}: ${status}`);
		this.name = 'ModHttpError';
	}
}

/** Replaces the value of `token=` and of a bearer token with `***`. Every error and close text the host logs passes through it. */
export function redactToken(text: string): string {
	return String(text).replace(/(token=)[^&\s"'<>)]*/gi, '$1***').replace(/(Bearer\s+)[^\s"']+/gi, '$1***');
}

class MemStorage implements StorageLike {
	private m = new Map<string, string>();
	getItem(k: string): string | null { return this.m.get(k) ?? null; }
	setItem(k: string, v: string): void { this.m.set(k, v); }
	removeItem(k: string): void { this.m.delete(k); }
}

const SET_RIDS_KEPT = 1024;

function validState(d: unknown): d is ModUpState {
	if (d === null || typeof d !== 'object') return false;
	const s = d as Record<string, unknown>;
	return typeof s.on === 'boolean' && typeof s.away === 'boolean' && typeof s.fresh === 'boolean' && Array.isArray(s.research) && s.research.every((r) => typeof r === 'string');
}
function validCraft(d: unknown): d is ModUpCraft {
	if (d === null || typeof d !== 'object') return false;
	const c = d as Record<string, unknown>;
	return typeof c.recipe === 'string' && (c.kind === 'block' || c.kind === 'pickaxe' || c.kind === 'research');
}

/** The longest code text the host reads: the browser sends at most 40 characters, and the server frame limit is 1 KiB. */
const CODE_TEXT_MAX = 64;
function validCode(d: unknown): d is ModUpCode {
	if (d === null || typeof d !== 'object') return false;
	const t = (d as Record<string, unknown>).text;
	return typeof t === 'string' && t.length >= 1 && t.length <= CODE_TEXT_MAX;
}

export class ModClient implements ModLink {
	private readonly storage = new MemStorage();
	private readonly log: (line: string) => void;
	private mp: MpClient | null = null;
	private core: WorldCore | null = null;
	private used = false;
	private open = false;
	private nextRid = 1;
	private readonly loses = new Map<number, (r: { ok: boolean; err?: string }) => void>();
	private readonly sets = new Map<number, { scope: string; key: string }>();
	private readonly players = new Map<number, PlayerRecord>();
	private readonly pages = new Map<string, Record<string, unknown>>();
	private readonly listeners = new Map<ModSessionEvent, Set<Listener>>();
	private kingdoms: KingdomStore | null = null;

	constructor(private readonly opts: ModClientOptions) {
		this.log = (line) => (opts.log ?? ((l: string) => console.error(l)))(redactToken(line));
	}

	/** `GET /mod/worlds?mod=<mod>` with the mod token as a bearer. A bad row is skipped. */
	async listWorlds(): Promise<ModWorldRow[]> {
		const base = this.opts.url.replace(/\/+$/, '');
		const path = `/mod/worlds?mod=${encodeURIComponent(this.opts.mod)}`;
		const ctl = new AbortController();
		const ms = this.opts.httpTimeoutMs ?? 4000;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(() => { ctl.abort(); reject(new Error(`GET ${path}: timed out after ${ms} ms`)); }, ms);
		});
		try {
			const req = fetch(`${base}${path}`, { method: 'GET', headers: { Authorization: `Bearer ${this.opts.token}` }, signal: ctl.signal });
			const res = await Promise.race([req, timeout]);
			if (!res.ok) throw new ModHttpError(res.status, `GET ${path}`);
			const rows: unknown = await res.json();
			if (!Array.isArray(rows)) throw new Error(`GET ${path}: not a list`);
			return rows.filter((r): r is ModWorldRow => r !== null && typeof r === 'object' && typeof (r as ModWorldRow).uuid === 'string' && typeof (r as ModWorldRow).name === 'string' && typeof (r as ModWorldRow).humans === 'number')
				.map((r) => ({ uuid: r.uuid, name: r.name, humans: r.humans }));
		} catch (e) {
			if (e instanceof ModHttpError) throw e;
			const err = new Error(redactToken((e as Error).message));
			err.name = (e as Error).name;
			throw err;
		} finally {
			clearTimeout(timer);
		}
	}

	/** Opens the world. Rejects `ModRefusedError { code }` on a close before the welcome. */
	connect(uuid: string): Promise<ModSession> {
		if (this.used) return Promise.reject(new Error('a ModClient is one world: make a new client for the next one'));
		this.used = true;
		const { opts } = this;
		return new Promise<ModSession>((resolve, reject) => {
			const hello: Hello = { t: 'hello', world: uuid, name: opts.mod, skin: '', bid: opts.bid, proto: PROTO, gen: NEWEST_GEN_VERSION, resume: false, ver: CLIENT_VERSION, mod: opts.mod };
			let welcome: Welcome | null = null;
			let settle: ReturnType<typeof setTimeout> | null = null;
			let made = false;
			let settled = false;
			let session: ModSession | null = null;
			const ms = opts.settleMs ?? 100;
			const done = (): void => { settle = null; settled = true; resolve(session!); };
			const fail = (code: number): void => {
				if (settle !== null) clearTimeout(settle);
				settle = null;
				settled = true;
				this.shutdown(code, false);
				reject(new ModRefusedError(code));
			};
			const handlers: MpHandlers = {
				onWelcome: (w) => { welcome = w; },
				onSnapshot: (buf) => {
					if (welcome === null || made) return;
					made = true;
					try {
						this.build(welcome, buf);
					} catch (e) {
						this.log(`mod host: malformed snapshot: ${(e as Error).message}`);
						fail(0);
						return;
					}
					session = this.makeSession(welcome);
					this.open = true;
					if (ms <= 0) done();
					else settle = setTimeout(done, ms);
				},
				onMessage: (m) => {
					// A `mod-store` page restarts the settle clock: the pages follow the snapshot in a burst.
					if (m.t === 'mod-store' && settle !== null) {
						clearTimeout(settle);
						settle = setTimeout(done, ms);
					}
					this.onMessage(m);
				},
				onState: (st, code) => {
					if (st === 'connecting' || st === 'open') return;
					if (!settled) { fail(code ?? 1006); return; }   // a close before the welcome, or while the connect still waits for the pages
					this.shutdown(code ?? 1006, true);
				},
			};
			try {
				this.mp = this.withWebSocket(() => new MpClient(opts.url, opts.token, hello, handlers, undefined, this.storage));
			} catch (e) {
				const err = new Error(redactToken((e as Error).message));
				err.name = (e as Error).name;
				reject(err);
			}
		});
	}

	// ---- ModLink ----

	/** Sends what the world recorded since the last call (MpSync.flushFrame). The client builds no `edit` frame itself. */
	flushEdits(): void {
		if (this.open) this.core?.flushWrites();
	}

	mod(n: number, ev: unknown[], to?: number): void {
		if (!this.open) return;
		this.mp?.send(to === undefined ? { t: 'mod', mod: this.opts.mod, n, ev } : { t: 'mod', mod: this.opts.mod, n, to, ev });
	}

	set(scope: string, key: string, value: unknown): void {
		if (!this.open) return;
		const rid = this.nextRid++;
		this.sets.set(rid, { scope, key });
		if (this.sets.size > SET_RIDS_KEPT) this.sets.delete(this.sets.keys().next().value as number);
		this.mp?.send({ t: 'mod-set', mod: this.opts.mod, scope, key, value, rid });
	}

	lose(owner: string, cells: Array<[number, number, number]>, note: string | undefined, onAck: (r: { ok: boolean; err?: string }) => void): void {
		if (!this.open) { this.answer(onAck, { ok: false, err: 'closed' }); return; }
		const rid = this.nextRid++;
		this.loses.set(rid, onAck);
		const sent = this.mp?.send(note === undefined ? { t: 'mod-lose', rid, owner, cells } : { t: 'mod-lose', rid, owner, cells, note });
		if (sent !== true) {
			this.loses.delete(rid);
			this.answer(onAck, { ok: false, err: 'closed' });
		}
	}

	// ---- internals ----

	/**
	 * MpClient opens `new WebSocket(...)` from the global scope. An injected constructor (tests) is installed as the global for that one
	 * synchronous call and restored right after (the same trick as `BotClient`).
	 */
	private withWebSocket<T>(make: () => T): T {
		const Ctor = this.opts.WebSocket;
		if (!Ctor) {
			if (typeof (globalThis as { WebSocket?: unknown }).WebSocket !== 'function') throw new Error('the mod host needs Node >= 22 (a global WebSocket)');
			return make();
		}
		const before = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
		Object.defineProperty(globalThis, 'WebSocket', { value: Ctor, writable: true, configurable: true });
		try {
			return make();
		} finally {
			if (before) Object.defineProperty(globalThis, 'WebSocket', before);
			else delete (globalThis as { WebSocket?: unknown }).WebSocket;
		}
	}

	private build(welcome: Welcome, snapshot: ArrayBuffer): void {
		const send = (msg: object): void => { this.mp?.send(msg); };
		const made = createWorld(welcome, snapshot, send, welcome.you);
		this.core = made.core;
		this.core.onBlockChange((x, y, z, oldId, newId, by) => this.emit('edit', { x, y, z, oldId, newId, by } satisfies ModEditEvent));
		this.kingdoms = new KingdomStore(welcome.world.height);
		this.kingdoms.reset(welcome.kingdoms, welcome.youKey);
		for (const p of welcome.players ?? []) this.addPlayer(p, p.hasPos);
	}

	private addPlayer(p: PlayerInfo | { id: number; key?: string; name: string; skin: string; bot?: boolean }, hasPos: boolean): PlayerRecord | null {
		if (p.bot === true) return null;
		const full = p as Partial<PlayerInfo>;
		const rec: PlayerRecord = {
			serverId: p.id, key: p.key ?? '', name: p.name, skin: p.skin, hasPose: hasPos,
			x: hasPos ? full.x ?? 0 : 0, y: hasPos ? full.y ?? 0 : 0, z: hasPos ? full.z ?? 0 : 0, state: null,
		};
		this.players.set(p.id, rec);
		return rec;
	}

	private makeSession(welcome: Welcome): ModSession {
		const core = this.core!;
		return {
			uuid: welcome.world.uuid,
			world: core.liveWorld,
			kingdoms: this.kingdoms!,
			seed: core.seed,
			players: () => [...this.players.values()].map((p) => ({ ...p })),
			storagePages: () => this.pages,
			on: (ev, cb) => {
				let set = this.listeners.get(ev);
				if (set === undefined) this.listeners.set(ev, (set = new Set()));
				set.add(cb);
				return () => { set!.delete(cb); };
			},
			close: () => this.shutdown(1001, true),
		};
	}

	private emit(ev: ModSessionEvent, ...args: unknown[]): void {
		for (const cb of [...(this.listeners.get(ev) ?? [])]) {
			try {
				cb(...args);
			} catch (e) {
				this.log(`mod host: a '${ev}' listener threw: ${(e as Error).message}`);
			}
		}
	}

	/** `ModUpMsg` is not in the frozen `ServerMsg` union (the relay sends it to the mod host only), so it is added here. */
	private onMessage(m: ServerMsg | ModUpMsg): void {
		const mod = this.opts.mod;
		switch (m.t) {
			case 'edit':
				this.core?.onServerEdit(m as EditOut);
				break;
			case 'deny':
				this.core?.restoreDenied(m as DenyMsg);
				break;
			case 'join': {
				const rec = this.addPlayer(m, false);
				if (rec !== null) this.emit('join', { ...rec });
				break;
			}
			case 'left': {
				const rec = this.players.get(m.id);
				if (rec === undefined) break;
				this.players.delete(m.id);
				this.emit('left', { ...rec });
				break;
			}
			case 'tick':
				for (const [id, x, y, z] of m.poses) {
					const p = this.players.get(id);
					if (p !== undefined) Object.assign(p, { x, y, z, hasPose: true });
				}
				this.emit('tick');
				break;
			case 'mod-up': {
				if (m.mod !== mod || m.by === undefined) break;
				const rec = this.players.get(m.by);
				if (rec === undefined) break;
				const data: unknown = m.data;
				if (m.kind === 'state' && validState(data)) {
					rec.state = { on: data.on, away: data.away, research: [...data.research], fresh: data.fresh };
					this.emit('state', { ...rec });
				} else if (m.kind === 'craft' && validCraft(data)) {
					this.emit('craft', { ...rec }, { recipe: data.recipe, kind: data.kind });
				} else if (m.kind === 'code' && validCode(data)) {
					this.emit('code', { ...rec }, data.text);
				}
				break;
			}
			case 'mod-store':
				if (m.mod === mod && m.data !== null && typeof m.data === 'object') this.pages.set(m.scope, m.data);
				break;
			case 'mod-ack': {
				const lose = this.loses.get(m.rid);
				if (lose !== undefined) {
					this.loses.delete(m.rid);
					this.answer(lose, m.ok ? { ok: true } : { ok: false, ...(m.err !== undefined ? { err: m.err } : {}) });
					break;
				}
				const set = this.sets.get(m.rid);
				if (set !== undefined) {
					this.sets.delete(m.rid);
					if (!m.ok) {
						this.log(`mod host: the server refused a write to scope '${set.scope}' key '${set.key}': ${m.err ?? 'no reason'}`);
						this.emit('refused', set.scope, set.key, m.err ?? '');
					}
				}
				break;
			}
			case 'mod-reset':
				if (m.mod === mod) this.emit('reset');
				break;
			case 'mods':
				this.emit('mods', [...m.mods]);
				break;
			case 'kingdom':
				this.kingdoms?.upsert(m.kingdom as Kingdom);
				this.emit('kingdom');
				break;
			case 'kingdom-gone':
				this.kingdoms?.remove(m.owner);
				this.emit('kingdom');
				break;
			default:
				break;
		}
	}

	/** The one end of a session: the socket closes, open `mod-lose` calls get a refusal, `close` fires once (only when the session had opened). */
	private shutdown(code: number, announce: boolean): void {
		const wasOpen = this.open;
		this.open = false;
		const mp = this.mp;
		this.mp = null;
		// A client may close with 1000 or 3000-4999 only (WHATWG): WebSocket.close(1001) throws InvalidAccessError in Node and in every browser.
		// `code` is what the `close` event reports (1001: the host left on purpose); the wire code is always 1000.
		if (mp !== null) mp.close(1000);
		const open = [...this.loses.values()];
		this.loses.clear();
		for (const cb of open) this.answer(cb, { ok: false, err: 'closed' });
		if (announce && wasOpen) this.emit('close', code);
	}

	/** Gives an ack to a `lose` callback. A callback that throws is logged and does not stop the socket handler. */
	private answer(cb: (r: { ok: boolean; err?: string }) => void, r: { ok: boolean; err?: string }): void {
		try {
			cb(r);
		} catch (e) {
			this.log(`mod host: a mod-lose callback threw: ${(e as Error).message}`);
		}
	}
}
