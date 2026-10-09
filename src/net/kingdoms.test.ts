import { describe, it, expect, vi } from 'vitest';
import { KingdomStore } from './kingdoms';
import { kingdomBox } from './kingdom-box';
import type { Kingdom } from './protocol';
import type { GeoBox } from './geotag-box';

const H = 256;
/** A kingdom whose treasure is at (x, y, z), as the server would send it. */
function k(owner: string, x: number, y = 64, z = 100): Kingdom {
	return { owner, name: owner.toUpperCase(), skin: 'sky', x, y, z, box: kingdomBox(x, y, z, H), created: 1 };
}

describe('KingdomStore (kingdoms spec §6.1)', () => {
	it('an old server (no welcome.kingdoms) leaves it disabled: everything editable, no treasure', () => {
		// Catches a store that guards cells against a server that never filters them (the client would drift)
		// and a grant against an old server.
		const s = new KingdomStore(H);
		s.reset(undefined, undefined);
		expect(s.enabled).toBe(false);
		expect(s.mayEdit(100, 64, 100)).toBe(true);
		expect(s.treasureRefusal(100, 64, 100)).toBe('not-multiplayer');
		expect(s.mine()).toBeNull();
		// A fresh store is the same as an old server.
		const fresh = new KingdomStore(H);
		expect(fresh.enabled).toBe(false);
		expect(fresh.treasureRefusal(1, 2, 3)).toBe('not-multiplayer');
	});

	it('a disabled store is permissive even when it holds a kingdom (catches mayEdit ignoring enabled)', () => {
		const s = new KingdomStore(H);
		s.reset(undefined, undefined);
		s.upsert(k('emma', 100));
		expect(s.mayEdit(100, 64, 100)).toBe(true);
	});

	it('reset with a list enables it, even an empty list (a new server with no kingdoms yet)', () => {
		const s = new KingdomStore(H);
		s.reset([], 'noah');
		expect(s.enabled).toBe(true);
		expect(s.treasureRefusal(100, 64, 100)).toBeNull();
		expect(s.all()).toEqual([]);
	});

	it('at wraps x: a cell at x=515 (and x=-509) is found in a kingdom containing x=3', () => {
		// Catches a store that trusts callers to pass canonical x (the area cells and the highlight do not).
		const s = new KingdomStore(H);
		const e = k('emma', 505);
		s.reset([e], 'noah');
		expect(s.at(3, 64, 100)).toBe(e);
		expect(s.at(515, 64, 100)).toBe(e);
		expect(s.at(-509, 64, 100)).toBe(e);
		expect(s.at(9, 64, 100)).toBeNull();
		expect(s.at(3, 80, 100)).toBeNull();
		expect(s.at(3, 64, 116)).toBeNull();
	});

	it('mayEdit: false in a foreign kingdom, true in my own (youKey match) and outside every kingdom', () => {
		const s = new KingdomStore(H);
		s.reset([k('emma', 100), k('noah', 300)], 'noah');
		expect(s.mayEdit(100, 64, 100)).toBe(false);
		expect(s.mayEdit(115, 79, 115)).toBe(false); // the far corner is inside
		expect(s.mayEdit(116, 64, 100)).toBe(true); // one past the face is outside
		expect(s.mayEdit(300, 64, 100)).toBe(true);
		expect(s.mayEdit(200, 64, 100)).toBe(true);
	});

	it('the seam: a kingdom centred at 505 guards x=3 and x=515 for a non-owner (review focus 2)', () => {
		const s = new KingdomStore(H);
		s.reset([k('emma', 505)], 'noah');
		expect(s.mayEdit(3, 64, 100)).toBe(false);
		expect(s.mayEdit(515, 64, 100)).toBe(false);
		expect(s.mayEdit(9, 64, 100)).toBe(true);
	});

	it('mine and isMine match by youKey only', () => {
		const s = new KingdomStore(H);
		const n = k('noah', 300);
		const e = k('emma', 100);
		s.reset([e, n], 'noah');
		expect(s.mine()).toBe(n);
		expect(s.isMine(n)).toBe(true);
		expect(s.isMine(e)).toBe(false);
		// Without a youKey nothing is mine, even a kingdom whose owner is the empty string.
		s.reset([e, n, k('', 400)], undefined);
		expect(s.mine()).toBeNull();
		expect(s.isMine(n)).toBe(false);
		expect(s.mayEdit(400, 64, 100)).toBe(false);
	});

	describe('treasureRefusal, in order', () => {
		it("'already-own' when I own a kingdom, even far from it and next to a foreign one", () => {
			// Catches the order: a second treasure inside a foreign kingdom must still say already-own.
			const s = new KingdomStore(H);
			s.reset([k('noah', 300), k('emma', 100)], 'noah');
			expect(s.treasureRefusal(450, 64, 400)).toBe('already-own');
			expect(s.treasureRefusal(100, 64, 100)).toBe('already-own');
		});

		it("'foreign' when the cell is inside another kingdom (before 'overlap')", () => {
			const s = new KingdomStore(H);
			s.reset([k('emma', 100)], 'noah');
			expect(s.treasureRefusal(110, 64, 100)).toBe('foreign');
		});

		it("'overlap' when the new box would share a cell, the seam and the y clamp included", () => {
			const s = new KingdomStore(H);
			s.reset([k('emma', 100), k('lea', 505), k('max', 300, 5)], 'noah');
			expect(s.treasureRefusal(130, 64, 100)).toBe('overlap'); // 115..145 shares x=115
			expect(s.treasureRefusal(23, 64, 100)).toBe('overlap'); // 8..38 shares x=8 with 490..8
			expect(s.treasureRefusal(300, 30, 100)).toBe('overlap'); // max's box is y 0..20, this one 15..45
		});

		it('null when the boxes only touch (on x, across the seam, on y and z)', () => {
			// Catches an overlap test that counts touching faces (two friends could never build side by side).
			const s = new KingdomStore(H);
			s.reset([k('emma', 100), k('lea', 505)], 'noah');
			expect(s.treasureRefusal(131, 64, 100)).toBeNull(); // 116..146 touches 85..115
			expect(s.treasureRefusal(24, 64, 100)).toBeNull(); // 9..39 touches the seam box 490..8
			expect(s.treasureRefusal(100, 95, 100)).toBeNull(); // y 80..110 touches 49..79
			expect(s.treasureRefusal(100, 64, 131)).toBeNull(); // z touches
		});

		it('my own kingdom is never a reason: after it is gone I may place again anywhere free', () => {
			const s = new KingdomStore(H);
			s.reset([k('noah', 300)], 'noah');
			s.remove('noah');
			expect(s.treasureRefusal(300, 64, 100)).toBeNull();
		});
	});

	describe('changes and listeners', () => {
		it('upsert replaces by owner (a move): one kingdom, and the listener gets the old and the new box', () => {
			const s = new KingdomStore(H);
			s.reset([k('emma', 100)], 'noah');
			const fn = vi.fn();
			s.addListener(fn);
			const moved = k('emma', 300);
			s.upsert(moved);
			expect(s.all()).toEqual([moved]);
			expect(s.at(100, 64, 100)).toBeNull();
			expect(s.at(300, 64, 100)).toBe(moved);
			expect(fn).toHaveBeenCalledTimes(1);
			expect(fn.mock.calls[0][0]).toEqual([kingdomBox(100, 64, 100, H), kingdomBox(300, 64, 100, H)]);
		});

		it('upsert of a new owner adds it and reports its box only', () => {
			const s = new KingdomStore(H);
			s.reset([], 'noah');
			const fn = vi.fn();
			s.addListener(fn);
			s.upsert(k('noah', 200));
			expect(s.mine()?.x).toBe(200);
			expect(fn.mock.calls[0][0]).toEqual([kingdomBox(200, 64, 100, H)]);
		});

		it('remove deletes and reports the removed box; an unknown owner changes nothing and calls nobody', () => {
			const s = new KingdomStore(H);
			s.reset([k('emma', 100)], 'noah');
			const fn = vi.fn();
			s.addListener(fn);
			s.remove('zoe');
			expect(fn).not.toHaveBeenCalled();
			s.remove('emma');
			expect(s.all()).toEqual([]);
			expect(s.mayEdit(100, 64, 100)).toBe(true);
			expect(fn).toHaveBeenCalledTimes(1);
			expect(fn.mock.calls[0][0]).toEqual([kingdomBox(100, 64, 100, H)]);
		});

		it('reset and clear report every box, old and new; clear disables the store (a disconnect)', () => {
			const s = new KingdomStore(H);
			s.reset([k('emma', 100)], 'noah');
			const fn = vi.fn();
			s.addListener(fn);
			s.reset([k('lea', 300)], 'noah');
			expect((fn.mock.calls[0][0] as GeoBox[]).sort()).toEqual([kingdomBox(100, 64, 100, H), kingdomBox(300, 64, 100, H)].sort());
			s.clear();
			expect(fn.mock.calls[1][0]).toEqual([kingdomBox(300, 64, 100, H)]);
			expect(s.enabled).toBe(false);
			expect(s.all()).toEqual([]);
			expect(s.mine()).toBeNull();
			expect(s.treasureRefusal(300, 64, 100)).toBe('not-multiplayer');
		});

		it('two listeners both fire, and an unsubscribed one stops', () => {
			// Catches a single-slot listener (the force field, both maps, the loop and the liquids all listen).
			const s = new KingdomStore(H);
			s.reset([], 'noah');
			const a = vi.fn();
			const b = vi.fn();
			const offA = s.addListener(a);
			s.addListener(b);
			s.upsert(k('emma', 100));
			expect(a).toHaveBeenCalledTimes(1);
			expect(b).toHaveBeenCalledTimes(1);
			offA();
			s.upsert(k('lea', 300));
			expect(a).toHaveBeenCalledTimes(1);
			expect(b).toHaveBeenCalledTimes(2);
		});

		it('all() reflects every change (catches a cached list that goes stale)', () => {
			const s = new KingdomStore(H);
			s.reset([k('emma', 100)], 'noah');
			expect(s.all().map((x) => x.owner)).toEqual(['emma']);
			s.upsert(k('lea', 300));
			expect(s.all().map((x) => x.owner).sort()).toEqual(['emma', 'lea']);
			s.remove('emma');
			expect(s.all().map((x) => x.owner)).toEqual(['lea']);
		});
	});
});
