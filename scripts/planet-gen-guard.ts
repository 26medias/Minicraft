// Planet spec §7 tests 9 and 10: a bundle opening worlds made by a generator it may not know.
// Starts its OWN vite (--root) on a fresh port with the save API on a local mock, drives HEADLESS Chromium, and
// aborts every request that is not to those two ports. Never touches production. Usage:
//   npx tsx scripts/planet-gen-guard.ts --root <live checkout> --gen 4  --expect old   (test 9: the live bundle)
//   npx tsx scripts/planet-gen-guard.ts --root .               --gen 99 --expect new   (test 10: this branch)
import { chromium, type Page } from 'playwright';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { encodeChunk } from '../src/persistence/codec';
import { guardLocalOnly, portBusy, freePort } from './lib/local-only';

const { values } = parseArgs({ options: { root: { type: 'string', default: '.' }, gen: { type: 'string', default: '99' }, expect: { type: 'string', default: 'new' }, port: { type: 'string' } } });
const ROOT = resolve(values.root!), GEN = Number(values.gen), EXPECT = values.expect as 'old' | 'new';
if (EXPECT !== 'old' && EXPECT !== 'new') throw new Error('--expect must be old or new');
const PORT = values.port ? Number(values.port) : await freePort();
const BASE = `http://localhost:${PORT}/`;
const ID = '11111111-2222-4333-8444-555555555555';
const MESSAGE = 'This world needs a newer game. Ask a grown-up to reload.';
/** Keys the menu itself writes while the kid selects and opens a world (verified on the live bundle c4ed8d3). */
const MENU_KEYS = new Set(['minicraft:v1:menu']);

const LEN = 16 * 256 * 16;
const blocks = (fill: number) => encodeChunk(new Uint16Array(LEN).fill(fill), LEN);
const C0 = blocks(1), C1 = blocks(3);
const player = { x: 260.5, y: 200, z: 260.5, yaw: 0, pitch: 0, hotbar: [1, 2, 3], selected: 0 };
const meta = (updatedAt: number, stamp: string | null) => ({ version: 3, id: ID, seed: 12345, name: 'Gen World', createdAt: 1, updatedAt, player, lights: [], mustMine: false, lastSyncedGeneration: stamp, height: 256, genVersion: GEN });
const wire = (chunk: string | null, updatedAt: number) => ({ version: 3, height: 256, genVersion: GEN, id: ID, seed: 12345, name: 'Gen World', createdAt: 1, updatedAt, player, chunks: chunk ? [{ cx: 16, cz: 16, blocks: chunk }] : [], lights: [], mustMine: false, generation: '7' });
const lk = (k: string) => `minicraft:v3:world:${ID}:${k}`;
type Fixture = { name: string; local: Record<string, string>; cloud: ReturnType<typeof wire> | null };
const FIXTURES: Fixture[] = [
	{ name: 'local only', local: { [lk('meta')]: JSON.stringify(meta(1000, null)), [lk('chunk:16:16')]: JSON.stringify({ blocks: C0 }) }, cloud: null },
	{ name: 'cloud only', local: {}, cloud: wire(C0, 1000) },
	{ name: 'both equal', local: { [lk('meta')]: JSON.stringify(meta(1000, '7')), [lk('chunk:16:16')]: JSON.stringify({ blocks: C0 }) }, cloud: wire(C0, 1000) },
	{ name: 'both, same chunks, cloud stamped', local: { [lk('meta')]: JSON.stringify(meta(1000, null)), [lk('chunk:16:16')]: JSON.stringify({ blocks: C0 }) }, cloud: { ...wire(C0, 900), lastSyncedGeneration: '7' } as ReturnType<typeof wire> },
	{ name: 'local newer, same chunks', local: { [lk('meta')]: JSON.stringify({ ...meta(2000, null), player: { ...player, x: 261.5 } }), [lk('chunk:16:16')]: JSON.stringify({ blocks: C0 }) }, cloud: wire(C0, 1000) },
	{ name: 'diverging, no stamp', local: { [lk('meta')]: JSON.stringify(meta(2000, null)), [lk('chunk:16:16')]: JSON.stringify({ blocks: C1 }) }, cloud: wire(C0, 1000) },
	{ name: 'zero chunks local', local: { [lk('meta')]: JSON.stringify(meta(1000, null)) }, cloud: null },
	{ name: 'zero chunks cloud', local: {}, cloud: wire(null, 1000) },
];

let cloud: ReturnType<typeof wire> | null = null;
let writes: string[] = [];
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': 'X-Generation' };
const api = http.createServer((req, res) => {
	let body = '';
	req.on('data', (d) => (body += d));
	req.on('end', () => {
		const u = req.url!;
		if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
		if (req.method === 'GET' && (u === '/v3/worlds' || u === '/worlds')) {
			const rows = u === '/v3/worlds' && cloud ? [{ id: cloud.id, seed: cloud.seed, name: cloud.name, createdAt: cloud.createdAt, updatedAt: cloud.updatedAt, height: 256, genVersion: GEN, generation: '7' }] : [];
			res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' }); return res.end(JSON.stringify(rows));
		}
		const m = u.match(/^\/(v3\/)?worlds\/([^/]+)$/);
		if (m && req.method === 'GET') {
			if (!m[1] || !cloud || m[2] !== cloud.id) { res.writeHead(404, CORS); return res.end(); }
			res.writeHead(200, { ...CORS, 'Content-Type': 'application/json', 'X-Generation': '7' }); return res.end(JSON.stringify(cloud));
		}
		if (m || req.method !== 'GET') { // any write, to any path (play-log POSTs included): recorded, answered 200
			writes.push(`${req.method} ${u}`);
			res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ generation: '999', updatedAt: 1 }));
		}
		res.writeHead(404, CORS); res.end();
	});
});

const dump = (p: Page) => p.evaluate(() => { const o: Record<string, string> = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; o[k] = localStorage.getItem(k)!; } return o; });
const failures: string[] = [];

// Gate 2: a leftover vite on the same port made a run silently test ANOTHER checkout. Refuse a busy port, run vite
// from the root's own binary (no npx wrapper), and fail if our vite exits before we are done.
if (await portBusy(PORT)) throw new Error(`port ${PORT} is already in use (a leftover server?): stop it with fuser -k ${PORT}/tcp`);
const viteBin = join(ROOT, 'node_modules/.bin/vite');
if (!existsSync(viteBin)) throw new Error(`${viteBin} missing (symlink node_modules into the checkout)`);
await new Promise<void>((r) => api.listen(0, '127.0.0.1', () => r()));
const API_PORT = (api.address() as import('node:net').AddressInfo).port;
const dev = spawn(viteBin, ['--port', String(PORT), '--strictPort'], { cwd: ROOT, env: { ...process.env, VITE_MINICRAFT_API_URL: `http://127.0.0.1:${API_PORT}`, VITE_MINICRAFT_MP_URL: '', VITE_MINICRAFT_MP_TOKEN: '' }, stdio: 'ignore', detached: true });
let devExited = false;
dev.on('exit', () => { devExited = true; });
const stop = async () => {
	if (!devExited) {
		try { process.kill(-dev.pid!, 'SIGTERM'); } catch { /* gone */ }
		for (let i = 0; i < 50 && !devExited; i++) await new Promise((r) => setTimeout(r, 100));
		if (!devExited) try { process.kill(-dev.pid!, 'SIGKILL'); } catch { /* gone */ } // our own vite only
	}
	api.close();
	if (await portBusy(PORT)) console.error(`WARNING: port ${PORT} still busy after stop`);
};
try {
	for (let i = 0; i < 120; i++) {
		if (devExited) throw new Error('our vite exited before serving (port taken? bad root?)');
		try { if ((await fetch(BASE)).ok) break; } catch { /* not yet */ }
		await new Promise((r) => setTimeout(r, 500));
	}
	const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
	for (const f of FIXTURES) {
		if (devExited) throw new Error('our vite exited mid-run');
		cloud = f.cloud; writes = [];
		const ctx = await browser.newContext();
		const page = await ctx.newPage();
		const offhost = await guardLocalOnly(page, [PORT, API_PORT]);
		await page.goto(BASE);
		await page.evaluate((l) => { localStorage.clear(); for (const [k, v] of Object.entries(l)) localStorage.setItem(k, v); }, f.local);
		await page.reload();
		await page.waitForSelector('#home-single', { timeout: 60_000 });
		const before = await dump(page);
		// Open the world from the Single Player list: a row click only SELECTS (menu.ts row.onclick); Play opens.
		await page.click('#home-single');
		await page.getByText('Gen World').first().click();
		await page.click('#single-play');
		await page.waitForTimeout(6000);
		const after = await dump(page);
		const text = await page.evaluate(() => document.body.innerText);
		const changed = Object.keys({ ...before, ...after }).filter((k) => !MENU_KEYS.has(k) && before[k] !== after[k]);
		const ownChunkChanged = changed.filter((k) => k.startsWith(`minicraft:v3:world:${ID}:chunk:`));
		const ownWrites = writes.filter((w) => w.includes(ID));
		if (offhost.length) failures.push(`${f.name}: blocked requests ${offhost.join(', ')}`);
		if (EXPECT === 'old') {
			// Spec test 9: the live bundle may fork or stamp, never touch this world's chunks or PUT to its id.
			if (ownChunkChanged.length) failures.push(`${f.name}: chunk keys changed: ${ownChunkChanged.join(', ')}`);
			if (ownWrites.length) failures.push(`${f.name}: wrote to the world's id: ${ownWrites.join(', ')}`);
		} else {
			if (!text.includes(MESSAGE)) failures.push(`${f.name}: message not shown`);
			if (changed.length) failures.push(`${f.name}: localStorage changed: ${changed.join(', ')}`);
			const worldWrites = writes.filter((w) => w.includes('/worlds'));
			if (worldWrites.length) failures.push(`${f.name}: API world writes: ${worldWrites.join(', ')}`);
		}
		console.log(`${f.name}: changed=[${changed.join(' ')}] writes=[${writes.join(' ')}] message=${text.includes(MESSAGE)}`);
		await ctx.close();
	}
	await browser.close();
} finally {
	await stop();
}
if (failures.length) { console.error('FAIL\n' + failures.join('\n')); process.exit(1); }
console.log('PASS');
