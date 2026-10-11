// scripts/siege-mp-e2e.ts: the end-to-end test of the multiplayer Treasure Siege (spec C section 13.3, plan C4b). Scenarios M1 to M13.
//
//   npm run build:modhost && MODS_E2E_SCRATCH=<your scratch dir> npm run e2e:siege-mp [-- --only M1,M2]
//
// It starts everything itself, on free ports: OUR OWN mcserver (temp database, player token `e2e`, mod token `e2e-mod`), OUR OWN Vite dev server
// (the site, with the multiplayer address of that server and no cloud address), and the BUILT host `dist-modhost/modhost.mjs`. The host runs with a
// tuning file (fast timers, `--test-server`) except in M12, which runs the default timers. Two or three headless, muted Chromium pages play.
// Each scenario makes its own world through `POST /worlds`. The host is started again when a scenario needs other tuning.
//
// WHAT THE PAGES MEAN. Each page keeps a few oracles, all read from the page itself:
//   - `window.__mc.modLink.state()` (DEV only): `mobs`, `tints`, `hud`, `markers`, `cracks`, `on`, `hostUp`, `lastN`;
//   - `window.__toastLog`: the text of every toast, in order (a toast fades after 6 s, a poll could miss it);
//   - `window.__wire`: a tap on the page's own WebSocket (it counts the frames and the mod events the page RECEIVED, and keeps the markers);
//   - `window.__snd`: every sound the link asked the drawing to play (name and gain); `__soundLog` has the names only, no gain.
//
// TIME. The rules run in the host (Node), so the waves do not depend on the frame rate of a page. A page does: two software-rendered pages give
// about 10 frames a second, and every menu action takes seconds under load. So no step uses a fixed sleep to wait for a result. Each waits with
// `until` for a condition on data (a state, a block, a toast) and has a time-out of its own.
//
// M13 (mutation MC4b-16) guards the craft mark: a defence crafted while the host is down must still arm the siege. It also reads two things no page
// can show: the host's stored director record (a read-only look at the temp database of OUR mcserver, table `mod_store`, scope = the player key)
// and the saved extras of a player (table `players`). The tap also keeps the text of every `to` event a page RECEIVED (`__wire.toasts`).
//
// SAFETY (plan, Global Constraints). Its own mcserver on a free port, a scrubbed environment (no bucket, no live token, no live minimum client),
// every URL through `assertLocalUrl`. Each page aborts any request that is not to localhost: such a request FAILS the run (exit 2). A request to
// another local port is aborted and listed. A port is killed only when this script started it (`fuser -k <port>/tcp`). The host is stopped by
// its handle. It never reads ~/minicraft-mp or a token file. It never touches the live server or noah.leap-forward.ca. Chromium is headless and
// started with --mute-audio. Exit 0 = all pass; 1 = a check failed; 2 = a request left localhost.
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { DatabaseSync } from 'node:sqlite';
import { type ChildProcess } from 'node:child_process';
import { loadavg } from 'node:os';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLIENT_VERSION, PROTO } from '../src/net/protocol';
import { NEWEST_GEN_VERSION } from '../src/engine/world/generation';
import { OWNER_PALETTE } from '../src/mods/palette';
import { SLEEPING_LINE_FRIEND } from '../src/mods/mp-text';
import { firstDefenceText } from '../mods/siege/rules/director';
import { skinColor } from '../src/data/skins.data';
import { assertLocalUrl, buildMcserver, freePort, startMcserver, startModhost, startVite, stopAllPorts, stopChild, waitHttp } from './lib/mp-harness';
import { buildNormalAtlas } from './lib/atlas';

/* eslint-disable @typescript-eslint/no-explicit-any */

const ROOT = new URL('..', import.meta.url).pathname;
const SCRATCH = process.env.MODS_E2E_SCRATCH ?? '';
if (SCRATCH === '') {
	console.error('siege-mp-e2e: set MODS_E2E_SCRATCH to your own scratch directory (mcserver binary, temp database, screenshots); there is no default');
	process.exit(1);
}
mkdirSync(SCRATCH, { recursive: true });

const TOKEN = 'e2e';
const MOD_TOKEN = 'e2e-mod';
const BUNDLE = join(ROOT, 'dist-modhost/modhost.mjs');
const SEED = 2;
const SKIN = 'milo'; // the default skin: both players wear it, so the skin colour cannot tell them apart
const TREASURE = 1009;
const BERRY = 1108; // the base id of the Berry Turret; its facings and empty variants are 1108..1115
const CANVAS = '#app > canvas[data-engine]';
const ORANGE = OWNER_PALETTE[0].hex;
const BLUE = OWNER_PALETTE[1].hex;
const RSS_BUDGET_MB = 250;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const onlyArg = (() => {
	const i = process.argv.indexOf('--only');
	return i >= 0 ? new Set(process.argv[i + 1].split(',').map((s) => s.trim().toUpperCase())) : null;
})();
const want = (id: string): boolean => onlyArg === null || onlyArg.has(id.toUpperCase());

// ---------------------------------------------------------------------------------------------
// Reporting

type Result = { id: string; ok: boolean; seconds: number; notes: string[] };
const results: Result[] = [];
let current: Result | null = null;
const failures: string[] = [];

function check(ok: boolean, what: string, detail?: unknown): boolean {
	const extra = !ok && detail !== undefined ? `   (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : '';
	console.log(`   ${ok ? 'ok  ' : 'FAIL'} ${what}${extra}`);
	if (current) {
		current.notes.push(`${ok ? 'ok' : 'FAIL'} ${what}`);
		if (!ok) current.ok = false;
	}
	if (!ok) failures.push(`${current?.id ?? '-'}: ${what}`);
	return ok;
}
const note = (line: string): void => { console.log(`        ${line}`); };

/** Thrown by `must` when a wait ends: the rest of the scenario cannot run. */
class Abort extends Error {}

/** Waits for `pred` (polled every `step` ms). True when it held in time. Nothing is recorded. */
async function until(pred: () => Promise<boolean> | boolean, ms: number, step = 200): Promise<boolean> {
	const end = Date.now() + ms;
	for (;;) {
		let ok = false;
		try { ok = await pred(); } catch { ok = false; }
		if (ok) return true;
		if (Date.now() > end) return false;
		await sleep(step);
	}
}
/** Like `until`, but a time-out is a FAIL line and stops the scenario. */
async function must(pred: () => Promise<boolean> | boolean, ms: number, what: string, step = 200): Promise<void> {
	if (await until(pred, ms, step)) { check(true, what); return; }
	check(false, `${what} (no result in ${Math.round(ms / 1000)} s)`);
	throw new Abort(what);
}

const SCENARIO_LIMIT_MS = 15 * 60_000;
async function scenario(id: string, title: string, body: () => Promise<void>): Promise<void> {
	if (!want(id)) return;
	console.log(`\n== ${id}: ${title}   [load ${loadavg().map((x) => x.toFixed(1)).join(' ')}]`);
	current = { id, ok: true, seconds: 0, notes: [] };
	const t0 = Date.now();
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([body(), new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error(`the scenario took more than ${SCENARIO_LIMIT_MS / 60_000} minutes`)), SCENARIO_LIMIT_MS); })]);
	} catch (e) {
		if (!(e instanceof Abort)) check(false, `threw: ${(e as Error).stack ?? e}`);
	}
	clearTimeout(timer);
	await closeScenarioPages();
	current.seconds = (Date.now() - t0) / 1000;
	console.log(`${current.ok ? 'PASS' : 'FAIL'} ${id} (${current.seconds.toFixed(1)} s)`);
	results.push(current);
	current = null;
}

// ---------------------------------------------------------------------------------------------
// Servers (ours only)

let server: ChildProcess | null = null;
let host: ChildProcess | null = null;
let hostKey = '';
let SERVER = '';
let SITE = '';
let DB_PATH = ''; // the temp database of OUR mcserver (M13 reads it, read-only)
const serverErr: string[] = [];
type HostLine = { at: number; line: string };
let hostLog: HostLine[] = [];
const t00 = Date.now();

function stopAll(): void {
	try { host?.kill('SIGTERM'); } catch { /* gone */ }
	try { server?.kill('SIGTERM'); } catch { /* gone */ }
	stopAllPorts();
}
process.on('exit', stopAll);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => process.exit(130));

/** The tuning of every scenario that has no reason of its own. Each value lies inside the clamp ranges of mods/siege/tuning.ts. */
function fastTuning(over: { director?: Record<string, unknown>; zombieSpeed?: number; mp?: { blastRadius: number } } = {}): object {
	return {
		v: 1,
		director: {
			armedMs: [20_000, 20_000], idleMs: [40_000, 40_000], warnMs: 8_000, bigTextMs: 3_000, spawnWindowMs: 3_000,
			gateDistance: [35, 38], attackMs: 6_000, pollMs: 500, blastBreaksFromWave: 2, awayReleaseMs: 30_000,
			...over.director,
		},
		ai: { stuckMs: 60_000 },
		mobs: { zombie: { speed: over.zombieSpeed ?? 3 } },
		// Two hits pop a zombie (hp 10), a shot every half second.
		defences: { berry_turret: { damage: 5, rate: 120 } },
		mp: over.mp ?? { blastRadius: 0 },
	};
}

function onHostData(d: Buffer, carry: { s: string }): void {
	carry.s += String(d);
	const parts = carry.s.split('\n');
	carry.s = parts.pop() ?? '';
	for (const line of parts) if (line !== '') hostLog.push({ at: Date.now() - t00, line });
}

/** Starts the host with `tuning` (null: the default timers, no tuning file, no --test-server). */
function hostStart(key: string, tuning: object | null): void {
	let tuningFile: string | undefined;
	if (tuning !== null) {
		tuningFile = join(SCRATCH, `tuning-${key}.json`);
		writeFileSync(tuningFile, JSON.stringify(tuning));
	}
	hostLog = [];
	host = startModhost({ bundle: BUNDLE, server: SERVER, modToken: MOD_TOKEN, ...(tuningFile !== undefined ? { tuningFile, testServer: true } : {}) });
	const c1 = { s: '' }, c2 = { s: '' };
	host.stdout?.on('data', (d: Buffer) => onHostData(d, c1));
	host.stderr?.on('data', (d: Buffer) => onHostData(d, c2));
	const me = host;
	me.once('exit', (code, signal) => { hostLog.push({ at: Date.now() - t00, line: `EXIT code=${code} signal=${signal}` }); });
	hostKey = key;
}
async function hostStop(signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
	const h = host;
	if (h === null) return;
	await stopChild(h, signal);
	host = null;
	hostKey = '';
}
/** Makes sure the host that runs is the one with this tuning. Waits for its first heartbeat line. */
async function ensureHost(key: string, tuning: object | null): Promise<void> {
	if (host !== null && host.exitCode === null && host.signalCode === null && hostKey === key) return;
	await hostStop();
	hostStart(key, tuning);
	await must(() => hostLog.some((l) => /heartbeat /.test(l.line)), 30_000, `the host starts (tuning ${key})`, 100);
}
const hostMark = (): number => hostLog.length;
/** Waits for a host log line that matches `re`, among the lines after `from` (a `hostMark()`). Returns the line. */
async function hostLine(re: RegExp, ms: number, from = 0): Promise<string | null> {
	let found: string | null = null;
	await until(() => {
		for (let i = from; i < hostLog.length; i++) if (re.test(hostLog[i].line)) { found = hostLog[i].line; return true; }
		return false;
	}, ms, 100);
	return found;
}
/** The resident memory of the host, in MB: the larger of its /proc figure and its latest heartbeat. */
function hostRssMb(): number {
	let best = 0;
	if (host?.pid !== undefined) {
		const kb = Number(/VmRSS:\s+(\d+)\s+kB/.exec(readFileSync(`/proc/${host.pid}/status`, 'utf8'))?.[1] ?? NaN);
		if (Number.isFinite(kb)) best = kb / 1024;
	}
	for (let i = hostLog.length - 1; i >= 0; i--) {
		const m = /heartbeat .*rss=(\d+)MB/.exec(hostLog[i].line);
		if (m) { best = Math.max(best, Number(m[1])); break; }
	}
	return best;
}

async function api(method: string, path: string, body?: unknown, token = TOKEN): Promise<{ status: number; json: any }> {
	assertLocalUrl(SERVER);
	const r = await fetch(`${SERVER}${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
	let json: any = null;
	try { json = await r.json(); } catch { /* no body */ }
	return { status: r.status, json };
}
/** A new must-mine world. `siege`: the world switch is set at once. */
async function newWorld(name: string, siege: boolean): Promise<string> {
	const r = await api('POST', '/worlds', { name, seed: SEED, mustMine: true, gen: NEWEST_GEN_VERSION });
	if (r.status >= 300 || typeof r.json?.uuid !== 'string') throw new Error(`POST /worlds failed: ${r.status}`);
	if (siege) {
		const p = await api('PUT', `/worlds/${r.json.uuid}/mods`, { mods: ['siege'] });
		if (p.status !== 200) throw new Error(`PUT mods failed: ${p.status}`);
	}
	return r.json.uuid as string;
}

// ---------------------------------------------------------------------------------------------
// The browsers

let violation: string | null = null;
const foreign: string[] = [];
const pageErrors: string[] = [];
let browser: Browser;
const contexts = new Set<BrowserContext>();

/** The init script of every document: the toast log, the wire tap and the sound spy (installed later, when `__mc` exists). */
const INIT = `(() => {
	window.__name = (f) => f;
	const w = window;
	// Every toast text, in order. A merged toast changes its text in place, so a change counts as a new text.
	w.__toastLog = [];
	const seen = new WeakMap();
	const scan = () => {
		for (const el of document.querySelectorAll('.mp-toast-text')) {
			const t = (el.textContent || '').trim();
			if (t && seen.get(el) !== t) { seen.set(el, t); w.__toastLog.push(t); }
		}
	};
	new MutationObserver(scan).observe(document, { childList: true, subtree: true, characterData: true });
	setInterval(scan, 250);
	// The tap on the page's own socket: what this page RECEIVED.
	w.__wire = { msgs: {}, codes: {}, markers: {}, sounds: [], toasts: [], mod: 0 };
	const Native = w.WebSocket;
	const Tap = function (...a) {
		const ws = new Native(...a);
		ws.addEventListener('message', (e) => {
			if (typeof e.data !== 'string') return;
			let m; try { m = JSON.parse(e.data); } catch { return; }
			w.__wire.msgs[m.t] = (w.__wire.msgs[m.t] || 0) + 1;
			if (m.t === 'welcome') w.__wire.welcome = { mods: m.mods, hosts: m.hosts, you: m.you, research: m.extras && Array.isArray(m.extras.research) ? m.extras.research : null };
			if (m.t !== 'mod' || !Array.isArray(m.ev)) return;
			w.__wire.mod++;
			for (const ev of m.ev) {
				if (!Array.isArray(ev)) continue;
				w.__wire.codes[ev[0]] = (w.__wire.codes[ev[0]] || 0) + 1;
				if (ev[0] === 'mk') { if (ev[2] === null) delete w.__wire.markers[ev[1]]; else w.__wire.markers[ev[1]] = ev[2]; }
				if (ev[0] === 'sd') w.__wire.sounds.push({ name: ev[1], gain: ev[5] });
				if (ev[0] === 'to') w.__wire.toasts.push(ev[1]);
			}
		});
		return ws;
	};
	Tap.prototype = Native.prototype;
	for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) Tap[k] = Native[k];
	w.WebSocket = Tap;
	w.__snd = [];
})();`;

type Player = { page: Page; ctx: BrowserContext; name: string; key: string };
const players: Player[] = [];

function guardRoute(origins: Set<string>) {
	return (route: import('playwright').Route): Promise<void> => {
		const url = new URL(route.request().url());
		if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
			if (origins.has(url.origin)) return route.continue();
			foreign.push(url.href);
			return route.abort(); // another local port is never answered
		}
		violation = url.href;
		console.error(`siege-mp-e2e: ABORT, a page tried to reach ${url.href} (only localhost is allowed)`);
		return route.abort();
	};
}
const IGNORED = [/GL Driver Message/i, /favicon/i, /WebGL/i, /GPU stall/i, /ERR_NETWORK_CHANGED/, /net::ERR_FAILED/];

async function openPage(ctx: BrowserContext, name: string): Promise<Page> {
	const page = await ctx.newPage();
	await page.route('**/*', guardRoute(new Set([new URL(SITE).origin, new URL(SERVER).origin])));
	page.on('pageerror', (e) => { pageErrors.push(`[${name}] ${e.stack ?? e}`); console.log(`        [${name}] pageerror ${e.message}`); });
	page.on('console', (m) => {
		if (m.type() !== 'error') return;
		const t = m.text();
		if (!IGNORED.some((r) => r.test(t))) pageErrors.push(`[${name}] console.error ${t}`);
	});
	await page.addInitScript(INIT);
	return page;
}

/** A browser context and a page for one child. The name and the skin are in the multiplayer record, so the name screen is skipped. */
async function player(name: string, skin: string = SKIN, size = { width: 960, height: 540 }): Promise<Player> {
	const ctx = await browser.newContext({ viewport: size });
	contexts.add(ctx);
	const page = await openPage(ctx, name);
	await page.addInitScript(([n, s]) => { if (!localStorage.getItem('minicraft:v1:mp')) localStorage.setItem('minicraft:v1:mp', JSON.stringify({ name: n, skin: s, worldId: null })); }, [name, skin]);
	const p: Player = { page, ctx, name, key: name.toLowerCase() };
	players.push(p);
	return p;
}
async function closeScenarioPages(): Promise<void> {
	for (const c of [...contexts]) { await c.close().catch(() => undefined); contexts.delete(c); }
	players.length = 0;
}

const mc = <T>(p: Player, fn: (m: any, a: any) => T, arg?: unknown): Promise<T> =>
	p.page.evaluate(`(${fn.toString()})(window.__mc, ${JSON.stringify(arg ?? null)})`) as Promise<T>;

type LinkState = { mobs: number; tints: (string | null)[]; hud: string[]; markers: number; cracks: number; on: boolean; hostUp: boolean | null; lastN: number };
const state = (p: Player): Promise<LinkState> => mc(p, (m) => m.modLink.state());
/** The state, or null when the page has no link or is between documents. */
const stateOrNull = (p: Player): Promise<LinkState | null> => state(p).catch(() => null);
const toasts = (p: Player): Promise<string[]> => p.page.evaluate(() => ((window as any).__toastLog ?? []) as string[]);
const hasToast = async (p: Player, needle: string): Promise<boolean> => (await toasts(p)).some((t) => t.includes(needle));
const waitToast = (p: Player, needle: string, ms = 20_000): Promise<boolean> => until(() => hasToast(p, needle), ms, 250);
const wire = (p: Player): Promise<{ welcome?: { mods?: string[]; hosts?: string[]; you?: number; research?: string[] | null }; toasts: string[]; msgs: Record<string, number>; codes: Record<string, number>; markers: Record<string, [number, number, string, string]>; sounds: Array<{ name: string; gain: number }>; mod: number }> =>
	p.page.evaluate(() => (window as any).__wire);
const snd = (p: Player): Promise<Array<{ name: string; gain: number }>> => p.page.evaluate(() => (window as any).__snd ?? []);
const inv = (p: Player): Promise<Record<string, number>> => mc(p, (m) => ({ ...m.player.inventory }) as Record<string, number>);
const hotbar = (p: Player): Promise<number[]> => mc(p, (m) => [...m.player.hotbar] as number[]);
const blockAt = (p: Player, c: number[]): Promise<number> => p.page.evaluate((c) => (window as any).__mc.world.getBlock(c[0], c[1], c[2]) as number, c);
const hudText = (p: Player): Promise<{ hud: string; big: string }> => p.page.evaluate(() => ({
	hud: (document.getElementById('mod-hud') as HTMLElement | null)?.innerText ?? '',
	big: (document.getElementById('mod-hud-big') as HTMLElement | null)?.innerText ?? '',
}));
/** True while the world lists a kingdom of this player (a treasure block is a kingdom in multiplayer; `player.treasure` is for solo). */
const ownsTreasure = (p: Player): Promise<boolean> => mc(p, (m, key) => m.mp.kingdoms.all().some((k: any) => k.owner === key), p.key);
const shot = async (p: Player, file: string): Promise<void> => { await p.page.screenshot({ path: join(SCRATCH, `${file}.png`) }).catch(() => undefined); };

/** Home, Multiplayer, the world, Play. Waits until the world has streamed in and the link answers (when the world lists the pack). */
async function joinWorld(p: Player, world: string, streamed = true): Promise<void> {
	const page = p.page;
	await page.goto(`${SITE}/`);
	await page.click('#home-multi');
	await page.waitForSelector(`#mp-worlds .world-row[data-id="${world}"]`, { timeout: 60_000 });
	await page.click(`#mp-worlds .world-row[data-id="${world}"]`);
	await page.click('#mp-play');
	await page.waitForFunction(() => (window as any).__mc?.mp != null, null, { timeout: 120_000 });
	if (streamed) await page.waitForFunction(() => (window as any).__mc.loop.stats.streamQueue === 0, null, { timeout: 120_000 });
	// The sound spy: the link calls `drawing.ports.sound.play(pack, name, at, gain)` at the time of each `sd` event.
	await page.evaluate(() => {
		const w = window as any;
		const ports = w.__mc.modDrawing.ports;
		const orig = ports.sound.play;
		ports.sound.play = (...a: any[]) => { w.__snd.push({ name: a[1], gain: a[3] }); return orig(...a); };
	});
}

async function loadBlocks(p: Player): Promise<void> {
	await p.page.evaluate(async () => {
		const w = window as any;
		if (w.__blocks) return;
		const u = '/src/data/blocks.data.ts';
		w.__blocks = await import(/* @vite-ignore */ u);
	});
}

/** Pointer lock on the game canvas: a right click needs it; a lost lock opens the Esc menu 150 ms later. */
async function lock(p: Player): Promise<boolean> {
	const page = p.page;
	const locked = () => page.evaluate((sel) => document.pointerLockElement === document.querySelector(sel), CANVAS);
	if (await locked()) return true;
	await sleep(300);
	if (await page.locator('#pause-resume').isVisible()) await page.click('#pause-resume');
	else await page.locator(CANVAS).click();
	return page.waitForFunction((sel) => document.pointerLockElement === document.querySelector(sel), CANVAS, { timeout: 8_000 }).then(() => true, () => false);
}

/** Opens the Esc menu on its root page. Under load the menu needs seconds to show, so it waits and tries again. */
async function escRoot(p: Player): Promise<void> {
	await p.page.bringToFront();
	for (let i = 0; i < 5; i++) {
		if (await p.page.locator('#pause-root').isVisible()) return;
		const locked = await p.page.evaluate(() => !!document.pointerLockElement);
		if (locked) await p.page.evaluate(() => document.exitPointerLock());
		else await p.page.keyboard.press('Escape');
		await p.page.waitForFunction(() => !document.querySelector('#pause-root')?.classList.contains('hidden'), null, { timeout: 8_000 }).catch(() => undefined);
		if (await p.page.locator('#pause-root').isVisible()) return;
		await lock(p);
	}
	throw new Error(`${p.name}: the Esc menu did not open`);
}
async function closeEsc(p: Player): Promise<void> {
	if (await p.page.locator('#mods-panel').count() > 0 && await p.page.locator('#pause-back').isVisible()) await p.page.click('#pause-back');
	if (await p.page.locator('#pause-resume').isVisible()) await p.page.click('#pause-resume');
	await until(async () => !(await p.page.locator('#pause-root').isVisible()), 10_000, 200);
}
async function openEscPanel(p: Player): Promise<void> {
	await escRoot(p);
	await p.page.waitForSelector('#pause-mods', { timeout: 30_000 });
	await p.page.click('#pause-mods');
	await p.page.waitForSelector('#mods-panel', { timeout: 30_000 });
}
/** The player switch, by the real Esc panel. */
async function switchSiege(p: Player, on: boolean): Promise<void> {
	await openEscPanel(p);
	const cur = await p.page.locator('#mods-switch-siege').getAttribute('data-state');
	if ((cur === 'on') !== on) await p.page.click('#mods-switch-siege');
	await p.page.waitForSelector(`#mods-switch-siege[data-state="${on ? 'on' : 'off'}"]`, { timeout: 30_000 });
	await closeEsc(p);
}

type Spot = { cell: number[] };
/** Flies the player 4 blocks above the ground of a column (`abs`, or dx, dz from where it is), looking straight down. Returns the ground cell. */
async function hoverAbove(p: Player, dx: number, dz: number, abs?: { x: number; z: number }): Promise<Spot> {
	await loadBlocks(p);
	return p.page.evaluate(([dx, dz, abs]) => {
		const w = window as any;
		const { world, player, cam } = w.__mc;
		const B = w.__blocks;
		const x = abs ? abs.x : Math.floor(player.position[0]) + dx;
		const z = abs ? abs.z : Math.floor(player.position[2]) + dz;
		let y = world.height - 2;
		while (y > 1 && !(B.isSolid(world.getBlock(x, y, z)) && !B.isLiquid(world.getBlock(x, y, z)))) y--;
		player.flying = true;
		player.vy = 0;
		player.position = [x + 0.5, y + 4, z + 0.5];
		cam.yaw = 0;
		cam.pitch = -Math.PI / 2 + 0.01;
		return { cell: [x, y, z] };
	}, [dx, dz, abs ?? null] as const);
}
/** Playwright's synthetic mouse events carry a bogus movement while the pointer is locked: look straight down again. */
async function lookDown(p: Player): Promise<void> {
	await mc(p, (m) => { m.cam.yaw = 0; m.cam.pitch = -Math.PI / 2 + 0.01; });
}
const rightClick = async (p: Player): Promise<void> => { await p.page.mouse.down({ button: 'right' }); await p.page.mouse.up({ button: 'right' }); };
const waitBlock = (p: Player, c: number[], pred: string, ms = 15_000): Promise<boolean> =>
	p.page.waitForFunction(([x, y, z, pred]) => {
		const id = (window as any).__mc.world.getBlock(x, y, z);
		return (new Function('id', `return ${pred}`) as (id: number) => boolean)(id);
	}, [c[0], c[1], c[2], pred] as const, { timeout: ms }).then(() => true, () => false);
async function select(p: Player, id: number): Promise<boolean> {
	return p.page.evaluate((id) => {
		const m = (window as any).__mc;
		const s = m.player.hotbar.indexOf(id);
		if (s < 0) return false;
		m.player.selected = s;
		m.syncHotbar();
		return true;
	}, id);
}

/**
 * Puts a block down with a real right click from above, on the ground of column `at` (or under the player). Returns the placed cell, or [] when
 * it did not appear. The caller names `ids` for a turret (its facing variants).
 */
async function placeAt(p: Player, blockId: number, pred: string, at?: { x: number; z: number }): Promise<number[]> {
	await lock(p);
	const spot = await hoverAbove(p, 0, 0, at);
	await sleep(300); // the chunk under the player must be built before a click can land on it
	const cell = [spot.cell[0], spot.cell[1] + 1, spot.cell[2]];
	if (!(await select(p, blockId))) return [];
	await rightClick(p);
	const ok = await waitBlock(p, cell, pred, 15_000);
	await lookDown(p);
	return ok ? cell : [];
}
async function placeTreasure(p: Player, at?: { x: number; z: number }): Promise<number[]> {
	await mc(p, (m) => { if (!m.player.hotbar.includes(1009)) { m.player.hotbar = [...m.player.hotbar.slice(0, 8), 1009]; m.syncHotbar(); } });
	return placeAt(p, TREASURE, `id === ${TREASURE}`, at);
}
const placeTurret = (p: Player, at: { x: number; z: number }): Promise<number[]> => placeAt(p, BERRY, 'id >= 1108 && id <= 1115', at);

async function openCraft(p: Player): Promise<void> {
	await p.page.keyboard.press('KeyI');
	await p.page.click('.inventory-tab[data-tab="craft"]', { timeout: 30_000 });
}
async function closeCraft(p: Player): Promise<void> {
	await p.page.keyboard.press('Escape');
	await p.page.waitForFunction(() => { const t = document.querySelector('.inventory-tab[data-tab="craft"]') as HTMLElement | null; return t === null || t.offsetParent === null; }, null, { timeout: 15_000 }).catch(() => undefined);
}
/** Ores into the bag (mining them is not what this test is about), then the Shooters research by a real click. */
async function research(p: Player): Promise<void> {
	await mc(p, (m) => { m.player.inventory = { ...m.player.inventory, stone: 60, iron_ore: 30, moss_block: 20 }; });
	await openCraft(p);
	await p.page.click('.craft-tab[data-craft-tab="siege:research"]', { timeout: 30_000 });
	await p.page.click('.craft-card[data-output="research:siege_shooters"] .craft-button', { timeout: 30_000 });
	await closeCraft(p);
	await lock(p);
}
/** `n` Berry Turrets by real clicks. The first craft of a defence arms the siege of a player who has a treasure. */
async function craftTurrets(p: Player, n: number): Promise<void> {
	const had = (await inv(p)).berry_turret ?? 0;
	await openCraft(p);
	await p.page.click('.craft-tab[data-craft-tab="siege:defence"]', { timeout: 30_000 });
	for (let i = 0; i < n; i++) {
		await p.page.click('.craft-card[data-output="block:berry_turret"] .craft-button', { timeout: 30_000 });
		await until(async () => ((await inv(p)).berry_turret ?? 0) >= had + i + 1, 10_000, 100);
	}
	await closeCraft(p);
	await lock(p);
}
const researchAndCraft = async (p: Player, n = 1): Promise<void> => { await research(p); await craftTurrets(p, n); };

/** Puts the player at a point above the world, looking at another: the way to frame a screenshot. */
async function frame(p: Player, from: [number, number, number], to: [number, number, number]): Promise<void> {
	await mc(p, (m, a) => {
		const [f, t] = a as [number[], number[]];
		m.player.flying = true; m.player.vy = 0; m.player.position = [f[0], f[1], f[2]];
		const dx = t[0] - f[0], dy = t[1] - (f[1] + 1.6), dz = t[2] - f[2];
		m.cam.yaw = Math.atan2(-dx, -dz);
		m.cam.pitch = Math.atan2(dy, Math.hypot(dx, dz));
	}, [from, to]);
}

// ---------------------------------------------------------------------------------------------
// Scenarios

/** M1. A world with the switch OFF costs nothing. */
async function m1(): Promise<void> {
	await ensureHost('fast', fastTuning());
	const world = await newWorld('M1 off', false);
	const rows = ((await api('GET', '/worlds')).json as any[]);
	const row = rows.find((w) => w.uuid === world);
	check(Array.isArray(row?.mods) && row.mods.length === 0, 'GET /worlds lists mods: [] for the new world', row);
	const a = await player('Noah');
	await joinWorld(a, world);
	const welcome = (await wire(a)).welcome ?? {};
	check(Array.isArray(welcome.mods) && welcome.mods.length === 0 && Array.isArray(welcome.hosts) && welcome.hosts.length === 0, 'welcome holds mods: [] and hosts: [] and nothing more of the siege', welcome);
	check((await mc(a, (m) => m.modLink.state())) === null, 'no MpModLink object exists (modLink.state() is null)');
	await escRoot(a);
	const ids = await a.page.locator('#pause-root button').evaluateAll((els) => els.map((e) => e.id));
	check(!ids.includes('pause-mods'), `the Esc menu has no Treasure Siege entry (${ids.join(', ')})`);
	await closeEsc(a);
	// The host polls every 3 s: a world with the switch off is never listed, so it never joins. Two polls make sure.
	await sleep(7_000);
	const polled = await api('GET', '/mod/worlds?mod=siege', undefined, MOD_TOKEN);
	check(polled.status === 200 && Array.isArray(polled.json) && !polled.json.some((w: any) => w.uuid === world), 'GET /mod/worlds does not list the world', polled.json);
	check(!hostLog.some((l) => /joined world "M1 off"/.test(l.line)), 'the host never joined the world');
	const w = await wire(a);
	check(w.mod === 0 && !('mod-host' in w.msgs) && !('mod-reset' in w.msgs) && !('mods' in w.msgs && (w.msgs.mods ?? 0) > 0), 'the page received no mod, mods, mod-host or mod-reset frame', w.msgs);
	check(pageErrors.length === 0, `no page error (${pageErrors.length})`);
}

/** M2. Two players; A has a treasure and a turret, B places nothing. */
async function m2(): Promise<void> {
	await ensureHost('fast', fastTuning());
	const world = await newWorld('M2 two players', true);
	const a = await player('Noah');
	const b = await player('Ben');
	await joinWorld(a, world);
	await joinWorld(b, world);
	const mark = hostMark();
	await switchSiege(a, true);
	await must(async () => (await hostLine(/roster \+noah/, 100, mark)) !== null, 60_000, 'the host has A on its roster (A is first, so A gets Orange)');
	await switchSiege(b, true);
	await must(async () => (await hostLine(/roster \+ben/, 100, mark)) !== null, 60_000, 'the host has B on its roster');
	await must(async () => (await state(a)).hostUp === true, 30_000, 'the host is up for A');

	const T = await placeTreasure(a);
	if (!check(T.length === 3, `A puts the treasure down at ${T.join(',')}`)) throw new Abort('treasure');
	await researchAndCraft(a, 1);
	const turret = await placeTurret(a, { x: T[0] + 2, z: T[2] });
	check(turret.length === 3, `A puts a Berry Turret down at ${turret.join(',')}`);
	await frame(a, [T[0] - 5.5, T[1] + 4, T[2] + 0.5], [T[0] + 0.5, T[1], T[2] + 0.5]);
	await frame(b, [T[0] + 7.5, T[1] + 4, T[2] + 0.5], [T[0] + 0.5, T[1], T[2] + 0.5]);

	// The wave. Poll both pages until A's mobs are dead; remember what each page showed.
	let aHud = false, bHudRows = 0, sameSeen = false, bBoneEver = 0, mobsSeen = false;
	const tintsA = new Set<string | null>(), tintsB = new Set<string | null>();
	let shotTaken = false;
	const end = Date.now() + 150_000;
	let done = false;
	while (!done && Date.now() < end) {
		const [sa, sb] = [await state(a), await state(b)];
		if (sa.hud.some((r) => r === 'wave')) aHud = true;
		bHudRows = Math.max(bHudRows, sb.hud.length);
		if (sa.mobs > 0 && sb.mobs > 0) {
			mobsSeen = true;
			sa.tints.forEach((t) => tintsA.add(t));
			sb.tints.forEach((t) => tintsB.add(t));
			if (sa.mobs === sb.mobs) sameSeen = true;
			if (!shotTaken) { shotTaken = true; await shot(a, 'm2-a-mobs'); await shot(b, 'm2-b-mobs'); }
		}
		bBoneEver = Math.max(bBoneEver, (await inv(b)).bone ?? 0);
		if (mobsSeen && ((await inv(a)).bone ?? 0) > 0) done = true;
		await sleep(150);
	}
	check(mobsSeen, 'both pages draw A\'s mobs');
	check(sameSeen, 'at some moment both pages draw the same number of mobs');
	check(tintsA.size === 1 && tintsA.has(ORANGE) && tintsB.size === 1 && tintsB.has(ORANGE), `A's mobs wear A's palette colour ${ORANGE} on both pages`, { a: [...tintsA], b: [...tintsB] });
	check(skinColor(SKIN).toLowerCase() !== ORANGE && !tintsB.has(skinColor(SKIN).toLowerCase()), `the mob colour differs from B's skin colour ${skinColor(SKIN)}`);
	check(aHud, "A's HUD shows the wave row");
	check(bHudRows === 0, "B's HUD never holds a row", bHudRows);
	check(done && ((await inv(a)).bone ?? 0) > 0, 'a mob dies and A gets the bone');
	check(bBoneEver === 0, 'B gets no drop');
	await must(() => hasToast(a, 'Bone'), 10_000, 'A sees the drop toast');
	check(!(await hasToast(b, 'Bone')), 'B sees no drop toast');
	const rss = hostRssMb();
	check(rss > 0 && rss < RSS_BUDGET_MB, `host RSS ${rss.toFixed(0)} MB is under ${RSS_BUDGET_MB} MB`);
	check(pageErrors.length === 0, `no page error (${pageErrors.length})`);
}

/** M7. A client of build 3 is refused in a world with the siege on, and admitted when the switch goes off. */
async function m7(): Promise<void> {
	const world = await newWorld('M7 old client', true);
	const hello = (ver: number) => ({ t: 'hello', world, name: 'Old', skin: SKIN, bid: `old-${Math.random().toString(36).slice(2, 8)}`, proto: PROTO, gen: NEWEST_GEN_VERSION, resume: false, ver });
	const tryHello = async (ver: number): Promise<{ closeCode: number | null; error: any; welcome: boolean }> => {
		const url = `${SERVER.replace(/^http/, 'ws')}/ws?token=${TOKEN}`;
		assertLocalUrl(url);
		return new Promise((resolve) => {
			const ws = new WebSocket(url);
			const out = { closeCode: null as number | null, error: null as any, welcome: false };
			let finished = false;
			const finish = (): void => { if (!finished) { finished = true; clearInterval(ping); try { ws.close(1000); } catch { /* closed */ } resolve(out); } };
			const ping = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send('{"t":"ping"}'); }, 2000);
			ws.addEventListener('open', () => ws.send(JSON.stringify(hello(ver))));
			ws.addEventListener('message', (e: MessageEvent) => {
				if (typeof e.data !== 'string') return;
				const m = JSON.parse(e.data);
				if (m.t === 'error') out.error = m;
				if (m.t === 'welcome') { out.welcome = true; setTimeout(finish, 300); }
			});
			ws.addEventListener('close', (e: CloseEvent) => { out.closeCode = e.code; finish(); });
			setTimeout(finish, 15_000);
		});
	};
	const old = await tryHello(3);
	check(old.closeCode === 4004 && old.error?.min === 4 && !old.welcome, 'a hello with ver 3 is refused: close 4004 and error.min 4 (siege world)', old);
	const cur = await tryHello(CLIENT_VERSION);
	check(cur.welcome, `a hello with ver ${CLIENT_VERSION} is admitted`, cur);
	const off = await api('PUT', `/worlds/${world}/mods`, { mods: [] });
	check(off.status === 200, 'the world switch goes off', off);
	const again = await tryHello(3);
	check(again.welcome && again.closeCode !== 4004, 'after the switch goes off the ver 3 client is admitted', again);
}

/** The first gate marker a page received, or null. A marker is `[x, z, label, color]`. */
async function gateOf(p: Player): Promise<{ x: number; z: number } | null> {
	const w = await wire(p);
	for (const m of Object.values(w.markers)) if (m[2] === 'Gate') return { x: m[0], z: m[1] };
	return null;
}
/** The drawn mobs: their positions, rounded (a debug view). */
const mobPositions = (p: Player): Promise<number[][]> => mc(p, (m) => m.renderer.scene.children.filter((c: any) => String(c.name).startsWith('mob-siege:')).map((c: any) => [Math.round(c.position.x), Math.round(c.position.y), Math.round(c.position.z)]));
const FIGHT_SOUNDS = new Set(['shot', 'mob_hit', 'mob_pop']);
const HORN = 'siege_horn';

/** Waits until the chunk of a column is built on this page. */
const chunkLoaded = (p: Player, x: number, z: number): Promise<boolean> =>
	p.page.evaluate(([x, z]) => (window as any).__mc.world.getChunk(Math.floor(x / 16), Math.floor(z / 16)) !== undefined, [x, z]);

/** The top block of a column is solid ground and not a liquid. */
async function isLand(p: Player, x: number, z: number): Promise<boolean> {
	await loadBlocks(p);
	return p.page.evaluate(([x, z]) => {
		const w = window as any;
		const { world } = w.__mc;
		const B = w.__blocks;
		let y = world.height - 2;
		while (y > 1 && world.getBlock(x, y, z) === 0) y--;
		const id = world.getBlock(x, y, z);
		return B.isSolid(id) && !B.isLiquid(id) && world.getBlock(x, y + 1, z) === 0 && world.getBlock(x, y + 2, z) === 0;
	}, [x, z]);
}


/**
 * Puts a player's treasure down near (x, z), trying `along` offsets of the other coordinate (`axis`) until one works. The player flies there and
 * waits for the terrain. A reason for each failed try is printed. Returns the treasure cell, or [] when every try failed.
 */
async function treasureNear(p: Player, x: number, z: number, axis: 'x' | 'z', offsets = [0, 4, -4, 8, -8, 12, -12]): Promise<number[]> {
	for (const off of offsets) {
		const at = axis === 'z' ? { x, z: z + off } : { x: x + off, z };
		await mc(p, (m, q) => { m.player.flying = true; m.player.vy = 0; m.player.position = [q.x + 0.5, 140, q.z + 0.5]; }, at);
		if (!(await until(() => chunkLoaded(p, at.x, at.z), 40_000, 250))) { note(`${p.name}'s treasure: the chunk at ${at.x},${at.z} is not built after 40 s`); continue; }
		await until(async () => (await mc(p, (m) => m.loop.stats.streamQueue as number)) === 0, 60_000, 250); // the terrain round the new spot is in
		if (!(await isLand(p, at.x, at.z))) { note(`${p.name}'s treasure: ${at.x},${at.z} is not land`); continue; }
		const cell = await placeTreasure(p, at);
		if (cell.length === 3 && await until(() => ownsTreasure(p), 10_000, 250)) return cell;
		note(`${p.name}'s treasure: no kingdom at ${at.x},${at.z} (cell ${cell.join(',')}, toasts ${(await toasts(p)).slice(-2).join(' | ')})`);
		// The click may have worked and the answer be late: wait a moment before the treasure is tried elsewhere.
		if (await until(() => ownsTreasure(p), 5_000, 250)) return cell.length === 3 ? cell : [];
	}
	return [];
}

/** M2b. A friend's turret hurts A's mobs. The drop goes to A. The sounds: gain 1 for A, 0.5 for B; the horn for A only. */
async function m2b(): Promise<void> {
	// A long warning gives B time to put a treasure and turrets on the path once the gate is known.
	await ensureHost('warn80', fastTuning({ director: { warnMs: 80_000 }, zombieSpeed: 2 }));
	const world = await newWorld('M2b friend turret', true);
	const a = await player('Noah');
	const b = await player('Ben');
	await joinWorld(a, world);
	await joinWorld(b, world);
	const mark = hostMark();
	await switchSiege(a, true);
	await must(async () => (await hostLine(/roster \+noah/, 100, mark)) !== null, 60_000, 'the host has A on its roster');
	await switchSiege(b, true);
	await must(async () => (await hostLine(/roster \+ben/, 100, mark)) !== null, 60_000, 'the host has B on its roster');
	await must(async () => (await state(a)).hostUp === true, 30_000, 'the host is up');

	// B researches and crafts two turrets first. With no treasure yet his own siege does not arm.
	await researchAndCraft(b, 2);
	check(((await inv(b)).berry_turret ?? 0) === 2, 'B holds two Berry Turrets and no treasure is down yet');
	// A puts the treasure down and crafts a turret, but does not put it down: nothing of A's defends A.
	const T = await placeTreasure(a);
	if (!check(T.length === 3, `A puts the treasure down at ${T.join(',')}`)) throw new Abort('treasure');
	await researchAndCraft(a, 1);
	check(((await inv(a)).berry_turret ?? 0) === 1, 'A keeps the turret in the bag: no defence of A stands');
	await frame(a, [T[0] - 5.5, T[1] + 4, T[2] + 0.5], [T[0] + 0.5, T[1], T[2] + 0.5]);

	await must(async () => (await snd(a)).some((s) => s.name === HORN), 120_000, "A hears the horn (A's warning starts)");
	await sleep(1500);
	check(!(await snd(b)).some((s) => s.name === HORN), "the horn is for A alone: B has heard no horn");
	await must(async () => (await gateOf(b)) !== null, 30_000, "B's page has the gate marker");
	const G = (await gateOf(b))!;
	note(`treasure ${T[0]},${T[2]}  gate ${G.x.toFixed(0)},${G.z.toFixed(0)}`);

	// The geometry. Q is on the line from the treasure to the gate, 17 blocks from the treasure (outside A's box, which reaches 15).
	// P (B's treasure) is 31 blocks from A's treasure along the longer axis: the two boxes touch and do not overlap; Q is 14 from P.
	const dx = G.x - (T[0] + 0.5), dz = G.z - (T[2] + 0.5);
	const alongX = Math.abs(dx) >= Math.abs(dz);
	const dom = alongX ? dx : dz, oth = alongX ? dz : dx;
	const s = Math.sign(dom) || 1;
	const q = { d: T[alongX ? 0 : 2] + s * 17, o: Math.round(T[alongX ? 2 : 0] + oth * (17 / Math.abs(dom))) };
	const at = (d: number, o: number) => (alongX ? { x: d, z: o } : { x: o, z: d });
	const Q = at(q.d, q.o);
	// B's treasure: P stays 31 along, and within 12 of Q's other coordinate.
	const P = await treasureNear(b, at(T[alongX ? 0 : 2] + s * 31, q.o).x, at(T[alongX ? 0 : 2] + s * 31, q.o).z, alongX ? 'z' : 'x');
	if (!check(P.length === 3, `B puts his treasure down at ${P.join(',')}, 31 blocks from A's`)) throw new Abort('B treasure');
	const t1 = await placeTurret(b, Q);
	const t2 = await placeTurret(b, at(q.d, q.o + 3));
	check(t1.length === 3 && t2.length === 3, `B puts two Berry Turrets down at ${t1.join(',')} and ${t2.join(',')}, on A's path and inside B's box`);
	// Where B stands now is far from his own treasure: no matter. B looks at the path.
	await frame(b, [Q.x + 0.5, T[1] + 6, Q.z + 0.5 + (alongX ? 6 : 0)], [T[0] + 0.5, T[1], T[2] + 0.5]);

	// The wave: A has no defence, so a kill is B's turret.
	await must(async () => (await state(a)).mobs > 0 && (await state(b)).mobs > 0, 120_000, "both pages draw A's mobs");
	let bone = false, fell = false, blueAt = 0, lastKey = '', lastPos = 0;
	const t0 = Date.now();
	while (Date.now() - t0 < 120_000 && !bone && !fell) {
		bone = ((await inv(a)).bone ?? 0) > 0;
		fell = await hasToast(a, 'treasure fell');
		const sb2 = await state(b);
		if (blueAt === 0 && sb2.tints.includes(BLUE)) blueAt = Date.now(); // B's own gate beam (a mob model, drawn in B's colour): B's own warning has started
		const key = `${(await state(a)).mobs}/${sb2.mobs} ${[...new Set(sb2.tints)].join(',')} boneA=${(await inv(a)).bone ?? 0}`;
		if (key !== lastKey) { lastKey = key; note(`+${((Date.now() - t0) / 1000).toFixed(0)} s  mobs A/B ${key}`); }
		if (Date.now() - lastPos > 4000) { lastPos = Date.now(); note(`+${((Date.now() - t0) / 1000).toFixed(0)} s  mobs at ${JSON.stringify(await mobPositions(a))}`); }
		await sleep(200);
	}
	const killAt = Date.now();
	note(`first kill after ${((killAt - t0) / 1000).toFixed(0)} s of waiting; B's gate beam appeared ${blueAt === 0 ? 'never' : `${((killAt - blueAt) / 1000).toFixed(0)} s before it`}`);
	check(bone && !fell, "B's turret kills A's mob: A gets the bone and A's treasure does not fall", { bone, fell });
	// B's own warning lasts 80 s from his gate beam. Until it ends B's director has spawned no mob, so the kill is a mob of A.
	check(blueAt === 0 || killAt - blueAt < 75_000, "the kill came before B's own wave could spawn (the mob is A's)");
	await sleep(1500);
	check(((await inv(b)).bone ?? 0) === 0, 'B gets no drop');
	check(!(await hasToast(b, 'Bone')), 'B sees no drop toast');
	const sa = (await snd(a)).filter((x) => FIGHT_SOUNDS.has(x.name)), sb = (await snd(b)).filter((x) => FIGHT_SOUNDS.has(x.name));
	check(sa.length > 0 && sa.every((x) => x.gain === 1), `A's fight sounds all have gain 1 (${sa.length} sounds)`, sa.map((x) => `${x.name}:${x.gain}`));
	check(sb.length > 0 && sb.every((x) => x.gain === 0.5), `B's fight sounds all have gain 0.5 (${sb.length} sounds)`, sb.map((x) => `${x.name}:${x.gain}`));
	check((await snd(a)).filter((x) => x.name === HORN).length >= 1 && (await snd(b)).filter((x) => x.name === HORN).length <= 1, 'A heard the horn of A\'s wave');
	check(pageErrors.length === 0, `no page error (${pageErrors.length})`);
}

/** The cell and the old block id of a flat 'floor' of the treasure: used to see what a fall removed. */
const snapshot = (p: Player, c: number[], rx: number, ry0: number, ry1: number, rz: number): Promise<number[]> =>
	p.page.evaluate(([cx, cy, cz, rx, ry0, ry1, rz]) => {
		const { world } = (window as any).__mc;
		const out: number[] = [];
		for (let x = cx - rx; x <= cx + rx; x++) for (let y = cy - ry0; y <= cy + ry1; y++) for (let z = cz - rz; z <= cz + rz; z++) out.push(world.getBlock(x, y, z));
		return out;
	}, [c[0], c[1], c[2], rx, ry0, ry1, rz] as const);

/** The player's own raw edits: the same path as digging and building by hand (the page sends them as `edit` frames). */
async function setBlocks(p: Player, ops: Array<[number, number, number, number]>): Promise<void> {
	await p.page.evaluate((ops) => {
		const { world, loop } = (window as any).__mc;
		for (const [x, y, z, id] of ops) { world.setBlock(x, y, z, id); loop.markChunkDirtyAround(x, z); loop.applyLightUpdate(x, y, z); }
	}, ops);
}

/** M3. A soft fall: nothing of A defends the treasure. */
async function m3(): Promise<void> {
	await ensureHost('fast', fastTuning());
	const world = await newWorld('M3 soft fall', true);
	const a = await player('Noah');
	const b = await player('Ben');
	await joinWorld(a, world);
	await joinWorld(b, world);
	const mark = hostMark();
	await switchSiege(a, true);
	await must(async () => (await hostLine(/roster \+noah/, 100, mark)) !== null, 60_000, 'the host has A on its roster');
	await switchSiege(b, true);
	await must(async () => (await hostLine(/roster \+ben/, 100, mark)) !== null, 60_000, 'the host has B on its roster');
	await must(async () => (await state(a)).hostUp === true, 30_000, 'the host is up');
	const T = await placeTreasure(a);
	if (!check(T.length === 3, `A puts the treasure down at ${T.join(',')}`)) throw new Abort('treasure');
	await researchAndCraft(a, 1);
	check(((await inv(a)).berry_turret ?? 0) === 1, 'A keeps the turret in the bag: no defence stands');
	await frame(a, [T[0] - 5.5, T[1] + 4, T[2] + 0.5], [T[0] + 0.5, T[1], T[2] + 0.5]);
	await frame(b, [T[0] + 7.5, T[1] + 4, T[2] + 0.5], [T[0] + 0.5, T[1], T[2] + 0.5]);
	check((await mc(b, (m) => m.mp.kingdoms.all().length as number)) === 1, "B's page knows A's kingdom");

	await must(() => hasToast(a, 'treasure fell'), 200_000, "A's treasure falls");
	await must(async () => (await blockAt(a, T)) === 0 && (await blockAt(b, T)) === 0, 20_000, 'the treasure cell is empty on both pages');
	await shot(b, 'm3-b-fall');
	await shot(a, 'm3-a-fall');
	const bar = await hotbar(a), bag = await inv(a);
	check(bar.includes(TREASURE) || (bag.treasure_block ?? 0) >= 1, `the block is back with A (bar ${bar.includes(TREASURE)}, bag ${bag.treasure_block ?? 0})`);
	check(!(await ownsTreasure(a)), 'A has no placed treasure');
	check(await until(async () => (await mc(b, (m) => m.mp.kingdoms.all().length as number)) === 0, 15_000, 250), "the kingdom is over: B's page lists no kingdom");
	check(await waitToast(b, "Noah's treasure fell.", 20_000), 'B sees the toast "Noah\'s treasure fell."');
	check((await wire(b)).codes.fp >= 1, 'B received a puff event');
	check((await state(a)).mobs === 0 && (await state(b)).mobs === 0, 'no mob is left on either page');

	// B builds where the treasure stood. A stone: the cell is free, no kingdom keeps it.
	await mc(b, (m) => { m.player.inventory = { ...m.player.inventory, stone: 20 }; m.player.hotbar = [...m.player.hotbar.slice(0, 8), 3]; m.syncHotbar(); });
	const built = await placeAt(b, 3, 'id === 3', { x: T[0], z: T[2] });
	check(built.length === 3 && built[0] === T[0] && built[1] === T[1] && built[2] === T[2], `B builds a stone where the treasure stood (${built.join(',')})`);
	check(await until(async () => (await blockAt(a, T)) === 3, 15_000, 250), "A's page sees B's stone there");
	// A puts the treasure down again, beside it (the old box is reserved for A for 2 minutes, and A's own placement ends the reserve).
	const again = await placeTreasure(a, { x: T[0] + 3, z: T[2] });
	check(again.length === 3 && await ownsTreasure(a), `A puts the treasure down again at ${again.join(',')}`);
	check(await until(async () => (await mc(b, (m) => m.mp.kingdoms.all().length as number)) === 1, 15_000, 250), "B's page lists A's new kingdom");
	check(pageErrors.length === 0, `no page error (${pageErrors.length})`);
}

/** The hut and the pillars of M4: a stone floor, walls two blocks from the treasure, a roof, a door on the +x side, four pillars outside radius 3. */
async function buildHut(p: Player, t: number[]): Promise<number[][]> {
	await loadBlocks(p);
	const stone: number = await p.page.evaluate(() => (window as any).__blocks.BLOCK_BY_NAME.stone.id);
	const [tx, ty, tz] = t;
	const ops: Array<[number, number, number, number]> = [];
	for (let x = tx - 3; x <= tx + 7; x++) for (let z = tz - 3; z <= tz + 3; z++) {
		ops.push([x, ty - 1, z, stone]);
		for (let y = ty; y <= ty + 5; y++) ops.push([x, y, z, 0]);
	}
	for (let x = tx - 2; x <= tx + 2; x++) for (let z = tz - 2; z <= tz + 2; z++) {
		for (let y = ty; y <= ty + 2; y++) if (Math.abs(x - tx) === 2 || Math.abs(z - tz) === 2) ops.push([x, y, z, stone]);
		ops.push([x, ty + 3, z, stone]);
	}
	ops.push([tx + 2, ty, tz, 0], [tx + 2, ty + 1, tz, 0]);
	ops.push([tx, ty, tz, TREASURE]); // the clearing took the treasure cell too: the block goes back
	const pillars: number[][] = [];
	for (const [dx, dz] of [[-4, -4], [-4, 4], [4, -4], [4, 4]]) {
		for (let y = ty; y <= ty + 2; y++) ops.push([tx + dx, y, tz + dz, stone]);
		pillars.push([tx + dx, ty, tz + dz]);
	}
	// In batches: a page sends one `edit` frame per call and the server limits the rate.
	for (let i = 0; i < ops.length; i += 150) { await setBlocks(p, ops.slice(i, i + 150)); await sleep(250); }
	return pillars;
}

/** What a hard fall changed: the cells that differ inside a box round the treasure, the ones outside radius 3, and the ones below the treasure's level. */
function diffFall(before: number[], after: number[], R = 6): { removed: number; outside: number; below: number } {
	const idx = (dx: number, dy: number, dz: number) => ((dx + R) * 9 + (dy + 3)) * (2 * R + 1) + (dz + R);
	let removed = 0, outside = 0, below = 0;
	for (let dx = -R; dx <= R; dx++) for (let dy = -3; dy <= 5; dy++) for (let dz = -R; dz <= R; dz++) {
		const i = idx(dx, dy, dz);
		if (before[i] === after[i]) continue;
		removed++;
		if (dy < 0) below++;
		if (dx * dx + dy * dy + dz * dz > 9) outside++;
	}
	return { removed, outside, below };
}

/** M4. A hard fall. The first live version has blast radius 0: only the treasure cell goes. Then the same fall with radius 3. */
async function m4(): Promise<void> {
	// ---- part 1: radius 0, after a won wave ----
	await ensureHost('hard0', fastTuning({ director: { idleMs: [60_000, 60_000] } }));
	let world = await newWorld('M4 hard fall radius 0', true);
	const a = await player('Noah');
	const b = await player('Ben');
	await joinWorld(a, world);
	await joinWorld(b, world);
	let mark = hostMark();
	await switchSiege(a, true);
	await must(async () => (await hostLine(/roster \+noah/, 100, mark)) !== null, 60_000, 'the host has A on its roster');
	await switchSiege(b, true);
	await must(async () => (await hostLine(/roster \+ben/, 100, mark)) !== null, 60_000, 'the host has B on its roster');
	await must(async () => (await state(a)).hostUp === true, 30_000, 'the host is up');
	const T = await placeTreasure(a);
	if (!check(T.length === 3, `A puts the treasure down at ${T.join(',')}`)) throw new Abort('treasure');
	await researchAndCraft(a, 1);
	const turret = await placeTurret(a, { x: T[0] + 2, z: T[2] });
	check(turret.length === 3, `A puts a Berry Turret down at ${turret.join(',')}`);
	await frame(a, [T[0] - 5.5, T[1] + 4, T[2] + 0.5], [T[0] + 0.5, T[1], T[2] + 0.5]);
	await frame(b, [T[0] + 9.5, T[1] + 6, T[2] + 0.5], [T[0] + 0.5, T[1], T[2] + 0.5]);
	await must(async () => ((await inv(a)).bone ?? 0) > 0 && (await state(a)).mobs === 0, 150_000, 'wave 1 is won: A has a bone and no mob is left');
	check(await hasToast(a, 'You beat the wave'), 'A sees the won toast');
	check(await blockAt(a, T) === TREASURE, 'the treasure stands');

	// The turret is dug up (wave 2 must reach the treasure), the hut and the pillars go up.
	await setBlocks(a, [[turret[0], turret[1], turret[2], 0]]);
	const pillars = await buildHut(a, T);
	await frame(a, [T[0] + 0.5, T[1] + 7, T[2] + 0.5], [T[0] + 0.5, T[1], T[2] + 0.5]);
	await must(async () => (await blockAt(b, [T[0] - 2, T[1], T[2] + 1])) !== 0 && (await blockAt(b, [T[0], T[1] + 3, T[2]])) !== 0, 30_000, "B's page has the hut");
	const before = await snapshot(a, T, 6, 3, 5, 6);
	const idx = (dx: number, dy: number, dz: number) => ((dx + 6) * 9 + (dy + 3)) * 13 + (dz + 6);
	check(before[idx(0, 0, 0)] === TREASURE && before[idx(2, 0, 1)] !== 0 && before[idx(2, 0, 0)] === 0, 'the treasure stands inside a hut with a door');
	await shot(a, 'm4-a-hut');

	await must(() => hasToast(a, 'treasure fell'), 240_000, 'wave 2 takes the treasure');
	await must(async () => (await blockAt(a, T)) === 0 && (await blockAt(b, T)) === 0, 30_000, 'the treasure cell is empty on both pages');
	await sleep(3_000); // the other edits of a fall come in the same frames; give them time
	const after = await snapshot(a, T, 6, 3, 5, 6);
	const d = diffFall(before, after);
	check(d.removed === 1, `a hard fall at radius 0 removes only the treasure cell (${d.removed} cells changed)`);
	let kept = 0;
	for (const p of pillars) for (let y = 0; y < 3; y++) if ((await blockAt(a, [p[0], p[1] + y, p[2]])) !== 0) kept++;
	check(kept === 12, `the four pillars stand (${kept} of 12 blocks)`);
	const bar = await hotbar(a), bag = await inv(a);
	check(bar.includes(TREASURE) || (bag.treasure_block ?? 0) >= 1, 'the block is back with A');
	check(await waitToast(b, "Noah's treasure fell.", 20_000), 'B sees the toast "Noah\'s treasure fell."');
	check((await wire(b)).codes.fp >= 1, 'B received a puff event');
	check(!(await hasToast(a, 'Next time it can break blocks')), 'no "Next time it can break blocks" note at radius 0');
	await shot(b, 'm4-b-fall');
	await closeScenarioPages();

	// ---- part 2: radius 3, the first wave (blastBreaksFromWave 1, no win needed): at most the hemisphere goes ----
	await ensureHost('hard3', fastTuning({ director: { blastBreaksFromWave: 1, blastNeedsWin: false }, mp: { blastRadius: 3 } }));
	world = await newWorld('M4 hard fall radius 3', true);
	const c = await player('Noah');
	await joinWorld(c, world);
	mark = hostMark();
	await switchSiege(c, true);
	await must(async () => (await hostLine(/roster \+noah/, 100, mark)) !== null, 60_000, 'radius 3: the host has the player on its roster');
	await must(async () => (await state(c)).hostUp === true, 30_000, 'radius 3: the host is up');
	const T3 = await placeTreasure(c);
	if (!check(T3.length === 3, `radius 3: the treasure goes down at ${T3.join(',')}`)) throw new Abort('treasure 3');
	await researchAndCraft(c, 1);
	const pillars3 = await buildHut(c, T3);
	await frame(c, [T3[0] + 0.5, T3[1] + 7, T3[2] + 0.5], [T3[0] + 0.5, T3[1], T3[2] + 0.5]);
	const before3 = await snapshot(c, T3, 6, 3, 5, 6);
	await must(() => hasToast(c, 'treasure fell'), 240_000, 'radius 3: the treasure falls');
	await must(async () => (await blockAt(c, T3)) === 0, 30_000, 'radius 3: the treasure cell is empty');
	// The cells of the blast come in later edit frames: wait for a quiet second.
	let last = '', quiet = 0;
	await until(async () => { const s = (await snapshot(c, T3, 6, 3, 5, 6)).join(); if (s === last) quiet++; else { quiet = 0; last = s; } return quiet >= 6; }, 30_000, 250);
	const d3 = diffFall(before3, await snapshot(c, T3, 6, 3, 5, 6));
	check(d3.removed >= 6, `radius 3: the fall removed hut blocks (${d3.removed} cells changed)`);
	check(d3.outside === 0, `radius 3: nothing outside the radius-3 sphere changed (${d3.outside})`);
	check(d3.below === 0, `radius 3: the ground under the treasure's level is untouched (${d3.below})`);
	let kept3 = 0;
	for (const p of pillars3) for (let y = 0; y < 3; y++) if ((await blockAt(c, [p[0], p[1] + y, p[2]])) !== 0) kept3++;
	check(kept3 === 12, `radius 3: the four pillars outside the blast stand (${kept3} of 12 blocks)`);
	check(pageErrors.length === 0, `no page error (${pageErrors.length})`);
}

/** Slow zombies and a long attack: a wave lasts about a minute, long enough for a reload, a join or a host kill. */
const slowTuning = (): object => fastTuning({ zombieSpeed: 1.0, director: { attackMs: 20_000 } });
const isClear = (s: LinkState | null): boolean => s !== null && s.mobs === 0 && s.hud.length === 0 && s.markers === 0 && s.cracks === 0;
const countTint = (s: LinkState, tint: string): number => s.tints.filter((t) => t === tint).length;

/** One player's switch ON by the Esc panel, then wait until the host has him on its roster. */
async function rosterOn(p: Player): Promise<void> {
	const mark = hostMark();
	await switchSiege(p, true);
	await must(async () => (await hostLine(new RegExp(`roster \\+${p.key}`), 100, mark)) !== null, 60_000, `the host has ${p.name} on its roster`);
}
/** A world with the switch on, the named players inside it, each with his switch ON in the order given (the order sets the colours). */
async function startWorld(title: string, names: string[], on = true, size?: { width: number; height: number }): Promise<{ world: string; ps: Player[] }> {
	const world = await newWorld(title, true);
	const ps: Player[] = [];
	for (const n of names) ps.push(await player(n, SKIN, size));
	for (const p of ps) await joinWorld(p, world);
	if (on) {
		for (const p of ps) await rosterOn(p);
		await must(async () => (await state(ps[0])).hostUp === true, 30_000, 'the host is up');
	}
	return { world, ps };
}

/** M5. The host dies: SIGKILL, then a restart, then SIGTERM. */
async function m5(): Promise<void> {
	const tuning = slowTuning();
	await ensureHost('slow', tuning);
	const { ps: [a, b] } = await startWorld('M5 host death', ['Noah', 'Ben']);
	const T = await placeTreasure(a);
	if (!check(T.length === 3, `A puts the treasure down at ${T.join(',')}`)) throw new Abort('treasure');
	await researchAndCraft(a, 1);
	await frame(a, [T[0] - 5.5, T[1] + 4, T[2] + 0.5], [T[0] + 0.5, T[1], T[2] + 0.5]);
	await frame(b, [T[0] + 7.5, T[1] + 4, T[2] + 0.5], [T[0] + 0.5, T[1], T[2] + 0.5]);
	await must(async () => { const [sa, sb] = [await state(a), await state(b)]; return sa.mobs >= 2 && sa.cracks > 0 && sb.cracks > 0; }, 240_000, "A's zombies attack the treasure: cracks on both pages");
	const [sa0, sb0] = [await state(a), await state(b)];
	check(sa0.hud.length > 0 && sa0.markers >= 2 && sb0.mobs === sa0.mobs && sb0.markers >= 2, 'before the kill both pages draw mobs, markers and cracks, and A has a HUD row', { a: sa0, b: sb0 });
	await shot(a, 'm5-a-before');
	await shot(b, 'm5-b-before');

	// SIGKILL: the server loses the host's socket and sends `mod-reset`. Every drawing of the mod goes, in 1 s.
	await hostStop('SIGKILL');
	const killed = Date.now();
	const clear = await until(async () => isClear(await stateOrNull(a)) && isClear(await stateOrNull(b)), 1_000, 50);
	const clearMs = Date.now() - killed;
	check(clear, `SIGKILL: both pages show 0 mobs, HUD rows, markers and cracks within 1 s (took ${clearMs} ms)`, { a: await stateOrNull(a), b: await stateOrNull(b) });
	// A host that is gone for under 15 s is silent.
	await until(async () => Date.now() - killed > 8_000, 20_000, 200);
	check(!(await hasToast(a, 'The siege is sleeping.')) && !(await hasToast(b, 'The siege is sleeping.')), 'after 8 s the pages have shown no sleeping toast yet');
	await must(async () => (await hasToast(a, 'The siege is sleeping.')) && (await hasToast(b, 'The siege is sleeping.')), 60_000, 'both pages show "The siege is sleeping."');
	note(`the sleeping toast came ${((Date.now() - killed) / 1000).toFixed(0)} s after the kill`);
	await shot(a, 'm5-a-sleeping');
	// Building works with the host dead.
	await mc(b, (m) => { m.player.inventory = { ...m.player.inventory, stone: 20 }; m.player.hotbar = [...m.player.hotbar.slice(0, 8), 3]; m.syncHotbar(); });
	const far = { x: T[0] + 22, z: T[2] };
	await must(() => chunkLoaded(b, far.x, far.z), 30_000, 'the ground 22 blocks from the treasure is built on B');
	const stone = await placeAt(b, 3, 'id === 3', far);
	check(stone.length === 3, `B builds a stone at ${stone.join(',')} with the host dead`);
	check(await until(async () => (await blockAt(a, stone)) === 3, 15_000, 250), "A's page gets B's stone");

	// A restart with the same arguments.
	await ensureHost('slow', tuning);
	await must(async () => (await hasToast(a, 'The siege is awake again.')) && (await hasToast(b, 'The siege is awake again.')), 90_000, 'both pages show "The siege is awake again."');
	await shot(a, 'm5-a-awake');
	// The wave was in progress: it comes back as `idle`. No mob and no wave row stand at the awake moment; markers are back.
	const back = await until(async () => { const s = await state(a); return s.markers >= 1; }, 20_000, 200);
	const sa1 = await state(a);
	check(back && sa1.mobs === 0 && sa1.hud.length === 0, "after the restart A's wave is idle: the treasure marker is back, no mob and no wave row", sa1);
	// The next wave comes by itself, and a clean SIGTERM clears the same way.
	await must(async () => { const [sa, sb] = [await state(a), await state(b)]; return sa.mobs >= 2 && sa.cracks > 0 && sb.cracks > 0; }, 240_000, 'a new wave attacks the treasure after the restart');
	await hostStop('SIGTERM');
	const termAt = Date.now();
	const clear2 = await until(async () => isClear(await stateOrNull(a)) && isClear(await stateOrNull(b)), 1_000, 50);
	check(clear2, `SIGTERM: both pages show 0 mobs, HUD rows, markers and cracks within 1 s (took ${Date.now() - termAt} ms)`, { a: await stateOrNull(a), b: await stateOrNull(b) });
	check(pageErrors.length === 0, `no page error (${pageErrors.length})`);
}

/** M6. A reloads in the middle of a wave. */
async function m6(): Promise<void> {
	await ensureHost('slow', slowTuning());
	const { world, ps: [a] } = await startWorld('M6 reload', ['Noah']);
	const T = await placeTreasure(a);
	if (!check(T.length === 3, `A puts the treasure down at ${T.join(',')}`)) throw new Abort('treasure');
	await researchAndCraft(a, 1);
	const turret = await placeTurret(a, { x: T[0] + 2, z: T[2] });
	check(turret.length === 3, `A puts a Berry Turret down at ${turret.join(',')}`);
	await must(async () => { const s = await state(a); return s.mobs >= 2 && s.hud.includes('wave'); }, 240_000, "A's wave is running: gate and zombies drawn, the wave row shows");
	check(((await inv(a)).bone ?? 0) === 0, 'no mob has died yet');
	const before = await state(a);
	const t0 = Date.now();
	await joinWorld(a, world, false); // the page loads again: a reload (no wait for the terrain: the host keeps the record for 15 s)
	const rejoin = (Date.now() - t0) / 1000;
	note(`the page was back in the world after ${rejoin.toFixed(1)} s (the host keeps a wave for 15 s)`);
	await must(async () => { const s = await stateOrNull(a); return s !== null && s.on && s.mobs > 0 && s.hud.includes('wave') && s.markers >= 2; }, 30_000, 'after the reload the baseline puts back the mobs, the wave row and the markers (and the switch is still ON)');
	const after = await state(a);
	check(after.mobs >= 2, `A draws the mobs again (${before.mobs} before, ${after.mobs} after)`);
	check(after.tints.every((t) => t === ORANGE), "the mobs wear A's colour");
	await must(async () => ((await inv(a)).bone ?? 0) > 0, 120_000, 'the wave goes on: the turret pops a mob and A gets the bone');
	check(pageErrors.length === 0, `no page error (${pageErrors.length})`);
}

/** M8. Two waves at once, a third waits, 20 mobs in total. */
async function m8(): Promise<void> {
	// Waves of 20 (sizeBase 10 + 10 per level), slow, with a long attack: three waves overlap.
	await ensureHost('caps', fastTuning({ zombieSpeed: 0.6, director: { sizeBase: 10, sizePerLevel: 10, attackMs: 40_000 } }));
	const { ps: [a, b, c] } = await startWorld('M8 caps', ['Noah', 'Ben', 'Cleo']);
	const T = await placeTreasure(a);
	if (!check(T.length === 3, `A puts the treasure down at ${T.join(',')}`)) throw new Abort('treasure A');
	for (const [p, dx] of [[b, 40], [c, -40]] as Array<[Player, number]>) {
		const cell = await treasureNear(p, T[0] + dx, T[2], 'z');
		if (!check(cell.length === 3, `${p.name} puts his treasure down at ${cell.join(',')}`)) throw new Abort('treasure');
	}
	for (const p of [a, b, c]) await research(p);
	// The three crafts follow at once: the three countdowns end close together.
	for (const p of [a, b, c]) await craftTurrets(p, 1);

	let maxZombies = 0, twoRunning = false, otherLine = '', sampleShot = false, capAt = 0;
	let gatesMax = 0;
	const end = Date.now() + 240_000;
	while (Date.now() < end) {
		const ss = [await state(a), await state(b), await state(c)];
		const gates = Object.values((await wire(a)).markers).filter((m) => m[2] === 'Gate').length;
		gatesMax = Math.max(gatesMax, gates);
		maxZombies = Math.max(maxZombies, ss[0].mobs - gates);
		const huds = [await hudText(a), await hudText(b), await hudText(c)];
		const text = huds.map((h) => h.hud.replace(/\s+/g, ' ').trim() + ' ' + h.big.replace(/\s+/g, ' ').trim());
		const running = text.filter((t) => /A wave is coming|Wave \d+:/.test(t)).length;
		const waiting = text.filter((t) => /Other waves go first/.test(t)).length;
		if (running === 2 && waiting === 1) {
			twoRunning = true;
			otherLine = text.find((t) => /Other waves go first/.test(t)) ?? '';
			if (!sampleShot) { sampleShot = true; for (const [i, p] of [a, b, c].entries()) await shot(p, `m8-${'abc'[i]}`); }
		}
		// Once the cap is reached, keep looking for 15 s more: a count above 20 would show when the second wave spawns.
		if (twoRunning && maxZombies >= 20) { capAt = capAt === 0 ? Date.now() : capAt; if (Date.now() - capAt > 15_000) break; }
		await sleep(250);
	}
	check(twoRunning, 'two players have a wave running while the third reads "Other waves go first. Yours is next."', otherLine);
	check(otherLine.includes('Other waves go first. Yours is next.'), 'the waiting line is exactly "Other waves go first. Yours is next."', otherLine);
	check(maxZombies === 20, `the world holds at most 20 live mobs, and the cap was reached (largest count ${maxZombies})`);
	check(gatesMax <= 3, `at most 3 gates (${gatesMax})`);
	check(pageErrors.length === 0, `no page error (${pageErrors.length})`);
}

/** The parents' tab: a second page in the browser context of the child (the PIN lives in its storage). */
async function parentsOpen(par: Page, world: string): Promise<void> {
	await par.goto(`${SITE}/`);
	await par.click('#home-parents');
	await par.waitForSelector('#parents-siege-panel', { timeout: 60_000 });
	await par.waitForSelector(`#parents-siege-switch-${world}`, { timeout: 60_000 });
}
/** Presses the world's switch to `on` and waits until the PUT is answered (the button is free again). */
async function parentsFlip(par: Page, world: string, on: boolean): Promise<void> {
	const sel = `#parents-siege-switch-${world}`;
	if ((await par.locator(sel).getAttribute('data-state')) === (on ? 'on' : 'off')) return;
	await par.click(sel);
	await par.waitForSelector(`${sel}[data-state="${on ? 'on' : 'off'}"]:not([disabled])`, { timeout: 60_000 });
}
/** Does the Esc menu of this page show the Treasure Siege entry? The menu is opened again each time, as a stale page may not redraw. */
async function escHasMods(p: Player): Promise<boolean> {
	if (await p.page.locator('#pause-root').isVisible()) await closeEsc(p);
	await escRoot(p);
	const ids = await p.page.locator('#pause-root button').evaluateAll((els) => els.map((e) => e.id));
	await closeEsc(p);
	return ids.includes('pause-mods');
}

/** M9. Parents: the world switch, the friend who joins, and a parent who switches off in the middle of a wave. */
async function m9(): Promise<void> {
	await ensureHost('slow', slowTuning());
	const world = await newWorld('M9 parents', false);
	const a = await player('Noah');
	const b = await player('Ben');
	await joinWorld(a, world);
	await joinWorld(b, world);
	check(!(await escHasMods(a)) && !(await escHasMods(b)), 'with the world switch off neither Esc menu shows the entry');
	const par = await openPage(a.ctx, 'parent');
	await parentsOpen(par, world);
	const row = await par.locator(`#parents-siege-switch-${world}`).evaluate((el) => ({ state: (el as HTMLElement).dataset.state, name: el.parentElement?.querySelector('.parents-world-name')?.textContent }));
	check(row.state === 'off' && row.name === 'M9 parents', 'the Parents panel lists the world, switched off', row);
	await shot({ ...a, page: par }, 'm9-parents-off');
	await parentsFlip(par, world, true);
	await shot({ ...a, page: par }, 'm9-parents-on');
	check(await until(async () => (await escHasMods(a)) && (await escHasMods(b)), 60_000, 1_000), 'after the parent flips it on, both Esc menus show "Treasure Siege"');
	check((await api('GET', '/worlds')).json.find((w: any) => w.uuid === world)?.mods?.includes('siege'), 'GET /worlds lists siege for the world');
	// A friend who joins now has his switch OFF.
	const c = await player('Cleo');
	await joinWorld(c, world);
	await openEscPanel(c);
	check((await c.page.locator('#mods-switch-siege').getAttribute('data-state')) === 'off', "a friend who joins after the switch finds his own switch OFF");
	await closeEsc(c);
	check((await state(c)).on === false, "the friend's link is OFF");

	await rosterOn(a);
	await rosterOn(b);
	await must(async () => (await state(a)).hostUp === true, 30_000, 'the host is up');
	const T = await placeTreasure(a);
	if (!check(T.length === 3, `A puts the treasure down at ${T.join(',')}`)) throw new Abort('treasure');
	await researchAndCraft(a, 1);
	await frame(a, [T[0] - 5.5, T[1] + 4, T[2] + 0.5], [T[0] + 0.5, T[1], T[2] + 0.5]);
	await must(async () => { const s = await state(a); return s.mobs >= 2 && s.hud.includes('wave') && (await state(b)).mobs >= 2; }, 240_000, "A has a live wave and B draws it");
	const sc = await state(c);
	check(sc.mobs === 0 && sc.hud.length === 0 && sc.markers === 0, 'the friend with the switch OFF draws nothing of it', sc);
	await shot(a, 'm9-a-wave');
	await shot(b, 'm9-b-wave');

	// The parent switches the siege off in the middle of the wave.
	await parentsFlip(par, world, false);
	const flipped = Date.now();
	const gone = await until(async () => isClear(await stateOrNull(a)) && isClear(await stateOrNull(b)) && isClear(await stateOrNull(c)), 2_000, 50);
	check(gone, `within 2 s mobs, HUD rows, markers and cracks are 0 on every page (took ${Date.now() - flipped} ms)`, { a: await stateOrNull(a), b: await stateOrNull(b) });
	check(await waitToast(a, 'The siege is off. Your blocks stay.', 10_000), 'A sees "The siege is off. Your blocks stay."');
	check(await waitToast(b, 'The siege is off. Your blocks stay.', 10_000), 'B (his switch was ON) sees it too');
	check(!(await hasToast(c, 'The siege is off')), 'the friend whose switch is OFF sees no switch-off toast');
	await shot(a, 'm9-a-off');
	// Building still works, for the owner inside his box and for a friend.
	await mc(a, (m) => { m.player.inventory = { ...m.player.inventory, stone: 20 }; m.player.hotbar = [...m.player.hotbar.slice(0, 8), 3]; m.syncHotbar(); });
	const own = await placeAt(a, 3, 'id === 3', { x: T[0] + 4, z: T[2] });
	check(own.length === 3, `A builds a stone at ${own.join(',')} after the switch-off`);
	await mc(b, (m) => { m.player.inventory = { ...m.player.inventory, stone: 20 }; m.player.hotbar = [...m.player.hotbar.slice(0, 8), 3]; m.syncHotbar(); });
	const far = { x: T[0] + 22, z: T[2] };
	await until(() => chunkLoaded(b, far.x, far.z), 30_000, 250);
	const fr = await placeAt(b, 3, 'id === 3', far);
	check(fr.length === 3 && await until(async () => (await blockAt(a, fr)) === 3, 15_000, 250), `B builds a stone at ${fr.join(',')} and A's page gets it`);
	check(!(await escHasMods(a)), 'the Esc entry is gone again');
	check(pageErrors.length === 0, `no page error (${pageErrors.length})`);
}

/** M10. A friend joins in the middle of a wave. */
async function m10(): Promise<void> {
	await ensureHost('slow', slowTuning());
	const { world, ps: [a] } = await startWorld('M10 friend joins', ['Noah']);
	const T = await placeTreasure(a);
	if (!check(T.length === 3, `A puts the treasure down at ${T.join(',')}`)) throw new Abort('treasure');
	await researchAndCraft(a, 1);
	await must(async () => { const s = await state(a); return s.mobs >= 2 && s.hud.includes('wave'); }, 240_000, "A's wave is running");
	const b = await player('Ben');
	await joinWorld(b, world);
	check((await state(b)).on === false && (await state(b)).mobs === 0, 'B joins with his switch OFF and draws nothing');
	await switchSiege(b, true);
	await must(async () => (await state(b)).on === true, 30_000, "B's switch is ON");
	const waveStill = await state(a);
	await must(async () => (await state(b)).mobs >= 2, 30_000, "B draws A's mobs (the baseline of the switch-on)");
	const sb = await state(b);
	check(sb.hud.length === 0, "B sees no row of A's HUD", sb.hud);
	check(sb.tints.every((t) => t === ORANGE), "the mobs B draws wear A's colour");
	check(waveStill.mobs >= 2, "A's wave was still running when B switched on");
	await frame(b, [T[0] + 7.5, T[1] + 4, T[2] + 0.5], [T[0] + 0.5, T[1], T[2] + 0.5]);
	await shot(b, 'm10-b-joined');
	await shot(a, 'm10-a');
	check(pageErrors.length === 0, `no page error (${pageErrors.length})`);
}

/** M11. A friend leaves in the middle of a wave. */
async function m11(): Promise<void> {
	await ensureHost('slow', slowTuning());
	const { ps: [a, b] } = await startWorld('M11 friend leaves', ['Noah', 'Ben']);
	const T = await placeTreasure(a);
	if (!check(T.length === 3, `A puts the treasure down at ${T.join(',')}`)) throw new Abort('treasure A');
	const P = await treasureNear(b, T[0] + 40, T[2], 'z');
	if (!check(P.length === 3, `B puts his treasure down at ${P.join(',')}`)) throw new Abort('treasure B');
	await research(a);
	await research(b);
	await craftTurrets(a, 1);
	await craftTurrets(b, 1);
	// Both waves run: orange and blue mobs on A's page (each has a gate beam and zombies).
	await must(async () => { const s = await state(a); return countTint(s, ORANGE) >= 2 && countTint(s, BLUE) >= 2; }, 240_000, "A's page draws the zombies of both waves (orange and blue)");
	const left = Date.now();
	await b.ctx.close();
	contexts.delete(b.ctx);
	// Under 15 s the host keeps B's wave (a short disconnect). After that B's own mobs puff.
	await sleep(4_000);
	check(countTint(await state(a), BLUE) >= 1, "4 s after B closed his page his mobs are still there (the host keeps the record 15 s)");
	await must(async () => countTint(await state(a), BLUE) === 0, 60_000, "B's mobs and gate are gone from A's page");
	note(`B's drawings went ${((Date.now() - left) / 1000).toFixed(0)} s after he closed the page`);
	const sa = await state(a);
	check(countTint(sa, ORANGE) >= 1 && sa.hud.includes('wave'), "A's wave goes on: A's mobs and the wave row stand", sa);
	check(await mc(a, (m, key) => m.mp.kingdoms.all().some((k: any) => k.owner === key), 'ben') as boolean, "B's kingdom stays");
	check(await blockAt(a, P) === TREASURE, "B's treasure block still stands");
	check(pageErrors.length === 0, `no page error (${pageErrors.length})`);
}

/** M12. The default timers: the window builds, a gate is found, the warning shows before the wave. The wave itself is not awaited. */
async function m12(): Promise<void> {
	await ensureHost('real', null);
	const { ps: [a] } = await startWorld('M12 real timers', ['Noah']);
	const T = await placeTreasure(a);
	if (!check(T.length === 3, `A puts the treasure down at ${T.join(',')}`)) throw new Abort('treasure');
	await research(a);
	await craftTurrets(a, 1);
	const armed = Date.now();
	await frame(a, [T[0] - 5.5, T[1] + 4, T[2] + 0.5], [T[0] + 0.5, T[1], T[2] + 0.5]);
	// The first countdown is 120 to 240 s. The warning shows the row, the big text and a gate marker.
	let warnAt = 0, gateAt = 0;
	await must(async () => {
		const s = await state(a);
		if (warnAt === 0 && s.hud.includes('wave')) warnAt = Date.now();
		if (gateAt === 0 && (await gateOf(a)) !== null) gateAt = Date.now();
		return warnAt !== 0 && gateAt !== 0;
	}, 330_000, 'the warning shows (the wave row) and the gate marker is on the map');
	const hornAt = (await snd(a)).some((x) => x.name === HORN);
	note(`the warning came ${((warnAt - armed) / 1000).toFixed(0)} s after the craft; the gate marker ${((gateAt - warnAt) / 1000).toFixed(1)} s after the warning`);
	check(warnAt - armed >= 100_000 && warnAt - armed <= 300_000, `the first warning comes inside the countdown of 120 to 240 s (${((warnAt - armed) / 1000).toFixed(0)} s)`);
	check(gateAt - warnAt <= 15_000, `the window is built when the warning starts: the gate is found within 15 s (${((gateAt - warnAt) / 1000).toFixed(1)} s)`);
	check(hornAt, 'A heard the horn');
	const warnText = await hudText(a);
	check(/A wave is coming/.test(warnText.hud + warnText.big), 'the HUD says "A wave is coming!"', warnText);
	await shot(a, 'm12-a-warning');
	const rss = hostRssMb();
	check(rss > 0 && rss < RSS_BUDGET_MB, `host RSS ${rss.toFixed(0)} MB is under ${RSS_BUDGET_MB} MB`);
	check(pageErrors.length === 0, `no page error (${pageErrors.length})`);
}

// ---------------------------------------------------------------------------------------------
// M13 reads the database of OUR server. Read-only, a new connection for each read, null when the file cannot be read just now.

function dbRows(sql: string, ...params: string[]): Array<Record<string, unknown>> | null {
	let db: DatabaseSync | null = null;
	try {
		db = new DatabaseSync(DB_PATH, { readOnly: true });
		return db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
	} catch {
		return null;
	} finally {
		try { db?.close(); } catch { /* closed */ }
	}
}
type DirectorRec = { v: number; state: string; wave: number; sessions: number; flags: { won: number; crafted: boolean; defenceToast: boolean; blastWarned: boolean } };
/** The director record the host stored for a player (`mod_store`: mod `siege`, scope = the player key, key `director`), or null. */
function directorRecord(world: string, key: string): DirectorRec | null {
	const rows = dbRows("SELECT value FROM mod_store WHERE wid = (SELECT wid FROM worlds WHERE uuid = ?) AND mod = 'siege' AND scope = ? AND key = 'director'", world, key);
	if (rows === null || rows.length !== 1) return null;
	try { return JSON.parse(String(rows[0].value)) as DirectorRec; } catch { return null; }
}
/** The research list the server holds in the saved extras of a player, or null. */
function savedResearch(world: string, key: string): string[] | null {
	const rows = dbRows('SELECT extras FROM players WHERE wid = (SELECT wid FROM worlds WHERE uuid = ?) AND name_key = ?', world, key);
	if (rows === null || rows.length !== 1) return null;
	try { return (JSON.parse(String(rows[0].extras)) as { research?: string[] }).research ?? []; } catch { return null; }
}
const research_ = (p: Player): Promise<string[]> => mc(p, (m) => [...m.player.research] as string[]);
/** How many times the text came to the page: as a `to` event on the socket, and as a toast in the DOM. */
async function toastCount(p: Player, text: string): Promise<{ wire: number; dom: number }> {
	return { wire: (await wire(p)).toasts.filter((t) => t === text).length, dom: (await toasts(p)).filter((t) => t === text).length };
}
/** The Esc panel line about the host (`#mods-host`), or null when the panel has none. */
async function hostLineOf(p: Player): Promise<string | null> {
	await openEscPanel(p);
	const t = await p.page.locator('#mods-host').textContent({ timeout: 3_000 }).catch(() => null);
	await closeEsc(p);
	return t;
}

/**
 * M13 (mutation MC4b-16). A defence crafted while the host is NOT connected still arms the siege. A crafts a Berry Turret with no host (the
 * `mod-up craft` frame is lost), reloads, and the host starts: the craft mark in the research list makes A's director arm, with one toast.
 * B has the research and a treasure and never crafts: he stays off. The host is killed in the middle of A's first countdown and started again:
 * A is still armed (one toast in all), B still off. Then A's wave warns.
 */
async function m13(): Promise<void> {
	const MARK = 'siege_berry_turret';
	const FIRST = firstDefenceText('Berry Turret');
	// The first countdown is 40 s: time to read the record, kill the host and start it again before the warning.
	const tuning = fastTuning({ director: { armedMs: [40_000, 40_000] } });
	await hostStop(); // the previous scenario may have left its host running
	check(host === null, 'no host runs: the siege host is stopped');
	const world = await newWorld('M13 craft mark', true);
	const a = await player('Noah');
	const b = await player('Ben');
	await joinWorld(a, world);
	await joinWorld(b, world);
	// A host that was seen less than 15 s ago still counts as up: wait for the 15 s rule.
	await must(async () => (await state(a)).hostUp === false && (await state(b)).hostUp === false, 60_000, 'both pages know the host is down (the 15 s rule)');
	await switchSiege(a, true);
	await switchSiege(b, true);
	check((await hostLineOf(a)) === SLEEPING_LINE_FRIEND, `A's Esc panel shows the sleeping line "${SLEEPING_LINE_FRIEND}"`);

	// A: a treasure, the Shooters research, one Berry Turret, all with no host.
	const T = await placeTreasure(a);
	if (!check(T.length === 3, `A puts the treasure down at ${T.join(',')}`)) throw new Abort('treasure A');
	await research(a);
	check(!(await research_(a)).includes(MARK), 'before the craft A has no craft mark');
	await craftTurrets(a, 1);
	check(((await inv(a)).berry_turret ?? 0) === 1, 'A holds one Berry Turret');
	check((await research_(a)).includes(MARK), `the craft leaves the mark "${MARK}" in A's research list`, await research_(a));
	check(host === null && (await state(a)).hostUp === false, 'the host is still down after the craft');
	await must(() => savedResearch(world, 'noah')?.includes(MARK) === true, 30_000, "the server holds the mark in A's saved extras");

	// B: a treasure and the Shooters research, no craft.
	const P = await treasureNear(b, T[0] + 40, T[2], 'z');
	if (!check(P.length === 3, `B puts his treasure down at ${P.join(',')}`)) throw new Abort('treasure B');
	await research(b);
	check((await research_(b)).includes('siege_shooters') && !(await research_(b)).includes(MARK) && ((await inv(b)).berry_turret ?? 0) === 0, 'B has the Shooters research, no mark and no turret');
	await must(() => savedResearch(world, 'ben')?.includes('siege_shooters') === true, 30_000, "the server holds B's research");

	// A reloads while the host is still down: the mark comes back from the saved extras.
	await joinWorld(a, world, false);
	await must(async () => (await stateOrNull(a))?.on === true, 60_000, "after the reload A's switch is still ON");
	check(((await wire(a)).welcome?.research ?? []).includes(MARK), "after the reload the welcome carries the mark (the saved extras)", (await wire(a)).welcome);
	check((await research_(a)).includes(MARK), "after the reload A's research list holds the mark");
	check(await until(() => ownsTreasure(a), 30_000, 250), "A's treasure stands after the reload");
	check((await stateOrNull(a))?.hostUp === false && host === null, 'the host is still down after the reload');
	check(directorRecord(world, 'noah') === null, 'no director record exists for A: the host never ran');

	// The host starts.
	const started = Date.now();
	await ensureHost('m13', tuning);
	await must(() => directorRecord(world, 'noah')?.state === 'armed' && directorRecord(world, 'ben') !== null, 60_000, "A's director record reads armed (and B's record exists)", 250);
	const armedIn = (Date.now() - started) / 1000;
	note(`A's record read armed ${armedIn.toFixed(1)} s after the host started`);
	check(armedIn <= 30, `A is armed within 30 s of the host start (${armedIn.toFixed(1)} s)`);
	const rA = directorRecord(world, 'noah')!;
	check(rA.flags.crafted === true && rA.flags.defenceToast === true, "A's flags: crafted and defenceToast", rA);
	await must(async () => (await toastCount(a, FIRST)).wire >= 1, 20_000, `A receives the toast "${FIRST}"`);
	await must(async () => (await toastCount(a, FIRST)).dom >= 1, 20_000, 'A\'s page shows it');
	await sleep(1_500); // a second copy of the toast would come in the same frame or the next poll
	const n1 = await toastCount(a, FIRST);
	check(n1.wire === 1 && n1.dom === 1, `the toast came exactly once so far (wire ${n1.wire}, page ${n1.dom})`, n1);
	const rB = directorRecord(world, 'ben')!;
	check(rB.state === 'off' && rB.flags.crafted === false && rB.flags.defenceToast === false, "B's record: off, no crafted flag, no toast flag", rB);
	check(!(await wire(b)).toasts.some((t) => t.includes('Waves are coming')) && !(await hasToast(b, 'Waves are coming')), 'B got no "Waves are coming" toast');

	// The host dies in the middle of A's first countdown and starts again.
	await hostStop('SIGKILL');
	await ensureHost('m13', tuning);
	await must(() => (directorRecord(world, 'noah')?.sessions ?? 0) >= 2 && (directorRecord(world, 'ben')?.sessions ?? 0) >= 2, 60_000, 'the new host has loaded both records (sessions 2)', 250);
	const rA2 = directorRecord(world, 'noah')!, rB2 = directorRecord(world, 'ben')!;
	check(rA2.state === 'armed' && rA2.flags.crafted && rA2.flags.defenceToast, "after the restart A is still armed", rA2);
	await sleep(1_500);
	const n2 = await toastCount(a, FIRST);
	check(n2.wire === 1 && n2.dom === 1, `after the restart A got no second toast (wire ${n2.wire}, page ${n2.dom})`, n2);
	check(rB2.state === 'off' && !rB2.flags.crafted && !rB2.flags.defenceToast, 'after the restart B is still off', rB2);

	// A's wave warns once the countdown (restarted by the load) ends.
	await must(async () => (await state(a)).hud.includes('wave'), 120_000, "A's wave warns: the wave row shows");
	await shot(a, 'm13-a-warning');
	await must(() => ['warn', 'active'].includes(directorRecord(world, 'noah')?.state ?? ''), 15_000, "A's record reads warn or active");
	const sb = await state(b);
	const rB3 = directorRecord(world, 'ben')!;
	check(rB3.state === 'off' && !rB3.flags.crafted, 'B stays off while A\'s wave warns', rB3);
	check(sb.hud.length === 0, "B's HUD never holds a row of his own", sb.hud);
	check(!(await wire(b)).toasts.some((t) => t.includes('Waves are coming')) && !(await hasToast(b, 'Waves are coming')), 'B still got no "Waves are coming" toast');
	const n = await toastCount(a, FIRST);
	check(n.wire === 1 && n.dom === 1, `A got the first-defence toast exactly once in all (wire ${n.wire}, page ${n.dom})`, n);
	check(pageErrors.length === 0, `no page error (${pageErrors.length})`);
}

// ---------------------------------------------------------------------------------------------

async function main(): Promise<void> {
	console.log(`siege-mp-e2e: scratch ${SCRATCH}; load ${loadavg().map((x) => x.toFixed(2)).join(' ')}`);
	buildNormalAtlas();
	const bin = buildMcserver(SCRATCH);
	const dbDir = mkdtempSync(join(SCRATCH, 'e2e-db-'));
	DB_PATH = join(dbDir, 'mc.sqlite');
	const sport = await freePort();
	const vport = await freePort();
	SERVER = `http://127.0.0.1:${sport}`;
	SITE = `http://127.0.0.1:${vport}`;
	server = startMcserver({ bin, port: sport, dbDir, token: TOKEN, modToken: MOD_TOKEN, origins: [SITE] });
	server.stderr?.on('data', (d: Buffer) => { serverErr.push(String(d)); });
	server.stdout?.on('data', () => undefined);
	await waitHttp(`${SERVER}/worlds`, { Authorization: `Bearer ${TOKEN}` });
	await startVite(vport, { VITE_MINICRAFT_MP_URL: SERVER, VITE_MINICRAFT_MP_TOKEN: TOKEN, VITE_MINICRAFT_API_URL: '' }, SCRATCH);
	console.log(`siege-mp-e2e: server ${SERVER}, site ${SITE}`);
	browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
	try {
		await scenario('M1', 'a world with the switch off costs nothing', m1);
		await scenario('M2', 'two players: A fights, B helps', m2);
		await scenario('M2b', "a friend's turret", m2b);
		await scenario('M3', 'a soft fall', m3);
		await scenario('M4', 'a hard fall', m4);
		await scenario('M5', 'the host dies', m5);
		await scenario('M6', 'a reload in the middle of a wave', m6);
		await scenario('M7', 'an old client', m7);
		await scenario('M8', 'caps', m8);
		await scenario('M9', 'Parents', m9);
		await scenario('M10', 'a friend joins in the middle of a wave', m10);
		await scenario('M11', 'a friend leaves in the middle of a wave', m11);
		await scenario('M12', 'real timers', m12);
		await scenario('M13', 'a defence crafted while the host is down arms the siege (the craft mark)', m13);
	} finally {
		await closeScenarioPages();
		await browser.close().catch(() => undefined);
		await hostStop();
	}
}

main().then(
	() => {
		check(violation === null, `no request left localhost${violation ? `: ${violation}` : ''}`);
		check(foreign.length === 0, `no request to another local port (${foreign.length})${foreign.length ? `: ${foreign[0]}` : ''}`);
		console.log('\nscenario        seconds   result');
		for (const r of results) console.log(`${r.id.padEnd(15)} ${r.seconds.toFixed(0).padStart(7)}   ${r.ok ? 'PASS' : 'FAIL'}`);
		console.log(`load average at the end: ${loadavg().map((x) => x.toFixed(2)).join(' ')}`);
		if (pageErrors.length) console.log(`page errors:\n  ${pageErrors.slice(0, 5).join('\n  ')}`);
		console.log(failures.length === 0 ? '\nsiege-mp-e2e: ALL PASS' : `\nsiege-mp-e2e: ${failures.length} FAILED\n - ${failures.join('\n - ')}`);
		process.exit(violation !== null ? 2 : failures.length === 0 ? 0 : 1);
	},
	(e) => {
		console.error('siege-mp-e2e: threw', e);
		console.error(serverErr.slice(-5).join(''));
		process.exit(violation !== null ? 2 : 1);
	},
);
