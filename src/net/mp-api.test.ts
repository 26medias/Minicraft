// Planet spec §4: new multiplayer worlds are created with the newest generator. mp-api.ts must follow
// NEWEST_GEN_VERSION (4 after task G3), never a literal: the generation module is mocked to 99 here, so a
// hard-coded `gen: 3` or `gen: 4` in mp-api.ts is red. The "new worlds are gen 4" assertion lives in G3.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../engine/world/generation', async (importOriginal) => ({
	...(await importOriginal<typeof import('../engine/world/generation')>()),
	NEWEST_GEN_VERSION: 99,
}));

import { MpApi } from './mp-api';

afterEach(() => vi.unstubAllGlobals());

describe('MpApi.createWorld', () => {
	it('POSTs NEWEST_GEN_VERSION (not a literal) with the bearer token', async () => {
		const calls: Array<{ url: string; init: RequestInit }> = [];
		vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
			calls.push({ url, init });
			return { ok: true, status: 200, json: async () => ({ uuid: 'u', name: 'P', mustMine: false, createdAt: 1, online: [] }) } as Response;
		}));
		await new MpApi('http://127.0.0.1:1/', 'tok').createWorld('P', 7, false);
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe('http://127.0.0.1:1/worlds');
		expect(JSON.parse(String(calls[0].init.body))).toEqual({ name: 'P', seed: 7, mustMine: false, gen: 99 });
		expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
	});
});

describe('MpApi.setWorldMods (the world switch, spec C section 4.3)', () => {
	const row = { uuid: 'u-1', name: 'P', mustMine: false, createdAt: 1, online: [], mods: ['siege'] };
	function stub(res: { ok: boolean; status: number; body?: unknown }) {
		const calls: Array<{ url: string; init: RequestInit }> = [];
		vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
			calls.push({ url, init });
			return { ok: res.ok, status: res.status, json: async () => res.body } as Response;
		}));
		return calls;
	}

	it('sends PUT /worlds/{uuid}/mods with the player token and {"mods": [...]}, and returns the row with `mods`', async () => {
		const calls = stub({ ok: true, status: 200, body: row });
		const out = await new MpApi('http://127.0.0.1:1/', 'player-tok').setWorldMods('u-1', ['siege']);
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe('http://127.0.0.1:1/worlds/u-1/mods');
		expect(calls[0].init.method).toBe('PUT');
		expect(JSON.parse(String(calls[0].init.body))).toEqual({ mods: ['siege'] });
		const headers = calls[0].init.headers as Record<string, string>;
		expect(headers.Authorization).toBe('Bearer player-tok');
		expect(headers['Content-Type']).toBe('application/json');
		expect(out.mods).toEqual(['siege']);
	});

	it('an empty list is sent as an empty list (the switch off)', async () => {
		const calls = stub({ ok: true, status: 200, body: { ...row, mods: [] } });
		const out = await new MpApi('http://h', 't').setWorldMods('u-1', []);
		expect(JSON.parse(String(calls[0].init.body))).toEqual({ mods: [] });
		expect(out.mods).toEqual([]);
	});

	it('a uuid is encoded into the path, never inserted raw', async () => {
		const calls = stub({ ok: true, status: 200, body: row });
		await new MpApi('http://h', 't').setWorldMods('a/b?c', ['siege']);
		expect(calls[0].url).toBe('http://h/worlds/a%2Fb%3Fc/mods');
	});

	it('a refusal (400, 404, 503) throws, so the caller can put the switch back', async () => {
		for (const status of [400, 404, 503]) {
			stub({ ok: false, status });
			await expect(new MpApi('http://h', 't').setWorldMods('u-1', ['siege'])).rejects.toThrow(String(status));
		}
	});

	it('a row that is not an object throws', async () => {
		stub({ ok: true, status: 200, body: 'nope' });
		await expect(new MpApi('http://h', 't').setWorldMods('u-1', ['siege'])).rejects.toThrow();
	});

	it('listWorlds keeps `mods` in each row', async () => {
		stub({ ok: true, status: 200, body: [row] });
		const rows = await new MpApi('http://h', 't').listWorlds();
		expect(rows[0].mods).toEqual(['siege']);
	});
});

