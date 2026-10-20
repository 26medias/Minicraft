// scripts/earn-discover-smoke.ts — the "stuck player" smoke of an earn world.
//
//   npm run smoke:earn-discover [-- --port 5201]
//
// A player who knows only the WORDS "Crafting Table" must be able to find the recipe and craft the table. This script plays that player with real
// UI actions (key presses, clicks, typing) and no knowledge of any recipe id or tab id, in a NEW must-mine world, once per path:
//   (a) the Craft tabs: it looks at the first tab, then at the next ones, until a "Crafting Table" card is on the screen;
//   (b) the search box of the Craft panel: it types "table";
//   (c) the Quests board: it taps the row "A Workbench";
//   (d) the Blocks tab: it types "table" in the search box and taps the dim Crafting Table tile;
//   (e) the I key after "Make 8 Planks" is done: the screen opens on the card he needs.
//   (f) a far card: at 1024x600 a tap on "Make 4 Glass" scrolls the Craft grid to the card and frames it.
// Each path ends with a Crafting Table in the bag. The script prints the number of actions of each path (one key press, one click, one typed
// word, one wheel turn is one action) and fails when a path takes more than its budget. It also checks that the Start tab is the first tab and
// is open on the first Craft view, at two sizes, with no overlap.
// Before the Start tab, the search, the tappable steps, the Blocks tap and the I-key pointing existed: path (a) took 17 actions (the Workshop tab is the
// 15th of 17), and paths (b) to (e) were impossible (no box; a tap on a step did nothing; a tap on the tile put the block on the bar; the I key opened Blocks).
//
// Starts its OWN Vite dev server on --port (default 5201, --strictPort; it never reuses or kills a server it did not start) with
// VITE_MINICRAFT_API_URL pointed at a dead local port, and drives a headless Chromium (--mute-audio). Screenshots go to smoke-out/<timestamp>/.
// Exit 0 = every check passed, 1 = a check failed, 2 = the page tried to reach a non-localhost host.
// SAFETY: the save API is blocked twice (every request to the dead API port aborts, and any host other than localhost aborts the whole run).
import { chromium, type BrowserContext, type Page } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { buildNormalAtlas } from './lib/atlas';

function arg(name: string, def: string) {
	const i = process.argv.indexOf(name);
	return i >= 0 ? process.argv[i + 1] : def;
}
const PORT = Number(arg('--port', '5201'));
const DEAD_API = 'http://127.0.0.1:9099';
const SEED = 3;
const OUT = `smoke-out/${Date.now()}`;
const MARGIN = 8;
const SIZES = [{ w: 1280, h: 720 }, { w: 1024, h: 600 }];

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
		console.error(`earn-discover-smoke: ABORT — the page tried to reach ${url.href} (only localhost is allowed)`);
		void route.abort();
		stopDev?.();
		process.exit(2);
	});
}

type Mc = { player: { inventory: Record<string, number>; quests?: { done: string[]; pinned?: string | null } }; syncHotbar(): void; mustMine: boolean | string };
const mc = <T>(page: Page, fn: (m: Mc) => T) => page.evaluate(`(${fn.toString()})(window.__mc)`) as Promise<T>;
const give = (page: Page, add: Record<string, number>) => page.evaluate((a) => {
	const m = (window as unknown as { __mc: Mc }).__mc;
	m.player.inventory = { ...m.player.inventory, ...a };
	m.syncHotbar();
}, add);

type Box = { top: number; left: number; bottom: number; right: number };
const boxOf = (page: Page, sel: string) => page.evaluate((s) => {
	const e = document.querySelector(s);
	if (!e) return null;
	const r = e.getBoundingClientRect();
	return { top: r.top, left: r.left, bottom: r.bottom, right: r.right };
}, sel) as Promise<Box | null>;
const overlap = (a: Box, b: Box) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;

/** The player's hands: every real action goes through here and is counted. */
class Hands {
	n = 0;
	constructor(readonly page: Page) {}
	async press(key: string) { this.n++; await this.page.keyboard.press(key); await this.page.waitForTimeout(120); }
	async click(sel: string) { this.n++; await this.page.click(sel, { timeout: 8000 }); await this.page.waitForTimeout(120); }
	async clickLocator(l: ReturnType<Page['locator']>) { this.n++; await l.click({ timeout: 8000 }); await this.page.waitForTimeout(120); }
	async type(sel: string, text: string) { this.n++; await this.page.locator(sel).first().click({ timeout: 8000 }); await this.page.keyboard.type(text); await this.page.waitForTimeout(150); }
	async wheel() { this.n++; await this.page.locator('.craft-grid').hover(); await this.page.mouse.wheel(0, 300); await this.page.waitForTimeout(120); }
}

const tableCard = (page: Page) => page.locator('.craft-card', { has: page.locator('.craft-title', { hasText: 'Crafting Table' }) });
const invOpen = (page: Page) => page.locator('#inventory-root:not(.hidden)').count().then((c) => c === 1);
const activeTab = (page: Page) => page.evaluate(() => (document.querySelector('.inventory-tab.active') as HTMLElement | null)?.dataset.tab ?? '');

/** Is the card with this title fully inside the visible part of the Craft grid (no scroll needed)? */
async function cardOnScreen(page: Page, title: string): Promise<boolean> {
	return page.evaluate((t) => {
		const grid = document.querySelector('.craft-grid') as HTMLElement | null;
		const card = [...document.querySelectorAll('.craft-card')].find((c) => c.querySelector('.craft-title')?.textContent?.startsWith(t));
		if (!grid || !card || grid.closest('.hidden')) return false;
		const g = grid.getBoundingClientRect();
		const r = card.getBoundingClientRect();
		return r.width > 0 && r.top >= g.top - 0.5 && r.bottom <= g.bottom + 0.5 && r.left >= g.left - 0.5 && r.right <= g.right + 0.5;
	}, title);
}
const tableOnScreen = (page: Page) => cardOnScreen(page, 'Crafting Table');

/** The last step of every path: press the button of the Crafting Table card, and check the table is in the bag. */
async function craftTable(h: Hands, tag: string) {
	const page = h.page;
	if (!(await tableOnScreen(page))) { for (let i = 0; i < 6 && !(await tableOnScreen(page)); i++) await h.wheel(); }
	check(await tableOnScreen(page), `${tag}: the Crafting Table card is on the screen`);
	await h.clickLocator(tableCard(page).locator('.craft-button:not(.craft-max)').first());
	const have = await mc(page, (m) => m.player.inventory.crafting_table ?? 0);
	check(have >= 1, `${tag}: the Crafting Table is in the bag (${have})`);
}

async function newWorldOnce(page: Page, first: boolean) {
	if (!first) await page.goto(`http://localhost:${PORT}/`);
	await page.waitForSelector('#home-single', { timeout: 30_000 });
	await page.click('#home-single');
	await page.click('#single-new');
	await page.fill('#w-seed', String(SEED));
	await page.check('#w-must-mine');
	await page.click('#w-create');
	await page.click('#single-play');
	await page.waitForFunction(() => (window as unknown as { __mc?: { loop?: unknown } }).__mc?.loop !== undefined, null, { timeout: 60_000 });
	await page.waitForFunction(() => {
		const m = (window as unknown as { __mc: { loop: { stats: { streamQueue: number; mounted: number } } } }).__mc;
		return m.loop.stats.streamQueue === 0 && m.loop.stats.mounted >= 81;
	}, null, { timeout: 60_000 });
	await page.waitForTimeout(300);
}

/** A cold start of the dev server can hang a page load (the dependency cache is shared with other dev servers): the world is tried up to 3 times, on a fresh page load each time. */
async function newWorld(page: Page) {
	for (let attempt = 0; ; attempt++) {
		try { await newWorldOnce(page, attempt === 0); return; }
		catch (e) {
			if (attempt >= 2) throw e;
			console.log(`note: the world did not load (${(e as Error).message.split('\n')[0]}); trying again`);
		}
	}
}

const report: Array<{ path: string; actions: number | string; note: string }> = [];

/** One path in a NEW world (its own context: its own localStorage). A failure inside is a failed check, and the next path still runs. */
async function path(browser: Awaited<ReturnType<typeof chromium.launch>>, name: string, budget: number, run: (page: Page, h: Hands) => Promise<string>) {
	console.log(`=== ${name}`);
	const ctx: BrowserContext = await browser.newContext({ viewport: { width: SIZES[0].w, height: SIZES[0].h } });
	const page = await ctx.newPage();
	let h: Hands | null = null;
	try {
		await guard(page);
		page.on('pageerror', (e) => { console.error(`pageerror: ${e.message}`); check(false, `${name}: no page error (${e.message})`); });
		page.setDefaultTimeout(45_000);
		await page.addInitScript('window.__name = (f) => f;');
		await page.goto(`http://localhost:${PORT}/`);
		await newWorld(page);
		page.setDefaultTimeout(8000); // after the world is up, a missing button is a failed path, not a 45 s wait
		check(await mc(page, (m) => m.mustMine === 'earn'), `${name}: a new must-mine world is an earn world`);
		h = new Hands(page);
		const note = await run(page, h);
		const have = await mc(page, (m) => m.player.inventory.crafting_table ?? 0);
		check(h.n <= budget, `${name}: ${h.n} actions, at most ${budget}`);
		report.push({ path: name, actions: h.n, note: `${note}${have >= 1 ? '' : ' (NO TABLE)'}` });
	} catch (e) {
		const msg = (e as Error).message.split('\n')[0];
		console.log((e as Error).message.split('\n').slice(1, 12).join('\n')); // the call log of the failed action
		check(false, `${name}: the path ended without a table (${msg})`);
		report.push({ path: name, actions: h?.n ?? 0, note: `FAILED: ${msg}` });
		await page.screenshot({ path: `${OUT}/${name.slice(0, 3).replace(/\W/g, '')}-failed.png` }).catch(() => undefined);
	} finally {
		await ctx.close();
	}
}

/** After pressing I: make sure the Craft panel is the one on screen. */
async function openCraft(h: Hands) {
	await h.press('KeyI');
	check(await invOpen(h.page), 'the I key opens the screen');
	if ((await activeTab(h.page)) !== 'craft') await h.click('.inventory-tab[data-tab="craft"]');
}

const visibleCraftTabs = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.craft-tab')]
	.filter((b) => (b as HTMLElement).style.display !== 'none').map((b) => (b as HTMLElement).dataset.craftTab ?? ''));

async function main(browser: Awaited<ReturnType<typeof chromium.launch>>) {
	// (a) the Craft tabs, from the first one, until the card is on the screen.
	await path(browser, 'a-craft-tabs', 3, async (page, h) => {
		await give(page, { oak_planks: 8 });
		await openCraft(h);
		const tabs = await visibleCraftTabs(page);
		let looked = 0;
		for (const tab of tabs) {
			if (await tableOnScreen(page)) break;
			if (looked > 0 || (await page.evaluate(() => document.querySelector('.craft-tab.active')?.getAttribute('data-craft-tab')) !== tab)) await h.click(`.craft-tab[data-craft-tab="${tab}"]`);
			looked++;
		}
		await page.screenshot({ path: `${OUT}/a-found.png` });
		await craftTable(h, 'a');
		return `${looked} more tab(s) opened after the first of ${tabs.length}`;
	});

	// (b) the search box of the Craft panel.
	await path(browser, 'b-craft-search', 4, async (page, h) => {
		await give(page, { oak_planks: 8 });
		await openCraft(h);
		await h.type('.craft-search', 'table');
		await page.screenshot({ path: `${OUT}/b-search-table.png` });
		await craftTable(h, 'b');
		return 'typed "table"';
	});

	// (c) the Quests board: a tap on "A Workbench".
	await path(browser, 'c-quest-board', 5, async (page, h) => {
		await give(page, { oak_planks: 8 });
		await h.press('KeyI');
		await h.click('.inventory-tab[data-tab="quests"]');
		await page.screenshot({ path: `${OUT}/c-board.png` });
		await h.clickLocator(page.locator('#quest-board .qb-step', { hasText: 'A Workbench' }).first());
		check((await activeTab(page)) === 'craft', 'c: the tap opens the Craft tab');
		await page.screenshot({ path: `${OUT}/c-after-tap.png` });
		await craftTable(h, 'c');
		return 'tapped "A Workbench"';
	});

	// (d) the Blocks tab: the dim Crafting Table tile.
	await path(browser, 'd-blocks-tab', 6, async (page, h) => {
		await give(page, { oak_planks: 8 });
		await h.press('KeyI');
		if ((await activeTab(page)) !== 'blocks') await h.click('.inventory-tab[data-tab="blocks"]');
		await h.type('.inventory-search', 'table');
		await page.screenshot({ path: `${OUT}/d-blocks-search.png` });
		await h.clickLocator(page.locator('.inventory-tile[data-block="crafting_table"]').first());
		check((await activeTab(page)) === 'craft', 'd: the tap on the dim tile opens the Craft tab');
		await page.screenshot({ path: `${OUT}/d-after-tap.png` });
		await craftTable(h, 'd');
		return 'typed "table" in the Blocks search, tapped the tile';
	});

	// (e) the I key after "Make 8 Planks": the screen opens on the card he needs.
	await path(browser, 'e-i-key', 8, async (page, h) => {
		await give(page, { stone: 10 }); // "Dig!" is done: the tracker asks for planks
		await h.press('KeyI');
		check((await activeTab(page)) === 'craft', 'e: the first I opens the Craft tab');
		const planks = page.locator('.craft-card.highlight[data-output="block:oak_planks"]');
		check(await planks.count() === 1, 'e: the first I frames the Oak Planks card');
		await page.screenshot({ path: `${OUT}/e-first-i.png` });
		// A craft ends the framing of the card, so the buttons are found by the card itself.
		const planksButton = page.locator('.craft-card[data-output="block:oak_planks"] .craft-button:not(.craft-max)').first();
		await h.clickLocator(planksButton);
		await h.clickLocator(planksButton);
		const made = await mc(page, (m) => m.player.inventory.oak_planks ?? 0);
		check(made >= 8, `e: two crafts make 8 planks (${made})`);
		await h.press('Escape');
		check(!(await invOpen(page)), 'e: Esc closes the screen');
		const before = h.n;
		await h.press('KeyI');
		check((await activeTab(page)) === 'craft', 'e: the second I opens the Craft tab');
		check(await page.locator('.craft-card.highlight[data-output="block:crafting_table"]').count() === 1, 'e: the second I frames the Crafting Table card');
		await page.screenshot({ path: `${OUT}/e-second-i.png` });
		await craftTable(h, 'e');
		check(h.n - before <= 2, `e: after the planks, two actions are enough: I, then the craft button (${h.n - before})`);
		return `${h.n - before} actions after the planks were done (I, craft)`;
	});

	// (f) a far card: at 1024x600 the Glass card sits below the first row of the Start tab. A tap on "Make 4 Glass" must scroll to it and frame it.
	await path(browser, 'f-far-card', 7, async (page, h) => {
		await page.setViewportSize({ width: SIZES[1].w, height: SIZES[1].h });
		await page.waitForTimeout(300);
		await h.press('KeyI');
		await h.click('.inventory-tab[data-tab="quests"]');
		await h.clickLocator(page.locator('#quest-board .qb-step', { hasText: 'Make 4 Glass' }).first());
		await page.waitForTimeout(300);
		check(await cardOnScreen(page, 'Glass'), 'f: the Glass card is fully on the screen after the tap (scrolled to)');
		check(await page.locator('.craft-card.highlight[data-output="block:glass"]').count() === 1, 'f: the Glass card is framed');
		await page.screenshot({ path: `${OUT}/f-glass-1024x600.png` });
		// The table is not the point of this path: make it so the report is true.
		await give(page, { oak_planks: 8 });
		await h.type('.craft-search', 'table');
		await craftTable(h, 'f');
		return 'tapped "Make 4 Glass" at 1024x600';
	});

	// Layout: the Start tab is the first tab and is open on the first Craft view; no overlap, at two sizes.
	console.log('=== layout');
	const ctx = await browser.newContext({ viewport: { width: SIZES[0].w, height: SIZES[0].h } });
	const page = await ctx.newPage();
	try {
		await guard(page);
		page.setDefaultTimeout(45_000);
		await page.addInitScript('window.__name = (f) => f;');
		await page.goto(`http://localhost:${PORT}/`);
		await newWorld(page);
		const h = new Hands(page);
		// No pin: the I key points at nothing, so the screen shows the DEFAULT Craft tab. (With a pin, the pointing opens Start too and would hide a wrong default.)
		await mc(page, (m) => { m.player.quests = { ...(m.player.quests ?? { done: [] }), pinned: 'none' }; m.syncHotbar(); });
		await openCraft(h);
		for (const s of SIZES) {
			await page.setViewportSize({ width: s.w, height: s.h });
			await page.waitForTimeout(300);
			const tabs = await visibleCraftTabs(page);
			check(tabs[0] === 'earn:start', `layout ${s.w}x${s.h}: the first Craft tab is Start (${tabs.slice(0, 3).join(', ')})`);
			check(await page.locator('.craft-tab.active').getAttribute('data-craft-tab') === 'earn:start', `layout ${s.w}x${s.h}: the Craft screen opens on the Start tab`);
			check(await page.locator('.craft-search').count() === 1, `layout ${s.w}x${s.h}: the search box is there`);
			check(await tableOnScreen(page), `layout ${s.w}x${s.h}: the Crafting Table card is on the first screen of the Start tab`);
			const m = {
				card: await boxOf(page, '.inventory-card'), search: await boxOf(page, '.craft-search'),
				// The search box is an item of the tab strip: it must not overlap any tab BUTTON (the strip box holds it).
				tabs: await page.evaluate(() => {
					const r = [...document.querySelectorAll('.craft-tab')].filter((b) => getComputedStyle(b).display !== 'none').map((b) => b.getBoundingClientRect());
					return { top: Math.min(...r.map((x) => x.top)), left: Math.min(...r.map((x) => x.left)), bottom: Math.max(...r.map((x) => x.bottom)), right: Math.max(...r.map((x) => x.right)) };
				}),
				grid: await boxOf(page, '.craft-grid'), strip: await boxOf(page, '.inventory-strip'),
			};
			const inside = m.card !== null && m.card.top >= MARGIN && m.card.left >= MARGIN && m.card.bottom <= s.h - MARGIN && m.card.right <= s.w - MARGIN;
			check(inside, `layout ${s.w}x${s.h}: the I card is inside the viewport with ${MARGIN} px of margin`);
			// The search box sits in the tab strip (on the free part of its last row): no tab BUTTON may overlap it.
			const hit = await page.evaluate(() => {
				const box = document.querySelector('.craft-search')?.getBoundingClientRect();
				if (!box) return -1;
				return [...document.querySelectorAll('.craft-tab')].filter((b) => getComputedStyle(b).display !== 'none').filter((b) => {
					const r = b.getBoundingClientRect();
					return Math.min(r.right, box.right) - Math.max(r.left, box.left) > 0.5 && Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top) > 0.5;
				}).length;
			});
			check(hit === 0, `layout ${s.w}x${s.h}: no tab button overlaps the search box (${hit})`);
			const parts: Array<[string, Box | null]> = [['tabs', m.tabs], ['grid', m.grid], ['strip', m.strip]];
			check(m.search !== null && m.grid !== null && m.search.bottom <= m.grid.top + 0.5, `layout ${s.w}x${s.h}: the search box is above the grid`);
			for (let i = 0; i < parts.length; i++) {
				for (let j = i + 1; j < parts.length; j++) {
					const a = parts[i][1], b = parts[j][1];
					if (a !== null && b !== null) check(!overlap(a, b), `layout ${s.w}x${s.h}: ${parts[i][0]} and ${parts[j][0]} do not overlap`);
				}
			}
			check(m.grid !== null && m.strip !== null && m.grid.bottom <= m.strip.top + 0.5, `layout ${s.w}x${s.h}: the grid ends above the hotbar strip`);
			const noPageScroll = await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight && document.documentElement.scrollWidth <= window.innerWidth);
			check(noPageScroll, `layout ${s.w}x${s.h}: the page does not scroll`);
			await page.screenshot({ path: `${OUT}/layout-${s.w}x${s.h}.png` });
		}
		// A search with no match shows one short line, and Esc clears the text before it closes the screen.
		if (await page.locator('.craft-search').count() === 1) {
			await h.type('.craft-search', 'zzzzqq');
			check((await page.locator('.craft-empty').count()) === 1 && (await page.locator('.craft-empty').innerText()) === 'Nothing found.', 'layout: no match shows "Nothing found."');
			await page.screenshot({ path: `${OUT}/layout-nothing-found.png` });
			await h.press('Escape');
			check((await page.locator('.craft-search').inputValue()) === '' && await invOpen(page), 'layout: Esc clears the text and keeps the screen open');
			await h.press('Escape');
			check(!(await invOpen(page)), 'layout: a second Esc closes the screen');
		}
	} catch (e) {
		check(false, `layout: ${(e as Error).message.split('\n')[0]}`);
	} finally {
		await ctx.close();
	}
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
		await main(browser);
		console.log(`save API requests blocked: ${blockedApiCalls}`);
	} finally {
		await browser.close();
		stopDev?.();
	}
	console.log('--- actions per path (a key press, a click, a typed word or a wheel turn is one action)');
	for (const r of report) console.log(`${r.path.padEnd(16)} ${String(r.actions).padStart(3)}  ${r.note}`);
	console.log(`screenshots: ${OUT}/`);
	if (failures.length) { console.error(`${failures.length} check(s) failed`); process.exit(1); }
	console.log('earn-discover-smoke: PASS');
	process.exit(0);
})().catch((e) => { console.error(e); stopDev?.(); process.exit(1); });
