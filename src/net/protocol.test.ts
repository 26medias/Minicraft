import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import {
	CLIENT_VERSION,
	CLOSE,
	POS_EVERY_MS,
	PROTO,
	colorToInt,
	intToColor,
	welcomePose,
	TAG_ERR_CODES,
	MOD_ACK_ERRS,
	type EditOut,
	type DenyMsg,
	type GeoTag,
	type Hello,
	type Kingdom,
	type KingdomGoneMsg,
	type KingdomMsg,
	type Op,
	type PlayerInfo,
	type TagAckMsg,
	type TagMsg,
	type TagSetMsg,
	type TagsMsg,
	type Tick,
	type Welcome,
	type WorldListing,
} from './protocol';
import { WIRE_FIELDS } from './wire-fields';
import { MOD_LIMITS } from './mod-wire';
import { boxError } from './geotag-box';
import { kingdomBox } from './kingdom-box';

const GO_TESTDATA = 'server/internal/proto/testdata';

function golden<T>(name: string): T {
	return JSON.parse(readFileSync(`${GO_TESTDATA}/${name}`, 'utf8')) as T;
}

function keysOf(v: unknown): string[] {
	return Object.keys(v as object).sort();
}

/** `msg-edit-out.json` → `edit-out` (the golden name WIRE_FIELDS and fields.json use). */
function goldenKeyFromFile(file: string): string {
	return file.replace(/^msg-/, '').replace(/\.json$/, '');
}

describe('T1: Go golden messages parse with the TS types, field for field', () => {
	// Every msg-*.json the Go side emits, checked against the shared WIRE_FIELDS list.
	const files = [
		'msg-hello.json',
		'msg-pos.json',
		'msg-ping.json',
		'msg-edit.json',
		'msg-fx.json',
		'msg-extras.json',
		'msg-leaving.json',
		'msg-voice.json',
		'msg-vstate.json',
		'msg-welcome.json',
		'msg-edit-out.json',
		'msg-tick.json',
		'msg-join.json',
		'msg-left.json',
		'msg-error.json',
		'msg-worlds-row.json',
		'msg-tag-set.json',
		'msg-tag-rm.json',
		'msg-tag-ack.json',
		'msg-tags.json',
		'msg-tag.json',
		'msg-tag-gone.json',
		'msg-kingdom.json',
		'msg-kingdom-gone.json',
		'msg-deny.json',
		'msg-mod-up.json',
		'msg-mod-set.json',
		'msg-mod-lose.json',
		'msg-mod.json',
		'msg-mods.json',
		'msg-mod-host.json',
		'msg-mod-reset.json',
		'msg-mod-store.json',
		'msg-mod-ack.json',
	];
	const cases: Record<string, readonly string[]> = {};
	for (const file of files) cases[file] = WIRE_FIELDS[goldenKeyFromFile(file)];

	it('covers every golden message file Go wrote', () => {
		const onDisk = readdirSync(GO_TESTDATA).filter((f) => /^msg-.*\.json$/.test(f)).sort();
		expect(onDisk.length).toBeGreaterThan(0);
		expect(Object.keys(cases).sort()).toEqual(onDisk);
	});

	for (const [file, keys] of Object.entries(cases)) {
		it(`${file} has exactly the TS type's fields`, () => {
			expect(keysOf(golden(file))).toEqual([...keys].sort());
		});
	}

	it('nested welcome/world/spawn/player and worlds-row online fields match', () => {
		const w = golden<Welcome>('msg-welcome.json');
		expect(keysOf(w.world)).toEqual([...WIRE_FIELDS['welcome.world']].sort());
		expect(keysOf(w.spawn)).toEqual([...WIRE_FIELDS['welcome.spawn']].sort());
		expect(w.players.length).toBeGreaterThan(0);
		expect(keysOf(w.players[0])).toEqual([...WIRE_FIELDS['welcome.players']].sort());
		const row = golden<WorldListing>('msg-worlds-row.json');
		expect(keysOf(row.online[0])).toEqual([...WIRE_FIELDS['worlds-row.online']].sort());
		expect(keysOf(w.tags)).toEqual([...WIRE_FIELDS['welcome.tags']].sort());
		expect(keysOf(golden<TagAckMsg>('msg-tag-ack.json').tag)).toEqual([...WIRE_FIELDS['tag-ack.tag']].sort());
		expect(keysOf(golden<TagsMsg>('msg-tags.json').tags[0])).toEqual([...WIRE_FIELDS['tags.tags']].sort());
		expect(keysOf(golden<TagMsg>('msg-tag.json').tag)).toEqual([...WIRE_FIELDS['tag.tag']].sort());
		expect(w.kingdoms!.length).toBeGreaterThan(0);
		expect(keysOf(w.kingdoms![0])).toEqual([...WIRE_FIELDS['welcome.kingdoms']].sort());
		expect(keysOf(golden<KingdomMsg>('msg-kingdom.json').kingdom)).toEqual([...WIRE_FIELDS['kingdom.kingdom']].sort());
	});

	it('values carry the types the TS side expects', () => {
		const w = golden<Welcome>('msg-welcome.json');
		expect(w.t).toBe('welcome');
		expect(typeof w.world.seed).toBe('number');
		expect(Number.isSafeInteger(w.world.seed)).toBe(true);
		expect(['first', 'return', 'near']).toContain(w.spawn.mode);
		expect(typeof w.catalogMax).toBe('number');
		const tick = golden<Tick>('msg-tick.json');
		expect(tick.poses[0]).toHaveLength(6);
		const edit = golden<EditOut>('msg-edit-out.json');
		expect(edit.t).toBe('edit');
		for (const op of edit.ops) expect(op).toHaveLength(6);
		const hello = golden<Hello>('msg-hello.json');
		expect(hello.proto).toBe(PROTO);
		expect(typeof hello.resume).toBe('boolean');
		expect(typeof hello.ver).toBe('number');
		expect(typeof hello.bot).toBe('boolean');
	});
});

describe('geotag wire (geotags spec §3.1, §3.5)', () => {
	it('the golden tag has the shape of GeoTag, a seam box that boxError accepts, and an object for data', () => {
		const tag = golden<TagMsg>('msg-tag.json').tag as GeoTag;
		expect(boxError(tag.box, 256)).toBeNull();
		expect(tag.box[0]).toBeGreaterThan(tag.box[3]);
		expect(typeof tag.id).toBe('number');
		expect(typeof tag.visible).toBe('boolean');
		expect(tag.data !== null && typeof tag.data === 'object' && !Array.isArray(tag.data)).toBe(true);
		expect(golden<TagsMsg>('msg-tags.json').last).toBe(true);
		expect(golden<TagAckMsg>('msg-tag-ack.json').err).toBe('stale');
	});

	it('the golden tag-set sets every optional field and a box that boxError accepts', () => {
		const m = golden<TagSetMsg>('msg-tag-set.json');
		expect(Object.keys(m).sort()).toEqual(['box', 'data', 'expectRev', 'id', 'key', 'label', 'rid', 't', 'type', 'visible']);
		expect(boxError(m.box, 256)).toBeNull();
	});

	it('hello.tags and welcome.tags are on the wire', () => {
		expect(golden<Hello>('msg-hello.json').tags).toBe(true);
		expect(golden<Welcome>('msg-welcome.json').tags).toEqual({
			maxPerWorld: 4000,
			maxPerTagger: 2000,
			maxData: 4096,
			maxBytesWorld: 2097152,
			maxBytesTagger: 1048576,
		});
	});

	it('TAG_ERR_CODES are exactly the TagErr... constants of server/internal/proto/tags.go', () => {
		const go = readFileSync('server/internal/proto/tags.go', 'utf8');
		const codes = [...go.matchAll(/\bTagErr\w+\s*=\s*"([a-z-]+)"/g)].map((m) => m[1]);
		expect(codes.length).toBe(12);
		expect([...TAG_ERR_CODES].sort()).toEqual(codes.sort());
	});
});

describe('kingdom wire (kingdoms spec §5)', () => {
	it('the golden kingdom is a seam kingdom whose box is kingdomBox of its treasure cell', () => {
		// Catches a Go Box that is not the [x0,y0,z0,x1,y1,z1] order the TS side reads, and x/y/z swapped.
		const k = golden<KingdomMsg>('msg-kingdom.json').kingdom as Kingdom;
		expect(k.box).toEqual(kingdomBox(k.x, k.y, k.z, 256));
		expect(k.box[0]).toBeGreaterThan(k.box[3]);
		expect(boxError(k.box, 256)).toBeNull();
		for (const f of ['owner', 'name', 'skin'] as const) expect(typeof k[f]).toBe('string');
		expect(Number.isSafeInteger(k.created)).toBe(true);
	});

	it('welcome carries kingdoms (an array) and youKey; kingdom-gone an owner; deny a cid and [x,y,z] cells', () => {
		const w = golden<Welcome>('msg-welcome.json');
		expect(Array.isArray(w.kingdoms)).toBe(true);
		expect(typeof w.youKey).toBe('string');
		expect(w.youKey).not.toBe('');
		expect(typeof golden<KingdomGoneMsg>('msg-kingdom-gone.json').owner).toBe('string');
		const d = golden<DenyMsg>('msg-deny.json');
		expect(typeof d.cid).toBe('number');
		expect(d.cells.length).toBeGreaterThan(0);
		for (const c of d.cells) expect(c).toHaveLength(3);
	});
});

describe('mod wire (spec C §5)', () => {
	it('the new golden frames have exactly the TS fields', () => {
		for (const name of ['mod-up', 'mod-set', 'mod-lose', 'mod', 'mods', 'mod-host', 'mod-reset', 'mod-store', 'mod-ack']) {
			expect(keysOf(golden(`msg-${name}.json`)), name).toEqual([...WIRE_FIELDS[name]].sort());
		}
	});
	it('the Go server sends mods and hosts, players and join carry key, worlds-row carries mods, hello may carry mod', () => {
		const w = golden<Welcome>('msg-welcome.json');
		expect(w.mods).toEqual(['siege']);
		expect(w.hosts).toEqual(['siege']);
		expect(w.players[0].key).toBe('emma');
		expect(golden<{ key?: string }>('msg-join.json').key).toBe('léa');
		expect(golden<WorldListing>('msg-worlds-row.json').mods).toEqual(['siege']);
		expect(golden<Hello>('msg-hello.json').mod).toBe('siege');
	});
	it('an old server welcome (no mods, no hosts) is a valid Welcome', () => {
		// Fails `tsc` (and so `npm run typecheck`) if the fields are required.
		const old: Welcome = { t: 'welcome', you: 1, world: { uuid: 'u', name: 'W', seed: 1, gen: 4, height: 256, mustMine: false }, spawn: { mode: 'first', x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }, extras: {}, players: [], seq: 0, catalogMax: 1009 };
		expect(old.mods ?? []).toEqual([]);
	});
	it('MOD_ACK_ERRS are exactly the ModErr constants of proto/mods.go', () => {
		const go = readFileSync('server/internal/proto/mods.go', 'utf8');
		const codes = [...go.matchAll(/\bModErr\w+\s*=\s*"([a-z-]+)"/g)].map((m) => m[1]);
		expect(codes).toHaveLength(10);
		expect([...MOD_ACK_ERRS].sort()).toEqual(codes.sort());
	});
});

describe('MOD_LIMITS (spec C §5)', () => {
	it('equal the Go constants of proto/mods.go', () => {
		const go = readFileSync('server/internal/proto/mods.go', 'utf8');
		// `MaxModFrameBytes = 64 << 10` or a plain number; the value after the comment-free `=`.
		const goConst = (name: string): number => {
			const m = new RegExp(`\\b${name}\\s*=\\s*(\\d+)(?:\\s*<<\\s*(\\d+))?`).exec(go);
			if (!m) throw new Error(`mods.go has no ${name}`);
			return m[2] === undefined ? Number(m[1]) : Number(m[1]) * 2 ** Number(m[2]);
		};
		expect(MOD_LIMITS.maxFrameBytes).toBe(goConst('MaxModFrameBytes'));
		expect(MOD_LIMITS.maxEvents).toBe(goConst('MaxModEvents'));
		expect(MOD_LIMITS.maxCells).toBe(goConst('MaxModLoseCells'));
		expect(MOD_LIMITS.maxToast).toBe(goConst('MaxModNote'));
	});
});

describe('protocol constants (spec §5)', () => {
	it('CLIENT_VERSION is 4 and POS_EVERY_MS is 100', () => {
		// 2: planet worlds (gen 4, east–west wrap). 3: kingdoms (a client that ignores `deny` would drift; the server's
		// MC_MIN_CLIENT is raised to 3 at the kingdoms rollout, kingdoms spec §5). 4: mods (Treasure Siege in multiplayer;
		// MC_MIN_CLIENT stays 3, the world switch gate is per world, spec C C10).
		expect(CLIENT_VERSION).toBe(4);
		expect(POS_EVERY_MS).toBe(100);
	});

	it('PROTO is 1 and the close codes are verbatim', () => {
		expect(PROTO).toBe(1);
		expect(CLOSE).toEqual({
			replaced: 4001,
			slow: 4002,
			resync: 4003,
			proto: 4004,
			genUnsupported: 4005,
			unknownWorld: 4006,
			badToken: 4007,
			badName: 4008,
			nameTaken: 4009,
			modOff: 4010,
		});
	});
});

describe('T4: colour and fluid packing', () => {
	it('#FFF5E0 <-> 0x1FFF5E0', () => {
		expect(colorToInt('#FFF5E0')).toBe(0x1fff5e0);
		expect(intToColor(0x1fff5e0)).toBe('#FFF5E0');
	});

	it('#000000 packs to 0x1000000, not 0 (0 means no colour)', () => {
		expect(colorToInt('#000000')).toBe(0x1000000);
		expect(intToColor(0x1000000)).toBe('#000000');
		expect(intToColor(0)).toBeNull();
	});

	it('lowercase input unpacks to uppercase', () => {
		expect(intToColor(colorToInt('#fff5e0'))).toBe('#FFF5E0');
		expect(intToColor(colorToInt('#0a0b0c'))).toBe('#0A0B0C');
	});

	it('rejects a malformed colour instead of packing garbage', () => {
		expect(() => colorToInt('FFF5E0')).toThrow();
		expect(() => colorToInt('#FFF')).toThrow();
		expect(() => colorToInt('#GGGGGG')).toThrow();
	});

	it('round-trips every packed value the Go fixture uses', () => {
		for (const n of [0x1000000, 0x1fff5e0, 0x1ffffff]) expect(colorToInt(intToColor(n)!)).toBe(n);
	});

	it('fluid 0x80 and 0x8F (and colours) survive JSON through an EditOut', () => {
		const ops: Op[] = [
			[1, 64, 1, 13, 0x80, 0],
			[2, 64, 2, 13, 0x8f, 0],
			[4, 70, 4, 1000, 0, colorToInt('#FFF5E0')],
			[5, 70, 5, 1000, 0, colorToInt('#000000')],
		];
		const msg: EditOut = { t: 'edit', seq: 9, by: 1, cid: 5, ops };
		const back = JSON.parse(JSON.stringify(msg)) as EditOut;
		expect(back).toEqual(msg);
		expect(back.ops[0][4]).toBe(0x80);
		expect(back.ops[1][4]).toBe(0x8f);
		expect(back.ops[3][5]).toBe(0x1000000);
	});

	it("Go's ops-roundtrip.json reads back with fluid and colour intact", () => {
		const go = golden<EditOut>('ops-roundtrip.json');
		const fluids = go.ops.map((op) => op[4]);
		expect(fluids).toContain(0x80);
		expect(fluids).toContain(0x8f);
		expect(go.ops.map((op) => op[5])).toContain(colorToInt('#FFF5E0'));
		expect(JSON.parse(JSON.stringify(go))).toEqual(go);
	});
});

describe('welcomePose', () => {
	const base: PlayerInfo = { id: 1, name: 'Emma', skin: 'red', x: 11, y: 70, z: 21, yaw: 3, pitch: 0.1, hasPos: true };

	it('returns the pose of a player who has one', () => {
		expect(welcomePose(base)).toEqual({ x: 11, y: 70, z: 21, yaw: 3, pitch: 0.1 });
	});

	it('returns null for a player who joined but has not sent pos yet (not drawn at 0,0,0)', () => {
		expect(welcomePose({ ...base, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, hasPos: false })).toBeNull();
	});
});
