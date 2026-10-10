// scripts/mods-e2e.ts — the mod system's end-to-end test: it presses the real UI (mod system spec §10 "E2E", plan S9.2).
//
//   MODS_E2E_SCRATCH=<your scratch dir> npm run e2e:mods
//
// Flow, in one headless Chromium (muted) against localhost:
//   1. A new must-mine world. Esc opens the menu; Mods opens the panel; Esc comes back to the menu card.
//   2. The test pack ("probe") goes ON: the treasure line shows, the treasure block is on the bar once, the
//      Research and Defence tabs appear in the Craft screen, the shooter's card is locked.
//   3. Dirt is mined (a real hold on the left button); the research is crafted; it gives 8 probe_ingredient; the
//      shooter is crafted; it is placed with a real right click; R turns it N→E→S→W→N; it is mined and the bar and
//      the bag hold the BASE item, never a variant id.
//   4. The pack goes OFF (tabs, recipes and the Craft rows go; blocks, counts, research and the treasure stay) and ON again.
//   5. A block is placed again, the world is saved, the page is reloaded: research, pack and block are intact.
//   6. The pack gate (ruling A14), with a second dev server whose API URL is a localhost stub: `/health` answers
//      `{"modsField":1}` (the switch works), then `{}` (the switch is greyed, with its note).
// Screenshots go to MODS_E2E_SCRATCH. Exit 0 = all green; 1 = a check failed; 2 = a non-localhost request was attempted.
//
// SAFETY (same rules as scripts/mp-e2e.ts): the script starts its OWN Vite servers on free ports (never 5173-5175),
// `--strictPort`, with the API URL, the multiplayer URL and the token all BLANK (phase 6 sets the API URL to a localhost
// stub). Every request to a host other than localhost/127.0.0.1 is aborted and FAILS the run. It stops its own servers by
// port only (`fuser -k <port>/tcp`, never pkill). The kid's worlds live at noah.leap-forward.ca: never point this there.
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

const ROOT = new URL('..', import.meta.url).pathname;
const SCRATCH = process.env.MODS_E2E_SCRATCH ?? '';
if (SCRATCH === '') {
	console.error('mods-e2e: set MODS_E2E_SCRATCH to your own scratch directory (screenshots, the atlas backup); there is no default');
	process.exit(1);
}
mkdirSync(SCRATCH, { recursive: true });

const SEED = 11;
const CANVAS = '#app > canvas[data-engine]';
const PACK = 'probe';
const SHOOTER = 65000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

async function startVite(port: number, apiUrl: string): Promise<void> {
	if (spawnSync('fuser', [`${port}/tcp`], { stdio: 'ignore' }).status === 0) throw new Error(`port ${port} is busy`);
	const p = spawn('npx', ['vite', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
		cwd: ROOT,
		env: {
			...process.env,
			MC_DEVPACK: 'test',
			VITE_MINICRAFT_API_URL: apiUrl,
			VITE_MINICRAFT_MP_URL: '',
			VITE_MINICRAFT_MP_TOKEN: '',
			// One cache dir per port: two servers must not share the optimizer's output.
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

/** Console noise that is not the game's: GL driver warnings, the favicon, and the stub API's aborted calls. */
const IGNORED = [/GL Driver Message/i, /favicon/i, /WebGL/i, /GPU stall/i, /ERR_NETWORK_CHANGED/, /net::ERR_FAILED/];

async function openPage(ctx: BrowserContext, allowedOrigins: string[], stubApi: { origin: string; health: () => unknown } | null): Promise<Page> {
	const page = await ctx.newPage();
	await page.route('**/*', (route) => {
		const url = new URL(route.request().url());
		if (stubApi !== null && url.origin === stubApi.origin) {
			// The stub API answers /health and nothing else: a save call is aborted.
			if (url.pathname === '/health') {
				return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(stubApi.health()) });
			}
			return route.abort();
		}
		if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
			if (allowedOrigins.includes(url.origin)) return route.continue();
			return route.abort(); // another local port (a dead API, for one) is never answered
		}
		violation = url.href;
		console.error(`mods-e2e: ABORT, the page tried to reach ${url.href} (only localhost is allowed)`);
		void route.abort();
		return undefined;
	});
	page.on('pageerror', (e) => seen.pageErrors.push(String(e.stack ?? e)));
	page.on('console', (m) => {
		if (m.type() !== 'error') return;
		const t = m.text();
		if (IGNORED.some((r) => r.test(t))) return;
		seen.consoleErrors.push(t);
	});
	await page.addInitScript('window.__name = (f) => f;');
	return page;
}

async function goto(page: Page, url: string): Promise<void> {
	// A first load can fail with net::ERR_NETWORK_CHANGED (a machine network flake, seen before): retry once.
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
	await page.waitForFunction(() => (window as any).__mc !== undefined, null, { timeout: 60_000 });
	await page.waitForFunction(() => {
		const m = (window as any).__mc;
		return m.loop.stats.streamQueue === 0 && m.loop.stats.mounted >= 81;
	}, null, { timeout: 60_000 });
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

/** Pointer lock on the game canvas: the right click needs it; a lost lock opens the Esc menu 150 ms later. */
async function lock(page: Page): Promise<boolean> {
	const locked = () => page.evaluate((sel) => document.pointerLockElement === document.querySelector(sel), CANVAS);
	if (await locked()) return true;
	await sleep(300);
	if (await page.locator('#pause-resume').isVisible()) await page.click('#pause-resume');
	else await page.locator(CANVAS).click();
	return page.waitForFunction((sel) => document.pointerLockElement === document.querySelector(sel), CANVAS, { timeout: 5_000 }).then(() => true, () => false);
}

/**
 * The Esc menu. While the pointer is locked the BROWSER takes the Esc key and unlocks (a synthetic key press does not),
 * and the game opens the menu on that unlock; unlocked, the game's own Esc handler opens it.
 */
async function openMenu(page: Page): Promise<void> {
	const locked = await page.evaluate(() => document.pointerLockElement !== null);
	if (locked) await page.evaluate(() => document.exitPointerLock());
	else await page.keyboard.press('Escape');
	await page.waitForSelector('#pause-mods');
}

async function openMods(page: Page): Promise<void> {
	await openMenu(page);
	await page.click('#pause-mods');
	await page.waitForSelector('#mods-panel');
}
/** Back from the panel to the card (Esc), then Return to Game. */
const closeMenu = async (page: Page): Promise<void> => {
	if (await page.locator('#mods-panel').count() > 0) await page.click('#pause-back');
	await page.click('#pause-resume');
};
const switchState = (page: Page) => page.locator(`#mods-switch-${PACK}`).getAttribute('data-state');

const craftTabs = (page: Page) => page.locator('.craft-tab').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.craftTab));
async function openCraft(page: Page): Promise<void> {
	await page.keyboard.press('KeyI');
	await page.click('.inventory-tab[data-tab="craft"]');
}
async function closeCraft(page: Page): Promise<void> {
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => document.querySelector('.inventory-tab[data-tab="craft"]') === null || (document.querySelector('.inventory-tab[data-tab="craft"]') as HTMLElement).offsetParent === null, null, { timeout: 5_000 });
}

/** Mine `n` dirt for real: a dirt block under the hovering player, the left button held until it is gone. */
async function mineDirt(page: Page, n: number): Promise<void> {
	await loadBlocks(page);
	for (let i = 0; i < n; i++) {
		const cell = await page.evaluate(() => {
			const w = window as any;
			const { world, player, cam, loop } = w.__mc;
			player.flying = true;
			player.vy = 0;
			const [x, y, z] = [Math.floor(player.position[0]), Math.floor(player.position[1]) - 2, Math.floor(player.position[2])];
			world.setBlock(x, y, z, w.__blocks.BLOCK_BY_NAME.dirt.id);
			loop.markChunkDirtyAround(x, z);
			loop.applyLightUpdate(x, y, z);
			cam.pitch = -Math.PI / 2 + 0.01;
			return { x, y, z };
		});
		await sleep(250);
		await mcEval(page, (m) => m.loop.setLeftMouseDown(true));
		await page.waitForFunction((c) => (window as any).__mc.world.getBlock(c.x, c.y, c.z) === 0, cell, { timeout: 15_000 });
		await mcEval(page, (m) => m.loop.setLeftMouseDown(false));
	}
}

/**
 * Looks straight down. Playwright's synthetic mouse events carry a bogus movement while the pointer is locked (a mouse
 * press throws the camera by about 1280 x 720 pixels of look), so the camera is put back after every real click.
 */
async function lookDown(page: Page, yaw: number): Promise<void> {
	await mcEval(page, (m, yaw) => { m.cam.yaw = yaw; m.cam.pitch = -Math.PI / 2 + 0.01; }, yaw);
	await sleep(150);
}

type Spot = { cell: number[]; feet: number[] };
/** Flies the player 3 blocks above the ground of a column, looking straight down, and returns the ground cell. */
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

const blockAt = (page: Page, c: number[]) => page.evaluate((c) => (window as any).__mc.world.getBlock(c[0], c[1], c[2]) as number, c);
const waitBlock = (page: Page, c: number[], pred: string, ms = 5_000) =>
	page.waitForFunction(([x, y, z, pred]) => {
		const id = (window as any).__mc.world.getBlock(x, y, z);
		return (new Function('id', `return ${pred}`) as (id: number) => boolean)(id);
	}, [c[0], c[1], c[2], pred] as const, { timeout: ms }).then(() => true, () => false);
const hotbar = (page: Page) => mcEval(page, (m) => [...m.player.hotbar] as number[]);
const inv = (page: Page) => mcEval(page, (m) => ({ ...m.player.inventory }) as Record<string, number>);
/** The treasure blocks the player holds: the bar slots with its id, or its count in the bag when the bar is full (spec: "in your bag" then). */
const treasureCount = (page: Page) => mcEval(page, (m) => Math.max(m.player.hotbar.filter((b: number) => b === 1009).length, m.player.inventory.treasure_block ?? 0) as number);
const research = (page: Page) => mcEval(page, (m) => [...m.player.research] as string[]);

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

// ---------------------------------------------------------------------------------------------
// The run

async function main(): Promise<void> {
	// 0. The devpack atlas (the test pack's tiles). The tracked-nothing atlas in public/ is backed up and put back at the end.
	const atlasFiles = ['atlas.png', 'atlas.json'];
	const backups = atlasFiles.filter((f) => existsSync(join(ROOT, 'public', f)));
	for (const f of backups) copyFileSync(join(ROOT, 'public', f), join(SCRATCH, `${f}.bak`));
	const restoreAtlas = () => { for (const f of backups) copyFileSync(join(SCRATCH, `${f}.bak`), join(ROOT, 'public', f)); };
	process.on('exit', restoreAtlas);
	const built = spawnSync('npx', ['tsx', 'scripts/build-atlas.ts', '--devpack'], { cwd: ROOT, env: { ...process.env, MC_DEVPACK: 'test' }, stdio: 'inherit' });
	if (built.status !== 0) throw new Error('the devpack atlas did not build');

	const port = await freePort();
	const BASE = `http://127.0.0.1:${port}/`;
	await startVite(port, '');
	console.log(`mods-e2e: vite on ${BASE}, scratch ${SCRATCH}`);

	const browser: Browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
	try {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
		const page = await openPage(ctx, [new URL(BASE).origin], null);

		// ---- 1. A new world; the Esc menu; the Mods panel and the way back
		console.log('\n== 1. the Mods entry');
		await newWorld(page, BASE);
		check(await mcEval(page, (m) => m.mustMine), 'the world is a must-mine world');
		check(await treasureCount(page) === 0, 'no treasure before a pack is on');
		check(await mcEval(page, (m) => !m.modDrawing.built() && m.modHost.markers().length === 0), 'no pack on: no mob renderer is built and no map marker exists (Mod API v2 costs nothing)');
		await page.keyboard.press('Escape');
		await page.waitForSelector('#pause-mods');
		const items = await page.locator('#pause-root button').evaluateAll((els) => els.map((e) => e.id));
		const iGfx = items.indexOf('pause-graphics');
		check(iGfx >= 0 && items[iGfx + 1] === 'pause-mods', `the Esc menu holds Mods right after Graphics (${items.join(', ')})`);
		await page.click('#pause-mods');
		await page.waitForSelector('#mods-panel');
		check(await page.locator(`#mods-switch-${PACK}`).count() === 1, 'the panel has the probe row');
		check((await switchState(page)) === 'off', 'the probe switch starts OFF');
		check((await page.locator('#mods-treasure').count()) === 0, 'no treasure line while the pack is off');
		check(await page.locator('#mods-stays').isVisible(), 'the closing line is shown');
		await page.screenshot({ path: join(SCRATCH, '1-panel-off.png') });
		await page.keyboard.press('Escape');
		await page.waitForSelector('#pause-resume');
		check(await page.locator('#mods-panel').count() === 0 && await page.locator('#pause-resume').isVisible(), 'Esc in the panel returns to the menu card (the menu stays open)');
		check(await mcEval(page, (m) => m.pause.isOpen()), 'the game is still paused after that Esc');
		await page.click('#pause-mods');
		await page.waitForSelector('#mods-panel');
		await page.click('#pause-back');
		await page.waitForSelector('#pause-resume');
		check(await page.locator('#mods-panel').count() === 0, 'the Back button returns to the card');
		await page.click('#pause-mods');
		await page.waitForSelector('#mods-panel');

		// ---- 2. Switch ON
		console.log('\n== 2. switch ON');
		await page.click(`#mods-switch-${PACK}`);
		await page.waitForSelector(`#mods-switch-${PACK}[data-state="on"]`);
		check(true, 'the probe switch shows ON');
		check(await mcEval(page, (m) => !m.modDrawing.built()), 'a pack with no mob models switched on builds no mob renderer');
		const line = await page.locator('#mods-treasure').innerText().catch(() => '');
		check(line.length > 0, `the treasure line shows (${JSON.stringify(line)})`);
		const bar = await hotbar(page);
		check(await treasureCount(page) === 1, `the treasure block was granted exactly once (bar ${bar.join(',')}, bag ${(await inv(page)).treasure_block})`);
		await page.screenshot({ path: join(SCRATCH, '2-panel-on.png') });
		check(await mcEval(page, (m) => (m.player.treasure ?? null) === null), 'the treasure is not placed yet (the line says where it is)');
		await closeMenu(page);
		check(await lock(page), 'pointer lock is back on the canvas');

		// Craft screen with the pack on
		await openCraft(page);
		const tabs = await craftTabs(page);
		check(tabs.includes('probe:research') && tabs.includes('probe:defence'), `the Craft screen has the Research and Defence tabs (${JSON.stringify(tabs)})`);
		await page.click('.craft-tab[data-craft-tab="probe:defence"]');
		const locked = page.locator('.craft-card.locked[data-output="block:probe_shooter"]');
		check(await locked.count() === 1, 'the shooter card is LOCKED before the research');
		check(await page.locator('.craft-card.locked[data-output="block:probe_shooter"] .craft-button').count() === 0, 'a locked card has no button');
		await page.screenshot({ path: join(SCRATCH, '3-locked-card.png') });
		await page.click('.craft-tab[data-craft-tab="probe:research"]');
		const rcard = page.locator('.craft-card[data-output="research:probe_research"]');
		check(await rcard.count() === 1 && !(await rcard.getAttribute('class'))!.includes('locked'), 'the research card is there and not locked');
		check(await rcard.locator('.craft-button').isDisabled(), 'the research card is disabled with no dirt');
		await closeCraft(page);

		// ---- 3. Mine, craft, place, turn, mine
		console.log('\n== 3. mine dirt, craft the research and the shooter');
		check(await lock(page), 'pointer lock for mining');
		await mineDirt(page, 8);
		check(((await inv(page)).dirt ?? 0) >= 8, `8 dirt mined into the bag (${(await inv(page)).dirt})`);
		await openCraft(page);
		await page.click('.craft-tab[data-craft-tab="probe:research"]');
		check(!(await page.locator('.craft-card[data-output="research:probe_research"] .craft-button').isDisabled()), 'the research card is enabled with the dirt');
		await page.click('.craft-card[data-output="research:probe_research"] .craft-button');
		check((await research(page)).includes('probe_research'), 'the research is learned');
		check((await page.locator('#mp-toasts').innerText()).includes('New: Probe Shooter!'), 'the learned toast is the pack\'s learnedText');
		check((await inv(page)).probe_ingredient === 8, `the pack's rule gave 8 probe_ingredient (${(await inv(page)).probe_ingredient})`);
		check(await page.locator('.craft-card[data-output="research:probe_research"] .craft-owned').count() === 1, 'the research card shows the check mark');
		await page.click('.craft-tab[data-craft-tab="probe:defence"]');
		check(await page.locator('.craft-card.locked[data-output="block:probe_shooter"]').count() === 0, 'the shooter card is no longer locked');
		const sbtn = page.locator('.craft-card[data-output="block:probe_shooter"] .craft-button');
		check(await sbtn.count() === 1 && !(await sbtn.isDisabled()), 'the shooter card is ready');
		await page.screenshot({ path: join(SCRATCH, '4-defence-ready.png') });
		await sbtn.click();
		let counts = await inv(page);
		check(counts.probe_shooter === 1, `the shooter is crafted (probe_shooter ${counts.probe_shooter})`);
		check((counts.probe_ingredient ?? 0) === 0, 'its 8 probe_ingredient were spent');
		check((await hotbar(page)).includes(SHOOTER), 'the shooter is on the bar as its base item');
		await closeCraft(page);
		check(await lock(page), 'pointer lock for placing');

		console.log('\n== 3b. place, press R four times, mine');
		const spot = await hoverAbove(page, 3, 3, 0);
		await sleep(400);
		check(await select(page, SHOOTER), 'the shooter is selected');
		const above = [spot.cell[0], spot.cell[1] + 1, spot.cell[2]];
		check((await blockAt(page, above)) === 0, 'the target cell is air');
		await page.mouse.down({ button: 'right' });
		await page.mouse.up({ button: 'right' });
		const placedOk = await waitBlock(page, above, 'id >= 65000 && id <= 65003');
		check(placedOk, `a right click placed a shooter variant (id ${await blockAt(page, above)})`);
		const first = await blockAt(page, above);
		check(first === SHOOTER, `looking along yaw 0 it faces north, id ${SHOOTER} (got ${first})`);
		check((await inv(page)).probe_shooter === 0, 'placing spent the count (0 left)');
		await lookDown(page, 0);
		let id = first;
		const order: number[] = [id];
		for (let i = 0; i < 4; i++) {
			const want = SHOOTER + ((id - SHOOTER + 1) % 4);
			await page.keyboard.press('KeyR');
			const ok = await waitBlock(page, above, `id === ${want}`, 3_000);
			const now = await blockAt(page, above);
			check(ok, `R press ${i + 1}: id ${id} -> ${now} (wanted ${want})`);
			id = now;
			order.push(id);
		}
		check(order[4] === order[0] && new Set(order.slice(0, 4)).size === 4, `four presses make the full turn (${order.join(' > ')})`);
		check(!(await hotbar(page)).some((b) => b > SHOOTER && b <= 65007), 'no variant id on the bar after turning');
		// A picture of the block from the side (3 blocks south of it, looking north and down), then back above it.
		await mcEval(page, (m, a) => {
			m.player.position = [a.x + 0.5, a.y + 1, a.z + 3.5];
			m.cam.yaw = 0;
			m.cam.pitch = -0.6;
		}, { x: above[0], y: above[1], z: above[2] });
		await sleep(700);
		await page.screenshot({ path: join(SCRATCH, '5-placed.png') });
		await mcEval(page, (m, f) => { m.player.position = f; }, spot.feet);
		await lookDown(page, 0);

		// Mine it: the left button held on the block.
		await mcEval(page, (m) => m.loop.setLeftMouseDown(true));
		const mined = await waitBlock(page, above, 'id === 0', 15_000);
		await mcEval(page, (m) => m.loop.setLeftMouseDown(false));
		check(mined, 'the shooter is mined');
		counts = await inv(page);
		check(counts.probe_shooter === 1, `mining gave back ONE base item (probe_shooter ${counts.probe_shooter})`);
		const variantKeys = await page.evaluate((keys) => {
			const B = (window as any).__blocks;
			return keys.filter((k: string) => B.BLOCK_BY_NAME[k] === undefined || B.BLOCK_BY_NAME[k].variantOf !== undefined);
		}, Object.keys(counts));
		check(variantKeys.length === 0, `the bag holds only base items (odd keys: ${JSON.stringify(variantKeys)})`);
		const bar2 = await hotbar(page);
		check(bar2.includes(SHOOTER) && !bar2.some((b) => b > SHOOTER && b <= 65007), `the bar holds the base shooter, never a variant (${bar2.join(',')})`);

		// ---- 4. Switch OFF and ON again
		console.log('\n== 4. switch OFF, then ON again');
		const before = { counts: await inv(page), bar: await hotbar(page), research: await research(page) };
		await openMenu(page);
		await page.click('#pause-mods');
		await page.waitForSelector('#mods-panel');
		check((await switchState(page)) === 'on', 'the panel shows the probe switch ON');
		await page.click(`#mods-switch-${PACK}`);
		await page.waitForSelector(`#mods-switch-${PACK}[data-state="off"]`);
		check(true, 'the probe switch shows OFF');
		await page.screenshot({ path: join(SCRATCH, '6-panel-off-again.png') });
		const off = { counts: await inv(page), bar: await hotbar(page), research: await research(page) };
		check(JSON.stringify(off.counts) === JSON.stringify(before.counts), 'OFF: the counts are unchanged');
		check(JSON.stringify(off.bar) === JSON.stringify(before.bar), 'OFF: the bar is unchanged (the treasure stays)');
		check(await treasureCount(page) === 1, 'OFF: the treasure block is still held once');
		check(off.research.includes('probe_research'), 'OFF: the learned research stays');
		await closeMenu(page);
		await lock(page);
		await openCraft(page);
		const tabsOff = await craftTabs(page);
		check(!tabsOff.includes('probe:research') && !tabsOff.includes('probe:defence'), `OFF: the Research and Defence tabs are gone (${JSON.stringify(tabsOff)})`);
		check(await page.locator('.craft-card[data-output="block:probe_shooter"]').count() === 0 && await page.locator('.craft-card[data-output="research:probe_research"]').count() === 0, 'OFF: no pack card is in the Craft screen');
		await closeCraft(page);

		await openMenu(page);
		await page.click('#pause-mods');
		await page.waitForSelector('#mods-panel');
		await page.click(`#mods-switch-${PACK}`);
		await page.waitForSelector(`#mods-switch-${PACK}[data-state="on"]`);
		check(true, 'the probe switch shows ON again');
		const on2 = { counts: await inv(page), bar: await hotbar(page) };
		check(await treasureCount(page) === 1, 'ON again: still ONE treasure (not granted twice)');
		check(JSON.stringify(on2.counts) === JSON.stringify(before.counts), 'ON again: the counts are unchanged');
		await closeMenu(page);
		await lock(page);
		await openCraft(page);
		const tabsOn = await craftTabs(page);
		check(tabsOn.includes('probe:research') && tabsOn.includes('probe:defence'), 'ON again: the Research and Defence tabs are back');
		await page.click('.craft-tab[data-craft-tab="probe:defence"]');
		check(await page.locator('.craft-card.locked[data-output="block:probe_shooter"]').count() === 0, 'ON again: the shooter card is not locked (the research was kept)');
		await closeCraft(page);

		// ---- 5. Place again, save, reload
		console.log('\n== 5. place, save, reload');
		await lock(page);
		const spot2 = await hoverAbove(page, -3, 3, Math.PI / 2);
		await sleep(400);
		check(await select(page, SHOOTER), 'the shooter is selected again');
		const cell2 = [spot2.cell[0], spot2.cell[1] + 1, spot2.cell[2]];
		await page.mouse.down({ button: 'right' });
		await page.mouse.up({ button: 'right' });
		check(await waitBlock(page, cell2, 'id >= 65000 && id <= 65003'), 'a second shooter is placed');
		await page.keyboard.press('KeyR');
		await sleep(300);
		const id2 = await blockAt(page, cell2);
		check(id2 >= 65000 && id2 <= 65003, `it is a variant (id ${id2})`);
		await mcEval(page, (m) => m.saveNow());
		const preCounts = await inv(page);
		await page.reload().catch(async () => { await sleep(1000); await page.reload(); });
		await page.waitForSelector('#home-single', { timeout: 30_000 });
		await page.click('#home-single');
		await page.waitForSelector('#single-play');
		await page.click('#single-play');
		await waitInGame(page);
		check((await research(page)).includes('probe_research'), 'after the reload the research is still learned');
		check(await blockAt(page, cell2) === id2, `after the reload the placed shooter is still at its cell, same id (${await blockAt(page, cell2)})`);
		const postCounts = await inv(page);
		check(JSON.stringify(postCounts) === JSON.stringify(preCounts), 'after the reload the counts are the same');
		const postBar = await hotbar(page);
		check(await treasureCount(page) === 1 && postBar.length > 0, 'after the reload the treasure is held once');
		await openMenu(page);
		await page.click('#pause-mods');
		await page.waitForSelector('#mods-panel');
		check((await switchState(page)) === 'on', 'after the reload the pack is still ON');
		await page.screenshot({ path: join(SCRATCH, '7-panel-after-reload.png') });
		await closeMenu(page);
		await lock(page);
		await openCraft(page);
		const tabsR = await craftTabs(page);
		check(tabsR.includes('probe:research') && tabsR.includes('probe:defence'), 'after the reload the Craft screen has the pack tabs (refreshPacks at load)');
		await page.click('.craft-tab[data-craft-tab="probe:defence"]');
		check(await page.locator('.craft-card.locked[data-output="block:probe_shooter"]').count() === 0, 'after the reload the shooter card is not locked');
		await closeCraft(page);

		await ctx.close();

		// ---- 6. The pack gate, with a second dev server whose API URL is a localhost stub
		console.log('\n== 6. the pack gate (ruling A14)');
		const stubPort = await freePort();
		const stubOrigin = `http://127.0.0.1:${stubPort}`;
		const port2 = await freePort();
		await startVite(port2, stubOrigin);
		const BASE2 = `http://127.0.0.1:${port2}/`;
		let answer: unknown = { modsField: 1 };
		const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
		const g = await openPage(ctx2, [new URL(BASE2).origin], { origin: stubOrigin, health: () => answer });
		await newWorld(g, BASE2);
		await openMods(g);
		check((await switchState(g)) === 'off', 'gate: the switch is OFF');
		check(!(await g.locator(`#mods-switch-${PACK}`).isDisabled()), 'gate: /health answers {"modsField":1}, the switch is NOT greyed');
		await g.click(`#mods-switch-${PACK}`);
		await g.waitForSelector(`#mods-switch-${PACK}[data-state="on"]`);
		check(true, 'gate: the switch turns ON through the real fetch');
		await g.click(`#mods-switch-${PACK}`);
		await g.waitForSelector(`#mods-switch-${PACK}[data-state="off"]`);
		answer = {};
		await g.click(`#mods-switch-${PACK}`);
		await sleep(500);
		check((await switchState(g)) === 'off', 'gate: /health without modsField, the press does not switch ON');
		check(await g.locator(`#mods-switch-${PACK}`).isDisabled(), 'gate: the switch is greyed');
		const note = await g.locator('.mods-note').first().innerText().catch(() => '');
		check(note.length > 0, `gate: the greyed row carries its note (${JSON.stringify(note)})`);
		check(await treasureCount(g) === 1, 'gate: the refused press granted no second treasure (the one from the first ON stays)');
		await g.screenshot({ path: join(SCRATCH, '8-gate-greyed.png') });
		await ctx2.close();

		// ---- 7. Mod API v2 on the real renderer: the pending siege pack (its rules do nothing yet; the verbs are called the way a pack would)
		console.log('\n== 7. Mod API v2 on the real renderer (the pending siege pack)');
		const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
		const s3 = await openPage(ctx3, [new URL(BASE).origin], null);
		await s3.addInitScript('window.__soundLog = [];');
		await newWorld(s3, BASE);
		const mobGroups = (page: Page) => mcEval(page, (m) => m.renderer.scene.children.filter((c: any) => String(c.name).startsWith('mob-siege:')).length as number);
		check(await mcEval(s3, (m) => !m.modDrawing.built()), 'siege off: no mob renderer exists');
		await openMods(s3);
		await s3.click('#mods-switch-siege');
		await s3.waitForSelector('#mods-switch-siege[data-state="on"]');
		check(await mcEval(s3, (m) => m.modDrawing.built()), 'siege switched on: the mob renderer is built by the switch handler');
		await closeMenu(s3);
		const drawn = await mcEval(s3, async (m) => {
			const api = m.modHost.apiOf('siege');
			const u = '/src/mods/registry.ts';
			const reg = await import(/* @vite-ignore */ u);
			const models = reg.ACTIVE_PACKS.find((p: any) => p.name === 'siege').mobModels.map((d: any) => d.name) as string[];
			const [px, py, pz] = m.player.position;
			const ids = models.map((name, i) => api.mobs.spawn(name, px + 3 + i, py, pz + 3, { yaw: i }));
			api.mobs.hurt(ids[0]);
			api.markers.set('gate', { x: px + 40, z: pz, label: 'Gate', color: '#9040d0' });
			api.fx.puff(px + 2, py + 1, pz + 2, { n: 6 });
			api.fx.shot({ x: px, y: py + 1, z: pz }, { x: px + 5, y: py + 1, z: pz + 5 }, { speed: 8, look: 'berry' });
			api.fx.blast(px + 4, py + 1, pz + 4, { radius: 2 });
			api.fx.cracks('treasure', [{ x: Math.floor(px) + 2, y: Math.floor(py), z: Math.floor(pz) + 2 }], 4);
			api.sound.play('siege_horn', px + 5, py, pz);
			api.hud.line(0, 'A wave is coming!', { row: 'wave', big: true, color: '#ff4040' });
			api.hud.line(0, 'Wave 1: 3 left', { row: 'count' });
			return { models, ids };
		});
		check(drawn.ids.length >= 3 && drawn.ids.every((i: number) => i > 0), `every siege model spawns on the real renderer (${drawn.models.join(', ')})`);
		await sleep(600);
		check(await mobGroups(s3) === drawn.ids.length, `the renderer holds ${drawn.ids.length} mob groups (${await mobGroups(s3)})`);
		// A move is drawn over 100 ms of the renderer's game clock, which only loop.onFrame's update() advances.
		const gx = () => mcEval(s3, (m) => m.renderer.scene.children.find((c: any) => String(c.name).startsWith('mob-siege:'))?.position.x as number);
		const x0 = await gx();
		await mcEval(s3, (m, id) => { const a = m.modHost.apiOf('siege'); const [px, py, pz] = m.player.position; a.mobs.move(id, px + 7, py, pz + 3, 0); }, drawn.ids[0]);
		await sleep(600);
		const dx = (await gx()) - x0;
		check(Math.abs(dx - 4) < 1, `a moved mob is drawn at its new place by the per-frame update (moved ${dx.toFixed(2)} blocks from the spawn at +3 to +7)`);
		check(await mcEval(s3, (m) => m.modHost.markers().length === 1 && m.cracks.keys().some((k: string) => k.startsWith('mod:siege:treasure'))), 'one map marker and the crack group are up');
		check(await s3.locator('#mod-hud-big').innerText().then((t) => t.includes('A wave is coming!'), () => false), 'the big text shows centre-top');
		check((await s3.locator('#mod-hud .mod-hud-line').allInnerTexts()).some((t) => t.includes('Wave 1: 3 left')), 'the small row shows in the stack');
		await s3.screenshot({ path: join(SCRATCH, '9-siege-drawn.png') });
		await s3.keyboard.press('KeyM');
		await sleep(500);
		check(await mcEval(s3, (m) => m.map.isOpen()), 'the M map opens with a marker set');
		await s3.screenshot({ path: join(SCRATCH, '10-siege-map.png') });
		await s3.keyboard.press('KeyM');
		await sleep(300);
		const soundLog = await s3.evaluate(() => (window as any).__soundLog as string[]);
		check(soundLog.includes('siege:siege_horn'), `the pack sound played under its packed name (${JSON.stringify(soundLog)})`);
		await openMods(s3);
		await s3.click('#mods-switch-siege');
		await s3.waitForSelector('#mods-switch-siege[data-state="off"]');
		await sleep(300);
		check(await mobGroups(s3) === 0, 'siege switched off: every mob group is gone');
		check(await mcEval(s3, (m) => m.modHost.markers().length === 0 && !m.cracks.keys().some((k: string) => k.startsWith('mod:siege:'))), 'siege off: the marker and the cracks are gone');
		check(await s3.locator('#mod-hud-big').count() === 0 || (await s3.locator('#mod-hud-big').innerText()) === '', 'siege off: the big text is gone');
		check((await s3.locator('#mod-hud .mod-hud-line').allInnerTexts()).every((t) => t === ''), 'siege off: no HUD row is left');
		await ctx3.close();
	} finally {
		await browser.close().catch(() => {});
	}
}

main().then(
	() => {
		check(seen.pageErrors.length === 0, `no pageerror (${seen.pageErrors.length})${seen.pageErrors.length ? ': ' + seen.pageErrors[0] : ''}`);
		check(seen.consoleErrors.length === 0, `no console error (${seen.consoleErrors.length})${seen.consoleErrors.length ? ': ' + seen.consoleErrors.slice(0, 3).join(' | ') : ''}`);
		check(violation === null, `no request left localhost${violation ? ': ' + violation : ''}`);
		console.log(failures.length === 0 ? '\nmods-e2e: ALL PASS' : `\nmods-e2e: ${failures.length} FAILED\n - ${failures.join('\n - ')}`);
		process.exit(violation !== null ? 2 : failures.length === 0 ? 0 : 1);
	},
	(e) => {
		console.error('mods-e2e: threw', e);
		process.exit(violation !== null ? 2 : 1);
	},
);
