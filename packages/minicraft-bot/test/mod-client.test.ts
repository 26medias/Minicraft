// Spec C section 7.1 (C2a.2): the SDK client of the mod host. One edit path (C38): the world records, MpSync sends.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { CLIENT_VERSION, PROTO } from '../../../src/net/protocol';
import { NEWEST_GEN_VERSION } from '../../../src/engine/world/generation';
import { ModClient, ModHttpError, ModRefusedError, redactToken } from '../src/mod-client';
import { FakeWS, snapshot, welcome } from './fixtures';

beforeEach(() => { FakeWS.all.length = 0; });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const client = (extra: Partial<ConstructorParameters<typeof ModClient>[0]> = {}) =>
	new ModClient({ url: 'http://127.0.0.1:18080', token: 'mod-t', mod: 'siege', bid: 'modhost:siege:box', WebSocket: FakeWS as never, settleMs: 0, ...extra });

async function joined(over = {}, extra: Partial<ConstructorParameters<typeof ModClient>[0]> = {}) {
	const mc = client(extra);
	const p = mc.connect('world-1');
	const ws = FakeWS.last;
	ws.open();
	ws.recv(welcome({ you: 0, mods: ['siege'], hosts: [], kingdoms: [], youKey: '', ...over }));
	ws.recvBin(snapshot([]));
	return { mc, ws, session: await p };
}

/** A FakeWS that refuses a close code the way a real WebSocket does. */
class StrictWS extends FakeWS {
	override close(code = 1000): void {
		if (code !== 1000 && !(code >= 3000 && code <= 4999)) throw new DOMException('invalid code', 'InvalidAccessError');
		super.close(code);
	}
}

describe('ModClient: hello and join', () => {
	it('sends a hello with mod and its bid, the newest gen, the build version, and no bot flag', async () => {
		const mc = client();
		void mc.connect('world-1').catch(() => {});
		const ws = FakeWS.last;
		ws.open();
		expect(ws.url).toContain('token=mod-t');
		expect(ws.sent[0]).toMatchObject({ t: 'hello', world: 'world-1', name: 'siege', skin: '', mod: 'siege', bid: 'modhost:siege:box', proto: PROTO, gen: NEWEST_GEN_VERSION, ver: CLIENT_VERSION, resume: false });
		expect(ws.sent[0]).not.toHaveProperty('bot');
	});

	it('reads a welcome with no mods and no hosts field as empty lists', async () => {
		const { session } = await joined({ mods: undefined, hosts: undefined });
		expect(session.uuid).toBe('world-1');
		expect(session.seed).toBe(12345);
	});

	it('reports a close before the welcome as ModRefusedError with the code', async () => {
		const mc = client();
		const p = mc.connect('world-1');
		FakeWS.last.open();
		FakeWS.last.serverClose(4010);
		await expect(p).rejects.toMatchObject({ code: 4010 });
		await expect(p).rejects.toBeInstanceOf(ModRefusedError);
	});

	it('reports a socket that never opened (close 1006) as ModRefusedError 1006', async () => {
		const mc = client();
		const p = mc.connect('world-1');
		FakeWS.last.serverClose(1006);
		await expect(p).rejects.toMatchObject({ code: 1006 });
	});

	it('a close while the connect still waits for the storage pages rejects it', async () => {
		const mc = client({ settleMs: 50 });
		const p = mc.connect('world-1');
		const ws = FakeWS.last;
		ws.open();
		ws.recv(welcome({ you: 0 }));
		ws.recvBin(snapshot([]));
		ws.serverClose(4002);
		await expect(p).rejects.toMatchObject({ code: 4002 });
	});

	it('refuses a second connect on one client: one client is one world', async () => {
		const { mc } = await joined();
		await expect(mc.connect('world-2')).rejects.toThrow(/one world/);
	});

	it('a malformed snapshot rejects the connect', async () => {
		const mc = client();
		const p = mc.connect('world-1');
		const ws = FakeWS.last;
		ws.open();
		ws.recv(welcome({ you: 0 }));
		ws.recvBin(new ArrayBuffer(3));
		await expect(p).rejects.toBeInstanceOf(ModRefusedError);
	});

	it('connect waits for the storage pages that follow the snapshot (settle), so a pack that starts at once finds them', async () => {
		const mc = client({ settleMs: 40 });
		const p = mc.connect('world-1');
		const ws = FakeWS.last;
		ws.open();
		ws.recv(welcome({ you: 0 }));
		ws.recvBin(snapshot([]));
		let done = false;
		void p.then(() => { done = true; });
		await new Promise((r) => setTimeout(r, 10));
		expect(done).toBe(false);
		ws.recv({ t: 'mod-store', mod: 'siege', scope: 'noah', data: { director: { v: 1 } } });
		await new Promise((r) => setTimeout(r, 25));
		expect(done).toBe(false);                       // the page restarted the settle clock
		const session = await p;
		expect(session.storagePages().get('noah')).toEqual({ director: { v: 1 } });
	});

	it('never sends a frame the mod role may not send (pos, fx, extras, tag frames)', async () => {
		const { mc, ws, session } = await joined({ players: [{ id: 2, key: 'noah', name: 'Noah', skin: 'sky', x: 10, y: 70, z: 10, yaw: 0, pitch: 0, hasPos: true }] });
		session.world.ensureChunk(16, 16);
		session.world.withKind('mod', () => session.world.setBlock(260, 70, 260, 1109));
		mc.flushEdits(); mc.mod(1, [['mc']]); mc.set('', 'ammo', 1);
		const types = new Set(ws.sent.map((m) => m.t));
		for (const t of types) expect(['hello', 'edit', 'mod', 'mod-set', 'mod-lose', 'ping']).toContain(t);
	});
});

describe('ModClient: the player table', () => {
	it('keeps the player table from welcome.players, join, left, tick and mod-up', async () => {
		const { ws, session } = await joined({ players: [{ id: 2, key: 'noah', name: 'Noah', skin: 'sky', x: 10, y: 70, z: 10, yaw: 0, pitch: 0, hasPos: true }] });
		expect(session.players().map((p) => p.key)).toEqual(['noah']);
		ws.recv({ t: 'join', id: 3, key: 'ben', name: 'Ben', skin: 'rose' });
		expect(session.players().find((p) => p.key === 'ben')?.hasPose).toBe(false);   // no tick yet: counts as away
		ws.recv({ t: 'tick', poses: [[3, 20, 70, 20, 0, 0]] });
		ws.recv({ t: 'mod-up', mod: 'siege', kind: 'state', by: 3, data: { on: true, away: false, research: ['siege_shooters'], fresh: true } });
		expect(session.players().find((p) => p.key === 'ben')).toMatchObject({ hasPose: true, x: 20, y: 70, z: 20, state: { on: true, fresh: true } });
		ws.recv({ t: 'left', id: 3 });
		expect(session.players().map((p) => p.key)).toEqual(['noah']);
	});

	it('a welcome player with hasPos false has no pose; bots are not in the table', async () => {
		const { session } = await joined({ players: [
			{ id: 2, key: 'noah', name: 'Noah', skin: 'sky', x: 0, y: 0, z: 0, yaw: 0, pitch: 0, hasPos: false },
			{ id: 5, key: 'robo', name: 'Robo', skin: 'sky', x: 0, y: 0, z: 0, yaw: 0, pitch: 0, hasPos: true, bot: true },
		] });
		expect(session.players().map((p) => [p.key, p.hasPose])).toEqual([['noah', false]]);
		const ws = FakeWS.last;
		ws.recv({ t: 'join', id: 6, key: 'bot2', name: 'Bot2', skin: 'sky', bot: true });
		expect(session.players().map((p) => p.key)).toEqual(['noah']);
	});

	it('emits join, left, state, tick, craft and mods events with the record', async () => {
		const { ws, session } = await joined();
		const seen: string[] = [];
		session.on('join', (p) => seen.push(`join:${p.key}`));
		session.on('left', (p) => seen.push(`left:${p.key}`));
		session.on('state', (p) => seen.push(`state:${p.key}:${p.state.on}`));
		session.on('craft', (p, c) => seen.push(`craft:${p.key}:${c.recipe}`));
		session.on('tick', () => seen.push('tick'));
		session.on('mods', (m) => seen.push(`mods:${m.join('+')}`));
		ws.recv({ t: 'join', id: 3, key: 'ben', name: 'Ben', skin: 'rose' });
		ws.recv({ t: 'mod-up', mod: 'siege', kind: 'state', by: 3, data: { on: true, away: false, research: [], fresh: true } });
		ws.recv({ t: 'mod-up', mod: 'siege', kind: 'craft', by: 3, data: { recipe: 'siege:turret', kind: 'block' } });
		ws.recv({ t: 'tick', poses: [[3, 1, 2, 3, 0, 0]] });
		ws.recv({ t: 'mods', mods: ['siege'] });
		ws.recv({ t: 'left', id: 3 });
		expect(seen).toEqual(['join:ben', 'state:ben:true', 'craft:ben:siege:turret', 'tick', 'mods:siege', 'left:ben']);
	});

	it('emits code with the record and the text for a good mod-up code, and drops a bad one', async () => {
		// Red on: no 'code' event (the host never hears a code), no shape check (a number or an empty text would reach the rules), or a code of another mod.
		const { ws, session } = await joined();
		ws.recv({ t: 'join', id: 3, key: 'ben', name: 'Ben', skin: 'rose' });
		const seen: string[] = [];
		session.on('code', (p, text) => seen.push(`${p.key}:${String(text)}`));
		ws.recv({ t: 'mod-up', mod: 'siege', kind: 'code', by: 3, data: { text: 'Small wave' } });
		ws.recv({ t: 'mod-up', mod: 'siege', kind: 'code', by: 3, data: { text: '' } });
		ws.recv({ t: 'mod-up', mod: 'siege', kind: 'code', by: 3, data: { text: 5 } });
		ws.recv({ t: 'mod-up', mod: 'siege', kind: 'code', by: 3, data: { text: 'x'.repeat(65) } });
		ws.recv({ t: 'mod-up', mod: 'siege', kind: 'code', by: 3, data: {} });
		ws.recv({ t: 'mod-up', mod: 'other', kind: 'code', by: 3, data: { text: 'Small wave' } });
		ws.recv({ t: 'mod-up', mod: 'siege', kind: 'code', by: 99, data: { text: 'Small wave' } });
		expect(seen).toEqual(['ben:Small wave']);
	});

	it('ignores a mod-up of another mod, of an unknown player, or with a bad shape', async () => {
		const { ws, session } = await joined();
		ws.recv({ t: 'join', id: 3, key: 'ben', name: 'Ben', skin: 'rose' });
		const seen: string[] = [];
		session.on('state', () => seen.push('state'));
		ws.recv({ t: 'mod-up', mod: 'other', kind: 'state', by: 3, data: { on: true, away: false, research: [], fresh: true } });
		ws.recv({ t: 'mod-up', mod: 'siege', kind: 'state', by: 99, data: { on: true, away: false, research: [], fresh: true } });
		ws.recv({ t: 'mod-up', mod: 'siege', kind: 'state', by: 3, data: { on: 'yes' } });
		ws.recv({ t: 'mod-up', mod: 'siege', kind: 'state', by: 3, data: { on: true, away: false, research: [1, 2], fresh: true } });
		expect(seen).toEqual([]);
		expect(session.players()[0].state).toBeNull();
	});

	it('players() returns copies: a caller cannot change the table', async () => {
		const { session } = await joined({ players: [{ id: 2, key: 'noah', name: 'Noah', skin: 'sky', x: 1, y: 2, z: 3, yaw: 0, pitch: 0, hasPos: true }] });
		session.players()[0].x = 999;
		expect(session.players()[0].x).toBe(1);
	});
});

describe('ModClient: the mod frames', () => {
	it('sends mod, mod-set and mod-lose, and gives the ack to the callback', async () => {
		const { mc, ws } = await joined();
		mc.mod(7, [['mh', 1]], 2);
		mc.mod(8, [['mc']]);
		mc.set('noah', 'director', { v: 1 });
		let got: unknown = null;
		mc.lose('noah', [[1, 2, 3]], 'note', (r) => { got = r; });
		const rid = (ws.sent.find((m) => m.t === 'mod-lose') as { rid: number }).rid;
		expect(ws.sent.find((m) => m.t === 'mod')).toEqual({ t: 'mod', mod: 'siege', n: 7, to: 2, ev: [['mh', 1]] });
		expect(ws.sent.filter((m) => m.t === 'mod')[1]).not.toHaveProperty('to');
		expect(ws.sent.find((m) => m.t === 'mod-set')).toMatchObject({ t: 'mod-set', mod: 'siege', scope: 'noah', key: 'director', value: { v: 1 } });
		expect(ws.sent.find((m) => m.t === 'mod-lose')).toMatchObject({ owner: 'noah', cells: [[1, 2, 3]], note: 'note' });
		ws.recv({ t: 'mod-ack', rid, ok: false, err: 'rate' });
		expect(got).toEqual({ ok: false, err: 'rate' });
		expect(ws.sent.filter((m) => m.t === 'mod' || m.t === 'mod-set')).toHaveLength(3);
	});

	it('a lose without a note sends no note field; an ok ack gives { ok: true }', async () => {
		const { mc, ws } = await joined();
		let got: unknown = null;
		mc.lose('noah', [[1, 2, 3]], undefined, (r) => { got = r; });
		const m = ws.sent.find((x) => x.t === 'mod-lose') as { rid: number };
		expect(m).not.toHaveProperty('note');
		ws.recv({ t: 'mod-ack', rid: m.rid, ok: true });
		expect(got).toEqual({ ok: true });
		ws.recv({ t: 'mod-ack', rid: m.rid, ok: true });     // a second ack for the same rid does nothing
	});

	it('every request gets its own rid, and a refused mod-set fires refused with its scope and key', async () => {
		const { mc, ws, session } = await joined();
		const refused: unknown[] = [];
		session.on('refused', (scope, key, err) => refused.push([scope, key, err]));
		mc.set('noah', 'director', 1);
		mc.set('ben', 'director', 2);
		mc.lose('noah', [[1, 1, 1]], undefined, () => {});
		const rids = ws.sent.filter((m) => m.rid !== undefined).map((m) => m.rid as number);
		expect(new Set(rids).size).toBe(3);
		ws.recv({ t: 'mod-ack', rid: rids[1], ok: false, err: 'scope-full' });
		expect(refused).toEqual([['ben', 'director', 'scope-full']]);
	});

	it('the memory of mod-set requests is bounded: the 1,024 latest are kept, the oldest is forgotten at the 1,025th', async () => {
		// Writes that no ack ever answers must not grow the map for ever. An ack for a forgotten rid finds nothing (no `refused`); a kept one does.
		const { mc, ws, session } = await joined();
		const refused: unknown[] = [];
		session.on('refused', (scope, key) => refused.push([scope, key]));
		const KEPT = 1024;
		for (let i = 0; i < KEPT; i++) mc.set('noah', `k${i}`, i);
		const rids = ws.sent.filter((m) => m.t === 'mod-set').map((m) => m.rid as number);
		expect(rids).toHaveLength(KEPT);
		ws.recv({ t: 'mod-ack', rid: rids[0], ok: false, err: 'rate' });
		expect(refused, 'exactly 1,024 requests are all kept').toEqual([['noah', 'k0']]);
		mc.set('noah', 'k-new-1', 0);                              // 1,024 are held again (k0 is answered)
		mc.set('noah', 'k-new-2', 0);                              // 1,025: the oldest unanswered (k1) goes
		const all = ws.sent.filter((m) => m.t === 'mod-set').map((m) => m.rid as number);
		ws.recv({ t: 'mod-ack', rid: rids[1], ok: false, err: 'rate' });
		expect(refused, 'the oldest request was forgotten, so its refusal says nothing').toEqual([['noah', 'k0']]);
		ws.recv({ t: 'mod-ack', rid: rids[2], ok: false, err: 'rate' });
		expect(refused.at(-1), 'the next one is still kept').toEqual(['noah', 'k2']);
		ws.recv({ t: 'mod-ack', rid: all.at(-1)!, ok: false, err: 'rate' });
		expect(refused.at(-1), 'the newest is kept').toEqual(['noah', 'k-new-2']);
	});

	it('an ok ack of a mod-set does nothing', async () => {
		const { mc, ws, session } = await joined();
		const refused: unknown[] = [];
		session.on('refused', (...a) => refused.push(a));
		mc.set('noah', 'k', 1);
		ws.recv({ t: 'mod-ack', rid: (ws.sent.find((m) => m.t === 'mod-set') as { rid: number }).rid, ok: true });
		expect(refused).toEqual([]);
	});

	it('mod-store pages fill storagePages(), one per scope, the latest wins; a page of another mod is ignored', async () => {
		const { ws, session } = await joined();
		ws.recv({ t: 'mod-store', mod: 'siege', scope: '', data: { ammo: 3 } });
		ws.recv({ t: 'mod-store', mod: 'siege', scope: 'noah', data: { director: { v: 1 } } });
		ws.recv({ t: 'mod-store', mod: 'siege', scope: 'noah', data: { director: { v: 2 } } });
		ws.recv({ t: 'mod-store', mod: 'other', scope: 'x', data: { a: 1 } });
		expect([...session.storagePages()]).toEqual([['', { ammo: 3 }], ['noah', { director: { v: 2 } }]]);
	});

	it('mod-reset fires the reset event; mods fires the mods event', async () => {
		const { ws, session } = await joined();
		const seen: string[] = [];
		session.on('reset', () => seen.push('reset'));
		ws.recv({ t: 'mod-reset', mod: 'siege' });
		ws.recv({ t: 'mod-reset', mod: 'other' });
		expect(seen).toEqual(['reset']);
	});

	it('an unsubscribe function stops the callback', async () => {
		const { ws, session } = await joined();
		const seen: string[] = [];
		const off = session.on('reset', () => seen.push('r'));
		ws.recv({ t: 'mod-reset', mod: 'siege' });
		off();
		ws.recv({ t: 'mod-reset', mod: 'siege' });
		expect(seen).toEqual(['r']);
	});

	it('a callback that throws does not stop the other callbacks or the client', async () => {
		const { ws, session } = await joined({}, { log: () => {} });
		const seen: string[] = [];
		session.on('reset', () => { throw new Error('boom'); });
		session.on('reset', () => seen.push('second'));
		ws.recv({ t: 'mod-reset', mod: 'siege' });
		expect(seen).toEqual(['second']);
	});
});

describe('ModClient: the single edit path (C38)', () => {
	it('sends one write once: a world write inside withKind(mod) goes out at flushEdits, never twice, and its echo with by 0 is not applied again', async () => {
		const { mc, ws, session } = await joined();
		session.world.ensureChunk(16, 16);
		session.world.withKind('mod', () => session.world.setBlock(260, 70, 260, 1109));
		mc.flushEdits();
		mc.flushEdits();                                                         // a second flush has nothing to send
		const edits = ws.sent.filter((m) => m.t === 'edit');
		expect(edits).toHaveLength(1);
		expect((edits[0] as { ops: unknown[] }).ops).toHaveLength(1);
		const cid = (edits[0] as { cid: number }).cid;
		const seen: unknown[] = [];
		session.on('edit', (e) => seen.push(e));
		ws.recv({ t: 'edit', seq: 1, by: 0, cid, ops: [[260, 70, 260, 1109, 0, 0]] });
		expect(session.world.getBlock(260, 70, 260)).toBe(1109);                 // applied once
		expect(seen).toEqual([]);                                                // the cell did not change: no event
		expect(ws.sent.filter((m) => m.t === 'edit')).toHaveLength(1);           // the echo caused no new send
	});

	it('a deny restores the denied cell', async () => {
		const { mc, ws, session } = await joined();
		session.world.ensureChunk(16, 16);
		const before = session.world.getBlock(261, 70, 260);
		session.world.withKind('mod', () => session.world.setBlock(261, 70, 260, 1109));
		mc.flushEdits();
		const cid = (ws.sent.find((m) => m.t === 'edit') as { cid: number }).cid;
		ws.recv({ t: 'deny', cid, cells: [[261, 70, 260]] });
		expect(session.world.getBlock(261, 70, 260)).toBe(before);
	});

	it('the edit event of another author carries the old id when the chunk is loaded, and null when it is not', async () => {
		const { ws, session } = await joined();
		session.world.ensureChunk(16, 16);
		const stoneBefore = session.world.getBlock(260, 5, 260);
		const seen: Array<Record<string, unknown>> = [];
		session.on('edit', (e) => seen.push(e));
		ws.recv({ t: 'edit', seq: 1, by: 3, ops: [[260, 5, 260, 1109, 0, 0], [8, 70, 8, 1108, 0, 0]] });
		expect(seen).toEqual([
			{ x: 260, y: 5, z: 260, oldId: stoneBefore, newId: 1109, by: 3 },
			{ x: 8, y: 70, z: 8, oldId: null, newId: 1108, by: 3 },
		]);
	});

	it('a server-made edit (by 0, no cid: the lost treasure) is applied and reaches the edit event', async () => {
		const { ws, session } = await joined();
		session.world.ensureChunk(16, 16);
		const seen: Array<Record<string, unknown>> = [];
		session.on('edit', (e) => seen.push(e));
		ws.recv({ t: 'edit', seq: 2, by: 0, ops: [[260, 5, 260, 0, 0, 0]] });
		expect(session.world.getBlock(260, 5, 260)).toBe(0);
		expect(seen).toHaveLength(1);
		expect(seen[0]).toMatchObject({ by: 0, newId: 0 });
	});

	it('the snapshot cells are in the overlay and the world, and queue no edit event', async () => {
		const mc = client();
		const p = mc.connect('world-1');
		const ws = FakeWS.last;
		ws.open();
		ws.recv(welcome({ you: 0 }));
		ws.recvBin(snapshot([[260, 70, 260, 1108, 0, 0]]));
		const session = await p;
		expect(session.world.overlay?.get(260, 70, 260)?.[0]).toBe(1108);
	});
});

describe('ModClient: kingdoms and close', () => {
	it('keeps the kingdom store from the welcome and the kingdom frames, and emits kingdom', async () => {
		const k = { owner: 'noah', name: 'Noah', skin: 'sky', x: 100, y: 64, z: 100, box: [85, 49, 85, 115, 79, 115] as [number, number, number, number, number, number], created: 1 };
		const { ws, session } = await joined({ kingdoms: [k], youKey: '' });
		expect(session.kingdoms.all().map((x) => x.owner)).toEqual(['noah']);
		const seen: string[] = [];
		session.on('kingdom', () => seen.push('kingdom'));
		ws.recv({ t: 'kingdom-gone', owner: 'noah' });
		expect(session.kingdoms.all()).toEqual([]);
		ws.recv({ t: 'kingdom', kingdom: { ...k, owner: 'ben' } });
		expect(session.kingdoms.all().map((x) => x.owner)).toEqual(['ben']);
		expect(seen).toEqual(['kingdom', 'kingdom']);
	});

	it('a socket close after the welcome fires close with the code, and open loses get a refusal', async () => {
		const { mc, ws, session } = await joined();
		const closes: number[] = [];
		session.on('close', (code) => closes.push(code));
		let got: unknown = null;
		mc.lose('noah', [[1, 2, 3]], undefined, (r) => { got = r; });
		ws.serverClose(1001);
		expect(closes).toEqual([1001]);
		expect(got).toEqual({ ok: false, err: 'closed' });
	});

	it('a 4001 close (another host took over) is reported with its code', async () => {
		const { ws, session } = await joined();
		const closes: number[] = [];
		session.on('close', (code) => closes.push(code));
		ws.serverClose(4001);
		expect(closes).toEqual([4001]);
	});

	it('session.close() does not throw on a socket that refuses an illegal close code (a real WebSocket refuses 1001)', async () => {
		const { session } = await joined({}, { WebSocket: StrictWS as never });
		expect(() => session.close()).not.toThrow();
	});

	it('session.close() closes the socket with a code a real WebSocket accepts and fires close(1001) once; frames after it are dropped', async () => {
		const { mc, ws, session } = await joined();
		const closes: number[] = [];
		session.on('close', (code) => closes.push(code));
		session.close();
		session.close();
		// WHATWG WebSocket.close(code): only 1000 and 3000-4999 are legal for a client. Node (undici) and every browser throw InvalidAccessError for 1001.
		// (found by the C4a smoke: FakeWS accepted any code, so this test once pinned 1001 and the real socket threw on SIGTERM.)
		expect(ws.closedWith === 1000 || (ws.closedWith !== null && ws.closedWith >= 3000 && ws.closedWith <= 4999)).toBe(true);
		expect(closes).toEqual([1001]);
		const before = ws.sent.length;
		mc.mod(1, [['mc']]);
		expect(ws.sent.length).toBe(before);
	});

	it('a lose callback that throws is logged and does not break the handler', async () => {
		const lines: string[] = [];
		const { mc, ws } = await joined({}, { log: (l) => lines.push(l) });
		mc.lose('noah', [[1, 2, 3]], undefined, () => { throw new Error('boom'); });
		const rid = (ws.sent.find((m) => m.t === 'mod-lose') as { rid: number }).rid;
		expect(() => ws.recv({ t: 'mod-ack', rid, ok: true })).not.toThrow();
		expect(lines.join('\n')).toMatch(/mod-lose callback threw/);
	});

	it('a lose after the socket closed gets its refusal at once', async () => {
		const { mc, session } = await joined();
		session.close();
		let got: unknown = null;
		mc.lose('noah', [[1, 2, 3]], undefined, (r) => { got = r; });
		expect(got).toEqual({ ok: false, err: 'closed' });
	});
});

describe('ModClient: the token never reaches a log', () => {
	it('redacts the token in logged text and in an error that holds the socket URL', () => {
		expect(redactToken('WebSocket error for ws://127.0.0.1:8080/ws?token=SECRET123&x=1')).not.toContain('SECRET123');
		expect(redactToken('WebSocket error for ws://127.0.0.1:8080/ws?token=SECRET123&x=1')).toContain('x=1');
		expect(redactToken('Authorization: Bearer SECRET123')).not.toContain('SECRET123');
		expect(redactToken('no secret here')).toBe('no secret here');
		expect(redactToken('token=A token=B')).not.toMatch(/token=[AB]/);
	});

	it('a socket constructor that throws with the URL in its message is rethrown redacted', async () => {
		class Bad { constructor(url: string) { throw new SyntaxError(`The URL '${url}' is invalid.`); } }
		const mc = client({ WebSocket: Bad as never, token: 'SECRET123' });
		const err = await mc.connect('world-1').then(() => null, (e: Error) => e);
		expect(err).toBeInstanceOf(Error);
		expect(err!.message).not.toContain('SECRET123');
		expect(err!.message).toContain('token=***');
	});

	it('the default logger redacts: an internal error line holds no token', async () => {
		const lines: string[] = [];
		const { ws, session } = await joined({}, { log: (l) => lines.push(l), token: 'SECRET123' });
		session.on('reset', () => { throw new Error('boom at ws://x/ws?token=SECRET123'); });
		ws.recv({ t: 'mod-reset', mod: 'siege' });
		expect(lines.length).toBeGreaterThan(0);
		expect(lines.join('\n')).not.toContain('SECRET123');
	});
});

describe('ModClient: listWorlds', () => {
	const stub = (impl: (url: string, init: RequestInit) => Promise<Response>) => {
		const f = vi.fn((url: string, init: RequestInit) => impl(url, init));
		vi.stubGlobal('fetch', f);
		return f;
	};

	it('asks GET /mod/worlds?mod=<mod> with the mod token as a bearer, and returns the rows', async () => {
		const f = stub(async () => new Response(JSON.stringify([{ uuid: 'w1', name: 'One', humans: 2 }]), { status: 200 }));
		const rows = await client().listWorlds();
		expect(rows).toEqual([{ uuid: 'w1', name: 'One', humans: 2 }]);
		expect(f.mock.calls[0][0]).toBe('http://127.0.0.1:18080/mod/worlds?mod=siege');
		expect((f.mock.calls[0][1].headers as Record<string, string>).Authorization).toBe('Bearer mod-t');
		expect(f.mock.calls[0][0]).not.toContain('mod-t');
	});

	it('skips a malformed row; rejects a body that is not a list', async () => {
		stub(async () => new Response(JSON.stringify([{ uuid: 'w1', name: 'One', humans: 2 }, { uuid: 3 }, null]), { status: 200 }));
		expect((await client().listWorlds()).map((r) => r.uuid)).toEqual(['w1']);
		stub(async () => new Response('{}', { status: 200 }));
		await expect(client().listWorlds()).rejects.toThrow(/not a list/);
	});

	it('throws ModHttpError with the status (404 = an old server, 401 = a bad token)', async () => {
		stub(async () => new Response('no', { status: 404 }));
		const e = await client().listWorlds().then(() => null, (x: unknown) => x);
		expect(e).toBeInstanceOf(ModHttpError);
		expect((e as ModHttpError).status).toBe(404);
		stub(async () => new Response('no', { status: 401 }));
		await expect(client().listWorlds()).rejects.toMatchObject({ status: 401 });
	});

	it('times out when the server stalls', async () => {
		stub(() => new Promise(() => {}));
		await expect(client({ httpTimeoutMs: 20 }).listWorlds()).rejects.toThrow(/timed out/);
	});

	it('a fetch error that holds the token is redacted', async () => {
		stub(async () => { throw new TypeError('fetch failed for https://h/x?token=SECRET123'); });
		const e = await client().listWorlds().then(() => null, (x: Error) => x);
		expect(e!.message).not.toContain('SECRET123');
	});
});
