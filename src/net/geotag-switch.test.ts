import { describe, expect, it } from 'vitest';
import { HIDE_GEOTAGS_KEY, geotagsEnabled } from './geotag-switch';
import type { TagLimits } from './protocol';

const LIMITS: TagLimits = { maxPerWorld: 4000, maxPerTagger: 2000, maxData: 4096, maxBytesWorld: 2097152, maxBytesTagger: 1048576 };
const nothing = () => null;

describe('geotagsEnabled', () => {
	it('uses the documented key', () => {
		expect(HIDE_GEOTAGS_KEY).toBe('mc.hideGeotags');
	});

	// Red on: ignoring welcome.tags (an old server that sends no tags would still create a store and "draw").
	it('is off when the server sent no tag limits', () => {
		expect(geotagsEnabled(undefined, nothing)).toBe(false);
		expect(geotagsEnabled(null, nothing)).toBe(false);
	});

	it('is on when the server sent limits and nothing is stored', () => {
		expect(geotagsEnabled(LIMITS, nothing)).toBe(true);
	});

	// Red on: ignoring the kill switch (the one way Julien can silence a misbehaving bot on a device).
	it("is off when localStorage['mc.hideGeotags'] is '1'", () => {
		const read = (k: string) => (k === HIDE_GEOTAGS_KEY ? '1' : null);
		expect(geotagsEnabled(LIMITS, read)).toBe(false);
	});

	// Red on: treating any stored value as "hidden" (truthiness), or reading another key.
	it("only the exact value '1' hides", () => {
		for (const v of ['0', 'true', '', 'yes', ' 1']) {
			expect(geotagsEnabled(LIMITS, (k) => (k === HIDE_GEOTAGS_KEY ? v : null))).toBe(true);
		}
		expect(geotagsEnabled(LIMITS, (k) => (k === 'other' ? '1' : null))).toBe(true);
	});

	// Red on: no try/catch around the storage read (a private window or blocked site data throws, and the join would die).
	it('a storage that throws counts as not hidden', () => {
		const boom = () => {
			throw new Error('SecurityError');
		};
		expect(geotagsEnabled(LIMITS, boom)).toBe(true);
		expect(geotagsEnabled(undefined, boom)).toBe(false);
	});
});
