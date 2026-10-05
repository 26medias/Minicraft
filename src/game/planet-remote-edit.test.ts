import { describe, expect, it } from 'vitest';
import { makeLoop } from './test-loop';

describe('remote edits reach the globe (planet spec §C3, whole-branch review)', () => {
	// Red before: enqueueRemote never told the renderer, so a friend's build in an unloaded area waited for a rejoin.
	it('enqueueRemote tells the renderer about every op, loaded chunk or not', () => {
		const { loop, remoteEdits } = makeLoop({ seed: 3, genVersion: 3 });
		loop.enqueueRemote([
			[301, 240, 200, 1, 0, 0],
			[3, 100, 7, 0, 0, 0],
		]);
		expect(remoteEdits).toEqual([
			[301, 240, 200, 1],
			[3, 100, 7, 0],
		]);
	});
});
