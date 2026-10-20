// scripts/craft-layout-smoke.ts — browser smoke of the Craft screen of an earn world (earn plan 2, Task 7).
//
//   npm run smoke:craft-layout [-- --port 5189]
//
// Starts its OWN Vite dev server on --port (default 5189, --strictPort: if the port is busy it stops and says so; it never
// reuses or kills a server it did not start) with VITE_MINICRAFT_API_URL pointed at a dead local port, and drives a headless
// Chromium (--mute-audio). The earn flag is on (EARN_ALL = true), so the new must-mine world is an earn world with no override.
// At 1280×720 and at 1024×600 it measures the Craft screen: every tab button in the viewport, no overlap with the hotbar strip,
// the card of the screen in the viewport with 8 px of margin, and, for each of the 11 branch tabs, the first card in view, the
// grid scrollable inside the card, research cards first, no card wider than the grid, and the tab title in the name line.
// Earn plan 3, Task 4: at both sizes it also opens the Research tab of the I screen and measures it: the hotbar strip stays inside the
// viewport and below the detail panel, a wide branch scrolls sideways with the wheel, and for each of the 12 branches every card is inside
// the canvas, no two cards overlap, every line starts at a parent and ends at a child, the scroll box scrolls when the canvas is larger, the
// detail panel is inside the card, and a tapped card shows its name. The map shows every card. Then it learns a card (the free roots are learned at birth; the glow, the Learn
// button, `player.research`).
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
import { EARN_START_TAB_DEF, EARN_TAB_DEFS } from '../src/data/earn/branches.data';
import { ACTIVE_PACKS, packRecipes } from '../src/mods/registry';
import { earnCraftSet } from '../src/ui/craft-view';
import { collapseLocked, craftCards, tabRecipes, tabRowCount, visibleCraftTabs, worldCraftTabs } from '../src/ui/craft-model';
import { TREE_BRANCHES, treeRows } from '../src/ui/research-tree-model';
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

type Rect = { top: number; left: number; bottom: number; right: number };
const ROWS = treeRows();
const MAP_CARDS = ROWS.length;
const POLISH_COST = { crafting_table: 1, granite: 6, diorite: 6, andesite: 6 };

/** What one branch (or the map) looks like on screen: card boxes against the canvas, overlaps, lines against cards, the scroll box and the detail. */
const measureTree = (page: Page) => page.evaluate(() => {
	const rect = (e: Element): Rect => { const r = e.getBoundingClientRect(); return { top: r.top, left: r.left, bottom: r.bottom, right: r.right }; };
	const canvas = document.querySelector('.rt-canvas') as HTMLElement;
	const scroll = document.querySelector('.rt-scroll') as HTMLElement;
	const detail = document.querySelector('.rt-detail') as HTMLElement;
	const c = rect(canvas);
	const cards = [...document.querySelectorAll('.rt-card')] as HTMLElement[];
	const boxes = cards.map(rect);
	let outside = 0;
	for (const b of boxes) if (b.left < c.left - 0.5 || b.top < c.top - 0.5 || b.right > c.right + 0.5 || b.bottom > c.bottom + 0.5) outside++;
	let overlaps = 0;
	for (let i = 0; i < boxes.length; i++) {
		for (let j = i + 1; j < boxes.length; j++) {
			const a = boxes[i]; const b = boxes[j];
			if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) overlaps++;
		}
	}
	// Lines: every path leaves the middle of a card's right edge and arrives at the middle of a card's left edge (canvas coordinates).
	const local = cards.map((e) => ({ l: e.offsetLeft, t: e.offsetTop, r: e.offsetLeft + e.offsetWidth, mid: e.offsetTop + e.offsetHeight / 2 }));
	let badLines = 0;
	const paths = [...document.querySelectorAll('.rt-lines path')];
	for (const p of paths) {
		const n = (p.getAttribute('d') ?? '').match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
		const [x1, y1] = n; const x2 = n[n.length - 2]; const y2 = n[n.length - 1];
		const from = local.some((k) => Math.abs(k.r - x1) < 1.5 && Math.abs(k.mid - y1) < 1.5);
		const to = local.some((k) => Math.abs(k.l - x2) < 1.5 && Math.abs(k.mid - y2) < 1.5);
		if (!from || !to) badLines++;
	}
	const names = [...document.querySelectorAll('.rt-name')] as HTMLElement[];
	const card = document.querySelector('.inventory-card') as HTMLElement;
	return {
		count: cards.length, outside, overlaps, paths: paths.length, badLines,
		clippedNames: names.filter((n) => n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1).length,
		canvasW: canvas.offsetWidth, canvasH: canvas.offsetHeight,
		scroll: { cw: scroll.clientWidth, ch: scroll.clientHeight, sw: scroll.scrollWidth, sh: scroll.scrollHeight, overflow: getComputedStyle(scroll).overflow, box: rect(scroll) },
		detail: { box: rect(detail), visible: getComputedStyle(detail).display !== 'none' && detail.offsetHeight > 0, scrollH: detail.scrollHeight, clientH: detail.clientHeight },
		cardBox: rect(card),
		strip: rect(document.querySelector('.inventory-strip') as HTMLElement),
		pageScroll: document.documentElement.scrollHeight > window.innerHeight || document.documentElement.scrollWidth > window.innerWidth,
	};
});

/** The Research tab at one viewport size. Starts and ends on the Craft tab. */
async function researchChecks(page: Page, w: number, h: number, tag: string) {
	await page.click('.inventory-tab[data-tab="research"]');
	await page.waitForSelector('.rt-card');
	console.log(`--- ${tag} research`);
	const first = await measureTree(page);
	check(first.strip.bottom <= h, `${tag} research: the hotbar strip is inside the viewport (strip bottom ${round(first.strip.bottom)} <= ${h})`);
	check(first.strip.top >= first.detail.box.bottom - 0.5, `${tag} research: the hotbar strip is below the detail panel (strip top ${round(first.strip.top)} >= detail bottom ${round(first.detail.box.bottom)})`);
	check(first.strip.bottom <= first.cardBox.bottom + 0.5 && first.strip.top >= first.cardBox.top, `${tag} research: the strip is inside the I card`);
	check(first.cardBox.top >= MARGIN && first.cardBox.left >= MARGIN && first.cardBox.bottom <= h - MARGIN && first.cardBox.right <= w - MARGIN, `${tag} research: the I card is inside the viewport with ${MARGIN} px of margin (top ${round(first.cardBox.top)}, bottom ${round(first.cardBox.bottom)} of ${h}, right ${round(first.cardBox.right)} of ${w})`);
	check(!first.pageScroll, `${tag} research: the page does not scroll`);
	check(first.detail.visible && first.detail.box.top >= first.cardBox.top && first.detail.box.bottom <= first.cardBox.bottom + 0.5, `${tag} research: the detail panel is visible and inside the I card`);
	console.log(`    scroll box ${first.scroll.cw}x${first.scroll.ch}, detail ${round(first.detail.box.bottom - first.detail.box.top)} px high, strip ${round(first.strip.top)}..${round(first.strip.bottom)}`);
	await page.screenshot({ path: `${OUT}/research-${tag}-default.png` });

	for (const b of TREE_BRANCHES) {
		const t = `${tag} research ${b.id}`;
		await page.click(`.rt-branch[data-branch="${b.id}"]`);
		const want = ROWS.filter((r) => r.branch === b.id).length;
		const m = await measureTree(page);
		check(m.count === want && want > 0 && want <= 14, `${t}: ${m.count} cards (model: ${want})`);
		check(m.outside === 0, `${t}: every card is inside the canvas (${m.canvasW}x${m.canvasH})`);
		check(m.overlaps === 0, `${t}: no two cards overlap`);
		check(m.badLines === 0 && (want < 2 || m.paths > 0), `${t}: ${m.paths} lines, each from the right edge of a card to the left edge of a card (bad: ${m.badLines})`);
		check(m.clippedNames === 0, `${t}: no card name is clipped`);
		const bigger = m.canvasW > m.scroll.cw + 1 || m.canvasH > m.scroll.ch + 1;
		check(!bigger || (m.scroll.sw > m.scroll.cw || m.scroll.sh > m.scroll.ch), `${t}: the scroll box scrolls when the canvas is larger (canvas ${m.canvasW}x${m.canvasH}, box ${m.scroll.cw}x${m.scroll.ch}, overflow ${m.scroll.overflow})`);
		check(m.detail.visible && m.detail.box.bottom <= m.cardBox.bottom + 0.5 && m.strip.top >= m.detail.box.bottom - 0.5, `${t}: the detail panel is visible, inside the card and above the strip`);
		check(m.strip.bottom <= h && !m.pageScroll, `${t}: the strip is inside the viewport and the page does not scroll`);
		// A tap on the first card shows its name in the detail.
		const id = await page.locator('.rt-card').first().getAttribute('data-card');
		await page.locator('.rt-card').first().click();
		const shown = await page.locator('.rt-detail-name').textContent();
		const label = ROWS.find((r) => r.id === id)?.label ?? '';
		check(label !== '' && shown === label, `${t}: a tap on the first card shows "${shown}" in the detail (model: "${label}")`);
		const after = await measureTree(page);
		check(after.strip.bottom <= h && after.strip.top >= after.detail.box.bottom - 0.5 && after.detail.box.bottom <= after.cardBox.bottom + 0.5, `${t}: with a card selected the strip is still inside the viewport, below the detail`);
	}

	// A wide branch scrolls sideways with the mouse wheel (Review Focus 7). The Color branch is wider than the box and not taller: one wheel turn moves it sideways.
	const scrollOf = () => page.evaluate(() => { const e = document.querySelector('.rt-scroll') as HTMLElement; return { left: e.scrollLeft, top: e.scrollTop }; });
	const wheelOver = async (box: Rect, dy: number) => {
		await page.mouse.move((box.left + box.right) / 2, (box.top + box.bottom) / 2);
		await page.mouse.wheel(0, dy);
		await page.waitForTimeout(150);
	};
	await page.click('.rt-branch[data-branch="color"]');
	const flat = await measureTree(page);
	check(flat.canvasW > flat.scroll.cw && flat.canvasH <= flat.scroll.ch + 1, `${tag} research color: the branch is wider than the box and not taller (${flat.canvasW}x${flat.canvasH} in ${flat.scroll.cw}x${flat.scroll.ch})`);
	await wheelOver(flat.scroll.box, 300);
	const flatLeft = (await scrollOf()).left;
	check(flatLeft > 0, `${tag} research color: one wheel turn scrolls the branch sideways (scrollLeft ${round(flatLeft)})`);
	// The Stone branch is wider AND taller than the box: the wheel scrolls it down first (the browser's own rule), then sideways.
	await page.click('.rt-branch[data-branch="stone"]');
	const wide = await measureTree(page);
	check(wide.canvasW > wide.scroll.cw, `${tag} research stone: the branch is wider than the box (${wide.canvasW} > ${wide.scroll.cw})`);
	let at = await scrollOf();
	for (let i = 0; i < 6 && at.left === 0; i++) {
		await wheelOver(wide.scroll.box, 300);
		at = await scrollOf();
	}
	check(at.left > 0, `${tag} research stone: the wheel scrolls the wide branch sideways after the vertical range is used (scrollLeft ${round(at.left)}, scrollTop ${round(at.top)})`);
	await page.screenshot({ path: `${OUT}/research-${tag}-stone-scrolled.png` });

	// The map: every card, once.
	await page.click('.rt-map-button');
	const map = await measureTree(page);
	check(map.count === MAP_CARDS, `${tag} research map: ${map.count} cards (model: ${MAP_CARDS})`);
	check(map.outside === 0 && map.overlaps === 0, `${tag} research map: every card is inside the canvas and no two overlap (outside ${map.outside}, overlaps ${map.overlaps})`);
	check(map.badLines === 0, `${tag} research map: every line joins two cards (bad: ${map.badLines} of ${map.paths})`);
	check(map.detail.visible && map.strip.bottom <= h && map.strip.top >= map.detail.box.bottom - 0.5 && !map.pageScroll, `${tag} research map: the strip is inside the viewport and below the detail`);
	await page.screenshot({ path: `${OUT}/research-${tag}-map.png` });

	// A card with a parent in another branch: the tag, the detail, and a tap on the tag goes to the parent.
	const cross = ROWS.find((r) => r.requires.some((p) => ROWS.find((q) => q.id === p)?.branch !== r.branch))!;
	const parent = ROWS.find((q) => q.id === cross.requires.find((p) => ROWS.find((x) => x.id === p)?.branch !== cross.branch))!;
	await page.click(`.rt-branch[data-branch="${cross.branch}"]`);
	await page.click(`.rt-card[data-card="${cross.id}"]`);
	const also = await page.locator('.rt-also-tag').count();
	check(also > 0, `${tag} research: ${cross.id} shows "Also needs" in the detail (${also})`);
	await page.screenshot({ path: `${OUT}/research-${tag}-selected-${cross.id}.png` });
	await page.locator(`.rt-also-tag[data-parent="${parent.id}"]`).click();
	check((await page.locator('.rt-card.selected').getAttribute('data-card')) === parent.id && (await page.locator('.rt-branch.active').getAttribute('data-branch')) === parent.branch, `${tag} research: a tap on "Also needs" shows ${parent.id} in its own branch (${parent.branch})`);

	await page.click('.inventory-tab[data-tab="craft"]');
}

/** Learn a card through the real game: stone_polish (the seeded cost). A new earn world is born with the three free roots learned (earn plan 4), so stone_cut is already learned here. */
async function learnChecks(page: Page, tag: string) {
	console.log(`--- ${tag} learn`);
	await page.evaluate((cost) => {
		const m = (window as unknown as { __mc: Mc }).__mc;
		m.player.inventory = { ...m.player.inventory, ...cost };
		m.syncHotbar();
	}, POLISH_COST);
	await page.click('.inventory-tab[data-tab="research"]');
	await page.click('.rt-branch[data-branch="stone"]');
	check(await page.locator('.rt-card[data-card="stone_cut"]').evaluate((e) => e.classList.contains('learned')), `${tag}: stone_cut is learned at birth (a free root card)`);
	check(await page.evaluate(() => (window as unknown as { __mc: Mc }).__mc.player.research.has('stone_cut')), `${tag}: player.research holds stone_cut from the start`);
	check(await page.locator('.rt-branch[data-branch="stone"]').evaluate((e) => e.classList.contains('has-ready')), `${tag}: the Stone branch button shows its dot`);
	const glow = await page.locator('.rt-card[data-card="stone_polish"]').evaluate((e) => ({ ready: e.classList.contains('ready'), shadow: getComputedStyle(e).boxShadow }));
	check(glow.ready && glow.shadow !== 'none', `${tag}: stone_polish glows (parent learned at birth, cost seeded; box-shadow ${glow.shadow})`);
	await page.screenshot({ path: `${OUT}/research-${tag}-ready.png` });
	await page.click('.rt-card[data-card="stone_polish"]');
	check(await page.locator('.rt-learn').isEnabled(), `${tag}: Learn is enabled for stone_polish`);
	check(await page.locator('.rt-chip').count() === 4, `${tag}: stone_polish shows 4 cost chips`);
	await page.screenshot({ path: `${OUT}/research-${tag}-chips.png` });
	await page.click('.rt-learn');
	check(await page.locator('.rt-card[data-card="stone_polish"]').evaluate((e) => e.classList.contains('learned')), `${tag}: stone_polish is learned after Learn`);
	check(await page.evaluate(() => (window as unknown as { __mc: Mc }).__mc.player.research.has('stone_polish')), `${tag}: player.research holds stone_polish`);
	check(await page.locator('.rt-learned').count() === 1 && await page.locator('.rt-learn').count() === 0, `${tag}: the detail says Learned and has no Learn button`);
	await page.screenshot({ path: `${OUT}/research-${tag}-learned.png` });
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
		const page = await browser.newPage({ viewport: SIZES[0] ? { width: SIZES[0].w, height: SIZES[0].h } : undefined });
		await guard(page);
		page.on('pageerror', (e) => console.error(`pageerror: ${e.message}`)); // a script error of the page shows in the log, not as a silent timeout
		await page.addInitScript('window.__name = (f) => f;');
		await page.goto(`http://localhost:${PORT}/`);

		// 1. A new must-mine world (home → Single Player → New World → Create → Play).
		await page.waitForSelector('#home-single', { timeout: 60_000 }); // a cold start can take longer than the default 30 s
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
		check(await page.evaluate(() => (window as unknown as { __mc: Mc }).__mc.mustMine === 'earn'), 'a new must-mine world is an earn world (no override)');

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
			// The grid collapses the far padlocks into one "+N later" tile (inventory.ts renderCraft): the card count is the SHOWN count, from the same model function.
			const learned = new Set(await page.evaluate(() => [...(window as unknown as { __mc: Mc }).__mc.player.research]));
			for (const def of [EARN_START_TAB_DEF, ...EARN_TAB_DEFS]) { // the Start tab and the 11 branch tabs
				await page.click(`.craft-tab[data-craft-tab="${def.id}"]`);
				const want = tabRecipes(allRecipes, def.id);
				const collapsed = collapseLocked(craftCards(want, {}, { owned: [0], equipped: 0 }, learned), learned);
				const info = await page.evaluate(() => {
					const grid = document.querySelector('.craft-grid') as HTMLElement;
					const g = grid.getBoundingClientRect();
					const cards = [...grid.querySelectorAll('.craft-card')] as HTMLElement[];
					const first = cards[0]?.getBoundingClientRect();
					const rect = (r: DOMRect) => ({ top: r.top, left: r.left, bottom: r.bottom, right: r.right });
					return {
						count: cards.length,
						later: (grid.querySelector('.craft-more') as HTMLElement | null)?.textContent ?? null,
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
				// Changed for the collapse: this counted every card of the tab (locked ones too). It counts the SHOWN cards now and checks the "+N later" tile.
				check(info.count === collapsed.shown.length && want.length > 0, `${tag2}: ${info.count} cards shown (model: ${collapsed.shown.length} of ${want.length}, ${collapsed.hidden} later)`);
				check(info.later === (collapsed.hidden > 0 ? `+${collapsed.hidden} later` : null), `${tag2}: the tile says ${JSON.stringify(info.later)} (model: ${collapsed.hidden} later)`);
				check(info.first === null || (info.first.top >= info.grid.top - 0.5 && info.first.bottom <= info.grid.bottom + 0.5 && info.first.right <= info.grid.right + 0.5), `${tag2}: the first card is in view inside the grid`);
				check(inCard, `${tag2}: the grid is inside the card (grid ${round(info.grid.top)}..${round(info.grid.bottom)}, card ${round(card?.top ?? -1)}..${round(card?.bottom ?? -1)})`);
				const overflows = info.scrollHeight > info.clientHeight;
				if (overflows) scrolling++;
				check(!overflows || info.overflowY === 'auto' || info.overflowY === 'scroll', `${tag2}: ${overflows ? `scrolls (${info.scrollHeight} > ${info.clientHeight})` : `fits (${info.scrollHeight} <= ${info.clientHeight})`} and overflow-y is ${info.overflowY}`);
				check(info.wider === 0 && info.scrollWidth <= info.clientWidth + 1, `${tag2}: no card is wider than the grid`);
				const hasCard = collapsed.shown.some((c) => c.outputKey.startsWith('research:'));
				check(!hasCard || info.firstOutputs[0].startsWith('research:'), `${tag2}: the research cards come first (first: ${info.firstOutputs[0]})`);
				check(info.name === def.title, `${tag2}: the name line says "${info.name}"`);
				check(info.scrollTop === 0, `${tag2}: a tab switch starts at the top`);
			}
			check(scrolling > 0, `${tag}: at least one branch tab needs the scroll (${scrolling} of ${EARN_TAB_DEFS.length + 1})`);

			// 6. Screenshots: the wood tab (cards, Make max), a tab with a 3-block cost chip, and a locked card.
			await page.click('.craft-tab[data-craft-tab="earn:start"]');
			await page.screenshot({ path: `${OUT}/craft-${tag}-start.png` });
			await page.click('.craft-tab[data-craft-tab="earn:wood"]');
			await page.screenshot({ path: `${OUT}/craft-${tag}-wood.png` });
			const chipTab = earn.recipes.find((r) => r.needs.some((n) => n.anyOf.length >= 3) && r.output.kind === 'block');
			if (chipTab) {
				await page.click(`.craft-tab[data-craft-tab="${chipTab.tab}"]`);
				await page.screenshot({ path: `${OUT}/craft-${tag}-chip-${chipTab.tab.replace(':', '-')}.png` });
			}
			await page.click('.craft-tab[data-craft-tab="earn:stone"]');
			await page.screenshot({ path: `${OUT}/craft-${tag}-stone.png` });
			// The Colors tab holds 104 cards; at birth almost all are far padlocks, so it shows the "+N later" tile.
			await page.click('.craft-tab[data-craft-tab="earn:color"]');
			await page.screenshot({ path: `${OUT}/craft-${tag}-colors.png` });

			// 6b. The Research tab at this size.
			await researchChecks(page, w, h, tag);
		}

		// 7. Make max: the stone pickaxe is seeded, so a card with stock for 2 or more shows the button.
		await page.click('.craft-tab[data-craft-tab="earn:start"]'); // the planks recipe is known at the start: it sits on the Start tab
		const maxButtons = await page.locator('.craft-max').count();
		check(maxButtons > 0, `Make max shows after the stone pickaxe (${maxButtons} on the Start tab)`);

		// 8. Learn a card in the real game, at the first size.
		await page.setViewportSize({ width: SIZES[0].w, height: SIZES[0].h });
		await page.waitForTimeout(300);
		await learnChecks(page, `${SIZES[0].w}x${SIZES[0].h}`);

		console.log(`save API requests blocked: ${blockedApiCalls}`);
	} finally {
		await browser.close();
		stopDev?.();
	}
	console.log(`screenshots: ${OUT}/`);
	if (failures.length) { console.error(`${failures.length} check(s) failed`); process.exit(1); }
	process.exit(0);
})().catch((e) => { console.error(e); stopDev?.(); process.exit(1); });
