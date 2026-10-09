import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { MOD_STORAGE_MAX_BYTES, storageBytes, validStorageKey } from './storage-size';

type Build = { repeat?: { key: string; unit: string; times: number }; keys?: { count: number; prefix: string; value: unknown }; json?: unknown };
const vectors = JSON.parse(readFileSync(new URL('./storage-size.vectors.json', import.meta.url), 'utf8')) as {
	capBytes: number;
	bytes: Array<{ name: string; build: Build; bytes: number; fits: boolean }>;
	keys: Array<{ key?: string; keyRepeat?: { unit: string; times: number }; valid: boolean }>;
};
function build(b: Build): unknown {
	if (b.repeat) return { [b.repeat.key]: b.repeat.unit.repeat(b.repeat.times) };
	if (b.keys) return Object.fromEntries(Array.from({ length: b.keys.count }, (_, i) => [`${b.keys!.prefix}${i}`, b.keys!.value]));
	return b.json;
}

describe('storage-size (ruling A6)', () => {
	it('the cap is 65536 bytes and the vectors file says the same', () => {
		expect(MOD_STORAGE_MAX_BYTES).toBe(65536);
		expect(vectors.capBytes).toBe(MOD_STORAGE_MAX_BYTES);
	});

	for (const v of vectors.bytes) {
		it(`bytes: ${v.name}`, () => {
			// Catches measuring characters (string length) instead of UTF-8 bytes of the stringified record.
			const n = storageBytes(build(v.build));
			expect(n).toBe(v.bytes);
			expect(n <= MOD_STORAGE_MAX_BYTES).toBe(v.fits);
		});
	}

	for (const v of vectors.keys) {
		const key = v.keyRepeat ? v.keyRepeat.unit.repeat(v.keyRepeat.times) : v.key!;
		it(`key ${JSON.stringify(key.length > 20 ? `${key.slice(0, 6)}...(${key.length})` : key)} is ${v.valid ? 'valid' : 'refused'}`, () => {
			expect(validStorageKey(key)).toBe(v.valid);
		});
	}
});
