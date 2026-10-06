// A hand-built estate district for the geotag tests: a real boulevard in pieces and two real Roman villas facing it
// (one a side), with the planner's own element ids (`estateElements`), all `status`. No world needed.
import type { Col, Dir } from '../../src/build/engine/geometry.js';
import type { PlacedBuilding, Segment, Town, TownElement, TownPlan } from '../../src/build/engine/state.js';
import { blueprintOf } from '../../src/build/library/registry.js';
import { STYLE_FAMILIES, type CityStyle } from '../../src/build/library/styles.data.js';
import { BOULEVARD_HALF, boulevardPieces, estateElements, placeFacing } from '../../src/build/planners/estate.js';

export const ESTATE_STYLE = STYLE_FAMILIES.roman[0] as CityStyle;

/** A boulevard of `len` cells from `start` along `dir` (in pieces of 24) and, unless `villas: false`, a villa on each side at 10 along. */
export function estateDistrict(o: { start?: Col; dir?: Dir; len?: number; y?: number; villas?: boolean; status?: TownElement['status']; id?: string } = {}): Town {
	const dir = o.dir ?? { x: 1, z: 0 };
	const y = o.y ?? 70;
	const road: Segment = { id: 'm', start: o.start ?? { x: 100, z: 300 }, dir, len: o.len ?? 60, half: BOULEVARD_HALF };
	const buildings: PlacedBuilding[] = [];
	if (o.villas !== false) {
		const bp = blueprintOf('roman_villa', ESTATE_STYLE, 1);
		buildings.push(placeFacing(bp, 'roman_villa', 1, road, 1, 10, y), placeFacing(bp, 'roman_villa', 1, road, -1, 10, y));
	}
	const segments = boulevardPieces(road);
	const xs = [road.start.x, road.start.x + dir.x * (road.len - 1), ...buildings.flatMap((b) => [b.box.x0, b.box.x1])];
	const zs = [road.start.z, road.start.z + dir.z * (road.len - 1), ...buildings.flatMap((b) => [b.box.z0, b.box.z1])];
	const box = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
	const plan: TownPlan = { centre: { x: (box.x0 + box.x1) >> 1, z: (box.z0 + box.z1) >> 1 }, plazaY: y, style: ESTATE_STYLE.name, segments, buildings, lamps: [], box };
	const elements = estateElements(plan);
	for (const e of elements) Object.assign(e, { status: o.status ?? 'done', placed: 5 });
	return { id: o.id ?? 'tn1', style: ESTATE_STYLE.name, plan, elements, status: 'building', t: 0 };
}

/** The villa's real door x. */
export const villaDoorX = (b: PlacedBuilding): number | null => blueprintOf(b.kind, ESTATE_STYLE, b.seed).doorX;
