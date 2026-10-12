// scripts/build-shapes-proof.ts: the proof of the placing shapes (the T and R keys) and of core research in MULTIPLAYER.
//
//   MODS_E2E_SCRATCH=<your scratch dir> npx tsx scripts/build-shapes-proof.ts
//
// It starts its OWN stack on free ports: an mcserver (temp database, player token `proof`) and a Vite dev server. It starts NO mod host: the
// research is the browser's own, so it must work with the siege host down. Headless, muted Chromium:
//   SOLO:  the Craft screen has the Build tab with four research cards; T does nothing before any research.
//   MULTI: player A (no host running) learns Wide Placing 2x4 then 4x4 with real clicks on the Build tab; T goes 1 block -> 2x4 -> 4x4 -> 1 block;
//          R (no turnable block aimed) turns the shape; the ghost glows on exactly 16 cells; a real right click writes 16 stone and spends 16;
//          player B, a second browser, sees the same 16 cells; A reloads and still has the research and the shapes.
// Exit 0 = all pass, 1 = a check failed, 2 = a request left localhost.
//
// SAFETY: every request that is not to the own site or the own server is aborted and fails the run. It never reads ~/minicraft-mp or a token file.
// Ports are stopped by number, and only the ones this script started (`fuser -k`).
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { NEWEST_GEN_VERSION } from '../src/engine/world/generation';
import { assertLocalUrl, buildMcserver, freePort, startMcserver, startVite, stopAllPorts, waitHttp } from './lib/mp-harness';
import { buildNormalAtlas } from './lib/atlas';

/* eslint-disable @typescript-eslint/no-explicit-any */

const SCRATCH = process.env.MODS_E2E_SCRATCH ?? '';
if (SCRATCH === '') {
	console.error('build-shapes-proof: set MODS_E2E_SCRATCH to your own scratch directory');
	process.exit(1);
}
mkdirSync(SCRATCH, { recursive: true });

const TOKEN = 'proof';
const SEED = 2;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let SERVER = '', SITE = '';
let server: ChildProcess | null = null;
const failures: string[] = [];
let violation: string | null = null;
const pageErrors: string[] = [];

function check(ok: boolean, what: string, detail?: unknown): boolean {
	console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${what}${ok || detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`);
	if (!ok) failures.push(what);
	return ok;
}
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
function stopAll(): void {
	try { server?.kill('SIGTERM'); } catch { /* gone */ }
	stopAllPorts();
}
process.on('exit', stopAll);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => process.exit(130));

const INIT = `(() => {
	window.__name = (f) => f;
	window.__toastLog = [];
	setInterval(() => {
		const el = document.getElementById('mp-toasts');
		const text = el ? el.innerText : '';
		if (text && !window.__toastLog.includes(text)) window.__toastLog.push(text);
	}, 100);
})();`;
const IGNORED = [/GL Driver Message/i, /favicon/i, /WebGL/i, /GPU stall/i, /ERR_NETWORK_CHANGED/, /net::ERR_FAILED/];

async function openPage(ctx: BrowserContext, name: string): Promise<Page> {
	const page = await ctx.newPage();
	const origins = new Set([new URL(SITE).origin, new URL(SERVER).origin]);
	await page.route('**/*', (route) => {
		const url = new URL(route.request().url());
		if ((url.hostname === '127.0.0.1' || url.hostname === 'localhost') && origins.has(url.origin)) return route.continue();
		if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') violation = url.href;
		return route.abort();
	});
	page.on('pageerror', (e) => { pageErrors.push(`[${name}] ${e.stack ?? e}`); });
	page.on('console', (m) => {
		if (m.type() !== 'error') return;
		const t = m.text();
		if (!IGNORED.some((r) => r.test(t))) pageErrors.push(`[${name}] console.error ${t}`);
	});
	await page.addInitScript(INIT);
	return page;
}

const mc = <T>(page: Page, fn: (m: any, a: any) => T, arg?: unknown): Promise<T> =>
	page.evaluate(`(${fn.toString()})(window.__mc, ${JSON.stringify(arg ?? null)})`) as Promise<T>;
const toastLog = (page: Page): Promise<string[]> => page.evaluate(() => ((window as any).__toastLog ?? []) as string[]);
const waitToast = (page: Page, needle: string, ms = 10_000): Promise<boolean> => until(async () => (await toastLog(page)).some((t) => t.includes(needle)), ms, 100);
const CANVAS = '#app > canvas[data-engine]';

async function lock(page: Page): Promise<boolean> {
	const locked = () => page.evaluate((sel) => document.pointerLockElement === document.querySelector(sel), CANVAS);
	if (await locked()) return true;
	await sleep(300);
	if (await page.locator('#pause-resume').isVisible()) await page.click('#pause-resume');
	else await page.locator(CANVAS).click();
	return page.waitForFunction((sel) => document.pointerLockElement === document.querySelector(sel), CANVAS, { timeout: 8_000 }).then(() => true, () => false);
}
async function loadBlocks(page: Page): Promise<void> {
	await page.evaluate(async () => {
		const w = window as any;
		if (w.__blocks) return;
		const u = '/src/data/blocks.data.ts';
		w.__blocks = await import(/* @vite-ignore */ u);
	});
}
/** Flies above the ground at the player's column and looks straight down; returns the ground cell under him. */
async function hoverAbove(page: Page): Promise<number[]> {
	await loadBlocks(page);
	return page.evaluate(() => {
		const w = window as any;
		const { world, player, cam } = w.__mc;
		const B = w.__blocks;
		const x = Math.floor(player.position[0]), z = Math.floor(player.position[2]);
		let y = world.height - 2;
		while (y > 1 && !(B.isSolid(world.getBlock(x, y, z)) && !B.isLiquid(world.getBlock(x, y, z)))) y--;
		player.flying = true;
		player.vy = 0;
		player.position = [x + 0.5, y + 4, z + 0.5];
		cam.yaw = 0;
		cam.pitch = -Math.PI / 2 + 0.01;
		return [x, y, z];
	});
}
async function openCraft(page: Page): Promise<void> {
	await page.keyboard.press('KeyI');
	await page.click('.inventory-tab[data-tab="craft"]', { timeout: 30_000 });
}
async function closeCraft(page: Page): Promise<void> {
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => { const t = document.querySelector('.inventory-tab[data-tab="craft"]') as HTMLElement | null; return t === null || t.offsetParent === null; }, null, { timeout: 15_000 }).catch(() => undefined);
}
const craftTabs = (page: Page): Promise<string[]> => page.locator('.craft-tab').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.craftTab ?? ''));
const cardIds = (page: Page): Promise<string[]> => page.locator('.craft-card').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.output ?? ''));
async function waitInGame(page: Page): Promise<void> {
	await page.waitForFunction(() => (window as any).__mc !== undefined, null, { timeout: 120_000 });
	await page.waitForFunction(() => { const m = (window as any).__mc; return m.loop.stats.streamQueue === 0 && m.loop.stats.mounted >= 81; }, null, { timeout: 120_000 });
}
async function joinMp(page: Page, name: string, world: string): Promise<void> {
	await page.addInitScript((n) => { if (!localStorage.getItem('minicraft:v1:mp')) localStorage.setItem('minicraft:v1:mp', JSON.stringify({ name: n, skin: 'milo', worldId: null })); }, name);
	await page.goto(`${SITE}/`);
	await page.click('#home-multi');
	await page.waitForSelector(`#mp-worlds .world-row[data-id="${world}"]`, { timeout: 60_000 });
	await page.click(`#mp-worlds .world-row[data-id="${world}"]`);
	await page.click('#mp-play');
	await page.waitForFunction(() => (window as any).__mc?.mp != null, null, { timeout: 120_000 });
	await page.waitForFunction(() => (window as any).__mc.loop.stats.streamQueue === 0, null, { timeout: 120_000 });
	await lock(page);
}
/** Learns a research with a real click on the Build tab. */
async function learn(page: Page, id: string): Promise<boolean> {
	await openCraft(page);
	await page.click('.craft-tab[data-craft-tab="build"]', { timeout: 30_000 });
	await page.click(`.craft-card[data-output="research:${id}"] .craft-button`, { timeout: 30_000 });
	const ok = await until(async () => (await mc(page, (m, a) => m.player.research.has(a), id)) === true, 10_000, 100);
	await closeCraft(page);
	await lock(page);
	return ok;
}
const glowCount = (page: Page): Promise<number> => mc(page, (m) => m.highlight.glow.count);

async function solo(browser: Browser): Promise<void> {
	console.log('\n== SOLO: a fresh world');
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
	const page = await openPage(ctx, 'solo');
	await page.goto(`${SITE}/`);
	await page.click('#home-single');
	await page.click('#single-new');
	await page.fill('#w-seed', String(SEED));
	await page.check('#w-must-mine');
	await page.click('#w-create');
	await page.click('#single-play');
	await waitInGame(page);
	await lock(page);
	await openCraft(page);
	check((await craftTabs(page)).includes('build'), 'the Craft screen has the Build tab', await craftTabs(page));
	await page.click('.craft-tab[data-craft-tab="build"]', { timeout: 30_000 });
	check(JSON.stringify(await cardIds(page)) === JSON.stringify(['research:shape_2x4', 'research:shape_4x4', 'research:shape_4x10', 'research:shape_10x10']), 'the Build tab holds the four research cards', await cardIds(page));
	await closeCraft(page);
	await lock(page);
	await page.keyboard.press('KeyT');
	check(await waitToast(page, 'Place: 1 block'), 'T before any research stays at 1 block');
	await ctx.close();
}

async function multi(browser: Browser): Promise<void> {
	console.log('\n== MULTIPLAYER: no mod host is running');
	const r = await fetch(`${SERVER}/worlds`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Shapes proof', seed: SEED, mustMine: true, gen: NEWEST_GEN_VERSION }) });
	const row: any = await r.json();
	const world: string = row.uuid;
	const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
	const a = await openPage(ctxA, 'A');
	await joinMp(a, 'Noah', world);
	await loadBlocks(a);
	await openCraft(a);
	check((await craftTabs(a)).includes('build'), 'MULTI: the Craft screen has the Build tab', await craftTabs(a));
	await closeCraft(a);
	await lock(a);

	await mc(a, (m) => { m.player.inventory = { ...m.player.inventory, stone: 120, copper_ore: 20, iron_ore: 30 }; });
	check(await learn(a, 'shape_2x4'), 'MULTI: Wide Placing 2x4 is learned with a click, with no host running');
	check(await waitToast(a, 'New: place 2x4 blocks!'), 'MULTI: the toast says what was learned');
	check(await learn(a, 'shape_4x4'), 'MULTI: Wide Placing 4x4 is learned (it needed 2x4 first)');
	check(!(await mc(a, (m) => m.player.research.has('shape_4x10'))), 'MULTI: 4x10 is not learned yet');

	await a.keyboard.press('KeyT');
	check(await waitToast(a, 'Place: 2x4, flat'), 'T goes to 2x4');
	await a.keyboard.press('KeyT');
	check(await waitToast(a, 'Place: 4x4, flat'), 'T goes to 4x4');
	await a.keyboard.press('KeyR');
	check(await waitToast(a, 'Place: 4x4, wall across'), 'R (no turnable block aimed) turns the shape: wall across the view');
	await a.keyboard.press('KeyR');
	await a.keyboard.press('KeyR');
	check(await waitToast(a, 'Place: 4x4, flat'), 'R goes round: away, then flat again');

	const ground = await hoverAbove(a);
	await mc(a, (m, id) => { m.player.hotbar = [id, ...m.player.hotbar.slice(1)]; m.player.selected = 0; m.player.inventory = { ...m.player.inventory, stone: 30 }; m.syncHotbar(); }, await a.evaluate(() => (window as any).__blocks.BLOCK_BY_NAME['stone'].id));
	await sleep(600);
	check(await until(async () => (await glowCount(a)) === 16, 8_000, 100), 'MULTI: the ghost glows on 16 cells', await glowCount(a));
	await a.screenshot({ path: join(SCRATCH, 'shapes-ghost.png') });
	const ghost = await mc(a, (m) => m.highlight.glow.count);
	await a.mouse.down({ button: 'right' });
	await a.mouse.up({ button: 'right' });
	const stone: number = await a.evaluate(() => (window as any).__blocks.BLOCK_BY_NAME['stone'].id);
	const count = (page: Page, y: number, g: number[]) => mc(page, (m, q) => {
		let n = 0;
		for (let x = q.g[0] - 8; x <= q.g[0] + 8; x++) for (let z = q.g[2] - 8; z <= q.g[2] + 8; z++) if (m.world.getBlock(x, q.y, z) === q.stone) n++;
		return n;
	}, { y, g, stone });
	check(await until(async () => (await count(a, ground[1] + 1, ground)) === 16, 10_000, 100), 'MULTI: a right click writes 16 stone on one level', await count(a, ground[1] + 1, ground));
	check(ghost === 16 && (await mc(a, (m) => m.player.inventory.stone)) === 14, 'MULTI: it spent 16 blocks (30 -> 14)', await mc(a, (m) => m.player.inventory.stone));

	const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
	const b = await openPage(ctxB, 'B');
	await joinMp(b, 'Mira', world);
	await loadBlocks(b);
	check(await until(async () => (await count(b, ground[1] + 1, ground)) === 16, 30_000, 200), 'MULTI: a second player sees the same 16 cells', await count(b, ground[1] + 1, ground));
	await ctxB.close();

	await mc(a, async (m) => { await m.saveNow(); });
	await sleep(1500);
	await a.reload();
	await a.waitForFunction(() => (window as any).__mc?.mp != null, null, { timeout: 120_000 }).catch(() => undefined);
	if (!(await a.evaluate(() => (window as any).__mc?.mp != null))) await joinMp(a, 'Noah', world);
	await a.waitForFunction(() => (window as any).__mc.loop.stats.streamQueue === 0, null, { timeout: 120_000 });
	await lock(a);
	check(await mc(a, (m) => m.player.research.has('shape_2x4') && m.player.research.has('shape_4x4')), 'MULTI: after a reload the research is still there (the server kept it)');
	await a.keyboard.press('KeyT');
	check(await waitToast(a, 'Place: 2x4'), 'MULTI: after the reload T still reaches 2x4');
	await ctxA.close();
}

async function main(): Promise<void> {
	buildNormalAtlas();
	const bin = buildMcserver(SCRATCH);
	const dbDir = mkdtempSync(join(SCRATCH, 'shapes-db-'));
	const sport = await freePort();
	const vport = await freePort();
	SERVER = `http://127.0.0.1:${sport}`;
	SITE = `http://127.0.0.1:${vport}`;
	assertLocalUrl(SERVER); assertLocalUrl(SITE);
	server = startMcserver({ bin, port: sport, dbDir, token: TOKEN, modToken: 'proof-mod', origins: [SITE] });
	server.stdout?.on('data', () => undefined);
	server.stderr?.on('data', () => undefined);
	await waitHttp(`${SERVER}/worlds`, { Authorization: `Bearer ${TOKEN}` });
	await startVite(vport, { VITE_MINICRAFT_MP_URL: SERVER, VITE_MINICRAFT_MP_TOKEN: TOKEN, VITE_MINICRAFT_API_URL: '' }, SCRATCH);
	console.log(`build-shapes-proof: server ${SERVER}, site ${SITE}, scratch ${SCRATCH}`);
	const browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
	try {
		await solo(browser);
		await multi(browser);
	} finally {
		await browser.close().catch(() => undefined);
	}
}

main().then(
	() => {
		check(violation === null, `no request left localhost${violation ? `: ${violation}` : ''}`);
		check(pageErrors.length === 0, `no page error (${pageErrors.length})`, pageErrors.slice(0, 3));
		console.log(failures.length === 0 ? '\nbuild-shapes-proof: ALL PASS' : `\nbuild-shapes-proof: ${failures.length} FAILED\n - ${failures.join('\n - ')}`);
		process.exit(violation !== null ? 2 : failures.length === 0 ? 0 : 1);
	},
	(e) => {
		console.error('build-shapes-proof: threw', e);
		process.exit(violation !== null ? 2 : 1);
	},
);
