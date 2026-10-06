/**
 * The roads e2e leg: our own mcserver on a free port (never 8080), a scripted kid ("Noah") beside a dirt pillar he made,
 * and two "districts" that are only what the roads bot reads of a City: one `road-end` geotag each, written by two bots
 * ("DistrictA", "DistrictB") on level ground about 40 to 64 columns apart, with a natural hill and a natural lake between them
 * (`findScene`, test/roads-scene.ts). The real CLI's `roads` command runs in-process. Within the budget it must route, build
 * and verify the link and write one `link` tag that closes both ends; then
 * - a walk check by the spec's rules, over the link's own footprint, on the world as the kid's client sees it, finds a way from
 *   one end's standing cell to the other's, and a bot walks it;
 * - a second run on the same state (a new CLI process-in-process) makes zero edits and leaves the link tag as it was;
 * - nothing the bot did is within 12 of the kid's pillar, it never halted, and the kid's client sees every edit it recorded.
 *
 *   BOTS_E2E_SCRATCH=<scratch> node_modules/.bin/tsx bots/test/e2e-roads.ts   (this leg alone)
 *   BOTS_E2E_SCRATCH=<scratch> npm --prefix bots run e2e -- --only roads
 *
 * It needs the roads bot (`roadsBot`, id `roads`, in BOT_DEFS) and its `link` tag; it reads the plan only through
 * `town.elements` (their `cols` or `segment`) and `town.status`, and `town.plan.link` as an unchecked field.
 */
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BlockedError, boxOf, BotClient, isOpenRoadEnd, roadEndTag } from 'minicraft-bot';
import type { GeoTag } from 'minicraft-bot';
import { main as cliMain } from '../src/cli.js';
import type { TownHandle } from '../src/build/engine/engine.js';
import { streetCols } from '../src/build/engine/geometry.js';
import type { Town } from '../src/build/engine/state.js';
import type { Vec3 } from '../src/types.js';
import { Kid } from './kid-client.js';
import { removeBuild, scratchRoot, startServer, TOKEN } from './mcserver.js';
import { FakeWorld } from './fake-port.js';
import { buildable, dilate, findScene, groundOf, walkCheck, type Cell, type Col } from './roads-scene.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface RoadsLegCtx { check(ok: boolean, what: string): boolean; info(what: string): void }

/** Every column an element of the link covers (a `cols` list, or a segment's cross-section). */
const footprintOf = (t: Town): Col[] => t.elements.filter((e) => e.status === 'done').flatMap((e) => e.cols ?? (e.segment ? streetCols(e.segment) : []));

export async function roadsLeg(c: RoadsLegCtx, budgetMs = 1_800_000): Promise<void> {
	const server = await startServer();
	if (server.port === 8080 || server.port === 18090) throw new Error(`refusing port ${server.port}`);
	c.info(`mcserver pid ${server.pid} on ${server.url}`);
	const stateRoot = mkdtempSync(join(scratchRoot(), 'roads-state-'));
	const clients: BotClient[] = [];
	let kid: Kid | null = null;
	let handle: TownHandle | null = null;
	let cli: BotClient | null = null;
	const run = async (world: string, onTown: (h: TownHandle, cl: BotClient) => void): Promise<string[]> => {
		const lines: string[] = [];
		await cliMain(['roads', '--target', 'local', '--world', world, '--name', 'Roady'], {
			makeClient: (opts) => new BotClient({ ...opts, url: server.url }),
			stateRoot, env: {}, readFile: () => null, print: (l) => lines.push(l), onTown,
		});
		return lines;
	};
	try {
		const world = await server.createWorld('e2e-roads');
		kid = await Kid.connect({ url: server.url, token: TOKEN, world, name: 'Noah' });
		await sleep(500);
		const p = kid.pose();
		const px = Math.floor(p.x) + 2, pz = Math.floor(p.z);
		const g = kid.world.groundY(px + 0.5, pz + 0.5, p.y + 2) ?? Math.floor(p.y);
		const pillar: Vec3[] = [0, 1, 2, 3].map((i) => ({ x: px, y: g + i, z: pz }));
		for (const cell of pillar) c.check(await kid.place(cell, 'dirt'), `the kid placed his pillar cell ${cell.x},${cell.y},${cell.z}`);

		// The scene: two level road ends with a natural hill and a natural lake between them, far from the kid.
		// The area holds the one scene the planner builds on this terrain (the first pick, a lake at the foot of a steep hill, is too steep to route);
		// `buildable` checks it on the fake world, which is the server's terrain (seed 12345, gen 3).
		const fake = new FakeWorld();
		const scene = findScene(kid.world, { avoid: { x: px, z: pz }, area: { x0: 310, x1: 348, z0: 264, z1: 268 }, accept: (s) => buildable(fake, s) });
		if (!c.check(scene !== null, 'a site with a natural hill and lake between two level ends was found')) return;
		const sc = scene!;
		const hillTop = new Map(sc.hillCols.map((q) => [`${q.x},${q.z}`, q.top]));
		const wet = new Set(sc.wetCols.map((q) => `${q.x},${q.z}`));
		c.info(`scene: ends ${sc.a.x},${sc.a.y},${sc.a.z} and ${sc.b.x},${sc.b.y},${sc.b.z}; hill ${sc.hill} high over ${sc.hillCols.length} columns, lake ${sc.wet} columns`);
		const join2 = async (name: string) => {
			const cl = new BotClient({ url: server.url, token: TOKEN });
			clients.push(cl);
			const joined = await cl.connect({ world, name, skin: 'enderman' });
			return { cl, world: joined.world };
		};
		const dA = await join2('DistrictA'), dB = await join2('DistrictB');
		const endTag = (cl: BotClient, key: string, end: Cell, ap: Cell, dir: 'e' | 'w', town: string) =>
			cl.tag(roadEndTag({ box: boxOf([[end.x, end.y, end.z]]), key, segment: 'h0-0', dir, approach: [ap.x, ap.y, ap.z], open: true, data: { town } }));
		const endA = await endTag(dA.cl, 'tnA/street-h0-0/end-e', sc.a, sc.approachA, 'e', 'tnA');
		const endB = await endTag(dB.cl, 'tnB/street-h0-0/end-w', sc.b, sc.approachB, 'w', 'tnB');
		c.check(endA.id !== endB.id && endA.tagger !== endB.tagger, 'two districts, two taggers, one open road end each');

		const lines = await run(world, (h, cl) => {
			handle = h;
			cli = cl;
		});
		const h = handle as TownHandle | null;
		if (!c.check(h !== null, `the CLI started the roads bot: ${lines.join(' | ')}`) || !h) return;
		// Through a bot's client: the server sends invisible tags (every road end and link is one) to bots only, never to the kid.
		const geo = dA.world.geotags;
		await geo.ready;
		const links = () => geo.query({ type: 'link' });
		const t0 = Date.now();
		let lastInfo = 0;
		while (Date.now() - t0 < budgetMs && links().length === 0) {
			await sleep(2000);
			if (Date.now() - lastInfo > 30_000) {
				lastInfo = Date.now();
				c.info(`${Math.round((Date.now() - t0) / 1000)} s: ${h.stats.current}; placed ${h.stats.placed}, cleared ${h.stats.cleared}, refused ${h.stats.refused}, failed ${h.stats.failed}`);
			}
		}
		await h.tagsIdle();
		const secs = Math.round((Date.now() - t0) / 1000);
		// The link tag is written in the completion step: give the district its `done` status a minute to follow.
		for (let i = 0; i < 60 && h.file.town?.status !== 'done'; i++) await sleep(1000);
		const t = h.file.town;
		c.info(`link: ${t ? t.elements.map((e) => `${e.id} ${e.status} ${e.placed}+${e.cleared}/${e.ops?.length ?? '?'}`).join('; ') : 'no plan'}`);
		if (!c.check(!!t, 'a link was planned') || !t) return;
		const link = links();
		c.check(link.length === 1, `exactly one link tag was written, in ${secs} s (${link.length})`);
		const lk: GeoTag | undefined = link[0];
		c.check(!!lk && lk.data.refs instanceof Array && new Set(lk.data.refs as number[]).size === 2 && (lk.data.refs as number[]).includes(endA.id) && (lk.data.refs as number[]).includes(endB.id), `the link joins both ends (refs ${JSON.stringify(lk?.data.refs)})`);
		c.check(!!lk && typeof lk.key === 'string' && lk.key.endsWith('/link'), `its key is <town>/<last element>/link (${lk?.key})`);
		const view = { geotags: geo };
		const fresh = (id: number) => geo.get(id)!;
		c.check(!isOpenRoadEnd(view, fresh(endA.id)) && !isOpenRoadEnd(view, fresh(endB.id)), 'both ends read closed (a link references them)');
		c.check(t.status === 'done', `the link is done (${t.status})`);
		const abandoned = t.elements.filter((e) => e.status === 'abandoned').map((e) => `${e.id}: ${e.why}`);
		c.check(abandoned.length === 0, `nothing abandoned (${abandoned.join('; ')})`);
		c.check(t.elements.every((e) => e.skipped === 0), 'nothing skipped');
	c.check(t.elements.some((e) => /bridge/.test(e.id) && e.status === 'done' && e.placed > 0), 'the link has a bridge element, built (the lake is crossed, not skirted)');

		// The walk check: on the world the kid's client sees, by the spec's rules, over the link's own footprint (3 columns of margin).
		await sleep(1500);
		const foot = dilate(footprintOf(t), 3);
		const path = walkCheck(kid.world, foot, sc.approachA, sc.approachB);
		if (c.check(path !== null, 'a walk exists from one end\'s standing cell to the other\'s, by the walk rules, along the link')) {
			const steps = path!;
			const bridge = steps.filter((s) => wet.has(`${s.x},${s.z}`)).length;
			const tunnel = steps.filter((s) => (hillTop.get(`${s.x},${s.z}`) ?? Infinity) - s.y > 2).length;
			c.info(`walk: ${steps.length} cells, highest ${Math.max(...steps.map((s) => s.y))}, ${bridge} over the lake's columns, ${tunnel} inside the hill's columns (below its old top by more than 2)`);
			// A bot walks it, three cells at a time (the SDK walks straight lines and refuses what blocks it).
			const w = await join2('Walker');
			w.cl.move({ x: sc.approachA.x + 0.5, y: sc.approachA.y, z: sc.approachA.z + 0.5, yaw: 0, pitch: 0 });
			await sleep(500);
			let blocked = '';
			for (let i = 3; i < steps.length + 3 && !blocked; i += 3) {
				const s = steps[Math.min(i, steps.length - 1)];
				try {
					await w.cl.walkTo({ x: s.x + 0.5, z: s.z + 0.5 });
				} catch (err) {
					blocked = err instanceof BlockedError ? `blocked before ${s.x},${s.y},${s.z}` : String(err);
				}
			}
			const end = w.cl.pose();
			c.check(blocked === '' && Math.hypot(end.x - (sc.approachB.x + 0.5), end.z - (sc.approachB.z + 0.5)) < 1.5, `a bot walked the link from end to end (${blocked || `at ${end.x.toFixed(1)}, ${end.z.toFixed(1)}`})`);
			const col = groundOf(kid.world, sc.approachB.x, sc.approachB.z);
			c.info(`far end ground ${col.y}`);
		}

		// What it touched.
		const logDir = join(stateRoot, 'logs', 'local', world);
		const log = readdirSync(logDir).map((f) => readFileSync(join(logDir, f), 'utf8')).join('');
		c.check(!log.includes('EDITS-HALTED'), 'the tripwire never halted the bot');
		c.check(!log.includes('"k":"error"'), 'no error');
		c.check(!log.includes('"k":"geotags-off"'), 'tagging was never switched off');
		const cells = Object.entries(h.file.owned).map(([k, v]) => [...k.split(',').map(Number), v] as [number, number, number, number]);
		const nearPillar = cells.filter(([x, , z]) => Math.max(Math.abs(x - px), Math.abs(z - pz)) <= 12);
		c.check(nearPillar.length === 0, `nothing edited within 12 of the kid's pillar (${nearPillar.length} of ${cells.length})`);
		c.check(pillar.every((q) => kid!.world.blockName(kid!.world.getBlock(q.x, q.y, q.z)) === 'dirt'), 'the pillar is intact');
		const seen = cells.filter(([x, y, z, v]) => kid!.world.getBlock(x, y, z) === v).length;
		c.check(seen === cells.length, `the kid's client sees every edit the bot recorded (${seen}/${cells.length})`);

		// A second run on the same state: no new work, the link tag untouched.
		const before = { n: cells.length, id: lk?.id, rev: lk?.rev };
		await Promise.race([h.stop(), sleep(5000)]);
		(cli as BotClient | null)?.close();
		handle = null;
		cli = null;
		await sleep(1000);
		let h2: TownHandle | null = null;
		const lines2 = await run(world, (hh, cl) => {
			h2 = hh;
			cli = cl;
		});
		const second = h2 as TownHandle | null;
		if (c.check(second !== null, `the second run started: ${lines2.join(' | ')}`) && second) {
			handle = second;
			await sleep(90_000);
			await second.tagsIdle();
			c.info(`second run after 90 s: ${second.stats.current}; placed ${second.stats.placed}, cleared ${second.stats.cleared}`);
			c.check(second.stats.placed === 0 && second.stats.cleared === 0, `the second run made zero edits (${second.stats.placed} placed, ${second.stats.cleared} cleared)`);
			c.check(Object.keys(second.file.owned).length === before.n, `its state owns the same cells (${Object.keys(second.file.owned).length}/${before.n})`);
			const again = links();
			c.check(again.length === 1 && again[0].id === before.id && again[0].rev === before.rev, `the link tag is the same tag at the same revision (id ${again[0]?.id}, rev ${again[0]?.rev}; was ${before.id}, ${before.rev})`);
		}
	} finally {
		const h = handle as TownHandle | null;
		if (h) await Promise.race([h.stop(), sleep(5000)]);
		(cli as BotClient | null)?.close();
		for (const cl of clients) cl.close();
		kid?.close();
		await server.stop();
	}
}

// Run alone: `tsx bots/test/e2e-roads.ts`.
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
	let ok = true;
	const ctx: RoadsLegCtx = {
		check: (v, what) => {
			console.log(`   ${v ? 'ok  ' : 'FAIL'} ${what}`);
			if (!v) ok = false;
			return v;
		},
		info: (what) => console.log(`   info ${what}`),
	};
	roadsLeg(ctx)
		.catch((e: unknown) => {
			ok = false;
			console.error(e);
		})
		.finally(() => {
			removeBuild();
			console.log(ok ? 'PASS roads' : 'FAIL roads');
			process.exit(ok ? 0 : 1);
		});
}
