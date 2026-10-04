/**
 * The town bot: builds real Minecraft-style villages from patterns, with no model at all. It plans one town near the
 * nearest kid (town/plan.ts: a plaza with a well, streets following the ground, a church, a blacksmith, houses, a
 * library, farms and stalls facing the streets, lamps), then builds it piece by piece: the plaza and the well, the
 * streets and their lamps, then each building with its foundation and door path. Unlimited blocks, never mines into
 * an inventory: it clears natural cells in a building's way (instant breaks) and places only into air.
 *
 * Every edit is judged first (checkPlace / judgeSafety: kid cells and their buffer, kid bodies, the stop signal,
 * --no-edits, liquids) and counted by a Tripwire; only natural cells are ever cleared. The plan and the progress
 * persist, so a restart resumes where it stopped.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { blockId } from 'minicraft-bot';
import { inBodyBox } from '../body/guard.js';
import { StopSignal } from '../body/stop-signal.js';
import type { Body, WorldView } from '../port.js';
import type { Vec3 } from '../types.js';
import type { Action } from '../brain2/types.js';
import { Ownership } from '../brain2/ownership.js';
import { judgeSafety, Tripwire, type KidPos, type Verdict } from '../brain2/safety.js';
import { LIMITS } from '../brain2/data/limits.data.js';
import { routeTop } from '../brain2/behaviours/site-search.js';
import { checkPlace, eyeDist, PLACE_MAX } from '../builder/builder.js';
import { readBuilderRecords } from '../decorator/decor.js';
import { planAvoidBoxes } from '../foreman/plan-file.js';
import { ascend, bodyFits, flyLeg, landingFor, navigate, nearestOpenSky, openSky, StuckWatchdog } from '../nav/navigate.js';
import { pickWanderSpot, wanderer } from '../nav/wander.js';
import type { SharedCells } from '../shared/bot-cells.js';
import { drive, LagMonitor, Slicer } from '../shared/slice.js';
import { idlePaused, PresenceGate, type WhenMode } from '../shared/when.js';
import { BUILDING_NAMES } from './blueprints.js';
import { anyBlueprint } from './city-blueprints.js';
import { avenueOps, BLAST_LIMITS, CITY_LIMITS, connectorPath, linkPath, roadOps, searchCity, segmentPaving } from './city-plan.js';
import { KID_BUILD_GAP, LenientOwnership, nearBuild, type KidBuild } from './kid-builds.js';
import {
	buildingOps, KidMap, lampOps, landCounts, lotProblem, pavingOps, plazaCols, searchTown, segmentCols, Terrain, wellPlacement,
	type Box, type Col, type Op, type PlacedBuilding, type Segment, type TownPlan,
} from './plan.js';
import { CITY_STYLES, cityStyleBlocks, STYLES, styleBlocks, styleForLand, type CityStyle, type TownStyle } from './styles.data.js';

export type ElementKind = 'plaza' | 'well' | 'street' | 'lamps' | 'building' | 'link' | 'road';
export interface TownElement {
	id: string; kind: ElementKind; label: string;
	building?: PlacedBuilding; segment?: Segment; cols?: Col[];
	status: 'todo' | 'building' | 'done' | 'abandoned'; why?: string;
	/** Computed when the element starts, from the world as it is then; `next` is the first op not yet done. */
	ops?: Op[]; next: number; placed: number; cleared: number; skipped: number; t?: number;
	/** Ops put off while a kid stood in the way: tried again after the rest. */
	deferred?: number[];
	/** Clears still to blast away in batches (cities with flattening blasts), before `ops`. */
	blast?: Op[];
}
export interface Town {
	id: string; style: string; plan: TownPlan; elements: TownElement[]; status: 'building' | 'done'; t: number; doneAt?: number;
	/** The kid builds (by key, and by box) a path was planned to, or found unreachable. */
	linked?: string[];
	linkedBoxes?: Box[];
}
export interface TownFile { v: 1; town: Town | null; past: Box[]; owned: Record<string, number> }

/** A new town may start this long after the last one finished. */
export const TOWN_COOLDOWN_MS = 15 * 60_000;
/** Reach used to decide whether to move: a little under PLACE_MAX. */
const REACH = 4.4;
const WAIT_LIMIT = 40;
/** How often a city looks again for Noah's builds, and how far from its box one gets a path. */
export const REFRESH_MS = 60_000;
export const LINK_RANGE = 40;
/** At most this many cells per flattening blast, its fuse, and how far every player must be from it. */
export const BLAST_BATCH = 400;
export const BLAST_FUSE_MS = 1500;
export const BLAST_CLEAR = 16;
const UNREACHABLE_LIMIT = 12;

export function townStatePath(stateRoot: string, target: string, world: string, name: string, dir: 'town' | 'city' = 'town'): string {
	return join(stateRoot, dir, target, world, `${name}.json`);
}
export function loadTownFile(path: string): TownFile {
	try {
		const f = JSON.parse(readFileSync(path, 'utf8')) as TownFile;
		if (f && f.v === 1 && f.owned && 'town' in f) return { ...f, past: f.past ?? [] };
	} catch {
		// missing or unreadable: a fresh file
	}
	return { v: 1, town: null, past: [], owned: {} };
}
export function saveTownFile(path: string, f: TownFile): void {
	mkdirSync(dirname(path), { recursive: true });
	const tmp = `${path}.tmp-${process.pid}`;
	writeFileSync(tmp, JSON.stringify(f));
	renameSync(tmp, path);
}

/**
 * The elements of a plan, in build order: the plaza, the well and the plaza's lamps; then street by street (the one
 * with the most important building first), the street and the buildings along it; the street lamps last.
 */
export function townElements(plan: TownPlan, seed: number): TownElement[] {
	const el = (id: string, kind: ElementKind, label: string, extra: Partial<TownElement>): TownElement => ({ id, kind, label, status: 'todo', next: 0, placed: 0, cleared: 0, skipped: 0, ...extra });
	const out: TownElement[] = [
		// The well's square is left for the well (its water replaces the ground, not the paving).
		el('plaza', 'plaza', 'the plaza', { cols: plazaCols(plan.centre).filter((c) => Math.abs(c.x - plan.centre.x) > 2 || Math.abs(c.z - plan.centre.z) > 2) }),
		el('well', 'well', BUILDING_NAMES.well, { building: wellPlacement(plan.centre, plan.plazaY, seed) }),
		el('plaza-lamps', 'lamps', 'the plaza lamps', { cols: plan.lamps.slice(0, 4) }),
	];
	const firstWish = (s: Segment) => {
		const i = plan.buildings.findIndex((b) => b.street === s.id);
		return i < 0 ? Infinity : i;
	};
	const streets = [...plan.segments].sort((a, b) => firstWish(a) - firstWish(b));
	for (const s of streets) {
		out.push(el(`street-${s.id}`, 'street', `the ${s.id.endsWith('side') ? 'side street' : 'main street'}`, { segment: s }));
		plan.buildings.forEach((b, i) => {
			if (b.street === s.id) out.push(el(`b${i}-${b.kind}`, 'building', BUILDING_NAMES[b.kind], { building: b }));
		});
	}
	plan.buildings.forEach((b, i) => {
		if (!b.street || !plan.segments.some((s) => s.id === b.street)) out.push(el(`b${i}-${b.kind}`, 'building', BUILDING_NAMES[b.kind], { building: b }));
	});
	if (plan.lamps.length > 4) out.push(el('street-lamps', 'lamps', 'the street lamps', { cols: plan.lamps.slice(4) }));
	return out;
}

/**
 * A city's elements, in build order: building by building from the middle out (the skyscraper first), each after the
 * avenue pieces around its block; then the other avenues, then the lamps.
 */
export function cityElements(plan: TownPlan): TownElement[] {
	const el = (id: string, kind: ElementKind, label: string, extra: Partial<TownElement>): TownElement => ({ id, kind, label, status: 'todo', next: 0, placed: 0, cleared: 0, skipped: 0, ...extra });
	const out: TownElement[] = [];
	const done = new Set<string>();
	const street = (s: Segment) => {
		if (done.has(s.id)) return;
		done.add(s.id);
		out.push(el(`street-${s.id}`, 'street', 'an avenue', { segment: s }));
	};
	const c = plan.centre;
	const order = plan.buildings.map((b, i) => ({ b, i })).sort((p, q) => Math.hypot((p.b.box.x0 + p.b.box.x1) / 2 - c.x, (p.b.box.z0 + p.b.box.z1) / 2 - c.z) - Math.hypot((q.b.box.x0 + q.b.box.x1) / 2 - c.x, (q.b.box.z0 + q.b.box.z1) / 2 - c.z));
	for (const { b, i } of order) {
		for (const id of b.streets ?? []) {
			const s = plan.segments.find((x) => x.id === id);
			if (s) street(s);
		}
		out.push(el(`b${i}-${b.kind}`, 'building', BUILDING_NAMES[b.kind], { building: b }));
	}
	for (const s of plan.segments) street(s);
	if (plan.lamps.length) out.push(el('street-lamps', 'lamps', 'the street lights', { cols: plan.lamps }));
	return out;
}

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
	known: ReadonlySet<string>;
	/** 'village' (default) or 'city': avenues around blocks of skyscrapers, offices, apartments, mansions and parks. */
	kind?: 'village' | 'city';
	shared?: SharedCells | null;
	/** The plaza search's radii around the anchor (defaults 20..90). */
	minRadius?: number; maxRadius?: number;
	/**
	 * Breaks many cells as one edit (BotClient.breakMany, injected by the CLI): with it, a city clears each lot in
	 * flattening blasts instead of block by block, and may cut far deeper hills.
	 */
	breakMany?: (cells: ReadonlyArray<{ x: number; y: number; z: number; expect?: number }>) => Promise<Array<{ x: number; y: number; z: number }>>;
	/** A style by name instead of the land's (tests). */
	style?: string;
}
export interface TownStats { placed: number; cleared: number; refused: number; failed: number; built: number; abandoned: number; current: string }
export interface TownHandle { stop(): Promise<void>; stats: TownStats; file: TownFile; done: Promise<void> }

export function runTown(o: TownOpts): TownHandle {
	const clock = o.clock ?? (() => Date.now());
	const wd = StuckWatchdog.for(o.body, o.world);
	wd.log = (e) => o.log({ ...e, t: clock() });
	const wand = wanderer(o.body, o.world, { rng: o.rng, clock, log: o.log });
	const gate = new PresenceGate({ mode: o.when ?? 'always', players: () => o.body.players(), clock, log: (e) => o.log({ ...e, t: clock() }) });
	const paused = () => gate.paused();
	const pace = o.paceMs ?? 650;
	const file = loadTownFile(o.statePath);
	// A city lets a kid help (kid-builds.ts): only his real builds are kid cells; it never pauses when he breaks a block.
	const lenient = o.kind === 'city' ? new LenientOwnership(o.world, () => file.owned, o.shared ? () => o.shared!.cells() : undefined) : null;
	const own: Ownership = lenient ?? new Ownership(o.world, () => file.owned, o.shared ? () => o.shared!.cells() : undefined);
	const kidDist = lenient ? KID_BUILD_GAP : LIMITS.SITE_KID_DIST;
	const what = o.kind === 'city' ? 'city' : 'village';
	let kidBuilds: KidBuild[] = [];
	let builtAt = -Infinity;
	/** Finds Noah's builds again (at most every REFRESH_MS unless forced), around `centre`. */
	const refreshBuilds = (centre: Col, r: number, force = false) => {
		if (!lenient || (!force && builtAt !== -Infinity && clock() - builtAt < REFRESH_MS)) return;
		kidBuilds = lenient.refresh(o.world, centre, r);
		builtAt = clock();
	};
	const stop = new StopSignal(LIMITS.STOP_SIGNAL_MS);
	const trip = new Tripwire();
	const stats: TownStats = { placed: 0, cleared: 0, refused: 0, failed: 0, built: 0, abandoned: 0, current: 'starting' };
	const city = o.kind === 'city';
	const blasting = city && !!o.breakMany;
	const lotLimits = blasting ? BLAST_LIMITS : CITY_LIMITS;
	const styles: TownStyle[] = city
		? CITY_STYLES.filter((s) => cityStyleBlocks(s).every((b) => o.known.has(b)))
		: STYLES.filter((s) => styleBlocks(s).every((b) => o.known.has(b)));
	if (styles.length === 0) throw new Error('no town style has only known blocks');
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
	const kidsNow = (): KidPos[] => o.body.players().filter((p) => !p.bot && p.hasPos).map((p) => ({ name: p.name, x: p.x, y: p.y, z: p.z }));
	const styleOf = (t: Town): TownStyle => styles.find((s) => s.name === t.style) ?? styles[0];

	function avoidBoxes(): Array<{ min: Vec3; max: Vec3 }> {
		const box = (b: Box, m: number) => ({ min: { x: b.x0 - m, y: 0, z: b.z0 - m }, max: { x: b.x1 + m, y: 255, z: b.z1 + m } });
		return [
			...(o.builderDir ? readBuilderRecords(o.builderDir).builds.map(({ build: b }) => ({ min: b.origin, max: { x: b.origin.x + b.w - 1, y: b.origin.y + b.h - 1, z: b.origin.z + b.d - 1 } })) : []),
			...planAvoidBoxes(o.planPath),
			...file.past.map((b) => box(b, 8)),
			...otherTowns().map((b) => box(b, 8)),
		];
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

	async function plan(): Promise<Town | null> {
		const kids = kidsNow();
		const p = o.body.pose();
		const kid = kids.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
		// A city grows district by district: the next one next to the last (joined to it by a road).
		const olderCities = city ? [...file.past, ...otherTowns()] : [];
		const last = olderCities.length ? (file.past.at(-1) ?? olderCities[0]) : null;
		const anchor = last
			? { x: Math.round((last.x0 + last.x1) / 2), z: Math.round((last.z0 + last.z1) / 2) }
			: kid ? { x: Math.round(kid.x), z: Math.round(kid.z) } : { x: Math.round(o.spawn.x), z: Math.round(o.spawn.z) };
		const maxR = o.maxRadius ?? 90;
		let lastTer: Terrain | null = null;
		stats.current = `looking for a place for a ${what}`;
		const pickStyle = (c: Col): TownStyle => (o.style ? styles.find((s) => s.name === o.style) : null) ?? styleForLand(landCounts(o.world, c));
		// Near the kid first; when other towns and the land leave no room, farther out (as brain2's LEASH_STEPS).
		let r: Awaited<ReturnType<typeof drive<{ plan: TownPlan | null; counts: Record<string, number>; tried: number }>>> = null;
		let minR = last ? Math.round(Math.hypot(last.x1 - last.x0, last.z1 - last.z0) / 2) + 20 : o.minRadius ?? 20;
		for (const R of [maxR, Math.round(maxR * 1.7), Math.round(maxR * 2.5)]) {
			refreshBuilds(anchor, R + 60, true);
			const kidMap = new KidMap(o.world, own, anchor, R + 60);
			const ter = new Terrain({ world: o.world, own, spawn: o.spawn, kids: kidMap, avoid: avoidBoxes(), kidDist });
			lastTer = ter;
			const cityStyle = (styles.find((s) => s.name === o.style) ?? styles[Math.floor(o.rng() * styles.length) % styles.length]) as CityStyle;
			const search = city
				? searchCity(ter, { anchor, minR, maxR: R, step: 10, style: cityStyle, rng: o.rng, blasting })
				: searchTown(ter, { anchor, minR, maxR: R, step: 6, style: pickStyle, rng: o.rng });
			r = await drive(search, new Slicer(), () => !stopped);
			if (!r) return null;
			if (r.plan) break;
			o.log({ k: 'search-failed', t: clock(), anchor, radius: R, tried: r.tried, rejections: r.counts });
			minR = R;
		}
		if (!r?.plan) return null;
		const id = clock().toString(36);
		const town: Town = { id, style: r.plan.style, plan: r.plan, elements: city ? cityElements(r.plan) : townElements(r.plan, Math.floor(o.rng() * 2 ** 31)), status: 'building', t: clock() };
		if (city && olderCities.length && lastTer) {
			// The road to the nearest older district, built right after the first building.
			const c = r.plan.centre;
			const old = [...olderCities].sort((a, b) => Math.hypot((a.x0 + a.x1) / 2 - c.x, (a.z0 + a.z1) / 2 - c.z) - Math.hypot((b.x0 + b.x1) / 2 - c.x, (b.z0 + b.z1) / 2 - c.z))[0];
			const road = connectorPath(r.plan, old, lastTer, styles.find((s) => s.name === r!.plan!.style) as CityStyle);
			o.log({ k: 'connector', t: clock(), to: old, cells: road?.length ?? null });
			if (road) {
				const at = town.elements.findIndex((e) => e.kind === 'building') + 1;
				town.elements.splice(at, 0, { id: 'road-to-old', kind: 'road', label: 'a road to the next district', cols: road, status: 'todo', next: 0, placed: 0, cleared: 0, skipped: 0 });
			}
		}
		file.town = town;
		save();
		o.log({
			k: 'village', t: clock(), id, style: town.style, centre: r.plan.centre, anchor, streets: r.plan.segments.length,
			buildings: r.plan.buildings.map((b) => b.kind), lamps: r.plan.lamps.length, box: r.plan.box,
		});
		return town;
	}

	/** Ops for an element, from the world as it is now. */
	function opsFor(t: Town, e: TownElement): Op[] {
		const s = styleOf(t);
		if (e.kind === 'plaza') return pavingOps(o.world, own, e.cols!, s.plaza);
		if (e.kind === 'street' && t.plan.grid) return avenueOps(o.world, own, segmentPaving(e.segment!, t.plan.grid, s as CityStyle), t.plan.plazaY, s.foundation);
		if (e.kind === 'street') return pavingOps(o.world, own, segmentCols(e.segment!), s.road);
		if (e.kind === 'lamps') return e.cols!.flatMap((c) => lampOps(o.world, c, s.post, s.light));
		if (e.kind === 'road') return roadOps(o.world, own, e.cols!, s.road);
		if (e.kind === 'link') return [...pavingOps(o.world, own, e.cols!, (s as CityStyle).sidewalk ?? s.road, { trees: true }), ...lampOps(o.world, e.cols![0], s.post, s.light)];
		const b = e.building!;
		return buildingOps(o.world, own, anyBlueprint(b.kind, s, b.seed), b, s.foundation, t.plan.grid ? CITY_LIMITS.maxFill : undefined);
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

	/** A spot to hover at, within reach of `cell`, clear of the body and of cells still to be placed; nearest first. */
	function hoverSpot(cell: Vec3, pending: ReadonlySet<string>): Vec3 | null {
		const p = o.body.pose();
		let best: Vec3 | null = null, bestD = Infinity;
		for (const dy of [2, 3, 1, 0, 4]) {
			for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) {
				const fx = cell.x + dx, fy = cell.y + dy, fz = cell.z + dz;
				if (!bodyFits(o.world, fx, fy, fz)) continue;
				if (o.world.isLiquid(o.world.getBlock(fx, fy, fz)) || o.world.isLiquid(o.world.getBlock(fx, fy + 1, fz))) continue;
				if (pending.has(`${fx},${fy},${fz}`) || pending.has(`${fx},${fy + 1},${fz}`)) continue;
				const s = { x: fx + 0.5, y: fy, z: fz + 0.5 };
				if (eyeDist(s, cell) > REACH || inBodyBox(cell, [s]) || overHead(cell, s)) continue;
				// Only under open sky: a spot under the roof being built is how a bot gets shut in.
				if (!openSky(o.world, fx, fz, fy)) continue;
				const d = Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z) + (dy === 0 ? 2 : 0);
				if (d < bestD) {
					best = s;
					bestD = d;
				}
			}
		}
		return best;
	}

	async function reach(cell: Vec3, pending: ReadonlySet<string>): Promise<boolean> {
		const p = o.body.pose();
		if (eyeDist(p, cell) <= REACH && !inBodyBox(cell, [p]) && !overHead(cell, p)) return true;
		const spot = hoverSpot(cell, pending);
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

	/** done / skip (never to be done) / wait (a kid in the way: put off) / pause (stop signal, --no-edits: leave the element as it is) / retry. */
	type OpResult = 'done' | 'skip' | 'wait' | 'pause' | 'retry' | 'unreachable';
	let ownBodyTries = 0;
	/** The last element and position a 'lot' line was logged for (a paused element resumes silently). */
	let lastLot = '';

	async function doOp(op: Op, pending: ReadonlySet<string>, e: TownElement): Promise<OpResult> {
		const cell = { x: op.x, y: op.y, z: op.z };
		const cur = o.world.getBlock(op.x, op.y, op.z);
		const verdict = (): Verdict => op.b === null
			? (own.classify(op.x, op.y, op.z) !== 'natural'
				? { ok: false, tier: 'safety', reason: 'not natural', planVeto: false }
				: judgeSafety({ kind: 'break', cell } as Action, {
					world: o.world, own, kids: kidsNow(), stop, now: clock(), lastEditT, noEdits: o.noEdits, inventory: {}, halted: trip.halted,
					helpBuild: false, planOwns: () => true, allowFree: true,
				}))
			: checkPlace(cell, op.b, { world: o.world, own, kids: kidsNow(), stop, now: clock(), lastEditT, noEdits: o.noEdits, halted: trip.halted, self: o.body.pose() });
		// A city keeps KID_BUILD_GAP from Noah's builds while it builds, not only when it plans.
		if (lenient && e.kind !== 'link' && nearBuild(kidBuilds, op.x, op.y, op.z)) return 'skip';
		if (op.b === null) {
			if (cur === 0) return 'done';
			if (o.world.isLiquid(cur)) return 'skip'; // never water or lava
			if (own.classify(op.x, op.y, op.z) !== 'natural') return 'skip';
		} else if (cur !== 0) {
			return o.world.blockName(cur) === op.b ? 'done' : 'skip';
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
		if (!(await reach(cell, pending))) {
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
		if (e.segment) return segmentCols(e.segment);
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
	/** A player (not a bot) within BLAST_CLEAR of any of the cells. */
	const playerNear = (cells: ReadonlyArray<{ x: number; z: number }>) => {
		const ps = o.body.players().filter((p) => p.hasPos && !p.bot);
		return ps.some((p) => cells.some((q) => Math.hypot(p.x - (q.x + 0.5), p.z - (q.z + 0.5)) < BLAST_CLEAR));
	};

	async function blastAway(t: Town, e: TownElement, cityR: number): Promise<'done' | 'pause' | 'stopped'> {
		const tnt = blockId('flatten_tnt') ?? 0;
		while (e.blast!.length) {
			if (!alive()) return 'stopped';
			refreshBuilds(t.plan.centre, cityR);
			const batch = e.blast!.slice(0, BLAST_BATCH);
			const c = batch.reduce((a, q) => ({ x: a.x + q.x / batch.length, y: Math.max(a.y, q.y), z: a.z + q.z / batch.length }), { x: 0, y: 0, z: 0 });
			if (playerNear(batch)) return 'pause';
			const ok: Array<{ x: number; y: number; z: number; expect: number }> = [];
			const later: Op[] = [];
			for (const q of batch) {
				const v = o.world.getBlock(q.x, q.y, q.z);
				if (v === 0 || o.world.isLiquid(v) || own.classify(q.x, q.y, q.z) !== 'natural' || nearBuild(kidBuilds, q.x, q.y, q.z)) continue;
				const verdict = judgeSafety({ kind: 'break', cell: { x: q.x, y: q.y, z: q.z } } as Action, {
					world: o.world, own, kids: kidsNow(), stop, now: clock(), lastEditT: null, noEdits: o.noEdits, inventory: {}, halted: trip.halted,
					helpBuild: false, planOwns: () => true, allowFree: true,
				});
				if (verdict.ok) ok.push({ x: q.x, y: q.y, z: q.z, expect: v });
				else if (verdict.reason.startsWith('stop signal') || verdict.reason === '--no-edits' || verdict.reason.startsWith('edits halted')) return 'pause';
				else if (verdict.reason === 'kid body buffer') later.push(q);
			}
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
					return 'pause';
				}
				// His builds as they are now (one may have just reached its 25th block): never in a blast.
				refreshBuilds(t.plan.centre, cityR, true);
				const sure = ok.filter((q) => own.classify(q.x, q.y, q.z) === 'natural' && !nearBuild(kidBuilds, q.x, q.y, q.z));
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

	/**
	 * Noah's builds near the city that have no path yet: a path from the nearest avenue to each, built next (inserted
	 * at `at` in the element list). Builds with no route are remembered too, so they are not routed again.
	 */
	function linkBuilds(t: Town, at: number): void {
		const b = t.plan.box;
		const r = Math.max(b.x1 - b.x0, b.z1 - b.z0) / 2 + LINK_RANGE + 20;
		refreshBuilds(t.plan.centre, r);
		t.linked ??= [];
		const near = (k: KidBuild) => k.box.x1 >= b.x0 - LINK_RANGE && k.box.x0 <= b.x1 + LINK_RANGE && k.box.z1 >= b.z0 - LINK_RANGE && k.box.z0 <= b.z1 + LINK_RANGE;
		const ter = new Terrain({ world: o.world, own, spawn: o.spawn, kids: new KidMap(o.world, own, t.plan.centre, r), avoid: [], kidDist });
		t.linkedBoxes ??= [];
		const overlaps = (a: Box, b: Box) => a.x0 <= b.x1 + 2 && a.x1 >= b.x0 - 2 && a.z0 <= b.z1 + 2 && a.z1 >= b.z0 - 2;
		for (const k of kidBuilds) {
			// One path per build, even as he makes it bigger (its box grows, its key moves).
			if (t.linked.includes(k.key) || t.linkedBoxes.some((b) => overlaps(b, k.box)) || !near(k)) continue;
			t.linked.push(k.key);
			t.linkedBoxes.push({ x0: k.box.x0, x1: k.box.x1, z0: k.box.z0, z1: k.box.z1 });
			const path = linkPath(t.plan, k, kidBuilds.filter((x) => x !== k), ter);
			o.log({ k: 'kid-build', t: clock(), key: k.key, cells: k.cells, box: k.box, path: path?.length ?? null });
			if (!path) continue;
			t.elements.splice(at, 0, { id: `link-${k.key}`, kind: 'link', label: "a path to Noah's build", cols: path, status: 'todo', next: 0, placed: 0, cleared: 0, skipped: 0 });
		}
		save();
	}

	/** Runs an element's remaining ops; returns when it is finished or interrupted (stopped, paused, halted). */
	async function buildElement(t: Town, e: TownElement): Promise<void> {
		const cityR = Math.max(t.plan.box.x1 - t.plan.box.x0, t.plan.box.z1 - t.plan.box.z0) / 2 + LINK_RANGE + 20;
		refreshBuilds(t.plan.centre, cityR);
		if (e.status === 'todo') {
			// The 12-from-a-kid's-cell rule, again: a kid may have built nearby since the plan.
			const cols = elementCols(e);
			if (cols.length) {
				const kids = new KidMap(o.world, own, cols[0], 80);
				const near = (c: Col) => kids.near(c.x, c.z, kidDist);
				if (e.kind === 'lamps') e.cols = e.cols!.filter((c) => !near(c));
				else if (e.kind !== 'link' && cols.some(near)) {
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
				const why = lotProblem(ter, anyBlueprint(b.kind, styleOf(t), b.seed), b, new Set(), t.plan.grid ? lotLimits : undefined);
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
			if (blasting && t.plan.grid) {
				// Every clear goes in the flattening blasts first; then the placements, block by block.
				e.blast = e.ops.filter((op) => op.b === null);
				e.ops = e.ops.filter((op) => op.b !== null);
			}
			e.next = 0;
			e.status = 'building';
			e.t = clock();
			save();
		}
		if (e.blast?.length) {
			const r = await blastAway(t, e, cityR);
			if (r !== 'done') {
				if (r === 'pause') {
					save();
					stats.current = `waiting to blast ${e.label} (a player near, a stop signal or --no-edits)`;
					await sleep(5000);
				}
				return;
			}
		}
		const ops = e.ops ?? [];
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
			refreshBuilds(t.plan.centre, cityR);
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
		while (!stopped && !paused() && clock() < until) {
			if (o.rng() < 0.6) {
				const a = o.rng() * Math.PI * 2;
				o.body.lookAt(c.x + Math.cos(a) * 8, y + 2 + o.rng() * 3, c.z + Math.sin(a) * 8);
			} else {
				await wand.go(pickWanderSpot(o.world, { x: c.x + 0.5, z: c.z + 0.5 }, o.rng, 2, 8), () => !stopped && !paused() && clock() < until + 5000);
			}
			await sleep(Math.min(until - clock(), 2500 + o.rng() * 2500));
		}
	}

	async function once(): Promise<void> {
		const prev = file.town;
		if (prev?.status === 'done' && prev.doneAt !== undefined && clock() - prev.doneAt >= TOWN_COOLDOWN_MS) {
			file.past.push(prev.plan.box);
			file.town = null;
			save();
		}
		const t = file.town ?? (await plan());
		if (!t) {
			stats.current = `no place for a ${what} found; waiting`;
			await sleep(60_000);
			return;
		}
		for (let i = 0; i < t.elements.length; i++) {
			if (!alive()) return;
			if (t.elements[i].status === 'done' || t.elements[i].status === 'abandoned') continue;
			// A path to a new build of Noah's goes in here, before this element.
			if (lenient && t.elements[i].status === 'todo') linkBuilds(t, i);
			const e = t.elements[i];
			await buildElement(t, e);
			if (e.status === 'building') return;
		}
		if (!alive()) return;
		if (t.status !== 'done') {
			t.status = 'done';
			t.doneAt = clock();
			save();
			o.log({ k: 'village-end', t: clock(), id: t.id, elements: t.elements.map((e) => `${e.id} ${e.status}`) });
			o.body.fx({ kind: 'firework', x: t.plan.centre.x, y: t.plan.plazaY + 14, z: t.plan.centre.z });
		}
		const nextMin = Math.max(0, Math.ceil((TOWN_COOLDOWN_MS - (clock() - (t.doneAt ?? clock()))) / 60_000));
		stats.current = `the ${t.style} ${what} is finished; resting${lenient ? '' : ' in the plaza'} (next ${what} in ${nextMin} min)`;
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
	const done = loop();
	return {
		stats,
		file,
		done,
		async stop() {
			stopped = true;
			for (const w of [...wakers]) w();
			if (statusTimer) clearInterval(statusTimer);
			await done;
			lag.stop();
			for (const u of unsubs) u();
			if (existsSync(dirname(o.statePath)) || file.town) save();
			o.log({ k: 'stop', t: clock(), stats });
		},
	};
}
