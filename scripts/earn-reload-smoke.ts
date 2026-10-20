// scripts/earn-reload-smoke.ts — end-to-end smoke of the earn rule WITHOUT the dev override (earn plan 5, Task 3).
//
//   npm run smoke:earn-reload [-- --port 5196]
//
// Starts its OWN Vite dev server on --port (default 5196, --strictPort: if the port is busy it stops and says so; it never reuses or
// kills a server it did not start) with VITE_MINICRAFT_API_URL pointed at a dead local port, and drives a headless Chromium
// (--mute-audio). It never sets `localStorage['minicraft:earn']`: the flag (EARN_ALL = true) alone decides.
//
// Scenario A, a new must-mine world: it is an earn world (kit, three free cards, tracker). A card is learned in the Research tab. A block
// is placed with a REAL right click (the count goes down by one). A block with no count is refused. The world is saved and the page is
// reloaded: the world, the bag, the bar, the research, `quests.done` and `player.earn` all survive, and the gift does not run again
// (nothing is given, no gift toast).
// Scenario B, an UNLIMITED world: no kit, no tracker, no Research tab, no `player.earn`, and every block places free with a real right click.
// The menu has no generator choice (the world always uses the newest generator), so a must-mine world on an old generator cannot be made
// here: that case is covered by the flag.test.ts table (worldgen 1 and 2 are not earn worlds).
//
// Screenshots go to smoke-out/<timestamp>/. Exit 0 = every check passed, 1 = a check failed, 2 = the page tried to reach a non-localhost host.
// SAFETY: the save API is blocked twice — every request to the dead API port is aborted, and every request to any host other than
// localhost/127.0.0.1 aborts the whole run. The kid's worlds live at noah.leap-forward.ca and in gs://minicraft-worlds: never point this there.
import { chromium, type BrowserContext, type Page } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { BLOCK_BY_NAME } from '../src/data/blocks.data';
import { EARN_ROOT_IDS } from '../src/data/earn/earn-research';
import { EARN_BIRTH_KIT } from '../src/data/earn/quests.earn.data';
import { EARN_RECIPES } from '../src/data/earn/earn';
import { buildNormalAtlas } from './lib/atlas';

function arg(name: string, def: string) {
	const i = process.argv.indexOf(name);
	return i >= 0 ? process.argv[i + 1] : def;
}
const PORT = Number(arg('--port', '5196'));
if (!Number.isInteger(PORT) || PORT === 5173 || PORT === 8080) {
	console.error('earn-reload-smoke: pass a free --port (never 5173 or 8080)');
	process.exit(1);
}
const DEAD_API = 'http://127.0.0.1:9099';
const SEED = 3;
const OUT = `smoke-out/${Date.now()}`;
const W = 1280;
const H = 720;

let stopDev: (() => void) | null = null;
let blockedApiCalls = 0;
const failures: string[] = [];
function check(ok: boolean, what: string) {
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
	if (!ok) failures.push(what);
}

async function startDev(): Promise<() => void> {
	try {
		await fetch(`http://localhost:${PORT}/`);
		throw new Error(`port ${PORT} is already serving (your dev server?). Stop it yourself or pass --port <free port>; this script never reuses a server it did not start (it could be wired to the production save API).`);
	} catch (e) {
		if ((e as Error).message.startsWith('port')) throw e;
	}
	buildNormalAtlas();
	const p = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], {
		env: { ...process.env, VITE_MINICRAFT_API_URL: DEAD_API },
		stdio: 'ignore',
	});
	// Stop by port only (never pkill by name: it has killed other servers on this machine).
	const stop = () => { spawnSync('fuser', ['-k', `${PORT}/tcp`], { stdio: 'ignore' }); p.kill(); };
	for (let i = 0; i < 60; i++) {
		if (p.exitCode !== null) throw new Error(`dev server exited with ${p.exitCode} (is port ${PORT} busy?)`);
		try { await fetch(`http://localhost:${PORT}/`); return stop; }
		catch { await new Promise((r) => setTimeout(r, 500)); }
	}
	stop();
	throw new Error('dev server did not start');
}

async function guard(page: Page) {
	await page.route('**/*', (route) => {
		const url = new URL(route.request().url());
		if (url.origin === DEAD_API) { blockedApiCalls++; return route.abort(); } // save API: blocked
		if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return route.continue();
		console.error(`earn-reload-smoke: ABORT — the page tried to reach ${url.href} (only localhost is allowed)`);
		void route.abort();
		stopDev?.();
		process.exit(2);
	});
}

type Mc = {
	player: {
		hotbar: number[]; selected: number; inventory: Record<string, number>; tools: { owned: number[]; equipped: number };
		research: Set<string>; earn?: { v: number }; quests?: { done: string[]; pinned?: string | null }; position: number[]; vy: number; flying: boolean;
	};
	world: { getBlock(x: number, y: number, z: number): number; setBlock(x: number, y: number, z: number, id: number): void };
	loop: { markChunkDirtyAround(x: number, z: number): void; applyLightUpdate(x: number, y: number, z: number): void };
	cam: { yaw: number; pitch: number };
	mustMine: boolean | string;
	syncHotbar(): void;
	saveNow(): Promise<void>;
};
const mc = <T>(page: Page, fn: (m: Mc, a: any) => T, a?: unknown) => page.evaluate(`(${fn.toString()})(window.__mc, ${JSON.stringify(a ?? null)})`) as Promise<T>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function enterWorld(page: Page) {
	await page.waitForFunction(() => (window as unknown as { __mc?: unknown }).__mc !== undefined, null, { timeout: 60_000 });
	await page.waitForFunction(() => {
		const m = (window as unknown as { __mc: { loop: { stats: { streamQueue: number; mounted: number } } } }).__mc;
		return m.loop.stats.streamQueue === 0 && m.loop.stats.mounted >= 81;
	}, null, { timeout: 60_000 });
}
/** Home → Single Player → New World → Create → Play. The checkbox is the ONLY thing that picks the rule: no override anywhere. */
async function newWorld(page: Page, mustMine: boolean) {
	await page.waitForSelector('#home-single', { timeout: 60_000 }); // a cold start can take longer than the default 30 s
	await page.click('#home-single');
	await page.click('#single-new');
	await page.fill('#w-seed', String(SEED));
	if (mustMine) await page.check('#w-must-mine');
	await page.click('#w-create');
	await page.click('#single-play');
	await enterWorld(page);
}
/** Saves, reloads the page, and plays the same world again (Single Player, the selected row, Play). */
async function reloadWorld(page: Page) {
	await mc(page, (m) => m.saveNow());
	await page.reload();
	try {
		await page.waitForSelector('#home-single', { timeout: 20_000 });
	} catch (e) {
		// A failure leaves a picture and the visible text, so the cause can be read.
		await page.screenshot({ path: `${OUT}/reload-FAILED-no-home.png` });
		console.error(`reload: the home screen did not show. Visible text: ${(await page.evaluate(() => document.body.innerText)).slice(0, 300)}`);
		throw e;
	}
	await page.waitForSelector('#home-single', { timeout: 60_000 }); // a cold start can take longer than the default 30 s
	await page.click('#home-single');
	await page.waitForSelector('#single-worlds .world-row.selected');
	await page.click('#single-play');
	await enterWorld(page);
}

const toastLog = (page: Page) => page.evaluate(() => (window as unknown as { __toastLog: Array<{ text: string }> }).__toastLog.map((x) => x.text));
const tracker = (page: Page) => page.evaluate(() => {
	const root = document.getElementById('quest-tracker');
	if (!root) return null;
	return { display: getComputedStyle(root).display, label: root.querySelector('.qt-label')?.textContent ?? '' };
});

/** A 5x5 stone platform in the open air, the player on its middle, then the camera aimed at the top face of the platform block 2 cells to the east. */
async function platform(page: Page) {
	return mc(page, (m, ids) => {
		const [x, z] = [Math.floor(m.player.position[0]), Math.floor(m.player.position[2])];
		const y = 170;
		for (let dx = -2; dx <= 3; dx++) for (let dz = -2; dz <= 2; dz++) {
			m.world.setBlock(x + dx, y, z + dz, ids.STONE);
			for (let up = 1; up <= 4; up++) m.world.setBlock(x + dx, y + up, z + dz, 0);
		}
		m.loop.markChunkDirtyAround(x, z);
		m.loop.applyLightUpdate(x, y, z);
		m.player.flying = false;
		m.player.position = [x + 0.5, y + 1, z + 0.5];
		m.player.vy = 0;
		return { x, y, z };
	}, { STONE: BLOCK_BY_NAME.stone.id });
}
/** Aim at the top face of the platform block at (x + 2, y, z): yaw -90 deg looks east, the pitch comes from the eye height (1.62). */
const aim = (page: Page, c: { x: number; y: number; z: number }) => mc(page, (m, a) => {
	const eyeY = m.player.position[1] + 1.62;
	m.cam.yaw = -Math.PI / 2;
	m.cam.pitch = Math.atan2((a.y + 1) - eyeY, 2);
}, c);
/** One REAL right click under pointer lock. The caller aims right before: mouse events under pointer lock may turn the camera. */
async function rightClick(page: Page, c: { x: number; y: number; z: number }) {
	await aim(page, c);
	await page.mouse.down({ button: 'right' });
	await page.mouse.up({ button: 'right' });
	await page.waitForTimeout(150);
}
async function lock(page: Page) {
	await page.locator('#app > canvas[data-engine]').click();
	const locked = await page.waitForFunction(() => document.pointerLockElement !== null, null, { timeout: 5_000 }).then(() => true, () => false);
	check(locked, 'pointer lock on the game canvas');
}
/** Puts `id` on the selected slot with `count` in the bag (count 0: the key is absent, as in the game). */
const hold = (page: Page, name: string, count: number) => mc(page, (m, a) => {
	m.player.hotbar[m.player.selected] = a.id;
	if (a.count > 0) m.player.inventory = { ...m.player.inventory, [a.name]: a.count };
	else { const inv = { ...m.player.inventory }; delete inv[a.name]; m.player.inventory = inv; }
	m.syncHotbar();
}, { id: BLOCK_BY_NAME[name].id, name, count });

async function newPage(ctx: BrowserContext, tag: string) {
	const page = await ctx.newPage();
	await guard(page);
	page.on('pageerror', (e) => { console.error(`pageerror: ${e.message}`); check(false, `${tag}: no page error (${e.message})`); });
	page.setDefaultTimeout(45_000); // the menu of a fresh page can take a while when the machine is busy
	await page.addInitScript('window.__name = (f) => f;');
	// A log of every toast, so a second gift (its toast) would show.
	await page.addInitScript(() => {
		const log: Array<{ text: string }> = [];
		(window as unknown as { __toastLog: typeof log }).__toastLog = log;
		new MutationObserver((muts) => {
			for (const m of muts) for (const n of m.addedNodes) {
				const t = (n as HTMLElement).querySelector?.('.mp-toast-text')?.textContent;
				if (t) log.push({ text: t });
			}
		}).observe(document, { childList: true, subtree: true });
	});
	await page.goto(`http://localhost:${PORT}/`);
	await page.setViewportSize({ width: W, height: H });
	check(await page.evaluate(() => localStorage.getItem('minicraft:earn')) === null, `${tag}: no override: localStorage['minicraft:earn'] is not set`);
	return page;
}

async function scenarioA(ctx: BrowserContext) {
	console.log('=== A: a new must-mine world, a card, a block, a reload');
	const page = await newPage(ctx, 'A');
	await newWorld(page, true);

	// The birth.
	check(await mc(page, (m) => m.mustMine === 'earn'), 'A: the new must-mine world is an earn world with no override');
	const inv0 = await mc(page, (m) => m.player.inventory);
	check(inv0.oak_log === EARN_BIRTH_KIT.oak_log && inv0.coal_ore === EARN_BIRTH_KIT.coal_ore, `A: the kit is in the bag (${inv0.oak_log} oak logs, ${inv0.coal_ore} coal ore)`);
	const research0 = await mc(page, (m) => [...m.player.research]);
	check(EARN_ROOT_IDS.length === 3 && EARN_ROOT_IDS.every((r) => research0.includes(r)), `A: the three free cards are learned (${EARN_ROOT_IDS.join(', ')})`);
	check(await mc(page, (m) => m.player.earn?.v === 1), 'A: player.earn is {v:1}');
	const t0 = await tracker(page);
	check(t0 !== null && t0.display !== 'none' && t0.label === 'Dig!', `A: the tracker shows "Dig!" (${JSON.stringify(t0)})`);
	check(await page.locator('.inventory-tab[data-tab="research"]').evaluate((e) => (e as HTMLElement).style.display !== 'none'), 'A: the Research tab button is on');
	await page.screenshot({ path: `${OUT}/reload-A-1-birth.png` });

	// Learn a card in the Research tab (Shiny Stone: needs the parent card, a bench and 6 each of three stones).
	await mc(page, (m) => { m.player.inventory = { ...m.player.inventory, crafting_table: 1, granite: 6, diorite: 6, andesite: 6 }; m.syncHotbar(); });
	await page.keyboard.press('KeyI');
	await page.click('.inventory-tab[data-tab="research"]');
	await page.click('.rt-branch[data-branch="stone"]');
	await page.click('.rt-card[data-card="stone_polish"]');
	check(!(await mc(page, (m) => m.player.research.has('stone_polish'))), 'A: Shiny Stone is not learned yet');
	await page.click('.rt-learn');
	check(await mc(page, (m) => m.player.research.has('stone_polish')), 'A: Shiny Stone is learned');
	await page.screenshot({ path: `${OUT}/reload-A-2-learned.png` });
	await page.keyboard.press('Escape');
	await page.waitForTimeout(200);

	// Place a block with a real right click: 5 cobblestone in the bag, one placed, 4 left. Then a block with no count is refused.
	await lock(page);
	const cell = await platform(page);
	await page.waitForTimeout(500);
	await hold(page, 'cobblestone', 5);
	await rightClick(page, cell);
	const placedId = await mc(page, (m, c) => m.world.getBlock(c.x + 2, c.y + 1, c.z), cell);
	check(placedId === BLOCK_BY_NAME.cobblestone.id, `A: the real right click placed cobblestone at the aimed cell (block ${placedId})`);
	check(await mc(page, (m) => m.player.inventory.cobblestone) === 4, `A: the count went from 5 to ${await mc(page, (m) => m.player.inventory.cobblestone)}`);
	await hold(page, 'obsidian', 0);
	await mc(page, (m, c) => m.world.setBlock(c.x + 2, c.y + 1, c.z, 0), cell);
	await rightClick(page, cell);
	const refused = await mc(page, (m, c) => m.world.getBlock(c.x + 2, c.y + 1, c.z), cell);
	check(refused === 0, `A: a block with no count is refused in an earn world (block ${refused})`);
	await mc(page, (m, c) => m.world.setBlock(c.x + 2, c.y + 1, c.z, 0), cell);
	await hold(page, 'cobblestone', 4);
	await rightClick(page, cell);
	check(await mc(page, (m, c) => m.world.getBlock(c.x + 2, c.y + 1, c.z), cell) === BLOCK_BY_NAME.cobblestone.id, 'A: the cobblestone is placed again (the block at the aimed cell is the one that is saved)');
	const countAfterPlace = await mc(page, (m) => m.player.inventory.cobblestone);
	check(countAfterPlace === 3, `A: the count is now ${countAfterPlace} (want 3)`);
	await aim(page, cell);
	await page.waitForTimeout(1200); // the chunk meshes of the new platform need a moment
	await page.screenshot({ path: `${OUT}/reload-A-3-placed.png` });

	// A gift probe: a block he PLACED that has no key in the bag. If the gift ran a second time it would give min(16, found) of it (giftFor, src/game/earn-gift.ts).
	// (Stone and the other terrain blocks are never scanned, and a block with a key is never touched, so the cobblestone above cannot show a second gift.)
	check(await mc(page, (m) => m.player.inventory['stone_bricks'] === undefined), 'A: the bag has no key for stone_bricks before the probe');
	await mc(page, (m, c) => { m.world.setBlock(c.x + 3, c.y + 1, c.z + 1, c.id); m.loop.markChunkDirtyAround(c.x, c.z); }, { ...cell, id: BLOCK_BY_NAME.stone_bricks.id });
	await page.keyboard.press('Escape'); // release the pointer lock before the reload

	// The state to compare after the reload.
	await mc(page, (m) => m.saveNow());
	const before = await mc(page, (m) => ({
		inv: m.player.inventory, hotbar: m.player.hotbar, research: [...m.player.research].sort(), done: m.player.quests?.done ?? [], earn: m.player.earn ?? null,
		tools: m.player.tools,
	}));
	console.log(`    before the reload: ${before.research.length} cards, ${before.done.length} quests done, ${Object.keys(before.inv).length} kinds in the bag`);
	const toastsBefore = (await toastLog(page)).length;

	await reloadWorld(page);
	const after = await mc(page, (m) => ({
		inv: m.player.inventory, hotbar: m.player.hotbar, research: [...m.player.research].sort(), done: m.player.quests?.done ?? [], earn: m.player.earn ?? null,
		tools: m.player.tools,
	}));
	check(await mc(page, (m) => m.mustMine === 'earn'), 'A: after the reload it is still an earn world');
	check(JSON.stringify(after.inv) === JSON.stringify(before.inv), `A: the bag is the same after the reload (no second gift): ${JSON.stringify(after.inv)}`);
	check(after.inv['stone_bricks'] === undefined, `A: the placed stone bricks (no key in the bag) were NOT given by a second gift (stone_bricks ${after.inv['stone_bricks']})`);
	check(await mc(page, (m, c) => m.world.getBlock(c.x + 3, c.y + 1, c.z + 1), { ...cell }) === BLOCK_BY_NAME.stone_bricks.id, 'A: the probe stone bricks are still in the world (so a second gift would have seen them)');
	check(JSON.stringify(after.hotbar) === JSON.stringify(before.hotbar), `A: the bar is the same (${after.hotbar.join(',')})`);
	check(JSON.stringify(after.research) === JSON.stringify(before.research) && after.research.includes('stone_polish'), `A: the research is the same (${after.research.length} cards, Shiny Stone kept)`);
	check(JSON.stringify(after.done) === JSON.stringify(before.done), `A: quests.done is the same (${after.done.length})`);
	check(JSON.stringify(after.earn) === JSON.stringify(before.earn) && after.earn?.v === 1, `A: player.earn is the same ({v:${after.earn?.v}})`);
	check(JSON.stringify(after.tools) === JSON.stringify(before.tools), 'A: the tools are the same');
	check(await mc(page, (m, c) => m.world.getBlock(c.x + 2, c.y + 1, c.z), cell) === BLOCK_BY_NAME.cobblestone.id, 'A: the placed block is in the world after the reload');
	const toastsAfter = await toastLog(page);
	check(!toastsAfter.some((t) => /quest|gift|bag|found/i.test(t)), `A: no gift or quest toast after the reload (${toastsAfter.length} toast(s): ${toastsAfter.join(' | ')}; ${toastsBefore} before)`);
	check(await page.locator('#quest-tracker').count() === 1, 'A: the tracker is back after the reload');
	await page.screenshot({ path: `${OUT}/reload-A-4-after-reload.png` });

	// A second reload: still the same (the gift marker is saved, not only read).
	await reloadWorld(page);
	const again = await mc(page, (m) => m.player.inventory);
	check(JSON.stringify(again) === JSON.stringify(before.inv), 'A: a second reload keeps the same bag');
	await page.close();
}

async function scenarioB(ctx: BrowserContext) {
	console.log('=== B: an unlimited world');
	const page = await newPage(ctx, 'B');
	await newWorld(page, false);
	check(await mc(page, (m) => m.mustMine === false), 'B: an unlimited world has mustMine false (not an earn world)');
	check(await page.locator('#quest-tracker').count() === 0, 'B: there is no tracker element');
	check(await page.locator('.inventory-tab[data-tab="research"]').evaluate((e) => (e as HTMLElement).style.display === 'none'), 'B: the Research tab is off');
	check(await page.locator('.inventory-tab[data-tab="quests"]').evaluate((e) => (e as HTMLElement).style.display === 'none'), 'B: the Quests tab is off');
	check(await mc(page, (m) => m.player.inventory.oak_log === undefined && m.player.inventory.coal_ore === undefined), 'B: no kit');
	check(await mc(page, (m) => m.player.earn === undefined && m.player.quests === undefined), 'B: no earn mark, no quests field');
	await page.screenshot({ path: `${OUT}/reload-B-1-unlimited.png` });

	// Every block places free: the first, a middle and the last block of the earn recipes, plus obsidian, each with NO count in the bag.
	await lock(page);
	const cell = await platform(page);
	await page.waitForTimeout(500);
	const outs = EARN_RECIPES.filter((r) => r.output.kind === 'block').map((r) => (r.output as { name: string }).name);
	const names = [...new Set([outs[0], outs[Math.floor(outs.length / 2)], outs[outs.length - 1], 'obsidian', 'diamond_block'])];
	for (const name of names) {
		await mc(page, (m, c) => m.world.setBlock(c.x + 2, c.y + 1, c.z, 0), cell);
		await hold(page, name, 0);
		const bagBefore = await mc(page, (m) => JSON.stringify(m.player.inventory));
		await rightClick(page, cell);
		const got = await mc(page, (m, c) => m.world.getBlock(c.x + 2, c.y + 1, c.z), cell);
		const bagAfter = await mc(page, (m) => JSON.stringify(m.player.inventory));
		check(got === BLOCK_BY_NAME[name].id, `B: ${name} (no count in the bag) places free (block id ${got}, want ${BLOCK_BY_NAME[name].id})`);
		check(bagBefore === bagAfter, `B: the bag does not change when ${name} is placed`);
	}
	await aim(page, cell);
	await page.waitForTimeout(1200);
	await page.screenshot({ path: `${OUT}/reload-B-2-placed-free.png` });
	await page.keyboard.press('Escape');
	await page.close();
}

// However the run ends (Ctrl-C, a pipe closing, an exception), the server it started goes with it.
process.on('exit', () => stopDev?.());
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => process.exit(130));

(async () => {
	mkdirSync(OUT, { recursive: true });
	stopDev = await startDev();
	// Headless: a headed window steals the user's focus (standing rule).
	const browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
	try {
		// Every scenario has its own context: its own localStorage, so its own worlds.
		for (const run of [(c: BrowserContext) => scenarioA(c), (c: BrowserContext) => scenarioB(c)]) {
			const ctx = await browser.newContext({ viewport: { width: W, height: H } });
			try { await run(ctx); } finally { await ctx.close(); }
		}
		console.log(`save API requests blocked: ${blockedApiCalls}`);
	} finally {
		await browser.close();
		stopDev?.();
	}
	console.log(`screenshots: ${OUT}/`);
	if (failures.length) { console.error(`${failures.length} check(s) failed`); process.exit(1); }
	console.log('earn-reload-smoke: PASS');
	process.exit(0);
})().catch((e) => { console.error(e); stopDev?.(); process.exit(1); });
