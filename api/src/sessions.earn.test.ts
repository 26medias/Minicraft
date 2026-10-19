import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp, type BucketLike } from './handlers';
import { FakeBucket } from './fakeStorage';

// The week-one numbers of the play log (earn plan 6, task 7). This file never imports geo.ts (it needs the package `maxmind`),
// so it also runs where sessions.test.ts cannot load.

const ID = '0b6f3c1e-8d2a-4f5b-9c7d-1e2f3a4b5c6d';

function event(over: Record<string, unknown> = {}) {
	return {
		event: 'beat',
		mode: 'solo',
		worldId: 'a1b2c3d4-0000-4000-8000-000000000000',
		worldName: 'Big Crafting',
		name: 'Noah',
		skin: 'steve',
		bid: 'b-1',
		startedAt: 1_000,
		activeMs: 1_000,
		...over,
	};
}

const earn = (over: Record<string, unknown> = {}) => ({ mined: 10, placed: 5, crafted: 3, cards: 2, stickers: 4, pinned: 1, ...over });

describe('play log: earn numbers', () => {
	let sessions: FakeBucket;
	let app: ReturnType<typeof createApp>;

	beforeEach(() => {
		sessions = new FakeBucket();
		app = createApp(new FakeBucket() as unknown as BucketLike, { bucket: sessions as unknown as BucketLike, geo: () => null, now: () => 1_000_000 });
	});

	const post = (body: unknown) => request(app).post(`/sessions/${ID}`).set('X-Forwarded-For', '203.0.113.7').send(body as object);
	const stored = () => JSON.parse(sessions.entries.get(`sessions/${ID}.json`)!.contents);

	it('stores the earn numbers of a beat, and drops keys it does not know', async () => {
		await post(event({ earn: earn({ secret: 'x' }) })).expect(204);
		expect(stored().earn).toEqual(earn());
	});

	it('keeps the LATEST earn numbers (not the first)', async () => {
		await post(event({ earn: earn({ mined: 10 }) })).expect(204);
		await post(event({ earn: earn({ mined: 99, stickers: 7 }) })).expect(204);
		await post(event({ event: 'end', endReason: 'quit', earn: earn({ mined: 120, stickers: 9 }) })).expect(204);
		expect(stored().earn).toEqual(earn({ mined: 120, stickers: 9 }));
	});

	it('a report with no earn keeps the earn numbers it already has', async () => {
		await post(event({ earn: earn() })).expect(204);
		await post(event({ event: 'end', endReason: 'closed' })).expect(204);
		expect(stored().earn).toEqual(earn());
	});

	it('a game with no earn numbers has no earn key', async () => {
		await post(event()).expect(204);
		expect('earn' in stored()).toBe(false);
	});

	it('a bad earn object never loses the time data', async () => {
		for (const bad of [{ ...earn(), mined: -1 }, { ...earn(), mined: 1.5 }, { ...earn(), pinned: 2 }, { ...earn(), mined: '3' }, { ...earn(), crafted: 2e9 }, 'x', [1, 2], { mined: 1 }]) {
			await post(event({ earn: bad, activeMs: 4_000 })).expect(204);
			expect('earn' in stored()).toBe(false);
			expect(stored().activeMs).toBe(4_000);
			sessions.entries.clear();
		}
	});
});
