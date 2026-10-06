import { describe, expect, it } from 'vitest';
import { TAG_PALETTE, tagColor } from './geotag-style';

describe('geotag palette', () => {
	// Red on: a palette with a duplicate or a malformed entry (two types would be indistinguishable).
	it('has 8 distinct #rrggbb colours', () => {
		expect(TAG_PALETTE).toHaveLength(8);
		expect(new Set(TAG_PALETTE).size).toBe(8);
		for (const c of TAG_PALETTE) expect(c).toMatch(/^#[0-9a-f]{6}$/);
	});

	// Red on: any change to the hash or the palette order (the colours are a documented contract: docs/geotags.md;
	// also on Math.random or an insertion-order cache, which make the colour of a type unstable).
	it('pins the standard types to fixed colours', () => {
		expect([...TAG_PALETTE]).toEqual(['#ff4d4d', '#ffa31a', '#ffe14d', '#4dff88', '#33e0ff', '#4d7dff', '#b24dff', '#ff4dd2']);
		expect(tagColor('road')).toBe(TAG_PALETTE[3]);
		expect(tagColor('intersection')).toBe(TAG_PALETTE[0]);
		expect(tagColor('road-end')).toBe(TAG_PALETTE[7]);
		expect(tagColor('door')).toBe(TAG_PALETTE[1]);
		expect(tagColor('link')).toBe(TAG_PALETTE[1]);
		expect(tagColor('building')).toBe(TAG_PALETTE[5]);
		expect(tagColor('district')).toBe(TAG_PALETTE[7]);
	});

	it('is stable for any type, including an unknown one and the empty string', () => {
		expect(tagColor('my-own-type')).toBe(tagColor('my-own-type'));
		expect(TAG_PALETTE).toContain(tagColor('my-own-type'));
		expect(TAG_PALETTE).toContain(tagColor(''));
	});
});
