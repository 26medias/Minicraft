// Treasure Siege C2b: the world caps shared by the sieges (rules/caps.ts).
import { describe, it, expect } from 'vitest';
import { Caps } from './caps';

describe('Caps', () => {
	it('lets wavesMax waves begin, and the next one wait', () => {
		const c = new Caps({ wavesMax: 2, gateMax: 3 });
		expect(c.canStart(1)).toBe(true);
		c.start(1);
		expect(c.canStart(2)).toBe(true);
		c.start(2);
		expect(c.canStart(3)).toBe(false);
		expect(c.canStart(1)).toBe(true);   // a wave that holds a slot may ask again
		expect(c.running()).toBe(2);
	});

	it('a wave that ends frees its slot, and ending twice is harmless', () => {
		const c = new Caps({ wavesMax: 1, gateMax: 3 });
		c.start(1);
		expect(c.canStart(2)).toBe(false);
		c.end(1);
		c.end(1);
		expect(c.canStart(2)).toBe(true);
		expect(c.running()).toBe(0);
	});

	it('wavesMax 1 and a single owner: never limited', () => {
		const c = new Caps({ wavesMax: 1, gateMax: 3 });
		for (let i = 0; i < 3; i++) {
			expect(c.canStart(0)).toBe(true);
			c.start(0);
			c.end(0);
		}
	});

	it('a second wave gets the gates that are free, and at least one', () => {
		const c = new Caps({ wavesMax: 2, gateMax: 3 });
		c.start(1);
		expect(c.gatesFree(1)).toBe(3);   // alone: all three
		c.setGates(1, 2);
		expect(c.gatesFree(2)).toBe(1);
		expect(c.gatesFree(1)).toBe(3);   // its own gates are not taken from it
		c.setGates(1, 3);
		expect(c.gatesFree(2)).toBe(1);   // at least one, even when the first wave holds all three
		c.end(1);
		expect(c.gatesFree(2)).toBe(3);
	});

	it('setGates on an owner without a slot does nothing', () => {
		const c = new Caps({ wavesMax: 2, gateMax: 3 });
		c.setGates(9, 3);
		expect(c.gatesFree(1)).toBe(3);
	});
});
