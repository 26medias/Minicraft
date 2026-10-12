/**
 * createNodeHost (spec C section 7.2): `HostCore` over `NodePort`, for ONE connected world. It is the third host of the Mod API (the browser and the
 * fake host are the other two); `createModApi` builds the same API object for the rules.
 *
 * The runner (`host-runner.ts`) owns the live facts about the players (join, left, pose, `mod-up` state, the 15 s grace) and tells this host through
 * `join`, `update`, `leave` and `baseline`. The host owns the roster the rules see, the drawn state, the chunk windows and the storage. Each loop slot the
 * runner calls `step(dt)` (the rules tick), then `after(tickStartMs)` (the tick's outbox, then the window loader).
 *
 * - **Storage.** `mod-store` pages are the starting records, one per scope ('' is the world, a player's NameKey is his own). A `save` is sent as one
 *   `mod-set` per changed key (a removed key is null) when the tick ends. The `tuning` override (the `--tuning-file` dev knob) is merged into the world record on
 *   read and is NEVER sent. A `mod-ack` refusal makes that scope refuse writes from then on; a host also refuses a 65th scope.
 * - **Roster colours** are the fixed palette by roster order: the first colour not in use, and the first one again when four are.
 */
import { HostCore, type CoreEnv } from '../../../src/mods/host-core';
import { clearDrawn, createModApi } from '../../../src/mods/api';
import { OWNER_PALETTE, colorForRosterIndex } from '../../../src/mods/palette';
import type { ModLink } from '../../../src/mods/loopback';
import type { LeaveWhy, ModPlayer, PackDef, ZoneInfo } from '../../../src/mods/types';
import { ChunkWindows } from './chunk-window';
import { DrawnState } from './drawn-state';
import type { ModSession } from './mod-client';
import { createNodeFeed } from './node-feed';
import { NodePort } from './node-port';

/** The most storage scopes one (world, mod) may have (the server's backstop is the same). */
const MAX_SCOPES = 64;
/** The tick times kept for the p95 of the heartbeat. */
const TICKS_KEPT = 600;

/** What the runner tells the host about one roster player. `serverId` is null while he is gone (his record lives 15 s). */
export type HostPlayer = { id: number; key: string; name: string; x: number; y: number; z: number; research: readonly string[]; away: boolean; serverId: number | null };

export type NodeHostOptions = {
	mod: string; packs: readonly PackDef[]; nowMs(): number; log(line: string): void;
	/** The `--tuning-file` override: read-only, merged into the world storage record. */
	tuning?: unknown;
	/** A hook of the pack stopped for good (five throws in a row). The pack has already taken down what it drew. */
	onStopped?(): void;
	/** Test seam: what a player holds. Default 0 (the siege does not use it). */
	count?(playerId: number, item: string): number;
	/** Test seam: the ordered calls of a stopping pack (`mobs.clear:<pack>`, `hud.clearRows:<mod>`, `hud.setLine:<mod>:<text>`...). Default: none. */
	trace?(line: string): void;
};

export type NodeHost = {
	readonly core: HostCore; readonly port: NodePort; readonly drawn: DrawnState; readonly windows: ChunkWindows; readonly session: ModSession;
	/** The player joins the roster (a pack that runs hears `onJoin`). Returns the `ModPlayer` the rules see. A second call with the same id replaces the record and keeps the colour. */
	join(p: HostPlayer): ModPlayer;
	/** Changes the live facts of a roster player. `away` reaches the rules; `serverId` null stops the frames to him. An unknown id is ignored. */
	update(id: number, patch: Partial<Pick<HostPlayer, 'name' | 'x' | 'y' | 'z' | 'research' | 'away' | 'serverId'>>): void;
	/** `onLeave(p, why)` runs while he is still on the roster; his storage writes go on the wire before he is forgotten. */
	leave(id: number, why: LeaveWhy): void;
	/** The drawn world as one frame for this player, now (a late joiner, a switch-on, a reload). */
	baseline(id: number): void;
	/**
	 * A test code the player typed (no switches, 2026-10-12): the pack on hears `onCode` for him, and its answer (a toast text) goes to him alone.
	 * Returns the answer, or undefined when no pack answered (then nothing is sent). An unknown id is ignored.
	 */
	code(id: number, text: string): string | undefined;
	/** The rules tick (the stepper decides how many ticks `dtSeconds` is worth). */
	step(dtSeconds: number): void;
	/** After a loop slot: the time-outs, the tick's frames, then the window loader (6 ms budget measured from `tickStartMs`). */
	after(tickStartMs: number): void;
	/** True once a hook was disabled for good (five throws in a row). */
	stopped(): boolean;
	/** For the heartbeat. */
	summary(): { roster: number; mobs: number; tickP95Ms: number; ticks: number };
	/** The socket is gone: nothing is sent from now on. */
	mute(): void;
	/** 'exit': the world ends or the host stops (players leave with 'exit'). 'off': the switch went off. The final frames are sent unless muted. */
	dispose(why: 'exit' | 'off'): void;
};

export function createNodeHost(session: ModSession, link: ModLink, opts: NodeHostOptions): NodeHost {
	const { mod, nowMs, log } = opts;
	const world = session.world;
	const drawn = new DrawnState();
	const windows = new ChunkWindows(world, { now: nowMs });
	const feed = createNodeFeed(session, windows, { ownAuthor: 0 });
	const table = new Map<number, HostPlayer & { color: string }>();
	let tick = 0;
	let isStopped = false;
	let disposed = false;
	const times: number[] = [];

	const ownerIdOf = (key: string): number | null => {
		for (const p of table.values()) if (p.key === key) return p.id;
		return null;
	};
	const modPlayer = (p: HostPlayer & { color: string }): ModPlayer => ({ id: p.id, key: p.key, name: p.name, x: p.x, y: p.y, z: p.z, color: p.color, ...(p.away ? { away: true } : {}) });
	const kingdomOf = (key: string) => session.kingdoms.all().find((k) => k.owner === key);

	const port = new NodePort({
		mod, packs: opts.packs, world, link, drawn, nowMs, log,
		roster: () => [...table.values()].map((p) => modPlayer(p)),
		state: (id) => { const p = table.get(id); return p === undefined ? null : { research: new Set(p.research), away: p.away }; },
		zones: () => session.kingdoms.all().map((k): ZoneInfo => ({ ownerKey: k.owner, ownerId: ownerIdOf(k.owner), box: k.box })),
		treasure: (key) => { const k = kingdomOf(key); return k === undefined ? null : { x: k.x, y: k.y, z: k.z }; },
		serverId: (id) => table.get(id)?.serverId ?? null,
		// A solid block must not land in any human, on the roster or not.
		bodies: () => [...session.players().filter((p) => p.hasPose), ...table.values()],
		...(opts.count !== undefined ? { count: opts.count } : {}),
		...(opts.trace !== undefined ? { trace: opts.trace } : {}),
	});

	// ---- storage ----
	const records = new Map<string, Record<string, unknown>>();
	for (const [scope, data] of session.storagePages()) records.set(scope, structuredClone(data));
	const refusedScopes = new Set<string>();
	const stripTuning = (rec: Record<string, unknown>, scope: string): Record<string, unknown> => {
		if (scope !== '' || !('tuning' in rec)) return rec;
		const rest = { ...rec };
		delete rest.tuning;
		return rest;
	};
	const off = session.on('refused', (scope: string, key: string, err: string) => {
		refusedScopes.add(scope);
		log(`the server refused a write to storage scope '${scope}' key '${key}' (${err}); writes to that scope now fail`);
	});

	const env: CoreEnv = {
		packs: opts.packs,
		seed: session.seed,
		nowMs,
		markDirty: () => {},
		multi: true,
		store: {
			load: (_pack, scope = '') => {
				const rec = structuredClone(records.get(scope) ?? {});
				return scope === '' && opts.tuning !== undefined ? { ...rec, tuning: structuredClone(opts.tuning) } : rec;
			},
			save: (_pack, rec, scope = '') => {
				const next = stripTuning(rec, scope);
				const old = records.get(scope) ?? {};
				for (const [key, value] of Object.entries(next)) if (JSON.stringify(old[key]) !== JSON.stringify(value)) port.queueSet(scope, key, value);
				for (const key of Object.keys(old)) if (!(key in next)) port.queueSet(scope, key, null);
				records.set(scope, structuredClone(next));
			},
			setEnabled: () => {},
			refused: (_pack, scope) => refusedScopes.has(scope) || (!records.has(scope) && records.size >= MAX_SCOPES),
		},
		hud: {
			// In multiplayer HostCore calls setLine/setBar only when it stops a pack: a non-null line is the "stopped" line.
			setLine: (m, text) => {
				opts.trace?.(`hud.setLine:${m}:${text}`);
				if (text === null || isStopped) return;
				isStopped = true;
				log(`the ${mod} pack stopped after five errors in a row`);
				opts.onStopped?.();
			},
			setBar: (m, f) => { opts.trace?.(`hud.setBar:${m}:${f}`); },
			row: {
				line: (_m, row, text, o, playerId = 0) => port.hud(playerId, { c: 'hl', row, text, color: o.color ?? null, big: o.big === true }),
				bar: (_m, row, f, o, playerId = 0) => port.hud(playerId, { c: 'hb', row, fraction: f, color: o.color ?? null }),
			},
			clearRows: (m) => { opts.trace?.(`hud.clearRows:${m}`); for (const id of table.keys()) port.hud(id, { c: 'hc' }); },
			clearPlayer: (m, playerId) => { opts.trace?.(`hud.clearPlayer:${m}:${playerId}`); port.hud(playerId, { c: 'hc' }); },
		},
		toast: (text, o) => { if (o?.playerId !== undefined) port.toast(o.playerId, text, o.merge); },
		clearToasts: () => {},
		clearDrawn: (pack) => clearDrawn(pack, port, port.markerPort),
		markers: () => port.markerList(),
		beginTick: () => port.beginTick(),
		me: () => port.me(),
		world: feed.binding,
		createApi: (ctx) => createModApi(port, ctx),
	};
	const core = new HostCore(env, [mod]);

	const pickColour = (id: number): string => {
		const used = new Set([...table.values()].filter((p) => p.id !== id).map((p) => p.color));
		for (const c of OWNER_PALETTE) if (!used.has(c.hex)) return c.hex;
		return colorForRosterIndex(table.size);
	};

	return {
		core, port, drawn, windows, session,
		join(p) {
			const have = table.get(p.id);
			const rec = { ...p, research: [...p.research], color: have?.color ?? pickColour(p.id) };
			table.set(p.id, rec);
			const mp = modPlayer(rec);
			core.playerJoined(mp);
			return mp;
		},
		update(id, patch) {
			const p = table.get(id);
			if (p === undefined) return;
			Object.assign(p, patch);
			if (patch.research !== undefined) p.research = [...patch.research];
			if (patch.away !== undefined) core.setAway(id, patch.away);
		},
		leave(id, why) {
			const p = table.get(id);
			if (p === undefined) return;
			core.playerLeft(modPlayer(p), why);
			port.flushSets();
			table.delete(id);
			drawn.dropPlayer(id);
		},
		baseline: (id) => port.sendBaseline(id),
		code(id, text) {
			if (!table.has(id)) return undefined;
			const answer = core.notifyCode(id, text);
			if (answer !== undefined) port.toast(id, answer);
			return answer;
		},
		step: (dt) => core.step(dt),
		after(tickStartMs) {
			tick++;
			port.tick();
			port.flush(tick);
			const anchors = new Map<string, { x: number; z: number }>();
			for (const p of table.values()) {
				const k = kingdomOf(p.key);
				if (k !== undefined) anchors.set(p.key, { x: k.x, z: k.z });
			}
			windows.setAnchors(anchors);
			windows.pump(tickStartMs);
			times.push(core.stats.lastTickMs);
			if (times.length > TICKS_KEPT) times.shift();
		},
		stopped: () => isStopped,
		summary() {
			const sorted = [...times].sort((a, b) => a - b);
			return { roster: table.size, mobs: drawn.liveMobCount(), tickP95Ms: sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))], ticks: tick };
		},
		mute: () => port.mute(),
		dispose(why) {
			if (disposed) return;
			disposed = true;
			if (why === 'off') core.setPackEnabled(mod, false);
			else core.dispose();
			tick++;
			port.flush(tick);
			off();
			feed.dispose();
			windows.dispose();
			drawn.forgetAll();
		},
	};
}
