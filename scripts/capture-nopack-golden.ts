// scripts/capture-nopack-golden.ts — captures the "no pack, nothing changes" golden values (mod system plan W0.2).
//
//   npx tsx scripts/capture-nopack-golden.ts [--port <free port>]
//
// Writes src/mods/nopack.golden.json from the code as it is NOW. Run it on an unmodified tree: the file pins
// what a world with no pack shows (block count, recipes, craft tabs, counted set, inventory rows, controls rows,
// Options rows, key bindings, atlas hashes, F3 text, Esc-menu items). The JSON has no timestamp and fixed key
// order, so two runs on the same tree are byte-identical.
//
// The Esc-menu items are not pure data. With --port the script starts its OWN Vite dev server on that port
// (--strictPort; all three VITE_MINICRAFT_* variables blank), drives a headless Chromium through
// Single Player → New World → Play → Esc, and reads the buttons of #pause-root. Every request to a host other
// than localhost/127.0.0.1 is aborted and stops the run (exit 2). The server is stopped by port only.
// Without --port the script keeps the pauseMenuItems value that is already in the JSON (null if there is none).
//
// Run it as `MC_NO_SHIPPED=1 npm run capture:golden [-- --port <free port>]`. The variable asks `src/mods/shipped.ts` for no shipped pack, so
// the golden stays "the game before any pack shipped"; the script REFUSES (exit 1) unless BLOCKS.length is 1010 and no pack ships
// (`scripts/lib/golden-guard.ts`). `--check` runs only that refusal: it writes nothing and exits 0 when a capture would be allowed.
// The atlas hashes come from an atlas built into a temp folder with the same variable (public/atlas.* is the normal atlas).
//
// The Options rows, ACTIONS and the key bindings are captured WITHOUT the R action (`visibleActions(false)`, the shape a build
// with no facing block shows), so a re-run reproduces the committed values although `rotate` is now an action.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { BLOCKS } from '../src/data/blocks.data';
import { GROUP_ORDER } from '../src/data/blocks.base.data';
import { RECIPES } from '../src/data/recipes.data';
import { WORLDGEN_BLOCKS, CRAFTED_ONLY } from '../src/data/crafting.data';
import { ACTION_LABEL, DEFAULT_KEYBINDINGS, visibleActions } from '../src/data/keybindings.data';
import { CRAFT_TABS, inventoryRows } from '../src/ui/craft-model';
import { controlRows } from '../src/ui/controls-model';
import { isCounted } from '../src/game/inventory';
import { blockNames } from '../packages/minicraft-bot/src/bot-world';
import { SHIPPED_PACKS } from '../src/mods/shipped';
import { goldenRefusal } from './lib/golden-guard';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'src/mods/nopack.golden.json');

function arg(name: string): string | null {
	const i = process.argv.indexOf(name);
	return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

/** The Options screen shows "—" for an unbound key and the raw code otherwise (src/ui/options.ts bindingLabel). */
const bindingLabel = (code: string): string => (code === '' ? '—' : code);

// ---- F3 overlay text: the panel is a DOM class, so give it a tiny fake document and fixed inputs. ----
async function perfOverlayText(): Promise<{ full: string[]; empty: string[] }> {
	type FakeEl = { id: string; textContent: string; classList: { add(c: string): void; toggle(c: string, on: boolean): void }; appendChild(c: FakeEl): void };
	const make = (): FakeEl => ({ id: '', textContent: '', classList: { add() {}, toggle() {} }, appendChild() {} });
	const g = globalThis as unknown as { document?: { createElement(tag: string): FakeEl } };
	const had = g.document;
	g.document = { createElement: () => make() };
	try {
		const { PerfOverlay } = await import('../src/ui/perf-overlay');
		const read = (live: Record<string, string | number>): string[] => {
			let text = '';
			const container = { appendChild(el: FakeEl) { Object.defineProperty(el, 'textContent', { get: () => text, set: (v: string) => { text = v; }, configurable: true }); } };
			const overlay = new PerfOverlay(container as unknown as HTMLElement);
			overlay.toggle();
			for (let i = 0; i < 10; i++) overlay.tick(100 + i * 100, { t: 100 + i * 100, frameMs: i === 3 ? 60 : 16, tickMs: 4 }, () => live);
			overlay.tick(1100, { t: 1100, frameMs: 16, tickMs: 4 }, () => live);
			return text.split('\n');
		};
		return {
			full: read({ calls: 111, triangles: 222222, mounted: 81, data: 169, streamQueue: 3, editQueue: 2, workerInFlight: 1, lastEditMs: 5.5, lastEditWorkMs: 1.5, heapMB: 123, pixelRatio: 2, width: 1920, height: 1080, gpu: 'Test GPU' }),
			empty: read({}),
		};
	} finally {
		if (had === undefined) delete g.document;
		else g.document = had;
	}
}

// ---- Esc-menu items: one headless Playwright run on an own Vite server. ----
type PauseMenuItems = {
	title: string;
	buttons: { id: string; text: string; disabled: boolean }[];
	links: { id: string; text: string; href: string | null }[];
};

async function capturePauseMenu(port: number): Promise<PauseMenuItems> {
	const base = `http://localhost:${port}/`;
	try {
		await fetch(base);
		throw new Error(`port ${port} is already serving; pass a free port (this script never reuses a server it did not start)`);
	} catch (e) {
		if ((e as Error).message.startsWith('port')) throw e;
	}
	const p = spawn('npx', ['vite', '--port', String(port), '--strictPort'], {
		env: { ...process.env, VITE_MINICRAFT_API_URL: '', VITE_MINICRAFT_MP_URL: '', VITE_MINICRAFT_MP_TOKEN: '' },
		stdio: 'ignore',
	});
	const stop = () => { spawnSync('fuser', ['-k', `${port}/tcp`], { stdio: 'ignore' }); p.kill(); };
	let up = false;
	for (let i = 0; i < 60 && !up; i++) {
		if (p.exitCode !== null) throw new Error(`dev server exited with ${p.exitCode} (is port ${port} busy?)`);
		try { await fetch(base); up = true; } catch { await new Promise((r) => setTimeout(r, 500)); }
	}
	if (!up) { stop(); throw new Error('dev server did not start'); }
	const browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
	let foreign: string | null = null;
	try {
		const page = await browser.newPage();
		await page.route('**/*', (route) => {
			const url = new URL(route.request().url());
			if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return route.continue();
			foreign = url.toString();
			return route.abort();
		});
		await page.goto(base);
		await page.click('#home-single');
		await page.click('#single-new');
		await page.fill('#w-name', 'Golden World');
		await page.fill('#w-seed', '3');
		await page.click('#w-create');
		await page.waitForSelector('#single-worlds .world-row');
		await page.click('#single-play');
		await page.waitForFunction(() => (window as unknown as { __mc?: unknown }).__mc !== undefined, null, { timeout: 90_000 });
		await page.waitForFunction(() => {
			const m = (window as unknown as { __mc: { loop: { stats: { streamQueue: number; mounted: number } } } }).__mc;
			return m.loop.stats.streamQueue === 0 && m.loop.stats.mounted >= 81;
		}, null, { timeout: 120_000 });
		await page.keyboard.press('Escape');
		await page.waitForSelector('#pause-root .menu-card');
		const items = await page.evaluate(() => {
			const root = document.querySelector('#pause-root')!;
			return {
				title: root.querySelector('#pause-title')!.textContent ?? '',
				buttons: [...root.querySelectorAll('button')].map((b) => ({ id: b.id, text: b.textContent ?? '', disabled: b.disabled })),
				links: [...root.querySelectorAll('a')].map((a) => ({ id: a.id, text: a.textContent ?? '', href: a.getAttribute('href') })),
			};
		});
		if (foreign) { console.error(`the page tried to reach ${foreign}`); process.exitCode = 2; throw new Error('foreign request'); }
		return items;
	} finally {
		await browser.close();
		stop();
	}
}

/** sha256 of the atlas files of the no-ship game, built into a temp folder with MC_NO_SHIPPED=1 (never read from public/). */
function noShipAtlasHashes(): { jsonSha256: string; pngSha256: string } {
	const dir = mkdtempSync(join(tmpdir(), 'mc-golden-atlas-'));
	try {
		const r = spawnSync('npx', ['tsx', 'scripts/build-atlas.ts', '--out', dir], { cwd: ROOT, env: { ...process.env, MC_NO_SHIPPED: '1' }, stdio: 'inherit' });
		if (r.status !== 0) throw new Error('the no-ship atlas did not build');
		return { jsonSha256: sha256(readFileSync(join(dir, 'atlas.json'))), pngSha256: sha256(readFileSync(join(dir, 'atlas.png'))) };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

async function main() {
	const refusal = goldenRefusal(BLOCKS.length, SHIPPED_PACKS.length);
	if (refusal !== null) { console.error(`capture-nopack-golden: refused. ${refusal}`); process.exit(1); }
	if (process.argv.includes('--check')) { console.log('capture-nopack-golden: ok (a capture would be allowed)'); return; }
	const live = BLOCKS.filter((b) => b);
	const blockPairs = BLOCKS.map((b) => (b ? [b.id, b.name] : null));
	const names = new Set<string>([
		...BLOCKS.filter((b) => b).map((b) => b.name),
		...RECIPES.flatMap((r) => r.needs.flatMap((n) => n.anyOf)),
		...WORLDGEN_BLOCKS,
	]);
	const counted = [...names].filter((n) => isCounted(n)).sort();

	// With no facing block compiled in (this script runs with the dev flag off) the R action is hidden everywhere.
	const actions = visibleActions(false);
	const defaultKeybindings = Object.fromEntries(Object.entries(DEFAULT_KEYBINDINGS).filter(([a]) => a !== 'rotate'));

	const port = arg('--port');
	let pauseMenuItems: PauseMenuItems | null = null;
	if (port !== null) {
		pauseMenuItems = await capturePauseMenu(Number(port));
	} else if (existsSync(OUT)) {
		pauseMenuItems = (JSON.parse(readFileSync(OUT, 'utf8')) as { pauseMenuItems?: PauseMenuItems | null }).pauseMenuItems ?? null;
	}

	const golden = {
		blocks: { length: BLOCKS.length, liveCount: live.length, hash: sha256(JSON.stringify(blockPairs)) },
		recipes: RECIPES.map((r) => ({ id: r.id, tab: r.tab })),
		craftTabs: CRAFT_TABS.map((t) => ({ tab: t.tab, title: t.title })),
		craftedOnly: [...CRAFTED_ONLY],
		blockNames: blockNames(),
		counted,
		inventoryRows: Object.fromEntries(GROUP_ORDER.map((g) => [g, inventoryRows(BLOCKS, g).map((b) => b.id)])),
		controlRows: controlRows(DEFAULT_KEYBINDINGS),
		optionsActionRows: actions.map((a) => ({ action: a, label: ACTION_LABEL[a], button: bindingLabel(DEFAULT_KEYBINDINGS[a]) })),
		actions: [...actions],
		defaultKeybindings,
		atlas: noShipAtlasHashes(),
		perfOverlayText: await perfOverlayText(),
		pauseMenuItems,
	};
	mkdirSync(dirname(OUT), { recursive: true });
	writeFileSync(OUT, JSON.stringify(golden, null, '\t') + '\n');
	console.log(`wrote ${OUT}: ${golden.blocks.length} blocks, ${golden.recipes.length} recipes, ${counted.length} counted, ${golden.controlRows.length} control rows, ${golden.optionsActionRows.length} option rows, pauseMenuItems ${pauseMenuItems ? 'captured' : 'null'}`);
}

main().catch((e) => { console.error(e); process.exit(process.exitCode ? Number(process.exitCode) : 1); });
