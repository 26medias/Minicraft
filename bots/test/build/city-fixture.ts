// A hand-built city district for the geotag tests: real avenue pieces and buildings, no world needed.
import { CITY_STYLES } from '../../src/build/library/styles.data.js';
import { citySegments, placeInBlock, span } from '../../src/build/planners/city.js';
import { element } from '../../src/build/planners/planner.js';
import type { Town, TownElement, TownPlan } from '../../src/build/engine/state.js';

export const STYLE = CITY_STYLES[0];


/** A district of n × n blocks at (x0, z0): every avenue piece and one apartment per block, all `status`. */
export function district(n: number, o: { x0?: number; z0?: number; y?: number; status?: TownElement['status']; id?: string } = {}): Town {
	const grid = { x0: o.x0 ?? 100, z0: o.z0 ?? 300, n };
	const y = o.y ?? 70;
	const segments = citySegments(grid);
	const buildings = [];
	for (let bi = 0; bi < n; bi++) for (let bj = 0; bj < n; bj++) buildings.push(placeInBlock(grid, bi, bj, 'apartment', 1, STYLE, y));
	const S = span(n);
	const plan: TownPlan = { centre: { x: grid.x0 + S / 2, z: grid.z0 + S / 2 }, plazaY: y, style: STYLE.name, segments, buildings, lamps: [], box: { x0: grid.x0, x1: grid.x0 + S - 1, z0: grid.z0, z1: grid.z0 + S - 1 }, grid };
	const elements: TownElement[] = [
		...buildings.map((b, i) => element(`b${i}-${b.kind}`, 'building', 'a building', { building: b })),
		...segments.map((s) => element(`street-${s.id}`, 'street', 'an avenue', { segment: s })),
	];
	for (const e of elements) Object.assign(e, { status: o.status ?? 'done', placed: 5 });
	return { id: o.id ?? 'tn1', style: STYLE.name, plan, elements, status: 'building', t: 0 };
}
