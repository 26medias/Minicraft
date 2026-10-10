// scripts/menu-shots.ts — screenshots of every menu screen, for eyeballing the menu design.
//
//   npx tsx scripts/menu-shots.ts --out <dir> [--port 5188] [--width 1280 --height 800]
//
// Starts its OWN Vite dev server on --port (strict) with the save API pointed at a dead local port
// and a fake multiplayer server answered from a Playwright route; any request to a non-local host
// is aborted. Never point this at the production site.
import { chromium, type Route } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { buildNormalAtlas } from './lib/atlas';

function arg(name: string, def: string) {
	const i = process.argv.indexOf(name);
	return i >= 0 ? process.argv[i + 1] : def;
}
const PORT = Number(arg('--port', '5188'));
const OUT = arg('--out', '');
const W = Number(arg('--width', '1280'));
const H = Number(arg('--height', '800'));
if (OUT === '') throw new Error('--out <dir> is required');
mkdirSync(OUT, { recursive: true });
const DEAD_API = 'http://127.0.0.1:9099';
const MP_URL = 'http://127.0.0.1:9098';
const BASE = `http://localhost:${PORT}/`;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
let mpRows: unknown[] | null = [
	{ uuid: 'a', name: 'Castle Island', mustMine: false, createdAt: 1, online: [{ name: 'Noah', skin: 'milo' }, { name: 'Leo', skin: 'chip' }] },
	{ uuid: 'b', name: 'Mining Trip', mustMine: true, createdAt: 2, online: [] },
];

function fakeMp(route: Route) {
	const req = route.request();
	if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
	if (mpRows === null) return route.abort('connectionrefused');
	return route.fulfill({ status: 200, headers: { ...CORS, 'Content-Type': 'application/json' }, body: JSON.stringify(mpRows) });
}

async function main() {
	buildNormalAtlas();
	const dev = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], {
		env: { ...process.env, VITE_MINICRAFT_API_URL: DEAD_API, VITE_MINICRAFT_MP_URL: MP_URL, VITE_MINICRAFT_MP_TOKEN: 'shots' },
		stdio: 'ignore',
	});
	const stop = () => { dev.kill('SIGTERM'); spawnSync('fuser', ['-k', `${PORT}/tcp`]); };
	try {
		for (let i = 0; ; i++) {
			try { await fetch(BASE); break; } catch { if (i > 60) throw new Error('vite did not start'); await new Promise((r) => setTimeout(r, 500)); }
		}
		const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
		const page = await browser.newPage({ viewport: { width: W, height: H } });
		await page.route('**/*', (route) => {
			const url = new URL(route.request().url());
			if (url.origin === DEAD_API) return route.abort();
			if (url.origin === MP_URL) return fakeMp(route);
			if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return route.continue();
			return route.abort();
		});
		page.on('dialog', (d) => void d.dismiss());
		page.on('pageerror', (e) => console.log('pageerror', e.message));
		page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text()); });
		const shot = async (name: string) => {
			await page.waitForTimeout(400);
			await page.screenshot({ path: `${OUT}/${name}.png` });
			console.log('shot', name);
		};
		await page.addInitScript('window.__name = (f) => f;');
		await page.goto(BASE);
		await page.waitForSelector('#home-single');
		await shot('01-home');
		await page.click('#home-single');
		await page.waitForSelector('#single-new');
		await shot('02-single-empty');
		await page.click('#single-new');
		await shot('03-new-world');
		await page.click('#w-create');
		await page.waitForSelector('#single-play');
		await shot('04-single-created');
		await page.click('#menu-back');
		await page.click('#home-multi');
		await page.waitForSelector('#mp-name');
		await shot('05-mp-name');
		await page.fill('#mp-name', 'Noah');
		await page.click('#mp-next');
		await page.waitForSelector('#mp-worlds .world-row');
		await shot('06-mp-worlds');
		mpRows = null;
		await page.click('#menu-back');
		await page.click('#home-multi');
		await page.waitForSelector('#mp-sleeping:not(.hidden)');
		await shot('07-mp-sleeping');
		mpRows = [];
		await page.click('#menu-back');
		await page.click('#home-parents');
		await page.waitForSelector('#parents-how');
		await shot('08-parents');
		await page.click('#menu-back');
		// Schedule from Single Player: PIN first, the dialog, then the locked screen.
		await page.click('#home-single');
		await page.waitForSelector('#single-schedule');
		await page.click('#single-schedule');
		await page.waitForSelector('#pin-set-input');
		await shot('08b-schedule-pin');
		await page.fill('#pin-set-input', '1234');
		await page.fill('#pin-set-again', '1234');
		await page.click('#pin-save');
		await page.waitForSelector('#sched-ok');
		const later = await page.evaluate(() => { const d = new Date(Date.now() + 2 * 3_600_000 + 5 * 60_000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; });
		await page.fill('#sched-time', later);
		await shot('08c-schedule-dialog');
		await page.click('#sched-ok');
		await page.waitForSelector('#play-line');
		await shot('08d-locked-wait');
		await page.click('#plan-parents');
		await page.fill('#pin-input', '1234');
		await page.click('#pin-go');
		await page.waitForSelector('#plan-summary');
		await shot('08e-plan-parents');
		await page.click('#plan-change');
		await page.waitForSelector('#sched-now');
		await page.check('#sched-now');
		await page.click('#sched-ok');
		await page.waitForSelector('#single-play:not([disabled]), #single-empty');
		await shot('08f-locked-play');
		await page.evaluate(() => {
			const plan = JSON.parse(localStorage.getItem('minicraft:v1:plan')!);
			const now = Date.now();
			localStorage.setItem('minicraft:v1:playtime', JSON.stringify({ limitMs: 2_700_000, breakMs: null, playedMs: 2_700_000, frozenAt: now, startedAt: now, updatedAt: now, planId: plan.id }));
		});
		await page.goto(BASE);
		await page.waitForSelector('#play-line');
		await shot('08g-locked-done');
		await page.click('#plan-parents');
		await page.fill('#pin-input', '1234');
		await page.click('#pin-go');
		await page.waitForSelector('#plan-end');
		await page.click('#plan-end');
		await page.waitForSelector('#home-single');
		await shot('08h-ended');
		await page.click('#home-parents');
		await page.fill('#pin-input', '1234');
		await page.click('#pin-go');
		await page.waitForSelector('#parents-how');
		await shot('08i-parents-home');
		await page.click('#menu-back');
		await page.click('#home-options');
		await shot('09-options');
		await page.goto(BASE);
		await page.click('#home-single');
		await page.click('#single-new');
		await page.click('#w-create');
		await page.click('#single-play');
		await page.waitForFunction(() => (window as unknown as { __mc?: unknown }).__mc !== undefined, null, { timeout: 90_000 });
		await page.waitForTimeout(3000);
		await page.keyboard.press('Escape');
		await page.waitForSelector('#pause-root:not(.hidden)');
		await shot('10-pause');
		await page.click('#pause-controls');
		await shot('11-pause-controls');
		await browser.close();
	} finally {
		stop();
	}
}
main().catch((e) => { console.error(e); process.exit(1); });
