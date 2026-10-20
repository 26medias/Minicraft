import { describe, it, expect } from 'vitest';
import { AIR, BLOCK_BY_NAME, HOTBAR_SIZE } from '../data/blocks.data';
import { EARN_BIRTH_KIT } from '../data/earn/quests.earn.data';
import { EARN_ROOT_IDS } from '../data/earn/earn-research';
import { WORLDGEN_BLOCKS } from '../data/crafting.data';
import { START_BAR_NAMES, applyBirth, birthState, isNewEarnWorld } from './earn-birth';
import { Player } from './player';

describe('birthState (D9, spec §4.1)', () => {
	it('is the kit, the three roots, and a bar of five mined blocks then four empty slots', () => {
		const b = birthState();
		expect(b.inventory).toEqual({ oak_log: 16, coal_ore: 2 });
		expect([...b.research].sort()).toEqual([...EARN_ROOT_IDS].sort());
		expect(b.hotbar.length).toBe(HOTBAR_SIZE);
		expect(b.hotbar.slice(0, 5)).toEqual(START_BAR_NAMES.map((n) => BLOCK_BY_NAME[n].id));
		expect(b.hotbar.slice(5)).toEqual([AIR, AIR, AIR, AIR]);
		expect(b.selected).toBe(0);
		expect(b.earn).toEqual({ v: 1 });
	});
	it('the kit equals the design constant (the checker pins that it covers the first hour)', () => {
		expect(birthState().inventory).toEqual({ ...EARN_BIRTH_KIT });
	});
	it('the start bar is the five blocks of the spec, in order', () => {
		expect(START_BAR_NAMES).toEqual(['grass_block', 'dirt', 'stone', 'sand', 'oak_log']);
	});
	it('every start-bar block is a block worldgen writes (he can mine it at once)', () => {
		// Catches: a start block he cannot get (the bar would show a greyed block he can never place).
		expect(START_BAR_NAMES.every((n) => WORLDGEN_BLOCKS.includes(n))).toBe(true);
	});
	it('applyBirth resets the selected slot and sets the roots only (a new world has no other research)', () => {
		// Catches: a birth that keeps a stale selected slot, or one that keeps research a new world cannot have.
		const p = new Player([0, 60, 0]);
		p.selected = 4;
		p.research = new Set(['stone_polish']);
		applyBirth(p);
		expect(p.selected).toBe(0);
		expect(p.research.has('stone_polish')).toBe(false);
		expect([...p.research].sort()).toEqual([...EARN_ROOT_IDS].sort());
	});
	it('returns fresh objects: changing one does not change the next', () => {
		const a = birthState();
		a.inventory.oak_log = 0;
		a.research.push('x');
		a.hotbar[0] = AIR;
		expect(birthState().inventory.oak_log).toBe(16);
		expect(birthState().research).not.toContain('x');
		expect(birthState().hotbar[0]).not.toBe(AIR);
	});
});

describe('isNewEarnWorld (spec §4.1, Review Focus 3)', () => {
	it('solo: a new world has no save; a continued one has', () => {
		expect(isNewEarnWorld({ mp: false, hasSave: false })).toBe(true);
		expect(isNewEarnWorld({ mp: false, hasSave: true })).toBe(false);
	});
	it('multiplayer: new only when his extras hold no hotbar, no inventory and no earn mark', () => {
		expect(isNewEarnWorld({ mp: true, hasSave: false, extras: {} })).toBe(true);
		expect(isNewEarnWorld({ mp: true, hasSave: false, extras: undefined })).toBe(true);
		expect(isNewEarnWorld({ mp: true, hasSave: false, extras: { hotbar: [1] } })).toBe(false);
		expect(isNewEarnWorld({ mp: true, hasSave: false, extras: { inventory: {} } })).toBe(false);
		expect(isNewEarnWorld({ mp: true, hasSave: false, extras: { earn: { v: 1 } } })).toBe(false);
		expect(isNewEarnWorld({ mp: true, hasSave: false, extras: { earn: {} } })).toBe(true); // `{}` is no mark (engine review)
		expect(isNewEarnWorld({ mp: true, hasSave: false, extras: { earn: { v: 0 } } })).toBe(false);
		expect(isNewEarnWorld({ mp: true, hasSave: false, extras: { earn: {}, hotbar: [1] } })).toBe(false);
	});
	it('multiplayer ignores hasSave (a join has none; the second family member must still get the kit)', () => {
		// Catches: `!save` alone (every multiplayer join has no save), and the spawn mode (the second member joins as "near").
		expect(isNewEarnWorld({ mp: true, hasSave: true, extras: {} })).toBe(true);
	});
});

describe('applyBirth', () => {
	it('writes the birth state onto a player with an empty inventory', () => {
		const p = new Player([0, 60, 0]);
		applyBirth(p);
		expect(p.inventory).toEqual({ oak_log: 16, coal_ore: 2 });
		expect(p.research.size).toBe(3);
		expect(p.hotbar[0]).toBe(BLOCK_BY_NAME.grass_block.id);
		expect(p.earn).toEqual({ v: 1 });
	});
	it('keeps an existing key: the treasure block stays, and an oak_log count of 3 stays 3', () => {
		// Catches: a replace instead of a merge (a birth that erases the treasure count of a multiplayer join).
		const p = new Player([0, 60, 0]);
		p.inventory = { treasure_block: 1, oak_log: 3 };
		applyBirth(p);
		expect(p.inventory.treasure_block).toBe(1);
		expect(p.inventory.oak_log).toBe(3);
		expect(p.inventory.coal_ore).toBe(2);
	});
});
