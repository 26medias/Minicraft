/**
 * The build engine: runs any build bot (bots/<id>.ts) from plan to finished district. It asks the bot's planner where
 * and what (planners/), then puts every element up edit by edit: flies within reach, judges each edit (judgeSafety /
 * checkPlace, the kid rules, the stop signal, never water), flattens with blasts when the bot may, counts every edit
 * in a Tripwire, and saves its progress so a restart resumes. Planners never edit; selectors never move; nothing here
 * knows which bot it runs.
 */
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { blockId, boxContains, type GeoBox } from 'minicraft-bot';
import { inBodyBox } from '../../body/guard.js';
import { StopSignal } from '../../body/stop-signal.js';
import type { Body, WorldView } from '../../port.js';
import type { Vec3 } from '../../types.js';
import type { Action } from '../../brain2/types.js';
import { Ownership } from '../../brain2/ownership.js';
import { judgeSafety, Tripwire, type KidPos, type Verdict } from '../../brain2/safety.js';
import { LIMITS } from '../../brain2/data/limits.data.js';
import { routeTop } from '../../brain2/behaviours/site-search.js';
import { checkPlace, eyeDist, PLACE_MAX } from '../../builder/builder.js';
import { readBuilderRecords } from '../../decorator/decor.js';
import { planAvoidBoxes } from '../../foreman/plan-file.js';
import { ascend, bodyFits, flyLeg, landingFor, navigate, nearestOpenSky, openSky, StuckWatchdog } from '../../nav/navigate.js';
import { pickWanderSpot, wanderer } from '../../nav/wander.js';
import type { SharedCells } from '../../shared/bot-cells.js';
import { drive, LagMonitor, Slicer } from '../../shared/slice.js';
import { idlePaused, PresenceGate, type WhenMode } from '../../shared/when.js';
import { blueprintOf } from '../library/registry.js';
import { STYLE_FAMILIES, styleBlocksOf, type TownStyle } from '../library/styles.data.js';
import type { BotDef } from '../bots/bot.js';
import { BOT_DEFS } from '../bots/index.js';
import type { SearchCtx } from '../planners/planner.js';
import { rulesSelector, type Selector } from '../selectors/selector.js';
import { ck, streetCols, type Box, type Col } from './geometry.js';
import { KID_BUILD_GAP, LenientOwnership, nearBuild, type KidBuild } from './kid-builds.js';
import { buildingOps, contained, floorColsOf, lampOps, LIQUID_NAMES, waterFillOps, type Op } from './ops.js';
import { backoffBook, loadTownFile, nearKidOf, saveTownFile, type Town, type TownElement, type TownFile } from './state.js';
import { createTagger, type Tagger } from './tagging.js';
import { KidMap, lotProblem, Terrain } from './terrain.js';

/** How far beyond a city's box its kid builds are looked for (and get a path: planners/city.ts LINK_RANGE). */
const LINK_RANGE = 40;

/** How far past an element's own columns a road bot (anchor 'end') looks for Noah's builds and kid cells. */
export const ELEMENT_REACH = 24;

/** Reach used to decide whether to move: a little under PLACE_MAX. */
const REACH = 4.4;

const WAIT_LIMIT = 40;

/** How often a city looks again for Noah's builds, and how far from its box one gets a path. */
export const REFRESH_MS = 60_000;

/** At most this many cells per flattening blast, its fuse, and how far every player must be from it. */
export const BLAST_BATCH = 400;

/** A fast-building bot's blasts (its lots are huge): bigger, still one batched edit each. */
export const FAST_BLAST_BATCH = 1200;

export const BLAST_FUSE_MS = 1500;

export const BLAST_CLEAR = 16;

/** The gap a district keeps from every other district (a packed bot's: PACKED_GAP). */
export const DISTRICT_GAP = 8;

export const PACKED_GAP = 3;

/** How long an element whose blast a player blocks is set aside while the bot builds the rest (then tried again). */
/** How far from where it stood a bot that found no place goes to idle (its own direction, from its name). */
export const IDLE_OFFSET = 8;

/** How far from the spawn a bot with nothing to search beside roams after a failed search. */
export const ROAM_MIN = 120;

export const ROAM_MAX = 300;

export const HOLD_MS = 5 * 60_000;

/** Once everything else is built, an element held this long (a player stays by it) is given up: the place is finished. */
export const HOLD_GIVE_UP_MS = 30 * 60_000;

/**
 * With placeMany (a bot whose def has fastBuild): at most this many placements per batch, and the pause after each.
 * A batch is one edit for the Tripwire's rate, so batches are paced like single edits (EDIT_GAP_MIN_MS): faster trips it.
 */
export const PLACE_BATCH = 300;

export const PLACE_BATCH_MS = LIMITS.EDIT_GAP_MIN_MS;

const UNREACHABLE_LIMIT = 12;

export interface TownOpts {
	when?: WhenMode;
	name: string; body: Body; world: WorldView; spawn: Vec3;
	noEdits: boolean; statePath: string;
	/** The builder bots' records of this world: their builds are avoided. */
	builderDir?: string;
	/** The foreman's shared plan: its area is avoided. */
	planPath?: string;
	log: (o: Record<string, unknown>) => void; status?: (line: string) => void;
	rng: () => number; clock?: () => number; paceMs?: number; statusEveryMs?: number;
	/** The wait after a plan that found no place (default 60 s, doubling after each failure up to 16×; tests shorten it). */
	retryMs?: number;
	known: ReadonlySet<string>;
	/** Which bot this is: its planner, kid rules, style family, anchor, state dir (bots/<id>.ts). */
	def: BotDef;
	/** How the bot makes its choices (rules, or Jev with a rules fallback). Default: rules. */
	selector?: Selector;
	shared?: SharedCells | null;
	/** The plaza search's radii around the anchor (defaults 20..90). */
	minRadius?: number; maxRadius?: number;
	/**
	 * Breaks many cells as one edit (BotClient.breakMany, injected by the CLI): with it, a city clears each lot in
	 * flattening blasts instead of block by block, and may cut far deeper hills.
	 */
	breakMany?: (cells: ReadonlyArray<{ x: number; y: number; z: number; expect?: number }>) => Promise<Array<{ x: number; y: number; z: number }>>;
	/**
	 * Places many blocks as one edit (BotClient.placeMany, injected by the CLI for a bot whose def has fastBuild): with
	 * it, the bot lays each element's blocks in batches (every cell judged as a single place would be) at super-human
	 * speed, instead of block by block.
	 */
	placeMany?: (cells: ReadonlyArray<{ x: number; y: number; z: number; name: string; expect?: number }>) => Promise<Array<{ x: number; y: number; z: number; name: string }>>;
	/**
	 * The world's kingdoms (BotClient.kingdoms, injected by the CLI; docs/kingdoms.md): protected like Noah's builds.
	 * Nothing is planned within KID_BUILD_GAP of a kingdom's box, and an op inside one is skipped. Absent: no kingdoms.
	 */
	kingdoms?: () => ReadonlyArray<{ box: GeoBox }>;
	/** A style by name instead of the drawn one (tests). */
	style?: string;
}

export interface TownStats { placed: number; cleared: number; refused: number; failed: number; built: number; abandoned: number; current: string }

export interface TownHandle {
	stop(): Promise<void>; stats: TownStats; file: TownFile; done: Promise<void>;
	/** Resolves when the geotag work queued so far has run (tests; it never blocks the build). */
	tagsIdle(): Promise<void>;
}

/** `w`, with cell `c` read as air: a fill of a water cell is judged exactly as a place into air there would be. */
export function asAir(w: WorldView, c: Vec3): WorldView {
	return {
		getBlock: (x, y, z) => (x === c.x && y === c.y && z === c.z ? 0 : w.getBlock(x, y, z)),
		blockName: (id) => w.blockName(id), isSolid: (id) => w.isSolid(id), isLiquid: (id) => w.isLiquid(id),
		groundY: (x, z, n) => w.groundY(x, z, n), raycast: (o, d, m) => w.raycast(o, d, m), generatedBlock: (x, y, z) => w.generatedBlock(x, y, z),
		isEdited: (x, y, z) => w.isEdited(x, y, z), editedCellsInChunk: (cx, cz) => w.editedCellsInChunk(cx, cz),
		get mustMine() {
			return w.mustMine;
		},
	};
}

export function runBuildBot(o: TownOpts): TownHandle {
	const planner = o.def.planner();
	const selector = o.selector ?? rulesSelector;
	const clock = o.clock ?? (() => Date.now());
	const wd = StuckWatchdog.for(o.body, o.world);
	wd.log = (e) => o.log({ ...e, t: clock() });
	const wand = wanderer(o.body, o.world, { rng: o.rng, clock, log: o.log });
	const gate = new PresenceGate({ mode: o.when ?? 'always', players: () => o.body.players(), clock, log: (e) => o.log({ ...e, t: clock() }) });
	const paused = () => gate.paused();
	const pace = o.paceMs ?? 650;
	const file = loadTownFile(o.statePath);
	const backoff = backoffBook(file, clock);
	// A city lets a kid help (kid-builds.ts): only his real builds are kid cells; it never pauses when he breaks a block.
	const lenient = planner.kidRules === 'lenient' ? new LenientOwnership(o.world, () => file.owned, o.shared ? () => o.shared!.cells() : undefined) : null;
	const own: Ownership = lenient ?? new Ownership(o.world, () => file.owned, o.shared ? () => o.shared!.cells() : undefined);
	const kidDist = lenient ? KID_BUILD_GAP : LIMITS.SITE_KID_DIST;
	const what = o.def.what;
	/** A cell inside a kingdom: no bot may edit it (the server would deny it, and the SDK already refuses it). */
	const inKingdom = (x: number, y: number, z: number) => (o.kingdoms?.() ?? []).some((k) => boxContains(k.box, x, y, z));
	let kidBuilds: KidBuild[] = [];
	let builtAt = -Infinity;
	/** Finds Noah's builds again (at most every REFRESH_MS unless forced), around `centre`. */
	const refreshBuilds = (centre: Col, r: number, force = false) => {
		if (!lenient || (!force && builtAt !== -Infinity && clock() - builtAt < REFRESH_MS)) return;
		kidBuilds = lenient.refresh(o.world, centre, r);
		builtAt = clock();
	};
	/**
	 * Where an element's look-out for Noah's builds is centred and how far it reaches: the district for most bots; for a
	 * road bot (anchor 'end', whose plan box is one cell, the road may run 160 blocks) the element's own columns and
	 * ELEMENT_REACH around them.
	 */
	const lookOuts = new WeakMap<TownElement, { centre: Col; r: number }>();
	const refreshAround = (t: Town, e: TownElement, cityR: number, force = false) => {
		let s = lookOuts.get(e);
		if (!s) {
			const cols = o.def.anchor === 'end' ? elementCols(e) : [];
			if (cols.length) {
				const x0 = Math.min(...cols.map((c) => c.x)), x1 = Math.max(...cols.map((c) => c.x));
				const z0 = Math.min(...cols.map((c) => c.z)), z1 = Math.max(...cols.map((c) => c.z));
				s = { centre: { x: Math.round((x0 + x1) / 2), z: Math.round((z0 + z1) / 2) }, r: Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2) + ELEMENT_REACH };
				lookOuts.set(e, s);
			}
		}
		refreshBuilds(s?.centre ?? t.plan.centre, s?.r ?? cityR, force);
	};
	const stop = new StopSignal(LIMITS.STOP_SIGNAL_MS);
	const trip = new Tripwire();
	const stats: TownStats = { placed: 0, cleared: 0, refused: 0, failed: 0, built: 0, abandoned: 0, current: 'starting' };
	const blasting = o.def.blasting && !!o.breakMany;
	const lotLimits = planner.lotLimits(blasting);
	const family = STYLE_FAMILIES[o.def.family] ?? [];
	const styles: TownStyle[] = family.filter((s) => styleBlocksOf(s).every((b) => o.known.has(b)));
	if (styles.length === 0) throw new Error(`no ${o.def.family} style has only known blocks`);
	let stopped = false;
	let lastEditT: number | null = null;
	const wakers = new Set<() => void>();
	const sleep = (ms: number) => new Promise<void>((res) => {
		if (stopped) return res();
		const done = () => {
			clearTimeout(t);
			wakers.delete(done);
			res();
		};
		const t = setTimeout(done, Math.max(0, ms));
		wakers.add(done);
	});
	const save = () => {
		// Owned cells found stale (someone changed them) leave the file, so it does not grow forever.
		for (const op of own.drainPending()) if (op.value === undefined) delete file.owned[op.path[1] as string];
		saveTownFile(o.statePath, file);
	};
	const alive = () => !stopped && !paused() && !trip.halted;
	const lag = new LagMonitor((ms) => o.log({ k: 'lag', t: clock(), ms, doing: stats.current }));

	const unsubs = [
		o.body.onEdit((e) => {
			if (!lenient) {
				const who = stop.onEdit(e, o.body.journal(), clock());
				if (who) o.log({ k: 'stop-signal', kid: who, t: clock() });
			} else if (!e.byBot) builtAt = -Infinity; // a player changed something: look at his builds again before the next edit
			for (const op of own.onEdit(e, o.body.you)) if (op.value === undefined) delete file.owned[op.path[1] as string];
		}),
		o.body.onReconnect(() => own.reset()),
	];
	const nearestKid = (): Col | null => {
		const p = o.body.pose();
		const k = kidsNow().sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
		return k ? { x: Math.round(k.x), z: Math.round(k.z) } : null;
	};
	const kidsNow = (): KidPos[] => o.body.players().filter((p) => !p.bot && p.hasPos).map((p) => ({ name: p.name, x: p.x, y: p.y, z: p.z }));
	/** A saved plan's style: from the family (known blocks first); an unknown name is an error, never a silent swap. */
	const styleOf = (t: Town): TownStyle => {
		const s = styles.find((x) => x.name === t.style) ?? family.find((x) => x.name === t.style);
		if (!s) throw new Error(`unknown style "${t.style}" in the saved plan`);
		return s;
	};

	// Geotags (docs/geotags.md): only for a planner that describes its tags, in a world view that has them. Best-effort.
	const tagger: Tagger | null = planner.tags && o.world.geotags
		? createTagger({ name: o.name, body: o.body, world: o.world, file, tags: planner.tags, doorX: (t, b) => blueprintOf(b.kind, styleOf(t), b.seed).doorX, log: o.log, clock })
		: null;
	if (tagger) unsubs.push(o.body.onReconnect(() => tagger.reconcile()));

	function avoidBoxes(): Array<{ min: Vec3; max: Vec3 }> {
		const box = (b: Box, m: number) => ({ min: { x: b.x0 - m, y: 0, z: b.z0 - m }, max: { x: b.x1 + m, y: 255, z: b.z1 + m } });
		const gap = o.def.packed ? PACKED_GAP : DISTRICT_GAP;
		return [
			...(o.builderDir ? readBuilderRecords(o.builderDir).builds.map(({ build: b }) => ({ min: b.origin, max: { x: b.origin.x + b.w - 1, y: b.origin.y + b.h - 1, z: b.origin.z + b.d - 1 } })) : []),
			...planAvoidBoxes(o.planPath),
			...file.past.map((b) => box(b, gap)),
			...otherTowns().map((b) => box(b, gap)),
			...siblingBots().map((b) => box(b, gap)),
			...kingdomAvoid(),
		];
	}

	/**
	 * Each kingdom's box widened by KID_BUILD_GAP, as plain min/max boxes: a seam box (x0 > x1) is unrolled past 511,
	 * and every box is also given at x ± 512, so a canonical column on either side of the seam is caught.
	 */
	function kingdomAvoid(): Array<{ min: Vec3; max: Vec3 }> {
		const out: Array<{ min: Vec3; max: Vec3 }> = [];
		for (const { box: b } of o.kingdoms?.() ?? []) {
			const x1 = b[3] < b[0] ? b[3] + 512 : b[3];
			for (const s of [-512, 0, 512]) {
				out.push({ min: { x: b[0] - KID_BUILD_GAP + s, y: b[1] - KID_BUILD_GAP, z: b[2] - KID_BUILD_GAP }, max: { x: x1 + KID_BUILD_GAP + s, y: b[4] + KID_BUILD_GAP, z: b[5] + KID_BUILD_GAP } });
			}
		}
		return out;
	}

	/** The towns other town bots in this world have planned or built (their state files sit beside this one). */
	function otherTowns(): Box[] {
		const dir = dirname(o.statePath);
		const out: Box[] = [];
		let names: string[] = [];
		try {
			names = readdirSync(dir).filter((f) => f.endsWith('.json') && join(dir, f) !== o.statePath);
		} catch {
			return out;
		}
		for (const f of names) {
			const other = loadTownFile(join(dir, f));
			if (other.town) out.push(other.town.plan.box);
			out.push(...other.past);
		}
		return out;
	}

	/**
	 * What the other build bots (other stateDirs: a City bot beside a Smart City bot) have planned or built in this
	 * world: never planned over. (Their built cells are protected anyway; this keeps their unbuilt lots free.)
	 */
	function siblingBots(): Box[] {
		const worldDir = dirname(o.statePath);
		const root = dirname(dirname(dirname(worldDir)));
		const rel = worldDir.slice(dirname(dirname(worldDir)).length);   // /<target>/<world>
		const out: Box[] = [];
		for (const d of BOT_DEFS) {
			if (d.stateDir === o.def.stateDir) continue;
			const dir = join(root, d.stateDir) + rel;
			let names: string[] = [];
			try {
				names = readdirSync(dir).filter((f) => f.endsWith('.json'));
			} catch {
				continue;
			}
			for (const f of names) {
				const other = loadTownFile(join(dir, f));
				if (other.town) out.push(other.town.plan.box);
				out.push(...other.past);
			}
		}
		return out;
	}

	/** The bot's own angle (from its name): its idle spot and its roaming spiral start there. */
	const nameAngle = (() => {
		let h = 0;
		for (const ch of o.name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
		return (h % 360) * (Math.PI / 180);
	})();
	/** The n-th roaming anchor: a spiral around the spawn, 120 to 300 out, a golden angle apart (never the rng stream). */
	const roamSpot = (n: number): Col => {
		const r = ROAM_MIN + ((n - 1) % 4) * ((ROAM_MAX - ROAM_MIN) / 3);
		const a = nameAngle + n * 2.39996;
		return { x: Math.round(o.spawn.x + Math.cos(a) * r), z: Math.round(o.spawn.z + Math.sin(a) * r) };
	};
	/** Where the bot idles while no place is found (set the first time). */
	let idleSpot: Col | null = null;
	/** Plans that found no place in a row (a packed bot then searches beside another district). */
	let failedPlans = 0;

	async function plan(): Promise<Town | null> {
		const kids = kidsNow();
		const p = o.body.pose();
		const kid = kids.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
		// A city grows district by district: the next one next to the last (joined to it by a road).
		// Every build bot's districts in this world count: a new bot starts beside the others' and joins them by road.
		const olderCities = o.def.anchor === 'last-district' ? [...file.past, ...otherTowns(), ...siblingBots()] : [];
		const ownLast = olderCities.length ? (file.past.at(-1) ?? olderCities[0]) : null;
		// A packed bot that found nothing next to its last district tries next to each other district in turn.
		const pool = o.def.packed && ownLast ? [ownLast, ...olderCities.filter((b) => b !== ownLast)] : [];
		const last = pool.length ? pool[failedPlans % pool.length] : ownLast;
		// A bot with no districts to search beside (a village, anchored on the kid) that found nothing there roams: each
		// try searches around another spot of the world. A road bot (anchor 'end') has no district and finds its own targets.
		const roam = !last && o.def.anchor !== 'end' && failedPlans > 0 ? roamSpot(failedPlans) : null;
		const from = kid ? { x: Math.round(kid.x), z: Math.round(kid.z) } : { x: Math.round(o.spawn.x), z: Math.round(o.spawn.z) };
		// A bot whose plan is a line between things already in the world (anchor 'end') lets its planner say where to look from.
		const hinted = o.def.anchor === 'end' ? ((await planner.anchor?.({ world: o.world, from, spawn: o.spawn, backoff, clock })) ?? null) : null;
		if (stopped) return null;
		const anchor = hinted ?? (last ? { x: Math.round((last.x0 + last.x1) / 2), z: Math.round((last.z0 + last.z1) / 2) } : roam ?? from);
		const maxR = o.maxRadius ?? o.def.searchRadius ?? 90;
		let lastTer: Terrain | null = null;
		stats.current = `looking for a place for a ${what}`;
		const styleOverride = o.style ? (styles.find((s) => s.name === o.style) ?? null) : null;
		// Near the kid first; when other towns and the land leave no room, farther out (as brain2's LEASH_STEPS).
		let found: { candidate: unknown; ctx: SearchCtx } | null = null;
		let minR = last && !o.def.packed ? Math.round(Math.hypot(last.x1 - last.x0, last.z1 - last.z0) / 2) + 20 : o.minRadius ?? 20;
		for (const R of [maxR, Math.round(maxR * 1.7), Math.round(maxR * 2.5)]) {
			refreshBuilds(anchor, R + 60, true);
			const kidMap = new KidMap(o.world, own, anchor, R + 60);
			const ter = new Terrain({ world: o.world, own, spawn: o.spawn, kids: kidMap, avoid: avoidBoxes(), kidDist });
			lastTer = ter;
			// The style drawn for this attempt (every bot draws, as before the refactor: the rng stream depends on it).
			const style = styleOverride ?? styles[Math.floor(o.rng() * styles.length) % styles.length];
			const ctx: SearchCtx = { world: o.world, own, spawn: o.spawn, anchor, minR, maxR: R, terrain: ter, style, styleOverride, styles, rng: o.rng, blasting, pastKinds: file.pastKinds ?? [], backoff };
			const r = await drive(planner.search(ctx), new Slicer(), () => !stopped);
			if (!r) return null;
			if (!('counts' in r)) {
				found = { candidate: r.candidate, ctx };
				break;
			}
			o.log({ k: 'search-failed', t: clock(), anchor, minR, radius: R, tried: r.tried, rejections: r.counts });
			minR = R;
		}
		if (!found || !lastTer) {
			failedPlans++;
			// A road bot's search records the ends it gave up on: keep them across a restart.
			if (o.def.anchor === 'end') save();
			return null;
		}
		failedPlans = 0;
		const id = clock().toString(36);
		const decided = await planner.decide(found.candidate, {
			...found.ctx, olderBoxes: olderCities, selector, log: o.log, clock, stopped: () => stopped,
		});
		if (stopped) return null;
		const r = { plan: decided.plan };
		const town: Town = { id, style: decided.plan.style, plan: decided.plan, elements: decided.elements, status: 'building', t: clock() };
		file.town = town;
		save();
		o.log({
			k: 'village', t: clock(), id, style: town.style, centre: r.plan.centre, anchor, streets: r.plan.segments.length,
			buildings: r.plan.buildings.map((b) => b.kind), lamps: r.plan.lamps.length, box: r.plan.box,
		});
		return town;
	}

	/** Ops for an element, from the world as it is now: the engine draws buildings and lamps, the planner the rest. */
	function opsFor(t: Town, e: TownElement): Op[] {
		const s = styleOf(t);
		if (e.kind === 'lamps') return e.cols!.flatMap((c) => lampOps(o.world, c, s.post, s.light));
		if (e.kind === 'building') {
			const b = e.building!;
			return buildingOps(o.world, own, blueprintOf(b.kind, s, b.seed), b, s.foundation, lotLimits.maxFill);
		}
		const ops = planner.ops?.(e, t, s, { world: o.world, own, blasting });
		if (!ops) throw new Error(`no planner draws element kind "${e.kind}"`);
		return ops;
	}

	/** A cell in the body's own columns above its feet: placing it would put a lid over the bot. */
	const overHead = (cell: Vec3, p: Vec3) => cell.y >= Math.floor(p.y) && Math.abs(cell.x + 0.5 - p.x) < 0.8 && Math.abs(cell.z + 0.5 - p.z) < 0.8;

	/**
	 * Out of a pocket it cannot fly out of (the watchdog's last resort, done here because a long build never gives the
	 * watchdog its 15 s): a teleport straight up onto the top of its own column, or the nearest open sky within 8.
	 */
	function escape(why: string): void {
		const p = o.body.pose();
		const sky = nearestOpenSky(o.world, p.x, Math.floor(p.y), p.z, 8);
		const to = sky ? { x: sky.x, y: Math.floor(p.y), z: sky.z } : landingFor(o.world, { x: p.x, z: p.z });
		const up = sky ? to : { ...to, y: to.y + 1 };
		o.body.move({ x: up.x, y: up.y, z: up.z });
		o.log({ k: 'unstick', t: clock(), level: 3, how: sky ? 'teleport to open sky' : 'teleport up', at: { x: p.x, y: p.y, z: p.z }, to: up, why });
	}

	/**
	 * A spot to hover at, within reach of `cell`, clear of the body and of cells still to be placed; nearest first. Only
	 * under open sky and out of the water, except in the `loose` columns (a road bot's own element: a pier's water, a bore).
	 */
	function hoverSpot(cell: Vec3, pending: ReadonlySet<string>, loose: ReadonlySet<string> | null = null): Vec3 | null {
		const p = o.body.pose();
		let best: Vec3 | null = null, bestD = Infinity;
		for (const dy of [2, 3, 1, 0, 4]) {
			for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) {
				const fx = cell.x + dx, fy = cell.y + dy, fz = cell.z + dz;
				if (!bodyFits(o.world, fx, fy, fz)) continue;
				const inside = loose?.has(ck(fx, fz)) ?? false;
				if (!inside && (o.world.isLiquid(o.world.getBlock(fx, fy, fz)) || o.world.isLiquid(o.world.getBlock(fx, fy + 1, fz)))) continue;
				if (pending.has(`${fx},${fy},${fz}`) || pending.has(`${fx},${fy + 1},${fz}`)) continue;
				const s = { x: fx + 0.5, y: fy, z: fz + 0.5 };
				if (eyeDist(s, cell) > REACH || inBodyBox(cell, [s]) || overHead(cell, s)) continue;
				// Only under open sky: a spot under the roof being built is how a bot gets shut in.
				if (!inside && !openSky(o.world, fx, fz, fy)) continue;
				const d = Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z) + (dy === 0 ? 2 : 0);
				if (d < bestD) {
					best = s;
					bestD = d;
				}
			}
		}
		return best;
	}

	async function reach(cell: Vec3, pending: ReadonlySet<string>, loose: ReadonlySet<string> | null = null): Promise<boolean> {
		const p = o.body.pose();
		if (eyeDist(p, cell) <= REACH && !inBodyBox(cell, [p]) && !overHead(cell, p)) return true;
		const spot = hoverSpot(cell, pending, loose);
		if (!spot) return false;
		const log = (e: Record<string, unknown>) => o.log({ ...e, t: clock() });
		if (Math.hypot(spot.x - p.x, spot.z - p.z) > 14) {
			const nav = await navigate(o.body, o.world, landingFor(o.world, { x: spot.x, y: spot.y, z: spot.z }), { log, watchdog: wd, alive });
			if (!nav.ok) log({ k: 'nav-failed', to: spot, why: nav.reason });
			if (!alive()) return false;
		}
		try {
			if ((await flyLeg(o.body, spot, { alive })) === 'arrived') {
				wd.reached();
				return eyeDist(o.body.pose(), cell) <= PLACE_MAX;
			}
		} catch {
			// a wall in the way: over the top
		}
		try {
			const q = o.body.pose();
			const top = Math.max(routeTop(o.world, q, spot), Math.floor(q.y), spot.y) + 2;
			if (openSky(o.world, Math.floor(q.x), Math.floor(q.z), Math.floor(q.y))) {
				await ascend(o.body, top, { alive });
				await flyLeg(o.body, { x: spot.x, y: top, z: spot.z }, { alive });
				if ((await flyLeg(o.body, spot, { alive })) === 'arrived') {
					wd.reached();
					return eyeDist(o.body.pose(), cell) <= PLACE_MAX && !inBodyBox(cell, [o.body.pose()]);
				}
			}
		} catch (err) {
			log({ k: 'fly-blocked', to: spot, err: err instanceof Error ? err.message : String(err) });
		}
		// Boxed in (under a roof it just built, in a room): the navigator gets out (fly high, air path, teleport up).
		const nav = await navigate(o.body, o.world, landingFor(o.world, { x: spot.x, y: spot.y, z: spot.z }), { log, watchdog: wd, alive });
		if (!nav.ok) log({ k: 'nav-failed', to: spot, why: nav.reason });
		try {
			await flyLeg(o.body, spot, { alive });
		} catch (err) {
			log({ k: 'fly-blocked', to: spot, err: err instanceof Error ? err.message : String(err) });
		}
		wd.reached();
		return eyeDist(o.body.pose(), cell) <= PLACE_MAX && !inBodyBox(cell, [o.body.pose()]);
	}

	/** The cells of each element's columns, for the two rules that name them (a placement into water, where a road bot may hover). */
	const colSets = new WeakMap<TownElement, Set<string>>();
	function colSetOf(e: TownElement): Set<string> {
		let s = colSets.get(e);
		if (!s) {
			s = new Set(elementCols(e).map((c) => ck(c.x, c.z)));
			colSets.set(e, s);
		}
		return s;
	}

	/**
	 * The columns a road bot (anchor 'end') may hover in even where water or a roof is over them: its own element's, the
	 * bore of a tunnel it blasted or the water by a pier it builds. Every other bot keeps to open sky and dry air.
	 */
	const looseOf = (e: TownElement): ReadonlySet<string> | null => (o.def.anchor === 'end' ? colSetOf(e) : null);

	/**
	 * Whether `op` is a placement into water that a bridge generator asked for (`over: 'water'`): the cell holds water
	 * (never lava) and lies in the element's own columns. The only way a build bot may put a block where water is; the
	 * place is still judged as any other (checkPlace with `over`).
	 */
	function overWater(op: Op, cur: number, e: TownElement): boolean {
		if (op.over !== 'water' || op.b === null || cur === 0 || o.world.blockName(cur) !== 'water') return false;
		return colSetOf(e).has(ck(op.x, op.z));
	}

	/** done / skip (never to be done) / wait (a kid in the way: put off) / pause (stop signal, --no-edits: leave the element as it is) / retry. */
	type OpResult = 'done' | 'skip' | 'wait' | 'pause' | 'retry' | 'unreachable';
	let ownBodyTries = 0;
	/** The last element and position a 'lot' line was logged for (a paused element resumes silently). */
	let lastLot = '';

	async function doOp(op: Op, pending: ReadonlySet<string>, e: TownElement): Promise<OpResult> {
		const cell = { x: op.x, y: op.y, z: op.z };
		const cur = o.world.getBlock(op.x, op.y, op.z);
		const wet = overWater(op, cur, e);
		const verdict = (): Verdict => op.b === null
			? (own.classify(op.x, op.y, op.z) !== 'natural'
				? { ok: false, tier: 'safety', reason: 'not natural', planVeto: false }
				: judgeSafety({ kind: 'break', cell } as Action, {
					world: o.world, own, kids: kidsNow(), stop, now: clock(), lastEditT, noEdits: o.noEdits, inventory: {}, halted: trip.halted,
					helpBuild: false, planOwns: () => true, allowFree: true,
				}))
			: checkPlace(cell, op.b, { world: o.world, own, kids: kidsNow(), stop, now: clock(), lastEditT, noEdits: o.noEdits, halted: trip.halted, self: o.body.pose(), over: wet ? 'water' : undefined });
		if (inKingdom(op.x, op.y, op.z)) {
			o.log({ k: 'refused', t: clock(), cell, b: op.b, reason: 'kingdom' });
			return 'skip';
		}
		// A city keeps KID_BUILD_GAP from Noah's builds while it builds, not only when it plans.
		if (lenient && nearKidOf(e) !== 'allow' && nearBuild(kidBuilds, op.x, op.y, op.z)) return 'skip';
		if (op.b === null) {
			if (cur === 0) return 'done';
			if (o.world.isLiquid(cur)) return 'skip'; // never water or lava
			if (own.classify(op.x, op.y, op.z) !== 'natural') return 'skip';
		} else if (cur !== 0 && !wet) {
			return o.world.blockName(cur) === op.b ? 'done' : 'skip';
		}
		// Water only where it stays put: its basin is built first (water ops come last), and the rest of the pool counts.
		if (op.b !== null && LIQUID_NAMES.has(op.b) && !contained(o.world, op.x, op.y, op.z, plannedWater(e))) {
			o.log({ k: 'water-skipped', t: clock(), cell, why: 'not walled in' });
			return 'skip';
		}
		let v = verdict();
		if (!v.ok) {
			if (v.reason === 'edit gap') return 'retry';
			if (v.reason === 'own body') {
				if (++ownBodyTries > 5) return 'skip';
				await o.body.flyTo({ x: o.body.pose().x, y: o.body.pose().y + 2, z: o.body.pose().z }).catch(() => undefined);
				return 'retry';
			}
			stats.refused++;
			o.log({ k: 'refused', t: clock(), cell, b: op.b, reason: v.reason });
			if (v.reason.startsWith('stop signal') || v.reason === '--no-edits' || v.reason.startsWith('edits halted')) return 'pause';
			if (v.reason === 'kid body buffer') return 'wait';
			return 'skip';
		}
		if (!(await reach(cell, pending, looseOf(e)))) {
			stats.failed++;
			o.log({ k: 'unreachable', t: clock(), cell, el: e.id });
			return 'unreachable';
		}
		if (!alive()) return 'retry';
		v = verdict();
		if (!v.ok) {
			if (v.reason === 'edit gap' || (v.reason === 'own body' && ++ownBodyTries <= 5)) return 'retry';
			if (v.reason.startsWith('stop signal') || v.reason === '--no-edits' || v.reason.startsWith('edits halted')) return 'pause';
			return v.reason === 'kid body buffer' ? 'wait' : 'skip';
		}
		if (op.b !== null && overHead(cell, o.body.pose())) {
			if (++ownBodyTries > 5) return 'skip';
			await o.body.flyTo({ x: o.body.pose().x, y: cell.y + 1, z: o.body.pose().z }).catch(() => undefined);
			return 'retry';
		}
		ownBodyTries = 0;
		o.body.lookAt(op.x + 0.5, op.y + 0.5, op.z + 0.5);
		let ok = false;
		try {
			ok = op.b === null ? await o.body.break(op.x, op.y, op.z) : await o.body.place(op.x, op.y, op.z, op.b);
		} catch (err) {
			o.log({ k: 'edit-error', t: clock(), err: err instanceof Error ? err.message : String(err) });
		}
		const t = clock();
		lastEditT = t;
		trip.recordEdit(cell, t);
		const id = op.b === null ? 0 : blockId(op.b);
		if (ok && id !== null) {
			const k = `${op.x},${op.y},${op.z}`;
			file.owned[k] = id;
			own.ownWrite(op.x, op.y, op.z, id);
			o.shared?.append(cell, id);
			if (op.b === null) {
				stats.cleared++;
				e.cleared++;
			} else {
				stats.placed++;
				e.placed++;
			}
		}
		o.log({ k: op.b === null ? 'clear' : 'place', t, cell, block: op.b ?? undefined, ok, el: e.id });
		return ok ? 'done' : 'skip';
	}

	function elementCols(e: TownElement): Col[] {
		if (e.cols) return e.cols;
		if (e.segment) return streetCols(e.segment);
		const b = e.building?.box;
		if (!b) return [];
		const out: Col[] = [];
		for (let x = b.x0; x <= b.x1; x++) for (let z = b.z0; z <= b.z1; z++) out.push({ x, z });
		return out;
	}

	/**
	 * The flattening blasts: an element's clears in batches of up to BLAST_BATCH, each one a TNT (the fuse, the boom)
	 * and one batched edit. Every cell is judged first as a single break would be (natural only, never water, kid cells
	 * and their buffer, the stop signal); a cell a kid stands by waits for the block-by-block pass. No blast with a
	 * player within BLAST_CLEAR of it.
	 */
	/** The player (not a bot) nearest any of the cells, and how far. */
	const nearestPlayer = (cells: ReadonlyArray<{ x: number; z: number }>) => {
		let best: { name: string; d: number } | null = null;
		for (const p of o.body.players()) {
			if (!p.hasPos || p.bot) continue;
			for (const q of cells) {
				const d = Math.hypot(p.x - (q.x + 0.5), p.z - (q.z + 0.5));
				if (!best || d < best.d) best = { name: p.name, d };
			}
		}
		return best;
	};
	/** Elements set aside until a time (a player blocks their blast): the bot builds the others meanwhile. */
	const held = new Map<string, number>();
	/** When each held element was first held (reset when it is built). */
	const heldSince = new Map<string, number>();
	const isHeld = (e: TownElement) => (held.get(e.id) ?? 0) > clock();

	/** A player (not a bot) within BLAST_CLEAR of any of the cells. */
	const playerNear = (cells: ReadonlyArray<{ x: number; z: number }>) => {
		const ps = o.body.players().filter((p) => p.hasPos && !p.bot);
		return ps.some((p) => cells.some((q) => Math.hypot(p.x - (q.x + 0.5), p.z - (q.z + 0.5)) < BLAST_CLEAR));
	};

	async function blastAway(t: Town, e: TownElement, cityR: number): Promise<'done' | 'pause' | 'player' | 'stopped'> {
		const tnt = blockId(o.def.blastFx ?? 'flatten_tnt') ?? 0;
		while (e.blast!.length) {
			if (!alive()) return 'stopped';
			refreshAround(t, e, cityR);
			const batch = e.blast!.slice(0, o.placeMany ? FAST_BLAST_BATCH : BLAST_BATCH);
			const c = batch.reduce((a, q) => ({ x: a.x + q.x / batch.length, y: Math.max(a.y, q.y), z: a.z + q.z / batch.length }), { x: 0, y: 0, z: 0 });
			const ok: Array<{ x: number; y: number; z: number; expect: number }> = [];
			let beside = 0;
			const later: Op[] = [];
			for (const q of batch) {
				const v = o.world.getBlock(q.x, q.y, q.z);
				if (v === 0 || o.world.isLiquid(v) || inKingdom(q.x, q.y, q.z) || own.classify(q.x, q.y, q.z) !== 'natural' || nearBuild(kidBuilds, q.x, q.y, q.z)) continue;
				const verdict = judgeSafety({ kind: 'break', cell: { x: q.x, y: q.y, z: q.z } } as Action, {
					world: o.world, own, kids: kidsNow(), stop, now: clock(), lastEditT: null, noEdits: o.noEdits, inventory: {}, halted: trip.halted,
					helpBuild: false, planOwns: () => true, allowFree: true,
				});
				if (verdict.ok) ok.push({ x: q.x, y: q.y, z: q.z, expect: v });
				else if (verdict.reason.startsWith('stop signal') || verdict.reason === '--no-edits' || verdict.reason.startsWith('edits halted')) return 'pause';
				else if (verdict.reason === 'kid body buffer') later.push(q);
				// A road bot's cut beside liquid is dropped (nothing may flood): a pillar in the bore. Counted, so the road is not `finished` whole.
				else if (verdict.reason === 'touches liquid' && o.def.anchor === 'end') beside++;
			}
			// A player by the cells that would really be cut holds the blast; one by cells that are already air (a road's headroom over open ground) does not.
			if (ok.length && playerNear(ok)) {
				const p = nearestPlayer(ok);
				o.log({ k: 'blast-held', t: clock(), el: e.id, player: p?.name, dist: p ? Math.round(p.d) : null });
				return 'player';
			}
			e.skipped += beside;
			if (ok.length) {
				const tx = Math.round(c.x), tz = Math.round(c.z), ty = c.y + 1;
				o.body.lookAt(tx + 0.5, ty + 0.5, tz + 0.5);
				o.body.fx({ kind: 'prime', x: tx, y: ty, z: tz, tier: tnt });
				stats.current = `blasting ${e.label} flat (${e.blast!.length} blocks to go)`;
				await sleep(BLAST_FUSE_MS);
				if (!alive()) return 'stopped';
				// Someone walked up during the fuse: no blast.
				if (playerNear(ok)) {
					o.log({ k: 'blast-dropped', t: clock(), el: e.id, why: 'a player came near' });
					return 'player';
				}
				// His builds as they are now (one may have just reached its 25th block): never in a blast.
				refreshAround(t, e, cityR, true);
				const sure = ok.filter((q) => own.classify(q.x, q.y, q.z) === 'natural' && !nearBuild(kidBuilds, q.x, q.y, q.z) && !inKingdom(q.x, q.y, q.z));
				const removed = sure.length ? await o.breakMany!(sure) : [];
				const now = clock();
				lastEditT = now;
				trip.recordBatch(removed, now);
				for (const r of removed) {
					file.owned[`${r.x},${r.y},${r.z}`] = 0;
					own.ownWrite(r.x, r.y, r.z, 0);
				}
				o.shared?.appendMany(removed, 0);
				stats.cleared += removed.length;
				e.cleared += removed.length;
				o.body.fx({ kind: 'boom', x: tx, y: ty, z: tz, tier: tnt });
				o.log({ k: 'blast', t: now, el: e.id, at: { x: tx, y: ty, z: tz }, planned: ok.length, removed: removed.length });
			}
			// What a kid stood by goes to the block-by-block pass (judged again there).
			e.blast = e.blast!.slice(batch.length);
			if (later.length) e.ops = [...later, ...(e.ops ?? [])];
			save();
			if (trip.halted) return 'stopped';
			await sleep(pace);
		}
		return 'done';
	}

	/** The water cells an element will place (the rest of a pool counts as water when one of its cells is judged). */
	const waterPlans = new WeakMap<TownElement, Set<string>>();
	function plannedWater(e: TownElement): Set<string> {
		let s = waterPlans.get(e);
		if (!s) {
			s = new Set((e.ops ?? []).filter((op) => op.b !== null && LIQUID_NAMES.has(op.b)).map((op) => `${op.x},${op.y},${op.z}`));
			waterPlans.set(e, s);
		}
		return s;
	}

	/** A batch's placed cells: the Tripwire (one edit), ownership, the shared registry, the counts. Returns its time. */
	function recordPlaced(placed: ReadonlyArray<{ x: number; y: number; z: number; name: string }>, e: TownElement): number {
		const now = clock();
		lastEditT = now;
		trip.recordBatch(placed, now);
		const byId = new Map<number, Vec3[]>();
		for (const q of placed) {
			const id = blockId(q.name)!;
			file.owned[`${q.x},${q.y},${q.z}`] = id;
			own.ownWrite(q.x, q.y, q.z, id);
			byId.set(id, [...(byId.get(id) ?? []), { x: q.x, y: q.y, z: q.z }]);
		}
		for (const [id, list] of byId) o.shared?.appendMany(list, id);
		stats.placed += placed.length;
		e.placed += placed.length;
		return now;
	}

	/**
	 * The water fill (estate bots, Julien 2026-10-05): the shallow water in a lot, filled with the foundation before the
	 * blasts, in placeMany batches. Each cell is judged by checkPlace as if it were air (every kid rule, the stop signal,
	 * --no-edits, the Tripwire) and must still hold water; a cell a kid or the bot stands in is tried again after the
	 * others, and left as water when only those remain. Never lava.
	 */
	async function fillWater(t: Town, e: TownElement, cityR: number): Promise<'done' | 'pause' | 'stopped'> {
		while (e.water!.length) {
			if (!alive()) return 'stopped';
			refreshAround(t, e, cityR);
			const batch = e.water!.slice(0, PLACE_BATCH);
			const go: Array<{ x: number; y: number; z: number; name: string; expect: number }> = [];
			const later: Op[] = [];
			for (const op of batch) {
				const cur = o.world.getBlock(op.x, op.y, op.z);
				if (!o.world.isLiquid(cur) || o.world.blockName(cur) !== 'water') continue;
				if ((lenient && nearBuild(kidBuilds, op.x, op.y, op.z)) || inKingdom(op.x, op.y, op.z)) continue;
				const cell = { x: op.x, y: op.y, z: op.z };
				const v = checkPlace(cell, op.b!, { world: asAir(o.world, cell), own, kids: kidsNow(), stop, now: clock(), lastEditT: null, noEdits: o.noEdits, halted: trip.halted, self: o.body.pose() });
				if (!v.ok) {
					if (v.reason.startsWith('stop signal') || v.reason === '--no-edits' || v.reason.startsWith('edits halted')) return 'pause';
					if (v.reason === 'kid body buffer' || v.reason === 'own body') later.push(op);
					else {
						stats.refused++;
						o.log({ k: 'refused', t: clock(), cell, b: op.b, reason: v.reason, water: true });
					}
					continue;
				}
				go.push({ ...cell, name: op.b!, expect: cur });
			}
			stats.current = `filling the water in ${e.label}'s lot (${e.water!.length} blocks to go)`;
			if (go.length) {
				let placed: Array<{ x: number; y: number; z: number; name: string }> = [];
				try {
					placed = await o.placeMany!(go);
				} catch (err) {
					o.log({ k: 'edit-error', t: clock(), err: err instanceof Error ? err.message : String(err) });
				}
				const now = recordPlaced(placed, e);
				o.log({ k: 'water-fill', t: now, el: e.id, planned: go.length, placed: placed.length, later: later.length });
			}
			e.water = [...later, ...e.water!.slice(batch.length)];
			save();
			if (trip.halted) return 'stopped';
			// Only cells a kid stands in are left: they stay water (a puddle under the floor, which is above the water).
			if (later.length && !go.length && later.length === e.water!.length) {
				o.log({ k: 'water-left', t: clock(), el: e.id, cells: later.length, why: 'a kid in it' });
				e.water = [];
				save();
				return 'done';
			}
			await sleep(PLACE_BATCH_MS);
		}
		return 'done';
	}

	/**
	 * The fast pass (placeMany): the element's placements from `e.next` in batches of up to PLACE_BATCH, each one edit.
	 * Every cell is judged first as a single place would be (checkPlace: kid cells and their buffer, kid bodies, the
	 * stop signal, --no-edits, a halted tripwire; Noah's builds with lenient rules; never over a block that is there).
	 * A cell a kid or the bot stands in, a clear, and any later op on the same cell go to the block-by-block pass
	 * (`e.deferred`), in order.
	 */
	async function placeBatches(t: Town, e: TownElement, ops: readonly Op[], cityR: number): Promise<'done' | 'pause' | 'stopped'> {
		e.deferred ??= [];
		const sameCell = (i: number, j: number) => ops[i].x === ops[j].x && ops[i].y === ops[j].y && ops[i].z === ops[j].z;
		while (e.next < ops.length) {
			if (!alive()) return 'stopped';
			refreshAround(t, e, cityR);
			const end = Math.min(ops.length, e.next + PLACE_BATCH);
			const go: Array<{ x: number; y: number; z: number; name: string; expect?: number }> = [];
			const defer: number[] = [];
			const cells = new Set<string>();
			let skipped = 0;
			for (let i = e.next; i < end; i++) {
				const op = ops[i];
				const k = `${op.x},${op.y},${op.z}`;
				if (op.b === null || cells.has(k) || defer.some((j) => sameCell(i, j)) || e.deferred.some((j) => sameCell(i, j))) {
					defer.push(i);
					continue;
				}
				if (inKingdom(op.x, op.y, op.z) || (lenient && nearKidOf(e) !== 'allow' && nearBuild(kidBuilds, op.x, op.y, op.z))) {
					skipped++;
					continue;
				}
				const cur = o.world.getBlock(op.x, op.y, op.z);
				const wet = overWater(op, cur, e);
				if (cur !== 0 && !wet) {
					if (o.world.blockName(cur) !== op.b) skipped++;
					continue;
				}
				const cell = { x: op.x, y: op.y, z: op.z };
				const v = checkPlace(cell, op.b, { world: o.world, own, kids: kidsNow(), stop, now: clock(), lastEditT: null, noEdits: o.noEdits, halted: trip.halted, self: o.body.pose(), over: wet ? 'water' : undefined });
				if (!v.ok) {
					if (v.reason.startsWith('stop signal') || v.reason === '--no-edits' || v.reason.startsWith('edits halted')) return 'pause';
					if (v.reason === 'kid body buffer' || v.reason === 'own body') {
						defer.push(i);
						continue;
					}
					stats.refused++;
					o.log({ k: 'refused', t: clock(), cell, b: op.b, reason: v.reason });
					skipped++;
					continue;
				}
				cells.add(k);
				// A pier cell replaces water: placeMany only writes where the cell still holds what it was told to expect.
				go.push({ ...cell, name: op.b, ...(wet ? { expect: cur } : {}) });
			}
			// Water stays only where walled in: drop any cell that is not (by the world, or by a block or water placed in this
			// batch) until
			// what is left holds together.
			for (let changed = true; changed;) {
				changed = false;
				const filled = new Set([...go.map((c) => `${c.x},${c.y},${c.z}`), ...plannedWater(e)]);
				for (let i = go.length - 1; i >= 0; i--) {
					const c = go[i];
					if (!LIQUID_NAMES.has(c.name) || contained(o.world, c.x, c.y, c.z, filled)) continue;
					o.log({ k: 'water-skipped', t: clock(), cell: { x: c.x, y: c.y, z: c.z }, why: 'not walled in' });
					go.splice(i, 1);
					skipped++;
					changed = true;
				}
			}
			stats.current = `building ${e.label} (${e.next}/${ops.length})`;
			if (go.length) {
				const c = go.reduce((a, q) => ({ x: a.x + q.x / go.length, y: Math.max(a.y, q.y), z: a.z + q.z / go.length }), { x: 0, y: 0, z: 0 });
				o.body.lookAt(c.x + 0.5, c.y + 0.5, c.z + 0.5);
				let placed: Array<{ x: number; y: number; z: number; name: string }> = [];
				try {
					placed = await o.placeMany!(go);
				} catch (err) {
					o.log({ k: 'edit-error', t: clock(), err: err instanceof Error ? err.message : String(err) });
				}
				const now = recordPlaced(placed, e);
				skipped += go.length - placed.length;
				o.log({ k: 'place-batch', t: now, el: e.id, from: e.next, planned: go.length, placed: placed.length, deferred: defer.length });
			}
			e.deferred.push(...defer);
			e.skipped += skipped;
			e.next = end;
			save();
			if (trip.halted) return 'stopped';
			await sleep(PLACE_BATCH_MS);
		}
		return 'done';
	}

	/** Runs an element's remaining ops; returns when it is finished or interrupted (stopped, paused, halted). */
	async function buildElement(t: Town, e: TownElement): Promise<void> {
		const cityR = Math.max(t.plan.box.x1 - t.plan.box.x0, t.plan.box.z1 - t.plan.box.z0) / 2 + LINK_RANGE + 20;
		refreshAround(t, e, cityR);
		if (e.status === 'todo') {
			// The 12-from-a-kid's-cell rule, again: a kid may have built nearby since the plan.
			const cols = elementCols(e);
			if (cols.length) {
				// A road bot's element may be long (an arch or a suspension bridge is one of up to 160 columns): look around the whole of it, as `refreshAround` does. Every other bot keeps its first column and 80.
				let at: Col = cols[0], lookR = 80;
				if (o.def.anchor === 'end') {
					const x0 = Math.min(...cols.map((c) => c.x)), x1 = Math.max(...cols.map((c) => c.x));
					const z0 = Math.min(...cols.map((c) => c.z)), z1 = Math.max(...cols.map((c) => c.z));
					at = { x: (x0 + x1) >> 1, z: (z0 + z1) >> 1 };
					lookR = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2) + kidDist + 1;
				}
				const kids = new KidMap(o.world, own, at, lookR);
				const near = (c: Col) => kids.near(c.x, c.z, kidDist);
				const rule = nearKidOf(e);
				if (rule === 'trim') e.cols = e.cols!.filter((c) => !near(c));
				else if (rule === 'abandon' && cols.some(near)) {
					e.status = 'abandoned';
					e.why = 'kid cells near it';
					stats.abandoned++;
					save();
					o.log({ k: 'build-end', t: clock(), id: e.id, status: 'abandoned', why: e.why });
					return;
				}
			}
			if (e.kind === 'building') {
				const b = e.building!;
				const ter = new Terrain({ world: o.world, own, spawn: o.spawn, kids: new KidMap(o.world, own, { x: b.box.x0, z: b.box.z0 }, 40), avoid: avoidBoxes(), kidDist });
				const why = lotProblem(ter, blueprintOf(b.kind, styleOf(t), b.seed), b, new Set(), lotLimits);
				if (why) {
					e.status = 'abandoned';
					e.why = why;
					stats.abandoned++;
					save();
					o.log({ k: 'build-end', t: clock(), id: e.id, status: 'abandoned', why });
					return;
				}
			}
			e.ops = opsFor(t, e);
			if (e.kind === 'building' && lotLimits.shallowWater && o.placeMany) e.water = waterFillOps(o.world, e.building!, styleOf(t).foundation, lotLimits.shallowWater, floorColsOf(blueprintOf(e.building!.kind, styleOf(t), e.building!.seed), e.building!));
			if (blasting) {
				// Every clear goes in the flattening blasts first; then the placements, block by block.
				e.blast = e.ops.filter((op) => op.b === null);
				e.ops = e.ops.filter((op) => op.b !== null);
			}
			e.next = 0;
			e.status = 'building';
			e.t = clock();
			save();
		}
		if (e.water?.length) {
			const r = await fillWater(t, e, cityR);
			if (r !== 'done') {
				if (r === 'pause') {
					save();
					stats.current = `waiting to fill the water in ${e.label}'s lot (a kid in it, a stop signal or --no-edits)`;
					await sleep(5000);
				}
				return;
			}
		}
		if (e.blast?.length) {
			const r = await blastAway(t, e, cityR);
			if (r !== 'done') {
				if (r === 'player') {
					// Someone stands by this blast: build the rest of the place meanwhile, and come back to it.
					held.set(e.id, clock() + HOLD_MS);
					if (!heldSince.has(e.id)) heldSince.set(e.id, clock());
					save();
					return;
				}
				if (r === 'pause') {
					save();
					stats.current = `waiting to blast ${e.label} (a player near, a stop signal or --no-edits)`;
					await sleep(5000);
				}
				return;
			}
		}
		const ops = e.ops ?? [];
		if (o.placeMany && e.next < ops.length) {
			o.log({ k: 'lot', t: clock(), id: e.id, kind: e.kind, label: e.label, ops: ops.length, from: e.next, at: e.building?.box ?? e.segment?.start ?? e.cols?.[0], fast: true });
			lastLot = `${e.id}:${ops.length}`;
			const r = await placeBatches(t, e, ops, cityR);
			if (r === 'pause') {
				save();
				stats.current = `waiting to build ${e.label} (stop signal or --no-edits)`;
				await sleep(5000);
				return;
			}
			if (r === 'stopped') {
				save();
				return;
			}
		}
		if (lastLot !== `${e.id}:${e.next}`) o.log({ k: 'lot', t: clock(), id: e.id, kind: e.kind, label: e.label, ops: ops.length, from: e.next, at: e.building?.box ?? e.segment?.start ?? e.cols?.[0] });
		lastLot = `${e.id}:${e.next}`;
		trip.resetPlan(Math.max(1, ops.length - e.next + (e.deferred?.length ?? 0)));
		const pending = new Set(ops.slice(e.next).filter((op) => op.b !== null).map((op) => `${op.x},${op.y},${op.z}`));
		let unreachable = 0, sinceSave = 0, escapedAt = -1;
		e.deferred ??= [];
		const pause = async () => {
			save();
			stats.current = `waiting to build ${e.label} (stop signal or --no-edits)`;
			await sleep(5000);
		};
		while (e.next < ops.length) {
			if (!alive()) {
				save();
				return;
			}
			const op = ops[e.next];
			stats.current = `building ${e.label} (${e.next}/${ops.length})`;
			refreshAround(t, e, cityR);
			// A later op on a cell whose earlier op was put off waits with it (a clear, then its place, in order).
			if (e.deferred.some((i) => ops[i].x === op.x && ops[i].y === op.y && ops[i].z === op.z)) {
				e.deferred.push(e.next++);
				continue;
			}
			const before = o.body.pose();
			const r = await doOp(op, pending, e);
			if (r === 'unreachable' && escapedAt !== e.next && Math.hypot(o.body.pose().x - before.x, o.body.pose().y - before.y, o.body.pose().z - before.z) < 0.5) {
				// It could not move at all: shut in. Out, then the same op again.
				escapedAt = e.next;
				escape('could not move toward the next cell');
				await sleep(1000);
				continue;
			}
			if (r === 'retry') {
				await sleep(150);
				continue;
			}
			if (r === 'pause') return pause();
			if (r === 'wait') e.deferred.push(e.next);
			else if (r === 'done') unreachable = 0;
			else e.skipped++;
			if (r === 'unreachable') unreachable++;
			if (r !== 'wait') pending.delete(`${op.x},${op.y},${op.z}`);
			e.next++;
			if (++sinceSave >= 5) {
				save();
				sinceSave = 0;
			}
			if (r === 'done') await sleep(pace);
			if (unreachable >= UNREACHABLE_LIMIT) {
				o.log({ k: 'unreachable-streak', t: clock(), el: e.id, at: e.next });
				e.skipped += ops.length - e.next;
				e.next = ops.length;
				e.deferred = [];
			}
		}
		// The ops a kid stood in the way of, until he moves; the element stays unfinished meanwhile.
		if (e.deferred.length) trip.resetPlan(e.deferred.length);
		for (let round = 0; e.deferred.length; round++) {
			if (!alive()) {
				save();
				return;
			}
			if (round >= WAIT_LIMIT) {
				save();
				return;
			}
			const still: number[] = [];
			for (const i of e.deferred) {
				if (!alive()) {
					still.push(i);
					continue;
				}
				const op = ops[i];
				if (still.some((j) => ops[j].x === op.x && ops[j].y === op.y && ops[j].z === op.z)) {
					still.push(i);
					continue;
				}
				let r = await doOp(op, pending, e);
				while (r === 'retry' && alive()) {
					await sleep(150);
					r = await doOp(op, pending, e);
				}
				if (r === 'pause') {
					e.deferred = [...still, ...e.deferred.slice(e.deferred.indexOf(i))];
					return pause();
				}
				if (r === 'wait' || r === 'retry') still.push(i);
				else {
					pending.delete(`${op.x},${op.y},${op.z}`);
					if (r !== 'done') e.skipped++;
					else await sleep(pace);
				}
			}
			e.deferred = still;
			save();
			if (still.length) {
				stats.current = `waiting for a kid to step away from ${e.label}`;
				await sleep(3000);
			}
		}
		e.status = e.placed + e.cleared > 0 || ops.length === 0 ? 'done' : 'abandoned';
		if (e.status === 'abandoned') e.why = 'nothing could be built';
		if (e.status === 'done') stats.built++;
		else stats.abandoned++;
		save();
		o.log({ k: 'build-end', t: clock(), id: e.id, status: e.status, placed: e.placed, cleared: e.cleared, skipped: e.skipped, ops: ops.length });
		if (e.status === 'done') tagger?.sync();
		if (e.kind === 'building' && e.status === 'done') {
			const b = e.building!;
			o.body.fx({ kind: 'firework', x: (b.box.x0 + b.box.x1) / 2, y: b.floorY + 12, z: (b.box.z0 + b.box.z1) / 2 });
		}
	}

	async function land(): Promise<void> {
		const p = o.body.pose();
		const reachY = o.world.groundY(p.x, p.z, p.y);
		if (reachY !== null && p.y - reachY <= 0.25) return;
		const spot = landingFor(o.world, { x: p.x, z: p.z });
		await flyLeg(o.body, spot, { alive: () => !stopped }).catch(() => undefined);
	}

	async function restNear(c: Col, y: number, ms: number): Promise<void> {
		await land();
		const until = clock() + ms;
		// A clock that is not the wall clock (a test's) must not turn the wait into a busy loop: the wait also lasts `ms` of real time.
		const realUntil = Date.now() + ms;
		while (!stopped && !paused() && (clock() < until || Date.now() < realUntil)) {
			if (o.rng() < 0.6) {
				const a = o.rng() * Math.PI * 2;
				o.body.lookAt(c.x + Math.cos(a) * 8, y + 2 + o.rng() * 3, c.z + Math.sin(a) * 8);
			} else {
				await wand.go(pickWanderSpot(o.world, { x: c.x + 0.5, z: c.z + 0.5 }, o.rng, 2, 8), () => !stopped && !paused() && clock() < until + 5000);
			}
			await sleep(Math.max(1, Math.min(Math.max(until - clock(), realUntil - Date.now()), 2500 + o.rng() * 2500)));
		}
	}

	async function once(): Promise<void> {
		// A link's refs follow the ends it joins, which their producers may have re-created since the last cycle.
		tagger?.sync();
		const prev = file.town;
		if (prev?.status === 'done' && prev.doneAt !== undefined && clock() - prev.doneAt >= o.def.cooldownMs) {
			file.past.push(prev.plan.box);
			file.pastTowns = [...(file.pastTowns ?? []), prev.id];
			// Kinds built so far, for a planner's 'once' buildings across districts.
			file.pastKinds = [...(file.pastKinds ?? []), ...prev.elements.filter((e) => e.kind === 'building' && e.status === 'done').map((e) => e.building!.kind)];
			file.town = null;
			save();
		}
		const t = file.town ?? (await plan());
		if (!t) {
			// A full world: each failed search waits twice as long as the last (at most 16×), so searching stays cheap.
			const wait = (o.retryMs ?? 60_000) * 2 ** Math.min(Math.max(0, failedPlans - 1), 4);
			stats.current = `no place for a ${what} found; trying again in ${Math.round(wait / 60_000)} min`;
			// Meanwhile it wanders around a spot of its own (a direction from its name): bots that joined at the same spawn
			// never stand inside each other, and a kid sees them alive, not frozen.
			const p = o.body.pose();
			idleSpot ??= { x: Math.round(p.x + Math.cos(nameAngle) * IDLE_OFFSET), z: Math.round(p.z + Math.sin(nameAngle) * IDLE_OFFSET) };
			await restNear(idleSpot, p.y, wait);
			return;
		}
		for (let i = 0; i < t.elements.length; i++) {
			if (!alive()) return;
			if (t.elements[i].status === 'done' || t.elements[i].status === 'abandoned' || isHeld(t.elements[i])) continue;
			// A path to a new build of Noah's goes in here, before this element.
			if (planner.extras && t.elements[i].status === 'todo') {
				planner.extras(t, i, {
					world: o.world, own, spawn: o.spawn, kidDist, kidBuilds: () => kidBuilds, refreshBuilds: (c, r) => refreshBuilds(c, r),
					log: o.log, clock, save,
				});
			}
			if (planner.order && t.elements[i].status === 'todo' && t.elements[i].kind === 'building') {
				await planner.order(t, i, { selector, log: o.log, kid: nearestKid(), save });
			}
			const e = t.elements[i];
			await buildElement(t, e);
			if (e.status === 'building' && !isHeld(e)) return;
		}
		if (!alive()) return;
		// Everything else is built: wait for the player by a held blast to step away.
		for (const e of t.elements) {
			if (e.status === 'done' || e.status === 'abandoned' || !heldSince.has(e.id)) continue;
			if (clock() - heldSince.get(e.id)! < HOLD_GIVE_UP_MS) continue;
			e.status = 'abandoned';
			e.why = 'a player stayed by it';
			stats.abandoned++;
			heldSince.delete(e.id);
			held.delete(e.id);
			save();
			o.log({ k: 'build-end', t: clock(), id: e.id, status: 'abandoned', why: e.why });
		}
		const waiting = t.elements.find((e) => e.status !== 'done' && e.status !== 'abandoned');
		if (waiting) {
			stats.current = `waiting to blast ${waiting.label} (a player near it)`;
			await sleep(5000);
			return;
		}
		if (t.status !== 'done') {
			// A planner that checks its finished work (a road's walk check) does it now, before the district counts as done.
			planner.finish?.(t, { world: o.world, backoff, log: o.log, clock, save });
			t.status = 'done';
			t.doneAt = clock();
			save();
			tagger?.sync(); // defensive: the build-end and cycle-start syncs normally tag the result first
			o.log({ k: 'village-end', t: clock(), id: t.id, elements: t.elements.map((e) => `${e.id} ${e.status}`) });
			o.body.fx({ kind: 'firework', x: t.plan.centre.x, y: t.plan.plazaY + 14, z: t.plan.centre.z });
		}
		const nextMin = Math.max(0, Math.ceil((o.def.cooldownMs - (clock() - (t.doneAt ?? clock()))) / 60_000));
		stats.current = `the ${t.style} ${what} is finished; resting${o.def.restWhere} (next ${what} in ${nextMin} min)`;
		await restNear(t.plan.centre, t.plan.plazaY, 60_000);
	}

	async function loop(): Promise<void> {
		let haltedLogged = false;
		while (!stopped) {
			if (trip.halted) {
				if (!haltedLogged) o.log({ k: 'EDITS-HALTED', t: clock(), why: trip.halted });
				haltedLogged = true;
				stats.current = `EDITS HALTED (${trip.halted})`;
				await sleep(5000);
				continue;
			}
			if (paused()) {
				stats.current = 'paused: no player online';
				await idlePaused(o.body, sleep, o.rng);
				continue;
			}
			try {
				await once();
			} catch (err) {
				o.log({ k: 'error', t: clock(), err: err instanceof Error ? (err.stack ?? err.message) : String(err) });
				await sleep(5000);
			}
		}
	}

	const statusTimer = o.status
		? setInterval(() => {
			const t = file.town;
			const n = t ? t.elements.filter((e) => e.kind === 'building').length : 0;
			const d = t ? t.elements.filter((e) => e.kind === 'building' && e.status === 'done').length : 0;
			const sp = stop.active(clock()).map((s) => ` | paused near ${s.name} ${Math.ceil(s.remainingMs / 60_000)}m`).join('');
			o.status!(`${o.name}: ${stats.current} | buildings ${d}/${n} | placed ${stats.placed}, cleared ${stats.cleared}${sp}${trip.halted ? ' | EDITS HALTED' : ''}`);
		}, o.statusEveryMs ?? 30_000)
		: null;

	o.log({ k: 'start', t: clock(), bot: 'town', name: o.name, noEdits: o.noEdits, resume: file.town?.id ?? null });
	tagger?.reconcile();
	const done = loop();
	return {
		stats,
		file,
		done,
		tagsIdle: () => tagger?.idle() ?? Promise.resolve(),
		async stop() {
			stopped = true;
			for (const w of [...wakers]) w();
			if (statusTimer) clearInterval(statusTimer);
			await done;
			tagger?.close();
			await tagger?.idle();
			lag.stop();
			for (const u of unsubs) u();
			if (existsSync(dirname(o.statePath)) || file.town) save();
			o.log({ k: 'stop', t: clock(), stats });
		},
	};
}
