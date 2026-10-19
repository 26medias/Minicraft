import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { createApp, type BucketLike } from './handlers';
import { FakeBucket } from './fakeStorage';
import { validWire, validWireV3, chunkBlocks, manyChunks, FIXTURE_ID } from './testFixtures';
import type { WorldSaveWireV3 } from './schema';

const NEW = { 'If-None-Match': '*' };

describe('worlds API', () => {
	let bucket: FakeBucket;
	let app: ReturnType<typeof createApp>;

	beforeEach(() => {
		bucket = new FakeBucket();
		app = createApp(bucket as unknown as BucketLike);
	});

	function put(w = validWire(), headers: Record<string, string> = NEW) {
		return request(app).put(`/worlds/${w.id}`).set(headers).send(w);
	}

	it('round-trips a world', async () => {
		const w = validWire();
		await put(w).expect(200);
		const got = await request(app).get(`/worlds/${w.id}`).expect(200);
		expect(got.body).toMatchObject(w);
	});

	it('returns the generation in the PUT response body and header', async () => {
		const r = await put().expect(200);
		expect(r.body.generation).toBeTruthy();
		expect(r.headers['x-generation']).toBe(String(r.body.generation));
		expect(r.body.updatedAt).toBe(validWire().updatedAt);
	});

	it('lists worlds from metadata without downloading bodies', async () => {
		const w = validWire();
		await put(w).expect(200);
		bucket.failOnDownload = true;
		const list = await request(app).get('/worlds').expect(200);
		expect(list.body).toHaveLength(1);
		expect(list.body[0]).toMatchObject({ id: w.id, name: w.name, seed: w.seed });
	});

	it('rejects a non-uuid id before touching storage', async () => {
		// Not '/worlds/../../etc/passwd': supertest normalizes that away before it
		// leaves the client, so the route never matches and any server returns 404.
		for (const bad of [
			'/worlds/not-a-uuid',
			'/worlds/%2E%2E%2F%2E%2E%2Fetc%2Fpasswd',
			`/worlds/${'a'.repeat(500)}`,
		]) {
			await request(app).get(bad).expect(400);
		}
		expect(bucket.calls).toBe(0);
	});

	it('sets CORS headers on error responses too', async () => {
		const bad = await request(app).get('/worlds/not-a-uuid').expect(400);
		expect(bad.headers['access-control-allow-origin']).toBeTruthy();
		const missing = await request(app)
			.get('/worlds/33333333-3333-4333-8333-333333333333')
			.expect(404);
		expect(missing.headers['access-control-allow-origin']).toBeTruthy();
	});

	it('answers CORS preflight', async () => {
		const r = await request(app).options('/worlds').expect(204);
		expect(r.headers['access-control-allow-origin']).toBeTruthy();
		expect(r.headers['access-control-allow-methods']).toContain('PUT');
	});

	it('rejects a body whose id disagrees with the path', async () => {
		const w = validWire();
		await request(app)
			.put('/worlds/44444444-4444-4444-8444-444444444444')
			.set(NEW)
			.send(w)
			.expect(400);
	});

	it('rejects a PUT with no precondition', async () => {
		const w = validWire();
		await request(app).put(`/worlds/${w.id}`).send(w).expect(428);
	});

	it('rejects an over-cap content-length before parsing the body', async () => {
		const w = validWire();
		const r = await request(app)
			.put(`/worlds/${w.id}`)
			.set({ ...NEW, 'Content-Length': String(33 * 1024 * 1024) })
			.send(w);
		expect(r.status).toBe(413);
	});

	it('leaves the stored object unchanged when a chunk is corrupt', async () => {
		const w = validWire();
		await put(w).expect(200);
		const gen = (await request(app).get(`/worlds/${w.id}`)).headers['x-generation'];

		const bad = { ...w, chunks: [{ ...w.chunks[0], blocks: 'not-valid-base64!!!' }] };
		await request(app).put(`/worlds/${w.id}`).set({ 'If-Match': gen }).send(bad).expect(400);

		const got = await request(app).get(`/worlds/${w.id}`).expect(200);
		expect(got.body).toMatchObject(w);
	});

	it('rejects an out-of-range fluidMeta index', async () => {
		const w = validWire();
		const bad = { ...w, chunks: [{ ...w.chunks[0], fluidMeta: 'garbage' }] };
		await request(app).put(`/worlds/${w.id}`).set(NEW).send(bad).expect(400);
	});

	it('rejects duplicate chunk coordinates', async () => {
		const w = validWire();
		const bad = { ...w, chunks: [w.chunks[0], { ...w.chunks[0] }] };
		await request(app).put(`/worlds/${w.id}`).set(NEW).send(bad).expect(400);
	});

	it('rejects a suspicious shrink', async () => {
		const w = validWire({ chunks: manyChunks(10) });
		await put(w).expect(200);
		const gen = (await request(app).get(`/worlds/${w.id}`)).headers['x-generation'];
		await request(app)
			.put(`/worlds/${w.id}`)
			.set({ 'If-Match': gen })
			.send({ ...w, chunks: manyChunks(2) })
			.expect(400);
	});

	it('allows a legitimate small change to a large world', async () => {
		const w = validWire({ chunks: manyChunks(10) });
		await put(w).expect(200);
		const gen = (await request(app).get(`/worlds/${w.id}`)).headers['x-generation'];
		await request(app)
			.put(`/worlds/${w.id}`)
			.set({ 'If-Match': gen })
			.send({ ...w, chunks: manyChunks(9) })
			.expect(200);
	});

	it('returns 409 on a generation mismatch', async () => {
		const w = validWire();
		await put(w).expect(200);
		await request(app).put(`/worlds/${w.id}`).set({ 'If-Match': '999' }).send(w).expect(409);
	});

	it('returns 409 when a new-world PUT hits an existing id', async () => {
		const w = validWire();
		await put(w).expect(200);
		await put(w).expect(409);
	});

	it('never skips a world whose metadata is unreadable', async () => {
		bucket.putRaw('worlds/22222222-2222-4222-8222-222222222222.json', '{}', {});
		const list = await request(app).get('/worlds').expect(200);
		expect(list.body).toHaveLength(1);
		expect(list.body[0].degraded).toBe(true);
		expect(list.body[0].id).toBe('22222222-2222-4222-8222-222222222222');
	});

	it('ignores objects that are not worlds/{uuid}.json', async () => {
		bucket.putRaw('worlds/notes.txt', 'hi', {});
		const list = await request(app).get('/worlds').expect(200);
		expect(list.body).toHaveLength(0);
	});

	it('404s a missing world', async () => {
		await request(app).get(`/worlds/${FIXTURE_ID}`).expect(404);
	});

	it('has no DELETE: the world stays', async () => {
		const w = validWire();
		await put(w).expect(200);
		await request(app).delete(`/worlds/${w.id}`).expect(404);
		await request(app).delete(`/v3/worlds/${w.id}`).expect(404);
		await request(app).get(`/worlds/${w.id}`).expect(200);
	});

	it('accepts a world with an emoji name and a negative seed', async () => {
		const w = validWire({ name: 'Château 🏰 Noah', seed: -4242 });
		await put(w).expect(200);
		const got = await request(app).get(`/worlds/${w.id}`).expect(200);
		expect(got.body.name).toBe('Château 🏰 Noah');
		expect(got.body.seed).toBe(-4242);
	});

	it('health check responds', async () => {
		await request(app).get('/health').expect(200, { ok: true, codec: 3, playerExtras: 1, modsField: 1, earnField: 1, playLog: 0, geo: 0 });
	});
});

describe('worlds API v3', () => {
	let bucket: FakeBucket;
	let app: ReturnType<typeof createApp>;
	beforeEach(() => {
		bucket = new FakeBucket();
		app = createApp(bucket as unknown as BucketLike);
	});
	const put3 = (w = validWireV3(), headers: Record<string, string> = NEW) =>
		request(app).put(`/v3/worlds/${w.id}`).set(headers).send(w);

	it('round-trips a 256 world under worlds3/ and lists it with its height', async () => {
		const w = validWireV3();
		await put3(w).expect(200);
		expect([...bucket.entries.keys()]).toEqual([`worlds3/${w.id}.json`]);
		const got = await request(app).get(`/v3/worlds/${w.id}`).expect(200);
		expect(got.body).toMatchObject({ version: 3, height: 256, genVersion: 2 });
		const list = await request(app).get('/v3/worlds').expect(200);
		expect(list.body[0]).toMatchObject({ id: w.id, height: 256, genVersion: 2 });
	});

	it('rejects a 65536-length chunk claimed as height 64, and a 16384 chunk claimed as 256', async () => {
		await put3(validWireV3({ height: 64 }))
			.expect(400)
			.then((r) => expect(r.body.code).toBe('BAD_CHUNK'));
		await put3(validWireV3({ chunks: [{ cx: 0, cz: 0, blocks: chunkBlocks(3, 16384) }] }))
			.expect(400)
			.then((r) => expect(r.body.code).toBe('BAD_CHUNK'));
	});

	it('rejects a v3 body missing height (strict schema)', async () => {
		const w = validWireV3() as Record<string, unknown>;
		delete w.height;
		await request(app).put(`/v3/worlds/${validWireV3().id}`).set(NEW).send(w).expect(400);
	});

	it('rejects unknown keys instead of stripping them', async () => {
		await put3({ ...validWireV3(), bogus: 1 } as unknown as WorldSaveWireV3).expect(400);
	});

	it('stores height and genVersion in object metadata (the list reads only metadata)', async () => {
		const w = validWireV3();
		await put3(w).expect(200);
		bucket.failOnDownload = true;
		const list = await request(app).get('/v3/worlds').expect(200);
		expect(list.body[0]).toMatchObject({ height: 256, genVersion: 2 });
	});

	it('old /worlds list does not see worlds3/ objects and /v3 list does not see worlds/', async () => {
		await put3(validWireV3()).expect(200);
		await request(app).put(`/worlds/${FIXTURE_ID}`).set(NEW).send(validWire()).expect(200);
		expect((await request(app).get('/worlds').expect(200)).body).toHaveLength(1);
		expect((await request(app).get('/v3/worlds').expect(200)).body).toHaveLength(1);
	});

	// Planet spec §A7: "v3 is frozen" insurance. Red on main: the 4 → 3 PUT answers 200 and relabels the world.
	it('refuses a PUT that changes an existing world’s genVersion', async () => {
		const w = validWireV3({ genVersion: 4 });
		const first = await put3(w).expect(200);
		const gen = String(first.body.generation);
		const relabel = await put3({ ...w, genVersion: 3, updatedAt: w.updatedAt + 1 }, { 'If-Match': gen }).expect(400);
		expect(relabel.body.code).toBe('IDENTITY_CHANGED');
		const stored = await request(app).get(`/v3/worlds/${w.id}`).expect(200);
		expect(stored.body.genVersion).toBe(4);
		await put3({ ...w, updatedAt: w.updatedAt + 2 }, { 'If-Match': gen }).expect(200);
	});

	// Red on main and on a guard that only compares genVersion: the 256 → 64 PUT (no chunks, so BAD_CHUNK cannot
	// answer first) is accepted and the world's height is relabelled.
	it('refuses a PUT that changes an existing world’s height', async () => {
		const w = validWireV3({ genVersion: 4 });
		const first = await put3(w).expect(200);
		const gen = String(first.body.generation);
		const shrunk = await put3({ ...w, height: 64, chunks: [], updatedAt: w.updatedAt + 1 }, { 'If-Match': gen }).expect(400);
		expect(shrunk.body.code).toBe('IDENTITY_CHANGED');
		const stored = await request(app).get(`/v3/worlds/${w.id}`).expect(200);
		expect(stored.body.height).toBe(256);
	});

	it('applies the shrink guard on /v3', async () => {
		const w = validWireV3({
			chunks: Array.from({ length: 10 }, (_, i) => ({ cx: i, cz: 0, blocks: chunkBlocks(3, 65536) })),
		});
		const first = await put3(w).expect(200);
		await put3({ ...w, chunks: w.chunks.slice(0, 2) }, { 'If-Match': first.body.generation })
			.expect(400)
			.then((r) => expect(r.body.code).toBe('SUSPICIOUS_SHRINK'));
	});
});
describe('crafting fields through the API (crafting spec §10)', () => {
	let bucket: FakeBucket;
	let app: ReturnType<typeof createApp>;
	beforeEach(() => {
		bucket = new FakeBucket();
		app = createApp(bucket as unknown as BucketLike);
	});

	const EXTRAS = {
		inventory: { stone: 12, dirt: 0, deepslate_emerald_ore: 1 },
		tools: { owned: [0, 1, 3], equipped: 3 },
	};

	for (const route of [
		{ name: 'v2', prefix: '/worlds', make: () => validWire() as Record<string, unknown> },
		{ name: 'v3', prefix: '/v3/worlds', make: () => validWireV3() as unknown as Record<string, unknown> },
	]) {
		it(`round-trips inventory, tools and mustMine on ${route.name} with exact equality`, async () => {
			// Catches: a schema that strips the fields (v2 today: 200 and the counts are
			// gone) or refuses them (v3 today: 400 on the unknown mustMine key).
			const base = route.make();
			const w = { ...base, mustMine: true, player: { ...(base.player as object), ...EXTRAS } };
			await request(app).put(`${route.prefix}/${FIXTURE_ID}`).set(NEW).send(w).expect(200);
			const got = await request(app).get(`${route.prefix}/${FIXTURE_ID}`).expect(200);
			expect(got.body.player.inventory).toEqual(EXTRAS.inventory);
			expect(got.body.player.tools).toEqual(EXTRAS.tools);
			expect(got.body.mustMine).toBe(true);
		});

		it(`stores a pre-crafting ${route.name} body as it came, without inventing the fields`, async () => {
			// Catches: the API filling defaults into an old client's save. A stored `{}`
			// is indistinguishable from "used up everything" and the guard could not help.
			await request(app).put(`${route.prefix}/${FIXTURE_ID}`).set(NEW).send(route.make()).expect(200);
			const got = await request(app).get(`${route.prefix}/${FIXTURE_ID}`).expect(200);
			expect('inventory' in got.body.player).toBe(false);
			expect('tools' in got.body.player).toBe(false);
			expect('mustMine' in got.body).toBe(false);
		});
	}
});
describe('old-client guard (crafting spec §10)', () => {
	let bucket: FakeBucket;
	let app: ReturnType<typeof createApp>;
	beforeEach(() => {
		bucket = new FakeBucket();
		app = createApp(bucket as unknown as BucketLike);
	});

	const STORED_EXTRAS = {
		inventory: { stone: 7, dirt: 0 },
		tools: { owned: [0, 2], equipped: 2 },
	};

	for (const route of [
		{ name: 'v2', prefix: '/worlds', object: 'worlds/', make: () => validWire() as Record<string, unknown> },
		{ name: 'v3', prefix: '/v3/worlds', object: 'worlds3/', make: () => validWireV3() as unknown as Record<string, unknown> },
	]) {
		const objectName = `${route.object}${FIXTURE_ID}.json`;

		/** Writes a stored world directly (bypassing the handler) and returns its generation. */
		function seed(player: object, top: object = {}): string {
			const base = route.make();
			bucket.putRaw(
				objectName,
				JSON.stringify({ ...base, ...top, player: { ...(base.player as object), ...player } }),
				{},
			);
			return String(bucket.entries.get(objectName)!.generation);
		}
		const stored = () => JSON.parse(bucket.entries.get(objectName)!.contents);
		const put = (body: unknown, gen: string) =>
			request(app).put(`${route.prefix}/${FIXTURE_ID}`).set({ 'If-Match': gen }).send(body as object);

		it(`${route.name}: a save without the fields keeps the stored ones`, async () => {
			// Catches: no guard (a stale cached bundle wipes counts, tools and the mode on
			// its next autosave), and a guard wired to one route only.
			const gen = seed(STORED_EXTRAS, { mustMine: true });
			await put(route.make(), gen).expect(200);
			expect(stored().player.inventory).toEqual(STORED_EXTRAS.inventory);
			expect(stored().player.tools).toEqual(STORED_EXTRAS.tools);
			expect(stored().mustMine).toBe(true);
		});

		it(`${route.name}: fields that are sent win, even {} and false`, async () => {
			// Catches: a truthiness/emptiness test (`!inv || !Object.keys(inv).length`,
			// `!world.mustMine`) that would resurrect used-up counts or re-enable must-mine.
			const gen = seed(STORED_EXTRAS, { mustMine: true });
			const base = route.make();
			const body = {
				...base,
				mustMine: false,
				player: { ...(base.player as object), inventory: {}, tools: { owned: [0], equipped: 0 } },
			};
			await put(body, gen).expect(200);
			expect(stored().player.inventory).toEqual({});
			expect(stored().player.tools).toEqual({ owned: [0], equipped: 0 });
			expect(stored().mustMine).toBe(false);
		});

		it(`${route.name}: each omitted field is kept on its own`, async () => {
			// Catches: an all-or-nothing guard keyed on one field.
			const gen = seed(STORED_EXTRAS, { mustMine: true });
			const base = route.make();
			const body = { ...base, player: { ...(base.player as object), inventory: { stone: 1 } } };
			await put(body, gen).expect(200);
			expect(stored().player.inventory).toEqual({ stone: 1 });
			expect(stored().player.tools).toEqual(STORED_EXTRAS.tools);
			expect(stored().mustMine).toBe(true);
		});

		it(`${route.name}: an invalid stored value is not carried over`, async () => {
			// Catches: copying stored values blind (a bad record would be re-written forever).
			const gen = seed({ inventory: { stone: -1 }, tools: 'x' }, { mustMine: 'yes' });
			await put(route.make(), gen).expect(200);
			expect('inventory' in stored().player).toBe(false);
			expect('tools' in stored().player).toBe(false);
			expect('mustMine' in stored()).toBe(false);
		});

		it(`${route.name}: a download error answers 503 and leaves the stored object alone`, async () => {
			// Catches: reusing shrinkGuard's `catch { return null }`, which treats a failed
			// read as "nothing stored" and lets the old client's save wipe the fields.
			const gen = seed(STORED_EXTRAS, { mustMine: true });
			const before = bucket.entries.get(objectName)!.contents;
			bucket.failOnDownload = true; // throws a plain Error with no 404 code
			const r = await put(route.make(), gen);
			expect(r.status).toBe(503);
			bucket.failOnDownload = false;
			expect(bucket.entries.get(objectName)!.contents).toBe(before);
		});

		it(`${route.name}: a stored body that does not parse is overwritten, not refused`, async () => {
			// Catches: a read that throws on JSON.parse, which would 503 that world forever.
			bucket.putRaw(objectName, 'not json', {});
			const gen = String(bucket.entries.get(objectName)!.generation);
			await put(route.make(), gen).expect(200);
			expect(stored().name).toBe('Castle');
		});

		it(`${route.name}: a missing object is a 409 on If-Match, not a 503`, async () => {
			// Catches: treating the 404 from the guard's read as a failure.
			await put(route.make(), '1').expect(409);
		});

		it(`${route.name}: creating a world never reads the stored object`, async () => {
			// Catches: running the guard read on the If-None-Match path, where a flaky
			// read would 503 every new world.
			bucket.failOnDownload = true;
			await request(app).put(`${route.prefix}/${FIXTURE_ID}`).set(NEW).send(route.make()).expect(200);
		});
	}

	it('health reports the crafting build and the mod fields', async () => {
		// Catches: deploying an API without the guard or the mods field; deploy.sh --verify greps both, and the site's
		// "switch a pack on" gate (ruling A14) reads modsField.
		await request(app).get('/health').expect(200, { ok: true, codec: 3, playerExtras: 1, modsField: 1, earnField: 1, playLog: 0, geo: 0 });
	});
});

describe('deploy.sh --verify and /health agree on modsField', () => {
	it('the pattern deploy.sh greps for matches the /health text', async () => {
		// Catches: a verify line that greps a pattern the API never prints (the check could never go red), or a line removed.
		// Reads the script as text; it is never run.
		const script = readFileSync(new URL('../../deploy.sh', import.meta.url), 'utf8');
		const m = /grep -q '("modsField":1)'/.exec(script);
		expect(m, 'deploy.sh has no modsField grep').not.toBeNull();
		const app = createApp(new FakeBucket() as unknown as BucketLike);
		const r = await request(app).get('/health').expect(200);
		expect(r.text).toContain(m![1]);
	});
});

describe('deploy.sh --verify and /health agree on earnField', () => {
	it('the pattern deploy.sh greps for matches the /health text', async () => {
		// Catches: a verify line that greps a pattern the API never prints (the check could never go red), or a line removed.
		// Reads the script as text; it is never run.
		const script = readFileSync(new URL('../../deploy.sh', import.meta.url), 'utf8');
		const m = /grep -q '("earnField":1)'/.exec(script);
		expect(m, 'deploy.sh has no earnField grep').not.toBeNull();
		// Catches: a block that prints the failure but does not count it (gate 2 removed the counter and every test stayed green).
		const block = /grep -q '"earnField":1'[\s\S]*?\n\t\tfi/.exec(script)?.[0] ?? '';
		expect(block).toContain('failures=$((failures + 1))');
		const app = createApp(new FakeBucket() as unknown as BucketLike);
		const r = await request(app).get('/health').expect(200);
		expect(r.text).toContain(m![1]);
	});
});

describe('mod fields through the API (mod system spec §6)', () => {
	let bucket: FakeBucket;
	let app: ReturnType<typeof createApp>;
	beforeEach(() => {
		bucket = new FakeBucket();
		app = createApp(bucket as unknown as BucketLike);
	});

	const MODS = { enabled: ['probe'], storage: { probe: { best: 3, 'wave:1': [1, 2] } } };
	const RESEARCH = ['probe_research'];
	const AT = { x: 4, y: 70, z: -9 };

	for (const route of [
		{ name: 'v2', prefix: '/worlds', object: 'worlds/', make: () => validWire() as Record<string, unknown> },
		{ name: 'v3', prefix: '/v3/worlds', object: 'worlds3/', make: () => validWireV3() as unknown as Record<string, unknown> },
	]) {
		const objectName = `${route.object}${FIXTURE_ID}.json`;
		const url = `${route.prefix}/${FIXTURE_ID}`;
		const withPlayer = (player: object, top: object = {}) => {
			const base = route.make();
			return { ...base, ...top, player: { ...(base.player as object), ...player } };
		};
		const seed = (player: object, top: object = {}): string => {
			bucket.putRaw(objectName, JSON.stringify(withPlayer(player, top)), {});
			return String(bucket.entries.get(objectName)!.generation);
		};
		const stored = () => JSON.parse(bucket.entries.get(objectName)!.contents);
		const put = (body: unknown, gen: string) => request(app).put(url).set({ 'If-Match': gen }).send(body as object);

		it(`${route.name}: round-trips mods, research and treasure with exact equality`, async () => {
			// Catches: v2 stripping the fields (200 and gone) or v3 refusing them (400 on the unknown key).
			await request(app).put(url).set(NEW).send(withPlayer({ research: RESEARCH, treasure: AT }, { mods: MODS })).expect(200);
			const got = await request(app).get(url).expect(200);
			expect(got.body.mods).toEqual(MODS);
			expect(got.body.player.research).toEqual(RESEARCH);
			expect(got.body.player.treasure).toEqual(AT);
		});

		it(`${route.name}: treasure null is stored as null`, async () => {
			// Catches: dropping null as if it were undefined (the world would read "never granted" and be granted again).
			await request(app).put(url).set(NEW).send(withPlayer({ treasure: null })).expect(200);
			expect(stored().player.treasure).toBeNull();
		});

		it(`${route.name}: a world that never had a pack stores no mods, research or treasure key`, async () => {
			await request(app).put(url).set(NEW).send(route.make()).expect(200);
			expect('mods' in stored()).toBe(false);
			expect('research' in stored().player).toBe(false);
			expect('treasure' in stored().player).toBe(false);
		});

		it(`${route.name}: other unknown keys are still refused (v3) or stripped (v2), mods alongside`, async () => {
			const body = withPlayer({}, { mods: MODS, bogus: 1 });
			if (route.name === 'v3') {
				await request(app).put(url).set(NEW).send(body).expect(400);
			} else {
				await request(app).put(url).set(NEW).send(body).expect(200);
				expect('bogus' in stored()).toBe(false);
				expect(stored().mods).toEqual(MODS);
			}
		});

		it(`${route.name}: a storage record of exactly 65536 bytes is stored (200)`, async () => {
			// Catches: a cap one byte under the client's, which would 400 a save the game allowed (and the client retries for ever).
			const record = { a: 'x'.repeat(65528) };
			expect(JSON.stringify(record).length).toBe(65536);
			await request(app).put(url).set(NEW).send(withPlayer({}, { mods: { enabled: ['probe'], storage: { probe: record } } })).expect(200);
			expect(stored().mods.storage.probe).toEqual(record);
		});

		it(`${route.name}: 40000 two-byte letters (80000 bytes, 40000 characters) are refused (400)`, async () => {
			// Catches: measuring characters.
			const record = { a: 'é'.repeat(40000) };
			const r = await request(app).put(url).set(NEW).send(withPlayer({}, { mods: { enabled: ['probe'], storage: { probe: record } } })).expect(400);
			expect(r.body.code).toBe('BAD_BODY');
			expect(bucket.entries.has(objectName)).toBe(false);
		});

		it(`${route.name}: a bad pack name or storage key is refused (400)`, async () => {
			await request(app).put(url).set(NEW).send(withPlayer({}, { mods: { enabled: ['Bad Name'], storage: {} } })).expect(400);
			await request(app).put(url).set(NEW).send(withPlayer({}, { mods: { enabled: [], storage: { probe: { 'bad/key': 1 } } } })).expect(400);
			// A raw body, so `__proto__` reaches the server as an own key.
			const raw = JSON.stringify(withPlayer({}, { mods: { enabled: [], storage: { probe: {} } } })).replace('"probe":{}', '"probe":{"__proto__":1}');
			expect(raw).toContain('"__proto__"');
			await request(app).put(url).set(NEW).set('Content-Type', 'application/json').send(raw).expect(400);
		});

		describe(`${route.name}: old-client guard for the mod fields`, () => {
			const STORED = { research: RESEARCH, treasure: AT };

			it('a save that omits all three keeps the stored ones', async () => {
				// Catches: no guard (an old cached bundle strips the fields from the browser's copy and the next autosave wipes them).
				const gen = seed(STORED, { mods: MODS });
				await put(route.make(), gen).expect(200);
				expect(stored().mods).toEqual(MODS);
				expect(stored().player.research).toEqual(RESEARCH);
				expect(stored().player.treasure).toEqual(AT);
			});

			it('a stored treasure null is kept too (granted, not placed)', async () => {
				// Catches: a truthiness test on the stored value, which would let an old client re-open the grant.
				const gen = seed({ treasure: null });
				await put(route.make(), gen).expect(200);
				expect(stored().player.treasure).toBeNull();
			});

			it('fields that are sent REPLACE the stored ones: last pack off, treasure mined back, research []', async () => {
				// Catches (Review Focus 5): keeping the stored value because the sent one is empty or null.
				const gen = seed(STORED, { mods: MODS });
				await put(withPlayer({ research: [], treasure: null }, { mods: { enabled: [], storage: {} } }), gen).expect(200);
				expect(stored().mods).toEqual({ enabled: [], storage: {} });
				expect(stored().player.research).toEqual([]);
				expect(stored().player.treasure).toBeNull();
			});

			it('a placed treasure replaces a stored null', async () => {
				const gen = seed({ treasure: null });
				await put(withPlayer({ treasure: AT }), gen).expect(200);
				expect(stored().player.treasure).toEqual(AT);
			});

			it('each omitted field is kept on its own', async () => {
				// Catches: an all-or-nothing guard keyed on one field.
				const gen = seed(STORED, { mods: MODS });
				await put(withPlayer({ research: ['other'] }), gen).expect(200);
				expect(stored().player.research).toEqual(['other']);
				expect(stored().player.treasure).toEqual(AT);
				expect(stored().mods).toEqual(MODS);
			});

			it('an invalid stored value is not carried over', async () => {
				// Catches: copying stored values blind (a bad record would be re-written for ever).
				const gen = seed({ research: [1, 2], treasure: { x: 1.5, y: 0, z: 0 } }, { mods: { enabled: ['Bad Name'], storage: {} } });
				await put(route.make(), gen).expect(200);
				expect('mods' in stored()).toBe(false);
				expect('research' in stored().player).toBe(false);
				expect('treasure' in stored().player).toBe(false);
			});

			it('a stored mods record over the cap is not carried over', async () => {
				const big = { enabled: ['probe'], storage: { probe: { a: 'é'.repeat(40000) } } };
				const gen = seed({}, { mods: big });
				await put(route.make(), gen).expect(200);
				expect('mods' in stored()).toBe(false);
			});

			it('a world with nothing stored and nothing sent stays without the keys', async () => {
				const gen = seed({});
				await put(route.make(), gen).expect(200);
				expect('mods' in stored()).toBe(false);
				expect('research' in stored().player).toBe(false);
				expect('treasure' in stored().player).toBe(false);
			});
		});
	}
});

describe('earn fields through the API (earn-every-block spec §5)', () => {
	let bucket: FakeBucket;
	let app: ReturnType<typeof createApp>;
	beforeEach(() => {
		bucket = new FakeBucket();
		app = createApp(bucket as unknown as BucketLike);
	});
	const EARN = {
		stats: { mined: 12, made: ['glass'], futureKey: 1 },
		stickers: ['pick_1'],
		quests: { done: ['ob_dig'], pinned: 'stone_stone_polish_learn' },
		earn: { v: 1 },
	};
	const FIELDS = ['stats', 'stickers', 'quests', 'earn'] as const;

	for (const route of [
		{ name: 'v2', prefix: '/worlds', object: 'worlds/', make: () => validWire() as Record<string, unknown> },
		{ name: 'v3', prefix: '/v3/worlds', object: 'worlds3/', make: () => validWireV3() as unknown as Record<string, unknown> },
	]) {
		const objectName = `${route.object}${FIXTURE_ID}.json`;
		const url = `${route.prefix}/${FIXTURE_ID}`;
		const withPlayer = (player: object) => {
			const base = route.make();
			return { ...base, player: { ...(base.player as object), ...player } };
		};
		const seed = (player: object): string => {
			bucket.putRaw(objectName, JSON.stringify(withPlayer(player)), {});
			return String(bucket.entries.get(objectName)!.generation);
		};
		const stored = () => JSON.parse(bucket.entries.get(objectName)!.contents);
		const put = (body: unknown, gen: string) => request(app).put(url).set({ 'If-Match': gen }).send(body as object);

		describe(route.name, () => {
			it('round-trips all four fields with exact equality', async () => {
				// Catches: v2 stripping the fields (200 and gone) or v3 refusing them (400).
				await request(app).put(url).set(NEW).send(withPlayer(EARN)).expect(200);
				const got = await request(app).get(url).expect(200);
				for (const f of FIELDS) expect(got.body.player[f], f).toEqual(EARN[f]);
			});

			it('a world that never had them stores no key', async () => {
				await request(app).put(url).set(NEW).send(route.make()).expect(200);
				for (const f of FIELDS) expect(f in stored().player, f).toBe(false);
			});

			it('a field over 32 KiB is refused with 400 and nothing is stored', async () => {
				// Catches (Review Focus 2): no cap on the API.
				const r = await request(app).put(url).set(NEW).send(withPlayer({ stats: { a: 'x'.repeat(40000) } })).expect(400);
				expect(r.body.code).toBe('BAD_BODY');
				expect(bucket.entries.has(objectName)).toBe(false);
			});

			it('a save that omits all four keeps the stored ones (old client guard)', async () => {
				// Catches (Review Focus 1): no guard. An old cached bundle strips the fields, and its next autosave would wipe them.
				const gen = seed(EARN);
				await put(route.make(), gen).expect(200);
				for (const f of FIELDS) expect(stored().player[f], f).toEqual(EARN[f]);
			});

			it('each omitted field is kept on its own', async () => {
				// Catches: an all-or-nothing guard keyed on one field.
				const gen = seed(EARN);
				await put(withPlayer({ quests: { done: [], pinned: null } }), gen).expect(200);
				expect(stored().player.quests).toEqual({ done: [], pinned: null });
				expect(stored().player.stats).toEqual(EARN.stats);
				expect(stored().player.stickers).toEqual(EARN.stickers);
				expect(stored().player.earn).toEqual(EARN.earn);
			});

			it('a field that is sent REPLACES the stored one, empty record and empty list included', async () => {
				// Catches (Review Focus 1): keeping the stored value because the sent one is empty (a truthiness test).
				const gen = seed(EARN);
				await put(withPlayer({ stats: {}, stickers: [], quests: {}, earn: {} }), gen).expect(200);
				expect(stored().player.stats).toEqual({});
				expect(stored().player.stickers).toEqual([]);
				expect(stored().player.quests).toEqual({});
				expect(stored().player.earn).toEqual({});
			});

			it('an invalid stored value is not carried over', async () => {
				// Catches: copying stored values blind (a bad record would be re-written for ever).
				const gen = seed({ stats: 'text', stickers: 7, quests: { a: 'é'.repeat(20000) } });
				await put(route.make(), gen).expect(200);
				for (const f of FIELDS) expect(f in stored().player, f).toBe(false);
			});

			it('a world with nothing stored and nothing sent stays without the keys', async () => {
				const gen = seed({});
				await put(route.make(), gen).expect(200);
				for (const f of FIELDS) expect(f in stored().player, f).toBe(false);
			});
		});
	}
});
