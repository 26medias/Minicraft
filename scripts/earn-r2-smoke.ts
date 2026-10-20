// scripts/earn-r2-smoke.ts — end-to-end smoke of the progress layer R2 (earn plan 6, Task 8): counters, stickers, the sticker toast, the Stickers tab, the Block Book.
//
//   npm run smoke:earn-r2 [-- --port 5189]
//
// Starts its OWN Vite dev server on --port (default 5189, --strictPort: if the port is busy it stops and says so; it never reuses or
// kills a server it did not start) with VITE_MINICRAFT_API_URL pointed at a dead local port, and drives a headless Chromium (--mute-audio).
// R2 ships dark (EARN_R2 = false), so scenario A turns it on with the dev override `localStorage['minicraft:earn2'] = '1'` (addInitScript).
// The earn rule itself needs no override: a new must-mine world is an earn world. `minicraft:earn` is never set.
//
// Scenario A, R2 ON, a new must-mine world: three REAL left-click mines (stats.mined +3), two REAL right-click places (placed +2), a REAL UI craft
// of planks (crafted and made), a REAL UI craft of the Wood Pickaxe (the sticker toast; the pickaxe is not a block, so crafted/made do not move).
// Then the Stickers tab (58 cards, 5 groups, n / 58) and the Block Book (376 tiles, n / 376, the unknown ones dark) at 1280x720 and 1024x600
// (inside the card, the hotbar strip visible, no page scroll, no clipped text). A reload keeps stats, stickers and made.
// Scenario B, R2 OFF (no override), a new must-mine world: the same mine, place and craft. No stats, no stickers, no extra tab, no sticker toast,
// and the saved world has no `stats` and no `stickers` key.
//
// SMOKE_MUTATE=r2off (for the mutation check): scenario A does not set the override, so every R2 check must fail.
// Screenshots go to smoke-out/<timestamp>/. Exit 0 = every check passed, 1 = a check failed, 2 = the page tried to reach a non-localhost host.
// SAFETY: the save API is blocked twice — every request to the dead API port is aborted, and every request to any host other than
// localhost/127.0.0.1 aborts the whole run. The kid's worlds live at noah.leap-forward.ca and in gs://minicraft-worlds: never point this there.
import { chromium, type BrowserContext, type Page } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { BLOCK_BY_NAME } from '../src/data/blocks.data';
import { EARN_ACHIEVEMENT_ROWS } from '../src/data/earn/achievements.earn.data';
import { EARN_RECIPES } from '../src/data/earn/earn';
import { buildNormalAtlas } from './lib/atlas';

function arg(name: string, def: string) {
	const i = process.argv.indexOf(name);
	return i >= 0 ? process.argv[i + 1] : def;
}
const PORT = Number(arg('--port', '5189'));
if (!Number.isInteger(PORT) || PORT === 5173 || PORT === 8080) {
	console.error('earn-r2-smoke: pass a free --port (never 5173 or 8080)');
	process.exit(1);
}
const MUTATE = process.env.SMOKE_MUTATE ?? '';
const DEAD_API = 'http://127.0.0.1:9099';
const SEED = 3;
const OUT = `smoke-out/${Date.now()}`;
const W = 1280;
const H = 720;
const MARGIN = 8;
const STICKER_TOTAL = EARN_ACHIEVEMENT_ROWS.length; // 58
const BOOK_TOTAL = 376;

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
		console.error(`earn-r2-smoke: ABORT — the page tried to reach ${url.href} (only localhost is allowed)`);
		void route.abort();
		stopDev?.();
		process.exit(2);
	});
}

type Stats = { mined?: number; placed?: number; crafted?: number; made?: string[] };
type Mc = {
	player: {
		hotbar: number[]; selected: number; inventory: Record<string, number>; tools: { owned: number[]; equipped: number };
		research: Set<string>; stats?: Stats; stickers?: string[]; position: number[]; vy: number; flying: boolean;
	};
	world: { getBlock(x: number, y: number, z: number): number; setBlock(x: number, y: number, z: number, id: number): void };
	loop: { markChunkDirtyAround(x: number, z: number): void; applyLightUpdate(x: number, y: number, z: number): void };
	cam: { yaw: number; pitch: number };
	mustMine: boolean | string;
	syncHotbar(): void;
	saveNow(): Promise<void>;
};
type Cell = { x: number; y: number; z: number };
const round = (n: number) => Math.round(n * 10) / 10;
const mc = <T>(page: Page, fn: (m: Mc, a: any) => T, a?: unknown) => page.evaluate(`(${fn.toString()})(window.__mc, ${JSON.stringify(a ?? null)})`) as Promise<T>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function enterWorld(page: Page) {
	await page.waitForFunction(() => (window as unknown as { __mc?: unknown }).__mc !== undefined, null, { timeout: 60_000 });
	await page.waitForFunction(() => {
		const m = (window as unknown as { __mc: { loop: { stats: { streamQueue: number; mounted: number } } } }).__mc;
		return m.loop.stats.streamQueue === 0 && m.loop.stats.mounted >= 81;
	}, null, { timeout: 60_000 });
}
/** Home → Single Player → New World → Create → Play. The checkbox picks the earn rule. */
async function newWorld(page: Page) {
	await page.waitForSelector('#home-single', { timeout: 60_000 }); // a cold start can take longer than the default 30 s
	await page.click('#home-single');
	await page.click('#single-new');
	await page.fill('#w-seed', String(SEED));
	await page.check('#w-must-mine');
	await page.click('#w-create');
	await page.click('#single-play');
	await enterWorld(page);
}
/** Saves, reloads the page, and plays the same world again (Single Player, the selected row, Play). Retries the reload once if the browser reports a network change. */
async function reloadWorld(page: Page) {
	await mc(page, (m) => m.saveNow());
	for (let attempt = 0; ; attempt++) {
		try { await page.reload(); await page.waitForSelector('#home-single', { timeout: 20_000 }); break; }
		catch (e) {
			await page.screenshot({ path: `${OUT}/r2-reload-FAILED-${attempt}.png` });
			if (attempt >= 1) throw e;
			console.error(`reload attempt ${attempt} failed (${(e as Error).message.split('\n')[0]}); trying once more`);
		}
	}
	await page.waitForSelector('#home-single', { timeout: 60_000 }); // a cold start can take longer than the default 30 s
	await page.click('#home-single');
	await page.waitForSelector('#single-worlds .world-row.selected');
	await page.click('#single-play');
	await enterWorld(page);
}

const toastLog = (page: Page) => page.evaluate(() => (window as unknown as { __toastLog: Array<{ text: string }> }).__toastLog.map((x) => x.text));

async function newPage(ctx: BrowserContext, tag: string, r2: boolean) {
	const page = await ctx.newPage();
	await guard(page);
	page.on('pageerror', (e) => { console.error(`pageerror: ${e.message}`); check(false, `${tag}: no page error (${e.message})`); });
	page.setDefaultTimeout(45_000);
	await page.addInitScript('window.__name = (f) => f;');
	if (r2) await page.addInitScript(() => { try { localStorage.setItem('minicraft:earn2', '1'); } catch { /* none */ } });
	// A log of every toast, so a sticker toast that came and went still shows.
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
	check(await page.evaluate(() => localStorage.getItem('minicraft:earn')) === null, `${tag}: the earn rule has no override: localStorage['minicraft:earn'] is not set`);
	check(await page.evaluate(() => localStorage.getItem('minicraft:earn2')) === (r2 ? '1' : null), `${tag}: the R2 override is ${r2 ? 'set to 1' : 'not set'}`);
	return page;
}

/** The saved player of the world (the meta record in localStorage), or null. */
const savedPlayer = (page: Page) => page.evaluate(() => {
	for (let i = 0; i < localStorage.length; i++) {
		const k = localStorage.key(i)!;
		if (/^minicraft:v3:world:.*:meta$/.test(k)) {
			const meta = JSON.parse(localStorage.getItem(k)!) as { player?: Record<string, unknown> };
			return meta.player ?? null;
		}
	}
	return null;
}) as Promise<Record<string, unknown> | null>;

/** A 5x5 stone platform in the open air, the player on its middle. */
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
/** Aim at the top face of the platform block at (x + 2, y, z). */
const aim = (page: Page, c: Cell) => mc(page, (m, a) => {
	const eyeY = m.player.position[1] + 1.62;
	m.cam.yaw = -Math.PI / 2;
	m.cam.pitch = Math.atan2((a.y + 1) - eyeY, 2);
}, c);
async function lock(page: Page) {
	await page.locator('#app > canvas[data-engine]').click();
	const locked = await page.waitForFunction(() => document.pointerLockElement !== null, null, { timeout: 5_000 }).then(() => true, () => false);
	check(locked, 'pointer lock on the game canvas');
}
/** One REAL left click held on a dirt block until it is gone. */
async function mineOne(page: Page, c: Cell): Promise<boolean> {
	await mc(page, (m, a) => { m.world.setBlock(a.x + 2, a.y, a.z, a.dirt); m.loop.markChunkDirtyAround(a.x, a.z); }, { ...c, dirt: BLOCK_BY_NAME.dirt.id });
	await page.waitForTimeout(250);
	await aim(page, c);
	await page.mouse.down({ button: 'left' });
	// Under pointer lock the press may turn the camera (the reload smoke says the same): aim again, while the button is held.
	await aim(page, c);
	const gone = await page.waitForFunction((a) => (window as unknown as { __mc: Mc }).__mc.world.getBlock(a.x + 2, a.y, a.z) === 0, c, { timeout: 15_000 }).then(() => true, () => false);
	await page.mouse.up({ button: 'left' });
	await page.waitForTimeout(150);
	return gone;
}
/** One REAL right click: places the held block on the platform block's top face. */
async function placeOne(page: Page, c: Cell): Promise<boolean> {
	await mc(page, (m, a) => { m.world.setBlock(a.x + 2, a.y + 1, a.z, 0); }, c);
	await aim(page, c);
	await page.mouse.down({ button: 'right' });
	await page.mouse.up({ button: 'right' });
	await page.waitForTimeout(200);
	return await mc(page, (m, a) => m.world.getBlock(a.x + 2, a.y + 1, a.z), c) === BLOCK_BY_NAME.cobblestone.id;
}
const statsOf = (page: Page) => mc(page, (m) => JSON.parse(JSON.stringify(m.player.stats ?? null)) as Stats | null);
const stickersOf = (page: Page) => mc(page, (m) => [...(m.player.stickers ?? [])]);

/** Opens the I screen on the Craft tab, finds the tab that holds `output`, and clicks the button of its card. */
async function craftIn(page: Page, output: string): Promise<boolean> {
	if (await page.locator('#inventory-root:not(.hidden)').count() === 0) await page.keyboard.press('KeyI');
	await page.click('.inventory-tab[data-tab="craft"]');
	const tabs = await page.locator('.craft-tab').evaluateAll((els) => els.filter((e) => (e as HTMLElement).style.display !== 'none').map((e) => (e as HTMLElement).dataset.craftTab!));
	for (const t of tabs) {
		await page.click(`.craft-tab[data-craft-tab="${t}"]`);
		const card = page.locator(`.craft-card[data-output="${output}"]`);
		if (await card.count() === 1) {
			const btn = card.locator('.craft-button').first();
			if (await btn.isDisabled()) return false;
			await btn.click();
			return true;
		}
	}
	return false;
}

/** One R2 tab at one size: inside the card with a margin, the hotbar strip visible and below the panel, no page scroll, no clipped text. */
async function tabChecks(page: Page, tab: 'stickers' | 'book', w: number, h: number, shot: string, expectToast = false) {
	const tag = `${tab} ${w}x${h}`;
	await page.click(`.inventory-tab[data-tab="${tab}"]`);
	const sel = tab === 'stickers' ? '#sticker-screen' : '.block-book';
	await page.waitForSelector(`${sel} ${tab === 'stickers' ? '.ss-count' : '.bk-count'}`);
	const m = await page.evaluate((s) => {
		const rect = (e: Element) => { const r = e.getBoundingClientRect(); return { top: r.top, left: r.left, bottom: r.bottom, right: r.right }; };
		const panel = document.querySelector(s) as HTMLElement;
		const card = document.querySelector('.inventory-card') as HTMLElement;
		const strip = document.querySelector('.inventory-strip') as HTMLElement;
		const p = rect(panel);
		const overflowY = getComputedStyle(panel).overflowY;
		const scrollBox = panel.scrollHeight > panel.clientHeight + 1 ? panel : (panel.parentElement as HTMLElement);
		const items = [...panel.querySelectorAll('.ss-card, .bk-tile')];
		return {
			panel: p, card: rect(card), strip: rect(strip), overflowY, parentOverflowY: getComputedStyle(panel.parentElement!).overflowY,
			scrolls: panel.scrollHeight > panel.clientHeight + 1, sh: panel.scrollHeight, ch: panel.clientHeight, scrollBoxIsPanel: scrollBox === panel,
			wide: items.filter((e) => { const r = e.getBoundingClientRect(); return r.right > p.right + 0.5 || r.left < p.left - 0.5; }).length,
			clipped: [...panel.querySelectorAll('.ss-label, .ss-line, .ss-heading, .ss-blurb')].filter((e) => e.scrollWidth > e.clientWidth + 1).length,
			pageScroll: document.documentElement.scrollHeight > window.innerHeight || document.documentElement.scrollWidth > window.innerWidth,
			firstTop: items.length ? items[0].getBoundingClientRect().top : 0,
		};
	}, sel);
	check(m.card.top >= MARGIN && m.card.left >= MARGIN && m.card.bottom <= h - MARGIN && m.card.right <= w - MARGIN, `${tag}: the I card is inside the viewport with ${MARGIN} px of margin (${round(m.card.top)},${round(m.card.left)} to ${round(m.card.bottom)},${round(m.card.right)})`);
	check(m.panel.top >= m.card.top && m.panel.bottom <= m.strip.top + 0.5, `${tag}: the panel is inside the card and above the hotbar strip (panel ${round(m.panel.top)}..${round(m.panel.bottom)}, strip ${round(m.strip.top)}..${round(m.strip.bottom)})`);
	check(m.strip.bottom <= h && m.strip.top >= 0 && !m.pageScroll, `${tag}: the strip is inside the viewport and the page does not scroll`);
	check(!m.scrolls || m.overflowY === 'auto' || m.overflowY === 'scroll', `${tag}: ${m.scrolls ? `scrolls (${m.sh} > ${m.ch})` : `fits (${m.sh} <= ${m.ch})`}, overflow-y ${m.overflowY}`);
	check(m.wide === 0 && m.clipped === 0, `${tag}: no item is wider than the panel and no text is clipped (wide ${m.wide}, clipped ${m.clipped})`);
	// A toast is up in this run (the pickaxe toast lasts 6 s): it must not cover a tab button (at 1024 px it covered the Book tab).
	const cover = await page.evaluate(() => {
		const toasts = [...document.querySelectorAll('#mp-toasts .mp-toast')].map((e) => e.getBoundingClientRect());
		const tabs = [...document.querySelectorAll('.inventory-tab')].filter((e) => (e as HTMLElement).style.display !== 'none').map((e) => ({ name: e.textContent ?? '', r: e.getBoundingClientRect() }));
		const hit = tabs.filter((t) => toasts.some((q) => Math.min(q.right, t.r.right) - Math.max(q.left, t.r.left) > 0.5 && Math.min(q.bottom, t.r.bottom) - Math.max(q.top, t.r.top) > 0.5)).map((t) => t.name);
		return { toasts: toasts.length, hit };
	});
	if (expectToast) check(cover.toasts > 0, `${tag}: a toast is on screen while the tab is measured`);
	check(cover.hit.length === 0, `${tag}: no toast covers a tab button (covered: ${cover.hit.join(', ') || 'none'})`);
	await page.screenshot({ path: `${OUT}/${shot}.png` });
}

async function scenarioA(ctx: BrowserContext) {
	console.log(`=== A: R2 ON, a new must-mine world${MUTATE ? ` (SMOKE_MUTATE=${MUTATE})` : ''}`);
	const page = await newPage(ctx, 'A', MUTATE !== 'r2off');
	await newWorld(page);
	check(await mc(page, (m) => m.mustMine === 'earn'), 'A: the new must-mine world is an earn world');
	const s0 = await statsOf(page);
	check(s0 !== null && s0.mined === 0 && s0.placed === 0 && s0.crafted === 0 && Array.isArray(s0.made) && s0.made.length === 0, `A: stats start at zero (${JSON.stringify(s0)})`);
	check((await stickersOf(page)).length === 0, 'A: no sticker at birth');
	for (const tab of ['stickers', 'book']) check(await page.locator(`.inventory-tab[data-tab="${tab}"]`).evaluate((e) => (e as HTMLElement).style.display !== 'none'), `A: the ${tab} tab button is on`);

	await lock(page);
	const cell = await platform(page);
	await page.waitForTimeout(500);

	// Three REAL mines.
	const mined: number[] = [];
	let shotToast = false;
	for (let i = 0; i < 3; i++) {
		const gone = await mineOne(page, cell);
		check(gone, `A: mine ${i + 1}: the dirt block is gone after a held left click`);
		mined.push((await statsOf(page))?.mined ?? -1);
		if (i === 0) {
			const seen = await page.waitForFunction(() => [...document.querySelectorAll('#mp-toasts .mp-toast-text')].some((e) => /^Sticker: /.test(e.textContent ?? '')), null, { timeout: 5_000 }).then(() => true, () => false);
			check(seen, 'A: the First Dig sticker toast shows after the first mine');
			if (seen) { await page.screenshot({ path: `${OUT}/r2-1-sticker-toast.png` }); shotToast = true; }
		}
	}
	check(JSON.stringify(mined) === '[1,2,3]', `A: stats.mined rises by one per mine: ${mined.join(', ')} (want 1, 2, 3)`);
	check(!shotToast || (await toastLog(page)).includes('Sticker: First Dig!'), 'A: the toast text is "Sticker: First Dig!"');
	check(JSON.stringify(await stickersOf(page)) === JSON.stringify(['mined_1']), `A: the stickers are exactly [mined_1] (${JSON.stringify(await stickersOf(page))})`);

	// Two REAL places.
	await mc(page, (m, a) => { m.player.hotbar[m.player.selected] = a.id; m.player.inventory = { ...m.player.inventory, cobblestone: 5 }; m.syncHotbar(); }, { id: BLOCK_BY_NAME.cobblestone.id });
	await mc(page, (m, a) => { m.world.setBlock(a.x + 2, a.y, a.z, a.stone); }, { ...cell, stone: BLOCK_BY_NAME.stone.id });
	const placedBefore = (await statsOf(page))?.placed ?? -1;
	check(await placeOne(page, cell), 'A: place 1: cobblestone is at the aimed cell');
	check(await placeOne(page, cell), 'A: place 2: cobblestone is at the aimed cell');
	const placedAfter = (await statsOf(page))?.placed ?? -1;
	check(placedAfter - placedBefore === 2, `A: stats.placed rises by 2 (${placedBefore} to ${placedAfter})`);
	check(await mc(page, (m) => m.player.inventory.cobblestone) === 3, 'A: the bag spent 2 of 5 cobblestone');
	check((await statsOf(page))?.mined === 3, 'A: placing did not change mined');

	// A REAL UI craft of planks.
	await page.keyboard.press('Escape'); // leave pointer lock; the next key opens the I screen
	await page.waitForTimeout(200);
	const planksCount = EARN_RECIPES.flatMap((r) => (r.output.kind === 'block' && r.output.name === 'oak_planks' ? [r.output.count] : []))[0];
	const sBeforeCraft = await statsOf(page);
	check(await craftIn(page, 'block:oak_planks'), 'A: the Oak Planks card was found and its button clicked');
	const sAfterCraft = await statsOf(page);
	check(sAfterCraft !== null && sBeforeCraft !== null && sAfterCraft.crafted! - sBeforeCraft.crafted! === planksCount, `A: stats.crafted rises by the recipe count (${sBeforeCraft?.crafted} to ${sAfterCraft?.crafted}, want +${planksCount})`);
	check(JSON.stringify(sAfterCraft?.made) === JSON.stringify(['oak_planks']), `A: stats.made is exactly [oak_planks] (mined dirt, placed cobblestone and the kit never count): ${JSON.stringify(sAfterCraft?.made)}`);
	check(sAfterCraft?.mined === 3 && sAfterCraft?.placed === placedAfter, 'A: crafting did not change mined or placed');
	check((await stickersOf(page)).includes('crafted_1'), 'A: the First Craft sticker is earned');

	// A REAL UI craft of the Wood Pickaxe: the Pickaxe sticker and its toast. The pickaxe is not a block: crafted and made do not move.
	await mc(page, (m) => { m.player.inventory = { ...m.player.inventory, oak_log: 16 }; m.syncHotbar(); });
	const sBeforePick = await statsOf(page);
	check(await craftIn(page, 'pickaxe:1'), 'A: the Wood Pickaxe card was found and its button clicked');
	check(await mc(page, (m) => m.player.tools.owned.includes(1)), 'A: the Wood Pickaxe is owned');
	check(JSON.stringify(await statsOf(page)) === JSON.stringify(sBeforePick), 'A: crafting the pickaxe did not change crafted, made, mined or placed');
	check((await stickersOf(page)).includes('pick_1'), 'A: the Wood Pickaxe sticker (pick_1) is earned');
	// The queue shows one toast at a time (6 s each): the pickaxe toast may wait behind the other two.
	const pickToast = await page.waitForFunction(() => [...document.querySelectorAll('#mp-toasts .mp-toast-text')].some((e) => e.textContent === 'Sticker: Wood Pickaxe!'), null, { timeout: 25_000 }).then(() => true, () => false);
	check(pickToast, 'A: the toast "Sticker: Wood Pickaxe!" appears');
	if (pickToast) await page.screenshot({ path: `${OUT}/r2-2-pickaxe-toast.png` });
	check(!(await toastLog(page)).some((t) => /new stickers/.test(t)), 'A: no merged toast for a few stickers');

	// The Stickers tab and the Book.
	const earned = await stickersOf(page);
	const held = await mc(page, (m) => Object.keys(m.player.inventory));
	// 1024x600 first: the pickaxe toast is still up (6 s), and that size is where a toast reached the tab row.
	for (const [w, h] of [[1024, 600], [1280, 720]] as const) {
		await page.setViewportSize({ width: w, height: h });
		await page.waitForTimeout(300);
		await tabChecks(page, 'stickers', w, h, `r2-3-stickers-${w}x${h}`, w === 1024);
		if (w === 1280) {
			check(await page.locator('#sticker-screen .ss-card').count() === STICKER_TOTAL, `A: the Stickers tab has ${STICKER_TOTAL} cards`);
			check(await page.locator('#sticker-screen .ss-group').count() === 5, 'A: the Stickers tab has 5 groups');
			check(await page.locator('#sticker-screen .ss-count').innerText() === `${earned.length} / ${STICKER_TOTAL}`, `A: the count reads "${earned.length} / ${STICKER_TOTAL}"`);
			check(await page.locator('#sticker-screen .ss-card.earned').count() === earned.length, `A: ${earned.length} cards are earned`);
		}
		await tabChecks(page, 'book', w, h, `r2-4-book-${w}x${h}`, w === 1024);
		if (w === 1280) {
			const heldNow = await page.locator('.block-book .bk-tile.held').count();
			const unknownNow = await page.locator('.block-book .bk-tile.unknown').count();
			check(await page.locator('.block-book .bk-tile').count() === BOOK_TOTAL, `A: the Book has ${BOOK_TOTAL} tiles`);
			check(heldNow + unknownNow === BOOK_TOTAL && heldNow > 0 && unknownNow > heldNow, `A: ${heldNow} held and ${unknownNow} unknown tiles`);
			check(await page.locator('.block-book .bk-count').innerText() === `${heldNow} / ${BOOK_TOTAL}`, `A: the count reads "${heldNow} / ${BOOK_TOTAL}"`);
			check(held.length > 0, `A: the bag holds ${held.length} kinds`);
		}
	}
	await page.setViewportSize({ width: W, height: H });
	await page.keyboard.press('Escape');
	await page.waitForTimeout(300);

	// A reload keeps stats, stickers and made.
	await mc(page, (m) => m.saveNow());
	const before = { stats: await statsOf(page), stickers: await stickersOf(page) };
	const saved = await savedPlayer(page);
	check(saved !== null && JSON.stringify(saved.stats) === JSON.stringify(before.stats) && JSON.stringify(saved.stickers) === JSON.stringify(before.stickers), 'A: the saved world holds the same stats and stickers');
	await reloadWorld(page);
	const after = { stats: await statsOf(page), stickers: await stickersOf(page) };
	check(JSON.stringify(after.stats) === JSON.stringify(before.stats), `A: stats survive the reload (${JSON.stringify(after.stats)})`);
	check(JSON.stringify(after.stickers) === JSON.stringify(before.stickers), `A: stickers survive the reload (${after.stickers.length})`);
	check(Array.isArray(after.stats?.made) && after.stats!.made!.includes('oak_planks'), 'A: made survives the reload');
	const loadToasts = await toastLog(page);
	check(!loadToasts.some((t) => /^Sticker: |new stickers/.test(t)), `A: no sticker toast after the reload: nothing new was earned (${loadToasts.length} toast(s))`);
	await page.screenshot({ path: `${OUT}/r2-5-after-reload.png` });
	await page.close();
}

async function scenarioB(ctx: BrowserContext) {
	console.log('=== B: R2 OFF (no override), a new must-mine world');
	const page = await newPage(ctx, 'B', false);
	await newWorld(page);
	check(await mc(page, (m) => m.mustMine === 'earn'), 'B: it is an earn world (the rule is on), with R2 off');
	await lock(page);
	const cell = await platform(page);
	await page.waitForTimeout(500);
	check(await mineOne(page, cell), 'B: a held left click mines the dirt block');
	await mc(page, (m, a) => { m.player.hotbar[m.player.selected] = a.id; m.player.inventory = { ...m.player.inventory, cobblestone: 5 }; m.syncHotbar(); }, { id: BLOCK_BY_NAME.cobblestone.id });
	await mc(page, (m, a) => { m.world.setBlock(a.x + 2, a.y, a.z, a.stone); }, { ...cell, stone: BLOCK_BY_NAME.stone.id });
	check(await placeOne(page, cell), 'B: a right click places cobblestone');
	await page.keyboard.press('Escape');
	await page.waitForTimeout(200);
	check(await craftIn(page, 'block:oak_planks'), 'B: planks are crafted through the Craft tab');
	check(await mc(page, (m) => m.player.stats === undefined && m.player.stickers === undefined), 'B: player.stats and player.stickers are undefined');
	for (const tab of ['stickers', 'book']) check(await page.locator(`.inventory-tab[data-tab="${tab}"]`).evaluate((e) => (e as HTMLElement).style.display === 'none'), `B: the ${tab} tab button is off`);
	check(await page.locator('#sticker-screen .ss-card, .block-book .bk-tile').count() === 0, 'B: no sticker card and no Book tile exist in the page');
	await page.screenshot({ path: `${OUT}/r2-6-off-inventory.png` });
	await page.waitForTimeout(1500);
	check(!(await toastLog(page)).some((t) => /^Sticker: |new stickers/.test(t)), 'B: no sticker toast');
	await page.keyboard.press('Escape');
	await mc(page, (m) => m.saveNow());
	const saved = await savedPlayer(page);
	check(saved !== null, 'B: the saved world has a player record');
	check(saved !== null && !('stats' in saved) && !('stickers' in saved), `B: the saved player has no stats and no stickers key (keys: ${saved ? Object.keys(saved).join(',') : 'none'})`);
	await reloadWorld(page);
	check(await mc(page, (m) => m.player.stats === undefined && m.player.stickers === undefined), 'B: after a reload there are still no stats and no stickers');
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
	console.log('earn-r2-smoke: PASS');
	process.exit(0);
})().catch((e) => { console.error(e); stopDev?.(); process.exit(1); });
