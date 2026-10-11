// scripts/mp-e2e.ts — the two-client multiplayer end-to-end suite (plan I2, spec §10 E1–E7, plus E8
// and the 4009 step from the gate-2 amendments, E9 (a friend's mining cracks) and E10 (rendered
// skins: JJ, slim Milo, a back view, the upgraded Enderman, walk and swing; skins spec §8.11)), E11 (a
// minicraft-bot SDK bot beside A: badge, visibility, not online, walk, place, edits both ways, cracks)
// and E12 (the version gate: MC_MIN_CLIENT above the build; the SDK's OutdatedClientError and the
// browser's one automatic reload; protocol-bots spec §9 rows 7–8, §12a). E13 (cheat codes: a code grants,
// the stash has it at once, the server keeps it across a rejoin in a fresh context, and a granted Big TNT
// places for real). E14 (voice: opt-in from the game menu, then WebRTC between the players through a
// fake microphone; V streams, the player list shows 🔊/🔈/🔇, audio bytes and energy arrive). E15 (the M
// map: full screen, explored world, friends' markers, zoom, drag, Esc). E16 (planet worlds: a friend crossing
// the east–west seam glides on the other screen, and a block placed and mined across the seam is canonical and
// accepted, with no resync). E17 (geotags: a bot sets a visible and an invisible tag; a player sees only the visible one; only
// the tagger updates it; a SIGTERM restart keeps both). E18 (kingdoms: A's treasure block claims a kingdom; B can
// neither mine nor place in it, a raw write is denied and restored, B's overlapping treasure is refused, A's reload
// keeps its count at 0, and A mines its treasure back with an iron pickaxe, which frees the kingdom).
//
//   MP_E2E_SCRATCH=<your scratch dir> npx tsx scripts/mp-e2e.ts [--only E2,E6]
//
// MP_E2E_SCRATCH is REQUIRED: the directory for the mcserver binary, its temp DB and the E10
// screenshots. There is no default (a default once pointed at another session's directory); the
// script exits 1 before starting anything when it is unset.
//
// Setup: builds `mcserver` into the scratchpad and runs it on 127.0.0.1:18080 against a temp DB
// (token `e2e`), and starts its OWN Vite dev servers on :5174 (and :5175 for E7) with
// VITE_MINICRAFT_MP_URL=http://localhost:18080 and VITE_MINICRAFT_API_URL on a dead local port.
// Every port must be free: the script never reuses or stops a server it did not start, and it
// stops its own by port only (`fuser -k <port>/tcp`, never pkill).
// Browsers are headless Chromium. Every page aborts any request that is not to localhost or
// 127.0.0.1 (the production site, the save API on *.run.app), and such a request fails the run.
// Oracles: `window.__mc` (DEV only): `worldHash`, `refReplay`, `mp.log`, `mp.remote`, `playtime`.
// Each scenario prints PASS or FAIL; the exit code is 1 when any failed.
// `--only` still runs the joins the named scenarios need.
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { skinColor, skinOf } from '../src/data/skins.data';
import { upgradeLegacySkin } from '../src/engine/render/skin-legacy';
import { CLIENT_VERSION } from '../src/net/protocol';
import { NEWEST_GEN_VERSION } from '../src/engine/world/generation';
import { buildNormalAtlas } from './lib/atlas';

/**
 * The bot SDK's types come from its source; the code is the BUILT bundle, loaded at run time (the root
 * typecheck includes scripts/, and nothing in it may import dist statically: spec §12a).
 */
type BotSdk = typeof import('../packages/minicraft-bot/src/index');

/* eslint-disable @typescript-eslint/no-explicit-any */

const ROOT = new URL('..', import.meta.url).pathname;
const SCRATCH = process.env.MP_E2E_SCRATCH ?? '';
if (SCRATCH === '') {
	console.error('mp-e2e: set MP_E2E_SCRATCH to your own scratch directory (mcserver binary, temp DB, screenshots); there is no default');
	process.exit(1);
}
const MC_PORT = 18080;
const VITE_PORT = 5174;
const VITE_DEAD_PORT = 5175;
const MP_URL = `http://localhost:${MC_PORT}`;
const BASE = `http://localhost:${VITE_PORT}/`;
const BASE2 = `http://localhost:${VITE_DEAD_PORT}/`;
const DEAD_API = 'http://127.0.0.1:1';
const TOKEN = 'e2e';
const SEED = 7;
const GO = join(process.env.HOME ?? '', '.local/go/bin/go');

const onlyArg = (() => {
	const i = process.argv.indexOf('--only');
	return i >= 0 ? new Set(process.argv[i + 1].split(',').map((s) => s.trim().toUpperCase())) : null;
})();
const want = (id: string) => onlyArg === null || onlyArg.has(id);

// ---------------------------------------------------------------------------------------------
// Reporting

const results: Array<{ id: string; ok: boolean; notes: string[] }> = [];
let current: { id: string; ok: boolean; notes: string[] } | null = null;
function check(ok: boolean, what: string): boolean {
	console.log(`   ${ok ? 'ok  ' : 'FAIL'} ${what}`);
	if (current) {
		current.notes.push(`${ok ? 'ok' : 'FAIL'} ${what}`);
		if (!ok) current.ok = false;
	}
	return ok;
}
async function scenario(id: string, title: string, body: () => Promise<void>): Promise<void> {
	console.log(`\n== ${id}: ${title}`);
	current = { id, ok: true, notes: [] };
	const t0 = Date.now();
	try {
		await body();
	} catch (e) {
		check(false, `threw: ${(e as Error).stack ?? e}`);
	}
	console.log(`${current.ok ? 'PASS' : 'FAIL'} ${id} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
	results.push(current);
	current = null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The built SDK (`npm run build:bot`, run in setup when E11 or E12 is selected). */
async function loadSdk(): Promise<BotSdk> {
	return (await import(pathToFileURL(join(ROOT, 'packages/minicraft-bot/dist/index.js')).href)) as BotSdk;
}

// ---------------------------------------------------------------------------------------------
// Servers (ours only, stopped by port)

const ownedPorts = new Set<number>();
let mc: ChildProcess | null = null;
let dbDir = '';

async function portBusy(port: number): Promise<boolean> {
	const r = spawnSync('fuser', [`${port}/tcp`], { stdio: 'ignore' });
	return r.status === 0;
}

function stopPort(port: number, signal = 'KILL'): void {
	spawnSync('fuser', ['-k', `-${signal}`, `${port}/tcp`], { stdio: 'ignore' });
}

async function waitHttp(url: string, headers: Record<string, string> = {}, tries = 120): Promise<void> {
	for (let i = 0; i < tries; i++) {
		try {
			const r = await fetch(url, { headers });
			if (r.status < 500) return;
		} catch {
			// not up yet
		}
		await sleep(250);
	}
	throw new Error(`${url} never came up`);
}

function buildServer(): string {
	const out = join(SCRATCH, 'mcserver-e2e');
	const env = { ...process.env, PATH: `${join(process.env.HOME ?? '', '.local/go/bin')}:${process.env.PATH}` };
	const r = spawnSync(GO, ['build', '-o', out, './cmd/mcserver'], { cwd: join(ROOT, 'server'), env, stdio: 'inherit' });
	if (r.status !== 0) throw new Error('go build mcserver failed');
	return out;
}

let serverBin = '';
/** Starts the suite's mcserver. Every start drops an inherited MC_MIN_CLIENT; only `extraEnv` (E12) sets one. */
async function startMc(extraEnv: Record<string, string> = {}): Promise<void> {
	const env = { ...process.env };
	delete env.MC_GCS_BUCKET;
	delete env.MC_TOKEN;
	delete env.MC_MIN_CLIENT;
	Object.assign(env, extraEnv);
	mc = spawn(serverBin, [
		'-addr', `127.0.0.1:${MC_PORT}`,
		'-db', join(dbDir, 'mc.sqlite'),
		'-token', TOKEN,
		'-origins', `http://localhost:${VITE_PORT},http://localhost:${VITE_DEAD_PORT}`,
		'-gcs-bucket', '',
	], { env, stdio: ['ignore', 'ignore', 'pipe'] });
	mc.stderr?.on('data', (d: Buffer) => {
		if (process.env.MP_E2E_VERBOSE) process.stderr.write(`[mcserver] ${d}`);
	});
	ownedPorts.add(MC_PORT);
	await waitHttp(`${MP_URL}/worlds`, { Authorization: `Bearer ${TOKEN}` });
}

/** Signals the server by its port and waits for the process to exit. */
async function killMc(signal: 'TERM' | 'KILL'): Promise<number> {
	const p = mc;
	const t0 = Date.now();
	const exited = p && p.exitCode === null && p.signalCode === null ? new Promise<void>((r) => p.once('exit', () => r())) : Promise.resolve();
	stopPort(MC_PORT, signal);
	await Promise.race([exited, sleep(15_000)]);
	mc = null;
	return Date.now() - t0;
}

function startVite(port: number): ChildProcess {
	buildNormalAtlas();
	const p = spawn('npx', ['vite', '--port', String(port), '--strictPort'], {
		cwd: ROOT,
		env: {
			...process.env,
			VITE_MINICRAFT_API_URL: DEAD_API,
			VITE_MINICRAFT_MP_URL: MP_URL,
			VITE_MINICRAFT_MP_TOKEN: TOKEN,
		},
		stdio: 'ignore',
	});
	ownedPorts.add(port);
	return p;
}

function stopAll(): void {
	for (const p of ownedPorts) stopPort(p);
}
process.on('exit', stopAll);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => process.exit(130));

// ---------------------------------------------------------------------------------------------
// Pages

const offHost: string[] = [];

/** Only localhost is reachable; the dead save API is aborted; anything else is recorded and aborted. */
async function guard(page: Page): Promise<void> {
	await page.route('**/*', (route) => {
		const u = new URL(route.request().url());
		if (u.origin === DEAD_API) return route.abort();
		if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return route.continue();
		offHost.push(u.href);
		console.error(`mp-e2e: BLOCKED ${u.href} (only localhost is allowed)`);
		return route.abort();
	});
}

type Who = { name: string; skin: string };

async function newPage(ctx: BrowserContext, who: Who | null, label: string): Promise<Page> {
	const page = await ctx.newPage();
	page.on('pageerror', (e) => console.log(`   [${label}] pageerror ${e.message}`));
	page.on('console', (m) => {
		if (m.type() === 'error' && process.env.MP_E2E_VERBOSE) console.log(`   [${label}] console.error ${m.text()}`);
	});
	page.on('dialog', (d) => void d.accept());
	await guard(page);
	// esbuild's keepNames helper, referenced by functions passed to evaluate.
	await page.addInitScript('window.__name = (f) => f;');
	// Count WebSocket constructions (E7, the 4009 step). Resets on every document. Vite's own HMR
	// socket (to the dev server's port) is the harness, not the game: it is listed but not counted.
	await page.addInitScript((mcPort) => {
		const w = window as any;
		w.__wsCount = 0;
		w.__wsUrls = [];
		const Native = w.WebSocket;
		const Spy = function (this: unknown, ...a: unknown[]) {
			const url = String(a[0]);
			w.__wsUrls.push(url);
			const hmr = new URL(url, location.href).port === location.port && a[1] === 'vite-hmr';
			if (!hmr || url.includes(`:${mcPort}`)) w.__wsCount++;
			return new Native(...a);
		} as unknown as typeof WebSocket;
		(Spy as any).prototype = Native.prototype;
		for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) (Spy as any)[k] = Native[k];
		w.WebSocket = Spy;
	}, MC_PORT);
	// E11's label oracle: every string drawn with fillText on a 2D canvas (a Set: the minimap redraws
	// every frame, so a list would grow without bound).
	await page.addInitScript(() => {
		const w = window as any;
		w.__fillTexts = new Set<string>();
		for (const C of [w.CanvasRenderingContext2D, w.OffscreenCanvasRenderingContext2D]) {
			if (!C) continue;
			const native = C.prototype.fillText;
			C.prototype.fillText = function (this: unknown, text: unknown, ...rest: unknown[]) {
				w.__fillTexts.add(String(text));
				return native.call(this, text, ...rest);
			};
		}
	});
	// E18's toast oracle: the text of every toast shown since the document loaded (they fade after 6 s).
	await page.addInitScript(() => {
		const w = window as any;
		w.__toasts = [] as string[];
		new MutationObserver((recs) => {
			for (const r of recs) {
				for (const n of r.addedNodes) {
					if (!(n instanceof HTMLElement)) continue;
					for (const t of [n, ...n.querySelectorAll('.mp-toast-text')]) if (t.classList.contains('mp-toast-text')) w.__toasts.push(t.textContent ?? '');
				}
			}
		}).observe(document, { childList: true, subtree: true });
	});
	if (who) {
		await page.addInitScript(([n, s]) => {
			if (!localStorage.getItem('minicraft:v1:mp')) localStorage.setItem('minicraft:v1:mp', JSON.stringify({ name: n, skin: s, worldId: null }));
		}, [who.name, who.skin]);
	}
	return page;
}

/** Home → Multiplayer → the world → (duration) → Play; resolves when the world has streamed in. */
async function joinWorld(page: Page, base: string, worldId: string, durationLabel: string | null): Promise<void> {
	await page.goto(base);
	await page.click('#home-multi');
	await page.waitForSelector(`#mp-worlds .world-row[data-id="${worldId}"]`, { timeout: 20_000 });
	await page.click(`#mp-worlds .world-row[data-id="${worldId}"]`);
	if (durationLabel) await setDuration(page, durationLabel);
	await page.click('#mp-play');
	await waitInGame(page);
}

async function setDuration(page: Page, label: string): Promise<void> {
	for (let i = 0; i < 40; i++) {
		if ((await page.locator('#duration-value').innerText()).trim() === label) return;
		await page.click('#duration-minus');
	}
	throw new Error(`could not set the duration to ${label}`);
}

async function waitInGame(page: Page, timeout = 60_000): Promise<void> {
	await page.waitForFunction(() => (window as any).__mc?.mp != null, null, { timeout });
	await page.waitForFunction(() => (window as any).__mc.loop.stats.streamQueue === 0, null, { timeout });
}

const pos = (page: Page) => page.evaluate(() => [...(window as any).__mc.player.position] as [number, number, number]);
const dist3 = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const distXZ = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[2] - b[2]);

/** The block ids and predicates, loaded once per document from the dev server's own module. */
async function loadBlocks(page: Page): Promise<void> {
	await page.evaluate(async () => {
		const w = window as any;
		if (w.__blocks) return;
		const u = '/src/data/blocks.data.ts';
		w.__blocks = await import(/* @vite-ignore */ u);
	});
}

/** Stands the player on the ground of column (x, z), facing yaw 0; returns the feet position. */
async function standAt(page: Page, x: number, z: number): Promise<[number, number, number]> {
	await loadBlocks(page);
	return page.evaluate(([x, z]) => {
		const w = window as any;
		const { world, player, cam } = w.__mc;
		const B = w.__blocks;
		let y = world.height - 2;
		while (y > 1 && !(B.isSolid(world.getBlock(x, y, z)) && !B.isLiquid(world.getBlock(x, y, z)))) y--;
		player.position = [x + 0.5, y + 1, z + 0.5];
		player.vy = 0;
		cam.yaw = 0;
		cam.pitch = 0;
		return player.position as [number, number, number];
	}, [x, z]);
}

function chunksAround(x: number, z: number, r = 1): Array<[number, number]> {
	const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
	const out: Array<[number, number]> = [];
	for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) out.push([cx + dx, cz + dz]);
	return out;
}

const hashOf = (page: Page, chunks: Array<[number, number]>) =>
	page.evaluate((c) => (window as any).__mc.worldHash(c) as string | null, chunks);

/** Polls the pages' hashes until none changed for `quietMs`; returns the final hashes. */
async function untilQuiet(pages: Page[], chunks: Array<[number, number]>, quietMs: number, maxMs: number): Promise<Array<string | null>> {
	const t0 = Date.now();
	let last: Array<string | null> = [];
	let since = Date.now();
	while (Date.now() - t0 < maxMs) {
		const now = await Promise.all(pages.map((p) => hashOf(p, chunks)));
		if (now.some((h, i) => h !== last[i])) {
			last = now;
			since = Date.now();
		} else if (Date.now() - since >= quietMs) {
			return last;
		}
		await sleep(500);
	}
	throw new Error(`no quiet ${quietMs} ms window within ${maxMs} ms`);
}

/**
 * An inland surface cell (T3's rule: solid ground, no liquid within 10 blocks, two air cells above)
 * near (x0, z0), whose 3×3 chunks are loaded on every page and at least `awayFrom` chunks (Chebyshev)
 * from each chunk in `avoid`, and whose single-client reference settles.
 */
async function findSpot(
	pages: Page[],
	x0: number,
	z0: number,
	avoid: Array<[number, number]>,
	refFor: (s: { x: number; y: number; z: number }) => Promise<boolean>,
): Promise<{ x: number; y: number; z: number }> {
	for (const p of pages) await loadBlocks(p);
	const cands = await pages[0].evaluate(([x0, z0, avoid]) => {
		const w = window as any;
		const { world } = w.__mc;
		const B = w.__blocks;
		const out: Array<{ x: number; y: number; z: number }> = [];
		for (let r = 0; r <= 40 && out.length < 12; r += 3) {
			for (let dx = -r; dx <= r; dx += 3) for (const dz of r === 0 ? [0] : [-r, r]) {
				for (const [ax, az] of [[dx, dz], [dz, dx]]) {
					const x = Math.floor(x0) + ax, z = Math.floor(z0) + az;
					const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
					// Disjoint 3×3 neighbourhoods: another scenario's water never reaches this one's hash.
					if (avoid.some(([vx, vz]) => Math.max(Math.abs(vx - cx), Math.abs(vz - cz)) < 3)) continue;
					let loaded = true;
					for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (!world.getChunk(cx + i, cz + j)) loaded = false;
					if (!loaded) continue;
					let y = world.height - 2;
					while (y > 1 && world.getBlock(x, y, z) === 0) y--;
					const g = world.getBlock(x, y, z);
					if (!B.isSolid(g) || B.isLiquid(g)) continue;
					let wet = false;
					for (let a = -10; a <= 10 && !wet; a++) for (let b = -10; b <= 10 && !wet; b++) for (let c = -3; c <= 2; c++) {
						if (B.isLiquid(world.getBlock(x + a, y + c, z + b))) { wet = true; break; }
					}
					if (!wet && world.getBlock(x, y + 1, z) === 0 && world.getBlock(x, y + 2, z) === 0 && !out.some((o) => o.x === x && o.z === z)) out.push({ x, y: y + 1, z });
				}
			}
		}
		return out;
	}, [x0, z0, avoid] as const);
	for (const s of cands) {
		let loadedEverywhere = true;
		for (const p of pages.slice(1)) {
			const ok = await p.evaluate((c) => c.every(([cx, cz]) => (window as any).__mc.world.getChunk(cx, cz) !== undefined), chunksAround(s.x, s.z));
			if (!ok) loadedEverywhere = false;
		}
		if (!loadedEverywhere) continue;
		if (await refFor(s)) return s;
	}
	throw new Error(`no usable spot near (${Math.floor(x0)}, ${Math.floor(z0)}) among ${cands.length} candidates`);
}

/** The single-client reference, run in `page` against its current overlay (`base`). */
async function reference(page: Page, actions: unknown[], chunks: Array<[number, number]>, player: number[], baseVar: string): Promise<{ hash: string; settledAt: number; writes: number } | null> {
	return page.evaluate(([actions, chunks, player, baseVar]) => {
		const w = window as any;
		return w.__mc.refReplay(actions, { base: w[baseVar], chunks, player });
	}, [actions, chunks, player, baseVar] as const);
}

/** CIE76 ΔE between two sRGB colours. */
function deltaE(a: number[], b: number[]): number {
	const lab = (rgb: number[]) => {
		const [r, g, bl] = rgb.map((v) => {
			const c = v / 255;
			return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92;
		});
		const x = (r * 0.4124 + g * 0.3576 + bl * 0.1805) / 0.95047;
		const y = r * 0.2126 + g * 0.7152 + bl * 0.0722;
		const z = (r * 0.0193 + g * 0.1192 + bl * 0.9505) / 1.08883;
		const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
		return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
	};
	const p = lab(a), q = lab(b);
	return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
const hexRgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

// ---------------------------------------------------------------------------------------------
// E10: rendered skins. The oracle is the PNG itself, read with sharp, and the vanilla skin layout
// typed by hand below (not the rig's own tables).

type Rect = [number, number, number, number];
/** Skin px per world unit's inverse: the 32-px-tall model is 1.8 blocks. */
const SKIN_PX = 1.8 / 32;

/** A face to sample: the base rect, and the overlay rect drawn over it (vanilla 64×64 layout). */
type FaceRef = { mesh: string; face: 'front' | 'back'; base: Rect; overlay: Rect };
const FACES = {
	headFront: { mesh: 'head', face: 'front', base: [8, 8, 8, 8], overlay: [40, 8, 8, 8] },
	headBack: { mesh: 'head', face: 'back', base: [24, 8, 8, 8], overlay: [56, 8, 8, 8] },
	bodyFront: { mesh: 'body', face: 'front', base: [20, 20, 8, 12], overlay: [20, 36, 8, 12] },
	bodyBack: { mesh: 'body', face: 'back', base: [32, 20, 8, 12], overlay: [32, 36, 8, 12] },
	rightArmFront: { mesh: 'rightArm', face: 'front', base: [44, 20, 4, 12], overlay: [44, 36, 4, 12] },
	rightArmFrontSlim: { mesh: 'rightArm', face: 'front', base: [44, 20, 3, 12], overlay: [44, 36, 3, 12] },
	leftLegFront: { mesh: 'leftLeg', face: 'front', base: [20, 52, 4, 12], overlay: [4, 52, 4, 12] },
} satisfies Record<string, FaceRef>;

const skinCache = new Map<string, Uint8ClampedArray>();
/** A skin's 64×64 RGBA (a legacy 64×32 upgraded), decoded from `src/assets/skins/`. */
async function skinRgba(id: string): Promise<Uint8ClampedArray> {
	let px = skinCache.get(id);
	if (px) return px;
	const { data, info } = await sharp(join(ROOT, 'src/assets/skins', skinOf(id).file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	const raw = new Uint8ClampedArray(data.buffer, data.byteOffset, data.length);
	if (info.width !== 64 || (info.height !== 64 && info.height !== 32)) throw new Error(`${id}: ${info.width}×${info.height}`);
	px = info.height === 32 ? upgradeLegacySkin(raw) : new Uint8ClampedArray(raw);
	skinCache.set(id, px);
	return px;
}

/** The expected colour at a face's sample texel (x + ⌊w/2⌋, y + ⌊h/2⌋): the overlay's when it is opaque. */
async function skinPixel(id: string, f: FaceRef): Promise<number[]> {
	const px = await skinRgba(id);
	const at = (r: Rect) => {
		const i = ((r[1] + Math.floor(r[3] / 2)) * 64 + r[0] + Math.floor(r[2] / 2)) * 4;
		return [px[i], px[i + 1], px[i + 2], px[i + 3]];
	};
	const o = at(f.overlay);
	return (o[3] >= 128 ? o : at(f.base)).slice(0, 3);
}

/**
 * CSS px, on `viewer`'s canvas, of the centre of texel (x + ⌊w/2⌋, y + ⌊h/2⌋) of the named player's
 * face, pushed 0.001 outward. A face's rect runs left→right as seen from outside it: on the front
 * (−z) that is from the character's right (+x) to its left, on the back the other way, so that
 * texel sits (⌊w/2⌋ + ½ − w/2) px towards −x on the front, +x on the back, and ½ px down.
 */
async function facePixel(viewer: Page, name: string, f: FaceRef): Promise<{ x: number; y: number }> {
	const [w, h] = [f.base[2], f.base[3]];
	const dx = (Math.floor(w / 2) + 0.5 - w / 2) * SKIN_PX * (f.face === 'front' ? -1 : 1);
	const dy = -(Math.floor(h / 2) + 0.5 - h / 2) * SKIN_PX;
	return viewer.evaluate(async ([name, mesh, face, dx, dy]) => {
		const mc = (window as any).__mc;
		if (window.devicePixelRatio !== 1) throw new Error(`devicePixelRatio ${window.devicePixelRatio}`);
		let av: any = null;
		for (const a of mc.mp.remote.avatars.values()) if (a.name === name) av = a;
		if (!av) throw new Error(`no avatar named ${name}`);
		await mc.mp.remote.res.textures.ready(av.skin);
		const m = av.group.getObjectByName(mesh);
		if (!m) throw new Error(`${name} has no mesh ${mesh}`);
		const g = m.geometry;
		if (!g.boundingBox) g.computeBoundingBox();
		const bb = g.boundingBox;
		m.updateWorldMatrix(true, false);
		const p = m.position.clone().set(
			(bb.min.x + bb.max.x) / 2 + dx,
			(bb.min.y + bb.max.y) / 2 + dy,
			face === 'front' ? bb.min.z - 0.001 : bb.max.z + 0.001,
		);
		p.applyMatrix4(m.matrixWorld);
		const cam = mc.camera;
		cam.updateMatrixWorld();
		p.project(cam);
		const r = (document.querySelector('canvas') as HTMLCanvasElement).getBoundingClientRect();
		return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
	}, [name, f.mesh, f.face, dx, dy] as const);
}

/** A viewport screenshot (optionally saved), decoded to raw RGB(A). */
async function shot(page: Page, file?: string): Promise<(x: number, y: number) => number[]> {
	const buf = await page.screenshot(file ? { path: file } : {});
	const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
	return (x, y) => {
		const i = (Math.floor(y) * info.width + Math.floor(x)) * info.channels;
		return [data[i], data[i + 1], data[i + 2]];
	};
}

/** Flying, at (x, y, z) feet, looking along `yaw` with the given pitch. */
async function place(page: Page, p: number[], yaw: number, pitch = 0): Promise<void> {
	await page.evaluate(([x, y, z, yaw, pitch]) => {
		const mc = (window as any).__mc;
		mc.player.flying = true;
		mc.player.vy = 0;
		mc.player.position = [x, y, z];
		mc.cam.yaw = yaw;
		mc.cam.pitch = pitch;
	}, [p[0], p[1], p[2], yaw, pitch] as const);
}

/** The named player's pivot rotation.x on `viewer`, sampled every 50 ms for `ms`. */
async function sampleJoint(viewer: Page, name: string, pivot: string, ms: number): Promise<number[]> {
	return viewer.evaluate(async ([name, pivot, ms]) => {
		const mc = (window as any).__mc;
		let av: any = null;
		for (const a of mc.mp.remote.avatars.values()) if (a.name === name) av = a;
		if (!av) throw new Error(`no avatar named ${name}`);
		const out: number[] = [];
		const t = performance.now();
		// One sample per frame. Two pages share one software GL pipeline (about 100 ms a frame), and timers
		// starve behind the frames, so a 50 ms timer samples about every 150 ms and misses the peak.
		while (performance.now() - t < ms) {
			out.push(av.group.getObjectByName(pivot).rotation.x);
			await new Promise((r) => requestAnimationFrame(() => r(null)));
		}
		return out;
	}, [name, pivot, ms] as const);
}

// ---------------------------------------------------------------------------------------------
// The run

const A_WHO: Who = { name: 'Ana', skin: 'milo' };
const B_WHO: Who = { name: 'Bo', skin: 'jj' };

(async () => {
	if (!existsSync(SCRATCH)) mkdirSync(SCRATCH, { recursive: true });
	for (const p of [MC_PORT, VITE_PORT, VITE_DEAD_PORT]) {
		if (await portBusy(p)) throw new Error(`port ${p} is busy: stop that server yourself; this script never reuses or stops a server it did not start`);
	}
	serverBin = buildServer();
	if (want('E11') || want('E12') || want('E17')) {
		// The SDK bundle E11 and E12 load (spec §9 row 7: setup runs build:bot).
		const r = spawnSync('npm', ['run', 'build:bot'], { cwd: ROOT, stdio: 'inherit' });
		if (r.status !== 0) throw new Error('npm run build:bot failed');
	}
	dbDir = mkdtempSync(join(SCRATCH, 'mp-e2e-db-'));
	console.log(`mcserver ${serverBin}, DB ${dbDir}`);
	await startMc();
	startVite(VITE_PORT);
	await waitHttp(BASE);
	const created = await (await fetch(`${MP_URL}/worlds`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
		body: JSON.stringify({ name: 'E2E', seed: SEED, mustMine: false, gen: NEWEST_GEN_VERSION }),
	})).json() as { uuid: string };
	const WORLD = created.uuid;
	console.log(`world ${WORLD} (seed ${SEED})`);

	// Headless only: a headed window steals the user's focus (standing rule).
	// E14 (voice): a fake microphone (a beep) with no permission prompt, and raw host ICE candidates,
	// since headless Chromium cannot resolve the mDNS names it would otherwise hand out.
	const browser: Browser = await chromium.launch({
		headless: true,
		args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns', '--mute-audio'],
	});
	let ctxA = await browser.newContext({ viewport: { width: 960, height: 600 } });
	const ctxB = await browser.newContext({ viewport: { width: 960, height: 600 } });
	let A: Page | null = null;
	let B: Page | null = null;
	const needMp = ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E9', 'E10', 'E11', 'E13', 'E14', 'E15', 'E16', 'E18', '4009'].some(want);
	try {
		// ------------------------------------------------------------------ E7 (part 1)
		if (want('E7')) {
			await scenario('E7a', 'solo on the multiplayer build constructs no WebSocket', async () => {
				const ctx = await browser.newContext();
				const p = await newPage(ctx, null, 'solo');
				await soloPlay(p, BASE);
				const ws = await p.evaluate(() => (window as any).__wsCount as number);
				check(ws === 0, `Single Player → New World → Play: ${ws} WebSocket constructions (all sockets: ${JSON.stringify(await p.evaluate(() => (window as any).__wsUrls))})`);
				check(await p.evaluate(() => (window as any).__mc.mp === null), 'solo: no multiplayer session objects');
				check(await p.locator('#minimap').count() === 0, 'solo: no minimap');
				// The M map works in solo too (docs/map.md), with no friends on it.
				await p.keyboard.press('KeyM');
				await sleep(300);
				check(await p.evaluate(() => (window as any).__mc.map.isOpen() as boolean) && await p.locator('#world-map').isVisible(), 'solo: M opens the map');
				await p.keyboard.press('KeyM');
				await sleep(200);
				check(!(await p.evaluate(() => (window as any).__mc.map.isOpen() as boolean)), 'solo: M closes it');
				await ctx.close();
				// A browser that played the voice branch before the map has talk saved on M and no map key.
				const ctxOld = await browser.newContext();
				const old = await newPage(ctxOld, null, 'solo-old-keys');
				await old.addInitScript(() => {
					if (localStorage.getItem('minicraft:v1:options')) return;
					const k: Record<string, string> = {
						forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', jump: 'Space',
						slot1: 'Digit1', slot2: 'Digit2', slot3: 'Digit3', slot4: 'Digit4', slot5: 'Digit5',
						slot6: 'Digit6', slot7: 'Digit7', slot8: 'Digit8', slot9: 'Digit9',
						toggleFly: 'KeyF', flySpeedUp: 'Equal', flySpeedDown: 'Minus', ignite: 'KeyE',
						pickLightColor: 'KeyC', inventory: 'KeyI', cyclePickaxe: 'KeyP', toggleVoice: 'KeyM',
					};
					localStorage.setItem('minicraft:v1:options', JSON.stringify({ keybindings: k, currentLightColor: '#FFF5E0', maxDurationMin: null }));
				});
				await soloPlay(old, BASE);
				await old.keyboard.press('KeyM');
				await sleep(300);
				check(await old.evaluate(() => (window as any).__mc.map.isOpen() as boolean), 'solo, keys saved when talk was on M: M opens the map');
				await ctxOld.close();
			});
		}

		if (needMp) {
			A = await newPage(ctxA, A_WHO, 'A');
			await joinWorld(A, BASE, WORLD, '10 min');
			B = await newPage(ctxB, B_WHO, 'B');
			await joinWorld(B, BASE, WORLD, null);
			await sleep(1_500);
		}

		// ------------------------------------------------------------------ E1
		if (want('E1') && A && B) {
			const a = A, b = B;
			await scenario('E1', 'a placed block relays within 500 ms; a mined one comes back as air', async () => {
				const p = await pos(a);
				const cell = [Math.floor(p[0]) + 1, Math.floor(p[1]) + 3, Math.floor(p[2]) + 1];
				// Julien: "idk the world's name" — both screens say which world this is.
				for (const [who, pg] of [['A', a], ['B', b]] as const) {
					const label = (await pg.locator('#world-name').textContent())?.trim();
					check(label === 'E2E', `${who} shows the world's name top-left (got ${JSON.stringify(label)})`);
				}
				check(await b.evaluate((c) => (window as any).__mc.world.getBlock(c[0], c[1], c[2]), cell) === 0, `the cell (${cell}) starts as air on B`);
				await a.evaluate((c) => (window as any).__mc.world.setBlock(c[0], c[1], c[2], 1), cell);
				const t0 = Date.now();
				const seenAfter = await b.evaluate(async (c) => {
					const t = performance.now();
					while (performance.now() - t < 3000) {
						if ((window as any).__mc.world.getBlock(c[0], c[1], c[2]) === 1) return performance.now() - t;
						await new Promise((r) => setTimeout(r, 10));
					}
					return -1;
				}, cell);
				const wall = Date.now() - t0;
				check(seenAfter >= 0 && wall <= 500, `B sees A's stone after ${wall} ms (B's own clock ${seenAfter.toFixed(0)} ms), limit 500 ms`);
				await b.evaluate((c) => (window as any).__mc.world.setBlock(c[0], c[1], c[2], 0), cell);
				const air = await a.evaluate(async (c) => {
					const t = performance.now();
					while (performance.now() - t < 3000) {
						if ((window as any).__mc.world.getBlock(c[0], c[1], c[2]) === 0) return performance.now() - t;
						await new Promise((r) => setTimeout(r, 10));
					}
					return -1;
				}, cell);
				check(air >= 0, `A sees air after B mines it (${air.toFixed(0)} ms)`);
			});
		}

		// ------------------------------------------------------------------ E9
		if (want('E9') && A && B) {
			const a = A, b = B;
			await scenario('E9', "A mines a block: B sees it crack stage by stage, then air, and the cracks go away", async () => {
				// Hang A in the air (flying) so the aimed cell has only air around it; aim straight ahead (yaw 0 → −z).
				// The block is stone (id 3, 1.2 s by hand): grass (0.3 s) is over before a slow friend's second frame.
				const cell = await a.evaluate(() => {
					const mc = (window as any).__mc;
					mc.player.flying = true;
					const p = mc.player.position;
					mc.player.position = [Math.floor(p[0]) + 0.5, Math.min(mc.world.height - 8, Math.floor(p[1]) + 20), Math.floor(p[2]) + 0.5];
					mc.cam.yaw = 0; mc.cam.pitch = 0;
					const e = mc.player.eyePosition();
					return [Math.floor(e[0]), Math.floor(e[1]), Math.floor(e[2]) - 2];
				});
				await a.evaluate((c) => (window as any).__mc.world.setBlock(c[0], c[1], c[2], 3), cell);
				// B must have the stone before A starts, or B's "block changed" rule ends the mine at once.
				check(await b.evaluate(async (c) => {
					const t = performance.now();
					while (performance.now() - t < 3000) {
						if ((window as any).__mc.world.getBlock(c[0], c[1], c[2]) === 3) return true;
						await new Promise((r) => setTimeout(r, 10));
					}
					return false;
				}, cell), `B has A's stone at (${cell})`);
				await a.evaluate(() => (window as any).__mc.loop.setLeftMouseDown(true));
				// Watch B: the friend's crack key appears, its stage climbs, then the cell turns to air and the key goes.
				const seen = await b.evaluate(async (c) => {
					const mc = (window as any).__mc;
					const stages = new Set<number>();
					let sawCrack = false, air = false, clearedAfterAir = false;
					const t = performance.now();
					while (performance.now() - t < 15000) {
						const keys: string[] = mc.cracks.keys().filter((k: string) => k.startsWith('p:'));
						if (keys.length > 0) {
							sawCrack = true;
							const mesh = (mc.cracks as any).meshes.get(keys[0]);
							const i = (mc.cracks as any).materials.indexOf(mesh.material);
							stages.add(i);
						}
						if (mc.world.getBlock(c[0], c[1], c[2]) === 0) air = true;
						if (air && keys.length === 0) { clearedAfterAir = true; break; }
						await new Promise((r) => requestAnimationFrame(() => r(null))); // one look per drawn frame (timers starve behind frames)
					}
					return { sawCrack, stages: [...stages].sort((x, y) => x - y), air, clearedAfterAir };
				}, cell);
				await a.evaluate(() => (window as any).__mc.loop.setLeftMouseDown(false));
				check(seen.sawCrack, "B draws a crack on the block A is mining");
				check(seen.stages.length >= 3, `B's crack advances through stages (saw ${JSON.stringify(seen.stages)})`);
				check(seen.air, 'B sees the block turn to air when A finishes');
				check(seen.clearedAfterAir, "B's crack is gone once the block is air");
				check(await a.evaluate(() => (window as any).__mc.cracks.keys().includes('local')) === false, "A's own crack is gone after the break");
			});
		}

		// ------------------------------------------------------------------ E14
		if (want('E14') && A && B) {
			const a = A, b = B;
			await scenario('E14', 'voice is opt-in from the game menu; once both opt in, V streams each way; a newcomer connects only after opting in; a replaced tab hangs up; opting out hangs up', async () => {
				type Row = { id: string; voice: string; name: string; icon: string };
				const rows = (pg: Page) => pg.$$eval('#player-list .player-row', (els) => els.map((e) => ({
					id: (e as HTMLElement).dataset.id!, voice: (e as HTMLElement).dataset.voice!,
					name: e.querySelector('.player-name')!.textContent!, icon: e.querySelector('.player-voice')!.textContent!,
				}))) as Promise<Row[]>;
				const iconOf = async (pg: Page, name: string) => (await rows(pg)).find((r) => r.name === name)?.icon;
				const hasMesh = (pg: Page) => pg.evaluate(() => (window as any).__mc.mp.voice !== null);
				const states = (pg: Page) => pg.evaluate(() => ((window as any).__mc.mp.voice?.peerStates() ?? []) as Array<{ id: number; offerer: boolean; state: string }>);
				const inbound = (pg: Page) => pg.evaluate(() => ((window as any).__mc.mp.voice?.inboundAudio() ?? Promise.resolve([])) as Promise<Array<{ id: number; bytes: number; energy: number }>>);
				const until = async (what: string, f: () => Promise<boolean>, ms = 15_000) => {
					const t = Date.now();
					while (Date.now() - t < ms) {
						if (await f()) return true;
						await sleep(100);
					}
					return check(false, `timed out: ${what}`);
				};
				const isPaused = (pg: Page) => pg.evaluate(() => (window as any).__mc.pause.isOpen() as boolean);
				/** Esc → "Talk to friends" → back to the game. Returns the switch's label after the click. */
				const menuVoice = async (pg: Page, shot?: string): Promise<string> => {
					await pg.evaluate(() => document.exitPointerLock());
					if (!(await isPaused(pg))) await pg.keyboard.press('Escape');
					await until('the game menu opens', () => isPaused(pg), 5_000);
					await pg.click('#pause-voice');
					const label = (await pg.locator('#pause-voice').textContent()) ?? '';
					if (shot) await pg.screenshot({ path: join(SCRATCH, shot) });
					await pg.click('#pause-resume');
					await until('the game menu closes', async () => !(await isPaused(pg)), 5_000);
					return label;
				};
				/**
				 * V (the voice key) in the game. Headless Chromium has one pointer lock for all pages: another page taking it
				 * unlocks this one, which opens its game menu, and the menu (rightly) swallows the key. Resume first.
				 */
				const pressV = async (pg: Page) => {
					if (await isPaused(pg)) {
						await pg.click('#pause-resume');
						await until('back in the game', async () => !(await isPaused(pg)), 5_000);
					}
					await pg.keyboard.press('KeyV');
				};
				const audioGrows = async (pg: Page, from: number, ms = 2_000) => {
					const p0 = (await inbound(pg)).find((x) => x.id === from);
					await sleep(ms);
					const p1 = (await inbound(pg)).find((x) => x.id === from);
					return { bytes: (p1?.bytes ?? 0) - (p0?.bytes ?? 0), energy: p1?.energy ?? 0 };
				};
				/** Your own row comes first and carries your player id. */
				const idOf = async (pg: Page) => Number((await rows(pg))[0].id);
				const [ida, idb] = [await idOf(a), await idOf(b)];

				// Off by default: no connection at all, every row 🔇, and M only points to the menu.
				check(!(await hasMesh(a)) && !(await hasMesh(b)), 'voice starts off on both screens: no WebRTC at all');
				const ra = await rows(a), rb = await rows(b);
				check(ra.map((r) => r.name).join(',') === 'Ana,Bo' && rb.map((r) => r.name).join(',') === 'Bo,Ana', `lists: A ${ra.map((r) => r.name)}, B ${rb.map((r) => r.name)}`);
				check([...ra, ...rb].every((r) => r.voice === 'off' && r.icon === '🔇'), 'everyone shows 🔇 (voice off)');
				check(await a.locator('#player-list .player-row canvas.player-face').count() === 2, 'each row has a face canvas');
				await pressV(a);
				check(await until('the hint toast', () => a.evaluate(() => document.body.innerText.includes('in the menu (Esc) first'))), 'V with voice off: "Turn on “Talk to friends” in the menu (Esc) first"');
				check(!(await hasMesh(a)) && (await rows(a))[0].icon === '🔇', 'V with voice off changes nothing');

				// A opts in from the game menu: A can hear (🔈), but B is not in, so nothing connects yet.
				check((await menuVoice(a, 'e14-game-menu.png')) === 'Talk to friends: On', "A's game menu switch reads On after the click");
				check(await until('B sees Ana 🔈', async () => (await iconOf(b, 'Ana')) === '🔈'), "B's list shows Ana 🔈 (voice on, mic off)");
				check((await rows(a))[0].icon === '🔈', "A's own row is 🔈");
				await sleep(1_000);
				check((await states(a)).length === 0, 'A makes no connection to B, who has voice off');
				check(await a.evaluate(() => localStorage.getItem('minicraft:v1:voice')) === '{"enabled":true}', "A's choice is remembered on this device");

				// B opts in: B calls A (the newly ready one drives), and the lower id still offers.
				await menuVoice(b);
				const connected = await until('A and B connected', async () => {
					const [sa, sb] = [await states(a), await states(b)];
					return sa.length === 1 && sb.length === 1 && sa[0].state === 'connected' && sb[0].state === 'connected';
				});
				if (connected) {
					const [sa, sb] = [await states(a), await states(b)];
					check(sa[0].offerer && !sb[0].offerer, `the lower id (A) offered: A ${JSON.stringify(sa)}, B ${JSON.stringify(sb)}`);
				}
				const silent = await audioGrows(b, ida, 1_000);
				check(silent.bytes < 2_000, `with A's microphone off, B receives (almost) no audio: +${silent.bytes} bytes`);

				await pressV(a);
				check(await until("A's own row 🔊", async () => (await rows(a))[0].voice === 'on'), "V: A's own row turns 🔊");
				check(await until('B sees Ana 🔊', async () => (await iconOf(b, 'Ana')) === '🔊'), "B's list shows Ana 🔊");
				const ab = await audioGrows(b, ida);
				check(ab.bytes > 1_000 && ab.energy > 0, `B receives A's audio: +${ab.bytes} bytes, energy ${ab.energy.toFixed(4)}`);
				check(await b.locator('audio[data-voice-peer]').count() === 1, 'B plays it through one <audio> element');
				await b.screenshot({ path: join(SCRATCH, 'e14-player-list.png') });

				// The other way: the answerer's microphone reaches the offerer.
				await pressV(b);
				check(await until('A sees Bo 🔊', async () => (await iconOf(a, 'Bo')) === '🔊'), "B's V: A's list shows Bo 🔊");
				const ba = await audioGrows(a, idb);
				check(ba.bytes > 1_000 && ba.energy > 0, `A receives B's audio: +${ba.bytes} bytes, energy ${ba.energy.toFixed(4)}`);

				// A newcomer with voice off sees both talking but gets no connection; once it opts in, it hears both at once.
				const ctxC = await browser.newContext({ viewport: { width: 960, height: 600 } });
				const c = await newPage(ctxC, { name: 'Cy', skin: 'mikey' }, 'C');
				await joinWorld(c, BASE, WORLD, null);
				const rc = await rows(c);
				check(rc.map((r) => `${r.name}${r.icon}`).join(' ') === 'Cy🔇 Ana🔊 Bo🔊', `C's list from welcome: ${rc.map((r) => `${r.name}${r.icon}`).join(' ')}`);
				await sleep(1_000);
				check(!(await hasMesh(c)) && (await states(a)).length === 1 && (await states(b)).length === 1, 'nobody connects to C while C has voice off');
				await menuVoice(c);
				check(await until('C connected to both', async () => {
					const sc = await states(c);
					return sc.length === 2 && sc.every((x) => x.state === 'connected');
				}), 'C opts in and connects to A and B');
				for (const from of [ida, idb]) {
					const g = await audioGrows(c, from);
					check(g.bytes > 1_000 && g.energy > 0, `C hears player ${from} at once: +${g.bytes} bytes`);
				}

				// C's tab is replaced (the same player opens the game again, voice remembered): the old tab hangs up.
				await pressV(c);
				check(await until('C streaming', () => c.evaluate(() => (window as any).__mc.mp.voice?.isOn() === true)), 'C streams');
				const ctxC2 = await browser.newContext({ viewport: { width: 960, height: 600 }, storageState: await ctxC.storageState() });
				const c2 = await newPage(ctxC2, null, 'C2');
				await joinWorld(c2, BASE, WORLD, null);
				check(await until('old C tab hung up', async () => !(await hasMesh(c))), 'the replaced tab hangs up and releases its microphone');
				check(await until('C2 has voice on', () => hasMesh(c2)), 'the new tab remembers voice is on');
				check(await until('Cy 🔈 for A', async () => (await iconOf(a, 'Cy')) === '🔈'), 'the others see Cy 🔈 (back to mic off)');
				check(await until('C2 connected to both', async () => {
					const s2 = await states(c2);
					return s2.length === 2 && s2.every((x) => x.state === 'connected');
				}), 'the new tab connects to A and B');

				// C leaves: its row, connection and <audio> go away on A and B.
				await ctxC.close();
				await ctxC2.close();
				for (const [who, pg] of [['A', a], ['B', b]] as const) {
					check(await until(`${who} forgets C`, async () => (await rows(pg)).length === 2 && (await states(pg)).length === 1
						&& await pg.locator('audio[data-voice-peer]').count() === 1), `${who}: C's row, connection and <audio> are gone`);
				}

				// M again stops the audio, and the row goes back to 🔈.
				await pressV(a);
				check(await until('B sees Ana 🔈', async () => (await iconOf(b, 'Ana')) === '🔈'), "V again: B's list shows Ana 🔈");
				await sleep(500);
				const stopped = await audioGrows(b, ida, 1_500);
				check(stopped.bytes < 1_000, `after V again, A's audio stops reaching B: +${stopped.bytes} bytes in 1.5 s`);

				// B opts out while talking: hung up on both sides, B shows 🔇, and B's microphone is released.
				check((await menuVoice(b)) === 'Talk to friends: Off', "B's switch reads Off");
				check(await until('A sees Bo 🔇', async () => (await iconOf(a, 'Bo')) === '🔇'), "A's list shows Bo 🔇");
				check(await until('A hung up on B', async () => (await states(a)).length === 0 && await a.locator('audio[data-voice-peer]').count() === 0), "A closes the connection and <audio> to B");
				check(!(await hasMesh(b)), 'B has no voice connection left');

				// Put the shared pages back as they were for later scenarios: voice off on A too.
				await menuVoice(a);
				check(!(await hasMesh(a)), 'A turns voice off again');
			});
		}

		// ------------------------------------------------------------------ E15
		if (want('E15') && A && B) {
			const a = A, b = B;
			await scenario('E15', 'the M map: opens full screen without the pause menu, shows the explored world and B, zooms and drags, Esc closes', async () => {
				const mapOpen = (pg: Page) => pg.evaluate(() => (window as any).__mc.map.isOpen() as boolean);
				const view = (pg: Page) => pg.evaluate(() => (window as any).__mc.map.view() as { cx: number; cz: number; scale: number });
				const paused = (pg: Page) => pg.evaluate(() => (window as any).__mc.pause.isOpen() as boolean);
				if (await paused(a)) {
					await a.click('#pause-resume');
					await sleep(300);
				}
				const me = await a.evaluate(() => (window as any).__mc.player.position as number[]);
				await a.keyboard.press('KeyM');
				await sleep(300);
				check(await mapOpen(a) && await a.locator('#world-map').isVisible(), 'M opens the full-screen map');
				check(!(await paused(a)), 'freeing the mouse for the map does not open the game menu');
				const v0 = await view(a);
				check(Math.abs(v0.cx - me[0]) < 1 && Math.abs(v0.cz - me[2]) < 1, `the map opens centred on the player (${v0.cx.toFixed(1)}, ${v0.cz.toFixed(1)} vs ${me[0].toFixed(1)}, ${me[2].toFixed(1)})`);
				const [pcx, pcz] = [Math.floor(me[0] / 16), Math.floor(me[2] / 16)];
				check(await a.evaluate(([x, z]) => (window as any).__mc.map.explored(x, z) as boolean, [pcx, pcz]), "the player's own chunk is explored");
				check(!(await a.evaluate(() => (window as any).__mc.map.explored(31, 0) && (window as any).__mc.map.explored(0, 31) && (window as any).__mc.map.explored(31, 31))), 'far corners are not loaded');
				// The whole world is generated in a worker from the seed: every chunk gets drawn.
				const tGen = Date.now();
				await a.waitForFunction(() => (window as any).__mc.map.generated() === 1024, null, { timeout: 90_000 });
				console.log(`   the whole world was drawn ${Date.now() - tGen} ms after the map opened`);
				check(await a.evaluate(() => [[0, 0], [31, 0], [0, 31], [31, 31]].every(([x, z]) => (window as any).__mc.map.drawn(x, z))), 'the far corners show terrain, not fog');
				check(await a.locator('.world-map-progress').innerText() === '', 'the "Drawing the whole world…" label is gone once done');
				await sleep(300);
				const shot = await a.screenshot({ path: join(SCRATCH, 'e15-map.png') });
				check(shot.length > 10_000, 'map screenshot taken');
				// B's marker: its name is drawn on the map canvas.
				check(await a.evaluate(() => (window as any).__fillTexts.has('Bo')), "B's name is drawn on A's map");

				await a.mouse.move(300, 200);
				await a.mouse.wheel(0, -300);
				await sleep(200);
				const v1 = await view(a);
				check(v1.scale > v0.scale, `scrolling up zooms in (${v0.scale.toFixed(2)} → ${v1.scale.toFixed(2)})`);
				await a.mouse.move(480, 300);
				await a.mouse.down();
				await a.mouse.move(380, 250, { steps: 5 });
				await a.mouse.up();
				const v2 = await view(a);
				check(v2.cx > v1.cx && v2.cz > v1.cz, `dragging left and up moves the view east and south (${v1.cx.toFixed(1)},${v1.cz.toFixed(1)} → ${v2.cx.toFixed(1)},${v2.cz.toFixed(1)})`);
				const pos0 = await a.evaluate(() => [...(window as any).__mc.player.position]);
				await a.keyboard.down('KeyW');
				await sleep(400);
				await a.keyboard.up('KeyW');
				const pos1 = await a.evaluate(() => [...(window as any).__mc.player.position]);
				check(Math.hypot(pos1[0] - pos0[0], pos1[2] - pos0[2]) < 0.01, 'W does not walk while the map is up');
				for (let i = 0; i < 8; i++) await a.click('#world-map-out');
				await sleep(200);
				const vOut = await view(a);
				check(vOut.scale < 1.2, `− zooms out to the whole world (scale ${vOut.scale.toFixed(2)})`);
				await a.screenshot({ path: join(SCRATCH, 'e15-map-world.png') });
				check(await a.evaluate(() => {
					// A pixel near the far corner of the screen-sized whole-world view is terrain, not fog.
					const c = document.querySelector('.world-map-canvas') as HTMLCanvasElement;
					const d = c.getContext('2d')!.getImageData(Math.round(c.width * 0.5 - c.height * 0.4), Math.round(c.height * 0.12), 1, 1).data;
					return !(d[0] === 46 && d[1] === 52 && d[2] === 62) && !(d[0] === 56 && d[1] === 63 && d[2] === 75);
				}), 'zoomed out, the far north-west of the world is drawn terrain');
				await a.click('#world-map-me');
				const v3 = await view(a);
				check(Math.abs(v3.cx - pos1[0]) < 1 && Math.abs(v3.cz - pos1[2]) < 1, '◎ centres the map on the player again');

				await a.keyboard.press('Escape');
				await sleep(300);
				check(!(await mapOpen(a)) && !(await a.locator('#world-map').isVisible()), 'Esc closes the map');
				check(!(await paused(a)), 'closing the map with Esc does not open the game menu');

				// AZERTY: the key labelled M sits on QWERTY's ; and types "m"; the key at QWERTY's M types ",".
				const azerty = (pg: Page, code: string, key: string) => pg.evaluate(([c, k]) => {
					window.dispatchEvent(new KeyboardEvent('keydown', { code: c, key: k, bubbles: true }));
					window.dispatchEvent(new KeyboardEvent('keyup', { code: c, key: k, bubbles: true }));
				}, [code, key]);
				if (await paused(b)) {
					await b.click('#pause-resume');
					await sleep(300);
				}
				await azerty(b, 'KeyM', ',');
				await sleep(200);
				check(!(await mapOpen(b)), 'AZERTY: the "," key (QWERTY M position) does not open the map');
				await azerty(b, 'Semicolon', 'm');
				await sleep(200);
				check(await mapOpen(b), 'AZERTY: the key labelled M opens the map');
				await azerty(b, 'Semicolon', 'm');
				await sleep(200);
				check(!(await mapOpen(b)), 'AZERTY: and closes it');

				// M behind the I screen does nothing; M again on the map closes it.
				await b.keyboard.press('KeyI');
				await sleep(200);
				await b.keyboard.press('KeyM');
				await sleep(200);
				check(!(await mapOpen(b)), 'M with the inventory open does not open the map');
				// The I screen's search box has the focus, so I and M typed into it: the first Esc clears the
				// text, the next one closes the screen.
				for (let i = 0; i < 3 && await b.evaluate(() => document.activeElement?.tagName === 'INPUT'); i++) {
					await b.keyboard.press('Escape');
					await sleep(200);
				}
				if (await paused(b)) {
					await b.click('#pause-resume');
					await sleep(300);
				}
				await b.keyboard.press('KeyM');
				await sleep(200);
				const opened = await mapOpen(b);
				await b.keyboard.press('KeyM');
				await sleep(200);
				check(opened && !(await mapOpen(b)), 'M opens the map and M closes it');
			});
		}

		// ------------------------------------------------------------------ E18 (kingdoms)
		// After E15 and before E10: A's kingdom ends inside the scenario (A mines its treasure back) and both players are
		// put back where they stood, so no later scenario meets a kingdom. A rejoins in the middle (Review Focus 4).
		if (want('E18') && A && B) {
			const b = B;
			await scenario('E18', "kingdoms: A's treasure claims a kingdom; B cannot mine, place or write in it (a raw write is denied and restored); B's overlapping treasure is refused; a quick rejoin keeps A at 0; A mines it back with an iron pickaxe and the kingdom ends", async () => {
				const a = A!;
				const T = 1009;
				const RED = 0xff3030;
				const CANVAS = '#app > canvas[data-engine]';
				const DOWN = -Math.PI / 2 + 0.01;
				const HOLD = 5_000;
				const wrapX = (x: number) => ((x % 512) + 512) % 512;
				/** Pointer lock on the game canvas: the right-click needs it, and the Esc menu a lost lock opens pauses the loop. */
				const lock = async (pg: Page): Promise<boolean> => {
					const locked = () => pg.evaluate((sel) => document.pointerLockElement === document.querySelector(sel), CANVAS);
					if (await locked()) return true;
					await sleep(300); // a lost lock opens the Esc menu 150 ms later
					if (await pg.locator('#pause-resume').isVisible()) await pg.click('#pause-resume');
					else await pg.locator(CANVAS).click();
					return pg.waitForFunction((sel) => document.pointerLockElement === document.querySelector(sel), CANVAS, { timeout: 5_000 }).then(() => true, () => false);
				};
				const rightClick = async (pg: Page) => {
					await pg.mouse.down({ button: 'right' });
					await pg.mouse.up({ button: 'right' });
				};
				const blockAt = (pg: Page, c: number[]) => pg.evaluate((c) => (window as any).__mc.world.getBlock(c[0], c[1], c[2]) as number, c);
				const waitBlock = (pg: Page, c: number[], id: number, ms = 5_000) =>
					pg.waitForFunction(([x, y, z, id]) => (window as any).__mc.world.getBlock(x, y, z) === id, [c[0], c[1], c[2], id] as const, { timeout: ms }).then(() => true, () => false);
				const treasures = (pg: Page) => pg.evaluate(() => ((window as any).__mc.player.inventory.treasure_block ?? 0) as number);
				const kingdomsOf = (pg: Page) => pg.evaluate(() => ((window as any).__mc.mp.kingdoms.all() as any[]).map((k) => ({ owner: k.owner as string, name: k.name as string, x: k.x as number, y: k.y as number, z: k.z as number, box: [...k.box] as number[] })));
				const isRed = (pg: Page) => pg.evaluate(() => (window as any).__mc.highlight.borderMaterial.color.getHex() as number).then((h) => h === RED);
				const select = (pg: Page, id: number) => pg.evaluate((id) => {
					const mc = (window as any).__mc;
					let s = mc.player.hotbar.indexOf(id);
					if (s < 0) {
						// A slot that is not the treasure's, which then holds `id`.
						s = mc.player.hotbar.findIndex((b: number) => b !== 1009);
						mc.player.hotbar[s] = id;
					}
					mc.player.selected = s;
					mc.syncHotbar();
				}, id);
				/** The top block of column (x, z) when it is solid, mineable and not a liquid; else null. */
				const surface = (pg: Page, x: number, z: number) => pg.evaluate(([x, z]) => {
					const w = window as any;
					const { world } = w.__mc;
					const B = w.__blocks;
					let y = world.height - 2;
					while (y > 1 && world.getBlock(x, y, z) === 0) y--;
					const id = world.getBlock(x, y, z);
					return B.isSolid(id) && !B.isLiquid(id) && (B.BLOCKS[id]?.hardness ?? 0) > 0 ? [x, y, z] : null;
				}, [x, z] as const);
				const surfaceNear = async (pg: Page, x: number, z: number, ok: (c: number[]) => boolean = () => true): Promise<number[]> => {
					for (const dz of [0, 1, -1, 2, -2, 3, -3]) {
						const c = await surface(pg, x, z + dz);
						if (c && ok(c)) return c;
					}
					throw new Error(`no mineable surface near (${x}, ${z})`);
				};
				/** Flying 2 blocks above `c`, looking straight down at its top face; then a moment for the loop to aim. */
				const above = async (pg: Page, c: number[]) => {
					await place(pg, [c[0] + 0.5, c[1] + 2, c[2] + 0.5], 0, DOWN);
					await sleep(300);
				};
				/** Holds the left button (the loop's own input, as E9) for `ms` or until `c` is air; true if a mine (a crack) ever started. */
				const holdMine = (pg: Page, c: number[], ms: number) => pg.evaluate(async ([x, y, z, ms]) => {
					const mc = (window as any).__mc;
					let started = false;
					mc.loop.setLeftMouseDown(true);
					const t = performance.now();
					while (performance.now() - t < ms && mc.world.getBlock(x, y, z) !== 0) {
						if (mc.loop.miningInfo()) started = true;
						await new Promise((r) => setTimeout(r, 30));
					}
					mc.loop.setLeftMouseDown(false);
					return started;
				}, [c[0], c[1], c[2], ms] as const);
				const saved = async (p: Page) => p.evaluate(() => {
					const mc = (window as any).__mc;
					return { at: [...mc.player.position] as number[], yaw: mc.cam.yaw as number, pitch: mc.cam.pitch as number, flying: !!mc.player.flying };
				});
				const restore = (p: Page, o: Awaited<ReturnType<typeof saved>>) => p.evaluate((o) => {
					const mc = (window as any).__mc;
					mc.player.position = o.at;
					mc.player.vy = 0;
					mc.player.flying = o.flying;
					mc.cam.yaw = o.yaw;
					mc.cam.pitch = o.pitch;
				}, o);
				await loadBlocks(a);
				await loadBlocks(b);
				const [a0, b0] = [await saved(a), await saved(b)];
				const cleanup: Array<() => Promise<unknown>> = [];
				try {
					// 1. The grant: one treasure block each, on the hotbar, with the first-time hint.
					for (const [who, pg] of [['A', a], ['B', b]] as const) {
						const on = await pg.waitForFunction(() => (window as any).__mc.mp.kingdoms?.enabled === true, null, { timeout: 5_000 }).then(() => true, () => false);
						check(on, `${who}'s kingdom store is on (the server sent welcome.kingdoms)`);
						if (!on) return;
						const g = await pg.evaluate(() => {
							const mc = (window as any).__mc;
							return { n: (mc.player.inventory.treasure_block ?? 0) as number, bar: mc.player.hotbar.includes(1009) as boolean, toasts: (window as any).__toasts as string[] };
						});
						check(g.n === 1 && g.bar, `${who} was given one Treasure Block, on the hotbar (count ${g.n}, on the bar: ${g.bar})`);
						check(g.toasts.includes('You have a Treasure Block! Place it to make your kingdom.'), `${who} saw the first-time hint (${JSON.stringify(g.toasts)})`);
					}

					// 2. A gets an iron pickaxe (tier 4, a 3×3 area) through the cheat path, then idles > 5 s: its extras are sent.
					check(await lock(a), 'A has pointer lock');
					await a.keyboard.press('KeyI');
					await a.keyboard.type('I am Mole Man');
					await a.keyboard.press('Enter');
					await a.keyboard.press('Escape');
					const tools0 = await a.evaluate(() => ({ ...(window as any).__mc.player.tools }));
					check(tools0.equipped === 4, `the cheat equips A's iron pickaxe (${JSON.stringify(tools0)})`);
					await sleep(6_000);

					// 3. A places its treasure with a real right-click, looking down at the ground 4 blocks away.
					const feet = await pos(a);
					const ground = await standAt(a, Math.floor(feet[0]) + 4, Math.floor(feet[2]) + 4);
					const K = [Math.floor(ground[0]), Math.floor(ground[1]), Math.floor(ground[2])];
					await select(a, T);
					await place(a, [ground[0], ground[1] + 1, ground[2]], 0, DOWN);
					check(await blockAt(a, K) === 0, `the treasure's cell ${K} is air before placing`);
					check(await lock(a), 'A has pointer lock on the game canvas');
					await sleep(300);
					await rightClick(a);
					const tPlace = Date.now();
					check(await waitBlock(a, K, T, 2_000), `A's treasure block is at ${K}`);
					check(await waitBlock(b, K, T), 'B sees the treasure block');
					await b.waitForFunction((name) => ((window as any).__mc.mp.kingdoms.all() as any[]).some((k) => k.name === name), A_WHO.name, { timeout: 5_000 }).catch(() => undefined);
					const kb = (await kingdomsOf(b)).find((k) => k.name === A_WHO.name);
					check(!!kb && kb.x === K[0] && kb.y === K[1] && kb.z === K[2], `B's page reports the Kingdom of Ana, centred on the treasure (${JSON.stringify(kb)})`);
					const aNow = await a.evaluate(() => ({ n: ((window as any).__mc.player.inventory.treasure_block ?? 0) as number, toasts: (window as any).__toasts as string[] }));
					check(aNow.n === 0, `placing spent A's treasure (count ${aNow.n})`);
					check(aNow.toasts.includes('You made the Kingdom of Ana!'), `A is told "You made the Kingdom of Ana!" (${JSON.stringify(aNow.toasts)})`);
					if (!kb) return;
					const box = kb.box;
					const inBox = (c: number[]) => {
						const x = wrapX(c[0]);
						const inX = box[0] <= box[3] ? x >= box[0] && x <= box[3] : x >= box[0] || x <= box[3];
						return inX && c[1] >= box[1] && c[1] <= box[4] && c[2] >= box[2] && c[2] <= box[5];
					};

					// 4. Review Focus 4: A leaves before its 5 s extras send (the stash dropped, so only the server's stale count
					// of 1 comes back) and rejoins: the kingdom wins, the count is 0.
					const sinceMs = Date.now() - tPlace;
					await a.evaluate(() => sessionStorage.removeItem('mp:extras'));
					check(sinceMs < 4_000, `A leaves ${sinceMs} ms after placing, before its extras are sent (5 s)`);
					await joinWorld(a, BASE, WORLD, '10 min');
					await loadBlocks(a);
					const back = await a.evaluate(() => {
						const mc = (window as any).__mc;
						return { n: (mc.player.inventory.treasure_block ?? 0) as number, mine: (mc.mp.kingdoms.mine()?.name ?? null) as string | null, tools: { ...mc.player.tools } };
					});
					check(back.n === 0, `after the quick rejoin A holds no treasure block (count ${back.n})`);
					check(back.mine === A_WHO.name, `and A's kingdom is still there (${back.mine})`);
					check(back.tools.equipped === 4, `and A still has the iron pickaxe equipped (${JSON.stringify(back.tools)})`);

					// 5. The force field and the map label, on B (screenshots).
					check(await lock(b), 'B has pointer lock');
					await select(b, await b.evaluate(() => (window as any).__blocks.BLOCK_BY_NAME.stone.id as number));
					// South of the box and above its top, looking down at it (yaw 0 faces −z), clear of the trees.
					await place(b, [K[0] + 0.5, box[4] + 10, box[5] + 18.5], 0, -0.6);
					await sleep(1_000);
					check(await b.evaluate((o) => !!(window as any).__mc.mp.fields.meshOf(o), kb.owner), "B draws Ana's force field");
					await b.screenshot({ path: join(SCRATCH, 'e18-field.png') });
					await b.evaluate(() => (window as any).__fillTexts.clear());
					await b.keyboard.press('KeyM');
					await sleep(800);
					check(await b.evaluate(() => (window as any).__mc.map.isOpen() as boolean), 'B opens the map');
					await b.screenshot({ path: join(SCRATCH, 'e18-map.png') });
					check(await b.evaluate(() => (window as any).__fillTexts.has('Kingdom of Ana') as boolean), 'the label "Kingdom of Ana" is drawn');
					await b.keyboard.press('KeyM');
					await sleep(300);

					// 6. B cannot mine inside: the target is red, no crack starts, the block stays on both screens and B gains
					// nothing. Positive control: the same hold, one cell outside the box, mines the block.
					const inside = await surfaceNear(b, wrapX(K[0] + 6), K[2], inBox);
					const outside = await surfaceNear(b, wrapX(box[3] + 1), K[2], (c) => !inBox(c));
					const insideId = await blockAt(b, inside);
					check(await lock(b), 'B has pointer lock');
					const invB0 = await b.evaluate(() => JSON.stringify((window as any).__mc.player.inventory));
					await above(b, inside);
					check(await isRed(b), `B's target is red on a block inside the kingdom (${inside})`);
					const startedIn = await holdMine(b, inside, HOLD);
					check(!startedIn, `holding the button ${HOLD} ms on it starts no mine (no crack)`);
					check(await blockAt(b, inside) === insideId && await blockAt(a, inside) === insideId, `the block inside stays on B and A (${insideId})`);
					check(await b.evaluate(() => JSON.stringify((window as any).__mc.player.inventory)) === invB0, "B's inventory is unchanged");
					await above(b, outside);
					check(!(await isRed(b)), 'one cell outside the box the target is not red');
					await holdMine(b, outside, HOLD);
					check(await blockAt(b, outside) === 0, `positive control: the same hold one cell outside the box mines it (${outside})`);
					check(await waitBlock(a, outside, 0), 'and A sees it go');

					// 7. B cannot place inside (a real right-click with stone). Positive control: it can just outside.
					await above(b, inside);
					check(await lock(b), 'B has pointer lock');
					await rightClick(b);
					await sleep(800);
					const insideAbove = [inside[0], inside[1] + 1, inside[2]];
					check(await blockAt(b, insideAbove) === 0 && await blockAt(a, insideAbove) === 0, `B's place inside the kingdom is refused (${insideAbove} stays air)`);
					const outside2 = await surfaceNear(b, outside[0], outside[2], (c) => !inBox(c));
					const outsideAbove = [outside2[0], outside2[1] + 1, outside2[2]];
					await above(b, outside2);
					await rightClick(b);
					check(await waitBlock(b, outsideAbove, await b.evaluate(() => (window as any).__blocks.BLOCK_BY_NAME.stone.id as number)), `positive control: B places stone just outside (${outsideAbove})`);
					cleanup.push(() => b.evaluate((c) => (window as any).__mc.world.setBlock(c[0], c[1], c[2], 0), outsideAbove));

					// 8. The server's filter: B's editGuard refuses a raw write; with the guard off it lands locally and MpSync
					// sends it with a real cid; the server denies it, and B restores the cell (not into its overlay).
					const logFrom = await b.evaluate(() => (window as any).__mc.mp.log.length as number);
					const raw = await b.evaluate((c) => {
						const mc = (window as any).__mc;
						const guard = mc.world.editGuard;
						mc.world.setBlock(c[0], c[1], c[2], 0);
						const guarded = mc.world.getBlock(c[0], c[1], c[2]);
						mc.world.editGuard = null;
						mc.world.setBlock(c[0], c[1], c[2], 0);
						const unguarded = mc.world.getBlock(c[0], c[1], c[2]);
						mc.world.editGuard = guard;
						return { hasGuard: guard !== null, guarded, unguarded };
					}, inside);
					check(raw.hasGuard && raw.guarded === insideId, `B's editGuard refuses a raw world.setBlock inside (${JSON.stringify(raw)})`);
					check(raw.unguarded === 0, 'with the guard off the raw write lands locally');
					const denied = await b.waitForFunction(([from, c]) => ((window as any).__mc.mp.log as any[]).slice(from).some((m) => m.t === 'deny' && m.cells.some((d: number[]) => d[0] === c[0] && d[1] === c[1] && d[2] === c[2])), [logFrom, inside] as const, { timeout: 5_000 }).then(() => true, () => false);
					check(denied, 'the server answers with a `deny` naming the cell');
					check(await waitBlock(b, inside, insideId), `B's cell is restored to ${insideId}`);
					check(await b.evaluate((c) => (window as any).__mc.mp.overlay.get(c[0], c[1], c[2]) === undefined, inside), "the restored (generated) value is not written into B's overlay");
					check(await blockAt(a, inside) === insideId, "A's cell never changed");

					// 9. B's own treasure where its kingdom would overlap A's: red, refused, and B keeps it.
					const over = await surfaceNear(b, wrapX(K[0] + 20), K[2], (c) => !inBox([c[0], c[1] + 1, c[2]]));
					const overAbove = [over[0], over[1] + 1, over[2]];
					await select(b, T);
					await above(b, over);
					check(await isRed(b), `holding its treasure where the kingdoms would overlap, B's target is red (${overAbove})`);
					check(await lock(b), 'B has pointer lock');
					await rightClick(b);
					await sleep(800);
					check(await blockAt(b, overAbove) === 0 && await blockAt(a, overAbove) === 0, 'B cannot place its treasure there');
					check(await treasures(b) === 1, `B keeps its treasure (count ${await treasures(b)})`);
					check(await b.evaluate(() => (window as any).__mc.mp.kingdoms.mine() === null), 'B has no kingdom');

					// 10. A mines its treasure back with the iron pickaxe: only the treasure goes (a stone beside it, inside the
					// 3×3 area, stays), A's count is 1 again, and B is told the kingdom is gone.
					const side = [K[0] + 1, K[1], K[2]];
					await a.evaluate((c) => (window as any).__mc.world.setBlock(c[0], c[1], c[2], 1), side);
					cleanup.push(() => a.evaluate((c) => (window as any).__mc.world.setBlock(c[0], c[1], c[2], 0), side));
					check(await waitBlock(b, side, 1), 'A (the owner) builds inside its kingdom, and B sees it');
					const goneFrom = await b.evaluate(() => (window as any).__mc.mp.log.length as number);
					check(await lock(a), 'A has pointer lock');
					await above(a, K);
					await holdMine(a, K, 10_000);
					check(await blockAt(a, K) === 0, 'A mined its treasure block');
					check(await blockAt(a, side) === 1 && await blockAt(b, side) === 1, 'the iron pickaxe took the treasure alone: the stone beside it stays');
					check(await treasures(a) === 1, `A has its treasure back (count ${await treasures(a)})`);
					const gone = await b.waitForFunction(([from, owner]) => ((window as any).__mc.mp.log as any[]).slice(from).some((m) => m.t === 'kingdom-gone' && m.owner === owner), [goneFrom, kb.owner] as const, { timeout: 5_000 }).then(() => true, () => false);
					check(gone, 'B receives kingdom-gone');
					check((await kingdomsOf(b)).length === 0 && await a.evaluate(() => (window as any).__mc.mp.kingdoms.mine() === null), 'neither page has a kingdom left');

					// 11. The kingdom is gone: B mines the same block inside.
					check(await lock(b), 'B has pointer lock');
					await select(b, await b.evaluate(() => (window as any).__blocks.BLOCK_BY_NAME.stone.id as number));
					await above(b, inside);
					check(!(await isRed(b)), "B's target inside the old box is no longer red");
					await holdMine(b, inside, HOLD);
					check(await blockAt(b, inside) === 0 && await waitBlock(a, inside, 0), 'with the kingdom gone, B mines the block inside');
				} finally {
					for (const f of cleanup) await f().catch(() => undefined);
					await restore(a, a0).catch(() => undefined);
					await restore(b, b0).catch(() => undefined);
				}
			});
		}

		// ------------------------------------------------------------------ E10
		if (want('E10') && A && B) {
			const a = A, b = B;
			await scenario('E10', 'rendered skins: JJ, slim Milo, a back view and the upgraded Enderman match their PNGs; B walks and swings on A', async () => {
				const TOL = 40;
				const out = (f: string) => join(SCRATCH, f);
				// The crosshair sits where a face centre projects; hide it on both pages (restored at the end).
				const hud = (p: Page, v: string) => p.evaluate((v) => { const e = document.getElementById('hud-crosshair'); if (e) e.style.visibility = v; }, v);
				await hud(a, 'hidden');
				await hud(b, 'hidden');
				/** Samples `faces` of `name` on `viewer` against `skin`; returns the worst per-channel difference. */
				const compare = async (viewer: Page, name: string, skin: string, faces: FaceRef[], file: string, what: string): Promise<number> => {
					const pts = [];
					for (const f of faces) pts.push(await facePixel(viewer, name, f));
					const px = await shot(viewer, out(file));
					let worst = 0;
					for (let i = 0; i < faces.length; i++) {
						const got = px(pts[i].x, pts[i].y);
						const want = await skinPixel(skin, faces[i]);
						const d = got.map((v, k) => Math.abs(v - want[k]));
						worst = Math.max(worst, ...d);
						console.log(`   ${what} ${faces[i].mesh} ${faces[i].face} at (${pts[i].x.toFixed(1)}, ${pts[i].y.toFixed(1)}): rgb(${got}) vs skin rgb(${want}), |Δ| ${JSON.stringify(d)}`);
					}
					return worst;
				};
				// A hangs high in open sky, looking along −z (yaw 0); B stands 3 blocks in front, facing A.
				const at = await a.evaluate(() => {
					const mc = (window as any).__mc;
					const p = mc.player.position;
					return [Math.floor(p[0]) + 0.5, mc.world.height - 12, Math.floor(p[2]) + 0.5];
				});
				const front = [at[0], at[1], at[2] - 3];
				await place(a, at, 0);
				await place(b, front, Math.PI);
				await sleep(1_000);

				// 1. Measure first: A's view of JJ's front.
				const d1 = await compare(a, B_WHO.name, B_WHO.skin, [FACES.headFront, FACES.bodyFront, FACES.rightArmFront], 'e10-front.png', 'A sees JJ');
				console.log(`   measured: worst per-channel difference ${d1} (tolerance ${TOL})`);
				check(d1 <= TOL, `A sees JJ's head, body and right-arm fronts in JJ's skin colours (worst |Δ| ${d1} ≤ ${TOL})`);

				// 2. The slim model, seen by B: Milo's head front and 3-px right-arm front.
				const d2 = await compare(b, A_WHO.name, A_WHO.skin, [FACES.headFront, FACES.rightArmFrontSlim], 'e10-milo.png', 'B sees Milo');
				check(d2 <= TOL, `B sees Milo's head and slim right-arm fronts in Milo's colours (worst |Δ| ${d2} ≤ ${TOL})`);

				// 3. The back view: B turns its back to A.
				await place(b, front, 0);
				await sleep(1_000);
				const d3 = await compare(a, B_WHO.name, B_WHO.skin, [FACES.headBack, FACES.bodyBack], 'e10-back.png', "A sees JJ's back");
				check(d3 <= TOL, `A sees JJ's head and body backs in JJ's skin colours (worst |Δ| ${d3} ≤ ${TOL})`);

				// 4. The Enderman (a legacy 64×32 skin, upgraded): a third player in its own browser context.
				const ctxC = await browser.newContext({ viewport: { width: 960, height: 600 } });
				try {
					const c = await newPage(ctxC, { name: 'Cy', skin: 'enderman' }, 'C');
					await joinWorld(c, BASE, WORLD, null);
					// B steps out of A's view (behind A, 10 blocks off) so C stands alone in front of A.
					await place(b, [at[0] + 8, at[1], at[2] + 6], 0);
					await place(c, front, Math.PI);
					await sleep(1_500);
					const d4 = await compare(a, 'Cy', 'enderman', [FACES.headFront, FACES.leftLegFront], 'e10-enderman.png', 'A sees the Enderman');
					check(d4 <= TOL, `A sees the Enderman's head front and upgraded left-leg front in its colours (worst |Δ| ${d4} ≤ ${TOL})`);
					// Both minimaps with every friend on them: A's (JJ red, Enderman purple) and B's (Milo cyan, Enderman).
					await a.locator('#minimap').screenshot({ path: out('e10-minimap.png') });
					await b.locator('#minimap').screenshot({ path: out('e10-minimap-b.png') });
				} finally {
					await ctxC.close();
				}

				// 5. Walk: B faces A and slides along −x across A's view; A sees B's right leg swing both ways.
				await place(b, [at[0] + 3, at[1], at[2] - 3], Math.PI);
				await sleep(1_500);
				const walk = b.evaluate(() => new Promise<void>((done) => {
					const mc = (window as any).__mc;
					// 4.2 blocks/s (0.07 a frame at 60 fps) by the clock: a fixed step per frame makes B 6 times slower at the
					// 10 fps two software-rendered pages give, and the leg swing follows speed.
					const t0 = performance.now();
					let last = t0;
					const tick = () => {
						const now = performance.now();
						const p = mc.player.position;
						mc.player.position = [p[0] - 4.2 * ((now - last) / 1000), p[1], p[2]];
						last = now;
						if (now - t0 < 1_500) requestAnimationFrame(tick);
						else done();
					};
					requestAnimationFrame(tick);
				}));
				const legP = sampleJoint(a, B_WHO.name, 'rightLegPivot', 2_000);
				await sleep(900);
				await shot(a, out('e10-walk.png'));
				await walk;
				const leg = await legP;
				const fwd = Math.max(...leg), back = Math.min(...leg);
				check(fwd > 0.2 && back < -0.2, `A sees B's right leg swing both ways while B walks (rotation.x from ${back.toFixed(2)} to ${fwd.toFixed(2)}, need beyond ±0.2)`);

				// 6. Swing, with a negative control: standing still, no swing; mining, a swing.
				await place(b, front, Math.PI);
				await sleep(1_800);
				const idle = await sampleJoint(a, B_WHO.name, 'rightArmPivot', 500);
				const idleMean = idle.reduce((s, v) => s + v, 0) / idle.length;
				const idleRange = Math.max(...idle) - Math.min(...idle);
				check(idleRange < 0.1, `standing still, B's right arm does not swing on A (rotation.x range ${idleRange.toFixed(3)} < 0.1)`);
				// B mines a stone at eye level, level with its gaze (pitch 0). The swing layer subtracts the head's pitch from the
				// arm's chop, so a B that looks straight down (pitch −1.5) shows a forward
				// peak only in the first 90 ms of each swing, and a viewer with 100 ms frames never samples it. Stone (1.2 s by hand), not grass (0.3 s): at 10 fps the friend's mining
				// message needs 0.3 to 0.5 s to show on A, and a grass mine is over by then.
				const cell = await b.evaluate(() => {
					const mc = (window as any).__mc;
					const e = mc.player.eyePosition();
					const c = [Math.floor(e[0]) + Math.round(-Math.sin(mc.cam.yaw)), Math.floor(e[1]), Math.floor(e[2]) + Math.round(-Math.cos(mc.cam.yaw))];
					mc.world.setBlock(c[0], c[1], c[2], 3);
					mc.cam.pitch = 0;
					return c;
				});
				check(await a.evaluate(async (c) => {
					const t = performance.now();
					while (performance.now() - t < 3000) {
						if ((window as any).__mc.world.getBlock(c[0], c[1], c[2]) === 3) return true;
						await new Promise((r) => setTimeout(r, 10));
					}
					return false;
				}, cell), `A has B's stone in front of B at (${cell})`);
				await sleep(600);
				await b.evaluate(() => (window as any).__mc.loop.setLeftMouseDown(true));
				const swingP = sampleJoint(a, B_WHO.name, 'rightArmPivot', 1_500);
				await sleep(250);
				await shot(a, out('e10-swing.png'));
				const swing = await swingP;
				await b.evaluate(() => (window as any).__mc.loop.setLeftMouseDown(false));
				const peak = Math.max(...swing);
				check(peak > idleMean + 0.3, `once B mines, A sees B's right arm chop forward within 1.5 s (peak rotation.x ${peak.toFixed(2)} vs idle mean ${idleMean.toFixed(2)}, need > +0.3)`);
				await b.evaluate(() => { (window as any).__mc.cam.pitch = 0; });

				await hud(a, '');
				await hud(b, '');
				for (const f of ['e10-front.png', 'e10-milo.png', 'e10-back.png', 'e10-enderman.png', 'e10-walk.png', 'e10-swing.png', 'e10-minimap.png', 'e10-minimap-b.png']) console.log(`   screenshot ${out(f)}`);
			});
		}

		// ------------------------------------------------------------------ E11
		// After E10 (so no bot is around for its pixel checks) and immediately before E4; the bot has
		// left before E4 runs.
		if (want('E11') && A && B) {
			const a = A;
			await scenario('E11', 'a minicraft-bot SDK bot beside A: 🤖 label, visible, not online, walks, places, sees A, mines with cracks', async () => {
				const sdk = await loadSdk();
				const BOT = 'Robo';
				// A walks (E10 left it flying high) and stands on the ground of its column.
				await a.evaluate(() => { (window as any).__mc.player.flying = false; });
				const a0 = await pos(a);
				const pa = await standAt(a, Math.floor(a0[0]), Math.floor(a0[2]));
				await waitInGame(a);
				await sleep(1_000);
				const [fx, fy, fz] = [Math.floor(pa[0]), Math.floor(pa[1]), Math.floor(pa[2])];
				// Only labels drawn from here on count.
				await a.evaluate(() => (window as any).__fillTexts.clear());
				const bot = new sdk.BotClient({ url: MP_URL, token: TOKEN });
				try {
					await bot.connect({ world: WORLD, name: BOT, skin: 'enderman' });
					const tJoin = Date.now();

					// 1. The robot badge, drawn by A's label code.
					const labelled = await a.waitForFunction((n) => (window as any).__fillTexts.has(`🤖 ${n}`), BOT, { timeout: 3_000 }).then(() => true, () => false);
					const drawn = await a.evaluate(() => [...(window as any).__fillTexts as Set<string>].filter((t) => /[^\d\s.:]/.test(t)).slice(0, 12));
					check(labelled, `A drew "🤖 ${BOT}" ${Date.now() - tJoin} ms after the bot joined, limit 3 s (label strings drawn: ${JSON.stringify(drawn)})`);

					// 2. Visible: A has Robo with a pose, flagged as a bot, its avatar in the scene.
					await a.waitForFunction((n) => (window as any).__mc.mp.remote.positions().some((p: any) => p.name === n), BOT, { timeout: 3_000 }).catch(() => undefined);
					const seen = await a.evaluate((n) => {
						const r = (window as any).__mc.mp.remote;
						const p = r.positions().find((q: any) => q.name === n) ?? null;
						let inScene = false, visible = false;
						for (const av of r.avatars.values()) {
							if (av.name !== n) continue;
							for (let o = av.group; o; o = o.parent) if (o.type === 'Scene') inScene = true;
							visible = av.group.visible;
						}
						return { p, inScene, visible };
					}, BOT);
					check(seen.p !== null && seen.p.bot === true, `A's remote.positions() has ${BOT} with a pose and bot: true (${JSON.stringify(seen.p)})`);
					check(seen.inScene && seen.visible, `A's scene has ${BOT}'s visible avatar (inScene ${seen.inScene}, visible ${seen.visible})`);
					const roboId = seen.p?.id as number;

					// 3. Not listed online (A is, so the list is not vacuous).
					const rows = await (await fetch(`${MP_URL}/worlds`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json() as Array<{ uuid: string; online: Array<{ name: string }> }>;
					const online = (rows.find((r) => r.uuid === WORLD)?.online ?? []).map((o) => o.name);
					check(online.includes(A_WHO.name) && !online.includes(BOT), `GET /worlds online lists ${A_WHO.name} and not ${BOT} (${JSON.stringify(online)})`);

					// 4. Walk: from 6 blocks off, 3 blocks toward A; A sees the pose move.
					const roboOnA = () => a.evaluate((n) => (window as any).__mc.mp.remote.positions().find((q: any) => q.name === n) ?? null, BOT) as Promise<{ x: number; y: number; z: number } | null>;
					let walked: { from: number[]; to: number[]; result: string } | null = null;
					const blocked: string[] = [];
					for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
						const d = Math.hypot(dx, dz);
						const sx = pa[0] + (6 * dx) / d, sz = pa[2] + (6 * dz) / d;
						const sy = bot.world.groundY(sx, sz, pa[1]);
						if (sy === null || Math.abs(sy - pa[1]) > 3) continue;
						bot.move({ x: sx, y: sy, z: sz });
						await sleep(800);
						const r0 = await roboOnA();
						if (!r0) continue;
						try {
							const result = await bot.walkTo({ x: sx - (3 * dx) / d, z: sz - (3 * dz) / d });
							await sleep(800);
							const r1 = await roboOnA();
							if (r1) walked = { from: [r0.x, r0.y, r0.z], to: [r1.x, r1.y, r1.z], result };
							break;
						} catch (e) {
							if (!(e instanceof sdk.BlockedError)) throw e;
							blocked.push(`(${dx},${dz}) ${e.reason}`);
						}
					}
					const moved = walked ? distXZ(walked.from, walked.to) : 0;
					check(walked !== null && walked.result === 'arrived' && moved > 2, `the bot walks 3 blocks toward A and A sees its pose move ${moved.toFixed(2)} blocks, need > 2 (${JSON.stringify(walked)}${blocked.length ? `; blocked: ${blocked.join(', ')}` : ''})`);

					// The picture for the report: A looks at Robo, Robo looks back.
					const me = bot.pose();
					bot.lookAt(pa[0], pa[1] + sdk.EYE_HEIGHT, pa[2]);
					await a.evaluate(([x, y, z]) => {
						const mc = (window as any).__mc;
						const e = mc.player.eyePosition();
						const dx = x - e[0], dy = y + 1.0 - e[1], dz = z - e[2];
						mc.cam.yaw = Math.atan2(-dx, -dz);
						mc.cam.pitch = Math.atan2(dy, Math.hypot(dx, dz));
					}, [me.x, me.y, me.z] as const);
					await sleep(800);
					await shot(a, join(SCRATCH, 'bot-e11.png'));
					console.log(`   screenshot ${join(SCRATCH, 'bot-e11.png')}`);

					// Cells around A, read on both sides: air at the feet level (to place in), solid below (to break).
					await loadBlocks(a);
					const cells = await a.evaluate(([fx, fy, fz]) => {
						const w = window as any;
						const { world } = w.__mc;
						const B = w.__blocks;
						const air: number[][] = [], solid: number[][] = [];
						for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2], [2, 2], [-2, -2], [2, -2], [-2, 2], [3, 0], [-3, 0], [0, 3], [0, -3]]) {
							const x = fx + dx, z = fz + dz;
							if (world.getBlock(x, fy, z) === 0 && world.getBlock(x, fy + 1, z) === 0) air.push([x, fy, z]);
							const g = world.getBlock(x, fy - 1, z);
							if (B.isSolid(g) && !B.isLiquid(g) && g !== B.BLOCK_BY_NAME.bedrock.id) solid.push([x, fy - 1, z]);
						}
						return { air, solid };
					}, [fx, fy, fz] as const);
					const agree = (c: number[]) => bot.world.getBlock(c[0], c[1], c[2]);
					const airCells = cells.air.filter((c) => agree(c) === 0);
					const solidCells = cells.solid.filter((c) => bot.world.isSolid(agree(c)) && !bot.world.isLiquid(agree(c)));
					check(airCells.length >= 1 && solidCells.length >= 2, `A and the bot agree on free and solid cells around A (${airCells.length} air, ${solidCells.length} solid)`);

					// 5. The bot places stone; A sees it within 500 ms.
					const STONE = sdk.blockId('stone')!;
					const pc = airCells[0];
					const tPlace = Date.now();
					const placed = await bot.place(pc[0], pc[1], pc[2], 'stone');
					const onA = await a.evaluate(async ([x, y, z, id]) => {
						const t = performance.now();
						while (performance.now() - t < 3000) {
							if ((window as any).__mc.world.getBlock(x, y, z) === id) return true;
							await new Promise((r) => setTimeout(r, 10));
						}
						return false;
					}, [pc[0], pc[1], pc[2], STONE] as const);
					const placeMs = Date.now() - tPlace;
					check(placed && onA && placeMs <= 500, `the bot places stone at (${pc}); A sees it ${placeMs} ms after the call, limit 500 ms (place → ${placed})`);

					// 6. A breaks a block; the bot's world sees air within 500 ms.
					const ac = solidCells[0];
					const before = bot.world.getBlock(ac[0], ac[1], ac[2]);
					// The clock starts before A's call: the relay can reach the bot before evaluate() returns.
					const tBreak = Date.now();
					await a.evaluate(([x, y, z]) => (window as any).__mc.world.setBlock(x, y, z, 0), [ac[0], ac[1], ac[2]] as const);
					let botAir = false;
					while (Date.now() - tBreak < 3_000) {
						if (bot.world.getBlock(ac[0], ac[1], ac[2]) === 0) { botAir = true; break; }
						await sleep(10);
					}
					const breakMs = Date.now() - tBreak;
					check(before !== 0 && botAir && breakMs <= 500, `A sets air at (${ac}); the bot's world goes from ${sdk.blockName(before)} to air ${breakMs} ms after A's call, limit 500 ms`);

					// 7. The bot mines a solid cell: A draws its crack at that cell, stage by stage, then air, then no crack.
					const mc7 = solidCells[1];
					const minedP = bot.mine(mc7[0], mc7[1], mc7[2], 2_000);
					const cr = await a.evaluate(async ([x, y, z, id]) => {
						const mc = (window as any).__mc;
						const key = `p:${id}#0`;
						const stages = new Set<number>();
						let sawCrack = false, atCell = false, air = false, clearedAfterAir = false;
						const t = performance.now();
						while (performance.now() - t < 10000) {
							const mesh = (mc.cracks as any).meshes.get(key);
							if (mesh) {
								sawCrack = true;
								if (mesh.position.x === x + 0.5 && mesh.position.y === y + 0.5 && mesh.position.z === z + 0.5) atCell = true;
								stages.add((mc.cracks as any).materials.indexOf(mesh.material));
							}
							if (mc.world.getBlock(x, y, z) === 0) air = true;
							if (air && !mesh) { clearedAfterAir = true; break; }
							await new Promise((r) => setTimeout(r, 30));
						}
						return { sawCrack, atCell, stages: [...stages].sort((p, q) => p - q), air, clearedAfterAir };
					}, [mc7[0], mc7[1], mc7[2], roboId] as const);
					const mined = await minedP;
					check(cr.sawCrack && cr.atCell, `A draws the bot's crack (p:${roboId}) on the mined cell (${mc7}) (saw ${cr.sawCrack}, at the cell ${cr.atCell})`);
					check(cr.stages.length >= 3, `the crack advances through stages on A (saw ${JSON.stringify(cr.stages)})`);
					check(mined && cr.air && cr.clearedAfterAir, `the mine resolves true (${mined}), A sees air, then the crack is gone (air ${cr.air}, cleared ${cr.clearedAfterAir})`);
				} finally {
					bot.close();
				}
				// Gone from A before E4 runs.
				const gone = await a.waitForFunction((n) => {
					const r = (window as any).__mc.mp.remote;
					return !r.positions().some((p: any) => p.name === n) && ![...r.avatars.values()].some((av: any) => av.name === n);
				}, BOT, { timeout: 10_000 }).then(() => true, () => false);
				check(gone, `after bot.close(), A no longer has ${BOT}`);
			});
		}

		// ------------------------------------------------------------------ E4
		if (want('E4') && A && B) {
			const a = A, b = B;
			await scenario('E4', "B's minimap shows A's dot; B's scene has A's label", async () => {
				const b0 = await pos(b);
				const pb = await standAt(b, Math.floor(b0[0]), Math.floor(b0[2]));
				const pa = await standAt(a, Math.floor(pb[0]) + 10, Math.floor(pb[2]) + 6);
				await sleep(2_000);
				const seen = await b.evaluate(() => (window as any).__mc.mp.remote.positions() as Array<{ name: string; skin: string; x: number; y: number; z: number }>);
				const ra = seen.find((s) => s.name === A_WHO.name);
				check(ra !== undefined, `B's remote.positions() includes ${A_WHO.name} (${JSON.stringify(seen.map((s) => s.name))})`);
				if (!ra) return;
				check(dist3([ra.x, ra.y, ra.z], pa) < 0.5, `A's avatar on B is where A stands (${dist3([ra.x, ra.y, ra.z], pa).toFixed(2)} blocks off)`);
				const px = await b.evaluate(async (name) => {
					const w = window as any;
					const u = '/src/ui/minimap-model.ts';
					const mm = await import(/* @vite-ignore */ u);
					const { player, cam, mp } = w.__mc;
					const o = mp.remote.positions().find((s: { name: string }) => s.name === name);
					const canvas = document.getElementById('minimap') as HTMLCanvasElement;
					const ctx = canvas.getContext('2d')!;
					const dpr = canvas.width / 160;
					// Wait for a redraw after reading the state (10 Hz).
					await new Promise((r) => setTimeout(r, 250));
					const p = mm.toMap(player.position[0], player.position[2], cam.yaw, o.x, o.z, mm.MAP_RADIUS_BLOCKS, 80);
					// The pixel that contains the point (its centre is floor + 0.5).
					const at = (dx: number, dy: number) => Array.from(ctx.getImageData(Math.floor((80 + p.x + dx) * dpr), Math.floor((80 + p.y + dy) * dpr), 1, 1).data).slice(0, 3);
					// The dot is a radius-5 disc with a 2 px white stroke on its edge (4…6): its visible fill
					// ends at 4, and the ring one pixel out, on the stroke's centre line, is sampled all round.
					const ring: number[][] = [];
					for (let k = 0; k < 8; k++) {
						const a = (k * Math.PI) / 4;
						ring.push(at(5 * Math.cos(a), 5 * Math.sin(a)));
					}
					return { centre: at(0, 0), ring, clamped: p.clamped, map: [p.x, p.y] };
				}, A_WHO.name);
				const skin = hexRgb(skinColor(A_WHO.skin));
				const dSkin = deltaE(px.centre, skin);
				check(!px.clamped && dSkin < 30, `the minimap pixel at A's projected spot (${px.map.map((v: number) => v.toFixed(1))}) is A's skin colour: rgb(${px.centre}) ΔE ${dSkin.toFixed(1)} < 30`);
				const white = px.ring.filter((c: number[]) => deltaE(c, [255, 255, 255]) < 30).length;
				check(white === 8, `the ring one pixel outside the dot's fill is white (${white}/8 samples ΔE < 30: ${JSON.stringify(px.ring)})`);
				const label = await b.evaluate((name) => {
					const w = window as any;
					const r = w.__mc.mp.remote;
					for (const av of r.avatars.values()) {
						if (av.name !== name) continue;
						let inScene = false;
						for (let o = av.group; o; o = o.parent) if (o.type === 'Scene') inScene = true;
						return { inScene, groupVisible: av.group.visible, label: av.label.type, labelInGroup: av.label.parent === av.group, map: !!av.label.material?.map };
					}
					return null;
				}, A_WHO.name);
				check(!!label && label.inScene && label.groupVisible && label.label === 'Sprite' && label.labelInGroup && label.map, `B's scene has A's visible avatar with its label sprite (${JSON.stringify(label)})`);
			});
		}

		// ------------------------------------------------------------------ E2
		let e2Chunks: Array<[number, number]> = [];
		if (want('E2') && A && B) {
			const a = A, b = B;
			await scenario('E2', 'A pours water and leaves ~1 s later; B alone finishes and equals the single-client reference', async () => {
				await loadBlocks(b);
				const WATER = await b.evaluate(() => (window as any).__blocks.WATER as number);
				const pb = await pos(b);
				await b.evaluate(() => { (window as any).__e2base = (window as any).__mc.mp.overlayCells(); });
				let ref: { hash: string; settledAt: number; writes: number } | null = null;
				const spot = await findSpot([b, a], pb[0], pb[2], [], async (s) => {
					ref = await reference(b, [{ t: 0, kind: 'set', x: s.x, y: s.y, z: s.z, id: WATER }], chunksAround(s.x, s.z), [s.x + 5.5, s.y + 1, s.z + 0.5], '__e2base');
					return ref !== null;
				});
				const r = ref as unknown as { hash: string; settledAt: number; writes: number };
				e2Chunks = chunksAround(spot.x, spot.z);
				const pristine = await hashOf(b, e2Chunks);
				console.log(`   spot (${spot.x}, ${spot.y}, ${spot.z}); reference settles at ${r.settledAt.toFixed(1)} s after ${r.writes} writes`);
				check(r.hash !== pristine && r.writes > 1, `the reference is not vacuous (hash ${r.hash} vs before ${pristine}, ${r.writes} writes)`);
				// B stands 5 blocks from the pour (in range), A 3 blocks the other way.
				await standAt(b, spot.x + 5, spot.z);
				await standAt(a, spot.x - 3, spot.z);
				await sleep(1_000);
				await a.evaluate(([x, y, z, id]) => (window as any).__mc.world.setBlock(x, y, z, id), [spot.x, spot.y, spot.z, WATER]);
				await sleep(1_000);
				await a.close();
				A = null;
				const [hb] = await untilQuiet([b], e2Chunks, 15_000, 240_000);
				check(hb === r.hash, `B's hash after A left equals the reference (B ${hb}, reference ${r.hash})`);
			});
		}

		// A comes back for everything after E2 (it left in E2).
		if (needMp && A === null && ['E3', 'E5', 'E6', 'E13', 'E14', 'E16', '4009'].some(want)) {
			A = await newPage(ctxA, A_WHO, 'A');
			await joinWorld(A, BASE, WORLD, '10 min');
			await sleep(1_500);
		}

		// ------------------------------------------------------------------ E13
		// Cheat codes (spec §11 test 11). Before E3/E5/E6; A is replaced by a fresh-context rejoin.
		if (want('E13') && A && B) {
			const b = B;
			await scenario('E13', 'a cheat code grants, persists on the server across a fresh-context rejoin, and places for real', async () => {
				let a = A!;
				// 0. Idle > 5 s: no earlier extras send is still pending.
				await sleep(6_000);
				// 1. I, then type (the box has focus: J1).
				await a.keyboard.press('KeyI');
				// Every type() here has a 300 ms delay between keys. An unbroken burst of 34 keys keeps A's main thread on input for
				// about 6 s (about 100 ms a frame, two pages); its timers and socket reads starve, it hears nothing from the server
				// for 6 s and closes as 'lost' (mp-client SILENCE_MS), and B never sees it join.
				await a.keyboard.type('Big Boom', { delay: 300 });
				// 2. The real instrument: Enter and the stash read in ONE evaluate.
				const s = await a.evaluate(() => {
					const m = (window as any).__mc;
					const stashBig = () => {
						const raw = sessionStorage.getItem('mp:extras');
						return raw === null ? null : (JSON.parse(raw).data?.inventory?.big_tnt ?? 0);
					};
					const before = m.player.inventory.big_tnt ?? 0;
					const box = document.querySelector('.inventory-search') as HTMLInputElement;
					box.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', key: 'Enter', bubbles: true }));
					return { before, stash: stashBig(), live: m.player.inventory.big_tnt ?? 0, box: box.value, toasts: [...document.querySelectorAll('#mp-toasts .mp-toast-text')].map((e) => e.textContent) };
				});
				check(s.stash === s.before + 50, `the stash holds big_tnt ${s.before} + 50 right after Enter (stash ${s.stash})`);
				check(s.live === s.before + 50 && s.box === '', `live big_tnt ${s.live}, box emptied`);
				check(s.toasts.some((t) => (t ?? '').includes('Big Boom!')), `A sees the Big Boom toast (${JSON.stringify(s.toasts)})`);
				// 3. Two more codes, real keys.
				const emeraldBefore = await a.evaluate(() => (window as any).__mc.player.inventory.deepslate_emerald_ore ?? 0);
				await a.keyboard.type('I am Mole Man', { delay: 300 });
				await a.keyboard.press('Enter');
				await a.keyboard.type('I am so rich!', { delay: 300 });
				await a.keyboard.press('Enter');
				const lastGrantAt = Date.now();
				const want0 = await a.evaluate(() => {
					const m = (window as any).__mc;
					return { big: m.player.inventory.big_tnt as number, emerald: m.player.inventory.deepslate_emerald_ore as number, owned: [...m.player.tools.owned] as number[] };
				});
				check(want0.owned.includes(4), `I am Mole Man: tier 4 owned (${JSON.stringify(want0.owned)})`);
				check(want0.emerald === emeraldBefore + 500, `I am so rich!: deepslate_emerald_ore ${emeraldBefore} + 500 = ${want0.emerald}`);
				check(want0.big === s.before + 50, `big_tnt is before + 50 before leaving (${want0.big})`);
				await a.keyboard.press('Escape');
				// 4. Before any pick or place: > 5 s after the LAST grant, then close the PAGE, and wait for B to see A leave.
				const aId = await b.evaluate((name) => ((window as any).__mc.mp.remote.positions() as Array<{ id: number; name: string }>).find((p) => p.name === name)?.id ?? null, A_WHO.name);
				check(aId !== null, `B knows A's id (${aId})`);
				const logStart = await b.evaluate(() => (window as any).__mc.mp.log.length as number);
				await sleep(Math.max(0, 6_000 - (Date.now() - lastGrantAt)));
				await a.close();
				A = null; // a failure below leaves no closed page for later scenarios
				const aLeft = await b.waitForFunction(([id, from]) => (window as any).__mc.mp.log.slice(from).some((m: any) => m.t === 'left' && m.id === id), [aId, logStart] as const, { timeout: 20_000 }).then(() => true, () => false);
				check(aLeft, "B's log shows A left");
				if (!aLeft) return;
				// 5. Rejoin in a FRESH context (empty sessionStorage: only the server can hold the grant).
				const oldCtx = ctxA;
				ctxA = await browser.newContext({ viewport: { width: 960, height: 600 } });
				a = await newPage(ctxA, A_WHO, 'A');
				A = a;
				await joinWorld(a, BASE, WORLD, '10 min');
				await oldCtx.close();
				await sleep(1_500);
				const back = await a.evaluate(() => {
					const m = (window as any).__mc;
					return { stash: sessionStorage.getItem('mp:extras'), big: m.player.inventory.big_tnt ?? 0, emerald: m.player.inventory.deepslate_emerald_ore ?? 0, owned: [...m.player.tools.owned] as number[], playtime: m.playtime !== null };
				});
				check(back.stash === null, `the fresh context's stash is empty, so only the server supplies the state (${back.stash})`);
				check(back.big === want0.big, `after the rejoin big_tnt is ${want0.big} (got ${back.big})`);
				check(back.emerald === want0.emerald, `after the rejoin deepslate_emerald_ore is ${want0.emerald} (got ${back.emerald})`);
				check(back.owned.includes(4), `after the rejoin tier 4 is owned (${JSON.stringify(back.owned)})`);
				check(back.playtime, 'the rejoined A has a play timer (E5 needs it)');
				// 6. Pick the Big TNT tile (J2: not on the hotbar), then a REAL right-click with pointer lock.
				await a.keyboard.press('KeyI');
				await a.click('.inventory-tile[data-block="big_tnt"]');
				await a.keyboard.press('Escape');
				const feet = await pos(a);
				const ground = await standAt(a, Math.floor(feet[0]) + 3, Math.floor(feet[2]) + 3);
				await place(a, [ground[0], ground[1] + 1, ground[2]], 0, -Math.PI / 2 + 0.01);
				const cell = [Math.floor(ground[0]), Math.floor(ground[1]), Math.floor(ground[2])];
				const bigId = await a.evaluate(() => (window as any).__blocks.BLOCK_BY_NAME.big_tnt.id as number);
				const was = await a.evaluate((c) => (window as any).__mc.world.getBlock(c[0], c[1], c[2]) as number, cell);
				check(was === 0, `the target cell ${cell} is air before placing (got ${was})`);
				if (was !== 0) return;
				// The renderer's canvas: #app's child that three.js tags data-engine (the minimap is a canvas there too). The click requests pointer lock.
				const canvases = await a.locator('#app > canvas[data-engine]').count();
				check(canvases === 1, `#app > canvas[data-engine] is exactly one element (${canvases})`);
				await a.locator('#app > canvas[data-engine]').click();
				const locked = await a.waitForFunction(() => document.pointerLockElement === document.querySelector('#app > canvas[data-engine]'), null, { timeout: 5_000 }).then(() => true, () => false);
				// STOP AND REPORT if this fails: never replace the real right-click with setBlock or a synthetic event.
				check(locked, 'A has pointer lock on the game canvas');
				if (!locked) return;
				const aLog = await a.evaluate(() => (window as any).__mc.mp.log.length as number);
				await a.mouse.down({ button: 'right' });
				await a.mouse.up({ button: 'right' });
				const seen = await b.waitForFunction(([x, y, z, id]) => (window as any).__mc.world.getBlock(x, y, z) === id, [cell[0], cell[1], cell[2], bigId] as const, { timeout: 5_000 }).then(() => true, () => false);
				check(seen, `B sees A's Big TNT (id ${bigId}) at ${cell}`);
				const after = await a.evaluate((from) => {
					const m = (window as any).__mc;
					return { big: m.player.inventory.big_tnt ?? 0, errors: m.mp.log.slice(from).filter((x: any) => x.t === 'error').map((x: any) => x.code) };
				}, aLog);
				check(after.big === want0.big - 1, `A's big_tnt dropped by 1 (${want0.big} → ${after.big})`);
				check(after.errors.length === 0, `no server error, no 4003 (${JSON.stringify(after.errors)})`);
				// Clean up for the scenarios after this one (E3 compares hashes).
				await a.evaluate(() => document.exitPointerLock());
				// The unlock opens the Esc menu (judged by a 150 ms timer, which a slow page runs late), which pauses A's own movement;
				// E14 and E16 need A running. Wait for the menu (a fixed 400 ms sleep missed it under load), then close it.
				if (await a.waitForSelector('#pause-resume', { state: 'visible', timeout: 3_000 }).then(() => true, () => false)) {
					await a.click('#pause-resume');
					await a.waitForSelector('#pause-resume', { state: 'hidden', timeout: 5_000 }).catch(() => undefined);
				}
				await a.evaluate((c) => (window as any).__mc.world.setBlock(c[0], c[1], c[2], 0), cell);
				await b.waitForFunction((c) => (window as any).__mc.world.getBlock(c[0], c[1], c[2]) === 0, cell, { timeout: 5_000 });
			});
		}

		// ------------------------------------------------------------------ E16 (planet seam)
		if (want('E16') && A && B) {
			const a = A, b = B;
			await scenario('E16', 'planet seam: a friend glides across x = 511 → 0; place and mine across the seam are canonical and accepted', async () => {
				await loadBlocks(a);
				// E3 derives its spot from where A and B stand, so put both back where they were when this ends.
				const saved = async (p: Page) => p.evaluate(() => {
					const mc = (window as any).__mc;
					return { at: [...mc.player.position] as number[], yaw: mc.cam.yaw as number, pitch: mc.cam.pitch as number, flying: !!mc.player.flying };
				});
				const [a0, b0] = [await saved(a), await saved(b)];
				const restore = (p: Page, o: typeof a0) => p.evaluate((o) => {
					const mc = (window as any).__mc;
					mc.player.position = o.at;
					mc.player.vy = 0;
					mc.player.flying = o.flying;
					mc.cam.yaw = o.yaw;
					mc.cam.pitch = o.pitch;
				}, o);
				try {
					// SEED 7 (mp-e2e's seed), measured at gate 2 on the v3 generator: every column x 500…511, 0…6 at z 256
					// and z 262 tops out at y 120 with water (the seam is open sea there), so y 150–153 is clear air for
					// both watchers and the crossing. v4 (the phase-9 re-run) forces the strait, so it stays clear.
					const Z = 256, Y = 150; // above sea level (120), below the old ceiling
					const wrapD = (d: number) => ((((d + 256) % 512) + 512) % 512) - 256;
					await a.evaluate(() => { (window as any).__marker = 14; });
					// B watches from 6 blocks west of the seam, so A's nearest image never flips during the crossing.
					await place(b, [505.5, Y, Z + 6.5], -Math.PI / 2);
					await place(a, [506.5, Y, Z + 0.5], -Math.PI / 2);
					await sleep(800);

					// 1. A flies east 12 blocks across the seam (10 b/s); B samples A's avatar every frame.
					const sampling = b.evaluate(async ([name, ms]) => {
						const mc = (window as any).__mc;
						const out: Array<{ pose: number; render: number }> = [];
						const t = performance.now();
						while (performance.now() - t < ms) {
							let av: any = null;
							for (const v of mc.mp.remote.avatars.values()) if (v.name === name) av = v;
							if (av?.pose) out.push({ pose: av.pose.x, render: av.group.position.x });
							await new Promise((r) => requestAnimationFrame(() => r(null)));
						}
						return out;
					}, [A_WHO.name, 3_000] as const);
					await a.evaluate(async () => {
						const mc = (window as any).__mc;
						for (let i = 0; i < 48; i++) {
							const p = mc.player.position;
							mc.player.position = [p[0] + 0.25, p[1], p[2]];
							await new Promise((r) => setTimeout(r, 25));
						}
					});
					const s = await sampling;
					const ax = (await pos(a))[0];
					check(ax > 5 && ax < 8, `A's own x is canonical after the crossing (${ax.toFixed(2)}, expected ≈ 6.5)`);
					check(s.length > 60, `B sampled A's avatar (${s.length} frames)`);
					const poseJump = Math.max(0, ...s.slice(1).map((q, i) => Math.abs(wrapD(q.pose - s[i].pose))));
					check(poseJump < 2, `B's interpolated pose of A never jumps (max ${poseJump.toFixed(2)} per frame)`);
					const renderJump = Math.max(0, ...s.slice(1).map((q, i) => Math.abs(q.render - s[i].render)));
					check(renderJump < 2, `A's avatar never jumps on B's screen (max ${renderJump.toFixed(2)} render units per frame)`);
					// The avatar's own buffer must be the wrap-aware one: the checks above cannot tell (the nearest-image
					// placement hides a snap at this scale, measured), so this reads the flag the construction sets.
					const bufWraps = await b.evaluate((name) => {
						for (const v of (window as any).__mc.mp.remote.avatars.values()) if (v.name === name) return v.buffer.wraps as boolean;
						return null;
					}, A_WHO.name);
					check(bufWraps === true, `B's pose buffer for A is wrap-aware (${bufWraps})`);

					// 2. Place across the seam: A at x 511.5 facing +x writes x = 512 (cell 0) at eye height.
					const DIRT = await a.evaluate(() => (window as any).__blocks.BLOCK_BY_NAME.dirt.id as number);
					await place(a, [511.5, Y, Z + 0.5], -Math.PI / 2);
					await sleep(300);
					const logStart = await a.evaluate(() => (window as any).__mc.mp.log.length as number);
					await a.evaluate(([y, z, id]) => (window as any).__mc.world.setBlock(512, y, z, id), [Y + 1, Z, DIRT] as const);
					check(await a.evaluate(([y, z]) => (window as any).__mc.world.getBlock(0, y, z), [Y + 1, Z] as const) === DIRT, 'A: setBlock(512) landed in cell 0');
					const placed = await b.waitForFunction(([y, z, id]) => (window as any).__mc.world.getBlock(0, y, z) === id, [Y + 1, Z, DIRT] as const, { timeout: 5_000 }).then(() => true, () => false);
					check(placed, 'B sees the block at cell 0');

					// 3. A mines it through the seam (the raycast hits x = 512; the removal must send cell 0).
					await a.evaluate(() => (window as any).__mc.loop.setLeftMouseDown(true));
					const minedA = await a.waitForFunction(([y, z]) => (window as any).__mc.world.getBlock(0, y, z) === 0, [Y + 1, Z] as const, { timeout: 8_000 }).then(() => true, () => false);
					await a.evaluate(() => (window as any).__mc.loop.setLeftMouseDown(false));
					check(minedA, 'A mined the block across the seam');
					const minedB = await b.waitForFunction(([y, z]) => (window as any).__mc.world.getBlock(0, y, z) === 0, [Y + 1, Z] as const, { timeout: 5_000 }).then(() => true, () => false);
					check(minedB, 'B sees cell 0 mined');

					// 4. No refusal: no error message, no reconnect, no reload (a non-canonical op is a 4003 resync).
					const errs = await a.evaluate((from) => (window as any).__mc.mp.log.slice(from).filter((m: any) => m.t === 'error').length as number, logStart);
					check(errs === 0, `A received no error message (${errs})`);
					check(await a.evaluate(() => (window as any).__marker === 14 && (window as any).__mc.mp != null && !document.querySelector('#mp-reconnecting')), 'A was never dropped (no resync, no reload, no Reconnecting)');
				} finally {
					await restore(a, a0).catch(() => {});
					await restore(b, b0).catch(() => {});
					await sleep(500);
				}
			});
		}

		// ------------------------------------------------------------------ E3
		if (want('E3') && A && B) {
			const a = A, b = B;
			await scenario('E3', 'A ignites TNT next to a pond: A, B and the reference end identical; B saw fx:boom', async () => {
				await loadBlocks(a);
				await loadBlocks(b);
				const { WATER, TNT } = await b.evaluate(() => ({ WATER: (window as any).__blocks.WATER as number, TNT: (window as any).__blocks.BLOCK_BY_NAME.tnt.id as number }));
				// Away from E2's pond: both walk (teleport) 56 blocks east and let the chunks stream in.
				const a0 = await pos(a);
				const pa = await standAt(a, Math.floor(a0[0]) + 56, Math.floor(a0[2]));
				await standAt(b, Math.floor(pa[0]) + 4, Math.floor(pa[2]));
				await sleep(1_000);
				await waitInGame(a);
				await waitInGame(b);
				await b.evaluate(() => { (window as any).__e3base = (window as any).__mc.mp.overlayCells(); });
				let full: { hash: string; settledAt: number; writes: number } | null = null;
				let pondOnly = '';
				const avoid = e2Chunks.length ? [e2Chunks[4]] : [];
				const spot = await findSpot([b, a], pa[0], pa[2], avoid, async (s) => {
					const chunks = chunksAround(s.x, s.z);
					// Both players stand outside the blast radius + 2: the reference needs no player box.
					const player = [s.x + 1 + 8.5, s.y + 1, s.z + 0.5];
					const pond = [
						{ t: 0, kind: 'set', x: s.x + 1, y: s.y, z: s.z, id: TNT },
						{ t: 0, kind: 'set', x: s.x, y: s.y, z: s.z, id: WATER },
					];
					const settled = await reference(b, pond, chunks, player, '__e3base');
					if (!settled) return false;
					pondOnly = settled.hash;
					full = await reference(b, [...pond, { t: settled.settledAt, kind: 'ignite', x: s.x + 1, y: s.y, z: s.z }], chunks, player, '__e3base');
					return full !== null;
				});
				const r = full as unknown as { hash: string; settledAt: number; writes: number };
				const chunks = chunksAround(spot.x, spot.z);
				const tnt = { x: spot.x + 1, y: spot.y, z: spot.z };
				console.log(`   pond (${spot.x}, ${spot.y}, ${spot.z}), TNT at (${tnt.x}, ${tnt.y}, ${tnt.z}); reference settles at ${r.settledAt.toFixed(1)} s`);
				check(r.hash !== pondOnly, `the blast changes the reference (pond only ${pondOnly}, after the blast ${r.hash})`);
				await standAt(a, tnt.x - 8, tnt.z);
				await standAt(b, tnt.x + 8, tnt.z);
				await sleep(1_000);
				await a.evaluate(([tx, ty, tz, tid, wx, wy, wz, wid]) => {
					const { world } = (window as any).__mc;
					world.setBlock(tx, ty, tz, tid);
					world.setBlock(wx, wy, wz, wid);
				}, [tnt.x, tnt.y, tnt.z, TNT, spot.x, spot.y, spot.z, WATER]);
				await untilQuiet([a, b], chunks, 6_000, 120_000);
				const primed = await a.evaluate((t) => (window as any).__mc.loop.ignite({ x: t.x, y: t.y, z: t.z, face: 'py', distance: 1 }, 0) as boolean, tnt);
				check(primed, 'A primed the TNT');
				const [ha, hb] = await untilQuiet([a, b], chunks, 15_000, 240_000);
				check(ha === hb, `A's crater equals B's (A ${ha}, B ${hb})`);
				check(ha === r.hash && hb === r.hash, `both equal the single-client reference (${r.hash})`);
				const boom = await b.evaluate((t) => (window as any).__mc.mp.log.some((m: any) => m.t === 'fx' && m.kind === 'boom' && m.x === t.x && m.y === t.y && m.z === t.z), tnt);
				check(boom, "B's log shows an fx boom at the TNT");
				const tntGone = await b.evaluate((t) => (window as any).__mc.world.getBlock(t.x, t.y, t.z) !== (window as any).__blocks.BLOCK_BY_NAME.tnt.id, tnt);
				check(tntGone, 'the TNT is gone on B');
			});
		}

		// ------------------------------------------------------------------ E6
		if (want('E6') && A && B) {
			const a = A;
			await scenario('E6', 'the server dies mid-game: A rejoins where it was, world and timer intact', async () => {
				const playtime = await a.evaluate(() => (window as any).__mc.playtime !== null);
				check(playtime, 'A has a play timer (10 min)');
				// Not the full 10 min, so a session handed out fresh by the reload cannot pass.
				await a.evaluate(() => (window as any).__mc.playtime.setRemaining(500_000));
				check(await a.evaluate(() => localStorage.getItem('minicraft:v1:pin')) === null, 'no PIN is set');

				for (const signal of ['TERM', 'KILL'] as const) {
					console.log(`   -- pass with SIG${signal}`);
					const b0 = await pos(B!);
					const spot = await standAt(a, Math.floor(b0[0]) + (signal === 'TERM' ? 24 : -24), Math.floor(b0[2]) + 4);
					// Stand still at least 3 s (the per-second flush has it), then record.
					await sleep(3_500);
					const before = await a.evaluate(() => {
						const m = (window as any).__mc;
						return { pos: [...m.player.position], left: m.playtime.remainingMs() as number, inv: JSON.stringify(m.player.inventory) };
					});
					const chunks = chunksAround(before.pos[0], before.pos[2]);
					const hashBefore = await hashOf(a, chunks);
					check(distXZ(before.pos, b0) > 20, `A stands more than 20 blocks from B (${distXZ(before.pos, b0).toFixed(1)})`);
					check(dist3(before.pos, spot) < 0.1, 'A stands still where it was put');
					if (signal === 'KILL') await sleep(1_000);
					await a.evaluate(() => { (window as any).__marker = 1; });
					await B!.evaluate(() => { (window as any).__marker = 1; });
					// Hold A's reconnect probe (and so its reload and its /ws upgrade) until B is back.
					let release!: () => void;
					const released = new Promise<void>((r) => { release = r; });
					let held = 0;
					const hold = async (route: import('playwright').Route) => {
						held++;
						await released;
						await route.fallback().catch(() => undefined);
					};
					await a.route(`${MP_URL}/worlds*`, hold);
					// The time left is read at the kill (the position a second before it, on the KILL pass).
					const leftAtKill = await a.evaluate(() => (window as any).__mc.playtime.remainingMs() as number);
					const tKill = Date.now();
					const ms = await killMc(signal);
					console.log(`   mcserver exited ${ms} ms after SIG${signal}`);
					await a.waitForSelector('#mp-reconnecting', { timeout: 10_000 });
					console.log(`   A shows Reconnecting ${Date.now() - tKill} ms after the signal`);
					check((await a.locator('#mp-reconnecting').innerText()).includes('Reconnecting'), 'A shows the Reconnecting overlay');
					await startMc();
					await B!.waitForFunction(() => (window as any).__marker === undefined && (window as any).__mc?.mp != null, null, { timeout: 45_000 });
					check(true, 'B reconnected (reloaded and got its welcome) first');
					check(await a.evaluate(() => (window as any).__marker === 1), `A is still waiting (its probe held, ${held} request(s))`);
					release();
					await a.unroute(`${MP_URL}/worlds*`, hold);
					// The time left the moment the rejoined game exists (before any play time accrues on it).
					const leftAtRejoin = await (await a.waitForFunction(() => {
						const m = (window as any).__mc;
						return (window as any).__marker === undefined && m?.mp != null ? (m.playtime ? m.playtime.remainingMs() as number : -1) : false;
					}, null, { timeout: 45_000, polling: 20 })).jsonValue() as number;
					await a.waitForFunction(() => !document.querySelector('#mp-reconnecting'), null, { timeout: 10_000 });
					await waitInGame(a);
					const after = await a.evaluate(() => {
						const m = (window as any).__mc;
						return { pos: [...m.player.position], left: m.playtime ? (m.playtime.remainingMs() as number) : null, inv: JSON.stringify(m.player.inventory), aj: sessionStorage.getItem('mp:autojoin') };
					});
					const b1 = await pos(B!);
					check(dist3(after.pos, before.pos) <= 1, `A is back within 1 block of where it was (${dist3(after.pos, before.pos).toFixed(2)} blocks)`);
					check(distXZ(after.pos, b1) > 10, `A is not put next to B (${distXZ(after.pos, b1).toFixed(1)} blocks from B)`);
					check(after.inv === before.inv, `A has the same inventory counts (${after.inv === before.inv ? 'same' : `${before.inv} → ${after.inv}`})`);
					check(leftAtRejoin >= 0 && Math.abs(leftAtRejoin - leftAtKill) <= 2_000, `A's remaining time is unchanged ±2 s (${leftAtKill} ms at the kill → ${leftAtRejoin} ms at the rejoin; ${after.left} ms once streamed in)`);
					check(after.aj === null, 'the one-shot rejoin flag was consumed by the rejoin (a later F5 goes to the menu)');
					const hashAfter = await hashOf(a, chunks);
					check(hashAfter === hashBefore && hashAfter !== null, `the world around A is unchanged (${hashBefore} → ${hashAfter})`);
				}

				// The server goes away for good: Reconnecting, then Try again → the sleeping screen.
				await killMc('KILL');
				await a.waitForSelector('#mp-reconnecting', { timeout: 10_000 });
				await a.waitForSelector('#mp-try-again', { timeout: 40_000 });
				check(true, 'after 30 s A offers Try again');
				await a.click('#mp-try-again');
				await a.waitForSelector('#mp-sleeping:not(.hidden)', { timeout: 20_000 });
				check((await a.locator('#mp-sleeping').innerText()).includes('The multiplayer server is sleeping. Ask a parent to wake it up.'), 'Try again with the server down shows the sleeping text');
			});
		}

		// ------------------------------------------------------------------ E7 (part 2) + P3's deferred step
		if (want('E7')) {
			await scenario('E7b', 'multiplayer server down: Single Player still plays; Multiplayer sleeps, then wakes by itself', async () => {
				if (mc) await killMc('KILL');
				startVite(VITE_DEAD_PORT);
				await waitHttp(BASE2);
				const ctx = await browser.newContext();
				const solo = await newPage(ctx, null, 'solo-dead');
				await soloPlay(solo, BASE2);
				check(await solo.evaluate(() => (window as any).__wsCount as number) === 0, 'solo with the multiplayer URL on a dead port: no WebSocket, and the world loads');
				// Its own context: a solo game saves a blank Multiplayer record (loadMpPrefs makes the browser id), and newPage's
				// "set the name only if there is no record" would then leave Cy without a name, on the name screen.
				const ctxMulti = await browser.newContext();
				const multi = await newPage(ctxMulti, { name: 'Cy', skin: 'mikey' }, 'multi-dead');
				await multi.goto(BASE2);
				await multi.click('#home-multi');
				await multi.waitForSelector('#mp-sleeping:not(.hidden)', { timeout: 15_000 });
				check((await multi.locator('#mp-sleeping').innerText()).includes('The multiplayer server is sleeping. Ask a parent to wake it up.'), 'the Multiplayer screen says sleeping');
				// P3's deferred smoke step: start mcserver on that port; the list appears within 6 s, no click.
				await startMc();
				const woke = Date.now();
				const shown = await multi.waitForSelector('#mp-worlds .world-row', { timeout: 6_000 }).then(() => true, () => false);
				check(shown, `the world list appears ${Date.now() - woke} ms after mcserver starts, with no click (limit 6 s)`);
				check(await multi.locator('#mp-sleeping').isHidden(), 'the sleeping text is gone');
				if (A && await A.locator('#mp-sleeping').count() > 0) {
					const a = A;
					const aShown = await a.waitForSelector(`#mp-worlds .world-row.selected[data-id="${WORLD}"]`, { timeout: 6_000 }).then(() => true, () => false);
					check(aShown, "A's sleeping screen woke too, with A's world preselected");
				}
				check(await multi.evaluate(() => (window as any).__wsCount as number) === 0, 'the Multiplayer screen opened no WebSocket');
				await ctxMulti.close();
				await ctx.close();
			});
		}

		// Everyone back in for the 4009 step and E5.
		if (['4009', 'E5', 'E8'].some(want) && needMp) {
			if (!mc) await startMc();
			for (const [label, who, dur] of [['A', A_WHO, '10 min'], ['B', B_WHO, null]] as const) {
				let p = label === 'A' ? A : B;
				const inGame = p ? await p.evaluate(() => (window as any).__mc?.mp != null && !document.querySelector('#mp-reconnecting')).catch(() => false) : false;
				if (inGame) continue;
				if (p && await p.locator('#mp-try-again').count() > 0) {
					await p.click('#mp-try-again');
					await waitInGame(p).catch(() => undefined);
					if (await p.evaluate(() => (window as any).__mc?.mp != null).catch(() => false)) continue;
				}
				if (!p) p = await newPage(label === 'A' ? ctxA : ctxB, who, label);
				await joinWorld(p, BASE, WORLD, dur);
				if (label === 'A') A = p;
				else B = p;
			}
			await sleep(1_500);
		}

		// ------------------------------------------------------------------ 4009
		if (want('4009') && A && B) {
			const a = A;
			await scenario('4009', "a second computer using A's name is told to pick another; A is untouched", async () => {
				await a.evaluate(() => { (window as any).__marker = 1; });
				const ctx = await browser.newContext();
				const c = await newPage(ctx, { name: A_WHO.name, skin: 'mikey' }, 'C');
				await c.goto(BASE);
				await c.click('#home-multi');
				await c.waitForSelector(`#mp-worlds .world-row[data-id="${WORLD}"]`, { timeout: 15_000 });
				await c.click(`#mp-worlds .world-row[data-id="${WORLD}"]`);
				await c.click('#mp-play');
				await c.waitForSelector('#mp-name-error', { timeout: 20_000 });
				check((await c.locator('#mp-name-error').innerText()).includes(`Someone called ${A_WHO.name} is already playing. Pick another name.`), 'screen 1 says the name is taken');
				await sleep(3_000);
				const st = await c.evaluate(() => ({ ws: (window as any).__wsCount, aj: sessionStorage.getItem('mp:autojoin'), err: sessionStorage.getItem('mp:error') }));
				check(st.ws === 0, `after the 4009 reload: ${st.ws} WebSocket constructions (no reconnect loop)`);
				check(st.aj === null, 'the autojoin flag is cleared');
				check(await a.evaluate(() => (window as any).__marker === 1 && (window as any).__mc.mp != null && !document.querySelector('#mp-reconnecting')), 'A was never kicked (no reload, no Reconnecting)');
				await ctx.close();
			});
		}

		// ------------------------------------------------------------------ E8
		if (want('E8')) {
			await scenario('E8', 'a plain reload discards the stored session without a PIN, keeps it with one', async () => {
				const ctx = await browser.newContext();
				const p = await newPage(ctx, null, 'E8');
				await p.goto(BASE);
				await p.waitForSelector('#home-single');
				const store = (pin: string | null) => p.evaluate((pin) => {
					const now = Date.now();
					localStorage.setItem('minicraft:v1:playtime', JSON.stringify({ limitMs: 600_000, breakMs: null, playedMs: 120_000, frozenAt: null, startedAt: now, updatedAt: now }));
					if (pin) localStorage.setItem('minicraft:v1:pin', pin);
					else localStorage.removeItem('minicraft:v1:pin');
				}, pin);
				await store(null);
				await p.reload();
				await p.waitForSelector('#home-single');
				check(await p.evaluate(() => localStorage.getItem('minicraft:v1:playtime')) === null, 'no PIN: the reload discarded the session');
				await store('4321');
				await p.reload();
				await p.waitForSelector('#home-single');
				const kept = await p.evaluate(() => localStorage.getItem('minicraft:v1:playtime'));
				check(kept !== null && JSON.parse(kept).playedMs === 120_000, 'with a PIN: the reload kept the session');
				await ctx.close();
			});
		}

		// ------------------------------------------------------------------ F5
		if (want('F5')) {
			await scenario('F5', 'a plain F5 in a multiplayer game lands on the menu, not back in the world', async () => {
				// Julien: "if I refresh the page I get back in the game instead of on the menu".
				const ctx = await browser.newContext({ viewport: { width: 960, height: 600 } });
				try {
					const f = await newPage(ctx, { name: 'Fi', skin: 'milo' }, 'F');
					await joinWorld(f, BASE, WORLD, null);
					check(await f.evaluate(() => (window as any).__mc?.mp != null), 'Fi is in the multiplayer world');
					await f.reload();
					await f.waitForSelector('#home-single', { timeout: 15_000 }).catch(() => undefined);
					await sleep(3_000);
					check(await f.locator('#home-single').isVisible(), 'after F5: the home screen, not the world');
					check(await f.evaluate(() => (window as any).__wsCount as number) === 0, 'after F5: no game socket was opened');
				} finally {
					await ctx.close();
				}
			});
		}

		// ------------------------------------------------------------------ E5
		if (want('E5') && A && B) {
			const a = A, b = B;
			await scenario('E5', "A's time runs out: B gets the toasts and \"went home\"; only A sees 10…1", async () => {
				check(await a.evaluate(() => (window as any).__mc.playtime !== null), 'A has a play timer');
				await b.evaluate(() => {
					const w = window as any;
					w.__toasts = [];
					w.__bigCountdown = false;
					w.__logStart = w.__mc.mp.log.length;
					new MutationObserver(() => {
						for (const el of document.querySelectorAll('#mp-toasts .mp-toast-text')) {
							const t = el.textContent ?? '';
							if (!w.__toasts.includes(t)) w.__toasts.push(t);
						}
						if (document.getElementById('mp-countdown')) w.__bigCountdown = true;
					}).observe(document.body, { childList: true, subtree: true, characterData: true });
				});
				await a.evaluate(() => {
					const w = window as any;
					w.__seen = [];
					const note = () => {
						const el = document.getElementById('mp-countdown');
						const n = el ? Number(el.textContent) : NaN;
						if (Number.isFinite(n) && !w.__seen.includes(n)) w.__seen.push(n);
					};
					new MutationObserver(note).observe(document.body, { childList: true, subtree: true, characterData: true });
					w.__mc.playtime.setRemaining(125_000);
				});
				const t0 = Date.now();
				// Real time: 125 s, then the freeze, the close and the relay.
				await b.waitForFunction((name) => (window as any).__toasts.includes(`${name} went home`), A_WHO.name, { timeout: 160_000, polling: 500 });
				console.log(`   "went home" after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
				await sleep(3_000);
				const got = await b.evaluate(() => {
					const w = window as any;
					return {
						msgs: w.__mc.mp.log.slice(w.__logStart).filter((m: any) => m.t === 'leaving' || m.t === 'left').map((m: any) => (m.t === 'leaving' ? `leaving ${m.secondsLeft}` : 'left')),
						toasts: w.__toasts as string[],
						big: w.__bigCountdown as boolean,
					};
				});
				check(JSON.stringify(got.msgs) === JSON.stringify(['leaving 120', 'leaving 60', 'leaving 30', 'leaving 0', 'left']), `B received leaving 120, 60, 30, 0 then left (${JSON.stringify(got.msgs)})`);
				const i2 = got.toasts.indexOf(`${A_WHO.name} has to go in 2 minutes`);
				const iHome = got.toasts.indexOf(`${A_WHO.name} went home`);
				check(i2 >= 0 && iHome > i2, `B's screen showed "…has to go in 2 minutes", then "…went home" (${JSON.stringify(got.toasts)})`);
				check(!got.big, 'B never had a big countdown');
				const seen = await a.evaluate(() => (window as any).__seen as number[]);
				const all = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].every((n) => seen.includes(n));
				check(all, `A showed the big 10…1 (${JSON.stringify(seen)})`);
				check(await a.evaluate(() => sessionStorage.getItem('mp:autojoin')) === null, 'A cleared its autojoin flag at 0');
			});
		}

		// ------------------------------------------------------------------ E17 (geotags)
		// After E5 (A has gone home) and before E12 (which restarts the server with a minimum above this build). Bots only:
		// the "player" is an SDK client whose hello has no `bot` flag, which is exactly what the server sees from a browser.
		// The restart is a SIGTERM: the graceful shutdown path, with its final flush (a SIGKILL may lose the last second
		// of tags, as it does blocks: spec §3.6, so it is not asserted here).
		if (want('E17')) {
			await scenario('E17', 'geotags: a bot sets a visible and an invisible tag; a player sees only the visible one; only the tagger updates it; a SIGTERM restart keeps both', async () => {
				const sdk = await loadSdk();
				// A WebSocket that strips `bot` from the hello: a plain player (the SDK still sends tags: true).
				const PlayerWS = class extends (globalThis.WebSocket as any) {
					send(data: unknown): void {
						if (typeof data === 'string') {
							try {
								const msg = JSON.parse(data) as Record<string, unknown>;
								if (msg.t === 'hello') {
									delete msg.bot;
									return super.send(JSON.stringify(msg));
								}
							} catch {
								// not JSON: pass through
							}
						}
						super.send(data);
					}
				} as unknown as typeof WebSocket;
				const clients: Array<{ close(): void }> = [];
				const join = async (name: string, player = false) => {
					const c = new sdk.BotClient({ url: MP_URL, token: TOKEN, ...(player ? { WebSocket: PlayerWS as any, bid: `e17-${name.toLowerCase()}` } : {}) });
					clients.push(c);
					const { world } = await c.connect({ world: WORLD, name, skin: 'enderman' });
					await world.geotags.ready;
					return { c, tags: world.geotags };
				};
				const settle = async (ok: () => boolean, ms = 4_000) => {
					const end = Date.now() + ms;
					while (Date.now() < end && !ok()) await sleep(50);
					return ok();
				};
				const refusal = (p: Promise<unknown>) => p.then(() => 'accepted', (e: any) => String(e?.code ?? e?.err ?? e?.message ?? e));
				try {
					const surveyor = await join('Surveyor');
					const hall = await surveyor.c.tag({ type: 'building', key: 'e17/hall', box: [40, 70, 40, 44, 72, 44], visible: true, label: 'Town Hall', data: { kind: 'hall' } });
					const end = await surveyor.c.tag({ type: 'road-end', key: 'e17/end', box: [50, 70, 40, 50, 70, 40], data: { segment: 'h0-0', dir: 'e', approach: [51, 71, 40], open: true } });
					check(hall.visible === true && end.visible === false && hall.rev === 1 && end.rev === 1, `the bot set one visible and one invisible tag (ids ${hall.id}, ${end.id})`);
					// Spec §8: the first id on an empty database is 10,001 (the counter is seeded at 10,000).
					check(Math.min(hall.id, end.id) >= 10_001, `the first ids on an empty database are at least 10,001 (got ${hall.id}, ${end.id})`);

					// A player sees the visible tag only, and may not write.
					const pat = await join('Pat', true);
					check(JSON.stringify(pat.tags.query().map((t: any) => t.id)) === JSON.stringify([hall.id]), `the player's tags: ${JSON.stringify(pat.tags.query().map((t: any) => t.key))}, expected only e17/hall`);
					check(pat.tags.get(end.id) === null, 'the player has no entry for the invisible tag');
					check(await refusal(pat.c.tag({ type: 'building', box: [1, 70, 1, 2, 70, 2] })) === 'denied', 'the player is refused a write: denied');
					// Live broadcast path: a tag created after the player joined. The visible marker is the barrier (frames are FIFO on the player's socket).
					const live = await surveyor.c.tag({ type: 'road-end', key: 'e17/live', box: [52, 70, 40, 52, 70, 40], data: {} });
					const marker = await surveyor.c.tag({ type: 'building', key: 'e17/marker', box: [54, 70, 40, 54, 70, 40], visible: true });
					check(await settle(() => pat.tags.get(marker.id) !== null), 'the player sees a visible tag created live');
					check(pat.tags.get(live.id) === null, 'the player never receives an invisible tag created live');
					await surveyor.c.removeTag(live.id);
					await surveyor.c.removeTag(marker.id);

					// Another bot sees both and may not touch the first bot's.
					const intruder = await join('Intruder');
					check(intruder.tags.query({ keyPrefix: 'e17/' }).length === 2, 'another bot sees both tags');
					check(await refusal(intruder.c.removeTag(hall.id)) === 'not-yours', 'another bot is refused removeTag: not-yours');
					check(await refusal(intruder.c.updateTag(hall.id, { label: 'Mine' })) === 'not-yours', 'another bot is refused updateTag: not-yours');

					// The real site (DEV oracle `__mc.mp.tags`, the site lane's GeotagStore): a player's page that joins now holds the
					// visible tag only; and `localStorage mc.hideGeotags = '1'`, set before the page loads, leaves it with no store.
					const pageCtx = await browser.newContext({ viewport: { width: 960, height: 600 } });
					try {
						const page = await newPage(pageCtx, { name: 'Tia', skin: 'mikey' }, 'E17');
						await joinWorld(page, BASE, WORLD, null);
						await page.waitForFunction(() => ((window as any).__mc.mp.tags?.all().length ?? 0) > 0, null, { timeout: 15_000 });
						const seen = await page.evaluate(() => (window as any).__mc.mp.tags.all().map((t: any) => [t.key, t.label]) as string[][]);
						check(JSON.stringify(seen) === JSON.stringify([['e17/hall', 'Town Hall']]), `a real player's page holds only the visible tag: ${JSON.stringify(seen)}`);
					} finally {
						await pageCtx.close();
					}
					const offCtx = await browser.newContext({ viewport: { width: 960, height: 600 } });
					try {
						const off = await newPage(offCtx, { name: 'Kit', skin: 'mikey' }, 'E17-off');
						await off.addInitScript(() => localStorage.setItem('mc.hideGeotags', '1'));
						await joinWorld(off, BASE, WORLD, null);
						await sleep(1_000);
						check(await off.evaluate(() => (window as any).__mc.mp.tags === null), 'with mc.hideGeotags = 1 the page builds no tag store');
					} finally {
						await offCtx.close();
					}

					// The tagger updates it (last, so that the SIGTERM below follows it by well under the 1 s flush tick, and only the shutdown flush can carry it); the player and the other bot see the change.
					const upd = await surveyor.c.updateTag(hall.id, { label: 'Town Hall II' });
					check(upd.rev === 2 && upd.label === 'Town Hall II' && upd.key === 'e17/hall' && upd.visible === true, `the tagger's update: rev ${upd.rev}, label ${JSON.stringify(upd.label)}`);
					check(await settle(() => pat.tags.get(hall.id)?.label === 'Town Hall II'), 'the player sees the new label');
					check(await settle(() => intruder.tags.get(hall.id)?.rev === 2), 'the other bot sees rev 2');
					check(intruder.tags.get(hall.id)?.label === 'Town Hall II', 'and the first bot\'s tag was not changed by the refused calls');

					// Restart now, with the update only milliseconds old: the shutdown flush has to carry it.
					for (const c of clients.splice(0)) c.close();
					const ms = await killMc('TERM');
					console.log(`   -- server stopped with SIGTERM in ${ms} ms (a graceful restart, not a crash)`);
					await startMc();

					const again = await join('Surveyor');
					const mine = again.tags.query({ tagger: 'surveyor' });
					check(mine.length === 2, `after the restart the bot has ${mine.length} tags, expected 2`);
					const hall2 = again.tags.get(hall.id), end2 = again.tags.get(end.id);
					check(hall2?.rev === 2 && hall2.label === 'Town Hall II' && hall2.visible === true, `the visible tag kept its id, rev and label (${JSON.stringify(hall2 && [hall2.id, hall2.rev, hall2.label])})`);
					check(end2?.visible === false && end2.data.open === true && end2.rev === 1, 'the invisible tag kept its id, flag and data');
					// Repeat update, SIGTERM, restart, verify: one lucky 1 s flush tick must not mask a missing shutdown flush.
					let cyc = again;
					for (let i = 3; i <= 7; i++) {
						await cyc.c.updateTag(hall.id, { label: `Town Hall ${i}` });
						for (const c of clients.splice(0)) c.close();
						await killMc('TERM');
						await startMc();
						cyc = await join('Surveyor');
						const h = cyc.tags.get(hall.id);
						check(h?.rev === i && h.label === `Town Hall ${i}`, `cycle ${i}: the update made just before SIGTERM survived (rev ${h?.rev}, ${JSON.stringify(h?.label)})`);
					}
					// The same key after a restart replaces, never duplicates; a new key gets an id above every old one.
					const same = await cyc.c.tag({ type: 'building', key: 'e17/hall', box: [40, 70, 40, 44, 72, 44], visible: true, label: 'Town Hall 7', data: { kind: 'hall' } });
					check(same.id === hall.id && same.rev === 7, `the same key after the restart is the same tag (id ${same.id}, rev ${same.rev})`);
					const fresh = await cyc.c.tag({ type: 'building', key: 'e17/new', box: [60, 70, 40, 62, 72, 42] });
					// The counter is reseeded at max(id) + 10,000 (the margin covers an id handed out and never flushed before a crash).
					check(fresh.id >= Math.max(hall.id, end.id) + 10_000, `a new tag's id (${fresh.id}) is at least 10,000 above the old ones (${hall.id}, ${end.id})`);
					const pat2 = await join('Pat', true);
					check(JSON.stringify(pat2.tags.query().map((t: any) => t.key)) === JSON.stringify(['e17/hall']), `after the restart the player still sees only the visible tag (${JSON.stringify(pat2.tags.query().map((t: any) => t.key))})`);
				} finally {
					for (const c of clients) c.close();
					if (!mc) await startMc();
				}
			});
		}

		// ------------------------------------------------------------------ E12
		// Last: it restarts the server with a minimum above this build. B (if still here) is refused on its
		// reconnect and reloads by itself; harmless, since E12 counts loads only on its own fresh page.
		if (want('E12')) {
			await scenario('E12', 'the version gate: the SDK gets OutdatedClientError; a fresh browser reloads once, then shows the click screen', async () => {
				const MIN = CLIENT_VERSION + 1;
				if (mc) await killMc('TERM');
				await startMc({ MC_MIN_CLIENT: String(MIN) });
				try {
					// (a) The SDK is refused with a typed error.
					const sdk = await loadSdk();
					const bot = new sdk.BotClient({ url: MP_URL, token: TOKEN });
					let err: unknown = null;
					try {
						await bot.connect({ world: WORLD, name: 'Robo', skin: 'enderman' });
					} catch (e) {
						err = e;
					} finally {
						bot.close();
					}
					const oe = err instanceof sdk.OutdatedClientError ? err : null;
					check(oe !== null && oe.min === MIN && oe.ver === CLIENT_VERSION, `the SDK's connect rejects with OutdatedClientError { ver ${CLIENT_VERSION}, min ${MIN} } (got ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)})`);

					// (b) A fresh browser joins through the menu.
					const ctx = await browser.newContext({ viewport: { width: 960, height: 600 } });
					try {
						const p = await newPage(ctx, { name: 'Eli', skin: 'mikey' }, 'E12');
						// Page LOADS in this tab (framenavigated also fires on same-document navigations).
						await p.addInitScript(() => {
							if (window.top !== window) return;
							sessionStorage.setItem('e2e:loads', String(Number(sessionStorage.getItem('e2e:loads') ?? '0') + 1));
						});
						const loads = async (): Promise<number> => {
							for (let i = 0; i < 20; i++) {
								const n = await p.evaluate(() => Number(sessionStorage.getItem('e2e:loads') ?? '0')).catch(() => null);
								if (n !== null) return n;
								await sleep(250);
							}
							return -1;
						};
						await p.goto(BASE);
						await p.click('#home-multi');
						await p.waitForSelector(`#mp-worlds .world-row[data-id="${WORLD}"]`, { timeout: 20_000 });
						await p.click(`#mp-worlds .world-row[data-id="${WORLD}"]`);
						await p.click('#mp-play');
						const updating = await p.waitForSelector('#mp-updating', { timeout: 20_000 }).then(() => true, () => false);
						check(updating && (await p.locator('#mp-updating').innerText().catch(() => '')).includes("Updating Noah's Worlds…"), 'the page shows "Updating Noah\'s Worlds…"');
						const navigated = await p.waitForURL(/[?&]v=\d+/, { timeout: 10_000 }).then(() => true, () => false);
						check(navigated, `then it reloads itself with v= in the URL (${p.url()})`);
						// The reloaded page rejoins by autojoin, is refused again, and falls back to the click screen.
						const clickScreen = await p.waitForSelector('#mp-fatal[data-kind="updated"]', { timeout: 30_000 }).then(() => true, () => false);
						check(clickScreen && (await p.locator('#mp-fatal').innerText().catch(() => '')).includes("Noah's Worlds was updated — click to reload"), "after the reload it shows the updated notice");
						await sleep(5_000);
						const n = await loads();
						check(n === 2, `watched 5 s more: ${n} page loads in the tab, exactly 2 (the first and one automatic reload)`);
						check(await p.locator('#mp-fatal[data-kind="updated"]').count().catch(() => 0) === 1, 'the click screen is still up');
					} finally {
						await ctx.close();
					}
				} finally {
					await killMc('TERM');
				}
			});
		}
	} finally {
		await browser.close().catch(() => undefined);
		stopAll();
	}

	if (offHost.length) {
		console.log(`FAIL a page tried to leave localhost: ${JSON.stringify(offHost)}`);
		results.push({ id: 'guard', ok: false, notes: offHost });
	}
	console.log('\n== summary');
	for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.id}`);
	const ok = results.length > 0 && results.every((r) => r.ok);
	console.log(ok ? 'mp-e2e: PASS' : 'mp-e2e: FAIL');
	process.exit(ok ? 0 : 1);
})().catch((e) => {
	console.error(e);
	stopAll();
	process.exit(1);
});

/** Single Player → New World → Create → Play; resolves when the world has streamed in. */
async function soloPlay(p: Page, base: string): Promise<void> {
	await p.goto(base);
	await p.click('#home-single');
	await p.click('#single-new');
	await p.fill('#w-name', 'Solo');
	await p.fill('#w-seed', '3');
	await p.click('#w-create');
	await p.waitForSelector('#single-worlds .world-row.selected');
	await p.click('#single-play');
	await p.waitForFunction(() => (window as any).__mc !== undefined, null, { timeout: 60_000 });
	await p.waitForFunction(() => (window as any).__mc.loop.stats.streamQueue === 0, null, { timeout: 60_000 });
}
