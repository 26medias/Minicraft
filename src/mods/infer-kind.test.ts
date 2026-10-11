import { describe, it, expect } from 'vitest';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import { inferKind } from './infer-kind';
import { variantId } from './variants';
import vectors from './infer-kind.vectors.json';

const id = (n: string) => BLOCK_BY_NAME[n].id;

describe('inferKind', () => {
	it.each(vectors.rows as [string, string, string][])('%s -> %s is %s', (a, b, kind) => expect(inferKind(id(a), id(b))).toBe(kind));

	it('the full to empty swap is a replace, not a rotate (the ammo slot must survive the guess)', () => {
		expect(inferKind(variantId(id('berry_turret'), 0, false), variantId(id('berry_turret'), 0, true))).toBe('replace');
	});

	it('every facing change of a full turret is a rotate, and so is every one of an empty turret', () => {
		for (const empty of [false, true]) for (const a of [0, 1, 2, 3] as const) for (const b of [0, 1, 2, 3] as const) {
			if (a === b) continue;
			expect(inferKind(variantId(id('berry_turret'), a, empty), variantId(id('berry_turret'), b, empty)), `${a}->${b} empty=${empty}`).toBe('rotate');
		}
	});

	it('an empty-only block that goes full to empty is a replace', () => {
		expect(inferKind(id('pop_mine'), id('pop_mine__empty'))).toBe('replace');
	});

	it('an id outside the catalog is world', () => {
		expect(inferKind(-1, id('stone'))).toBe('world');
		expect(inferKind(id('stone'), 999999)).toBe('world');
	});
});
