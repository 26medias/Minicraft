/**
 * The estate e2e leg (the Mansion and Roman bots): our own mcserver on a free port, a scripted kid ("Noah"), and the
 * real CLI's `mansion` or `roman` command run in-process. Within its budget the bot must plan a district, flatten it with
 * blasts and lay its first building at super-human speed in placeMany batches; it never halts, and everything it
 * recorded is on the server as the kid sees it.
 *
 *   BOTS_E2E_SCRATCH=<scratch> node_modules/.bin/tsx bots/test/e2e-estate.ts [mansion|roman]   (this leg alone)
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

export interface EstateLegCtx { check(ok: boolean, what: string): boolean; info(what: string): void }

export async function estateLeg(c: EstateLegCtx, bot: 'mansion' | 'roman', budgetMs = 900_000): Promise<void> {
	const server = await startServer();
	if (server.port === 8080 || server.port === 18090) throw new Error(`refusing port ${server.port}`);
	c.info(`mcserver pid ${server.pid} on ${server.url}`);
	const stateRoot = mkdtempSync(join(scratchRoot(), `${bot}-state-`));
	let kid: Kid | null = null;
	let handle: TownHandle | null = null;
	let client: BotClient | null = null;
	try {
		const world = await server.createWorld(`e2e-${bot}`);
		kid = await Kid.connect({ url: server.url, token: TOKEN, world, name: 'Noah' });
		await sleep(500);
		const lines: string[] = [];
		await cliMain([bot, '--target', 'local', '--world', world, '--name', 'Builder'], {
			makeClient: (opts) => new BotClient({ ...opts, url: server.url }),
			stateRoot, env: {}, readFile: () => '', print: (l) => lines.push(l),
			onTown: (h, cl) => {
				handle = h;
				client = cl;
			},
		});
		const h = handle as TownHandle | null;
		if (!c.check(h !== null, `the CLI started the ${bot} bot: ${lines.join(' | ')}`) || !h) return;
		const t0 = Date.now();
		let lastInfo = 0;
		const firstBuilding = () => h.file.town?.elements.find((e) => e.kind === 'building');
		while (Date.now() - t0 < budgetMs && firstBuilding()?.status !== 'done') {
			await sleep(2000);
			if (Date.now() - lastInfo > 30_000) {
				lastInfo = Date.now();
				c.info(`${Math.round((Date.now() - t0) / 1000)} s: ${h.stats.current}; placed ${h.stats.placed}, cleared ${h.stats.cleared}`);
			}
		}
		const t = h.file.town;
		if (!c.check(!!t, 'a district was planned') || !t) return;
		const b = firstBuilding();
		c.info(`district: ${t.style}, ${t.plan.buildings.map((x) => x.kind).join(', ')}; first building ${b?.kind} ${b?.placed} placed in ${Math.round((Date.now() - t0) / 1000)} s`);
		c.check(b?.status === 'done', `its first building was finished (${b?.kind}: ${b?.status}, ${b?.placed} placed, ${b?.skipped} skipped)`);
		const logDir = join(stateRoot, 'logs', 'local', world);
		const log = readdirSync(logDir).map((f) => readFileSync(join(logDir, f), 'utf8')).join('');
		const batches = log.split('\n').filter((l) => l.includes('"k":"place-batch"')).length;
		c.check(batches >= 10, `it built in placeMany batches (${batches})`);
		c.check(!log.includes('EDITS-HALTED'), 'the tripwire never halted the bot');
		c.check(!log.includes('"k":"error"'), 'no error');
		await sleep(1500);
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

// Run alone: `tsx bots/test/e2e-estate.ts [mansion|roman]`.
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
	const bot = process.argv[2] === 'roman' ? 'roman' : 'mansion';
	let ok = true;
	const ctx: EstateLegCtx = {
		check: (v, what) => {
			console.log(`   ${v ? 'ok  ' : 'FAIL'} ${what}`);
			if (!v) ok = false;
			return v;
		},
		info: (what) => console.log(`   info ${what}`),
	};
	estateLeg(ctx, bot)
		.catch((e: unknown) => {
			ok = false;
			console.error(e);
		})
		.finally(() => {
			removeBuild();
			console.log(ok ? `PASS ${bot}` : `FAIL ${bot}`);
			process.exit(ok ? 0 : 1);
		});
}
