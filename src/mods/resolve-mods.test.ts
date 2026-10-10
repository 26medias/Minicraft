// A malformed local `mods` record must not stop the world from opening (final review, item 8): resolveMods is the companion of
// resolvePlayerExtras. A valid record comes back unchanged; junk is dropped piece by piece.
import { describe, it, expect } from 'vitest';
import { resolveMods } from './resolve-mods';
import { ModsStore } from './host-browser';

describe('resolveMods', () => {
	it('returns undefined for undefined, null and anything that is not a plain object', () => {
		for (const raw of [undefined, null, 5, 'mods', true, [], [1]]) expect(resolveMods(raw), JSON.stringify(raw)).toBeUndefined();
	});

	it('returns a valid record unchanged (a copy, equal in value)', () => {
		const raw = { enabled: ['probe', 'siege'], storage: { probe: { waves: 3, nested: { a: [1, 2] } }, siege: {} } };
		const out = resolveMods(raw);
		expect(out).toEqual(raw);
		expect(out).not.toBe(raw);
		expect(out!.storage).not.toBe(raw.storage);
		expect(resolveMods({ enabled: [], storage: {} })).toEqual({ enabled: [], storage: {} });
	});

	it('`{}` is an empty record, not a throw', () => {
		expect(resolveMods({})).toEqual({ enabled: [], storage: {} });
	});

	it('enabled that is not an array becomes []; names that do not match ^[a-z0-9_-]{1,32}$ are dropped; duplicates once; at most 32', () => {
		expect(resolveMods({ enabled: 'probe', storage: {} })!.enabled).toEqual([]);
		expect(resolveMods({ enabled: { 0: 'probe' }, storage: {} })!.enabled).toEqual([]);
		const names = ['probe', 'Probe', '', 'a b', 'x'.repeat(33), 'x'.repeat(32), 7, null, {}, 'probe', 'a-b_c9', '__proto__', 'constructor'];
		expect(resolveMods({ enabled: names, storage: {} })!.enabled).toEqual(['probe', 'x'.repeat(32), 'a-b_c9']);
		const many = Array.from({ length: 50 }, (_, i) => `p${i}`);
		expect(resolveMods({ enabled: many, storage: {} })!.enabled).toEqual(many.slice(0, 32));
	});

	it('storage that is null, an array or a string becomes {}', () => {
		for (const storage of [null, [], [{ k: 1 }], 'x', 'ab', 3, undefined]) expect(resolveMods({ enabled: ['a'], storage })).toEqual({ enabled: ['a'], storage: {} });
	});

	it('a storage value that is not a record is dropped; a bad key inside a record is dropped', () => {
		const out = resolveMods({
			enabled: [],
			storage: { good: { k: 1, 'bad key': 2, '': 3, ['x'.repeat(65)]: 4, ok_1: [1], 'a:b.c-d': null }, str: 'x', num: 4, nul: null, arr: [1], 'Bad Pack': { k: 1 } },
		});
		expect(out).toEqual({ enabled: [], storage: { good: { k: 1, ok_1: [1], 'a:b.c-d': null } } });
	});

	it('a __proto__ key never reaches the prototype of the result', () => {
		const raw = JSON.parse('{"enabled":[],"storage":{"__proto__":{"k":1},"p":{"__proto__":{"polluted":true},"k":2}}}');
		const out = resolveMods(raw)!;
		expect(Object.getPrototypeOf(out.storage)).toBe(Object.prototype);
		expect(Object.keys(out.storage)).toEqual(['p']);
		expect(out.storage.p).toEqual({ k: 2 });
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
	});

	it('its result builds a ModsStore for each malformed case from the review', () => {
		for (const raw of [{}, { enabled: ['a'], storage: null }, { enabled: ['a'], storage: { a: 'text' } }, { enabled: null, storage: { a: { k: 1 } } }]) {
			const store = new ModsStore(resolveMods(raw as unknown));
			expect(() => store.load('a')).not.toThrow();
			expect(() => store.enabled()).not.toThrow();
		}
	});
});
