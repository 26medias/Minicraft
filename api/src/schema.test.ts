import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { worldSaveWireSchema, worldSaveWireSchemaV3 } from './schema';
import { validWire, validWireV3, manyChunks } from './testFixtures';

describe('worldSaveWireSchema', () => {
	it('accepts a valid world', () => {
		expect(worldSaveWireSchema.safeParse(validWire()).success).toBe(true);
	});

	it('accepts a negative seed', () => {
		// menu.ts mints seeds with `Number(input) | 0`, which can be negative.
		expect(worldSaveWireSchema.safeParse(validWire({ seed: -12345 })).success).toBe(true);
	});

	it('accepts negative float player coordinates', () => {
		const w = validWire();
		w.player = { ...w.player, x: -3.5, y: 61.25, z: -0.001, yaw: -3.1, pitch: 0.2 };
		expect(worldSaveWireSchema.safeParse(w).success).toBe(true);
	});

	it('accepts a hotbar larger than nine slots', () => {
		const w = validWire();
		w.player = { ...w.player, hotbar: Array.from({ length: 19 }, (_, i) => i + 1) };
		expect(worldSaveWireSchema.safeParse(w).success).toBe(true);
	});

	it('accepts zero chunks', () => {
		expect(worldSaveWireSchema.safeParse(validWire({ chunks: [] })).success).toBe(true);
	});

	it('rejects duplicate chunk coordinates', () => {
		const w = validWire();
		w.chunks = [w.chunks[0], { ...w.chunks[0] }];
		expect(worldSaveWireSchema.safeParse(w).success).toBe(false);
	});

	it('rejects out-of-range chunk coordinates', () => {
		const w = validWire();
		w.chunks = [{ ...w.chunks[0], cx: 32 }];
		expect(worldSaveWireSchema.safeParse(w).success).toBe(false);
	});

	it('rejects more than 1024 chunks', () => {
		expect(worldSaveWireSchema.safeParse(validWire({ chunks: manyChunks(1025) })).success).toBe(
			false,
		);
	});

	it('rejects a non-uuid id', () => {
		expect(worldSaveWireSchema.safeParse(validWire({ id: 'nope' })).success).toBe(false);
	});

	it('rejects an empty or oversized name', () => {
		expect(worldSaveWireSchema.safeParse(validWire({ name: '' })).success).toBe(false);
		expect(worldSaveWireSchema.safeParse(validWire({ name: 'x'.repeat(65) })).success).toBe(
			false,
		);
	});

	it('rejects version 1', () => {
		expect(
			worldSaveWireSchema.safeParse({ ...validWire(), version: 1 as never }).success,
		).toBe(false);
	});
});

describe('worldSaveWireSchemaV3', () => {
	it('accepts a valid v3 world', () => {
		expect(worldSaveWireSchemaV3.safeParse(validWireV3()).success).toBe(true);
	});

	it('rejects a height other than 64 or 256', () => {
		expect(worldSaveWireSchemaV3.safeParse({ ...validWireV3(), height: 128 }).success).toBe(false);
	});

	it('rejects version 2', () => {
		expect(worldSaveWireSchemaV3.safeParse({ ...validWireV3(), version: 2 }).success).toBe(false);
	});

	it('is refused by the frozen v2 schema', () => {
		expect(worldSaveWireSchema.safeParse(validWireV3()).success).toBe(false);
	});
});
describe('crafting fields (crafting spec §10)', () => {
	const EXTRAS = {
		inventory: { stone: 12, dirt: 0, deepslate_emerald_ore: 1 },
		tools: { owned: [0, 1, 3], equipped: 3 },
	};
	const v2With = (player: object, top: object = {}) =>
		({ ...validWire(), ...top, player: { ...validWire().player, ...player } }) as unknown;
	const v3With = (player: object, top: object = {}) =>
		({ ...validWireV3(), ...top, player: { ...validWireV3().player, ...player } }) as unknown;

	it('keeps inventory, tools and mustMine in the parsed output of both schemas', () => {
		// Catches: fields missing from the schema. The v2 object strips unknown keys, so
		// a schema without them "accepts" the body and silently drops the counts; the
		// strict v3 object refuses it outright.
		for (const [schema, body] of [
			[worldSaveWireSchema, v2With(EXTRAS, { mustMine: true })],
			[worldSaveWireSchemaV3, v3With(EXTRAS, { mustMine: true })],
		] as const) {
			const r = schema.safeParse(body);
			expect(r.success).toBe(true);
			if (!r.success) continue;
			expect(r.data.player).toMatchObject(EXTRAS);
			expect((r.data as { mustMine?: boolean }).mustMine).toBe(true);
		}
	});

	it('still accepts pre-crafting bodies without the fields', () => {
		// Catches: making any of the three required, which would 400 every save from
		// an old cached bundle (the API must be deployable alone).
		expect(worldSaveWireSchema.safeParse(validWire()).success).toBe(true);
		expect(worldSaveWireSchemaV3.safeParse(validWireV3()).success).toBe(true);
	});

	it('refuses bad counts and tiers', () => {
		// Catches: a schema that strips instead of validating (today's nested player
		// object does exactly that), and bounds that are missing. mustMine is left out
		// of these bodies so the only thing wrong is the player field.
		const bad: object[] = [
			{ inventory: { stone: -1 } },
			{ inventory: { stone: 1.5 } },
			{ inventory: { stone: '3' } },
			{ inventory: [1, 2] },
			{ inventory: Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [`b${i}`, 1])) },
			{ tools: { owned: [16], equipped: 0 } },
			{ tools: { owned: [-1], equipped: 0 } },
			{ tools: { owned: Array.from({ length: 17 }, () => 0), equipped: 0 } },
			{ tools: { owned: [0], equipped: 16 } },
			{ tools: { owned: [0] } },
		];
		for (const player of bad) {
			expect(worldSaveWireSchemaV3.safeParse(v3With(player)).success, JSON.stringify(player).slice(0, 60)).toBe(false);
			expect(worldSaveWireSchema.safeParse(v2With(player)).success, JSON.stringify(player).slice(0, 60)).toBe(false);
		}
		expect(worldSaveWireSchemaV3.safeParse(v3With({}, { mustMine: 'yes' })).success).toBe(false);
	});

	it('accepts the loose upper bounds', () => {
		// Catches: bounds tied to today's 8 tiers or catalog size, which would force an
		// API redeploy for the next tier.
		const player = {
			inventory: Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`b${i}`, 100000])),
			tools: { owned: Array.from({ length: 16 }, (_, i) => i), equipped: 15 },
		};
		expect(worldSaveWireSchemaV3.safeParse(v3With(player, { mustMine: false })).success).toBe(true);
	});

	it('v3 still refuses unknown top-level keys alongside mustMine', () => {
		// Catches: loosening `.strict()` (or `.passthrough()`) to let mustMine in.
		expect(worldSaveWireSchemaV3.safeParse(v3With(EXTRAS, { mustMine: true, bogus: 1 })).success).toBe(false);
	});
});

// Mod system spec §6 and ruling A6. api/ deploys alone and cannot import src/mods/storage-size.ts, so the byte measure and
// the key pattern exist twice; this file runs the SAME vectors the root test runs against the game's copy.
type Build = { repeat?: { key: string; unit: string; times: number }; keys?: { count: number; prefix: string; value: unknown }; json?: unknown };
const vectors = JSON.parse(readFileSync(new URL('../../src/mods/storage-size.vectors.json', import.meta.url), 'utf8')) as {
	capBytes: number;
	bytes: Array<{ name: string; build: Build; bytes: number; fits: boolean }>;
	keys: Array<{ key?: string; keyRepeat?: { unit: string; times: number }; valid: boolean }>;
};
function buildRecord(b: Build): unknown {
	if (b.repeat) return { [b.repeat.key]: b.repeat.unit.repeat(b.repeat.times) };
	if (b.keys) return Object.fromEntries(Array.from({ length: b.keys.count }, (_, i) => [`${b.keys!.prefix}${i}`, b.keys!.value]));
	return b.json;
}

describe('mod fields (spec §6)', () => {
	const RESEARCH = ['probe_research', 'wall_2'];
	const MODS = { enabled: ['probe'], storage: { probe: { best: 3, 'wave:1': [1, 2] } } };
	const v2With = (player: object, top: object = {}) =>
		({ ...validWire(), ...top, player: { ...validWire().player, ...player } }) as unknown;
	const v3With = (player: object, top: object = {}) =>
		({ ...validWireV3(), ...top, player: { ...validWireV3().player, ...player } }) as unknown;
	const both = [
		['v2', worldSaveWireSchema, v2With],
		['v3', worldSaveWireSchemaV3, v3With],
	] as const;
	/** A world body whose `mods.storage.probe` is `record`. */
	const withStorage = (make: typeof v2With, record: unknown) => make({}, { mods: { enabled: ['probe'], storage: { probe: record } } });

	for (const [name, schema, make] of both) {
		it(`${name}: keeps mods, research and treasure in the parsed output`, () => {
			// Catches: a schema without them. The v2 object strips unknown keys (200, fields gone); v3 is strict (400).
			const r = schema.safeParse(make({ research: RESEARCH, treasure: { x: 1, y: 2, z: -3 } }, { mods: MODS }));
			expect(r.success).toBe(true);
			if (!r.success) return;
			expect(r.data.mods).toEqual(MODS);
			expect(r.data.player.research).toEqual(RESEARCH);
			expect(r.data.player.treasure).toEqual({ x: 1, y: 2, z: -3 });
		});

		it(`${name}: treasure null and an empty mods record are valid values`, () => {
			// Catches: .nullable() missing (granted-not-placed would 400), or `enabled: []` refused (last pack off).
			const r = schema.safeParse(make({ treasure: null, research: [] }, { mods: { enabled: [], storage: {} } }));
			expect(r.success).toBe(true);
			if (r.success) {
				expect(r.data.player.treasure).toBeNull();
				expect(r.data.mods).toEqual({ enabled: [], storage: {} });
			}
		});

		it(`${name}: a body without the new fields is still valid and gains none`, () => {
			// Catches: making any of them required (every save from an old bundle would 400).
			const r = schema.safeParse(make({}));
			expect(r.success).toBe(true);
			if (r.success) {
				expect('mods' in r.data).toBe(false);
				expect('research' in r.data.player).toBe(false);
				expect('treasure' in r.data.player).toBe(false);
			}
		});

		it(`${name}: refuses bad research and treasure`, () => {
			const bad: object[] = [
				{ research: Array.from({ length: 513 }, (_, i) => `r${i}`) },
				{ research: ['x'.repeat(65)] },
				{ research: [1] },
				{ research: 'probe_research' },
				{ treasure: { x: 1.5, y: 2, z: 3 } },
				{ treasure: { x: 1, y: 2 } },
				{ treasure: [1, 2, 3] },
			];
			for (const player of bad) expect(schema.safeParse(make(player)).success, JSON.stringify(player).slice(0, 60)).toBe(false);
		});

		it(`${name}: accepts the upper bounds of research`, () => {
			const research = Array.from({ length: 512 }, (_, i) => `${i}`.padEnd(64, 'r'));
			expect(schema.safeParse(make({ research })).success).toBe(true);
		});

		it(`${name}: pack names must match ^[a-z0-9_-]{1,32}$`, () => {
			for (const bad of ['', 'Probe', 'has space', 'a'.repeat(33), 'é', 'a.b', 'a/b']) {
				expect(schema.safeParse(make({}, { mods: { enabled: [bad], storage: {} } })).success, `enabled ${bad}`).toBe(false);
				expect(schema.safeParse(make({}, { mods: { enabled: [], storage: { [bad]: {} } } })).success, `storage ${bad}`).toBe(false);
			}
			for (const good of ['probe', 'a', 'a'.repeat(32), 'wave_2-b', '0']) {
				expect(schema.safeParse(make({}, { mods: { enabled: [good], storage: { [good]: {} } } })).success, good).toBe(true);
			}
		});

		it(`${name}: enabled holds at most 32 packs, storage at most 32 packs`, () => {
			const names = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);
			const storage = (n: number) => Object.fromEntries(names(n).map((k) => [k, {}]));
			expect(schema.safeParse(make({}, { mods: { enabled: names(32), storage: {} } })).success).toBe(true);
			expect(schema.safeParse(make({}, { mods: { enabled: names(33), storage: {} } })).success).toBe(false);
			expect(schema.safeParse(make({}, { mods: { enabled: [], storage: storage(32) } })).success).toBe(true);
			expect(schema.safeParse(make({}, { mods: { enabled: [], storage: storage(33) } })).success).toBe(false);
		});

		it(`${name}: mods needs both enabled and storage, and storage values must be records`, () => {
			expect(schema.safeParse(make({}, { mods: { enabled: [] } })).success).toBe(false);
			expect(schema.safeParse(make({}, { mods: { storage: {} } })).success).toBe(false);
			expect(schema.safeParse(make({}, { mods: { enabled: [], storage: { probe: [1] } } })).success).toBe(false);
			expect(schema.safeParse(make({}, { mods: { enabled: [], storage: { probe: 'x' } } })).success).toBe(false);
			expect(schema.safeParse(make({}, { mods: null })).success).toBe(false);
		});

		it(`${name}: the storage vectors agree with the game's copy (bytes)`, () => {
			// Catches: counting characters instead of UTF-8 bytes of the stringified record, or a cap off by one.
			expect(vectors.capBytes).toBe(65536);
			for (const v of vectors.bytes) {
				const ok = schema.safeParse(withStorage(make, buildRecord(v.build))).success;
				expect(ok, v.name).toBe(v.fits);
			}
		});

		it(`${name}: the storage vectors agree with the game's copy (key patterns)`, () => {
			// Catches: a pattern that differs by a character or a length, or a missing forbidden name.
			for (const v of vectors.keys) {
				const key = v.keyRepeat ? v.keyRepeat.unit.repeat(v.keyRepeat.times) : v.key!;
				// JSON.parse makes `__proto__` an own property, as it is in a request body.
				const record = JSON.parse(`{${JSON.stringify(key)}: 1}`) as unknown;
				expect(schema.safeParse(withStorage(make, record)).success, JSON.stringify(key.slice(0, 20))).toBe(v.valid);
			}
		});

		it(`${name}: the byte cap is per pack, not for all packs together`, () => {
			const big = { k: 'x'.repeat(40000) };
			expect(schema.safeParse(make({}, { mods: { enabled: [], storage: { a: big, b: big } } })).success).toBe(true);
			expect(schema.safeParse(make({}, { mods: { enabled: [], storage: { a: big, b: { k: 'x'.repeat(65540) } } } })).success).toBe(false);
		});
	}

	it('v3 still refuses unknown top-level keys alongside mods', () => {
		// Catches: loosening `.strict()` to let mods in.
		expect(worldSaveWireSchemaV3.safeParse(v3With({}, { mods: MODS, bogus: 1 })).success).toBe(false);
	});
});
