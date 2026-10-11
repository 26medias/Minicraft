import { describe, it, expect } from 'vitest';
import siege from '../../mods/siege/pack';
import { OWNER_PALETTE, colorForRosterIndex } from './palette';

describe('owner palette', () => {
	it('is the fixed list of the spec, in roster order', () => {
		expect(OWNER_PALETTE).toEqual([
			{ name: 'Orange', hex: '#ff8a00' }, { name: 'Blue', hex: '#3a5bff' }, { name: 'Pink', hex: '#ff2fd0' }, { name: 'Cyan', hex: '#00e5ff' },
		]);
	});

	it('no palette colour is near a siege mob colour (the beetle spot 0xffe23a, the zombie, the runner, the gate beam)', () => {
		const near = (hex: string, rgb: number) => Math.hypot(parseInt(hex.slice(1, 3), 16) - (rgb >> 16), parseInt(hex.slice(3, 5), 16) - ((rgb >> 8) & 255), parseInt(hex.slice(5, 7), 16) - (rgb & 255)) < 90;
		const mobColours = siege.mobModels.flatMap((m) => m.boxes.flatMap((b) => [b.color, ...(b.accent !== undefined ? [b.accent] : []), ...(b.marks ?? []).map((k) => k.color)]));
		expect(mobColours.length).toBeGreaterThan(10);
		for (const c of OWNER_PALETTE) for (const rgb of mobColours) expect(near(c.hex, rgb), `${c.name} is near ${rgb.toString(16)}`).toBe(false);
	});

	it('the first four colours are distinct bright hex values and the fifth wraps to the first', () => {
		const hexes = [0, 1, 2, 3].map(colorForRosterIndex);
		expect(new Set(hexes).size).toBe(4);
		for (const h of hexes) expect(h).toMatch(/^#[0-9a-f]{6}$/);
		expect(colorForRosterIndex(4)).toBe(hexes[0]);
		expect(colorForRosterIndex(5)).toBe(hexes[1]);
		expect(colorForRosterIndex(-1)).toBe(hexes[3]);
		expect(colorForRosterIndex(-4)).toBe(hexes[0]);
	});
});
