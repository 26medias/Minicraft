/**
 * The Smart City e2e leg: our own mcserver on a free port, a scripted kid ("Noah"), and the real CLI's `smartcity`
 * command run in-process with --brain jev and every engine call failing, so each question falls back to the rules.
 * Within its budget the bot must plan a district (logging its decision lines), blast and pave its first avenues, and put
 * up most of its first building; it never halts, and everything it recorded is on the server as the kid sees it.
 *
 *   BOTS_E2E_SCRATCH=<scratch> node_modules/.bin/tsx bots/test/e2e-smartcity.ts   (this leg alone)
 */
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BotClient } from 'minicraft-bot';
import { main as cliMain } from '../src/cli.js';
import type { TownHandle } from '../src/build/engine/engine.js';
import { Kid } from './kid-client.js';
import { removeBuild, scratchRoot, startServer, TOKEN } from './mcserver.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface SmartCityLegCtx { check(ok: boolean, what: string): boolean; info(what: string): void }

export async function smartCityLeg(c: SmartCityLegCtx, budgetMs = 900_000): Promise<void> {
	const server = await startServer();
	if (server.port === 8080 || server.port === 18090) throw new Error(`refusing port ${server.port}`);
	c.info(`mcserver pid ${server.pid} on ${server.url}`);
	const stateRoot = mkdtempSync(join(scratchRoot(), 'smartcity-state-'));
	let kid: Kid | null = null;
	let handle: TownHandle | null = null;
	let client: BotClient | null = null;
	try {
		const world = await server.createWorld('e2e-smartcity');
		kid = await Kid.connect({ url: server.url, token: TOKEN, world, name: 'Noah' });
		await sleep(500);
		const lines: string[] = [];
		const failFetch = (async () => {
			throw new Error('engine unavailable (e2e)');
		}) as unknown as typeof fetch;
		await cliMain(['smartcity', '--target', 'local', '--world', world, '--name', 'Planner', '--brain', 'jev'], {
			makeClient: (opts) => new BotClient({ ...opts, url: server.url }),
			stateRoot, env: {}, readFile: () => 'JEV_API_KEY=e2e-not-a-key\n', print: (l) => lines.push(l), fetchImpl: failFetch,
			onTown: (h, cl) => {
				handle = h;
				client = cl;
			},
		});
		const h = handle as TownHandle | null;
		if (!c.check(h !== null, `the CLI started the smart city bot: ${lines.join(' | ')}`) || !h) return;
		const t0 = Date.now();
		let lastInfo = 0;
		const firstBuilding = () => h.file.town?.elements.find((e) => e.kind === 'building');
		const progressed = () => (firstBuilding()?.placed ?? 0) >= 200 || firstBuilding()?.status === 'done';
		while (Date.now() - t0 < budgetMs && !progressed()) {
			await sleep(2000);
			if (Date.now() - lastInfo > 30_000) {
				lastInfo = Date.now();
				c.info(`${Math.round((Date.now() - t0) / 1000)} s: ${h.stats.current}; placed ${h.stats.placed}, cleared ${h.stats.cleared}`);
			}
		}
		const t = h.file.town;
		if (!c.check(!!t, 'a district was planned') || !t) return;
		c.info(`district: ${t.style}, ${t.plan.grid?.n}x${t.plan.grid?.n}, ${t.plan.buildings.map((b) => b.kind).join(', ')}`);
		c.check(t.plan.buildings.length >= 3, `≥ 3 buildings planned (${t.plan.buildings.length})`);
		c.check(progressed(), `its first building got going (${firstBuilding()?.kind} ${firstBuilding()?.placed} placed, ${firstBuilding()?.status})`);
		const logDir = join(stateRoot, 'logs', 'local', world);
		const log = readdirSync(logDir).map((f) => readFileSync(join(logDir, f), 'utf8')).join('');
		const decisions = log.split('\n').filter((l) => l.includes('"k":"decision"'));
		c.check(decisions.length >= 2, `decision lines logged (${decisions.length})`);
		c.check(decisions.every((l) => l.includes('"fallback":true')), 'every decision fell back (the engine is down)');
		c.check(!log.includes('EDITS-HALTED'), 'the tripwire never halted the bot');
		c.check(log.includes('"k":"blast"'), 'it flattened with blasts');
		await sleep(1000);
		const cells = Object.entries(h.file.owned).map(([k, v]) => [...k.split(',').map(Number), v] as [number, number, number, number]);
		const seen = cells.filter(([x, y, z, v]) => kid!.world.getBlock(x, y, z) === v).length;
		c.check(seen === cells.length, `the kid's client sees every edit the bot recorded (${seen}/${cells.length})`);
	} finally {
		const h = handle as TownHandle | null;
		if (h) await Promise.race([h.stop(), sleep(5000)]);
		(client as BotClient | null)?.close();
		kid?.close();
		await server.stop();
	}
}

// Run alone: `tsx bots/test/e2e-smartcity.ts`.
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
	let ok = true;
	const ctx: SmartCityLegCtx = {
		check: (v, what) => {
			console.log(`   ${v ? 'ok  ' : 'FAIL'} ${what}`);
			if (!v) ok = false;
			return v;
		},
		info: (what) => console.log(`   info ${what}`),
	};
	smartCityLeg(ctx)
		.catch((e: unknown) => {
			ok = false;
			console.error(e);
		})
		.finally(() => {
			removeBuild();
			console.log(ok ? 'PASS smartcity' : 'FAIL smartcity');
			process.exit(ok ? 0 : 1);
		});
}
