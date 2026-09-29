import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { createApp, type BucketLike } from './handlers';
import { FakeBucket } from './fakeStorage';
import { clientIp } from './sessions';
import { loadGeo } from './geo';

const ID = '0b6f3c1e-8d2a-4f5b-9c7d-1e2f3a4b5c6d';

function event(over: Record<string, unknown> = {}) {
	return {
		event: 'start',
		mode: 'solo',
		worldId: 'a1b2c3d4-0000-4000-8000-000000000000',
		worldName: 'Big Crafting',
		name: 'Noah',
		skin: 'steve',
		bid: 'b-1',
		startedAt: 1_000,
		activeMs: 0,
		...over,
	};
}

describe('play log', () => {
	let worlds: FakeBucket;
	let sessions: FakeBucket;
	let t: number;
	let app: ReturnType<typeof createApp>;
	const lookups: string[] = [];

	beforeEach(() => {
		worlds = new FakeBucket();
		sessions = new FakeBucket();
		t = 1_000_000;
		lookups.length = 0;
		app = createApp(worlds as unknown as BucketLike, {
			bucket: sessions as unknown as BucketLike,
			geo: (ip) => {
				lookups.push(ip);
				return ip === '203.0.113.7' ? 'CA' : null;
			},
			now: () => t,
		});
	});

	const post = (body: unknown, xff = '203.0.113.7') =>
		request(app).post(`/sessions/${ID}`).set('X-Forwarded-For', xff).set('User-Agent', 'test-ua').send(body as object);
	const stored = () => JSON.parse(sessions.entries.get(`sessions/${ID}.json`)!.contents);

	it('records a game from start to end, with IP, country and duration', async () => {
		await post(event()).expect(204);
		t += 60_000;
		await post(event({ event: 'beat', activeMs: 59_000 })).expect(204);
		t += 30_000;
		await post(event({ event: 'end', activeMs: 88_000, endReason: 'quit' })).expect(204);
		expect(stored()).toMatchObject({
			id: ID, mode: 'solo', worldName: 'Big Crafting', name: 'Noah', skin: 'steve', bid: 'b-1',
			ip: '203.0.113.7', country: 'CA', userAgent: 'test-ua',
			clientStartedAt: 1_000, startedAt: 1_000_000, lastSeenAt: 1_090_000,
			endedAt: 1_090_000, endReason: 'quit', durationMs: 90_000, activeMs: 88_000, beats: 3,
		});
		expect(lookups).toEqual(['203.0.113.7']); // looked up once, not on every beat
		expect(worlds.entries.size).toBe(0);
	});

	it('takes the rightmost X-Forwarded-For entry, which the client cannot forge', async () => {
		await post(event(), '1.2.3.4, 203.0.113.7').expect(204);
		expect(stored().ip).toBe('203.0.113.7');
	});

	it('opens the record from a beat when the start was lost', async () => {
		await post(event({ event: 'beat', activeMs: 60_000 })).expect(204);
		expect(stored()).toMatchObject({ startedAt: 1_000_000, endedAt: null, country: 'CA', beats: 1 });
	});

	it('keeps the first end: a late beat does not reopen the game', async () => {
		await post(event()).expect(204);
		t += 10_000;
		await post(event({ event: 'end', endReason: 'timeup', activeMs: 10_000 })).expect(204);
		t += 5_000;
		await post(event({ event: 'end', endReason: 'closed', activeMs: 9_000 })).expect(204);
		expect(stored()).toMatchObject({ endedAt: 1_010_000, endReason: 'timeup', activeMs: 10_000 });
	});

	it('accepts the text/plain body a closing page sends', async () => {
		await request(app)
			.post(`/sessions/${ID}`)
			.set('Content-Type', 'text/plain')
			.send(JSON.stringify(event({ event: 'end', endReason: 'closed' })))
			.expect(204);
		expect(stored().endReason).toBe('closed');
	});

	it('loses no event when two land together: the conditional write retries', async () => {
		await post(event()).expect(204);
		// Another request's write lands between this one's read and its save.
		const file = sessions.file.bind(sessions);
		let raced = false;
		sessions.file = (name: string) => {
			const f = file(name);
			const save = f.save.bind(f);
			f.save = async (contents, opts) => {
				if (!raced) {
					raced = true;
					const cur = JSON.parse(sessions.entries.get(name)!.contents);
					sessions.putRaw(name, JSON.stringify({ ...cur, beats: cur.beats + 1, activeMs: 5_000 }), {});
				}
				return save(contents, opts);
			};
			return f;
		};
		t += 10_000;
		await post(event({ event: 'end', endReason: 'quit', activeMs: 4_000 })).expect(204);
		expect(stored()).toMatchObject({ endReason: 'quit', beats: 3, activeMs: 5_000 });
	});

	it('rejects a bad id or body before touching storage', async () => {
		await request(app).post('/sessions/nope').send(event()).expect(400);
		await post({ ...event(), mode: 'hacker' }).expect(400);
		await post({ ...event(), worldName: 'x'.repeat(500) }).expect(400);
		expect(sessions.calls).toBe(0);
	});

	it('allows POST from the site in CORS', async () => {
		const r = await request(app).options(`/sessions/${ID}`).set('Origin', 'https://noah.leap-forward.ca').expect(204);
		expect(r.headers['access-control-allow-methods']).toContain('POST');
	});

	it('has no route without a play-log bucket', async () => {
		const bare = createApp(worlds as unknown as BucketLike);
		await request(bare).post(`/sessions/${ID}`).send(event()).expect(404);
	});
});

describe('clientIp', () => {
	it('strips the IPv4-mapped prefix', () => {
		const req = { headers: {}, socket: { remoteAddress: '::ffff:10.0.0.1' } } as never;
		expect(clientIp(req)).toBe('10.0.0.1');
	});
});

const DB = join(__dirname, '..', 'geo', 'dbip-country-lite.mmdb');
describe.skipIf(!existsSync(DB))('loadGeo with the real database', () => {
	it('knows a few well-known addresses', () => {
		const geo = loadGeo(DB);
		expect(geo('8.8.8.8')).toBe('US');
		expect(geo('133.11.0.1')).toBe('JP'); // University of Tokyo
		expect(geo('2a01:e0a::1')).toBe('FR'); // Free (IPv6)
		expect(geo('127.0.0.1')).toBeNull();
		expect(geo('not an ip')).toBeNull();
	});
});

describe('loadGeo without a usable database', () => {
	it('answers null for a missing file', () => {
		const geo = loadGeo('/nonexistent.mmdb');
		expect(geo.ready).toBe(false);
		expect(geo('8.8.8.8')).toBeNull();
	});

	it('answers null for a damaged file instead of crashing the API', () => {
		const geo = loadGeo(__filename); // not an mmdb
		expect(geo.ready).toBe(false);
		expect(geo('8.8.8.8')).toBeNull();
	});
});
