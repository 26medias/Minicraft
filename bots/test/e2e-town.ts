/**
 * The town e2e leg: our own mcserver on a free port, a scripted kid ("Noah") beside a dirt pillar he made, and the
 * real CLI's `town` command run in-process (its client pointed at our server). Within 15 minutes the bot must pave the
 * plaza, build the well, the streets and at least one whole building, never halt, and leave the kid's pillar and its surroundings
 * alone; what it built must be on the server as the kid sees it.
 *
 *   BOTS_E2E_SCRATCH=<scratch> node_modules/.bin/tsx bots/test/e2e-town.ts   (this leg alone)
 */
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BotClient } from 'minicraft-bot';
import { main as cliMain } from '../src/cli.js';
import type { TownHandle } from '../src/build/engine/engine.js';
import type { Vec3 } from '../src/types.js';
import { Kid } from './kid-client.js';
import { removeBuild, scratchRoot, startServer, TOKEN } from './mcserver.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface TownLegCtx { check(ok: boolean, what: string): boolean; info(what: string): void }

export async function townLeg(c: TownLegCtx, budgetMs = 900_000): Promise<void> {
	const server = await startServer();
	if (server.port === 8080 || server.port === 18090) throw new Error(`refusing port ${server.port}`);
	c.info(`mcserver pid ${server.pid} on ${server.url}`);
	const stateRoot = mkdtempSync(join(scratchRoot(), 'town-state-'));
	let kid: Kid | null = null;
	let handle: TownHandle | null = null;
	let client: BotClient | null = null;
	try {
		const world = await server.createWorld('e2e-town');
		kid = await Kid.connect({ url: server.url, token: TOKEN, world, name: 'Noah' });
		await sleep(500);
		const p = kid.pose();
		const px = Math.floor(p.x) + 2, pz = Math.floor(p.z);
		const g = kid.world.groundY(px + 0.5, pz + 0.5, p.y + 2) ?? Math.floor(p.y);
		const pillar: Vec3[] = [0, 1, 2, 3].map((i) => ({ x: px, y: g + i, z: pz }));
		for (const cell of pillar) c.check(await kid.place(cell, 'dirt'), `the kid placed his pillar cell ${cell.x},${cell.y},${cell.z}`);
		const lines: string[] = [];
		await cliMain(['town', '--target', 'local', '--world', world, '--name', 'Mason'], {
			makeClient: (opts) => new BotClient({ ...opts, url: server.url }),
			stateRoot, env: {}, readFile: () => null, print: (l) => lines.push(l),
			onTown: (h, cl) => {
				handle = h;
				client = cl;
			},
		});
		const h = handle as TownHandle | null;
		if (!c.check(h !== null, `the CLI started the town bot: ${lines.join(' | ')}`) || !h) return;
		const t0 = Date.now();
		let lastInfo = 0;
		const doneEls = () => h.file.town?.elements.filter((e) => e.status === 'done').length ?? 0;
		const buildingDone = () => h.file.town?.elements.some((e) => e.kind === 'building' && e.status === 'done') ?? false;
		while (Date.now() - t0 < budgetMs && !buildingDone()) {
			await sleep(2000);
			if (Date.now() - lastInfo > 30_000) {
				lastInfo = Date.now();
				c.info(`${Math.round((Date.now() - t0) / 1000)} s: ${h.stats.current}; placed ${h.stats.placed}, cleared ${h.stats.cleared}, refused ${h.stats.refused}, failed ${h.stats.failed}`);
			}
		}
		const secs = Math.round((Date.now() - t0) / 1000);
		const t = h.file.town;
		c.info(`town: ${t ? `${t.style}, ${t.plan.buildings.length} buildings; ${t.elements.map((e) => `${e.id} ${e.status} ${e.placed}+${e.cleared}/${e.ops?.length ?? '?'}`).join('; ')}` : 'none'}`);
		if (!c.check(!!t, 'a town was planned') || !t) return;
		c.check(t.plan.buildings.length >= 5, `≥ 5 buildings planned (${t.plan.buildings.length}: ${t.plan.buildings.map((b) => b.kind).join(', ')})`);
		c.check(t.elements[0].status === 'done' && t.elements[1].status === 'done', 'the plaza and the well are done');
		c.check(buildingDone(), `a whole building finished in ${secs} s (${doneEls()} pieces done)`);
		const abandoned = h.file.town?.elements.filter((e) => e.status === 'abandoned').map((e) => `${e.id}: ${e.why}`) ?? [];
		c.check(abandoned.length === 0, `nothing abandoned (${abandoned.join('; ')})`);
		const logDir = join(stateRoot, 'logs', 'local', world);
		const log = readdirSync(logDir).map((f) => readFileSync(join(logDir, f), 'utf8')).join('');
		c.check(!log.includes('EDITS-HALTED'), 'the tripwire never halted the bot');
		const cells = Object.entries(h.file.owned).map(([k, v]) => [...k.split(',').map(Number), v] as [number, number, number, number]);
		const nearPillar = cells.filter(([x, y, z]) => pillar.some((q) => Math.max(Math.abs(q.x - x), Math.abs(q.y - y), Math.abs(q.z - z)) <= 1));
		c.check(nearPillar.length === 0, `nothing edited on or next to the kid's pillar (${nearPillar.length} of ${cells.length})`);
		c.check(pillar.every((q) => kid!.world.blockName(kid!.world.getBlock(q.x, q.y, q.z)) === 'dirt'), 'the pillar is intact');
		const pc = { x: (t.plan.box.x0 + t.plan.box.x1) / 2, z: (t.plan.box.z0 + t.plan.box.z1) / 2 };
		for (const b of t.plan.buildings) {
			const cx = (b.box.x0 + b.box.x1) / 2, cz = (b.box.z0 + b.box.z1) / 2;
			if (Math.hypot(cx - px, cz - pz) < 12) c.check(false, `${b.kind} lot ${Math.hypot(cx - px, cz - pz).toFixed(1)} from the pillar`);
		}
		c.info(`town centre ${t.plan.centre.x},${t.plan.centre.z}; box centre ${pc.x},${pc.z}; pillar ${px},${pz}`);
		await sleep(1000);
		const seen = cells.filter(([x, y, z, v]) => kid!.world.getBlock(x, y, z) === v).length;
		c.check(seen === cells.length, `the kid's client sees every edit the bot recorded (${seen}/${cells.length})`);
		const shared = readFileSync(join(stateRoot, 'shared', 'local', world, 'bot-cells.jsonl'), 'utf8').trim().split('\n');
		c.check(shared.length === h.stats.placed + h.stats.cleared, `every edit is in the shared registry (${shared.length}/${h.stats.placed + h.stats.cleared})`);
	} finally {
		const h = handle as TownHandle | null;
		if (h) await Promise.race([h.stop(), sleep(5000)]);
		(client as BotClient | null)?.close();
		kid?.close();
		await server.stop();
	}
}

// Run alone: `tsx bots/test/e2e-town.ts`.
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
	let ok = true;
	const ctx: TownLegCtx = {
		check: (v, what) => {
			console.log(`   ${v ? 'ok  ' : 'FAIL'} ${what}`);
			if (!v) ok = false;
			return v;
		},
		info: (what) => console.log(`   info ${what}`),
	};
	townLeg(ctx)
		.catch((e: unknown) => {
			ok = false;
			console.error(e);
		})
		.finally(() => {
			removeBuild();
			console.log(ok ? 'PASS town' : 'FAIL town');
			process.exit(ok ? 0 : 1);
		});
}
