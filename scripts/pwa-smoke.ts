// Build with npm run build:pwa first. Local playback runs with the entire origin shut down.
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { preview } from 'vite';

const live = process.argv.includes('--live');
const engine = process.argv.includes('--webkit') ? webkit : chromium;
let interrupt = !live;
const server = live ? null : await preview({
	build: { outDir: 'dist-pwa' },
	preview: { host: '127.0.0.1', port: 5284, strictPort: true },
	plugins: [{
		name: 'interrupt-first-download',
		configurePreviewServer(s) {
			s.middlewares.use((req, res, next) => {
				if (interrupt && req.url === '/CREDITS.txt') {
					res.writeHead(503).end();
					return;
				}
				next();
			});
		},
	}],
});
const url = server ? server.resolvedUrls!.local[0] : 'https://minicraft.leap-forward.ca/';
const browser = await engine.launch(engine === webkit
	? { executablePath: process.env.WEBKIT_PATH }
	: { args: ['--mute-audio', '--enable-unsafe-swiftshader'] });

try {
	const context = await browser.newContext({ isMobile: true, hasTouch: true, viewport: { width: 844, height: 390 } });
	const errors: string[] = [];
	context.on('page', (p) => p.on('pageerror', (err) => errors.push(err.message)));
	const first = await context.newPage();
	await first.goto(url, { waitUntil: 'domcontentloaded' });
	if (server) {
		await first.waitForSelector('.offline-guide[data-state="failed"]');
		interrupt = false;
		await first.tap('.offline-guide summary');
		await first.tap('.offline-guide button');
		console.log('Interrupted download was detected, retry started.');
	}
	await first.waitForSelector('.offline-guide[data-state="ready"]', { timeout: 90000 });
	await first.waitForFunction(() => !!navigator.serviceWorker.controller);
	const entries = await first.evaluate(async () => {
		const name = (await caches.keys()).find((key) => key.startsWith('minicraft-offline:'));
		if (!name) throw new Error('No offline cache');
		return (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname);
	});
	for (const required of ['/index.html', '/atlas.png', '/atlas.json', '/site.webmanifest']) assert(entries.includes(required), required);
	assert.equal(entries.filter((path) => path.includes('.worker-')).length, 3);
	const song = entries.find((path) => path.endsWith('.mp3'));
	assert(song);
	console.log(engine.name(), 'cached', entries.length, 'files');
	await first.close();
	server?.httpServer.close();
	if (server && 'closeAllConnections' in server.httpServer) server.httpServer.closeAllConnections();
	// WebKit's synthetic offline mode can block the navigation itself, even with a worker.
	if (engine === chromium) await context.setOffline(true);

	const open = async () => {
		const page = await context.newPage();
		const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
		assert(response?.fromServiceWorker(), 'Home page must come from the installed worker');
		await page.waitForSelector('.offline-guide[data-state="ready"]');
		return page;
	};
	const p = await open();
	const range = await p.evaluate(async (path) => {
		const r = await fetch(path, { headers: { Range: 'bytes=0-1' } });
		return [r.status, (await r.arrayBuffer()).byteLength];
	}, song);
	assert.deepEqual(range, [206, 2]);
	await p.tap('#home-single');
	await p.tap('#single-new');
	await p.fill('#w-name', 'Offline trip');
	await p.fill('#w-seed', '3');
	await p.tap('#w-create');
	await p.tap('#single-play');
	await p.waitForSelector('#touch-stick', { timeout: 90000 });
	await p.tap('#touch-inventory');
	await p.tap('.inventory-tile[data-block="red_wool"]');
	await p.tap('.inventory-close');
	await p.tap('#touch-toggleMap');
	await p.tap('#world-map-close');
	await p.tap('#touch-pause');
	await p.tap('#pause-quit');
	await p.waitForSelector('#home-single');
	await p.close();
	const again = await open();
	await again.tap('#home-single');
	const saved = again.locator('#single-worlds .world-row').filter({ hasText: 'Offline trip' });
	await saved.tap();
	await again.tap('#single-play');
	await again.waitForSelector('#touch-stick', { timeout: 90000 });
	assert.deepEqual(errors, []);
	console.log('Passed cached launch, music byte range, world creation, inventory, map, save and reopening in a new tab.');
} finally {
	await browser.close();
	if (server?.httpServer.listening) server.httpServer.close();
}
