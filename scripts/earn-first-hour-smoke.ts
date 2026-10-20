// scripts/earn-first-hour-smoke.ts — browser smoke of the first hour of an earn world and of the one-time gift (earn plan 4, Task 6).
//
//   npm run smoke:earn-first-hour [-- --port 5189]
//
// Starts its OWN Vite dev server on --port (default 5189, --strictPort: if the port is busy it stops and says so; it never reuses or
// kills a server it did not start) with VITE_MINICRAFT_API_URL pointed at a dead local port, and drives a headless Chromium
// (--mute-audio). The earn flag is ON (EARN_ALL = true): a must-mine world is an earn world with no override. Only the gift scenario needs a world
// under the OLD rule: there `localStorage['minicraft:earn'] = '0'` (dev build only) forces the rule off while the world is made.
//
// Scenario A, a NEW earn world: the kit (16 oak logs, 2 coal ore), the three free research cards, the start bar (five blocks, four empty
// slots), the tracker ("Dig!", 0 / 10) and where it sits (no overlap with the hotbar, the toasts, the HUD pickaxe, the world name) at two sizes.
// Then the nine first-hour quests are driven step by step with the dev hook: the tracker advances, the toast shows, `quests.done` grows in
// order, the Stone chain is pinned after "Make 4 Glass". A tap on the tracker opens the right card. The Quests tab lists the chains and fits
// at both sizes. A pin, the done list and the hidden tracker survive a reload. A learned pinned card leaves the tracker.
// Scenario B, the gift: a must-mine world made with the override '0' (the old rule), blocks placed by script, saved, reloaded with the
// override removed (the flag alone makes it an earn world). `player.earn` is {v:1}, the placed blocks are in the bag with min(16, found), and a block he used up (stone at 0) stays 0.
// Scenario C: the same, with the quest blocks in the world: the gift completes the nine quests at once and the toast says so once.
// Scenario D: an UNLIMITED world (not must-mine) is NOT an earn world: no tracker, no Quests tab and no kit.
//
// Screenshots go to smoke-out/<timestamp>/. Exit 0 = every check passed, 1 = a check failed, 2 = the page tried to reach a non-localhost host.
// SAFETY: the save API is blocked twice — every request to the dead API port is aborted, and every request to any host other than
// localhost/127.0.0.1 aborts the whole run. The kid's worlds live at noah.leap-forward.ca and in gs://minicraft-worlds: never point this there.
import { chromium, type BrowserContext, type Page } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { BLOCK_BY_NAME } from '../src/data/blocks.data';
import { EARN_ROOT_IDS } from '../src/data/earn/earn-research';
import { START_BAR_NAMES } from '../src/game/earn-birth';
import { QUESTS } from '../src/game/quests';
import { buildNormalAtlas } from './lib/atlas';

function arg(name: string, def: string) {
	const i = process.argv.indexOf(name);
	return i >= 0 ? process.argv[i + 1] : def;
}
const PORT = Number(arg('--port', '5189'));
const DEAD_API = 'http://127.0.0.1:9099';
const SEED = 3;
const OUT = `smoke-out/${Date.now()}`;
const MARGIN = 8;
const SIZES = [{ w: 1280, h: 720 }, { w: 1024, h: 600 }];
const START = QUESTS.filter((q) => q.group === 'start');
const labelOf = (id: string) => QUESTS.find((q) => q.id === id)!.label;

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
		console.error(`earn-first-hour-smoke: ABORT — the page tried to reach ${url.href} (only localhost is allowed)`);
		void route.abort();
		stopDev?.();
		process.exit(2);
	});
}

type Mc = {
	player: {
		hotbar: number[]; selected: number; inventory: Record<string, number>; tools: { owned: number[]; equipped: number };
		research: Set<string>; earn?: { v: number }; quests?: { done: string[]; pinned?: string | null }; position: number[];
	};
	world: { setBlock(x: number, y: number, z: number, id: number): void };
	loop: { markChunkDirtyAround(x: number, z: number): void };
	mustMine: boolean | string;
	syncHotbar(): void;
	saveNow(): Promise<void>;
};
type Box = { top: number; left: number; bottom: number; right: number; width: number; height: number };
const round = (n: number) => Math.round(n * 10) / 10;
const mc = <T>(page: Page, fn: (m: Mc) => T) => page.evaluate(`(${fn.toString()})(window.__mc)`) as Promise<T>;

const boxOf = (page: Page, sel: string) => page.evaluate((s) => {
	const e = document.querySelector(s);
	if (!e) return null;
	const r = e.getBoundingClientRect();
	return { top: r.top, left: r.left, bottom: r.bottom, right: r.right, width: r.width, height: r.height };
}, sel) as Promise<Box | null>;

const overlap = (a: Box, b: Box) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;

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
async function enterWorld(page: Page) {
	await page.waitForFunction(() => (window as unknown as { __mc?: unknown }).__mc !== undefined, null, { timeout: 60_000 });
	await page.waitForFunction(() => {
		const m = (window as unknown as { __mc: { loop: { stats: { streamQueue: number; mounted: number } } } }).__mc;
		return m.loop.stats.streamQueue === 0 && m.loop.stats.mounted >= 81;
	}, null, { timeout: 60_000 });
}
/** Saves, reloads the page, and plays the same world again. */
async function reloadWorld(page: Page) {
	await mc(page, (m) => m.saveNow());
	await page.reload();
	await page.waitForSelector('#home-single', { timeout: 60_000 }); // a cold start can take longer than the default 30 s
	await page.click('#home-single');
	await page.waitForSelector('#single-worlds .world-row.selected');
	await page.click('#single-play');
	await enterWorld(page);
}

const toastTexts = (page: Page) => page.evaluate(() => [...document.querySelectorAll('#mp-toasts .mp-toast-text')].map((e) => e.textContent ?? ''));
const tracker = (page: Page) => page.evaluate(() => {
	const root = document.getElementById('quest-tracker');
	if (!root) return null;
	return {
		display: getComputedStyle(root).display,
		label: root.querySelector('.qt-label')?.textContent ?? '',
		rows: [...root.querySelectorAll('.qt-row')].map((r) => `${r.querySelector('.qt-row-name')?.textContent} ${r.querySelector('.qt-row-count')?.textContent}`),
	};
});
const give = (page: Page, add: Record<string, number>, tools?: number[]) => page.evaluate(([a, t]) => {
	const m = (window as unknown as { __mc: Mc }).__mc;
	m.player.inventory = { ...m.player.inventory, ...(a as Record<string, number>) };
	if (t) m.player.tools = { owned: t as number[], equipped: Math.max(...(t as number[])) };
	m.syncHotbar();
}, [add, tools] as const);
const done = (page: Page) => mc(page, (m) => m.player.quests?.done ?? []);

/** Overlap of the tracker with every other piece of the HUD that is on screen. */
async function trackerClear(page: Page, tag: string) {
	const t = await boxOf(page, '#quest-tracker');
	if (t === null || t.width === 0) { check(false, `${tag}: the tracker is on screen`); return; }
	const vp = page.viewportSize()!;
	check(t.left >= MARGIN && t.top >= 0 && t.right <= vp.width && t.bottom <= vp.height, `${tag}: the tracker is inside the viewport (${round(t.left)},${round(t.top)} to ${round(t.right)},${round(t.bottom)} of ${vp.width}x${vp.height})`);
	for (const sel of ['#hud-hotbar', '#hud-pickaxe', '#mp-toasts .mp-toast', '#world-name', '#mod-hud', '#mod-hud-big', '#hud-crosshair', '#save-status', '#minimap', '#player-list']) {
		const b = await boxOf(page, sel);
		if (b === null || b.width === 0) continue;
		check(!overlap(t, b), `${tag}: the tracker does not overlap ${sel} (tracker ${round(t.top)}..${round(t.bottom)}, ${sel} ${round(b.top)}..${round(b.bottom)})`);
	}
	const fit = await page.evaluate(() => {
		const root = document.getElementById('quest-tracker')!;
		return [...root.querySelectorAll('.qt-label, .qt-line, .qt-row-name, .qt-row-count')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'hidden').length;
	});
	check(fit === 0, `${tag}: no tracker text spills out of the tracker`);
}

/** The Quests tab at one size: inside the viewport, the strip below it, a scroll box, no page scroll. */
async function boardChecks(page: Page, w: number, h: number, tag: string, shot: string) {
	await page.click('.inventory-tab[data-tab="quests"]');
	await page.waitForSelector('#quest-board .qb-count');
	const m = await page.evaluate(() => {
		const rect = (e: Element) => { const r = e.getBoundingClientRect(); return { top: r.top, left: r.left, bottom: r.bottom, right: r.right }; };
		const board = document.getElementById('quest-board') as HTMLElement;
		const card = document.querySelector('.inventory-card') as HTMLElement;
		const strip = document.querySelector('.inventory-strip') as HTMLElement;
		const items = [...board.querySelectorAll('.qb-step, .qb-card')];
		const b = rect(board);
		return {
			board: b, card: rect(card), strip: rect(strip), scrollable: board.scrollHeight > board.clientHeight + 1, overflow: getComputedStyle(board).overflowY,
			sh: board.scrollHeight, ch: board.clientHeight,
			wide: items.filter((e) => { const r = e.getBoundingClientRect(); return r.right > b.right + 0.5 || r.left < b.left - 0.5; }).length,
			clipped: [...board.querySelectorAll('.qb-label, .qb-line')].filter((e) => e.scrollWidth > e.clientWidth + 1).length,
			pageScroll: document.documentElement.scrollHeight > window.innerHeight || document.documentElement.scrollWidth > window.innerWidth,
			steps: board.querySelectorAll('.qb-step').length, cards: board.querySelectorAll('.qb-card').length,
		};
	});
	check(m.card.top >= MARGIN && m.card.left >= MARGIN && m.card.bottom <= h - MARGIN && m.card.right <= w - MARGIN, `${tag} board: the I card is inside the viewport with ${MARGIN} px of margin`);
	check(m.board.top >= m.card.top && m.board.bottom <= m.strip.top + 0.5, `${tag} board: the board is inside the card and above the hotbar strip (board ${round(m.board.top)}..${round(m.board.bottom)}, strip ${round(m.strip.top)}..${round(m.strip.bottom)})`);
	check(m.strip.bottom <= h && !m.pageScroll, `${tag} board: the strip is inside the viewport and the page does not scroll`);
	check(!m.scrollable || m.overflow === 'auto' || m.overflow === 'scroll', `${tag} board: ${m.scrollable ? `scrolls (${m.sh} > ${m.ch})` : `fits (${m.sh} <= ${m.ch})`}, overflow-y ${m.overflow}`);
	check(m.wide === 0 && m.clipped === 0, `${tag} board: no item is wider than the board and no label is clipped (wide ${m.wide}, clipped ${m.clipped})`);
	await page.screenshot({ path: `${OUT}/${shot}.png` });
	return m;
}

async function scenarioA(ctx: BrowserContext) {
	console.log('=== A: a new earn world');
	const page = await ctx.newPage();
	await guard(page);
	page.on('pageerror', (e) => { console.error(`pageerror: ${e.message}`); check(false, `no page error (${e.message})`); });
	page.setDefaultTimeout(45_000); // the menu of a fresh page can take a while when the machine is busy
	await page.addInitScript('window.__name = (f) => f;');
	await page.goto(`http://localhost:${PORT}/`);
	await page.setViewportSize({ width: SIZES[0].w, height: SIZES[0].h });
	await newWorld(page, true);

	check(await mc(page, (m) => m.mustMine === 'earn'), 'A: a new must-mine world is an earn world (no override)');
	const inv = await mc(page, (m) => m.player.inventory);
	check(inv.oak_log === 16 && inv.coal_ore === 2, `A: the bag holds 16 oak logs and 2 coal ore (${JSON.stringify(inv)})`);
	const research = await mc(page, (m) => [...m.player.research]);
	check(EARN_ROOT_IDS.length === 3 && EARN_ROOT_IDS.every((r) => research.includes(r)), `A: the three free research cards are learned (${EARN_ROOT_IDS.join(', ')})`);
	const hotbar = await mc(page, (m) => m.player.hotbar);
	const want = START_BAR_NAMES.map((n) => BLOCK_BY_NAME[n].id);
	// The solo treasure grant (kingdoms) puts the treasure block on the first empty slot after the birth: five start blocks, the treasure block, three empty slots.
	const treasure = BLOCK_BY_NAME.treasure_block.id;
	check(JSON.stringify(hotbar.slice(0, 5)) === JSON.stringify(want) && hotbar.length === 9, `A: the bar starts with the five start blocks (${hotbar.join(',')})`);
	check(hotbar[5] === treasure && hotbar.slice(6).every((b) => b === 0), `A: then the treasure block (kingdoms grant) and three empty slots (${hotbar.slice(5).join(',')})`);
	check(hotbar.filter((b) => b === 0).length >= 3, 'A: at least three slots are free for mined blocks');
	const badge = (i: number) => page.locator('#hud-hotbar .hotbar-slot').nth(i).innerText().then((t) => t.trim());
	check(await badge(4) === '16', `A: the oak log slot of the bar shows the kit count (badge "${await badge(4)}")`);
	check(await page.locator('#hud-hotbar .hotbar-slot.grey').count() >= 1, 'A: a start block with no count is greyed on the bar');
	check(await mc(page, (m) => m.player.earn?.v === 1), 'A: player.earn is {v:1}');
	check(await done(page).then((d) => d.length === 0), 'A: no quest is done at birth');

	const t0 = await tracker(page);
	check(t0 !== null && t0.display !== 'none' && t0.label === 'Dig!', `A: the tracker shows "Dig!" (${JSON.stringify(t0)})`);
	check(t0 !== null && t0.rows.length === 1 && /0 \/ 10$/.test(t0.rows[0]), `A: the tracker row reads 0 / 10 (${t0?.rows.join('; ')})`);
	check(await page.locator('.inventory-tab[data-tab="quests"]').evaluate((e) => (e as HTMLElement).style.display !== 'none'), 'A: the Quests tab button is on');
	await page.waitForTimeout(400);
	await page.screenshot({ path: `${OUT}/A-1280x720-start.png` });
	await trackerClear(page, 'A 1280x720 start');

	// A tap on "Dig!" (a block that is mined, no recipe): the I screen opens on the Craft tab, on the Start tab (no card is framed).
	await page.click('#quest-tracker .qt-head');
	check(await page.locator('#inventory-root:not(.hidden)').count() === 1, 'A: a tap on the tracker opens the I screen');
	check(await mc(page, () => (document.querySelector('.inventory-tab.active') as HTMLElement).dataset.tab === 'craft'), 'A: for "Dig!" (no recipe) the I screen opens on the Craft tab');
	check(await page.locator('.craft-tab.active[data-craft-tab="earn:start"]').count() === 1 && await page.locator('.craft-card.highlight').count() === 0, 'A: for "Dig!" the Start tab is open and no card is framed');
	await boardChecks(page, 1280, 720, 'A 1280x720 first hour', 'A-1280x720-board-first-hour');
	await page.setViewportSize({ width: 1024, height: 600 });
	await page.waitForTimeout(300);
	await boardChecks(page, 1024, 600, 'A 1024x600 first hour', 'A-1024x600-board-first-hour');
	await page.keyboard.press('Escape');
	await page.waitForTimeout(200);
	await page.screenshot({ path: `${OUT}/A-1024x600-start.png` });
	await trackerClear(page, 'A 1024x600 start');
	await page.setViewportSize({ width: SIZES[0].w, height: SIZES[0].h });
	await page.waitForTimeout(200);

	// The first hour, one step at a time.
	console.log('--- the first hour');
	const steps: Array<{ id: string; apply: () => Promise<void> }> = [
		{ id: 'ob_dig', apply: () => give(page, { stone: 10 }) },
		{ id: 'ob_planks', apply: () => give(page, { oak_planks: 8 }) },
		{ id: 'ob_bench', apply: () => give(page, { crafting_table: 1 }) },
		{ id: 'ob_wood_pick', apply: () => give(page, {}, [0, 1]) },
		{ id: 'ob_cobble', apply: () => give(page, { cobblestone: 16 }) },
		{ id: 'ob_furnace', apply: () => give(page, { furnace: 1 }) },
		{ id: 'ob_bricks', apply: () => give(page, { stone_bricks: 8 }) },
		{ id: 'ob_stone_pick', apply: () => give(page, {}, [0, 1, 2]) },
		{ id: 'ob_glass', apply: () => give(page, { glass: 4 }) },
	];
	// Half way: the row shows the count he has (5 planks of 8) before the quest is done.
	await steps[0].apply();
	await give(page, { oak_planks: 5 });
	const half = await tracker(page);
	check(half !== null && half.label === 'Make 8 Planks' && /5 \/ 8$/.test(half.rows[0] ?? ''), `A: with 5 planks the tracker reads 5 / 8 (${JSON.stringify(half)})`);
	await give(page, { oak_planks: 0 });
	// A tap on a quest with a recipe opens the Craft card of the block.
	await page.click('#quest-tracker .qt-head');
	check(await mc(page, () => (document.querySelector('.inventory-tab.active') as HTMLElement).dataset.tab === 'craft'), 'A: a tap on "Make 8 Planks" opens the Craft tab');
	check(await page.locator('.craft-card.highlight[data-output="block:oak_planks"]').count() === 1, 'A: the Oak Planks card is framed');
	await page.screenshot({ path: `${OUT}/A-tap-make-planks.png` });
	await page.keyboard.press('Escape');

	let n = 0;
	for (let i = 1; i < steps.length; i++) {
		await steps[i].apply();
		n = i + 1;
		const d = await done(page);
		const orderOk = JSON.stringify(d) === JSON.stringify(START.slice(0, n).map((q) => q.id));
		check(orderOk, `A: after "${labelOf(steps[i].id)}" the done list is the first ${n} steps in order (${d.length})`);
		const toast = await toastTexts(page);
		const last = labelOf(steps[i].id);
		check(toast.some((t) => t === `Quest done: ${last}${last.endsWith('!') ? '' : '!'}`), `A: the toast says "Quest done: ${last}" (${toast.join(' | ')})`);
		const t = await tracker(page);
		const next = i + 1 < START.length ? START[i + 1].label : 'Learn Shiny Stone';
		check(t !== null && t.label === next, `A: the tracker moved on to "${next}" (${t?.label})`);
		if (i === 3) await page.screenshot({ path: `${OUT}/A-step-wood-pickaxe.png` });
	}
	const all = await done(page);
	check(JSON.stringify(all) === JSON.stringify(START.map((q) => q.id)), 'A: all nine first-hour quests are done, in order');
	const afterHour = await tracker(page);
	check(afterHour !== null && afterHour.label === 'Learn Shiny Stone' && afterHour.rows.length === 4, `A: after "Make 4 Glass" the Stone chain is pinned, with the 4 cost rows of its card (${JSON.stringify(afterHour)})`);
	await page.screenshot({ path: `${OUT}/A-1280x720-stone-chain.png` });
	await trackerClear(page, 'A 1280x720 stone chain');

	// The Stone chain tap opens the Research card.
	await page.click('#quest-tracker .qt-head');
	check(await mc(page, () => (document.querySelector('.inventory-tab.active') as HTMLElement).dataset.tab === 'research'), 'A: a tap on "Learn Shiny Stone" opens the Research tab');
	check(await page.locator('.rt-card.selected').getAttribute('data-card') === 'stone_polish', 'A: the Shiny Stone card is selected');
	await page.screenshot({ path: `${OUT}/A-tap-learn-shiny-stone.png` });
	await page.keyboard.press('Escape');

	// The board after the first hour: 3 chains and the long goal; the pin outline.
	await page.keyboard.press('KeyI');
	const board = await boardChecks(page, 1280, 720, 'A 1280x720 chains', 'A-1280x720-board-chains');
	const cards = await page.locator('#quest-board .qb-card').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.quest));
	check(JSON.stringify(cards) === JSON.stringify(['stone_stone_polish_learn', 'wood_wood_graft_learn', 'work_work_books_learn', 'big_house']), `A: the board lists the 3 chains and the long goal (${cards.join(', ')})`);
	check(board.steps === 0, 'A: the first-hour list is gone once all nine are done');
	check(await page.locator('#quest-board .qb-card.pinned').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.quest)).then((x) => JSON.stringify(x) === JSON.stringify(['stone_stone_polish_learn'])), 'A: the pinned item has the outline (the Stone chain)');
	await page.setViewportSize({ width: 1024, height: 600 });
	await page.waitForTimeout(300);
	await boardChecks(page, 1024, 600, 'A 1024x600 chains', 'A-1024x600-board-chains');

	// Pin another quest from the board: the tracker follows it. Pin it, close.
	await page.click('#quest-board .qb-card[data-quest="wood_wood_graft_learn"] .qb-pin');
	check(await mc(page, (m) => m.player.quests?.pinned === 'quest:wood_wood_graft_learn'), 'A: the Pin button writes quests.pinned');
	check((await tracker(page))?.label === 'Learn New Trees', 'A: the tracker follows the new pin');
	check(await page.locator('#quest-board .qb-card.pinned').count() === 1 && await page.locator('#quest-board .qb-card.pinned .qb-pin').innerText() === 'Unpin', 'A: the pinned card shows Unpin');
	await page.keyboard.press('Escape');
	await page.setViewportSize({ width: SIZES[0].w, height: SIZES[0].h });

	// A reload keeps the done list and the pin.
	await reloadWorld(page);
	const dAfter = await done(page);
	check(JSON.stringify(dAfter) === JSON.stringify(START.map((q) => q.id)), `A: after a reload the done list is the same nine (${dAfter.length})`);
	check(await mc(page, (m) => m.player.quests?.pinned === 'quest:wood_wood_graft_learn'), 'A: after a reload the pin is the same');
	check((await tracker(page))?.label === 'Learn New Trees', 'A: after a reload the tracker shows the pinned quest');
	check(await mc(page, (m) => m.player.inventory.oak_log === 16 && m.player.earn?.v === 1), 'A: after a reload the kit is not given again (oak_log 16) and earn is {v:1}');
	// Spend the blocks: a done quest stays done (latched).
	await give(page, { stone: 0, glass: 0, stone_bricks: 0 });
	check(JSON.stringify(await done(page)) === JSON.stringify(START.map((q) => q.id)), 'A: spending the blocks does not undo a done quest');

	// The x button hides the tracker and the choice survives a reload.
	await page.click('#quest-tracker .qt-hide');
	check((await tracker(page))?.display === 'none', 'A: the x button hides the tracker');
	check(await page.locator('#inventory-root:not(.hidden)').count() === 0, 'A: the x button does not open the I screen');
	check(await page.evaluate(() => localStorage.getItem('minicraft:tracker-hidden')) === '1', 'A: the hidden choice is in localStorage');
	await reloadWorld(page);
	check((await tracker(page))?.display === 'none', 'A: after a reload the tracker is still hidden');
	// Pinning from the board shows it again.
	await page.keyboard.press('KeyI');
	await page.click('.inventory-tab[data-tab="quests"]');
	await page.click('#quest-board .qb-card[data-quest="work_work_books_learn"] .qb-pin');
	await page.keyboard.press('Escape');
	const back = await tracker(page);
	check(back !== null && back.display !== 'none' && back.label === 'Learn Library', `A: pinning from the board shows the tracker again (${JSON.stringify(back)})`);
	check(await page.evaluate(() => localStorage.getItem('minicraft:tracker-hidden')) === '0', 'A: the hidden choice is cleared in localStorage');
	await page.screenshot({ path: `${OUT}/A-1280x720-pinned-library.png` });

	// A pinned card he has learned leaves the tracker (gate note 2): pin Shiny Stone from the tree, learn it.
	await give(page, { crafting_table: 1, granite: 6, diorite: 6, andesite: 6 });
	await page.keyboard.press('KeyI');
	await page.click('.inventory-tab[data-tab="research"]');
	await page.click('.rt-branch[data-branch="stone"]');
	await page.click('.rt-card[data-card="stone_polish"]');
	await page.click('.rt-pin');
	check(await mc(page, (m) => m.player.quests?.pinned === 'card:stone_polish'), 'A: the tree Pin button writes quests.pinned = card:stone_polish');
	check((await tracker(page))?.label === 'Shiny Stone', `A: the tracker shows the pinned card (${(await tracker(page))?.label})`);
	await page.screenshot({ path: `${OUT}/A-pinned-card.png` });
	await page.click('.rt-learn');
	check(await mc(page, (m) => m.player.research.has('stone_polish')), 'A: Shiny Stone is learned');
	const gone = await tracker(page);
	check(gone !== null && !gone.label.startsWith('Shiny Stone') && gone.display !== 'none', `A: a learned pinned card leaves the tracker; the next item shows ("${gone?.label}")`);
	check(await mc(page, (m) => m.player.quests?.done.includes('stone_stone_polish_learn') === true), 'A: the learn quest of the card is done');
	await page.keyboard.press('Escape');
	await page.close();
}

type GiftSetup = { quests: boolean };
/** A must-mine world made under the OLD rule (override '0'), blocks placed by script, saved; then the page reloads with the override removed (the flag is on). */
async function giftScenario(ctx: BrowserContext, tag: string, setup: GiftSetup) {
	console.log(`=== ${tag}`);
	const page = await ctx.newPage();
	await guard(page);
	page.on('pageerror', (e) => { console.error(`pageerror: ${e.message}`); check(false, `${tag}: no page error (${e.message})`); });
	page.setDefaultTimeout(45_000); // the menu of a fresh page can take a while when the machine is busy
	await page.addInitScript('window.__name = (f) => f;');
	// A log of every toast: when it came and when it went (the gift toast shows while the world loads).
	await page.addInitScript(() => {
		const log: Array<{ text: string; added: number; removed: number | null }> = [];
		(window as unknown as { __toastLog: typeof log }).__toastLog = log;
		new MutationObserver((muts) => {
			for (const m of muts) {
				for (const n of m.addedNodes) {
					const t = (n as HTMLElement).querySelector?.('.mp-toast-text')?.textContent;
					if (t) log.push({ text: t, added: Date.now(), removed: null });
				}
				for (const n of m.removedNodes) {
					const t = (n as HTMLElement).querySelector?.('.mp-toast-text')?.textContent;
					const e = log.find((x) => x.text === t && x.removed === null);
					if (e) e.removed = Date.now();
				}
			}
		}).observe(document, { childList: true, subtree: true });
	});
	// The override '0' is set once per tab (sessionStorage marker), so it can be removed before the reload.
	await page.addInitScript(() => {
		if (sessionStorage.getItem('earn-smoke-init') === null) { sessionStorage.setItem('earn-smoke-init', '1'); localStorage.setItem('minicraft:earn', '0'); }
	});
	await page.goto(`http://localhost:${PORT}/`);
	await page.setViewportSize({ width: SIZES[0].w, height: SIZES[0].h });
	check(await page.evaluate(() => localStorage.getItem('minicraft:earn')) === '0', `${tag}: the override is '0' (the old rule) while the old world is made`);
	await newWorld(page, true);
	check(await mc(page, (m) => m.mustMine === true), `${tag}: the world follows the old must-mine rule (mustMine true, not 'earn')`);
	check(await page.locator('#quest-tracker').count() === 0, `${tag}: the old world has no tracker`);
	const placed = await page.evaluate((o) => {
		const m = (window as unknown as { __mc: Mc }).__mc;
		const [px, py, pz] = [Math.floor(m.player.position[0]), Math.floor(m.player.position[1]), Math.floor(m.player.position[2])];
		const BR = o.ids.stone_bricks; const GL = o.ids.glass;
		let i = 0;
		const put = (id: number, n: number) => { for (let k = 0; k < n; k++, i++) { m.world.setBlock(px + 2 + (i % 8), py + 8 + Math.floor(i / 8), pz + 2, id); } };
		put(BR, 3); // few: the gift gives min(16, 3) = 3
		put(GL, 20); // many: the gift gives min(16, 20) = 16
		if (o.quests) {
			put(o.ids.oak_planks, 16); put(o.ids.crafting_table, 1); put(o.ids.cobblestone, 16); put(o.ids.furnace, 1);
			put(BR, 5); // 8 stone bricks in all
		}
		m.loop.markChunkDirtyAround(px, pz);
		if (!o.quests) m.player.inventory = { ...m.player.inventory, stone: 0 }; // a block he used up: the key stays at 0 (scenario C leaves stone to the gift)
		if (o.quests) m.player.tools = { owned: [0, 1, 2], equipped: 2 };
		m.syncHotbar();
		return { hotbar: m.player.hotbar, inv: { ...m.player.inventory } };
	}, { quests: setup.quests, ids: { stone_bricks: BLOCK_BY_NAME.stone_bricks.id, glass: BLOCK_BY_NAME.glass.id, oak_planks: BLOCK_BY_NAME.oak_planks.id, crafting_table: BLOCK_BY_NAME.crafting_table.id, cobblestone: BLOCK_BY_NAME.cobblestone.id, furnace: BLOCK_BY_NAME.furnace.id } });
	console.log(`    old bag before the gift: ${JSON.stringify(placed.inv)}; old bar: ${placed.hotbar.join(',')}`);
	await mc(page, (m) => m.saveNow());
	await page.evaluate(() => localStorage.removeItem('minicraft:earn')); // no override: the flag alone is on for the next load
	await page.reload();
	await page.waitForSelector('#home-single', { timeout: 60_000 }); // a cold start can take longer than the default 30 s
	await page.click('#home-single');
	await page.waitForSelector('#single-worlds .world-row.selected');
	await page.click('#single-play');
	await enterWorld(page);
	const enteredAt = Date.now();
	const toastsNow = await toastTexts(page);
	const toastLog = await page.evaluate(() => (window as unknown as { __toastLog: Array<{ text: string; added: number; removed: number | null }> }).__toastLog);
	console.log(`    toast log: ${JSON.stringify(toastLog.map((x) => ({ text: x.text, upMs: x.removed === null ? null : x.removed - x.added, goneBeforeWorldReadyMs: x.removed === null ? null : enteredAt - x.removed })))}`);
	await page.screenshot({ path: `${OUT}/${tag.replace(/\W+/g, '-')}-after-gift.png` });

	check(await mc(page, (m) => m.mustMine === 'earn'), `${tag}: after the reload it is an earn world`);
	check(await mc(page, (m) => m.player.earn?.v === 1), `${tag}: player.earn is {v:1} after the gift`);
	const inv = await mc(page, (m) => m.player.inventory);
	check(inv.stone_bricks === (setup.quests ? 8 : 3), `${tag}: stone bricks in the bag = min(16, found) (${inv.stone_bricks}, found ${setup.quests ? 8 : 3})`);
	check(inv.glass === 16, `${tag}: glass in the bag = min(16, found) = 16 (${inv.glass}, found 20)`);
	if (!setup.quests) check(inv.stone === 0, `${tag}: a block he used up (stone) stays 0 (${inv.stone})`);
	else check(inv.stone === 16, `${tag}: a hotbar block with no key gets 16 (stone ${inv.stone})`);
	check(inv.coal_ore === undefined, `${tag}: no start kit for an old world (no coal ore: ${inv.coal_ore})`);
	check(JSON.stringify(Object.keys(inv).filter((k) => k !== 'treasure_block' && !['stone', 'stone_bricks', 'glass', 'oak_planks', 'crafting_table', 'cobblestone', 'furnace'].includes(k)).map((k) => inv[k])) === JSON.stringify(Object.keys(inv).filter((k) => k !== 'treasure_block' && !['stone', 'stone_bricks', 'glass', 'oak_planks', 'crafting_table', 'cobblestone', 'furnace'].includes(k)).map(() => 16)), `${tag}: every other hotbar block of the old bar got 16 (${JSON.stringify(inv)})`);
	const research = await mc(page, (m) => [...m.player.research]);
	check(EARN_ROOT_IDS.every((r) => research.includes(r)), `${tag}: the three free cards are learned`);
	const barNames = await mc(page, (m) => m.player.hotbar);
	check(JSON.stringify(barNames) === JSON.stringify(placed.hotbar), `${tag}: the old bar is kept (${barNames.join(',')})`);
	const t = await tracker(page);
	check(t !== null && t.display !== 'none', `${tag}: the tracker is on (${t?.label})`);
	if (setup.quests) {
		const d = await done(page);
		check(d.length === 9, `${tag}: the gift completed the nine first-hour quests at once (${d.length})`);
		check(JSON.stringify(d) === JSON.stringify(START.map((q) => q.id)), `${tag}: ... in the order of the chain`);
		const questToasts = toastLog.filter((x) => /quest/i.test(x.text));
		check(questToasts.length === 1 && questToasts[0].text === '9 quests done!', `${tag}: one merged toast says "9 quests done!" (${questToasts.map((x) => x.text).join(' | ')})`);
		// Not a check: the toast shows while the world loads, and it may be gone when the world is ready (a finding, reported, not failed).
		console.log(`    NOTE: the gift toast ${toastsNow.includes('9 quests done!') ? 'is still up' : 'had already gone'} when the world was ready`);
		check(t !== null && t.label === 'Learn Shiny Stone', `${tag}: the tracker shows the Stone chain (${t?.label})`);
		await trackerClear(page, `${tag} tracker`);
	} else {
		check(!(await done(page)).includes('ob_dig'), `${tag}: "Dig!" is not done: stone stays at 0`);
		check(t !== null && t.label === 'Dig!', `${tag}: the tracker shows "Dig!" (${t?.label})`);
	}
	// A second load must not run the gift again: a block he spends stays spent.
	await give(page, { glass: 1 });
	await reloadWorld(page);
	check(await mc(page, (m) => m.player.inventory.glass === 1), `${tag}: a second load does not give the blocks again (glass ${await mc(page, (m) => m.player.inventory.glass)})`);
	await page.close();
}

/** An unlimited world is not an earn world: no tracker, no Quests tab, no kit. */
async function notEarn(ctx: BrowserContext) {
	console.log('=== D: an unlimited world is not an earn world');
	const page = await ctx.newPage();
	await guard(page);
	page.setDefaultTimeout(45_000); // the menu of a fresh page can take a while when the machine is busy
	await page.addInitScript('window.__name = (f) => f;');
	await page.goto(`http://localhost:${PORT}/`);
	await newWorld(page, false);
	check(await mc(page, (m) => m.mustMine === false), 'D: an unlimited world is not an earn world (mustMine false)');
	check(await page.locator('#quest-tracker').count() === 0, 'D: there is no tracker element');
	check(await page.locator('.inventory-tab[data-tab="quests"]').evaluate((e) => (e as HTMLElement).style.display === 'none'), 'D: the Quests tab is off');
	check(await mc(page, (m) => m.player.inventory.oak_log === undefined && m.player.earn === undefined && (m.player.quests === undefined)), 'D: no kit, no earn mark, no quests field');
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
		for (const run of [
			(c: BrowserContext) => scenarioA(c),
			(c: BrowserContext) => giftScenario(c, 'B gift', { quests: false }),
			(c: BrowserContext) => giftScenario(c, 'C gift with the quest blocks', { quests: true }),
			(c: BrowserContext) => notEarn(c),
		]) {
			const ctx = await browser.newContext({ viewport: { width: SIZES[0].w, height: SIZES[0].h } });
			try { await run(ctx); } finally { await ctx.close(); }
		}
		console.log(`save API requests blocked: ${blockedApiCalls}`);
	} finally {
		await browser.close();
		stopDev?.();
	}
	console.log(`screenshots: ${OUT}/`);
	if (failures.length) { console.error(`${failures.length} check(s) failed`); process.exit(1); }
	console.log('earn-first-hour-smoke: PASS');
	process.exit(0);
})().catch((e) => { console.error(e); stopDev?.(); process.exit(1); });
