// scripts/craft-layout-smoke.ts — browser smoke of the Craft screen of an earn world (earn plan 2, Task 7).
//
//   npm run smoke:craft-layout [-- --port 5189]
//
// Starts its OWN Vite dev server on --port (default 5189, --strictPort: if the port is busy it stops and says so; it never
// reuses or kills a server it did not start) with VITE_MINICRAFT_API_URL pointed at a dead local port, and drives a headless
// Chromium (--mute-audio). `localStorage['minicraft:earn'] = '1'` (dev build only) makes the new must-mine world an earn world.
// At 1280×720 and at 1024×600 it measures the Craft screen: every tab button in the viewport, no overlap with the hotbar strip,
// the card of the screen in the viewport with 8 px of margin, and, for each of the 11 branch tabs, the first card in view, the
// grid scrollable inside the card, research cards first, no card wider than the grid, and the tab title in the name line.
// Screenshots go to smoke-out/<timestamp>/. Exit 0 = every check passed, 1 = a check failed,
// 2 = the page tried to reach a non-localhost host (aborted before it left the machine).
// SAFETY: the save API is blocked twice — every request to the dead API port is aborted, and every request to any host other
// than localhost/127.0.0.1 aborts the whole run. The kid's worlds live at noah.leap-forward.ca and in gs://minicraft-worlds:
// never point this there.
import { chromium, type Page } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { RECIPES } from '../src/data/recipes.data';
import { CORE_RESEARCH_RECIPES } from '../src/data/research.data';
import { EARN_TAB_DEFS } from '../src/data/earn/branches.data';
import { ACTIVE_PACKS, packRecipes } from '../src/mods/registry';
import { earnCraftSet } from '../src/ui/craft-view';
import { tabRecipes, tabRowCount, visibleCraftTabs, worldCraftTabs } from '../src/ui/craft-model';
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
		// Anything else — the production site, the minicraft-api Cloud Function, a CDN — is aborted and the run stops.
		console.error(`craft-layout-smoke: ABORT — the page tried to reach ${url.href} (only localhost is allowed)`);
		void route.abort();
		stopDev?.();
		process.exit(2);
	});
}

type Mc = {
	player: { hotbar: number[]; inventory: Record<string, number>; tools: { owned: number[]; equipped: number }; research: Set<string> };
	mustMine: boolean | string;
	syncHotbar(): void;
};
type Box = { top: number; left: number; bottom: number; right: number; width: number; height: number };
const round = (n: number) => Math.round(n * 10) / 10;

/** The box of the first element that matches `sel`, or null. */
const boxOf = (page: Page, sel: string) => page.evaluate((s) => {
	const e = document.querySelector(s);
	if (!e) return null;
	const r = e.getBoundingClientRect();
	return { top: r.top, left: r.left, bottom: r.bottom, right: r.right, width: r.width, height: r.height };
}, sel) as Promise<Box | null>;

// However the run ends (Ctrl-C, a pipe closing, an exception), the server it started goes with it.
process.on('exit', () => stopDev?.());
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => process.exit(130));

(async () => {
	mkdirSync(OUT, { recursive: true });
	stopDev = await startDev();
	// Headless: a headed window steals the user's focus (standing rule).
	const browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
	try {
		const page = await browser.newPage({ viewport: SIZES[0] ? { width: SIZES[0].w, height: SIZES[0].h } : undefined });
		await guard(page);
		await page.addInitScript('window.__name = (f) => f;');
		await page.addInitScript(() => localStorage.setItem('minicraft:earn', '1')); // dev build only: the earn rule on
		await page.goto(`http://localhost:${PORT}/`);

		// 1. A new must-mine world (home → Single Player → New World → Create → Play).
		await page.click('#home-single');
		await page.click('#single-new');
		await page.fill('#w-seed', String(SEED));
		await page.check('#w-must-mine');
		await page.click('#w-create');
		await page.click('#single-play');
		await page.waitForFunction(() => (window as unknown as { __mc?: unknown }).__mc !== undefined);
		await page.waitForFunction(() => {
			const m = (window as unknown as { __mc: { loop: { stats: { streamQueue: number; mounted: number } } } }).__mc;
			return m.loop.stats.streamQueue === 0 && m.loop.stats.mounted >= 81;
		}, null, { timeout: 60_000 });
		check(await page.evaluate(() => (window as unknown as { __mc: Mc }).__mc.mustMine === 'earn'), 'the dev override made an earn world');

		// 2. The model's expectations: the earn recipe set and the tab list (the same functions the game calls).
		const earn = earnCraftSet('earn');
		const allRecipes = [...RECIPES, ...CORE_RESEARCH_RECIPES, ...earn.recipes, ...packRecipes(ACTIVE_PACKS)];
		const wantTabs = visibleCraftTabs(allRecipes, worldCraftTabs(ACTIVE_PACKS, earn.tabs)).map((t) => t.id);
		console.log(`expected tabs (${wantTabs.length}): ${wantTabs.join(', ')}`);

		// 3. Seed: the stone pickaxe (Make max shows after it), logs and stone, so the cards are in every state. Then I → Craft.
		await page.evaluate(() => {
			const m = (window as unknown as { __mc: Mc }).__mc;
			m.player.tools = { owned: [0, 1, 2], equipped: 2 };
			m.player.inventory = { ...m.player.inventory, oak_log: 10, stone: 6, crafting_table: 1 };
			m.syncHotbar();
		});
		await page.keyboard.press('KeyI');
		await page.click('.inventory-tab[data-tab="craft"]');

		for (const { w, h } of SIZES) {
			const tag = `${w}x${h}`;
			await page.setViewportSize({ width: w, height: h });
			await page.waitForTimeout(300);
			console.log(`--- ${tag}`);

			// 4. The tab strip.
			const tabs = await page.locator('.craft-tab').evaluateAll((els) => els.filter((e) => getComputedStyle(e).display !== 'none').map((e) => {
				const r = e.getBoundingClientRect();
				return { id: (e as HTMLElement).dataset.craftTab ?? '', top: r.top, left: r.left, bottom: r.bottom, right: r.right };
			}));
			check(tabs.length === wantTabs.length, `${tag}: ${tabs.length} tab buttons are drawn (model: ${wantTabs.length})`);
			check(JSON.stringify(tabs.map((t) => t.id)) === JSON.stringify(wantTabs), `${tag}: the tabs come in the model order`);
			check(tabs.every((t) => t.top >= 0 && t.left >= 0 && t.bottom <= h && t.right <= w), `${tag}: every tab button is inside the viewport`);
			const rows = new Set(tabs.map((t) => Math.round(t.top))).size;
			const stripWidth = await page.evaluate(() => (document.querySelector('.craft-tabs') as HTMLElement).clientWidth);
			console.log(`    tab rows: ${rows}, tab strip bottom: ${round(Math.max(...tabs.map((t) => t.bottom)))}, tab strip width: ${stripWidth}`);
			check(rows === tabRowCount(tabs.length, stripWidth), `${tag}: the tabs wrap into ${rows} row(s), as the model says (${tabRowCount(tabs.length, stripWidth)} for ${stripWidth} px)`);
			const strip = await boxOf(page, '.inventory-strip');
			const card = await boxOf(page, '.inventory-card');
			check(strip !== null && Math.max(...tabs.map((t) => t.bottom)) <= strip.top, `${tag}: the tab buttons end above the hotbar strip (tabs ${round(Math.max(...tabs.map((t) => t.bottom)))} <= strip ${round(strip?.top ?? -1)})`);
			check(card !== null && card.top >= MARGIN && card.left >= MARGIN && card.bottom <= h - MARGIN && card.right <= w - MARGIN, `${tag}: the card is inside the viewport with ${MARGIN} px of margin (top ${round(card?.top ?? -1)}, bottom ${round(card?.bottom ?? -1)} of ${h}, left ${round(card?.left ?? -1)}, right ${round(card?.right ?? -1)} of ${w})`);
			check(strip !== null && card !== null && strip.bottom <= card.bottom + 0.5 && strip.top >= card.top, `${tag}: the hotbar strip is inside the card (strip ${round(strip?.top ?? -1)}..${round(strip?.bottom ?? -1)})`);
			check(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight && document.documentElement.scrollWidth <= window.innerWidth), `${tag}: the page does not scroll`);

			// 5. Every branch tab.
			let scrolling = 0;
			for (const def of EARN_TAB_DEFS) {
				await page.click(`.craft-tab[data-craft-tab="${def.id}"]`);
				const want = tabRecipes(allRecipes, def.id);
				const info = await page.evaluate(() => {
					const grid = document.querySelector('.craft-grid') as HTMLElement;
					const g = grid.getBoundingClientRect();
					const cards = [...grid.querySelectorAll('.craft-card')] as HTMLElement[];
					const first = cards[0]?.getBoundingClientRect();
					const rect = (r: DOMRect) => ({ top: r.top, left: r.left, bottom: r.bottom, right: r.right });
					return {
						count: cards.length,
						grid: rect(g),
						first: first ? rect(first) : null,
						firstOutputs: cards.slice(0, 3).map((c) => c.dataset.output ?? ''),
						scrollHeight: grid.scrollHeight, clientHeight: grid.clientHeight, scrollWidth: grid.scrollWidth, clientWidth: grid.clientWidth,
						overflowY: getComputedStyle(grid).overflowY,
						wider: cards.filter((c) => c.getBoundingClientRect().right > g.right + 0.5 || c.getBoundingClientRect().left < g.left - 0.5).length,
						name: (document.querySelector('.inventory-name') as HTMLElement).textContent ?? '',
						scrollTop: grid.scrollTop,
					};
				});
				const inCard = card !== null && info.grid.top >= card.top && info.grid.bottom <= card.bottom + 0.5 && info.grid.left >= card.left && info.grid.right <= card.right + 0.5;
				const tag2 = `${tag} ${def.id}`;
				check(info.count === want.length && want.length > 0, `${tag2}: ${info.count} cards (model: ${want.length})`);
				check(info.first !== null && info.first.top >= info.grid.top - 0.5 && info.first.bottom <= info.grid.bottom + 0.5 && info.first.right <= info.grid.right + 0.5, `${tag2}: the first card is in view inside the grid`);
				check(inCard, `${tag2}: the grid is inside the card (grid ${round(info.grid.top)}..${round(info.grid.bottom)}, card ${round(card?.top ?? -1)}..${round(card?.bottom ?? -1)})`);
				const overflows = info.scrollHeight > info.clientHeight;
				if (overflows) scrolling++;
				check(!overflows || info.overflowY === 'auto' || info.overflowY === 'scroll', `${tag2}: ${overflows ? `scrolls (${info.scrollHeight} > ${info.clientHeight})` : `fits (${info.scrollHeight} <= ${info.clientHeight})`} and overflow-y is ${info.overflowY}`);
				check(info.wider === 0 && info.scrollWidth <= info.clientWidth + 1, `${tag2}: no card is wider than the grid`);
				const hasCard = want.some((r) => r.output.kind === 'research');
				check(!hasCard || info.firstOutputs[0].startsWith('research:'), `${tag2}: the research cards come first (first: ${info.firstOutputs[0]})`);
				check(info.name === def.title, `${tag2}: the name line says "${info.name}"`);
				check(info.scrollTop === 0, `${tag2}: a tab switch starts at the top`);
			}
			check(scrolling > 0, `${tag}: at least one branch tab needs the scroll (${scrolling} of ${EARN_TAB_DEFS.length})`);

			// 6. Screenshots: the wood tab (cards, Make max), a tab with a 3-block cost chip, and a locked card.
			await page.click('.craft-tab[data-craft-tab="earn:wood"]');
			await page.screenshot({ path: `${OUT}/craft-${tag}-wood.png` });
			const chipTab = earn.recipes.find((r) => r.needs.some((n) => n.anyOf.length >= 3) && r.output.kind === 'block');
			if (chipTab) {
				await page.click(`.craft-tab[data-craft-tab="${chipTab.tab}"]`);
				await page.screenshot({ path: `${OUT}/craft-${tag}-chip-${chipTab.tab.replace(':', '-')}.png` });
			}
			await page.click('.craft-tab[data-craft-tab="earn:stone"]');
			await page.screenshot({ path: `${OUT}/craft-${tag}-stone.png` });
		}

		// 7. Make max: the stone pickaxe is seeded, so a card with stock for 2 or more shows the button.
		await page.click('.craft-tab[data-craft-tab="earn:wood"]');
		const maxButtons = await page.locator('.craft-max').count();
		check(maxButtons > 0, `Make max shows after the stone pickaxe (${maxButtons} on the wood tab)`);

		console.log(`save API requests blocked: ${blockedApiCalls}`);
	} finally {
		await browser.close();
		stopDev?.();
	}
	console.log(`screenshots: ${OUT}/`);
	if (failures.length) { console.error(`${failures.length} check(s) failed`); process.exit(1); }
	process.exit(0);
})().catch((e) => { console.error(e); stopDev?.(); process.exit(1); });
