// No-pack parity for the craft and inventory side with the test pack compiled but OFF in the world (mod system spec §10, plan S23.9).
import { describe, it, expect } from 'vitest';
import { ACTIVE_PACKS } from '../mods/registry';
import { parityTests } from '../mods/parity.test-utils';

describe('the root project has the test pack compiled', () => {
	it('ACTIVE_PACKS holds the test pack, and the world below switches it off', () => {
		expect(ACTIVE_PACKS.map((p) => p.name)).toEqual(['probe']);
	});
});

parityTests('test pack compiled, off in the world', [], (pack) => pack !== 'probe');
