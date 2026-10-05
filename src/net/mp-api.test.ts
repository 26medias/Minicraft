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
