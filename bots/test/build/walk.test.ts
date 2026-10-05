import { describe, expect, it } from 'vitest';
import { blueprintOf as anyBlueprint, LIBRARY } from '../../src/build/library/registry.js';
const CITY_KINDS = LIBRARY.filter((d) => d.family === 'city').map((d) => d.kind);
import type { Blueprint } from '../../src/build/library/draft.js';
import { CITY_STYLES } from '../../src/build/library/styles.data.js';

/** Where a player can stand in a blueprint, walking from its door: steps up 1, drops any height, 2 high. */
export function reachable(bp: Blueprint): Set<string> {
	const solid = (x: number, y: number, z: number) => y <= 0 ? (y < 0 || bp.cells.has(`${x},0,${z}`) || x < bp.box.x0 || x > bp.box.x1 || z < bp.box.z0 || z > bp.box.z1 || true) && (y < 0 || bp.cells.has(`${x},${y},${z}`) || x < bp.box.x0 || x > bp.box.x1 || z < bp.box.z0 || z > bp.box.z1) : bp.cells.has(`${x},${y},${z}`);
	const free = (x: number, y: number, z: number) => !bp.cells.has(`${x},${y},${z}`) && !bp.cells.has(`${x},${y + 1},${z}`);
	const stand = (x: number, y: number, z: number) => free(x, y, z) && (y === 1 ? true : solid(x, y - 1, z));
	const out = new Set<string>();
	const start: [number, number, number] = [bp.doorX!, 1, -2];
	const q = [start];
	out.add(start.join(','));
	while (q.length) {
		const [x, y, z] = q.pop()!;
		for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
			const nx = x + dx, nz = z + dz;
			if (nx < bp.box.x0 - 1 || nx > bp.box.x1 + 1 || nz < bp.box.z0 - 2 || nz > bp.box.z1 + 1) continue;
			const tries: number[] = [];
			if (free(x, y + 1, z) && !bp.cells.has(`${x},${y + 2},${z}`)) tries.push(y + 1);
			tries.push(y);
			for (let yy = y - 1; yy >= 1; yy--) tries.push(yy);
			for (const ny of tries) {
				if (ny < y && !free(nx, ny + 1, nz)) break;
				if (!free(nx, ny, nz)) {
					if (ny <= y) break;
					continue;
				}
				if (!stand(nx, ny, nz)) continue;
				const k = `${nx},${ny},${nz}`;
				if (!out.has(k)) {
					out.add(k);
					q.push([nx, ny, nz]);
				}
				break;
			}
		}
	}
	return out;
}

/** Indoor floor levels: at least 15 places to stand on a floor with a ceiling above within 8. */
export function indoorLevels(bp: Blueprint): number[] {
	const levels: number[] = [];
	for (let y = 1; y <= bp.box.y1; y++) {
		let n = 0;
		for (let x = bp.box.x0 + 1; x < bp.box.x1; x++) for (let z = bp.box.z0 + 1; z < bp.box.z1; z++) {
			// A floor, not the top of a room's wall (white partitions).
			const below = bp.cells.get(`${x},${y - 1},${z}`);
			if (!below || below === 'white_concrete' || bp.cells.has(`${x},${y},${z}`) || bp.cells.has(`${x},${y + 1},${z}`)) continue;
			let covered = false;
			for (let yy = y + 2; yy <= y + 8; yy++) if (bp.cells.has(`${x},${yy},${z}`)) covered = true;
			if (covered) n++;
		}
		if (n >= 15) levels.push(y);
	}
	return levels;
}

const MULTI = ['skyscraper', 'office', 'apartment', 'mansion', 'supertall', 'round_tower', 'hotel', 'hospital', 'fire_station', 'school', 'city_hall', 'mall'] as const;

describe('city buildings have rooms you can walk to', () => {
	it('every indoor floor of every building is reachable from its front door by stairs', () => {
		for (const kind of MULTI) {
			expect(CITY_KINDS.includes(kind)).toBe(true);
			for (const seed of [1, 2, 3, 4, 5]) {
				const bp = anyBlueprint(kind, CITY_STYLES[seed % CITY_STYLES.length], seed);
				const r = reachable(bp);
				const levels = indoorLevels(bp);
				const got = new Set([...r].map((k) => Number(k.split(',')[1])));
				const missing = levels.filter((y) => !got.has(y));
				expect(missing, `${kind} seed ${seed}: levels ${levels.join(' ')}`).toEqual([]);
				expect(levels.length, `${kind} seed ${seed}`).toBeGreaterThanOrEqual(2);
			}
		}
	});

	it('floors have rooms: walls with doorways inside', () => {
		for (const kind of ['apartment', 'hotel', 'office', 'hospital', 'school'] as const) {
			const bp = anyBlueprint(kind, CITY_STYLES[0], 1);
			const partitions = [...bp.cells].filter(([k, b]) => b === 'white_concrete' && (() => {
				const [x, , z] = k.split(',').map(Number);
				return x > bp.box.x0 + 1 && x < bp.box.x1 - 1 && z > 0 && z < bp.d - 1;
			})()).length;
			expect(partitions, kind).toBeGreaterThan(20);
		}
	});
});
