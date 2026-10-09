import { describe, it, expect } from 'vitest';
import { definePack, type PackDef } from './types';
import { fixturePack } from './pack-fixture';
import { facingTiles } from './tiles';
import { one } from '../data/recipes.data';

const base = (): PackDef => ({ ...fixturePack() });
const mutated = (patch: Partial<PackDef>): PackDef => ({ ...base(), ...patch });

describe('definePack (spec §3.1)', () => {
	it('fills the defaults: craftedOnly true, itemOnly false, usesTreasure false, no tracked blocks', () => {
		// Catches a default that flips: a pack block placeable for free (craftedOnly false) would break the count rule.
		const p = definePack({ ...base(), usesTreasure: undefined, trackedBlocks: undefined });
		expect(p.usesTreasure).toBe(false);
		expect(p.trackedBlocks).toEqual([]);
		expect(p.blocks.every((b) => b.craftedOnly === true)).toBe(true);
		expect(p.blocks.find((b) => b.name === 'fix_item')!.itemOnly).toBe(true);
		expect(p.blocks.find((b) => b.name === 'fix_gun')!.itemOnly).toBe(false);
		const free = definePack({ ...base(), blocks: base().blocks.map((b) => ({ ...b, craftedOnly: false })) });
		expect(free.blocks.every((b) => b.craftedOnly === false)).toBe(true);
	});

	it('freezes the pack all the way down, and keeps rules() callable', () => {
		const p = fixturePack({ rules: () => ({ init: () => ({}) }) });
		expect(Object.isFrozen(p)).toBe(true);
		expect(Object.isFrozen(p.blocks)).toBe(true);
		expect(Object.isFrozen(p.blocks[0])).toBe(true);
		expect(Object.isFrozen(p.derivedTextures.fix_plain.tint)).toBe(true);
		expect(Object.isFrozen(p.research[0].needs[0])).toBe(true);
		expect(typeof p.rules).toBe('function');
		expect(() => { (p.blocks as unknown as unknown[]).push(1); }).toThrow(TypeError);
	});

	it('does not touch its input', () => {
		const input = base();
		const before = JSON.stringify(input);
		definePack({ ...input, blocks: input.blocks.map((b) => ({ ...b })) });
		expect(JSON.stringify(input)).toBe(before);
	});

	it('refuses a bad shape with the pack name in the message', () => {
		// Catches a malformed pack that would crash later, far from the file that is wrong.
		expect(() => definePack(mutated({ name: 'Bad Name' }))).toThrow(/definePack\(Bad Name\).*name must match/);
		expect(() => definePack(mutated({ name: 'x'.repeat(33) }))).toThrow(/name must match/);
		expect(() => definePack(mutated({ idRange: [5, 1] }))).toThrow(/idRange/);
		expect(() => definePack(mutated({ ids: undefined as never }))).toThrow(/ids/);
		expect(() => definePack(mutated({ research: undefined as never }))).toThrow(/arrays/);
		expect(() => definePack(mutated({ blocks: [{ ...base().blocks[0], form: 'round' as never }] }))).toThrow(/form must be/);
		expect(() => definePack(mutated({ blocks: [{ ...base().blocks[0], tiles: { all: 'x' } as never }] }))).toThrow(/tiles are \{front,frontEmpty,side,sideEmpty,top,topEmpty\}/);
		expect(() => definePack(mutated({ blocks: [{ ...base().blocks[2], tiles: { front: 'x' } as never }] }))).toThrow(/tiles are \{all\}/);
		const gun = facingTiles('fix_gun', 'iron_block', [1, 2, 3], ['#']);
		expect(() => definePack(mutated({ blocks: [{ ...base().blocks[0], tiles: { ...gun.tiles, top: ['a'] as never } }] }))).toThrow(/four tiles/);
	});

	it('reads no BLOCKS value: it works on a pack whose names no block has (pure)', () => {
		// The module has no blocks.data import; this proves the call needs nothing from the game.
		expect(() => definePack({ ...base(), name: 'zz', recipes: [{ id: 'q', output: { kind: 'block', name: 'zz_nothing', count: 1 }, needs: [one('dirt', 1)], tab: 'x' }] })).not.toThrow();
	});
});
