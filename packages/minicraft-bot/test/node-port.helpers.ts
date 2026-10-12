/** Test helpers of the Node mod host (C2a): a joined ModClient session over FakeWS, and (C2a.4) a NodePort rig over the loopback. */
import { ModClient, type ModSession } from '../src/mod-client';
import { ChunkOverlay } from '../../../src/engine/world/overlay';
import type { Op } from '../../../src/net/protocol';
import { FakeWS, snapshot, welcome } from './fixtures';

/** A joined session: the snapshot holds `cells`, the welcome holds `over`. `ws` is the server side of the socket. */
export async function joinedSession(cells: Op[] = [], over: Parameters<typeof welcome>[0] = {}): Promise<{ mc: ModClient; ws: FakeWS; session: ModSession }> {
	const mc = new ModClient({ url: 'http://127.0.0.1:18080', token: 'mod-t', mod: 'siege', bid: 'modhost:siege:test', WebSocket: FakeWS as never, settleMs: 0 });
	const p = mc.connect('world-1');
	const ws = FakeWS.last;
	ws.open();
	ws.recv(welcome({ you: 0, mods: ['siege'], hosts: [], kingdoms: [], youKey: '', ...over }));
	ws.recvBin(snapshot(cells));
	return { mc, ws, session: await p };
}

// ---- C2a.4: a NodePort over the loopback ----
import { World } from '../../../src/engine/world/world';
import { BLOCK_BY_NAME } from '../../../src/data/blocks.data';
import { createLoopback, type LoopbackServer, type ModLink } from '../../../src/mods/loopback';
import { packByName } from '../../../src/mods/registry';
import { kingdomBox } from '../../../src/net/kingdom-box';
import { colorForRosterIndex } from '../../../src/mods/palette';
import type { ModPlayer, ZoneInfo } from '../../../src/mods/types';
import { DrawnState } from '../src/drawn-state';
import type { NodePortDeps } from '../src/node-port';

const BEDROCK = BLOCK_BY_NAME['bedrock'].id;

export type PortRig = { deps: NodePortDeps & { logged: string[] }; server: LoopbackServer; link: ModLink; world: World; drawn: DrawnState; logged: string[]; players: ModPlayer[]; setState(id: number, s: { research?: string[]; away?: boolean }): void };

/**
 * A flat 256-high world with chunks (6,6) and (7,6) built, the loopback over it, and two roster players: "noah" (id 1) who owns a kingdom
 * with its treasure at 100,64,100, and "ben" (id 2), the friend, who owns none. Server ids equal roster ids.
 */
export function makePortDeps(over: Partial<NodePortDeps> = {}): PortRig {
	const world = new World(7, { height: 256, genVersion: 4, saveVersion: 3 });
	for (const cx of [6, 7]) {
		const c = world.ensureChunk(cx, 6);
		c.blocks.fill(0);
		c.blocks.fill(1, 256, 60 * 256);              // stone below y 60
		c.blocks.fill(BEDROCK, 0, 256);                // bedrock at y 0
	}
	const { link, server } = createLoopback(world);
	const logged: string[] = [];
	const players: ModPlayer[] = [
		{ id: 1, key: 'noah', name: 'Noah', x: 110.5, y: 64, z: 110.5, color: colorForRosterIndex(0) },
		{ id: 2, key: 'ben', name: 'Ben', x: 120.5, y: 64, z: 100.5, color: colorForRosterIndex(1) },
	];
	const state = new Map<number, { research: Set<string>; away: boolean }>([[1, { research: new Set(), away: false }], [2, { research: new Set(), away: false }]]);
	const zones: ZoneInfo[] = [{ ownerKey: 'noah', ownerId: 1, box: kingdomBox(100, 64, 100, 256) }];
	const drawn = new DrawnState();
	const deps: PortRig['deps'] = {
		mod: 'siege', packs: [packByName('siege')], world, link, drawn,
		roster: () => players, state: (id) => state.get(id) ?? null, zones: () => zones,
		treasure: (key) => (key === 'noah' ? { x: 100, y: 64, z: 100 } : null),
		serverId: (id) => id,
		nowMs: () => 0,
		log: (line) => { logged.push(line); },
		logged,
		...over,
	};
	return { deps, server, link, world, drawn, logged, players, setState: (id, s) => { const cur = state.get(id)!; state.set(id, { research: new Set(s.research ?? [...cur.research]), away: s.away ?? cur.away }); } };
}

// ---- a ModSession with no socket: a test plays the server by calling `emit` ----
import { KingdomStore } from '../../../src/net/kingdoms';
import type { ModSessionEvent, PlayerRecord } from '../src/mod-client';

export type FakeSession = ModSession & { emit(ev: ModSessionEvent, ...args: unknown[]): void; players_: PlayerRecord[]; pages: Map<string, Record<string, unknown>>; closed: number };

export function makeFakeSession(world: World, uuid = 'world-1'): FakeSession {
	const listeners = new Map<ModSessionEvent, Set<(...a: any[]) => void>>();
	const pages = new Map<string, Record<string, unknown>>();
	const players_: PlayerRecord[] = [];
	const self: FakeSession = {
		uuid, world, kingdoms: new KingdomStore(world.height), seed: world.seed,
		players: () => players_.map((p) => ({ ...p })),
		storagePages: () => pages,
		on: (ev, cb) => {
			let set = listeners.get(ev);
			if (set === undefined) listeners.set(ev, (set = new Set()));
			set.add(cb);
			return () => { set!.delete(cb); };
		},
		close: () => { self.closed++; },
		emit: (ev, ...args) => { for (const cb of [...(listeners.get(ev) ?? [])]) cb(...args); },
		players_, pages, closed: 0,
	};
	return self;
}

// ---- C2a.5: a runner rig. The clients are scripted: no socket, a loopback link per world, and a server that keeps what the host stores. ----
import { HostRunner, type ModClientLike, type RunnerDeps } from '../src/host-runner';
import { createNodeHost, type NodeHost } from '../src/node-host';
import type { ModWorldRow } from '../src/mod-client';
import type { ModUpState } from '../../../src/net/protocol';
import type { ModApi, ModInstance, PackDef } from '../../../src/mods/types';

export type RunnerRigOpts = {
	worlds: ModWorldRow[];
	/** Humans already in each world when the host joins: `on` gives them a `mod-up state` the host finds in the table. */
	players?: Array<{ key: string; name?: string; on?: boolean; hasPose?: boolean; serverId?: number }>;
	tokens?: string[];
	/** The rules of the pack: hooks by name; `init` runs with the API. */
	rules?: { onJoin?(api: ModApi, p: { id: number; name: string; key: string }): void; onLeave?(api: ModApi, p: { id: number; name: string; key: string }, why?: string): void; init?(api: ModApi): void; tick?(api: ModApi): void; dispose?(api: ModApi): void; onCraft?(api: ModApi, e: { playerId: number; recipeId: string; kind: string }): void; onCode?(api: ModApi, e: { playerId: number; text: string; key: string }): string | void };
	listError?: () => Error | null;
	connectError?: (uuid: string) => Error | null;
	/** The connect answers after this many ms (fake clock). */
	connectDelayMs?: number;
	tuning?: unknown;
};

export function runnerRig(opts: RunnerRigOpts) {
	const worlds = [...opts.worlds];
	const sessions = new Map<string, FakeSession>();
	const servers = new Map<string, LoopbackServer>();
	const hosts = new Map<string, NodeHost>();
	const apis = new Map<string, ModApi>();
	const store = new Map<string, Record<string, Record<string, unknown>>>();     // what the server keeps, per world: scope -> record
	const disposed: string[] = [];
	const exits: number[] = [];
	const joinedAtExit: string[][] = [];
	const logs: string[] = [];
	const tokensUsed: string[] = [];
	let tokenReads = 0, listCalls = 0, connects = 0, nextServerId = 10;
	const joins = new Map<string, number>();
	const tokens = opts.tokens ?? ['tok'];

	const pack: PackDef = {
		...packByName('siege'),
		rules: () => ({
			init: (api: ModApi) => {
				const uuid = currentUuid;
				apis.set(uuid, api);
				opts.rules?.init?.(api);
				const inst: ModInstance = {
					onJoin: (p) => opts.rules?.onJoin?.(api, p),
					onLeave: (p, why) => opts.rules?.onLeave?.(api, p, why),
					tick: () => opts.rules?.tick?.(api),
					onCraft: (e) => opts.rules?.onCraft?.(api, e),
					onCode: (e) => opts.rules?.onCode?.(api, e),
					dispose: () => { disposed.push(uuid); opts.rules?.dispose?.(api); },
				};
				return inst;
			},
		}),
	};
	let currentUuid = '';

	const makeClient = (token: string): ModClientLike => {
		tokensUsed.push(token);
		let link: ModLink | null = null;
		const client: ModClientLike = {
			listWorlds: async () => {
				listCalls++;
				const err = opts.listError?.() ?? null;
				if (err !== null) throw err;
				return worlds.map((w) => ({ ...w }));
			},
			connect: async (uuid) => {
				connects++;
				const seenBefore = (joins.get(uuid) ?? 0) > 0;
				joins.set(uuid, (joins.get(uuid) ?? 0) + 1);
				const err = opts.connectError?.(uuid) ?? null;
				if (opts.connectDelayMs !== undefined) await new Promise<void>((resolve) => setTimeout(resolve, opts.connectDelayMs));
				if (err !== null) throw err;
				const world = new World(7, { height: 256, genVersion: 4, saveVersion: 3 });
				world.overlay = new ChunkOverlay();
				const made = createLoopback(world);
				const session = makeFakeSession(world, uuid);
				// The server keeps what the host stored, and sends it back as pages at the next join.
				for (const [scope, rec] of Object.entries(store.get(uuid) ?? {})) session.pages.set(scope, structuredClone(rec));
				const set = made.link.set;
				made.link.set = (scope, key, value) => {
					set(scope, key, value);
					const rec = ((store.get(uuid) ?? store.set(uuid, {}).get(uuid))!)[scope] ??= {};
					if (value === null) delete rec[key]; else rec[key] = value;
				};
				link = made.link;
				for (const p of opts.players ?? []) {
					const serverId = p.serverId ?? nextServerId++;
					const hasPose = p.hasPose ?? true;
					session.players_.push({ serverId, key: p.key, name: p.name ?? p.key[0].toUpperCase() + p.key.slice(1), skin: 'sky', hasPose, x: 260.5, y: 70, z: 260.5, state: p.on === true && !seenBefore ? { on: true, away: false, research: [], fresh: true } : null });   // after a reconnect the browsers have not answered yet
				}
				sessions.set(uuid, session);
				servers.set(uuid, made.server);
				return session;
			},
			flushEdits: () => link?.flushEdits(),
			mod: (n, ev, to) => link?.mod(n, ev, to),
			set: (scope, key, value) => link?.set(scope, key, value),
			lose: (owner, cells, note, onAck) => link?.lose(owner, cells, note, onAck),
		};
		return client;
	};

	const deps: RunnerDeps = {
		mod: 'siege', server: 'http://127.0.0.1:18080', packs: [pack],
		readToken: () => { const t = tokens[Math.min(tokenReads, tokens.length - 1)]; tokenReads++; return t; },
		makeClient,
		makeHost: (session, link, o) => { currentUuid = session.uuid; const h = createNodeHost(session, link, o); hosts.set(session.uuid, h); return h; },
		nowMs: () => Date.now(),
		setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
		log: (l) => logs.push(l),
		exit: (c) => { exits.push(c); joinedAtExit.push(runner.joined()); },
		...(opts.tuning !== undefined ? { tuning: opts.tuning } : {}),
	};
	const runner = new HostRunner(deps);
	const sessionOf = (uuid: string): FakeSession => sessions.get(uuid)!;
	let lastKnown = 0;

	return {
		runner, logs, exits, joinedAtExit, disposed, worlds,
		get connects() { return connects; }, get listCalls() { return listCalls; }, get tokenReads() { return tokenReads; },
		get lastTokenUsed() { return tokensUsed.at(-1); }, tokensUsed,
		link: (uuid: string) => servers.get(uuid)!,
		host: (uuid: string) => hosts.get(uuid)!,
		api: (uuid: string) => apis.get(uuid)!,
		session: sessionOf,
		store,
		/** The socket of a world drops (or the server closes it): the session fires `close`. */
		closeSession: (uuid: string, code: number) => { sessionOf(uuid).emit('close', code); },
		/** A human who is in the world sends `mod-up state`. */
		sendState: (uuid: string, key: string, state: Partial<ModUpState> & { on: boolean }) => {
			const rec = sessionOf(uuid).players_.find((p) => p.key === key)!;
			rec.state = { on: state.on, away: state.away ?? false, research: state.research ?? [], fresh: state.fresh ?? false };
			sessionOf(uuid).emit('state', { ...rec });
		},
		sendCode: (uuid: string, key: string, text: string) => { const rec = sessionOf(uuid).players_.find((p) => p.key === key)!; sessionOf(uuid).emit('code', { ...rec }, text); },
		sendCraft: (uuid: string, key: string, recipe: string) => { const rec = sessionOf(uuid).players_.find((p) => p.key === key)!; sessionOf(uuid).emit('craft', { ...rec }, { recipe, kind: 'block' }); },
		humanJoins: (uuid: string, key: string, serverId?: number, hasPose = false) => {
			const s = sessionOf(uuid);
			const sid = serverId ?? nextServerId++;
			lastKnown = sid;
			const rec: PlayerRecord = { serverId: sid, key, name: key[0].toUpperCase() + key.slice(1), skin: 'sky', hasPose, x: 260.5, y: 70, z: 260.5, state: null };
			s.players_.push(rec);
			s.emit('join', { ...rec });
			return sid;
		},
		humanLeaves: (uuid: string, key: string) => {
			const s = sessionOf(uuid);
			const i = s.players_.findIndex((p) => p.key === key);
			const [rec] = s.players_.splice(i, 1);
			s.emit('left', { ...rec });
		},
		humanMoves: (uuid: string, serverId: number, x: number, y: number, z: number) => {
			const rec = sessionOf(uuid).players_.find((p) => p.serverId === serverId)!;
			Object.assign(rec, { x, y, z, hasPose: true });
			sessionOf(uuid).emit('tick');
		},
		lastServerId: () => lastKnown,
	};
}
