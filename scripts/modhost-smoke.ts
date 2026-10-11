// scripts/modhost-smoke.ts: the first meeting of the REAL Go server and the REAL TypeScript mod client (spec C, plan C4a).
//
//   npm run build:modhost && MODS_E2E_SCRATCH=<your scratch dir> npm run smoke:modhost
//
// No browser. A scripted human (a raw Node WebSocket: a bot would get no `mod` frames) and the real `ModClient` talk to our own mcserver on a temp
// database. Part 1 checks the contract frame by frame: roles, hello, listing, snapshot, the edit rule, `mod` frames, `mod-lose`, storage, `mod-reset`,
// 4010. Part 2 runs the BUILT host (`dist-modhost/modhost.mjs`) as a process against the same server. Part 3 puts four treasures in two worlds
// and reads the resident memory of that process (budget: 250 MB, plan "Perf and bandwidth checks").
//
// SAFETY (plan, Global Constraints): its own mcserver on a free port, a temp database, the tokens `e2e` and `e2e-mod`, a scrubbed environment (no bucket,
// no live token, no live minimum client). Every URL goes through `assertLocalUrl`. A port is killed only when this script started it
// (`fuser -k <port>/tcp`, never by name). It never touches minicraft-server.leap-forward.ca, ~/minicraft-mp, bots/.env.live or a `minicraft-*` unit.
// Exit 0 = ALL PASS; 1 = a check failed.
import { spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ModClient, ModRefusedError, type ModSession } from '../packages/minicraft-bot/src/mod-client';
import { CLIENT_VERSION, PROTO } from '../src/net/protocol';
import { NEWEST_GEN_VERSION } from '../src/engine/world/generation';
import { encodeEvent } from '../src/net/mod-wire';
import { assertLocalUrl, buildMcserver, freePort, startMcserver, startModhost, stopAllPorts, stopChild, waitHttp } from './lib/mp-harness';
import { buildNormalAtlas } from './lib/atlas';

/* eslint-disable @typescript-eslint/no-explicit-any */

const ROOT = new URL('..', import.meta.url).pathname;
const SCRATCH = process.env.MODS_E2E_SCRATCH ?? '';
if (SCRATCH === '') {
	console.error('modhost-smoke: set MODS_E2E_SCRATCH to your own scratch directory; there is no default');
	process.exit(1);
}
mkdirSync(SCRATCH, { recursive: true });

const TOKEN = 'e2e';
const MOD_TOKEN = 'e2e-mod';
const BUNDLE = join(ROOT, 'dist-modhost/modhost.mjs');
const RSS_BUDGET_MB = 250;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------
// Reporting

const failures: string[] = [];
function check(ok: boolean, what: string, detail?: unknown): boolean {
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && detail !== undefined ? `   (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`);
	if (!ok) failures.push(what);
	return ok;
}
const note = (line: string): void => { console.log(`     ${line}`); };

// ---------------------------------------------------------------------------------------------
// A raw WebSocket client: the scripted human (or a bad host). It keeps every frame it got, in order.

type Frame = { i: number; at: number; m: any };
const started = performance.now();

class Raw {
	readonly frames: Frame[] = [];
	closeCode: number | null = null;
	welcome: any = null;
	keepalive: ReturnType<typeof setInterval> | undefined;
	autoFresh = false;
	private constructor(readonly ws: WebSocket, readonly label: string) {}

	static open(base: string, token: string, label: string): Promise<Raw> {
		const url = `${base.replace(/^http/, 'ws')}/ws?token=${encodeURIComponent(token)}`;
		assertLocalUrl(url);
		return new Promise((resolve, reject) => {
			const ws = new WebSocket(url);
			ws.binaryType = 'arraybuffer';
			const raw = new Raw(ws, label);
			ws.addEventListener('message', (e: MessageEvent) => {
				const m = typeof e.data === 'string' ? JSON.parse(e.data) : { t: '<binary>', bytes: (e.data as ArrayBuffer).byteLength };
				if (m.t === 'welcome') raw.welcome = m;
				// What MpModLink does: after a reset (the host connected or left) report the switch again, `fresh`.
				if (m.t === 'mod-reset' && raw.autoFresh) ws.send(JSON.stringify(state(true, true)));
				raw.frames.push({ i: raw.frames.length, at: performance.now() - started, m });
			});
			ws.addEventListener('close', (e: CloseEvent) => { raw.closeCode = e.code; clearInterval(raw.keepalive); });
			// The server closes a socket after 6 s of silence: a scripted client pings like a real one.
			ws.addEventListener('open', () => { raw.keepalive = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send('{"t":"ping"}'); }, 2000); resolve(raw); });
			ws.addEventListener('error', () => reject(new Error(`${label}: the socket did not open`)));
		});
	}

	send(m: object): void { this.ws.send(JSON.stringify(m)); }
	mark(): number { return this.frames.length; }
	/** The first frame at or after `from` that `pred` accepts, or null. */
	find(pred: (m: any) => boolean, from = 0): Frame | null {
		for (let i = from; i < this.frames.length; i++) if (pred(this.frames[i].m)) return this.frames[i];
		return null;
	}
	async until(pred: (m: any) => boolean, ms = 8000, from = 0): Promise<Frame | null> {
		const end = performance.now() + ms;
		for (;;) {
			const f = this.find(pred, from);
			if (f !== null) return f;
			if (performance.now() > end) return null;
			await sleep(15);
		}
	}
	async untilClosed(ms = 8000): Promise<number | null> {
		const end = performance.now() + ms;
		while (this.closeCode === null && performance.now() < end) await sleep(15);
		return this.closeCode;
	}
	close(): void { clearInterval(this.keepalive); try { this.ws.close(1000); } catch { /* already closed */ } }
}

/** A human joins a world: hello, welcome, snapshot. `you` is his server id. */
async function joinHuman(base: string, world: string, name: string): Promise<Raw | null> {
	const h = await Raw.open(base, TOKEN, name);
	h.send({ t: 'hello', world, name, skin: 'sky', bid: `human-${name}-${Math.random().toString(36).slice(2, 8)}`, proto: PROTO, gen: NEWEST_GEN_VERSION, resume: false, ver: CLIENT_VERSION });
	const w = await h.until((m) => m.t === 'welcome');
	if (w === null) return null;
	await h.until((m) => m.t === '<binary>');
	return h;
}

const state = (on: boolean, fresh: boolean, away = false) => ({ t: 'mod-up', mod: 'siege', kind: 'state', data: { on, away, research: [], fresh } });
const put = (x: number, y: number, z: number, id: number, cid: number) => ({ t: 'edit', cid, ops: [[x, y, z, id, 0, 0]] });
const ev = (...e: Parameters<typeof encodeEvent>[0][]): unknown[] => e.map((x) => encodeEvent(x));

/** A WebSocket class that keeps every JSON frame it receives in `log`: it shows the welcome and the raw order of what the server sent the host. */
function tapped(log: any[]): typeof WebSocket {
	return class Tap extends WebSocket {
		constructor(url: string | URL, protocols?: string | string[]) {
			super(url, protocols);
			this.addEventListener('message', (e: MessageEvent) => { log.push(typeof e.data === 'string' ? JSON.parse(e.data) : { t: '<binary>', bytes: (e.data as ArrayBuffer).byteLength }); });
			this.addEventListener('close', (e: CloseEvent) => { log.push({ t: '<close>', code: e.code }); });
		}
	} as unknown as typeof WebSocket;
}

async function api(base: string, method: string, path: string, token: string, body?: unknown): Promise<{ status: number; json: any }> {
	assertLocalUrl(base);
	const r = await fetch(`${base}${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
	let json: any = null;
	try { json = await r.json(); } catch { /* no body */ }
	return { status: r.status, json };
}

function vmRssMb(pid: number): number {
	const text = readFileSync(`/proc/${pid}/status`, 'utf8');
	const kb = Number(/VmRSS:\s+(\d+)\s+kB/.exec(text)?.[1] ?? NaN);
	return kb / 1024;
}

// ---------------------------------------------------------------------------------------------

let server: ChildProcess | null = null;
let host: ChildProcess | null = null;
const cleanups: Array<() => void> = [];
function stopAll(): void {
	for (const f of cleanups) { try { f(); } catch { /* best effort */ } }
	try { host?.kill('SIGTERM'); } catch { /* gone */ }
	try { server?.kill('SIGTERM'); } catch { /* gone */ }
	stopAllPorts();
}
process.on('exit', stopAll);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => process.exit(130));

async function main(): Promise<void> {
	// ---- 1. Build and start our own server ------------------------------------------------------
	console.log('== 1. our own mcserver');
	const bin = buildMcserver(SCRATCH);
	const dbDir = mkdtempSync(join(SCRATCH, 'smoke-db-'));
	const port = await freePort();
	const BASE = `http://127.0.0.1:${port}`;
	server = startMcserver({ bin, port, dbDir, token: TOKEN, modToken: MOD_TOKEN, origins: [`http://127.0.0.1:${await freePort()}`] });
	const serverErr: string[] = [];
	server.stderr?.on('data', (d: Buffer) => { serverErr.push(String(d)); });
	await waitHttp(`${BASE}/worlds`, { Authorization: `Bearer ${TOKEN}` });
	check(true, `mcserver is up on 127.0.0.1:${port} (temp database ${dbDir})`);
	const bearer = (await api(BASE, 'GET', '/worlds', 'wrong')).status;
	check(bearer === 401, 'a wrong token gets 401 on GET /worlds', bearer);

	// ---- 2. The world, and its switch -----------------------------------------------------------
	console.log('== 2. the world and the world switch');
	const created = await api(BASE, 'POST', '/worlds', TOKEN, { name: 'Smoke', seed: 11, mustMine: false, gen: NEWEST_GEN_VERSION });
	const WORLD: string = created.json?.uuid;
	check(created.status < 300 && typeof WORLD === 'string', 'POST /worlds makes a world', created);
	const before = await api(BASE, 'GET', '/worlds', TOKEN);
	const rowBefore = (before.json as any[]).find((w) => w.uuid === WORLD);
	check(Array.isArray(rowBefore?.mods) && rowBefore.mods.length === 0, 'a new world lists mods: []', rowBefore);
	const bad = await api(BASE, 'PUT', `/worlds/${WORLD}/mods`, TOKEN, { mods: ['nosuchpack'] });
	check(bad.status === 400, 'PUT /worlds/{uuid}/mods with an unknown name is 400', bad);
	const unknownWorld = await api(BASE, 'PUT', `/worlds/00000000-0000-4000-8000-000000000000/mods`, TOKEN, { mods: ['siege'] });
	check(unknownWorld.status === 404, 'PUT mods for an unknown world is 404', unknownWorld);
	const modTokenPut = await api(BASE, 'PUT', `/worlds/${WORLD}/mods`, MOD_TOKEN, { mods: ['siege'] });
	check(modTokenPut.status === 401 || modTokenPut.status === 403, 'PUT mods with the mod token is refused', modTokenPut);
	const playerPoll = await api(BASE, 'GET', '/mod/worlds?mod=siege', TOKEN);
	check(playerPoll.status === 401 || playerPoll.status === 403, 'GET /mod/worlds with the player token is refused', playerPoll);
	const on = await api(BASE, 'PUT', `/worlds/${WORLD}/mods`, TOKEN, { mods: ['siege'] });
	check(on.status === 200 && Array.isArray(on.json?.mods) && on.json.mods.includes('siege'), 'PUT mods ["siege"] answers the row, and the row lists siege', on);
	const listed = ((await api(BASE, 'GET', '/worlds', TOKEN)).json as any[]).find((w) => w.uuid === WORLD);
	check(Array.isArray(listed?.mods) && listed.mods.includes('siege'), 'GET /worlds lists siege for the world', listed);
	const emptyPoll = await api(BASE, 'GET', '/mod/worlds?mod=siege', MOD_TOKEN);
	check(emptyPoll.status === 200 && Array.isArray(emptyPoll.json) && emptyPoll.json.length === 0, 'with no human online GET /mod/worlds lists nothing', emptyPoll);

	// ---- role checks on the socket ----------------------------------------------------------------
	console.log('== 2b. the roles on the socket');
	const hostOnPlayerToken = await Raw.open(BASE, TOKEN, 'bad-host-1');
	hostOnPlayerToken.send({ t: 'hello', world: WORLD, name: 'siege', skin: '', bid: 'bad-host-1', proto: PROTO, gen: NEWEST_GEN_VERSION, resume: false, ver: CLIENT_VERSION, mod: 'siege' });
	check((await hostOnPlayerToken.untilClosed()) === 4007, 'a hello with `mod` on the player token closes 4007', hostOnPlayerToken.closeCode);
	const modWithoutMod = await Raw.open(BASE, MOD_TOKEN, 'bad-host-2');
	modWithoutMod.send({ t: 'hello', world: WORLD, name: 'x', skin: '', bid: 'bad-host-2', proto: PROTO, gen: NEWEST_GEN_VERSION, resume: false, ver: CLIENT_VERSION });
	check((await modWithoutMod.untilClosed()) === 1008, 'a hello on the mod token without `mod` closes 1008', modWithoutMod.closeCode);
	const hostNoHuman = await Raw.open(BASE, MOD_TOKEN, 'host-early');
	hostNoHuman.send({ t: 'hello', world: WORLD, name: 'siege', skin: '', bid: 'host-early', proto: PROTO, gen: NEWEST_GEN_VERSION, resume: false, ver: CLIENT_VERSION, mod: 'siege' });
	check((await hostNoHuman.untilClosed()) === 4010, 'a host hello while no human is online closes 4010', hostNoHuman.closeCode);

	// ---- 3. The scripted human --------------------------------------------------------------------
	console.log('== 3. a scripted human');
	const human = await joinHuman(BASE, WORLD, 'Noah');
	if (!check(human !== null, 'the human joins: welcome and snapshot')) throw new Error('no human, no smoke');
	const hw = human!.welcome;
	check(Array.isArray(hw.mods) && hw.mods.includes('siege') && Array.isArray(hw.hosts) && hw.hosts.length === 0, 'welcome.mods lists siege and welcome.hosts is empty (no host seen yet)', { mods: hw.mods, hosts: hw.hosts });
	check(typeof hw.youKey === 'string' && hw.youKey.length > 0 && hw.you >= 1, 'welcome.you is a player id (1 or more) and youKey is set', { you: hw.you, youKey: hw.youKey });
	const OWNER: string = hw.youKey;
	human!.send(state(true, true));
	human!.autoFresh = true;

	// ---- 4. The real ModClient --------------------------------------------------------------------
	console.log('== 4. ModClient: list, hello, snapshot');
	const hostLog: any[] = [];
	const mk = (bid: string, log: any[] = hostLog) => new ModClient({ url: BASE, token: MOD_TOKEN, mod: 'siege', bid, WebSocket: tapped(log) as never, settleMs: 300, log: (l) => note(`modclient: ${l}`) });
	let mc = mk('smoke-host');
	const rows = await mc.listWorlds();
	check(rows.length === 1 && rows[0].uuid === WORLD && rows[0].humans === 1 && rows[0].name === 'Smoke', 'ModClient.listWorlds lists the world with humans: 1', rows);
	let session: ModSession;
	try {
		mc = mk('smoke-host');
		session = await mc.connect(WORLD);
	} catch (e) {
		check(false, 'ModClient.connect joins the world', (e as Error).message);
		throw e;
	}
	const hostWelcome = hostLog.find((m) => m.t === 'welcome');
	check(hostWelcome !== undefined && hostWelcome.you === 0, 'the host welcome has you: 0', hostWelcome?.you);
	check(Array.isArray(hostWelcome?.mods) && hostWelcome.mods.length === 1 && hostWelcome.mods[0] === 'siege', "the host welcome lists mods: ['siege']", hostWelcome?.mods);
	check(hostLog.some((m) => m.t === '<binary>'), 'the snapshot arrives after the welcome');
	check(hostLog.findIndex((m) => m.t === 'welcome') < hostLog.findIndex((m) => m.t === '<binary>'), 'welcome comes before the snapshot');
	check(session.uuid === WORLD, 'the session is the world', session.uuid);
	const players = session.players();
	check(players.length === 1 && players[0].name === 'Noah' && players[0].key === OWNER && players[0].serverId === hw.you, 'the host player table holds the human, with his key', players);
	check(!(hostWelcome?.players ?? []).some((p: any) => p.id === 0), 'the host is in no `players` list');
	const humanSawHost = human!.find((m) => (m.t === 'join' && m.id === 0) || (m.t === 'welcome' && (m.players ?? []).some((p: any) => p.id === 0)));
	check(humanSawHost === null, 'the human never sees the host as a player');
	const humanMods = ((await api(BASE, 'GET', '/worlds', TOKEN)).json as any[]).find((w) => w.uuid === WORLD);
	check(humanMods?.mods?.includes('siege') === true, 'GET /worlds still lists the world (the host is invisible)');

	// The mod-up the human sent before the host connected is not replayed; a state sent now is relayed, with `by`.
	const gotState = new Promise<any>((resolve) => { session.on('state', (rec: any) => resolve(rec)); });
	human!.send(state(true, true));
	const rec = await Promise.race([gotState, sleep(5000).then(() => null)]);
	check(rec !== null && rec.state?.on === true && rec.state?.fresh === true && rec.serverId === hw.you, 'a mod-up state of the human reaches the host as a `state` event (by = his id)', rec);
	const upFrame = hostLog.find((m) => m.t === 'mod-up');
	check(upFrame !== undefined && upFrame.by === hw.you && upFrame.mod === 'siege' && upFrame.kind === 'state', 'the relayed mod-up frame carries `by`', upFrame);
	const crafted = new Promise<any>((resolve) => { session.on('craft', (_r: any, c: any) => resolve(c)); });
	human!.send({ t: 'mod-up', mod: 'siege', kind: 'craft', data: { recipe: 'berry_turret', kind: 'block' } });
	const craft = await Promise.race([crafted, sleep(5000).then(() => null)]);
	check(craft !== null && craft.recipe === 'berry_turret' && craft.kind === 'block', 'a mod-up craft reaches the host as a `craft` event', craft);
	human!.send({ t: 'mod-up', mod: 'siege', kind: 'craft', data: { pad: 'x'.repeat(1200) } });   // over 1 KiB: dropped
	await sleep(200);
	check(!hostLog.some((m) => m.t === 'mod-up' && m.data?.pad !== undefined), 'a mod-up over 1 KiB never reaches the host');

	// ---- 4b. one connection per (world, mod) -------------------------------------------------------
	console.log('== 4b. one host connection per world');
	const otherLog: any[] = [];
	let refused = 0;
	try { await mk('another-host', otherLog).connect(WORLD); } catch (e) { refused = e instanceof ModRefusedError ? e.code : -1; }
	check(refused === 4009, 'a second host with another bid is refused with 4009', refused);
	const takeLog: any[] = [];
	let took: ModSession | null = null;
	const mcTake = mk('smoke-host', takeLog);
	try { took = await mcTake.connect(WORLD); } catch (e) { note(`takeover failed: ${(e as Error).message}`); }
	check(took !== null, 'the same bid takes the connection over');
	await sleep(300);
	check(hostLog.some((m) => m.t === '<close>' && m.code === 4001), 'the old connection of that bid is closed with 4001', hostLog.filter((m) => m.t === '<close>'));
	// From here on `session`/`mc` are the new connection.
	session = took!;
	mc = mcTake;
	const liveLog = takeLog;

	// ---- 5. The edit rule --------------------------------------------------------------------------
	console.log('== 5. the edit rule');
	const CELL = { x: 260, y: 70, z: 260 };
	human!.send(put(CELL.x, CELL.y, CELL.z, 1108, 1));
	const humanEcho = await human!.until((m) => m.t === 'edit' && m.cid === 1);
	check(humanEcho !== null && humanEcho.m.by === hw.you, 'the human places a pack block (1108); his echo is by him', humanEcho?.m);
	await sleep(300);
	check(session.world.getBlock(CELL.x, CELL.y, CELL.z) === 1108, 'the host world shows the human block', session.world.getBlock(CELL.x, CELL.y, CELL.z));
	const mark5 = human!.mark();
	session.world.withKind('mod', () => session.world.setBlock(CELL.x, CELL.y, CELL.z, 1112));
	mc.flushEdits();
	const modEdit = await human!.until((m) => m.t === 'edit' && m.by === 0, 5000, mark5);
	check(modEdit !== null && modEdit.m.ops.length === 1 && modEdit.m.ops[0][3] === 1112, 'a pack-to-pack edit of the host (1108 to 1112) is echoed to the human with by: 0', modEdit?.m);
	await sleep(200);
	check(session.world.getBlock(CELL.x, CELL.y, CELL.z) === 1112, 'the host keeps its own write (its echo is not applied twice or reverted)', session.world.getBlock(CELL.x, CELL.y, CELL.z));
	const before2 = session.world.getBlock(CELL.x + 1, CELL.y, CELL.z);
	const wrong = before2 === 1 ? 2 : 1;
	const mark5b = human!.mark();
	const denyMark = liveLog.length;
	session.world.withKind('mod', () => session.world.setBlock(CELL.x + 1, CELL.y, CELL.z, wrong));
	mc.flushEdits();
	await sleep(600);
	const deny = liveLog.slice(denyMark).find((m) => m.t === 'deny');
	check(deny !== undefined && deny.cells.length === 1 && deny.cells[0][0] === CELL.x + 1, 'a non-pack edit of the host (stone over a free cell) gets a `deny` for that cell', deny);
	check(session.world.getBlock(CELL.x + 1, CELL.y, CELL.z) === before2, 'the denied write is put back in the host world', { was: before2, now: session.world.getBlock(CELL.x + 1, CELL.y, CELL.z) });
	check(human!.find((m) => m.t === 'edit' && m.by === 0, mark5b) === null, 'the human sees nothing of the denied edit');
	// A pack block over air that was never edited is not a pack cell: denied too.
	const denyMark2 = liveLog.length;
	session.world.withKind('mod', () => session.world.setBlock(CELL.x + 3, CELL.y, CELL.z, 1108));
	mc.flushEdits();
	await sleep(600);
	check(liveLog.slice(denyMark2).some((m) => m.t === 'deny'), 'a pack block over a cell that was never a pack block is denied');
	const denyMark3 = liveLog.length;
	session.world.withKind('mod', () => session.world.setBlock(CELL.x, CELL.y, CELL.z, 1009));
	mc.flushEdits();
	await sleep(600);
	check(liveLog.slice(denyMark3).some((m) => m.t === 'deny') && session.world.getBlock(CELL.x, CELL.y, CELL.z) === 1112, 'the treasure id (1009) from the host is denied and the cell is put back');

	// ---- 6. `mod` frames -----------------------------------------------------------------------------
	console.log('== 6. mod frames');
	const m6 = human!.mark();
	mc.mod(1, ev({ c: 'to', text: 'Hello there.', merge: null }), hw.you);
	const toFrame = await human!.until((m) => m.t === 'mod', 5000, m6);
	check(toFrame !== null && toFrame.m.mod === 'siege' && toFrame.m.n === 1 && toFrame.m.to === undefined && JSON.stringify(toFrame.m.ev) === JSON.stringify([['to', 'Hello there.', null]]), 'a `mod` frame with `to` reaches that human, with `to` cut', toFrame?.m);
	const m6b = human!.mark();
	mc.mod(2, ev({ c: 'mc' }, { c: 'mk', key: 'gate', marker: { x: 5, z: 6, label: 'Gate', color: '#ffffff' } }));
	const bcast = await human!.until((m) => m.t === 'mod' && m.n === 2, 5000, m6b);
	check(bcast !== null && bcast.m.ev.length === 2 && bcast.m.ev[0][0] === 'mc' && bcast.m.ev[1][0] === 'mk', 'a `mod` frame without `to` reaches the human, events in order', bcast?.m);
	const m6c = human!.mark();
	mc.mod(3, ev({ c: 'to', text: 'Nobody.', merge: null }), 987);
	await sleep(400);
	check(human!.find((m) => m.t === 'mod', m6c) === null, 'a `mod` frame to a player who is not online is dropped');
	check(human!.find((m) => m.t === 'mod' && m.mod !== 'siege') === null, 'no mod frame names another mod');

	// ---- 7. mod-lose -----------------------------------------------------------------------------------
	console.log('== 7. the treasure falls');
	const T = { x: 300, y: 70, z: 300 };
	human!.send(put(T.x, T.y, T.z, 1009, 2));
	const king = await human!.until((m) => m.t === 'kingdom' && m.kingdom.owner === OWNER);
	check(king !== null && king.m.kingdom.x === T.x, 'the human places a Treasure Block; the server makes his kingdom', king?.m);
	await sleep(300);
	check(session.kingdoms.all().some((k) => k.owner === OWNER && k.x === T.x), 'the host kingdom store learns it from the `kingdom` frame');
	const cells: Array<[number, number, number]> = [];
	for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) cells.push([T.x + dx, T.y, T.z + dz]);
	const m7 = human!.mark();
	const ack = await new Promise<{ ok: boolean; err?: string }>((resolve) => { mc.lose(OWNER, cells, 'It fell.', resolve); setTimeout(() => resolve({ ok: false, err: 'smoke time-out' }), 8000); });
	check(ack.ok === true, 'mod-lose is acked ok:true', ack);
	const gone = await human!.until((m) => m.t === 'kingdom-gone' && m.owner === OWNER, 5000, m7);
	const air = await human!.until((m) => m.t === 'edit' && m.by === 0 && m.ops.some((o: number[]) => o[0] === T.x && o[1] === T.y && o[2] === T.z && o[3] === 0), 5000, m7);
	const lo = await human!.until((m) => m.t === 'mod' && Array.isArray(m.ev) && m.ev.some((e: any) => e[0] === 'lo'), 5000, m7);
	check(gone !== null && air !== null && lo !== null, 'the human sees kingdom-gone, the air edit (by 0) and a `lo` event', { gone: gone?.i, air: air?.i, lo: lo?.i });
	check(gone !== null && air !== null && lo !== null && gone.i < air.i && air.i < lo.i, 'in that order: kingdom-gone, then the edits, then the `mod` frame with `lo`', { gone: gone?.i, air: air?.i, lo: lo?.i });
	check(lo !== null && JSON.stringify(lo.m.ev.find((e: any) => e[0] === 'lo')) === JSON.stringify(['lo', 'It fell.']) && lo.m.to === undefined, '`lo` carries the note, `to` cut', lo?.m);
	const hostSaw = liveLog.filter((m) => m.t === 'edit' && m.by === 0);
	check(hostSaw.some((m) => m.ops.some((o: number[]) => o[3] === 0)), 'the host gets its own air edits back (by 0)');
	await sleep(200);
	check(session.kingdoms.all().every((k) => k.owner !== OWNER), 'the host kingdom store drops the kingdom');
	const noKingdom = await new Promise<{ ok: boolean; err?: string }>((resolve) => { mc.lose(OWNER, cells, undefined, resolve); setTimeout(() => resolve({ ok: false, err: 'smoke time-out' }), 8000); });
	check(noKingdom.ok === false && (noKingdom.err === 'no-kingdom' || noKingdom.err === 'rate'), 'a second mod-lose with no kingdom is refused', noKingdom);
	const strangerAck = await new Promise<{ ok: boolean; err?: string }>((resolve) => { mc.lose('nobody-here', cells, undefined, resolve); setTimeout(() => resolve({ ok: false, err: 'smoke time-out' }), 8000); });
	check(strangerAck.ok === false && strangerAck.err === 'no-owner', 'a mod-lose for an owner who is not online is refused: no-owner', strangerAck);
	// The rate rule: a new treasure falls at once.
	human!.send(put(T.x, T.y + 1, T.z, 1009, 3));
	await human!.until((m) => m.t === 'kingdom' && m.kingdom.owner === OWNER && m.kingdom.y === T.y + 1);
	await sleep(200);
	const again = await new Promise<{ ok: boolean; err?: string }>((resolve) => { mc.lose(OWNER, [[T.x, T.y + 1, T.z]], undefined, resolve); setTimeout(() => resolve({ ok: false, err: 'smoke time-out' }), 8000); });
	check(again.ok === false && again.err === 'rate', 'a second fall within 5 s of the first is refused: rate', again);
	const outside = await new Promise<{ ok: boolean; err?: string }>((resolve) => { mc.lose(OWNER, [[T.x, T.y + 1, T.z], [T.x + 40, T.y, T.z]], undefined, resolve); setTimeout(() => resolve({ ok: false, err: 'smoke time-out' }), 8000); });
	check(outside.ok === false && (outside.err === 'outside' || outside.err === 'rate'), 'a fall with a cell outside the box is refused', outside);
	await sleep(5200);   // the rate window
	const outside2 = await new Promise<{ ok: boolean; err?: string }>((resolve) => { mc.lose(OWNER, [[T.x, T.y + 1, T.z], [T.x + 40, T.y, T.z]], undefined, resolve); setTimeout(() => resolve({ ok: false, err: 'smoke time-out' }), 8000); });
	check(outside2.ok === false && outside2.err === 'outside', 'after the rate window, a cell outside the box is refused: outside', outside2);
	const noTreasure = await new Promise<{ ok: boolean; err?: string }>((resolve) => { mc.lose(OWNER, [[T.x + 1, T.y + 1, T.z]], undefined, resolve); setTimeout(() => resolve({ ok: false, err: 'smoke time-out' }), 8000); });
	check(noTreasure.ok === false && noTreasure.err === 'no-treasure', 'a fall that does not list the treasure cell is refused: no-treasure', noTreasure);

	// ---- 7b. storage ------------------------------------------------------------------------------------
	console.log('== 7b. mod storage');
	const refusals: any[] = [];
	session.on('refused', (scope: string, key: string, err: string) => refusals.push({ scope, key, err }));
	mc.set('', 'ammo', { v: 1, n: 5 });
	mc.set(OWNER, 'director', { v: 1, phase: 'armed' });
	mc.set('nobody-here', 'director', { v: 1 });
	await sleep(1800);   // the flush is within 1 s
	check(refusals.length === 1 && refusals[0].scope === 'nobody-here' && refusals[0].err === 'bad-scope', 'a write to a scope that is no player key is refused: bad-scope (a `refused` event)', refusals);
	session.close();
	await sleep(300);
	const reLog: any[] = [];
	const mc2 = mk('smoke-host', reLog);
	const session2 = await mc2.connect(WORLD);
	const pages = session2.storagePages();
	check(JSON.stringify(pages.get('')?.ammo) === JSON.stringify({ v: 1, n: 5 }) && JSON.stringify(pages.get(OWNER)?.director) === JSON.stringify({ v: 1, phase: 'armed' }), 'after a reconnect the stored pages are in `storagePages()` (world scope and player scope)', [...pages.entries()]);
	check(!pages.has('nobody-here'), 'the refused scope was stored nowhere');
	mc2.set('', 'ammo', null);
	mc = mc2; session = session2;

	// ---- 8. the host leaves; reset; switch off -------------------------------------------------------------
	console.log('== 8. the host leaves, and the switch goes off');
	const m8 = human!.mark();
	session.close();
	const reset = await human!.until((m) => m.t === 'mod-reset' && m.mod === 'siege', 5000, m8);
	check(reset !== null, 'when the host closes its socket the human gets `mod-reset`');

	// ---- 9. the built host ------------------------------------------------------------------------------------
	console.log('== 9. the built host (dist-modhost/modhost.mjs)');
	const out: string[] = [];
	host = startModhost({ bundle: BUNDLE, server: BASE, modToken: MOD_TOKEN, testServer: true });
	host.stdout?.on('data', (d: Buffer) => { out.push(...String(d).split('\n').filter((l) => l !== '')); });
	host.stderr?.on('data', (d: Buffer) => { out.push(...String(d).split('\n').filter((l) => l !== '').map((l) => `[stderr] ${l}`)); });
	let exitCode: number | null = null;
	host.once('exit', (c) => { exitCode = c ?? -1; });
	const waitLog = async (re: RegExp, ms: number): Promise<string | null> => {
		const end = performance.now() + ms;
		for (;;) {
			const hit = out.find((l) => re.test(l));
			if (hit !== undefined) return hit;
			if (performance.now() > end || exitCode !== null) return null;
			await sleep(100);
		}
	};
	const beat = await waitLog(/heartbeat /, 10_000);
	check(beat !== null, 'the host logs a heartbeat at start', out.slice(0, 5));
	// The first heartbeat comes before the first poll (spec 7.7: "The first heartbeat is logged at start"), so its poll status is `pending`; `joined world` is the proof of a good poll.
	check(beat !== null && /poll=(pending|ok)/.test(beat) && /node=v\d+/.test(beat) && /rss=\d+MB/.test(beat), 'the heartbeat names the node version, the poll status and the RSS', beat);
	if (beat !== null) note(beat);
	const joinedLine = await waitLog(/joined world/, 12_000);
	check(joinedLine !== null, 'the host joined the world within 10 s of a poll', out.slice(-6));
	const rosterLine = await waitLog(/roster \+/, 6000);
	check(rosterLine !== null, "the human's `mod-up on` shows as a roster line", out.slice(-6));
	const m9 = human!.mark();
	human!.send(state(true, true));
	const baseline = await human!.until((m) => m.t === 'mod' && Array.isArray(m.ev) && m.ev.some((e: any) => e[0] === 'mc'), 6000, m9);
	check(baseline !== null, 'a fresh `mod-up` gets a baseline (an `mc` event) from the built host', baseline?.m);
	const hw2 = await joinHuman(BASE, WORLD, 'Ben');
	check(hw2 !== null && Array.isArray(hw2.welcome.hosts) && hw2.welcome.hosts.includes('siege'), 'a human who joins now sees the host in welcome.hosts', hw2?.welcome?.hosts);
	hw2?.close();
	// The switch goes off: the host is closed with 4010, the humans hear `mods` and `mod-reset`.
	const m9b = human!.mark();
	const joinsBefore = out.filter((l) => /joined world/.test(l)).length;
	const off = await api(BASE, 'PUT', `/worlds/${WORLD}/mods`, TOKEN, { mods: [] });
	check(off.status === 200 && off.json.mods.length === 0, 'PUT mods [] switches the world off', off);
	const modsFrame = await human!.until((m) => m.t === 'mods' && m.mods.length === 0, 5000, m9b);
	const reset2 = await human!.until((m) => m.t === 'mod-reset', 5000, m9b);
	check(modsFrame !== null && reset2 !== null, 'switching off sends the human `mods: []` and `mod-reset`', { mods: modsFrame?.i, reset: reset2?.i });
	const on2 = await api(BASE, 'PUT', `/worlds/${WORLD}/mods`, TOKEN, { mods: ['siege'] });
	check(on2.status === 200 && on2.json.mods.includes('siege'), 'PUT mods ["siege"] switches it on again', on2);
	const end2 = performance.now() + 15_000;
	while (out.filter((l) => /joined world/.test(l)).length <= joinsBefore && performance.now() < end2 && exitCode === null) await sleep(100);
	const joinCount = out.filter((l) => /joined world/.test(l)).length;
	if (joinCount <= joinsBefore) for (const l of out) note(`host: ${l}`);
	check(joinCount > joinsBefore, 'the built host goes back to the poll after the 4010 and joins again when the world lists the pack', { joinCount, joinsBefore });

	// ---- 10. SIGTERM ----------------------------------------------------------------------------------------------
	console.log('== 10. stop the host by SIGTERM');
	const hostPid = host.pid;
	await stopChild(host, 'SIGTERM');
	check(exitCode === 0, 'SIGTERM stops the built host with exit code 0', { exitCode, hostPid });
	check(!out.some((l) => l.includes(MOD_TOKEN)), 'the host log holds no mod token', out.filter((l) => l.includes(MOD_TOKEN)).slice(0, 2));
	check(!out.some((l) => /token=/.test(l) && !/token=\*\*\*/.test(l)), 'the host log holds no unredacted token= text');
	const noSecret = serverErr.join('').includes(MOD_TOKEN);
	check(!noSecret, 'the server log holds no mod token');
	host = null;

	// ---- 11. a human leaves: 4010 ----------------------------------------------------------------------------------
	console.log('== 11. no human, no host');
	human!.close();
	await sleep(800);
	const empty = await mk('smoke-host-3', []).listWorlds();
	check(empty.length === 0, 'with the human gone the world is no longer listed for the host', empty);
	let code11 = -1;
	try { await mk('smoke-host-3', []).connect(WORLD); } catch (e) { code11 = e instanceof ModRefusedError ? e.code : -2; }
	check(code11 === 4010, 'a connect after the last human left is refused with 4010', code11);

	// ---- 12. four windows, one process ----------------------------------------------------------------------------
	await memoryPhase(BASE, bin);
}

/** Two worlds with two treasures each (four windows), the built host, and the resident memory of that process. */
async function memoryPhase(BASE: string, _bin: string): Promise<void> {
	console.log('== 12. four windows: the resident memory of the built host');
	const worlds: string[] = [];
	for (const [i, seed] of [31, 32].entries()) {
		const w = await api(BASE, 'POST', '/worlds', TOKEN, { name: `Mem${i}`, seed, mustMine: false, gen: NEWEST_GEN_VERSION });
		worlds.push(w.json.uuid);
		const p = await api(BASE, 'PUT', `/worlds/${w.json.uuid}/mods`, TOKEN, { mods: ['siege'] });
		check(p.status === 200, `world ${i + 1}: switch on`);
	}
	const humans: Raw[] = [];
	const spots = [[120, 70, 120], [360, 70, 360]];
	for (const [wi, uuid] of worlds.entries()) {
		for (const [pi, name] of ['Anna', 'Ben'].entries()) {
			const h = await joinHuman(BASE, uuid, `${name}${wi}`);
			if (h === null) { check(false, `${name} joins world ${wi + 1}`); continue; }
			const [x, y, z] = spots[pi];
			h.autoFresh = true;
			h.send({ t: 'pos', x: x + 0.5, y: y + 1, z: z + 0.5, yaw: 0, pitch: 0 });
			h.send(put(x, y, z, 1009, 1));
			humans.push(h);
		}
	}
	check(humans.length === 4, 'four humans joined, one treasure each', humans.length);
	for (const h of humans) {
		const k = await h.until((m) => m.t === 'kingdom', 5000);
		if (k === null) check(false, `${h.label}: kingdom made`);
		h.send(state(true, true));
	}
	const pose = setInterval(() => { for (const [i, h] of humans.entries()) { const [x, y, z] = spots[i % 2]; if (h.ws.readyState === WebSocket.OPEN) h.send({ t: 'pos', x: x + 0.5, y: y + 1, z: z + 0.5, yaw: 0, pitch: 0 }); } }, 200);
	cleanups.push(() => clearInterval(pose));
	const out: string[] = [];
	host = startModhost({ bundle: BUNDLE, server: BASE, modToken: MOD_TOKEN, testServer: true });
	host.stdout?.on('data', (d: Buffer) => { out.push(...String(d).split('\n').filter((l) => l !== '')); });
	host.stderr?.on('data', (d: Buffer) => { out.push(...String(d).split('\n').filter((l) => l !== '').map((l) => `[stderr] ${l}`)); });
	const pid = host.pid!;
	const t0 = performance.now();
	const series: number[] = [];
	let rosters = 0;
	for (;;) {
		await sleep(1000);
		try { series.push(vmRssMb(pid)); } catch { break; }
		rosters = out.filter((l) => /roster \+/.test(l)).length;
		if (performance.now() - t0 > 45_000) break;
	}
	const peak = Math.max(0, ...series);
	const at = (s: number): string => (series[Math.min(series.length - 1, s - 1)] ?? 0).toFixed(0);
	note(`host RSS (MB) at 5/10/20/30/45 s: ${at(5)} / ${at(10)} / ${at(20)} / ${at(30)} / ${at(45)}; peak ${peak.toFixed(0)}; load average ${spawnSync('cat', ['/proc/loadavg']).stdout.toString().split(' ').slice(0, 3).join(' ')}`);
	check(rosters === 4, 'the built host has four roster players in two worlds', { rosters, log: out.filter((l) => /joined|roster/.test(l)).slice(-8) });
	check(out.filter((l) => /joined world/.test(l)).length >= 2, 'the built host joined both worlds');
	check(series.length >= 30 && peak <= RSS_BUDGET_MB, `host RSS with four windows is at most ${RSS_BUDGET_MB} MB`, `${peak.toFixed(0)} MB over ${series.length} samples`);
	check(series.length >= 30 && series.at(-1)! <= series[Math.min(series.length - 1, 19)] * 1.25 + 10, 'the RSS does not keep growing after the windows are built (the last sample is within 25 % of the 20 s sample)', series.map((x) => Math.round(x)));
	const beat = out.filter((l) => /heartbeat /.test(l)).at(-1);
	if (beat !== undefined) note(beat);
	await stopChild(host, 'SIGTERM');
	host = null;
	clearInterval(pose);
	for (const h of humans) h.close();
}

main().then(
	() => finish(),
	(e) => { console.error(e); failures.push(`crashed: ${(e as Error).message}`); finish(); },
);

function finish(): void {
	stopAll();
	try { buildNormalAtlas(); } catch (e) { console.error(`atlas rebuild failed: ${(e as Error).message}`); failures.push('atlas rebuild'); }
	if (failures.length > 0) {
		console.log(`\n${failures.length} FAILED:\n - ${failures.join('\n - ')}`);
		process.exit(1);
	}
	console.log('\nALL PASS');
	process.exit(0);
}
