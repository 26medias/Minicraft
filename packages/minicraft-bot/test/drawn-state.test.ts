// Spec C section 7.1 (C2a.3): what the host has drawn, so a player who joins late (or switches on) gets a baseline.
import { describe, it, expect } from 'vitest';
import { DrawnState } from '../src/drawn-state';
import type { ModEvent } from '../../../src/net/mod-wire';

const codes = (evs: readonly ModEvent[]) => evs.map((e) => e.c);

describe('DrawnState: mobs', () => {
	it('allocates host mob ids from 0, counts the live mobs, and never reuses an id after a remove or a clear', () => {
		const d = new DrawnState();
		expect(d.spawn(1, 'zombie', 10, 20, 30, 0, '#ff8a00')).toBe(0);
		expect(d.spawn(null, 'beam', 11, 20, 30, 0, null)).toBe(1);
		expect(d.liveMobCount()).toBe(2);
		d.remove(0, 1);
		expect(d.liveMobCount()).toBe(1);
		expect(d.spawn(2, 'zombie', 1, 2, 3, 0, null)).toBe(2);
		d.clear();
		expect(d.liveMobCount()).toBe(0);
		expect(d.spawn(1, 'zombie', 1, 2, 3, 0, null)).toBe(3);
	});

	it('move says whether the ROUNDED pose changed: an unchanged pose sends no mm', () => {
		const d = new DrawnState();
		const id = d.spawn(1, 'zombie', 10, 20, 30, 0, null);
		expect(d.move(id, 10, 20, 30, 0)).toBe(false);          // same as the spawn
		expect(d.move(id, 10.004, 20, 30, 0.003)).toBe(false);  // rounds to the same 0.01
		expect(d.move(id, 10.006, 20, 30, 0)).toBe(true);       // 10.01
		expect(d.move(id, 10.006, 20, 30, 0)).toBe(false);      // again: nothing new
		expect(d.move(id, 10.006, 20, 30, 0.02)).toBe(true);    // the yaw alone moves
	});

	it('move of an unknown or removed mob changes nothing and says false', () => {
		const d = new DrawnState();
		const id = d.spawn(1, 'zombie', 1, 2, 3, 0, null);
		d.remove(id, 0);
		expect(d.move(id, 9, 9, 9, 0)).toBe(false);
		expect(d.move(99, 9, 9, 9, 0)).toBe(false);
		expect(d.liveMobCount()).toBe(0);
	});

	it('hurt of an unknown mob is ignored', () => {
		const d = new DrawnState();
		expect(() => d.hurt(5)).not.toThrow();
	});

	it('knows the owner of a mob', () => {
		const d = new DrawnState();
		const id = d.spawn(2, 'zombie', 1, 2, 3, 0, null);
		expect(d.ownerOf(id)).toBe(2);
		expect(d.ownerOf(99)).toBeUndefined();
	});
});

describe('DrawnState: the baseline', () => {
	const scripted = () => {
		const d = new DrawnState();
		const a = d.spawn(1, 'zombie', 10, 20, 30, 1.5, '#ff8a00');
		const b = d.spawn(2, 'beetle', 40, 20, 30, 0, '#3a5bff');
		const c = d.spawn(1, 'zombie', 50, 20, 30, 0, null);
		d.move(a, 11.234, 20, 30, 1.5);
		d.remove(c, 1);
		d.setMarker('gate.1', { x: 40, z: 30, label: 'Gate', color: '#ff8a00' });
		d.setMarker('gate.2', { x: 41, z: 31, label: 'Gate', color: '#3a5bff' });
		d.setMarker('gate.2', null);
		d.setCracks('treasure.1', [{ x: 1, y: 2, z: 3 }], 4);
		d.setCracks('treasure.2', [{ x: 5, y: 6, z: 7 }], 1);
		d.setHud(1, { c: 'hl', row: 'wave', text: 'Wave 2', color: '#ffffff', big: false });
		d.setHud(1, { c: 'hb', row: 'wave', fraction: 0.5, color: null });
		d.setHud(2, { c: 'hl', row: 'wave', text: 'Wave 7', color: null, big: true });
		return { d, a, b };
	};

	it('is mc, fk, hc, then every live mob, marker, crack group and the HUD rows of that player, in that order', () => {
		const { d } = scripted();
		const base = d.baseline(1);
		expect(codes(base)).toEqual(['mc', 'fk', 'fk', 'hc', 'ms', 'ms', 'mk', 'fc', 'fc', 'hl', 'hb']);
		expect(base.filter((e) => e.c === 'fk').map((e) => (e as { prefix: string }).prefix).sort()).toEqual(['treasure.1', 'treasure.2']);
		expect(base.filter((e) => e.c === 'ms')).toEqual([
			{ c: 'ms', id: 0, model: 'zombie', x: 11.23, y: 20, z: 30, yaw: 1.5, tint: '#ff8a00' },
			{ c: 'ms', id: 1, model: 'beetle', x: 40, y: 20, z: 30, yaw: 0, tint: '#3a5bff' },
		]);
		expect(base.find((e) => e.c === 'mk')).toEqual({ c: 'mk', key: 'gate.1', marker: { x: 40, z: 30, label: 'Gate', color: '#ff8a00' } });
		expect(base.filter((e) => e.c === 'fc')).toEqual([
			{ c: 'fc', key: 'treasure.1', cells: [[1, 2, 3]], stage: 4 },
			{ c: 'fc', key: 'treasure.2', cells: [[5, 6, 7]], stage: 1 },
		]);
		expect(base.filter((e) => e.c === 'hl' || e.c === 'hb')).toEqual([
			{ c: 'hl', row: 'wave', text: 'Wave 2', color: '#ffffff', big: false },
			{ c: 'hb', row: 'wave', fraction: 0.5, color: null },
		]);
	});

	it('holds the HUD rows of that player only', () => {
		const { d } = scripted();
		expect(d.baseline(2).filter((e) => e.c === 'hl')).toEqual([{ c: 'hl', row: 'wave', text: 'Wave 7', color: null, big: true }]);
		expect(codes(d.baseline(2))).not.toContain('hb');
		expect(d.baseline(9).filter((e) => e.c === 'hl' || e.c === 'hb')).toEqual([]);
	});

	it('starts with mc and hc even when nothing is drawn (and with no fk when no crack group was ever used): a switch-on clears what the browser holds', () => {
		expect(new DrawnState().baseline(1)).toEqual([{ c: 'mc' }, { c: 'hc' }]);
	});

	it('leaves out a removed mob, a cleared marker, a cleared crack group and a cleared HUD row', () => {
		const d = new DrawnState();
		const a = d.spawn(1, 'zombie', 1, 2, 3, 0, null);
		d.remove(a, 0);
		d.setMarker('m', { x: 1, z: 1, label: 'x', color: '#ffffff' });
		d.setMarker('m', null);
		d.setCracks('k', [{ x: 1, y: 1, z: 1 }], 2);
		d.setCracks('k', null, 0);
		d.setHud(1, { c: 'hl', row: 'r', text: 'x', color: null, big: false });
		d.setHud(1, { c: 'hl', row: 'r', text: null, color: null, big: false });
		expect(codes(d.baseline(1))).toEqual(['mc', 'fk', 'hc']);      // fk: the browser may still hold group 'k'
	});

	it('setCracks says whether the group changed: the same cells and stage again sends nothing', () => {
		const d = new DrawnState();
		const cells = [{ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }];
		expect(d.setCracks('k', cells, 2)).toBe(true);
		expect(d.setCracks('k', cells.map((c) => ({ ...c })), 2)).toBe(false);
		expect(d.setCracks('k', cells, 3)).toBe(true);                      // the stage moved
		expect(d.setCracks('k', [cells[0]], 3)).toBe(true);                 // a cell went
		expect(d.setCracks('k', null, 0)).toBe(true);
		expect(d.setCracks('k', null, 0)).toBe(false);                      // nothing to clear
	});

	it('clearCracks removes the live groups under a prefix, and the baseline still clears that prefix', () => {
		const d = new DrawnState();
		d.setCracks('treasure.1', [{ x: 1, y: 1, z: 1 }], 2);
		d.setCracks('treasure.2', [{ x: 2, y: 2, z: 2 }], 2);
		d.setCracks('other', [{ x: 3, y: 3, z: 3 }], 2);
		d.clearCracks('treasure');
		expect(d.baseline(1).filter((e) => e.c === 'fc')).toEqual([{ c: 'fc', key: 'other', cells: [[3, 3, 3]], stage: 2 }]);
	});

	it('hc clears the rows of that player only; dropPlayer clears them for good', () => {
		const { d } = scripted();
		d.setHud(1, { c: 'hc' });
		expect(d.baseline(1).filter((e) => e.c === 'hl' || e.c === 'hb')).toEqual([]);
		expect(d.baseline(2).filter((e) => e.c === 'hl')).toHaveLength(1);
		d.dropPlayer(2);
		expect(d.baseline(2).filter((e) => e.c === 'hl')).toEqual([]);
	});

	it('a row with a bar and no text is a hb only; a row whose text and bar are both null is gone', () => {
		const d = new DrawnState();
		d.setHud(1, { c: 'hb', row: 'a', fraction: 0.25, color: '#00ff00' });
		d.setHud(1, { c: 'hl', row: 'b', text: 'x', color: null, big: false });
		d.setHud(1, { c: 'hb', row: 'b', fraction: 1, color: null });
		d.setHud(1, { c: 'hl', row: 'b', text: null, color: null, big: false });
		d.setHud(1, { c: 'hb', row: 'b', fraction: null, color: null });
		expect(d.baseline(1).filter((e) => e.c === 'hl' || e.c === 'hb')).toEqual([{ c: 'hb', row: 'a', fraction: 0.25, color: '#00ff00' }]);
	});

	it('clear() takes down the mobs only (markers, cracks and HUD stay until their own events)', () => {
		const { d } = scripted();
		d.clear();
		expect(codes(d.baseline(1))).toEqual(['mc', 'fk', 'fk', 'hc', 'mk', 'fc', 'fc', 'hl', 'hb']);
	});

	it('hudText gives the wave row, else the first row with text, else null (the heartbeat)', () => {
		const d = new DrawnState();
		expect(d.hudText(1)).toBeNull();
		d.setHud(1, { c: 'hb', row: 'a', fraction: 0.5, color: null });
		expect(d.hudText(1)).toBeNull();
		d.setHud(1, { c: 'hl', row: 'b', text: 'Berries: 3', color: null, big: false });
		expect(d.hudText(1)).toBe('Berries: 3');
		d.setHud(1, { c: 'hl', row: 'wave', text: 'Wave 2', color: null, big: false });
		expect(d.hudText(1)).toBe('Wave 2');
		expect(d.hudText(2)).toBeNull();
	});

	it('forgetAll() empties everything', () => {
		const { d } = scripted();
		d.forgetAll();
		expect(codes(d.baseline(1))).toEqual(['mc', 'hc']);
	});

	it('a spawn is rounded too, so the first move of an unchanged pose sends nothing', () => {
		const d = new DrawnState();
		const a = d.spawn(1, 'zombie', 3.141592, 2.718281, 1.414213, 0.5772156, null);
		expect(d.baseline(1).find((e) => e.c === 'ms')).toMatchObject({ x: 3.14, y: 2.72, z: 1.41, yaw: 0.58 });
		expect(d.move(a, 3.14, 2.72, 1.41, 0.58)).toBe(false);
	});

	it('a baseline mob has the pose of the last move, rounded', () => {
		const d = new DrawnState();
		const a = d.spawn(1, 'zombie', 0, 0, 0, 0, null);
		d.move(a, 3.141592, 2.718281, 1.414213, 0.5772156);
		expect(d.baseline(1).find((e) => e.c === 'ms')).toMatchObject({ x: 3.14, y: 2.72, z: 1.41, yaw: 0.58 });
	});
});
