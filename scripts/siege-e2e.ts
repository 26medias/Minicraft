// scripts/siege-e2e.ts — the Treasure Siege end-to-end test: it presses the real UI (siege spec §10.3 "E2E", plan B5.3).
//
//   MODS_E2E_SCRATCH=<your scratch dir> npm run e2e:siege
//
// The pack is SHIPPED, so this runs the production shape: no dev flag, no devpack atlas (the normal atlas is rebuilt first).
// One muted headless Chromium against ONE Vite server of our own. Three runs, each in a new must-mine world:
//
//   Run 1 (win, then the hard fall). Esc names the entry "Treasure Siege"; the pack goes ON; the fast `tuning` is merged into the
//        world's meta record (see below) and the page is reloaded; the treasure is put down; Shooters is researched and a Berry
//        Turret crafted (real clicks) and put down beside it. A wave comes: the gate stands on the M map, a zombie appears, the
//        turret pops it, it drops a bone, the wave is won (`flags.won` 1). The same world then goes on as RUN 3 below.
//   Run 2 (no defence placed). Same start, the turret is crafted but NOT put down. The wave reaches the treasure; it falls SOFTLY
//        (wave 1 and no win yet): only the treasure cell is removed, the block is back with the player, the state ends at `off`.
//   Run 3 (the hut, after a won wave; the world of run 1). The turret is dug up, a stone hut with a door is built round the treasure,
//        four pillars stand outside the blast. Wave 2 (`blastBreaksFromWave` is 2 in this tuning, and a wave was won) takes the
//        treasure: AT MOST the hemisphere goes (radius 3, the treasure's level and above); the ground under it and the pillars stay.
//
// Tuning injection (spec §10.3): `page.addInitScript` MERGES `tuning` (fast timers, inside the clamp ranges of `resolveTuning`)
// into the world's meta record `minicraft:v3:world:<uuid>:meta` at `mods.storage.siege.tuning`, but ONLY once that record shows
// `mods.enabled` containing `siege` (the autosave debounce is 5 s: the test calls `saveNow()` first; patching after load is wiped by
// the pagehide save). It is idempotent, so it runs on every document of the page. The page is reloaded once after the pack is ON.
// Screenshots go to MODS_E2E_SCRATCH. Exit 0 = all green; 1 = a check failed; 2 = a non-localhost request was attempted.
//
// SAFETY (same rules as scripts/mods-e2e.ts and scripts/mp-e2e.ts): its OWN Vite server on a free port (never 5173-5175),
// `--strictPort`, API URL, multiplayer URL and token all BLANK; every request to a host other than localhost/127.0.0.1 is aborted
// and FAILS the run; the browser is muted (--mute-audio); the server is stopped by port only (`fuser -k <port>/tcp`, never pkill).
// The kid's worlds live at noah.leap-forward.ca: never point this there. It never touches the live multiplayer server.
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { buildNormalAtlas } from './lib/atlas';

/* eslint-disable @typescript-eslint/no-explicit-any */

const ROOT = new URL('..', import.meta.url).pathname;
const SCRATCH = process.env.MODS_E2E_SCRATCH ?? '';
if (SCRATCH === '') {
	console.error('siege-e2e: set MODS_E2E_SCRATCH to your own scratch directory (screenshots, the vite cache); there is no default');
	process.exit(1);
}
mkdirSync(SCRATCH, { recursive: true });

const SEED = 11;
const CANVAS = '#app > canvas[data-engine]';
const TREASURE = 1009;
const BERRY_TURRET = 1108; // the base id; its facings and empty variants are 1108..1115 (ids.json)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The fast tuning of every run. Every value lies inside the clamp ranges of mods/siege/tuning.ts (B11); a value outside would be clamped and the run would be slow. */
const tuning = (blastBreaksFromWave: number, idleMs: number) => ({
	v: 1,
	director: {
		armedMs: [20_000, 20_000], idleMs: [idleMs, idleMs], warnMs: 6_000, bigTextMs: 2_000, spawnWindowMs: 3_000,
		gateDistance: [35, 38], attackMs: 4_000, pollMs: 500, blastBreaksFromWave,
	},
	ai: { stuckMs: 30_000 },
	mobs: { zombie: { speed: 5 } },
	// Two hits pop a zombie (hp 10), a shot every half second: a turret beside the treasure wins wave 1 before the 4 s attack ends.
	defences: { berry_turret: { damage: 5, rate: 120 } },
});

// ---------------------------------------------------------------------------------------------
// Reporting

const failures: string[] = [];
function check(ok: boolean, what: string): boolean {
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
	if (!ok) failures.push(what);
	return ok;
}

// ---------------------------------------------------------------------------------------------
// Servers (ours only, stopped by port)

const ownedPorts = new Set<number>();
const children: ChildProcess[] = [];

function stopPort(port: number): void {
	spawnSync('fuser', ['-k', `${port}/tcp`], { stdio: 'ignore' });
}
function stopAll(): void {
	for (const p of ownedPorts) stopPort(p);
	for (const c of children) c.kill();
	for (const p of ownedPorts) rmSync(join(SCRATCH, `vite-cache-${p}`), { recursive: true, force: true });
}
process.on('exit', stopAll);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => process.exit(130));

/** A free TCP port that is not one of the dev servers other sessions use. */
async function freePort(): Promise<number> {
	for (;;) {
		const port = await new Promise<number>((resolve, reject) => {
			const s = createServer();
			s.once('error', reject);
			s.listen(0, '127.0.0.1', () => {
				const p = (s.address() as { port: number }).port;
				s.close(() => resolve(p));
			});
		});
		if (port < 5173 || port > 5175) return port;
	}
}

async function startVite(port: number): Promise<void> {
	if (spawnSync('fuser', [`${port}/tcp`], { stdio: 'ignore' }).status === 0) throw new Error(`port ${port} is busy`);
	const p = spawn('npx', ['vite', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
		cwd: ROOT,
		// The production shape: no MC_DEVPACK (the pack is shipped), no MC_NO_SHIPPED; all three network variables blank.
		env: {
			...process.env,
			MC_DEVPACK: '',
			MC_NO_SHIPPED: '',
			VITE_MINICRAFT_API_URL: '',
			VITE_MINICRAFT_MP_URL: '',
			VITE_MINICRAFT_MP_TOKEN: '',
			VITE_CACHE_DIR: join(SCRATCH, `vite-cache-${port}`),
		},
		stdio: 'ignore',
	});
	children.push(p);
	ownedPorts.add(port);
	for (let i = 0; i < 120; i++) {
		if (p.exitCode !== null) throw new Error(`vite exited with ${p.exitCode} (is port ${port} busy?)`);
		try {
			const r = await fetch(`http://127.0.0.1:${port}/`);
			if (r.status < 500) return;
		} catch {
			// not up yet
		}
		await sleep(500);
	}
	throw new Error(`vite on ${port} never came up`);
}

// ---------------------------------------------------------------------------------------------
// The browser

type Seen = { pageErrors: string[]; consoleErrors: string[] };
const seen: Seen = { pageErrors: [], consoleErrors: [] };
let violation: string | null = null;

/** Console noise that is not the game's: GL driver warnings, the favicon, and the aborted calls. */
const IGNORED = [/GL Driver Message/i, /favicon/i, /WebGL/i, /GPU stall/i, /ERR_NETWORK_CHANGED/, /net::ERR_FAILED/];

/**
 * The init script of every document of the page: it (1) merges the tuning into the meta record of every world that has the siege ON
 * (idempotent), and (2) logs every toast text it sees, so a toast that comes and goes between two polls is still found.
 */
const initScript = (t: unknown): string => `(() => {
	try {
		for (let i = 0; i < localStorage.length; i++) {
			const k = localStorage.key(i);
			if (!k || !/^minicraft:v3:world:[^:]+:meta$/.test(k)) continue;
			const rec = JSON.parse(localStorage.getItem(k));
			if (!rec.mods || !Array.isArray(rec.mods.enabled) || !rec.mods.enabled.includes('siege')) continue;
			rec.mods.storage = rec.mods.storage || {};
			rec.mods.storage.siege = Object.assign({}, rec.mods.storage.siege, { tuning: ${JSON.stringify(t)} });
			localStorage.setItem(k, JSON.stringify(rec));
		}
	} catch (e) { /* no storage: the run then fails its own checks */ }
	window.__name = (f) => f;
	window.__toastLog = [];
	setInterval(() => {
		const el = document.getElementById('mp-toasts');
		const text = el ? el.innerText : '';
		if (text && !window.__toastLog.includes(text)) window.__toastLog.push(text);
	}, 100);
})();`;

async function openPage(ctx: BrowserContext, origin: string, t: unknown): Promise<Page> {
	const page = await ctx.newPage();
	await page.route('**/*', (route) => {
		const url = new URL(route.request().url());
		if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
			if (url.origin === origin) return route.continue();
			return route.abort(); // another local port is never answered
		}
		violation = url.href;
		console.error(`siege-e2e: ABORT, the page tried to reach ${url.href} (only localhost is allowed)`);
		void route.abort();
		return undefined;
	});
	page.on('pageerror', (e) => seen.pageErrors.push(String(e.stack ?? e)));
	page.on('console', (m) => {
		if (m.type() !== 'error') return;
		const text = m.text();
		if (IGNORED.some((r) => r.test(text))) return;
		seen.consoleErrors.push(text);
	});
	await page.addInitScript(initScript(t));
	return page;
}

async function goto(page: Page, url: string): Promise<void> {
	try {
		await page.goto(url);
	} catch (e) {
		console.log(`   (first navigation failed: ${(e as Error).message.split('\n')[0]}; retrying once)`);
		await sleep(1000);
		await page.goto(url);
	}
}

const mcEval = <T>(page: Page, fn: (m: any, arg: any) => T, arg?: unknown): Promise<T> =>
	page.evaluate(`(${fn.toString()})(window.__mc, ${JSON.stringify(arg ?? null)})`) as Promise<T>;

async function loadBlocks(page: Page): Promise<void> {
	await page.evaluate(async () => {
		const w = window as any;
		if (w.__blocks) return;
		const u = '/src/data/blocks.data.ts';
		w.__blocks = await import(/* @vite-ignore */ u);
	});
}

async function waitInGame(page: Page): Promise<void> {
	await page.waitForFunction(() => (window as any).__mc !== undefined, null, { timeout: 90_000 });
	await page.waitForFunction(() => {
		const m = (window as any).__mc;
		return m.loop.stats.streamQueue === 0 && m.loop.stats.mounted >= 81;
	}, null, { timeout: 90_000 });
}

async function newWorld(page: Page, base: string): Promise<void> {
	await goto(page, base);
	await page.click('#home-single');
	await page.click('#single-new');
	await page.fill('#w-seed', String(SEED));
	await page.check('#w-must-mine');
	await page.click('#w-create');
	await page.click('#single-play');
	await waitInGame(page);
}

/** After a reload: back into the one world of this page's storage. */
async function replay(page: Page): Promise<void> {
	await page.reload().catch(async () => { await sleep(1000); await page.reload(); });
	await page.waitForSelector('#home-single', { timeout: 30_000 });
	await page.click('#home-single');
	await page.waitForSelector('#single-play');
	await page.click('#single-play');
	await waitInGame(page);
}

/** Pointer lock on the game canvas: the right click needs it; a lost lock opens the Esc menu 150 ms later. */
async function lock(page: Page): Promise<boolean> {
	const locked = () => page.evaluate((sel) => document.pointerLockElement === document.querySelector(sel), CANVAS);
	if (await locked()) return true;
	await sleep(300);
	if (await page.locator('#pause-resume').isVisible()) await page.click('#pause-resume');
	else await page.locator(CANVAS).click();
	return page.waitForFunction((sel) => document.pointerLockElement === document.querySelector(sel), CANVAS, { timeout: 5_000 }).then(() => true, () => false);
}

const closeMenu = async (page: Page): Promise<void> => {
	if (await page.locator('#mods-panel').count() > 0) await page.click('#pause-back');
	await page.click('#pause-resume');
};
async function openCraft(page: Page): Promise<void> {
	await page.keyboard.press('KeyI');
	await page.click('.inventory-tab[data-tab="craft"]');
}
async function closeCraft(page: Page): Promise<void> {
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => document.querySelector('.inventory-tab[data-tab="craft"]') === null || (document.querySelector('.inventory-tab[data-tab="craft"]') as HTMLElement).offsetParent === null, null, { timeout: 5_000 });
}

/**
 * The pack-OFF checks, on the new world before anything is switched on (final review 2, N8). The siege ships, so a world that never
 * switched it on must look exactly like the game before: no `mods` key in its save, no research or treasure in the player, no pack item on
 * the bar or in the bag, three Craft tabs (pickaxes, boom, toys), no page error. No vitest test can see a missing `refreshPacks()` at
 * load (M27); this does: it makes the pack tiles and the two pack tabs show up here, before the first click of the run.
 */
async function packOffChecks(page: Page, name: string): Promise<void> {
	await loadBlocks(page);
	await mcEval(page, (m) => m.saveNow());
	const save = await page.evaluate(() => {
		for (let i = 0; i < localStorage.length; i++) {
			const k = localStorage.key(i)!;
			if (/^minicraft:v3:world:[^:]+:meta$/.test(k)) return JSON.parse(localStorage.getItem(k)!) as Record<string, any>;
		}
		return null;
	});
	check(save !== null, `${name}: pack off: the world's save record is there`);
	check(save !== null && !('mods' in save), `${name}: pack off: no \`mods\` key in the save record (keys: ${save === null ? '-' : Object.keys(save).join(',')})`);
	check(save !== null && !('research' in (save.player ?? {})) && !('treasure' in (save.player ?? {})), `${name}: pack off: no research and no treasure in the saved player (${save === null ? '-' : Object.keys(save.player ?? {}).join(',')})`);
	const packItems = await page.evaluate(() => {
		const w = window as any;
		const { player } = w.__mc;
		const B = w.__blocks;
		const isPack = (name: string) => (B.BLOCK_BY_NAME[name]?.id ?? 0) >= 1100;
		return {
			bar: (player.hotbar as number[]).filter((id) => id >= 1100 || id === 1009),
			bag: Object.keys(player.inventory).filter((k) => isPack(k) || k === 'treasure_block'),
		};
	});
	check(packItems.bar.length === 0 && packItems.bag.length === 0, `${name}: pack off: no pack item on the bar or in the bag (bar ${packItems.bar.join(',')}; bag ${packItems.bag.join(',')})`);
	await openCraft(page);
	// Every tab button in the DOM, shown or hidden: a pack tab that is merely hidden still means the screen was not narrowed to this world.
	const tabs = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.craft-tab')].map((b) => b.dataset.craftTab));
	check(JSON.stringify(tabs) === JSON.stringify(['pickaxes', 'boom', 'toys']), `${name}: pack off: the Craft tabs are exactly pickaxes, boom, toys (got ${tabs.join(', ')})`);
	await closeCraft(page);
	await page.keyboard.press('KeyI');
	const tiles = await page.evaluate(() => {
		const B = (window as any).__blocks;
		return [...document.querySelectorAll<HTMLElement>('.inventory-tile')].map((t) => t.dataset.block as string).filter((n) => (B.BLOCK_BY_NAME[n]?.id ?? 0) >= 1100);
	});
	check(tiles.length === 0, `${name}: pack off: the inventory shows no pack block tile (${tiles.join(', ')})`);
	await closeCraft(page);
	check(seen.pageErrors.length === 0, `${name}: pack off: no page error so far (${seen.pageErrors.length})`);
}

type Spot = { cell: number[]; feet: number[] };
/** Flies the player 4 blocks above the ground of a column (dx, dz from where it is), looking straight down, and returns the ground cell. */
async function hoverAbove(page: Page, dx: number, dz: number, yaw: number): Promise<Spot> {
	await loadBlocks(page);
	return page.evaluate(([dx, dz, yaw]) => {
		const w = window as any;
		const { world, player, cam } = w.__mc;
		const B = w.__blocks;
		const x = Math.floor(player.position[0]) + dx;
		const z = Math.floor(player.position[2]) + dz;
		let y = world.height - 2;
		while (y > 1 && !(B.isSolid(world.getBlock(x, y, z)) && !B.isLiquid(world.getBlock(x, y, z)))) y--;
		player.flying = true;
		player.vy = 0;
		player.position = [x + 0.5, y + 4, z + 0.5];
		cam.yaw = yaw;
		cam.pitch = -Math.PI / 2 + 0.01;
		return { cell: [x, y, z], feet: [x + 0.5, y + 4, z + 0.5] };
	}, [dx, dz, yaw]);
}

/** Playwright's synthetic mouse events carry a bogus movement while the pointer is locked: look straight down again after a click. */
async function lookDown(page: Page, yaw: number): Promise<void> {
	await mcEval(page, (m, yaw) => { m.cam.yaw = yaw; m.cam.pitch = -Math.PI / 2 + 0.01; }, yaw);
	await sleep(150);
}

const blockAt = (page: Page, c: number[]) => page.evaluate((c) => (window as any).__mc.world.getBlock(c[0], c[1], c[2]) as number, c);
const waitBlock = (page: Page, c: number[], pred: string, ms = 8_000) =>
	page.waitForFunction(([x, y, z, pred]) => {
		const id = (window as any).__mc.world.getBlock(x, y, z);
		return (new Function('id', `return ${pred}`) as (id: number) => boolean)(id);
	}, [c[0], c[1], c[2], pred] as const, { timeout: ms }).then(() => true, () => false);
const hotbar = (page: Page) => mcEval(page, (m) => [...m.player.hotbar] as number[]);
const inv = (page: Page) => mcEval(page, (m) => ({ ...m.player.inventory }) as Record<string, number>);
const toasts = (page: Page) => page.evaluate(() => ((window as any).__toastLog as string[]).join(' | '));
const director = (page: Page) => mcEval(page, (m) => m.modHost.apiOf('siege')?.storage.get('director') as { state: string; wave: number; sessions: number; flags: { won: number; crafted: boolean } } | undefined);
const mobCount = (page: Page) => mcEval(page, (m) => m.renderer.scene.children.filter((c: any) => String(c.name).startsWith('mob-siege:')).length as number);

/** Waits for the director to reach a state. Returns the record, or null on timeout. */
async function waitState(page: Page, states: string[], ms: number): Promise<{ state: string; wave: number; flags: { won: number } } | null> {
	const t0 = Date.now();
	for (;;) {
		const d = await director(page);
		if (d !== undefined && states.includes(d.state)) return d;
		if (Date.now() - t0 > ms) return null;
		await sleep(250);
	}
}
async function waitToast(page: Page, needle: string, ms = 10_000): Promise<boolean> {
	return page.waitForFunction((n) => ((window as any).__toastLog as string[]).some((t) => t.includes(n)), needle, { timeout: ms }).then(() => true, () => false);
}

/** Selects a hotbar slot holding `id`. */
async function select(page: Page, id: number): Promise<boolean> {
	return page.evaluate((id) => {
		const m = (window as any).__mc;
		const s = m.player.hotbar.indexOf(id);
		if (s < 0) return false;
		m.player.selected = s;
		m.syncHotbar();
		return true;
	}, id);
}

/** A real right click on the block under the crosshair (looking straight down). */
async function rightClick(page: Page): Promise<void> {
	await page.mouse.down({ button: 'right' });
	await page.mouse.up({ button: 'right' });
}

/** Mines the block at `cell` with a real held left button, from straight above. */
async function mineCell(page: Page, cell: number[]): Promise<boolean> {
	await mcEval(page, (m, c) => {
		m.player.flying = true;
		m.player.vy = 0;
		m.player.position = [c[0] + 0.5, c[1] + 3, c[2] + 0.5];
		m.cam.pitch = -Math.PI / 2 + 0.01;
	}, cell);
	await sleep(400);
	await mcEval(page, (m) => m.loop.setLeftMouseDown(true));
	const ok = await waitBlock(page, cell, 'id === 0', 20_000);
	await mcEval(page, (m) => m.loop.setLeftMouseDown(false));
	return ok;
}

/** The ids of a box of cells, as a flat array in x, y, z order. */
const snapshot = (page: Page, c: number[], rx: number, ry0: number, ry1: number, rz: number) =>
	page.evaluate(([cx, cy, cz, rx, ry0, ry1, rz]) => {
		const { world } = (window as any).__mc;
		const out: number[] = [];
		for (let x = cx - rx; x <= cx + rx; x++) for (let y = cy - ry0; y <= cy + ry1; y++) for (let z = cz - rz; z <= cz + rz; z++) out.push(world.getBlock(x, y, z));
		return out;
	}, [c[0], c[1], c[2], rx, ry0, ry1, rz] as const);

// ---------------------------------------------------------------------------------------------
// The shared start of a run

type Rig = { page: Page; ctx: BrowserContext; treasure: number[] };

/** A new world, the Esc entry, the pack ON, the tuning merged, the treasure put down, Shooters researched, the Berry Turret crafted. */
async function startRun(browser: Browser, base: string, name: string, t: unknown): Promise<Rig> {
	console.log(`\n== ${name}: start`);
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
	const page = await openPage(ctx, new URL(base).origin, t);
	await newWorld(page, base);
	check(await mcEval(page, (m) => m.mustMine), `${name}: the world is a must-mine world`);
	check(await mcEval(page, (m) => !m.modDrawing.built() && m.modHost.markers().length === 0), `${name}: the pack is off by default: no mob renderer, no marker`);
	await packOffChecks(page, name);

	// The Esc entry is named after the one shipped pack; the id stays pause-mods.
	await page.keyboard.press('Escape');
	await page.waitForSelector('#pause-mods');
	const entry = (await page.locator('#pause-mods').innerText()).trim();
	check(entry === 'Treasure Siege', `${name}: the Esc entry reads "Treasure Siege" (got ${JSON.stringify(entry)})`);
	const ids = await page.locator('#pause-root button').evaluateAll((els) => els.map((e) => e.id));
	check(ids[ids.indexOf('pause-graphics') + 1] === 'pause-mods', `${name}: the entry sits right after Graphics (${ids.join(', ')})`);
	await page.click('#pause-mods');
	await page.waitForSelector('#mods-panel');
	check((await page.locator('#pause-title').innerText()).trim() === 'Treasure Siege', `${name}: the panel title follows the entry`);
	check((await page.locator('#mods-switch-siege').getAttribute('data-state')) === 'off', `${name}: the Treasure Siege switch starts OFF`);
	await page.screenshot({ path: join(SCRATCH, `${name}-1-panel-off.png`) });
	await page.click('#mods-switch-siege');
	await page.waitForSelector('#mods-switch-siege[data-state="on"]');
	check(await mcEval(page, (m) => m.modDrawing.built()), `${name}: switched ON: the mob renderer is built by the switch handler`);
	await page.screenshot({ path: join(SCRATCH, `${name}-2-panel-on.png`) });
	await closeMenu(page);

	// Save, then reload: the init script merges the tuning into the meta record that now lists the pack.
	await mcEval(page, (m) => m.saveNow());
	await page.waitForFunction(() => {
		for (let i = 0; i < localStorage.length; i++) {
			const k = localStorage.key(i)!;
			if (/^minicraft:v3:world:[^:]+:meta$/.test(k) && (JSON.parse(localStorage.getItem(k)!).mods?.enabled ?? []).includes('siege')) return true;
		}
		return false;
	}, null, { timeout: 15_000 });
	await replay(page);
	const stored = await mcEval(page, (m) => m.modHost.apiOf('siege')?.storage.get('tuning') ?? null);
	check(JSON.stringify(stored) === JSON.stringify(t), `${name}: the tuning is in the pack's storage after the reload`);
	check(await mcEval(page, (m) => m.modDrawing.built()), `${name}: after the reload the mob renderer is built (the pack is still ON)`);
	// A new world's bar is full of blocks, so the grant leaves the treasure in the bag ("Open it with <key> and put it on your bar").
	{ const bar = await hotbar(page), bag = await inv(page); check(bar.includes(TREASURE) || bag.treasure_block === 1, `${name}: the treasure is granted once (bar ${bar.join(',')}; bag ${bag.treasure_block})`); }
	// The test puts it on the bar the way the bag screen would (a drag is not what this run is about).
	await mcEval(page, (m) => { if (!m.player.hotbar.includes(1009)) { m.player.hotbar = [...m.player.hotbar.slice(0, 8), 1009]; m.syncHotbar(); } });
	check((await hotbar(page)).includes(TREASURE), `${name}: the treasure block is on the bar`);

	// Ores for the research and the turret go straight into the bag (mining them is not what this test is about).
	await mcEval(page, (m) => { m.player.inventory = { ...m.player.inventory, stone: 40, iron_ore: 20, moss_block: 12 }; });

	// The treasure goes down: a real right click from above.
	await lock(page);
	const spot = await hoverAbove(page, 0, 0, 0);
	await sleep(400);
	const treasure = [spot.cell[0], spot.cell[1] + 1, spot.cell[2]];
	check(await select(page, TREASURE), `${name}: the treasure is selected`);
	await rightClick(page);
	check(await waitBlock(page, treasure, `id === ${TREASURE}`), `${name}: a right click put the treasure down at ${treasure.join(',')}`);
	check(await mcEval(page, (m) => m.player.treasure !== null && m.player.treasure !== undefined), `${name}: the player's treasure is placed`);
	check(await waitToast(page, 'Your treasure is here. Open I, then Craft, to make shooters.'), `${name}: the engine toast names the next step ("Your treasure is here. Open I, then Craft, to make shooters.")`);
	await lookDown(page, 0);

	// Research and craft with real clicks.
	await openCraft(page);
	const tabs = await page.locator('.craft-tab').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.craftTab));
	check(tabs.includes('siege:research') && tabs.includes('siege:defence'), `${name}: the Craft screen has the Research and Defence tabs (${JSON.stringify(tabs)})`);
	await page.click('.craft-tab[data-craft-tab="siege:research"]');
	await page.click('.craft-card[data-output="research:siege_shooters"] .craft-button');
	check(await mcEval(page, (m) => [...m.player.research].includes('siege_shooters')), `${name}: Shooters is researched`);
	check(await waitToast(page, 'New: Pebble Shooter, Berry Turret, Pop Mine!'), `${name}: the learned toast names the new things`);
	await page.click('.craft-tab[data-craft-tab="siege:defence"]');
	const first = await page.locator('.craft-card').first().getAttribute('data-output');
	check(first === 'block:berry_turret', `${name}: the Defence tab lists the Berry Turret first (${first})`);
	await page.screenshot({ path: join(SCRATCH, `${name}-3-defence-tab.png`) });
	await page.click('.craft-card[data-output="block:berry_turret"] .craft-button');
	check(((await inv(page)).berry_turret ?? 0) === 1, `${name}: a Berry Turret is crafted`);
	check(await waitToast(page, 'Waves are coming!'), `${name}: the first-defence toast`);
	await closeCraft(page);
	await lock(page);
	return { page, ctx, treasure };
}

// ---------------------------------------------------------------------------------------------
// The runs

async function run1(browser: Browser, base: string): Promise<Rig> {
	const name = 'run1';
	const rig = await startRun(browser, base, name, tuning(2, 90_000));
	const { page, treasure } = rig;

	// The turret goes down two blocks from the treasure.
	const spot = await hoverAbove(page, 2, 0, 0);
	await sleep(400);
	const turret = [spot.cell[0], spot.cell[1] + 1, spot.cell[2]];
	check(await select(page, BERRY_TURRET), `${name}: the turret is selected`);
	await rightClick(page);
	check(await waitBlock(page, turret, 'id >= 1108 && id <= 1115'), `${name}: the Berry Turret is put down at ${turret.join(',')}`);
	await hoverAbove(page, -2, 0, 0); // back over the treasure
	await lookDown(page, 0);
	await mcEval(page, (m, t) => { m.player.position = [t[0] + 0.5, t[1] + 4, t[2] + 0.5]; }, treasure);

	console.log(`\n== ${name}: the wave`);
	const armed = await waitState(page, ['armed', 'warn'], 10_000);
	check(armed !== null, `${name}: the director is armed (${armed?.state})`);
	const warn = await waitState(page, ['warn'], 40_000);
	check(warn !== null, `${name}: the horn: state warn (wave ${warn?.wave})`);
	check(await page.locator('#mod-hud-big').innerText().then((t) => t.includes('A wave is coming!'), () => false), `${name}: the big text "A wave is coming!"`);
	const gate = await mcEval(page, (m) => m.modHost.markers().map((k: any) => k.label) as string[]);
	check(gate.includes('Gate') && gate.includes('Treasure'), `${name}: the M map markers are Gate and Treasure (${JSON.stringify(gate)})`);
	await page.keyboard.press('KeyM');
	await sleep(600);
	check(await mcEval(page, (m) => m.map.isOpen()), `${name}: the M map is open`);
	await page.screenshot({ path: join(SCRATCH, `${name}-4-map-gate.png`) });
	await page.keyboard.press('KeyM');
	await sleep(300);
	await lock(page);

	const active = await waitState(page, ['active'], 20_000);
	check(active !== null, `${name}: the wave is active`);
	let zombies = 0;
	for (let i = 0; i < 80 && zombies === 0; i++) { zombies = await mobCount(page); if (zombies === 0) await sleep(250); }
	check(zombies > 0, `${name}: a zombie is drawn (${zombies})`);
	await page.screenshot({ path: join(SCRATCH, `${name}-5-zombie.png`) });

	const won = await waitState(page, ['idle'], 90_000);
	check(won !== null && won.flags.won === 1, `${name}: the wave is won (flags.won ${won?.flags.won}, state ${won?.state})`);
	check(((await inv(page)).bone ?? 0) >= 1, `${name}: a zombie dropped a bone (bone ${(await inv(page)).bone})`);
	check(await mobCount(page) === 0, `${name}: no mob is left`);
	check(await blockAt(page, treasure) === TREASURE, `${name}: the treasure is still where it was`);
	check(await waitToast(page, 'You beat the wave'), `${name}: the won toast`);
	check(await waitToast(page, 'Big waves can break blocks near your treasure.'), `${name}: the first win says big waves can break blocks near the treasure`);
	check(await waitToast(page, '+1 Bone', 2_000) || (await toasts(page)).includes('Bone'), `${name}: the "+1 Bone" toast`);
	await page.screenshot({ path: join(SCRATCH, `${name}-6-won.png`) });
	return rig;
}

async function run2(browser: Browser, base: string): Promise<void> {
	const name = 'run2';
	const rig = await startRun(browser, base, name, tuning(3, 90_000));
	const { page, treasure } = rig;
	await mcEval(page, (m, t) => { m.player.position = [t[0] + 0.5, t[1] + 4, t[2] + 0.5]; }, treasure);
	check(((await inv(page)).berry_turret ?? 0) === 1, `${name}: the turret stays in the bag (no defence is put down)`);
	const before = await snapshot(page, treasure, 5, 3, 5, 5);

	console.log(`\n== ${name}: the wave reaches the treasure`);
	const warn = await waitState(page, ['warn', 'active'], 60_000);
	check(warn !== null, `${name}: crafting the turret armed the siege and a wave came (${warn?.state})`);
	const lost = await waitState(page, ['lost', 'off'], 120_000);
	const d = await director(page);
	check(lost !== null && d?.flags.won === 0, `${name}: the treasure fell (state ${d?.state}, won ${d?.flags.won})`);
	const after = await snapshot(page, treasure, 5, 3, 5, 5);
	const changed = after.map((id, i) => (id !== before[i] ? i : -1)).filter((i) => i >= 0);
	check(changed.length === 1 && after[changed[0]] === 0, `${name}: a SOFT fall removed only the treasure cell (changed cells: ${changed.length})`);
	check(await blockAt(page, treasure) === 0, `${name}: the treasure cell is empty`);
	const bar = await hotbar(page), bag = await inv(page);
	check(bar.includes(TREASURE) || (bag.treasure_block ?? 0) >= 1, `${name}: the block is back with the player (bar ${bar.includes(TREASURE)}, bag ${bag.treasure_block})`);
	check(await mcEval(page, (m) => m.player.treasure === null), `${name}: the player has no placed treasure`);
	check(await waitToast(page, 'Your treasure fell!'), `${name}: the engine's one toast "Your treasure fell!"`);
	const all = await toasts(page);
	check(!all.includes('Next time it can break blocks'), `${name}: no "Next time" note (this fall was soft and no wave was won)`);
	await page.screenshot({ path: join(SCRATCH, `${name}-7-lost.png`) });
	check(await mobCount(page) === 0, `${name}: the mobs are gone`);
	await rig.ctx.close();
}

/** The hut and the pillars of run 3. Returns the cells of the four pillars. */
async function buildHut(page: Page, t: number[]): Promise<number[][]> {
	await loadBlocks(page);
	return page.evaluate((t) => {
		const w = window as any;
		const { world, loop } = w.__mc;
		const STONE = w.__blocks.BLOCK_BY_NAME.stone.id;
		const [tx, ty, tz] = t;
		const set = (x: number, y: number, z: number, id: number) => { world.setBlock(x, y, z, id); loop.markChunkDirtyAround(x, z); loop.applyLightUpdate(x, y, z); };
		// A flat floor of stone under the 9 x 7 yard and the room above it clear (trees, bumps), then the hut: walls two blocks from the
		// treasure, a roof, a door on the +x side (two high), and the three cells round the treasure left free.
		for (let x = tx - 3; x <= tx + 7; x++) for (let z = tz - 3; z <= tz + 3; z++) {
			set(x, ty - 1, z, STONE);
			for (let y = ty; y <= ty + 5; y++) set(x, y, z, 0);
		}
		for (let x = tx - 2; x <= tx + 2; x++) for (let z = tz - 2; z <= tz + 2; z++) {
			for (let y = ty; y <= ty + 2; y++) if (Math.abs(x - tx) === 2 || Math.abs(z - tz) === 2) set(x, y, z, STONE);
			set(x, ty + 3, z, STONE);
		}
		set(tx + 2, ty, tz, 0);
		set(tx + 2, ty + 1, tz, 0);
		set(tx, ty, tz, 1009); // the clearing above took the treasure cell too: the block goes back (the director saw no edit: setBlock is not a player edit)
		// Four pillars outside the blast (distance 4 on both axes is more than 3 from the treasure).
		const pillars: number[][] = [];
		for (const [dx, dz] of [[-4, -4], [-4, 4], [4, -4], [4, 4]]) {
			for (let y = ty; y <= ty + 2; y++) set(tx + dx, y, tz + dz, STONE);
			pillars.push([tx + dx, ty, tz + dz]);
		}
		return pillars;
	}, t);
}

async function run3(rig: Rig, turretCell: number[] | null): Promise<void> {
	const name = 'run3';
	const { page, treasure } = rig;
	console.log(`\n== ${name}: the hut after a won wave`);
	const d0 = await director(page);
	check(d0?.state === 'idle' && d0.flags.won === 1, `${name}: the world is between waves after a won wave (state ${d0?.state}, won ${d0?.flags.won})`);
	// Dig the turret up: a real mining hold.
	if (turretCell !== null) check(await mineCell(page, turretCell), `${name}: the turret is dug up`);
	await lock(page);
	const pillars = await buildHut(page, treasure);
	await mcEval(page, (m, t) => { m.player.flying = true; m.player.position = [t[0] + 0.5, t[1] + 7, t[2] + 0.5]; m.cam.yaw = 0; m.cam.pitch = -0.7; }, treasure);
	await sleep(1500);
	await page.screenshot({ path: join(SCRATCH, `${name}-8-hut.png`) });
	const before = await snapshot(page, treasure, 6, 3, 5, 6);
	const idx = (dx: number, dy: number, dz: number) => ((dx + 6) * 9 + (dy + 3)) * 13 + (dz + 6);
	check(before[idx(0, 0, 0)] === TREASURE, `${name}: the treasure stands inside the hut`);
	check(before[idx(2, 0, 1)] !== 0 && before[idx(2, 0, 0)] === 0, `${name}: the hut has walls and a door`);

	console.log(`\n== ${name}: wave 2 takes the treasure`);
	const warn = await waitState(page, ['warn', 'active'], 120_000);
	// The record's `wave` counts the waves finished; the second wave is the one that comes after one win.
	check(warn !== null && warn.flags.won === 1, `${name}: the second wave comes after one win (state ${warn?.state}, won ${warn?.flags.won}, wave ${warn?.wave})`);
	const lost = await waitState(page, ['off'], 120_000);
	const d = await director(page);
	check(lost !== null, `${name}: the treasure fell: state ${d?.state}, won ${d?.flags.won}`);
	await sleep(500);
	const after = await snapshot(page, treasure, 6, 3, 5, 6);
	let removed = 0, outside = 0, below = 0, kept = 0;
	for (let dx = -6; dx <= 6; dx++) for (let dy = -3; dy <= 5; dy++) for (let dz = -6; dz <= 6; dz++) {
		const i = idx(dx, dy, dz);
		if (before[i] === after[i]) continue;
		removed++;
		if (dy < 0) below++;
		if (dx * dx + dy * dy + dz * dz > 9) outside++;
	}
	for (const p of pillars) for (let y = 0; y < 3; y++) if (await blockAt(page, [p[0], p[1] + y, p[2]]) !== 0) kept++;
	check(removed >= 6, `${name}: the hard fall removed hut blocks (${removed} cells changed)`);
	check(outside === 0, `${name}: nothing outside the radius-3 sphere changed (${outside})`);
	check(below === 0, `${name}: the ground under the treasure's level is untouched (${below} changed)`);
	check(kept === 12, `${name}: the four pillars outside the blast stand (${kept} of 12 blocks)`);
	check(await blockAt(page, treasure) === 0, `${name}: the treasure cell is empty`);
	const bar = await hotbar(page), bag = await inv(page);
	check(bar.includes(TREASURE) || (bag.treasure_block ?? 0) >= 1, `${name}: the block is back with the player`);
	check(await waitToast(page, 'Your treasure fell!'), `${name}: the engine's one toast`);
	await page.screenshot({ path: join(SCRATCH, `${name}-9-crater.png`) });
	await rig.ctx.close();
}

async function main(): Promise<void> {
	buildNormalAtlas();
	const port = await freePort();
	const BASE = `http://127.0.0.1:${port}/`;
	await startVite(port);
	console.log(`siege-e2e: vite on ${BASE}, scratch ${SCRATCH}`);
	const browser: Browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
	try {
		const rig = await run1(browser, BASE);
		// Where the turret stands: the first siege block found beside the treasure.
		const turret = await mcEval(rig.page, (m, t) => {
			for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) for (let dy = -2; dy <= 3; dy++) {
				const id = m.world.getBlock(t[0] + dx, t[1] + dy, t[2] + dz);
				if (id >= 1108 && id <= 1115) return [t[0] + dx, t[1] + dy, t[2] + dz];
			}
			return null;
		}, rig.treasure) as number[] | null;
		await run3(rig, turret);
		await run2(browser, BASE);
	} finally {
		await browser.close().catch(() => {});
	}
}

main().then(
	() => {
		check(seen.pageErrors.length === 0, `no pageerror (${seen.pageErrors.length})${seen.pageErrors.length ? ': ' + seen.pageErrors[0] : ''}`);
		check(seen.consoleErrors.length === 0, `no console error (${seen.consoleErrors.length})${seen.consoleErrors.length ? ': ' + seen.consoleErrors.slice(0, 3).join(' | ') : ''}`);
		check(violation === null, `no request left localhost${violation ? ': ' + violation : ''}`);
		console.log(failures.length === 0 ? '\nsiege-e2e: ALL PASS' : `\nsiege-e2e: ${failures.length} FAILED\n - ${failures.join('\n - ')}`);
		process.exit(violation !== null ? 2 : failures.length === 0 ? 0 : 1);
	},
	(e) => {
		console.error('siege-e2e: threw', e);
		process.exit(violation !== null ? 2 : 1);
	},
);
