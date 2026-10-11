// Treasure Siege C2b: owners, tags, keys and kingdom boxes (rules/owner.ts).
import { describe, it, expect } from 'vitest';
import { validStorageKey } from '../../../src/mods/storage-size';
import { boxContains } from '../../../src/net/geotag-box';
import { crackKey, gateMarkerKey, gateSearchKey, hashKey, inBox, makeOwner, ownerTag, pathKeyHead, SOLO_OWNER, seedFor, treasureMarkerKey, type Box } from './owner';

describe('the owner tag', () => {
	it('a plain key (lower-case letters and digits) is its own tag', () => {
		for (const k of ['noah', 'ben', 'a', 'x9', 'abcdefghijklmnop']) expect(ownerTag(k), k).toBe(k);
	});

	it('any other NameKey becomes `_` and 16 hex digits, and every key made from a tag is a legal marker and crack key', () => {
		// A NameKey is `[\p{L}\p{N} ]{1,16}`, lower-cased and composed. The Mod API refuses a marker or crack key outside [A-Za-z0-9_:.-]{1,64}: it would be dropped without a word.
		const names = ['mary ann', 'noé', 'noé', 'ありがとう', 'ÅSA', 'a b', 'x'.repeat(30), '1 2 3 4 5 6 7 8 9 0'];
		const tags = names.map(ownerTag);
		for (const [i, t] of tags.entries()) {
			if (!/^[a-z0-9]{1,24}$/.test(names[i])) expect(t, names[i]).toMatch(/^_[0-9a-f]{16}$/);
			for (const key of [crackKey(t), treasureMarkerKey(t), gateMarkerKey(t, 2)]) expect(validStorageKey(key), `${names[i]} -> ${key}`).toBe(true);
		}
		expect(new Set(tags).size).toBe(names.length);   // two names never share a tag here
	});

	it('is stable: the same key gives the same tag (a hash, not a counter)', () => {
		expect(ownerTag('mary ann')).toBe(ownerTag('mary ann'));
		expect(hashKey('noah')).toBe(hashKey('noah'));
		expect(hashKey('noah')).not.toBe(hashKey('ben'));
	});

	it('a plain tag never starts with `_`, so a hashed tag cannot equal one', () => {
		expect(/^_/.test(ownerTag('abc'))).toBe(false);
		expect(/^_/.test(ownerTag('a b'))).toBe(true);
	});
});

describe('makeOwner', () => {
	it('the solo player (id 0) has no tag and no key: every key of the pack keeps its spec B name', () => {
		const o = makeOwner({ id: 0, key: 'Player', name: 'Player' });
		expect(o).toBe(SOLO_OWNER);
		expect(o.tag).toBe('');
	});

	it('a roster player has his id, his key, his name and his tag', () => {
		expect(makeOwner({ id: 3, key: 'noah', name: 'Noah' })).toEqual({ id: 3, key: 'noah', name: 'Noah', tag: 'noah' });
	});
});

describe('the keys', () => {
	it('solo keeps the keys of spec B', () => {
		expect(gateSearchKey('', 2)).toBe('gate:2');
		expect(pathKeyHead('', 1)).toBe('path:1');
		expect(crackKey('')).toBe('treasure');
		expect(treasureMarkerKey('')).toBe('treasure');
		expect(gateMarkerKey('', 0)).toBe('gate0');
	});

	it('multiplayer keys carry the tag, and two owners never share one', () => {
		expect(gateSearchKey('noah', 2)).toBe('gate:noah:2');
		expect(pathKeyHead('noah', 1)).toBe('path:noah:1');
		expect(crackKey('noah')).toBe('treasure:noah');
		expect(treasureMarkerKey('noah')).toBe('treasure:noah');
		expect(gateMarkerKey('noah', 0)).toBe('gate:noah:0');
		for (const f of [gateSearchKey, gateMarkerKey]) expect(f('noah', 0)).not.toBe(f('ben', 0));
		for (const f of [crackKey, treasureMarkerKey]) expect(f('noah')).not.toBe(f('ben'));
	});
});

describe('seedFor', () => {
	it('depends on the base and on the key, and is a 32-bit whole number', () => {
		expect(seedFor(1, 'noah')).not.toBe(seedFor(1, 'ben'));
		expect(seedFor(1, 'noah')).not.toBe(seedFor(2, 'noah'));
		expect(seedFor(7, 'noah')).toBe(seedFor(7, 'noah'));
		for (const k of ['noah', 'ben', 'mary ann']) {
			const v = seedFor(123456789, k);
			expect(Number.isInteger(v) && v >= 0 && v < 2 ** 32).toBe(true);
		}
	});
});

describe('inBox', () => {
	const plain: Box = [100, 5, 200, 130, 35, 230];
	const seam: Box = [500, 5, 200, 14, 35, 230];   // x 500..511 and 0..14

	it('is the box of geotag-box.ts, seam boxes included (the rules may not import it)', () => {
		const xs = [0, 1, 14, 15, 99, 100, 130, 131, 255, 499, 500, 511];
		for (const box of [plain, seam]) {
			for (const x of xs) for (const y of [4, 5, 35, 36]) for (const z of [199, 200, 230, 231]) expect(inBox(box, x, y, z), `${box} ${x},${y},${z}`).toBe(boxContains(box, x, y, z));
		}
	});

	it('a margin grows every side, also across the seam', () => {
		expect(inBox(plain, 99, 20, 215)).toBe(false);
		expect(inBox(plain, 99, 20, 215, 1)).toBe(true);
		expect(inBox(plain, 92, 20, 215, 8)).toBe(true);
		expect(inBox(plain, 91, 20, 215, 8)).toBe(false);
		expect(inBox(plain, 138, 20, 215, 8)).toBe(true);
		expect(inBox(plain, 139, 20, 215, 8)).toBe(false);
		expect(inBox(plain, 115, 20, 192, 8)).toBe(true);
		expect(inBox(plain, 115, 20, 191, 8)).toBe(false);
		expect(inBox(plain, 115, 43, 215, 8)).toBe(true);
		expect(inBox(plain, 115, 44, 215, 8)).toBe(false);
		// The seam box 500..14 grown by 8 covers 492..22; 491 and 23 are outside.
		for (const [x, want] of [[491, false], [492, true], [511, true], [0, true], [22, true], [23, false]] as const) expect(inBox(seam, x, 20, 215, 8), String(x)).toBe(want);
		// A plain box whose grown copy crosses the seam: 2..10 grown by 8 covers 506..18.
		const near: Box = [2, 0, 0, 10, 40, 40];
		for (const [x, want] of [[505, false], [506, true], [511, true], [0, true], [18, true], [19, false]] as const) expect(inBox(near, x, 20, 20, 8), String(x)).toBe(want);
	});
});
