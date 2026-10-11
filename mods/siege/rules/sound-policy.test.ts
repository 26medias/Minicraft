// Treasure Siege C2b.3: who hears a sound (rules/sound-policy.ts, spec C C24).
import { describe, it, expect } from 'vitest';
import type { ModApi, ModPlayer } from '../../../src/mods/types';
import { FRIEND_GAIN, playFight, playOwnerOnly } from './sound-policy';

type Call = { name: string; x?: number; y?: number; z?: number; opts?: { gain?: number; to?: number } };
const player = (id: number): ModPlayer => ({ id, key: `k${id}`, name: `P${id}`, x: 0, y: 0, z: 0 });
function spy(ids: number[]): { api: Pick<ModApi, 'players' | 'sound'>; calls: Call[] } {
	const calls: Call[] = [];
	return {
		calls,
		api: {
			players: () => ids.map(player),
			sound: { play: (name, x, y, z, opts) => { calls.push({ name, x, y, z, ...(opts === undefined ? {} : { opts }) }); } },
		},
	};
}

describe('playFight (shot, hit, pop)', () => {
	it('solo form: the roster holds only the owner, so it is one call with no `to`, as in spec B', () => {
		for (const ids of [[0], [4]]) {
			const { api, calls } = spy(ids);
			playFight(api, ids[0], 'shot', 1, 2, 3);
			expect(calls).toEqual([{ name: 'shot', x: 1, y: 2, z: 3 }]);
		}
	});

	it('two-player form: once per roster player, full gain for the owner and half for the friend', () => {
		const { api, calls } = spy([1, 2]);
		playFight(api, 1, 'shot', 1, 2, 3);
		expect(calls).toEqual([
			{ name: 'shot', x: 1, y: 2, z: 3, opts: { to: 1, gain: 1 } },
			{ name: 'shot', x: 1, y: 2, z: 3, opts: { to: 2, gain: FRIEND_GAIN } },
		]);
		expect(FRIEND_GAIN).toBe(0.5);
	});

	it('a third player is a friend too', () => {
		const { api, calls } = spy([1, 2, 3]);
		playFight(api, 2, 'mob_hit', 0, 0, 0);
		expect(calls.map((c) => [c.opts?.to, c.opts?.gain])).toEqual([[1, 0.5], [2, 1], [3, 0.5]]);
	});

	it('the owner gone from the roster: the friends hear it at half gain', () => {
		const { api, calls } = spy([2, 3]);
		playFight(api, 1, 'mob_pop', 0, 0, 0);
		expect(calls.map((c) => [c.opts?.to, c.opts?.gain])).toEqual([[2, 0.5], [3, 0.5]]);
	});
});

describe('playOwnerOnly (horn, fanfare, lost)', () => {
	it('solo form: one local call with no `to`', () => {
		for (const ids of [[0], [4]]) {
			const { api, calls } = spy(ids);
			playOwnerOnly(api, ids[0], 'siege_horn');
			expect(calls).toEqual([{ name: 'siege_horn' }]);
		}
	});

	it('with friends on the roster: one local call to the owner alone', () => {
		const { api, calls } = spy([1, 2, 3]);
		playOwnerOnly(api, 2, 'siege_horn');
		expect(calls).toEqual([{ name: 'siege_horn', opts: { to: 2 } }]);
	});
});
