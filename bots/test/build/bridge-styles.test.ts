import { describe, expect, it } from 'vitest';
import { blockNames } from 'minicraft-bot';
import { roadStyleOf } from '../../src/build/library/registry.js';
import { BRIDGE_SLOTS, STYLE_FAMILIES, styleBlocksOf } from '../../src/build/library/styles.data.js';

const known = new Set(blockNames());
const everyStyle = Object.entries(STYLE_FAMILIES).flatMap(([family, set]) => set.map((s) => ({ family, s })));

describe('bridge style slots', () => {
	it('every style of every family has all six slots, each a real catalog block', () => {
		expect(everyStyle.length).toBeGreaterThanOrEqual(12);
		for (const { family, s } of everyStyle) for (const k of BRIDGE_SLOTS) {
			const b = s[k];
			expect(typeof b, `${family}/${s.name}.${k}`).toBe('string');
			expect(known.has(b), `${family}/${s.name}.${k} = ${b}`).toBe(true);
		}
	});
	// Red on: a slot set to 'chain', 'fence', 'lantern' or any name the catalog lacks; to a liquid; to TNT or a falling block.
	it('no slot is a liquid, TNT or a block that falls', () => {
		for (const { family, s } of everyStyle) for (const k of BRIDGE_SLOTS) {
			expect(['water', 'lava', 'tnt', 'sand', 'red_sand', 'gravel'].includes(s[k]), `${family}/${s.name}.${k}`).toBe(false);
		}
	});
	// Red on: rail = deck in some style (the railing would vanish into the deck), or a rail equal to the road block.
	it('the railing is a different block from the deck, and the deck is not the lamp', () => {
		for (const { family, s } of everyStyle) {
			expect(s.rail, `${family}/${s.name}`).not.toBe(s.deck);
			expect(s.deck, `${family}/${s.name}`).not.toBe(s.light);
			expect(s.pier, `${family}/${s.name}`).not.toBe(s.light);
		}
	});
	// Red on: BRIDGE_SLOTS dropped from styleBlocks(): the town/large tests would stop checking the new slots.
	it('styleBlocksOf lists the bridge slots, so the existing style tests cover them', () => {
		for (const { s } of everyStyle) {
			const all = new Set(styleBlocksOf(s));
			for (const k of BRIDGE_SLOTS) expect(all.has(s[k]), `${s.name}.${k}`).toBe(true);
		}
	});
	// Red on: roadStyleOf returning STYLE_FAMILIES[family][index] unwrapped (undefined past the end), or not throwing on a typo.
	it('roadStyleOf wraps the index and rejects an unknown family', () => {
		expect(roadStyleOf('village', 0).name).toBe(STYLE_FAMILIES.village[0].name);
		expect(roadStyleOf('city', 4).name).toBe(STYLE_FAMILIES.city[4 % STYLE_FAMILIES.city.length].name);
		expect(roadStyleOf('roman', -1).name).toBe(STYLE_FAMILIES.roman[STYLE_FAMILIES.roman.length - 1].name);
		expect(() => roadStyleOf('moon')).toThrow(/unknown style family/);
	});
});
