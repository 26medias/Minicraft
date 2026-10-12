// scripts/siege-noswitch-proof.ts: the one real proof of "Treasure Siege without switches" (docs/superpowers/specs/2026-10-12-siege-no-switches-design.md).
//
//   npm run build:modhost && MODS_E2E_SCRATCH=<your scratch dir> npx tsx scripts/siege-noswitch-proof.ts
//
// It starts its OWN stack on free ports: an mcserver (temp database, player token `proof`, mod token `proof-mod`), the built host
// `dist-modhost/modhost.mjs` and a Vite dev server. One headless, muted Chromium plays twice with a fresh player and presses NO switch:
//   SOLO:  the Esc menu has no Treasure Siege entry; the Craft screen has the Research and Defence tabs; the Treasure Block is in the bag or on the bar;
//          after research, a defence and a treasure, "Small wave" typed in the I screen search box starts a wave (toast + director state `warn`).
//   MULTI: the same, in a world that nobody switched on (the server lists the siege in every world). "Small wave" before the treasure is refused with
//          the solo words; after it, the code travels page -> server -> host and the wave starts (toast from the host, HUD, wire).
// It saves three screenshots in the scratch directory. Exit 0 = all pass, 1 = a check failed, 2 = a request left localhost.
//
// SAFETY: every request that is not to the own site or the own server is aborted and fails the run. It never reads ~/minicraft-mp or a token file.
// Ports are stopped by number, and only the ones this script started (`fuser -k`).
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { NEWEST_GEN_VERSION } from '../src/engine/world/generation';
import { assertLocalUrl, buildMcserver, freePort, startMcserver, startModhost, startVite, stopAllPorts, stopChild, waitHttp } from './lib/mp-harness';
import { buildNormalAtlas } from './lib/atlas';

/* eslint-disable @typescript-eslint/no-explicit-any */

const ROOT = new URL('..', import.meta.url).pathname;
const SCRATCH = process.env.MODS_E2E_SCRATCH ?? '';
if (SCRATCH === '') {
	console.error('siege-noswitch-proof: set MODS_E2E_SCRATCH to your own scratch directory');
	process.exit(1);
}
mkdirSync(SCRATCH, { recursive: true });

const TOKEN = 'proof';
const MOD_TOKEN = 'proof-mod';
const BUNDLE = join(ROOT, 'dist-modhost/modhost.mjs');
const TREASURE = 1009;
const SEED = 2;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let SERVER = '', SITE = '';
let server: ChildProcess | null = null, host: ChildProcess | null = null;
const hostLog: string[] = [];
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
	try { host?.kill('SIGTERM'); } catch { /* gone */ }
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
const hasToast = async (page: Page, needle: string): Promise<boolean> => (await toastLog(page)).some((t) => t.includes(needle));
const waitToast = (page: Page, needle: string, ms = 20_000): Promise<boolean> => until(() => hasToast(page, needle), ms, 200);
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
const lookDown = (page: Page): Promise<void> => mc(page, (m) => { m.cam.yaw = 0; m.cam.pitch = -Math.PI / 2 + 0.01; });
const waitBlock = (page: Page, c: number[], id: number, ms = 15_000): Promise<boolean> =>
	page.waitForFunction(([x, y, z, id]) => (window as any).__mc.world.getBlock(x, y, z) === id, [c[0], c[1], c[2], id] as const, { timeout: ms }).then(() => true, () => false);

/** Puts the Treasure Block down with a real right click, from above. */
async function placeTreasure(page: Page): Promise<number[]> {
	await mc(page, (m) => { if (!m.player.hotbar.includes(1009)) { m.player.hotbar = [...m.player.hotbar.slice(0, 8), 1009]; m.syncHotbar(); } });
	await lock(page);
	const ground = await hoverAbove(page);
	await sleep(400);
	const cell = [ground[0], ground[1] + 1, ground[2]];
	await mc(page, (m) => { m.player.selected = m.player.hotbar.indexOf(1009); m.syncHotbar(); });
	await page.mouse.down({ button: 'right' });
	await page.mouse.up({ button: 'right' });
	const ok = await waitBlock(page, cell, TREASURE);
	await lookDown(page);
	return ok ? cell : [];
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

/** Research Shooters and craft a Berry Turret by real clicks. */
async function researchAndCraft(page: Page, shot: string | null): Promise<void> {
	await mc(page, (m) => { m.player.inventory = { ...m.player.inventory, stone: 60, iron_ore: 30, moss_block: 20 }; });
	await openCraft(page);
	if (shot !== null) await page.screenshot({ path: join(SCRATCH, shot) });
	await page.click('.craft-tab[data-craft-tab="siege:research"]', { timeout: 30_000 });
	await page.click('.craft-card[data-output="research:siege_shooters"] .craft-button', { timeout: 30_000 });
	await page.click('.craft-tab[data-craft-tab="siege:defence"]', { timeout: 30_000 });
	await page.click('.craft-card[data-output="block:berry_turret"] .craft-button', { timeout: 30_000 });
	await until(async () => (await mc(page, (m) => m.player.inventory.berry_turret ?? 0)) >= 1, 10_000, 100);
	await closeCraft(page);
	await lock(page);
}
/** Opens the I screen on its Blocks tab (the search box lives there; the screen reopens on the tab it was closed on). */
async function openBlocksTab(page: Page): Promise<void> {
	await page.keyboard.press('KeyI');
	await page.click('.inventory-tab[data-tab="blocks"]', { timeout: 30_000 });
	await page.waitForSelector('.inventory-search', { state: 'visible', timeout: 30_000 });
}
/** Types a code in the search box of the I screen (Blocks tab) and presses Enter, like a parent would. */
async function typeCode(page: Page, text: string): Promise<void> {
	await openBlocksTab(page);
	await page.fill('.inventory-search', text);
	await page.press('.inventory-search', 'Enter');
	await sleep(300);
	await closeCraft(page);
	await lock(page);
}
async function waitInGame(page: Page): Promise<void> {
	await page.waitForFunction(() => (window as any).__mc !== undefined, null, { timeout: 120_000 });
	await page.waitForFunction(() => { const m = (window as any).__mc; return m.loop.stats.streamQueue === 0 && m.loop.stats.mounted >= 81; }, null, { timeout: 120_000 });
}
async function escButtons(page: Page): Promise<string[]> {
	// A lost pointer lock opens the Esc menu; with no lock the Escape key does.
	for (let i = 0; i < 5; i++) {
		if (await page.locator('#pause-root button').first().isVisible().catch(() => false)) break;
		if (await page.evaluate(() => !!document.pointerLockElement)) await page.evaluate(() => document.exitPointerLock());
		else await page.keyboard.press('Escape');
		await page.waitForSelector('#pause-root button', { state: 'visible', timeout: 8_000 }).catch(() => undefined);
	}
	const ids = await page.locator('#pause-root button').evaluateAll((els) => els.map((e) => e.id));
	await page.screenshot({ path: join(SCRATCH, 'esc-menu.png') });
	await page.click('#pause-resume');
	return ids;
}

// ---------------------------------------------------------------------------------------------

async function solo(browser: Browser): Promise<void> {
	console.log('\n== SOLO: a fresh world, no switch pressed');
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

	const ids = await escButtons(page);
	check(!ids.includes('pause-mods'), `the Esc menu has no Treasure Siege entry (${ids.join(', ')})`);
	await lock(page);
	check(await mc(page, (m) => m.modHost !== null && m.modHost.enabledPacks().includes('siege')), 'the host runs the siege with no switch');
	const treasure = await mc(page, (m) => ({ bar: m.player.hotbar.includes(1009), bag: (m.player.inventory.treasure_block ?? 0) >= 1 }));
	check(treasure.bar || treasure.bag, 'the Treasure Block is in the bag or on the bar', treasure);

	const cell = await placeTreasure(page);
	check(cell.length === 3, `the treasure is down at ${cell.join(',')}`);
	await researchAndCraft(page, 'solo-1-craft-tabs.png');
	await openCraft(page);
	const tabs = await craftTabs(page);
	check(tabs.includes('siege:research') && tabs.includes('siege:defence'), 'the Craft screen has the Research and Defence tabs', tabs);
	await closeCraft(page);
	await lock(page);

	await typeCode(page, 'Small wave');
	check(await waitToast(page, 'small wave is coming'), 'SOLO: "Small wave" shows its toast');
	const d = await mc(page, (m) => m.modHost.apiOf('siege')?.storage.get('director') as { state: string } | undefined);
	check(d?.state === 'warn' || d?.state === 'active', `SOLO: the director is in a wave (${d?.state})`);
	await page.screenshot({ path: join(SCRATCH, 'solo-2-small-wave.png') });
	await ctx.close();
}

async function multi(browser: Browser): Promise<void> {
	console.log('\n== MULTIPLAYER: a world nobody switched on, a fresh player, no switch pressed');
	const r = await fetch(`${SERVER}/worlds`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'NS proof', seed: SEED, mustMine: true, gen: NEWEST_GEN_VERSION }) });
	const row: any = await r.json();
	check(Array.isArray(row.mods) && row.mods.includes('siege'), 'POST /worlds: the new world lists the siege with no switch', row.mods);
	const world: string = row.uuid;
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
	const page = await openPage(ctx, 'multi');
	await page.addInitScript(() => { if (!localStorage.getItem('minicraft:v1:mp')) localStorage.setItem('minicraft:v1:mp', JSON.stringify({ name: 'Noah', skin: 'milo', worldId: null })); });
	await page.goto(`${SITE}/`);
	await page.click('#home-multi');
	await page.waitForSelector(`#mp-worlds .world-row[data-id="${world}"]`, { timeout: 60_000 });
	await page.click(`#mp-worlds .world-row[data-id="${world}"]`);
	await page.click('#mp-play');
	await page.waitForFunction(() => (window as any).__mc?.mp != null, null, { timeout: 120_000 });
	await page.waitForFunction(() => (window as any).__mc.loop.stats.streamQueue === 0, null, { timeout: 120_000 });
	await lock(page);

	const ids = await escButtons(page);
	check(!ids.includes('pause-mods'), `the Esc menu has no Treasure Siege entry (${ids.join(', ')})`);
	await lock(page);
	check(await until(async () => (await mc(page, (m) => m.modLink.state()))?.on === true, 30_000), 'the link is on with no switch');
	check(await until(() => hostLog.some((l) => /roster \+noah/.test(l)), 60_000, 200), 'the host has Noah on its roster');
	check(await until(async () => (await mc(page, (m) => m.modLink.state()))?.hostUp === true, 30_000), 'the page knows the host is up');
	const bar = await mc(page, (m) => m.player.hotbar.includes(1009));
	check(bar, 'the Treasure Block is on the bar');

	// A refusal first: the same words as solo, and they come back from the HOST (page -> server -> host -> page).
	await typeCode(page, 'Small wave');
	check(await waitToast(page, 'Put your treasure down first.'), 'MULTI: "Small wave" before a treasure is refused with the solo words, from the host');
	// A text that is not a code is not sent and not swallowed: it stays in the search box.
	await openBlocksTab(page);
	await page.fill('.inventory-search', 'stone');
	await page.press('.inventory-search', 'Enter');
	check((await page.inputValue('.inventory-search')) === 'stone', 'MULTI: an ordinary search is not swallowed by the code door');
	await page.fill('.inventory-search', '');
	await closeCraft(page);
	await lock(page);

	const cell = await placeTreasure(page);
	check(cell.length === 3, `the treasure is down at ${cell.join(',')}`);
	await researchAndCraft(page, 'multi-0-craft-tabs.png');
	await openCraft(page);
	const tabs = await craftTabs(page);
	check(tabs.includes('siege:research') && tabs.includes('siege:defence'), 'the Craft screen has the Research and Defence tabs', tabs);
	await closeCraft(page);
	await lock(page);
	// The host needs to know the craft (the craft mark makes it sure even when the frame came first).
	await sleep(1500);
	await typeCode(page, 'Small wave');
	check(await waitToast(page, 'small wave is coming'), 'MULTI: "Small wave" starts a wave: the toast comes from the host');
	check(await until(async () => ((await page.evaluate(() => (document.getElementById('mod-hud-big') as HTMLElement | null)?.innerText ?? '')).includes('wave')), 20_000, 200), 'MULTI: the big HUD text announces the wave');
	await page.screenshot({ path: join(SCRATCH, 'multi-3-small-wave.png') });
	await ctx.close();
}

async function main(): Promise<void> {
	buildNormalAtlas();
	const bin = buildMcserver(SCRATCH);
	const dbDir = mkdtempSync(join(SCRATCH, 'proof-db-'));
	const sport = await freePort();
	const vport = await freePort();
	SERVER = `http://127.0.0.1:${sport}`;
	SITE = `http://127.0.0.1:${vport}`;
	assertLocalUrl(SERVER); assertLocalUrl(SITE);
	server = startMcserver({ bin, port: sport, dbDir, token: TOKEN, modToken: MOD_TOKEN, origins: [SITE] });
	server.stdout?.on('data', () => undefined);
	server.stderr?.on('data', () => undefined);
	await waitHttp(`${SERVER}/worlds`, { Authorization: `Bearer ${TOKEN}` });
	await startVite(vport, { VITE_MINICRAFT_MP_URL: SERVER, VITE_MINICRAFT_MP_TOKEN: TOKEN, VITE_MINICRAFT_API_URL: '' }, SCRATCH);
	host = startModhost({ bundle: BUNDLE, server: SERVER, modToken: MOD_TOKEN });
	const take = (d: Buffer) => { for (const l of String(d).split('\n')) if (l !== '') hostLog.push(l); };
	host.stdout?.on('data', take);
	host.stderr?.on('data', take);
	console.log(`siege-noswitch-proof: server ${SERVER}, site ${SITE}, scratch ${SCRATCH}`);
	const browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
	try {
		await solo(browser);
		await multi(browser);
	} finally {
		await browser.close().catch(() => undefined);
		if (host !== null) await stopChild(host);
	}
}

main().then(
	() => {
		check(violation === null, `no request left localhost${violation ? `: ${violation}` : ''}`);
		check(pageErrors.length === 0, `no page error (${pageErrors.length})`, pageErrors.slice(0, 3));
		console.log(failures.length === 0 ? '\nsiege-noswitch-proof: ALL PASS' : `\nsiege-noswitch-proof: ${failures.length} FAILED\n - ${failures.join('\n - ')}`);
		process.exit(violation !== null ? 2 : failures.length === 0 ? 0 : 1);
	},
	(e) => {
		console.error('siege-noswitch-proof: threw', e);
		console.error(hostLog.slice(-8).join('\n'));
		process.exit(violation !== null ? 2 : 1);
	},
);
