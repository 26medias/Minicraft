// Planet spec §4: new multiplayer worlds are created with generator v4. B2's mp-api.test.ts mocks NEWEST_GEN_VERSION
// to prove mp-api.ts follows the constant; this file is un-mocked and pins the value the server receives.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MpApi } from './mp-api';

afterEach(() => vi.unstubAllGlobals());

describe('MpApi.createWorld (switch-on)', () => {
	it('creates new multiplayer worlds with generator 4', async () => {
		const bodies: unknown[] = [];
		vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
			bodies.push(JSON.parse(String(init.body)));
			return { ok: true, status: 200, json: async () => ({ uuid: 'u', name: 'P', mustMine: false, createdAt: 1, online: [] }) } as Response;
		}));
		await new MpApi('http://127.0.0.1:1/', 'tok').createWorld('P', 7, false);
		expect(bodies).toEqual([{ name: 'P', seed: 7, mustMine: false, gen: 4 }]);
	});
});
