/** Test helpers of the Node mod host (C2a): a joined ModClient session over FakeWS, and (C2a.4) a NodePort rig over the loopback. */
import { ModClient, type ModSession } from '../src/mod-client';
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

export type FakeSession = ModSession & { emit(ev: ModSessionEvent, ...args: unknown[]): void; players_: PlayerRecord[]; pages: Map<string, Record<string, unknown>> };

export function makeFakeSession(world: World, uuid = 'world-1'): FakeSession {
	const listeners = new Map<ModSessionEvent, Set<(...a: any[]) => void>>();
	const pages = new Map<string, Record<string, unknown>>();
	const players_: PlayerRecord[] = [];
	return {
		uuid, world, kingdoms: new KingdomStore(world.height), seed: world.seed,
		players: () => players_.map((p) => ({ ...p })),
		storagePages: () => pages,
		on: (ev, cb) => {
			let set = listeners.get(ev);
			if (set === undefined) listeners.set(ev, (set = new Set()));
			set.add(cb);
			return () => { set!.delete(cb); };
		},
		close: () => {},
		emit: (ev, ...args) => { for (const cb of [...(listeners.get(ev) ?? [])]) cb(...args); },
		players_, pages,
	};
}
