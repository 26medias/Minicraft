/**
 * HostRunner (spec C sections 7.5 and 7.6): the poll loop, the worlds it has joined, and the live facts about their players.
 *
 * - **Poll.** Every 3 s: `GET /mod/worlds`; join each listed world not joined. This is the only way into a world. After ANY close the host disposes that
 *   world's pack (the port muted: the socket is gone) and waits for the poll to list the world again. It never reconnects by itself (C18).
 * - **Closes.** 1001, 4002, 1008, 4010: back to the poll. 4001 (another host took over): wait 10 s; the third in 60 s exits with code 4. 4009: wait 10 s,
 *   logged at most once a minute. 4007 (bad token): log, read the token again, wait 60 s. A poll that answers 404 (an old server) logs once and waits 60 s;
 *   a poll that answers 401 reads the token again. A poll that fails otherwise is logged at most once a minute and the poll goes on.
 * - **Players.** A human `join` or a `welcome.players` entry starts a record (roster id, server id, key, pose, state). A `mod-up state` with `on` joins the
 *   roster (`roster +<key>` is logged, and the player gets a baseline); `on` false calls `playerLeft(p, 'off')` at once. A `left` sets him away at once and keeps
 *   the record 15 s; a `join` with the same key in that time rebinds the server id and keeps the wave; after 15 s: `playerLeft(p, 'exit')`. A player with no
 *   pose counts as away. Two server ids with one key are one player.
 * - **Leave.** The host stays in a world while any human is online, and leaves 30 s after the last one (the roster does not count: a human whose switch is off
 *   keeps the host there).
 * - **A pack that stops** (five throws): the host has cleared what it drew, the frames go out, then `exit(3)`.
 * - **stop()** (SIGTERM): dispose each world with 'exit', let the frames go out, close the sessions with 1001.
 */
import type { LeaveWhy, PackDef } from '../../../src/mods/types';
import type { ModUpState } from '../../../src/net/protocol';
import type { ModLink } from '../../../src/mods/loopback';
import { HostLoop } from './host-loop';
import { ModHttpError, ModRefusedError, redactToken, type ModClient, type ModSession, type PlayerRecord } from './mod-client';
import type { NodeHost, createNodeHost } from './node-host';

/** What the runner needs of a `ModClient`: one connection to one world, and the link the host sends through. */
export type ModClientLike = ModLink & Pick<ModClient, 'listWorlds' | 'connect'>;

export type RunnerDeps = {
	mod: string; server: string; packs: readonly PackDef[];
	/** Called once at the start and again after a 4007 or a poll 401. */
	readToken(): string;
	makeClient(token: string): ModClientLike;
	makeHost: typeof createNodeHost;
	nowMs(): number; setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout;
	log(line: string): void; exit(code: number): void;
	tuning?: unknown;
};

export const POLL_MS = 3_000;
const OLD_SERVER_POLL_MS = 60_000;
const GRACE_MS = 15_000;
const EMPTY_LEAVE_MS = 30_000;
const LOG_EVERY_MS = 60_000;
/** How long the last frames get to leave before the sessions close. */
const STOP_GRACE_MS = 250;

type Rec = {
	rosterId: number; serverId: number | null; key: string; name: string; skin: string;
	x: number; y: number; z: number; hasPose: boolean; state: ModUpState | null;
	onRoster: boolean; leftAt: number | null; away: boolean;
};

type WorldCtx = {
	uuid: string; name: string; session: ModSession; host: NodeHost;
	recs: Map<string, Rec>; bySid: Map<number, Rec>;
	nextRoster: number; emptySince: number | null; closing: boolean; offs: Array<() => void>;
};

export class HostRunner {
	private readonly worlds = new Map<string, WorldCtx>();
	private readonly connecting = new Set<string>();
	private readonly loop: HostLoop;
	private token: string | null = null;
	private needToken = false;
	private pollClient: ModClientLike | null = null;
	private pollTimer: unknown = null;
	private pollStatus = 'pending';
	private holdUntil = 0;
	private started = false;
	private stopping: Promise<void> | null = null;
	private slotStart = 0;
	private packStopped = false;
	private logged404 = false;
	private lastPollLog = -Infinity;
	private last4009Log = -Infinity;
	private readonly closes4001: number[] = [];

	constructor(private readonly deps: RunnerDeps) {
		this.loop = new HostLoop({
			tick: (dt, now) => this.tick(dt, now),
			after: () => this.after(),
			nowMs: () => deps.nowMs(), setTimeout: (fn, ms) => deps.setTimeout(fn, ms), clearTimeout: (h) => deps.clearTimeout(h as never),
			log: (l) => this.log(l),
		});
	}

	/** Starts the poll loop (the first poll is at once). */
	start(): void {
		if (this.started || this.stopping !== null) return;
		this.started = true;
		this.schedulePoll(0);
	}

	/** SIGTERM: every world is disposed with 'exit' and its last frames go out; then the sessions close with 1001. Safe to call twice. */
	stop(): Promise<void> {
		this.stopping ??= this.shutdown();
		return this.stopping;
	}

	joined(): string[] {
		return [...this.worlds.values()].filter((w) => !w.closing).map((w) => w.uuid);
	}

	/** For the heartbeat. */
	status(): { poll: string; worlds: number; roster: number; waves: string[]; mobs: number; tickP95Ms: number } {
		let roster = 0, mobs = 0, p95 = 0;
		const waves: string[] = [];
		for (const w of this.worlds.values()) {
			const s = w.host.summary();
			roster += s.roster; mobs += s.mobs; p95 = Math.max(p95, s.tickP95Ms);
			for (const r of w.recs.values()) if (r.onRoster) waves.push(`${r.key}=${w.host.drawn.hudText(r.rosterId) ?? '-'}`);
		}
		return { poll: this.pollStatus, worlds: this.worlds.size, roster, waves, mobs, tickP95Ms: p95 };
	}

	// ---- the poll ----

	private schedulePoll(ms: number): void {
		if (this.stopping !== null) return;
		this.pollTimer = this.deps.setTimeout(() => { void this.poll(); }, ms);
	}

	private async poll(): Promise<void> {
		if (this.stopping !== null) return;
		let next = POLL_MS;
		const now = this.deps.nowMs();
		if (now >= this.holdUntil) {
			try {
				if (this.token === null || this.needToken) {
					this.token = this.deps.readToken();
					this.needToken = false;
					this.pollClient = null;
				}
				this.pollClient ??= this.deps.makeClient(this.token);
				const rows = await this.pollClient.listWorlds();
				this.pollStatus = `ok worlds=${rows.length}`;
				this.logged404 = false;
				await Promise.all(rows.filter((r) => !this.worlds.has(r.uuid) && !this.connecting.has(r.uuid)).map((r) => this.join(r.uuid, r.name)));
			} catch (e) {
				next = this.pollFailed(e);
			}
		}
		this.schedulePoll(next);
	}

	/** Returns the wait before the next poll. */
	private pollFailed(e: unknown): number {
		const now = this.deps.nowMs();
		if (e instanceof ModHttpError) {
			this.pollStatus = `error ${e.status}`;
			if (e.status === 404) {
				if (!this.logged404) this.log('the server answers 404 to GET /mod/worlds (an old server); polling again in 60 s');
				this.logged404 = true;
				return OLD_SERVER_POLL_MS;
			}
			if (e.status === 401) this.needToken = true;
		} else {
			this.pollStatus = `error ${(e as Error)?.name ?? 'unknown'}`;
		}
		if (now - this.lastPollLog >= LOG_EVERY_MS) {
			this.lastPollLog = now;
			this.log(`poll failed: ${redactToken((e as Error)?.message ?? String(e))}`);
		}
		return POLL_MS;
	}

	private async join(uuid: string, name: string): Promise<void> {
		this.connecting.add(uuid);
		try {
			if (this.token === null) this.token = this.deps.readToken();
			const client = this.deps.makeClient(this.token);
			const session = await client.connect(uuid);
			if (this.stopping !== null) { session.close(); return; }
			this.attach(uuid, name, client, session);
		} catch (e) {
			if (e instanceof ModRefusedError) this.onCode(e.code, uuid);
			else this.log(`could not join world ${uuid.slice(0, 8)}: ${redactToken((e as Error)?.message ?? String(e))}`);
		} finally {
			this.connecting.delete(uuid);
		}
	}

	// ---- one world ----

	private attach(uuid: string, name: string, client: ModClientLike, session: ModSession): void {
		const tag = `[${uuid.slice(0, 8)}]`;
		const host = this.deps.makeHost(session, client, {
			mod: this.deps.mod, packs: this.deps.packs, nowMs: () => this.deps.nowMs(), log: (l) => this.log(`${tag} ${l}`),
			...(this.deps.tuning !== undefined ? { tuning: this.deps.tuning } : {}),
			onStopped: () => { this.packStopped = true; },
		});
		const w: WorldCtx = { uuid, name, session, host, recs: new Map(), bySid: new Map(), nextRoster: 1, emptySince: null, closing: false, offs: [] };
		this.worlds.set(uuid, w);
		w.offs.push(
			session.on('join', (p: PlayerRecord) => this.onJoin(w, p)),
			session.on('left', (p: PlayerRecord) => this.onLeft(w, p)),
			session.on('state', (p: PlayerRecord) => this.onState(w, p)),
			session.on('tick', () => this.onPoses(w)),
			session.on('craft', (p: PlayerRecord, c: { recipe: string; kind: 'block' | 'pickaxe' | 'research' }) => {
				const r = w.bySid.get(p.serverId);
				if (r?.onRoster === true) host.core.notifyCraft(r.rosterId, c.recipe, c.kind);
			}),
			// A test code (no switches, 2026-10-12): only a player on the roster is heard; the pack answers with a toast to him alone.
			session.on('code', (p: PlayerRecord, text: string) => {
				const r = w.bySid.get(p.serverId);
				if (r?.onRoster === true) host.code(r.rosterId, text);
			}),
			session.on('close', (code: number) => this.onClosed(w, code)),
		);
		// The table may already hold players, and `mod-up` states that came during the connect's settle.
		for (const p of session.players()) {
			this.onJoin(w, p);
			if (p.state !== null) this.onState(w, p);
		}
		this.log(`${tag} joined world "${name.slice(0, 40)}"`);
		this.loop.start();
	}

	private keyOf(p: PlayerRecord): string {
		return p.key !== '' ? p.key : `#${p.serverId}`;
	}

	private awayOf(r: Rec): boolean {
		return r.leftAt !== null || r.serverId === null || !r.hasPose || r.state?.away === true;
	}

	private onJoin(w: WorldCtx, p: PlayerRecord): void {
		const key = this.keyOf(p);
		let r = w.recs.get(key);
		if (r !== undefined) {
			// The same player on a new connection: rebind the server id, keep the record (and the wave).
			if (r.serverId !== null && r.serverId !== p.serverId) w.bySid.delete(r.serverId);
			Object.assign(r, { serverId: p.serverId, name: p.name, skin: p.skin, hasPose: p.hasPose, leftAt: null });
			if (p.hasPose) Object.assign(r, { x: p.x, y: p.y, z: p.z });
			if (r.onRoster) this.push(w, r, true);
		} else {
			r = { rosterId: w.nextRoster++, serverId: p.serverId, key, name: p.name, skin: p.skin, x: p.x, y: p.y, z: p.z, hasPose: p.hasPose, state: null, onRoster: false, leftAt: null, away: true };
			w.recs.set(key, r);
		}
		w.bySid.set(p.serverId, r);
	}

	private onLeft(w: WorldCtx, p: PlayerRecord): void {
		const r = w.bySid.get(p.serverId);
		if (r === undefined) return;                              // an old connection that was already rebound
		w.bySid.delete(p.serverId);
		r.serverId = null;
		r.leftAt = this.deps.nowMs();
		if (r.onRoster) this.push(w, r, true);
		else w.recs.delete(r.key);                                // nothing to keep: he was not playing
	}

	private onState(w: WorldCtx, p: PlayerRecord): void {
		const r = w.bySid.get(p.serverId);
		const st = p.state;
		if (r === undefined || st === null) return;
		r.state = st;
		if (st.on) {
			if (!r.onRoster) {
				r.onRoster = true;
				r.away = this.awayOf(r);
				w.host.join({ id: r.rosterId, key: r.key, name: r.name, x: r.x, y: r.y, z: r.z, research: st.research, away: r.away, serverId: r.serverId });
				this.log(`roster +${r.key}`);
				w.host.baseline(r.rosterId);
			} else {
				w.host.update(r.rosterId, { research: st.research });
				this.push(w, r, false);
				if (st.fresh) w.host.baseline(r.rosterId);       // his tab was reloaded: it lost everything
			}
		} else if (r.onRoster) {
			this.leaveRoster(w, r, 'off');
		}
	}

	/** Position and away of a roster player to the host. `force` also sends the server id. */
	private push(w: WorldCtx, r: Rec, force: boolean): void {
		const away = this.awayOf(r);
		w.host.update(r.rosterId, { x: r.x, y: r.y, z: r.z, serverId: r.serverId, ...(force || away !== r.away ? { away } : {}) });
		r.away = away;
	}

	private onPoses(w: WorldCtx): void {
		for (const p of w.session.players()) {
			const r = w.bySid.get(p.serverId);
			if (r === undefined) continue;
			const was = r.hasPose;
			Object.assign(r, { x: p.x, y: p.y, z: p.z, hasPose: p.hasPose });
			if (r.onRoster && (p.hasPose || was)) this.push(w, r, false);
		}
	}

	private leaveRoster(w: WorldCtx, r: Rec, why: LeaveWhy): void {
		r.onRoster = false;
		w.host.leave(r.rosterId, why);
		this.log(`roster -${r.key}`);
	}

	// ---- the slot ----

	private tick(dt: number, now: number): void {
		this.slotStart = now;
		for (const w of this.worlds.values()) {
			if (w.closing) continue;
			try { w.host.step(dt); } catch (e) { this.log(`a tick threw: ${redactToken((e as Error)?.stack ?? String(e))}`); }
		}
	}

	private after(): void {
		const now = this.deps.nowMs();
		for (const w of [...this.worlds.values()]) {
			if (w.closing) continue;
			try { w.host.after(this.slotStart); } catch (e) { this.log(`a tick threw: ${redactToken((e as Error)?.stack ?? String(e))}`); }
			// The 15 s grace is over: he leaves for good.
			for (const r of [...w.recs.values()]) {
				if (r.leftAt === null || now - r.leftAt < GRACE_MS) continue;
				w.recs.delete(r.key);
				if (r.onRoster) this.leaveRoster(w, r, 'exit');
			}
			// The leave rule: 30 s after the last human (humans with the switch off count).
			if (w.session.players().length === 0) {
				w.emptySince ??= now;
				if (now - w.emptySince >= EMPTY_LEAVE_MS) this.leaveWorld(w);
			} else {
				w.emptySince = null;
			}
		}
		if (this.packStopped) {
			this.packStopped = false;
			this.log('a pack stopped: the host exits so that systemd starts it again');
			void this.stop().then(() => this.deps.exit(3));
		}
		if (this.worlds.size === 0) this.loop.stop();
	}

	private leaveWorld(w: WorldCtx): void {
		this.log(`[${w.uuid.slice(0, 8)}] no human for 30 s: leaving the world`);
		this.endWorld(w, false);
		w.session.close();
	}

	/** The one end of a world: the pack is disposed ('exit'), the world is forgotten. `muted`: the socket is gone, nothing can be sent. */
	private endWorld(w: WorldCtx, muted: boolean): void {
		if (w.closing) return;
		w.closing = true;
		for (const off of w.offs) off();
		if (muted) w.host.mute();
		try {
			w.host.dispose('exit');
		} catch (e) {
			this.log(`dispose threw: ${redactToken((e as Error)?.stack ?? String(e))}`);
		}
		this.worlds.delete(w.uuid);
	}

	private onClosed(w: WorldCtx, code: number): void {
		if (w.closing) return;
		this.endWorld(w, true);
		this.onCode(code, w.uuid);
	}

	/** What a close (or a refusal at connect) means for the poll (spec 7.6). */
	private onCode(code: number, uuid: string): void {
		const now = this.deps.nowMs();
		const tag = `[${uuid.slice(0, 8)}]`;
		switch (code) {
			case 4001: {
				this.closes4001.push(now);
				while (this.closes4001.length > 0 && now - this.closes4001[0] > 60_000) this.closes4001.shift();
				if (this.closes4001.length >= 3) {
					this.log('another host is running (3 closes with 4001 in 60 s): exiting');
					void this.stop().then(() => this.deps.exit(4));
					return;
				}
				this.holdUntil = now + 10_000;
				return;
			}
			case 4009:
				if (now - this.last4009Log >= LOG_EVERY_MS) { this.last4009Log = now; this.log(`${tag} another host has this world (close 4009); waiting 10 s`); }
				this.holdUntil = now + 10_000;
				return;
			case 4007:
				this.log(`${tag} the server refused the token (close 4007): reading it again; waiting 60 s`);
				this.needToken = true;
				this.holdUntil = now + 60_000;
				return;
			default:
				this.holdUntil = Math.max(this.holdUntil, now + POLL_MS);
		}
	}

	// ---- the end ----

	private async shutdown(): Promise<void> {
		if (this.pollTimer !== null) this.deps.clearTimeout(this.pollTimer as never);
		this.pollTimer = null;
		this.loop.stop();
		const open = [...this.worlds.values()];
		for (const w of open) this.endWorld(w, false);
		if (open.length > 0) await new Promise<void>((resolve) => { this.deps.setTimeout(() => resolve(), STOP_GRACE_MS); });
		for (const w of open) w.session.close();
	}

	private log(line: string): void {
		this.deps.log(line);
	}
}
