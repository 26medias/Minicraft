// Shared by the capture script (today's code) and the golden test (the refactored code): one serializer, so a
// difference in the fixtures is a difference in behaviour, not in formatting.
import { createHash } from 'node:crypto';

export const VILLAGE_ANCHOR = { x: 296, z: 260 };
export const CITY_ANCHOR = { x: 120, z: 300 };
export const SEEDS = [1, 2, 3];
export const VILLAGE_KINDS = ['house', 'house_big', 'blacksmith', 'library', 'church', 'farm', 'stall', 'well'];
export const CITY_KINDS = ['skyscraper', 'office', 'apartment', 'mansion', 'park', 'supertall', 'round_tower', 'hotel', 'hospital', 'fire_station', 'school', 'city_hall', 'mall', 'stadium'];

export function lcg(seed: number): () => number {
	let s = seed;
	return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

interface Handle { stop(): Promise<void>; file: { town: unknown } }
export type Runner = (kind: 'village' | 'city', seed: number) => Handle;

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

export async function capturePlan(run: Runner): Promise<Record<string, unknown>> {
	const out: Record<string, unknown> = {};
	for (const kind of ['village', 'city'] as const) {
		for (const seed of SEEDS) {
			const h = run(kind, seed);
			const end = Date.now() + 120_000;
			while (Date.now() < end && !h.file.town) await new Promise((r) => setTimeout(r, 50));
			await h.stop();
			out[`${kind}-${seed}`] = serializeTown(h.file.town as TownLike | null);
		}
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
