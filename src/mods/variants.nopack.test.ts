// No-pack parity for the variant helpers (mod system spec §10): with no pack compiled they are the identity.
import { describe, it, expect } from 'vitest';
import { BLOCKS } from '../data/blocks.data';
import golden from './nopack.golden.json';
import { baseIdOf, facingFromYaw, isItemOnly, itemNameOf, needsTurn, nextFacingId, variantId, variantInfo } from './variants';

describe('no-pack parity: variants', () => {
	it('BLOCKS holds the golden 1010 rows, none a variant, and nothing at 65000', () => {
		expect(BLOCKS).toHaveLength(golden.blocks.length);
		expect(BLOCKS.filter((b) => b && (b.variantOf !== undefined || b.variant !== undefined))).toEqual([]);
		expect(BLOCKS[65000]).toBeUndefined();
	});

	it('every core id is its own base item, with its own name, no variant info, no turn, not item-only', () => {
		// Catches a base rule that touches core ids: a core count would move to another key.
		for (const b of BLOCKS) {
			if (!b) continue;
			expect(baseIdOf(b.id), b.name).toBe(b.id);
			expect(itemNameOf(b.id), b.name).toBe(b.name);
			expect(variantInfo(b.id), b.name).toBeNull();
			expect(nextFacingId(b.id), b.name).toBeNull();
			expect(isItemOnly(b.id), b.name).toBe(false);
			expect(needsTurn(b.id), b.name).toBe(false);
			for (const f of [0, 1, 2, 3] as const) for (const empty of [false, true]) expect(variantId(b.id, f, empty), b.name).toBe(b.id);
		}
	});

	it('an id above the catalog (a save from a build with a pack) is its own base, has no name and throws nothing', () => {
		for (const id of [1010, 65000, 65500, 2_000_000]) {
			expect(baseIdOf(id)).toBe(id);
			expect(itemNameOf(id)).toBe('');
			expect(variantInfo(id)).toBeNull();
			expect(nextFacingId(id)).toBeNull();
			expect(isItemOnly(id)).toBe(false);
		}
	});

	it('facingFromYaw still answers (it is pure maths on the yaw)', () => {
		expect([0, -Math.PI / 2, Math.PI, Math.PI / 2].map(facingFromYaw)).toEqual([0, 1, 2, 3]);
	});
});
