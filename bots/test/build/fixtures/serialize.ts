// Shared by the capture script (today's code) and the golden test (the refactored code): one serializer, so a
// difference in the fixtures is a difference in behaviour, not in formatting.
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const VILLAGE_ANCHOR = { x: 296, z: 260 };
export const CITY_ANCHOR = { x: 120, z: 300 };
export const VILLAGE_KINDS = ['house', 'house_big', 'blacksmith', 'library', 'church', 'farm', 'stall', 'well'];
export const CITY_KINDS = ['skyscraper', 'office', 'apartment', 'mansion', 'park', 'supertall', 'round_tower', 'hotel', 'hospital', 'fire_station', 'school', 'city_hall', 'mall', 'stadium'];


interface Handle { stop(): Promise<void>; file: { town: unknown } }
/** Starts a bot of `kind` with rng seed `seed` on its own fake world, its state at `statePath`. */
export type Runner = (kind: 'village' | 'city', seed: number, statePath: string, maxRadius?: number) => Handle;

/** The plan cases (gate 2): fresh, a second district (a past box and a sibling bot's town), a forced wider search. */
export interface PlanCase { id: string; kind: 'village' | 'city'; seed: number; past?: boolean; maxRadius?: number }
export const PLAN_CASES: readonly PlanCase[] = [
	...(['village', 'city'] as const).flatMap((kind) => [11, 2024, 777777].map((seed) => ({ id: `${kind}-fresh-${seed}`, kind, seed }))),
	{ id: 'village-second-11', kind: 'village', seed: 11, past: true },
	{ id: 'city-second-11', kind: 'city', seed: 11, past: true },
	{ id: 'village-widen-2024', kind: 'village', seed: 2024, maxRadius: 25 },
	{ id: 'city-widen-2024', kind: 'city', seed: 2024, maxRadius: 40 },
];

interface PlanLike {
	centre: unknown; plazaY: number; style: string; box: unknown; grid?: unknown;
	segments: Array<{ id: string; start: unknown; dir: unknown; len: number }>;
	buildings: Array<{ kind: string; seed: number; origin: unknown; front: unknown; floorY: number; box: unknown }>;
	lamps: unknown[];
}
interface TownLike { style: string; plan: PlanLike; elements: Array<{ id: string; kind: string }> }

/** The parts of a saved town that define behaviour: the plan and the build order. */
export function serializeTown(t: TownLike | null): unknown {
	if (!t) return null;
	const p = t.plan;
	return {
		style: t.style, centre: p.centre, plazaY: p.plazaY, box: p.box, grid: p.grid ?? null,
		segments: p.segments.map((s) => [s.id, s.start, s.dir, s.len]),
		buildings: p.buildings.map((b) => [b.kind, b.seed, b.origin, b.front, b.floorY, b.box]),
		lamps: p.lamps,
		elements: t.elements.map((e) => `${e.kind}:${e.id}`),
	};
}

/**
 * Runs every case until its plan is saved. A second-district case first writes the state a finished district leaves
 * (its fresh plan's box in `past`) and a sibling bot's state file beside it.
 */
export async function capturePlan(run: Runner): Promise<Record<string, unknown>> {
	const out: Record<string, unknown> = {};
	const boxes: Record<string, unknown> = {};
	for (const c of PLAN_CASES) {
		const dir = mkdtempSync(join(tmpdir(), 'golden-'));
		const statePath = join(dir, 'Bot.json');
		if (c.past) {
			const first = boxes[`${c.kind}-fresh-${c.seed}`] as { x0: number; x1: number; z0: number; z1: number };
			writeFileSync(statePath, JSON.stringify({ v: 1, town: null, past: [first], owned: {} }));
			const w = first.x1 - first.x0;
			writeFileSync(join(dir, 'Other.json'), JSON.stringify({ v: 1, town: null, past: [{ x0: first.x0, x1: first.x1, z0: first.z1 + 20, z1: first.z1 + 20 + w }], owned: {} }));
		}
		const h = run(c.kind, c.seed, statePath, c.maxRadius);
		const end = Date.now() + 180_000;
		while (Date.now() < end && !h.file.town) await new Promise((r) => setTimeout(r, 50));
		await h.stop();
		const t = h.file.town as TownLike | null;
		if (t) boxes[c.id] = t.plan.box;
		out[c.id] = serializeTown(t);
	}
	return out;
}

export type Gen = (kind: string, style: { name: string }, seed: number) => { cells: Map<string, string>; doorX: number | null; w: number; d: number };

/** sha1 of every blueprint (kind × every style of its family × seeds 1–5). */
export function captureBlueprints(gen: Gen, families: { village: ReadonlyArray<{ name: string }>; city: ReadonlyArray<{ name: string }> }): Record<string, string> {
	const out: Record<string, string> = {};
	const one = (kind: string, styles: ReadonlyArray<{ name: string }>) => {
		for (const st of styles) for (let seed = 1; seed <= 5; seed++) {
			const bp = gen(kind, st, seed);
			const cells = [...bp.cells].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join(';');
			out[`${kind}|${st.name}|${seed}`] = createHash('sha1').update(`${bp.w},${bp.d},${bp.doorX};${cells}`).digest('hex');
		}
	};
	for (const k of VILLAGE_KINDS) one(k, families.village);
	for (const k of CITY_KINDS) one(k, families.city);
	return out;
}
