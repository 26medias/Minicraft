import { describe, expect, it } from 'vitest';
import { blueprintOf as anyBlueprint, LIBRARY } from '../../src/build/library/registry.js';
const CITY_KINDS = LIBRARY.filter((d) => d.family === 'city').map((d) => d.kind);
import { reachable, indoorLevels } from './walk-helpers.js';
import { CITY_STYLES } from '../../src/build/library/styles.data.js';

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
